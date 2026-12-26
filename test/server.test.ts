import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { request } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { createApp } from '../server/app'
import { ClaudeCode } from '../server/claudeCode'
import { Library } from '../server/library'
import { Project } from '../server/project'
import { encodeBlockWav, readRecipe } from '../shared/blockWav'

let dir: string
let base: string
let library: Library
let app: ReturnType<typeof createApp> & { token: string }

const openLibrary = (folder?: string) =>
  Library.open({ folder, sample: dir, songsDir: path.join(base, 'songs'), settingsDir: path.join(base, 'settings') })

beforeEach(async () => {
  base = await mkdtemp(path.join(tmpdir(), 'music-ide-test-'))
  dir = path.join(base, 'song')
  const web = path.join(base, 'web')
  await mkdir(dir)
  await mkdir(web)
  await writeFile(path.join(base, 'secret.js'), 'secret')
  await writeFile(path.join(web, 'index.html'), '<meta content="__SESSION_TOKEN__">')
  await writeFile(path.join(web, 'room.html'), 'room')
  await writeFile(path.join(web, 'app.js'), 'app')
  library = await openLibrary(dir)
  app = { ...createApp(library, web, [new ClaudeCode(path.join(base, 'agent'))]), token: library.tokenOf(library.current) }
  await new Promise<void>((done) => app.server.listen(0, '127.0.0.1', done))
})
afterEach(() => void app.server.close())

function call(method: string, url: string, { body, headers }: { body?: string | Uint8Array; headers?: Record<string, string> } = {}) {
  const { port } = app.server.address() as AddressInfo
  return new Promise<{ status: number; headers: Record<string, unknown>; body: Buffer }>((resolve, reject) => {
    const req = request(
      { host: '127.0.0.1', port, method, path: url, headers: { host: `localhost:${port}`, 'x-session-token': app.token, ...headers } },
      (res) => {
        const chunks: Buffer[] = []
        res.on('data', (c) => chunks.push(c))
        res.on('end', () => resolve({ status: res.statusCode!, headers: res.headers, body: Buffer.concat(chunks) }))
      },
    )
    req.on('error', reject)
    req.end(body)
  })
}

const withBeat = async () => {
  await call('PUT', '/api/code/beat', { body: 's("sbd*4")' })
  await call('PUT', '/api/song', { body: JSON.stringify({ version: 1, bpm: 120, blocks: { beat: { bars: 1 } }, tracks: [] }) })
}

it('turns an empty folder into a song with empty tracks', async () => {
  const project = JSON.parse((await call('GET', '/api/project')).body.toString())
  expect(project.name).toBe('song')
  expect(project.song.tracks).toMatchObject([1, 2, 3, 4].map((n) => ({ name: `轨道 ${n}`, clips: [] })))
})

it('reads files that git on Windows gave other line endings', async () => {
  await withBeat()
  await writeFile(path.join(dir, 'blocks/beat.js'), 's("sbd*4")\r\n  .gain(.7)\r\n')
  const project = JSON.parse((await call('GET', '/api/project')).body.toString())
  expect(project.blocks.beat.code).toBe('s("sbd*4")\n  .gain(.7)\n')
})

it('refuses a folder that holds something else, and leaves it alone', async () => {
  const other = await mkdtemp(path.join(tmpdir(), 'music-ide-other-'))
  await writeFile(path.join(other, 'homework.txt'), 'x')
  await expect(Project.open(other)).rejects.toThrow('没有 song.json')
  expect(await readdir(other)).toEqual(['homework.txt'])
})

it('stores code and sound, and reports the recipe', async () => {
  const code = 's("sbd*2") // 新的'
  const wav = encodeBlockWav(new Float32Array(8), new Float32Array(8), 44100, { v: 1, code, bpm: 120, bars: 1, engine: 'e' })
  expect((await call('PUT', '/api/code/beat', { body: code })).status).toBe(200)
  expect((await call('PUT', '/api/render/beat', { body: wav })).status).toBe(200)
  expect(await readFile(path.join(dir, 'blocks/beat.js'), 'utf8')).toBe(code)
  expect(readRecipe((await call('GET', '/api/render/beat')).body)?.code).toBe(code)
  expect(await readdir(path.join(dir, 'renders'))).toEqual(['beat.wav'])
})

it('stores outside audio once and never replaces it', async () => {
  const wav = encodeBlockWav(new Float32Array(8), new Float32Array(8), 44100, { v: 1, code: '', bpm: 120, bars: 1, engine: 'e' })
  const url = `/api/audio/${encodeURIComponent('人声')}`
  expect((await call('PUT', url, { body: 'not a wav' })).status).toBe(400)
  expect((await call('PUT', url, { body: wav })).status).toBe(200)
  expect((await call('PUT', url, { body: wav.slice(0, 60) })).status).toBe(409)
  expect((await call('GET', url)).body.equals(wav)).toBe(true)
  const { names } = JSON.parse((await call('GET', '/api/project')).body.toString())
  expect(names).toEqual({ blocks: [], audio: ['人声'] })
})

it('rejects a broken song and keeps the old file', async () => {
  const before = await readFile(path.join(dir, 'song.json'), 'utf8')
  const res = await call('PUT', '/api/song', { body: '{"version":1}' })
  expect(res.status).toBe(400)
  expect(await readFile(path.join(dir, 'song.json'), 'utf8')).toBe(before)
})

it('serves the API only to the page that has the token', async () => {
  for (const token of ['', 'x', app.token.slice(1) + 'x'])
    expect((await call('GET', '/api/project', { headers: { 'x-session-token': token } })).status).toBe(403)
  expect((await call('GET', '/', { headers: { host: 'evil.example' } })).status).toBe(403)
})

it('never lets the render room read the token or the network', async () => {
  const index = await call('GET', '/')
  expect(index.body.toString()).toContain(app.token)
  expect(index.headers['access-control-allow-origin']).toBeUndefined()
  expect((await call('GET', '/app.js')).headers['access-control-allow-origin']).toBe('*')
  expect((await call('GET', '/room.html')).headers['content-security-policy']).toContain("connect-src 'none'")
})

it('gives the host names of the rooms nothing but the room', async () => {
  const { port } = app.server.address() as AddressInfo
  const from = async (name: string, url: string) => (await call('GET', url, { headers: { host: `${name}:${port}` } })).status
  expect(await from('room-7.localhost', '/room.html')).toBe(200)
  for (const url of ['/', '/index.html', '/api/project']) expect(await from('room-7.localhost', url), url).toBe(403)
  for (const name of ['other.localhost', 'room-7.localhost.evil.example']) expect(await from(name, '/room.html'), name).toBe(403)
})

it('stays inside its folders', async () => {
  for (const url of ['/../secret.js', '/%2e%2e/secret.js', '/..%2fsecret.js', '/api/render/..%2f..%2fsecret', '/api/audio/..%2f..%2fsecret', '/api/code/..%2fsecret']) {
    const res = await (url.includes('code') ? call('PUT', url, { body: 'x' }) : call('GET', url))
    expect(res.status, url).toBe(404)
  }
  expect(await readFile(path.join(dir, '../secret.js'), 'utf8')).toBe('secret')
})

it('starts blank, gives songs names, and opens old ones', async () => {
  const songs = async () => JSON.parse((await call('GET', '/api/songs')).body.toString()) as { id: string; name: string; open: boolean }[]
  const post = async (route: string, body = '') => (await call('POST', `/api/${route}`, { body })).status
  expect(await songs()).toMatchObject([{ name: 'song', open: true }])
  expect(await post('rename-song', '夜车')).toBe(400)
  expect(await post('copy-song', ' 夜 车 ')).toBe(200)
  expect(await songs()).toMatchObject([{ name: '夜 车', open: true }, { name: 'song', open: false }])
  for (const name of ['夜 车', '../x', 'a/b', ' ']) expect(await post('copy-song', name), name).toBe(400)
  // The page of the first song still saves into the first song.
  expect(JSON.parse((await call('GET', '/api/project')).body.toString()).name).toBe('song')

  const again = await openLibrary()
  expect(again.current.dir).toBe(path.join(base, 'songs', '未命名'))
  expect((await again.current.read()).song.tracks.every((t) => t.clips.length === 0)).toBe(true)
  // Blank ones do not pile up, and one with work in it is left alone.
  expect((await openLibrary()).current.dir).toBe(again.current.dir)
  await again.current.writeCode('beat', 's("bd")')
  const third = await openLibrary()
  expect(third.current.dir).toBe(path.join(base, 'songs', '未命名 2'))
  await third.rename(third.current, '早班')
  expect((await readdir(path.join(base, 'songs'))).sort()).toEqual(['夜 车', '早班', '未命名'].sort())
  expect((await third.list()).filter((s) => s.open)).toMatchObject([{ name: '早班' }])
  await third.select((await third.list()).find((s) => s.name === 'song')!.id)
  // The same after a restart, so an open page can go on.
  expect(third.tokenOf(third.current)).toBe(app.token)
  await expect(third.select('nothing')).rejects.toThrow('找不到这首歌')
})

const json = async (method: string, url: string, body?: unknown) => {
  const answer = await call(method, url, { body: body === undefined ? undefined : JSON.stringify(body) })
  return { status: answer.status, body: JSON.parse(answer.body.toString()) }
}

it('a new song goes where the person wants it, and stays on the list', async () => {
  const other = path.join(base, 'other place')
  await mkdir(other)
  expect(await json('POST', '/api/new-song', { name: 'My Song', folder: other })).toMatchObject({ status: 200, body: { name: 'My Song', canRename: true, place: path.join(other, 'My Song') } })
  app.token = library.tokenOf(library.current)
  expect((await json('GET', '/api/settings')).body.folder).toBe(other)
  // The name is taken now, and the inside of a song is no place for another.
  expect((await json('POST', '/api/new-song', { name: 'My Song', folder: other })).body.error).toBe('“My Song”已存在')
  expect((await json('POST', '/api/new-song', { name: 'x', folder: path.join(base, 'nowhere') })).body.error).toBe('找不到这个文件夹')
  await writeFile(path.join(other, 'My Song', 'song.json'), '{}')
  expect((await json('POST', '/api/new-song', { name: 'x', folder: path.join(other, 'My Song') })).body.error).toBe('这个文件夹是一首歌，请选上一级')
})

it('a song that was moved away is shown as missing until the person takes it off the list', async () => {
  const other = path.join(base, 'other')
  await mkdir(other)
  await json('POST', '/api/new-song', { name: 'Gone', folder: other })
  await writeFile(path.join(other, 'Gone', 'song.json'), JSON.stringify({ version: 1, bpm: 120, blocks: {}, tracks: [] }))
  library = await openLibrary(dir)
  expect(await library.list()).toContainEqual(expect.objectContaining({ name: 'Gone' }))
  await rm(path.join(other, 'Gone'), { recursive: true })
  const gone = (await library.list()).find(({ name }) => name === 'Gone')!
  expect(gone).toMatchObject({ isMissing: true, place: other })
  library.forget(gone.id)
  expect((await library.list()).some(({ name }) => name === 'Gone')).toBe(false)
})

it('keeps the choices of the person in a file, and nothing that makes no sense', async () => {
  const { body } = await json('PUT', '/api/settings', { language: 'en', wishes: ' no hats ', isWelcomed: true, songs: ['/etc'] })
  expect(body).toMatchObject({ language: 'en', wishes: 'no hats', isWelcomed: true, isClient: false })
  expect(JSON.parse(await readFile(path.join(base, 'settings', 'settings.json'), 'utf8'))).toEqual({ language: 'en', wishes: 'no hats', isWelcomed: true })
  expect((await json('PUT', '/api/settings', { folder: 'not/absolute' })).status).toBe(400)
  expect((await json('PUT', '/api/settings', { language: 'zh' })).body.language).toBe('zh')
})

it('starts with the song that was changed last when the person wants that, but not with an empty one', async () => {
  const song = (name: string, tracks: unknown[]) =>
    mkdir(path.join(base, 'songs', name), { recursive: true }).then(() => writeFile(path.join(base, 'songs', name, 'song.json'), JSON.stringify({ version: 1, bpm: 120, blocks: {}, tracks })))
  const tracks = [{ id: 't', name: 'Bass', volume: 1, pan: 0, mute: false, solo: false, clips: [] }]
  await song('Older', tracks)
  await new Promise((done) => setTimeout(done, 20))
  await song('Newer', tracks)
  expect(path.basename((await openLibrary()).current.dir)).not.toBe('Newer')
  // The blank song that this made is newer, and was named in another language.
  await json('PUT', '/api/settings', { startWith: 'last', scale: 125, language: 'en' })
  expect((await json('PUT', '/api/settings', { scale: 33 })).body.scale).toBe(125)
  expect(path.basename((await openLibrary()).current.dir)).toBe('Newer')
  await writeFile(path.join(base, 'songs', 'Newer', 'song.json'), 'broken')
  expect(path.basename((await openLibrary()).current.dir)).toBe('Older')
  await json('PUT', '/api/settings', { language: 'zh' })
})

it('says how each agent adds the tools', async () => {
  const { body } = await json('GET', '/api/agent-commands')
  expect(body['claude-code']).toMatch(/^claude mcp add --scope user music-ide -- node "/)
  expect(body.codex).toMatch(/^codex mcp add music-ide -- node "/)
})
