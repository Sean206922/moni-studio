import { mkdir, mkdtemp, readdir, readFile, writeFile } from 'node:fs/promises'
import { request } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { Ai } from '../server/ai'
import { createApp } from '../server/app'
import { Project } from '../server/project'
import { encodeBlockWav, readRecipe } from '../shared/blockWav'

let dir: string
let app: ReturnType<typeof createApp>

beforeEach(async () => {
  const base = await mkdtemp(path.join(tmpdir(), 'music-ide-test-'))
  dir = path.join(base, 'song')
  const web = path.join(base, 'web')
  await mkdir(dir)
  await mkdir(web)
  await writeFile(path.join(base, 'secret.js'), 'secret')
  await writeFile(path.join(web, 'index.html'), '<meta content="__SESSION_TOKEN__">')
  await writeFile(path.join(web, 'room.html'), 'room')
  await writeFile(path.join(web, 'app.js'), 'app')
  app = createApp(await Project.open(dir), web, new Ai(path.join(base, 'key')))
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

it('turns an empty folder into a playable song', async () => {
  const project = JSON.parse((await call('GET', '/api/project')).body.toString())
  expect(project.name).toBe('song')
  expect(project.blocks.beat.recipe).toBeNull()
})

it('reads files that git on Windows gave other line endings', async () => {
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
  expect(names).toEqual({ blocks: ['beat'], audio: ['人声'] })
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
