import assert from 'node:assert/strict'
import { mkdtemp, readdir, readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { choose, openDemo, parseFile, nameSong } from './browser.mjs'
import { fakeClaude } from './fake-claude.mjs'

/** From an empty start to a named song, and the agent with nothing selected. */
const KEY = 'sk-ant-test'
let script = []
const claude = await fakeClaude(KEY, async () => script.shift()())
const home = await mkdtemp(path.join(tmpdir(), 'music-ide-home-'))
const { ANTHROPIC_AUTH_TOKEN: _, MUSIC_IDE_SONGS: __, CLAUDECODE: ___, ...env } = process.env
const { page, url, errors, close, stop, restart } = await openDemo({
  blank: true,
  env: { ...env, HOME: home, USERPROFILE: home, ANTHROPIC_API_KEY: KEY, ANTHROPIC_BASE_URL: claude.url },
})
page.setDefaultTimeout(8000)
const step = (name) => console.log(`ok  ${name}`)
/** The decision about a draft is in the editor and in the panel. */
const button = (name) => page.getByRole('button', { name, exact: true }).first()
const title = (name) => page.locator('h1').getByText(name, { exact: true }).waitFor()
const tags = async () => (await page.locator('.ai-about .target').allInnerTexts()).map((t) => t.trim())
const songs = path.join(home, 'Music', 'music-ide')
const read = async (name) => {
  await page.locator('.status').getByText('已保存').waitFor()
  return parseFile(await readFile(path.join(songs, name, 'song.json'), 'utf8'))
}
const use = (input) => [
  { type: 'thinking', thinking: '', signature: 'sig' },
  { type: 'tool_use', id: `toolu_${Math.random().toString(36).slice(2)}`, name: 'try_draft', input },
]
const said = (text) => [{ type: 'text', text }]
const ask = async (text) => {
  await page.getByLabel('对 Agent 说').fill(text)
  await page.keyboard.press('Enter')
}

try {
  await page.goto(url)
  await title('未命名')
  assert.equal(await page.locator('.clip').count(), 0)
  assert.equal(await page.locator('.lane').getByRole('button').count(), 0)
  assert.equal(await page.locator('.head').count(), 5)
  assert.equal(await page.locator('.code').isVisible(), false)
  assert.deepEqual(await tags(), ['整首歌'])
  const { version } = JSON.parse(await readFile(path.join(import.meta.dirname, '../package.json'), 'utf8'))
  await page.locator('.status').getByText(`v${version}`, { exact: true }).waitFor()
  step('the program opens with an empty song, nothing selected and nothing in the way')

  await button('轨道 3：轨道效果').click()
  await page.getByText('track.hpf(200).room(0.3)').waitFor()
  await page.locator('.cm-content').click()
  await page.keyboard.insertText('track.hpf(200)')
  assert.equal((await read('未命名')).tracks[2].fx, 'track.hpf(200)')
  await page.keyboard.press('ControlOrMeta+a')
  await page.keyboard.press('Delete')
  await page.getByText('track.hpf(200).room(0.3)').waitFor()
  script = [
    () => [{ type: 'thinking', thinking: '', signature: 'sig' }, { type: 'tool_use', id: 'toolu_fx', name: 'change_track', input: { track: '轨道 3', code: 'track.room(0.4)' } }],
    () => said('加了混响。'),
  ]
  assert.equal(await page.getByLabel('对 Agent 说').getAttribute('placeholder'), '编写或修改 轨道 3')
  await ask('加点混响')
  await button('接受').click()
  assert.match(JSON.stringify(claude.requests[0].body.messages), /selected_track name=\\\"轨道 3/)
  assert.equal((await read('未命名')).tracks[2].fx, 'track.room(0.4)')
  await page.keyboard.press('Escape')
  step('the effects of an empty track say how they are written, and the agent can change them')

  script = [() => use({ name: 'beat', track: '轨道 1', startBar: 1, bars: 2, code: 's("bd*4")' }), () => said('写了鼓。')]
  await ask('写一段鼓')
  await button('接受').click()
  await page.locator('.clip', { hasText: 'beat' }).waitFor()
  assert.deepEqual((await read('未命名')).tracks[0].clips.map(({ src, startBar, bars }) => [src, startBar, bars]), [['blocks/beat.js', 1, 2]])
  await page.keyboard.press('Escape')
  assert.deepEqual(await tags(), ['整首歌'])
  script = [
    () => use({ block: 'beat', code: 's("bd*4, ~ sd")' }),
    () => use({ name: 'bass', track: '轨道 2', startBar: 1, bars: 2, code: 'note("a1*8").s("sawtooth").lpf(300)' }),
    () => said('加了军鼓和贝斯。'),
  ]
  await ask('再加军鼓和贝斯')
  await page.getByRole('button', { name: /^全部接受/ }).first().click()
  await page.locator('.clip', { hasText: 'bass' }).waitFor()
  const { tracks } = await read('未命名')
  assert.deepEqual(tracks.slice(0, 2).map((t) => t.clips.map((c) => c.src)), [['blocks/beat.js'], ['blocks/bass.js']])
  assert.equal(await readFile(path.join(songs, '未命名/blocks/beat.js'), 'utf8'), 's("bd*4, ~ sd")')
  step('with nothing selected, the agent works on the whole song: it writes new clips and changes others')

  await page.keyboard.press('Escape')
  await page.keyboard.press('a')
  await page.locator('.ride-picker').first().waitFor()
  await choose(page, '文件', '另存为')
  await page.getByLabel('歌曲名称').fill('夜车')
  await page.keyboard.press('Enter')
  await title('夜车')
  assert.equal(await page.locator('.clip').count(), 2)
  await choose(page, '文件', '新建歌曲')
  await nameSong(page, '第二首')
  assert.equal(await page.locator('.ride-picker').count(), 0)
  assert.equal(await page.locator('.clip').count(), 0)
  assert.deepEqual((await readdir(songs)).sort(), ['夜车', '未命名', '第二首'].sort())
  step('a song is saved under another name, and a new one starts clean')

  await page.locator('.browser .row', { hasText: '夜车' }).click()
  await title('夜车')
  await read('夜车')
  await stop()
  const again = await restart()
  await page.goto(again)
  await title('未命名 2')
  assert.equal(await page.locator('.clip').count(), 0)
  assert.equal((await readdir(songs)).length, 4)
  await page.locator('.browser .row', { hasText: '夜车' }).click()
  await page.locator('.clip', { hasText: 'bass' }).waitFor()
  step('the next start is blank again, without leaving empty songs behind, and the old song is one click away')

  assert.deepEqual(errors.filter((e) => !/ERR_CONNECTION|ERR_SOCKET_NOT_CONNECTED|ERR_EMPTY_RESPONSE/.test(e)), [])
  step('no page errors')
} catch (e) {
  await page.screenshot({ path: path.join(tmpdir(), 'blank-failure.png') })
  console.error(e, errors)
  process.exitCode = 1
} finally {
  await close()
  claude.close()
}
