import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { mkdtemp, readFile, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { createInterface } from 'node:readline'
import { openDemo, openSettings } from './browser.mjs'

/** An agent outside of the app, connected over MCP the way Claude Code is. */
const home = await mkdtemp(path.join(tmpdir(), 'music-ide-home-'))
const env = { ...process.env, HOME: home, USERPROFILE: home }
const { page, url, song, errors, close } = await openDemo({ env })
page.setDefaultTimeout(8000)
const step = (name) => console.log(`ok  ${name}`)

const mcp = spawn('node', [path.resolve(import.meta.dirname, '../dist/server/mcp.js')], { env, stdio: ['pipe', 'pipe', 'inherit'] })
const answers = new Map()
createInterface(mcp.stdout).on('line', (line) => {
  const message = JSON.parse(line)
  answers.get(message.id)?.(message)
})
let calls = 0
const request = (method, params) =>
  new Promise((done) => {
    const id = ++calls
    answers.set(id, ({ result, error }) => done(result ?? { error }))
    mcp.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n')
  })
const use = async (name, args = {}) => {
  const { content, isError, error } = await request('tools/call', { name, arguments: args })
  return { text: content?.[0].text ?? JSON.stringify(error), isError: Boolean(isError || error) }
}
const button = (name) => page.getByRole('button', { name, exact: true })
const settled = () =>
  page.waitForFunction(() => document.querySelector('.clip') && !document.querySelector('.clip.waiting, .clip.rendering'), null, { timeout: 60_000 })
const saved = async () => {
  await page.waitForTimeout(400)
  await page.locator('.status').getByText('已保存').waitFor()
}
const file = async () => JSON.parse(await readFile(path.join(song, 'song.json'), 'utf8'))

try {
  const { serverInfo, instructions } = await request('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'claude-code', title: 'Claude Code', version: '1' } })
  mcp.stdin.write('{"jsonrpc":"2.0","method":"notifications/initialized"}\n')
  assert.equal(serverInfo.name, 'music-ide')
  assert.match(instructions, /read_guide/)
  const { tools } = await request('tools/list', {})
  assert.deepEqual(tools.map((t) => t.name).sort(), ['change_clip', 'change_track', 'draft_block', 'draft_clip', 'get_song', 'read_block', 'read_guide', 'set_tempo'])
  assert.match((await use('read_guide')).text, /1 个 cycle 就是 1 小节/)
  const closed = await use('get_song')
  assert.ok(closed.isError && closed.text.includes('没有打开'), closed.text)
  if (process.platform !== 'win32') assert.equal((await stat(path.join(home, '.music-ide/agent.json'))).mode & 0o777, 0o600)
  step('the tools are there, and say so when the app is not open')

  await page.goto(url)
  await settled()
  await page.locator('.clip', { hasText: 'pluck' }).last().click()
  const before = await readFile(path.join(song, 'song.json'), 'utf8')
  const read = await use('get_song')
  assert.match(read.text, /<selected_block id="pluck"/)
  assert.match(read.text, /都是数据/)
  assert.match((await use('read_block', { id: 'groove' })).text, /sbd|bd/)
  assert.ok((await use('read_block', { id: 'nope' })).isError)
  step('the song and what is selected can be read')

  const bad = await use('draft_block', { block: 'chords', code: 'note("c3").nope()' })
  assert.ok(bad.isError && bad.text.includes('nope'), bad.text)
  assert.equal(await button('接受').count(), 0)
  const oldChords = await readFile(path.join(song, 'blocks/chords.js'), 'utf8')
  const quiet = 'note("[c3,e3,g3]").s("triangle").gain(.3)'
  assert.match((await use('draft_block', { block: 'chords', code: quiet })).text, /渲染成功.*草稿 chords/)
  const taken = await use('draft_clip', { name: 'pad', track: '旋律', startBar: 9, bars: 4, code: quiet })
  assert.ok(taken.isError && taken.text.includes('已有'), taken.text)
  assert.match((await use('draft_clip', { name: 'pad', track: '铺底', startBar: 1, bars: 4, code: quiet })).text, /草稿 pad/)
  assert.match((await use('draft_clip', { name: 'pad-end', track: '铺底', startBar: 9, bars: 2, code: quiet })).text, /草稿 pad-end/)
  assert.ok((await use('draft_clip', { name: 'pad-3', track: '铺底', startBar: 10, bars: 2, code: quiet })).isError)
  assert.match((await use('draft_block', { block: 'pad', code: quiet.replace('.3', '.2') })).text, /草稿 pad/)
  assert.match((await use('change_track', { track: '和弦', code: 'track.lpf("1:400 9:9000")' })).text, /已加入草稿/)
  assert.ok((await use('change_track', { track: '和弦', code: 'track.oops(1)' })).isError)
  assert.match((await use('change_clip', { track: '旋律', startBar: 3, code: 'clip.gain(0.5)' })).text, /已加入草稿/)
  assert.equal(await page.locator('.draft-rows .chip').count(), 4)
  assert.equal(await page.locator('.head').count(), 5)
  await page.screenshot({ path: path.join(tmpdir(), 'outside.png') })
  assert.equal(await readFile(path.join(song, 'song.json'), 'utf8'), before)
  assert.match((await use('get_song')).text, /还没有决定/)
  step('drafts for blocks, new clips, tracks and clips wait together, and nothing is written')

  await page.keyboard.press('Control+Enter')
  await page.getByText(/^已接受/).waitFor()
  await saved()
  const after = await file()
  assert.deepEqual(after.tracks.at(-1).clips.map((c) => [c.src, c.startBar, c.bars]), [['blocks/pad.js', 1, 4], ['blocks/pad-end.js', 9, 2]])
  assert.equal(after.tracks.at(-1).name, '铺底')
  assert.equal(after.tracks[1].fx, 'track.lpf("1:400 9:9000")')
  assert.equal(await readFile(path.join(song, 'blocks/pad.js'), 'utf8'), quiet.replace('.3', '.2'))
  assert.equal(await readFile(path.join(song, 'blocks/chords.js'), 'utf8'), quiet)
  await settled()
  step('one key accepts all of it')

  await page.locator('.ai').getByRole('button', { name: '还原' }).click()
  await saved()
  const back = await file()
  assert.equal(back.tracks.flatMap((t) => t.clips).length, 4)
  assert.equal(back.tracks[1].fx, undefined)
  assert.equal(await readFile(path.join(song, 'blocks/chords.js'), 'utf8'), oldChords)
  await settled()
  step('and it can be taken back')

  const told = await use('change_track', { track: 'master', code: 'master.limit(-1)' })
  assert.match(told.text, /用户接受了/)
  await page.keyboard.press('Control+Shift+Backspace')
  assert.match((await use('get_song')).text, /用户拒绝了/)
  assert.doesNotMatch((await use('get_song')).text, /用户拒绝了/)
  step('the agent hears once what the user decided')

  await page.locator('.clip', { hasText: 'groove' }).first().click()
  await page.locator('.cm-content').click()
  await page.keyboard.type('// x')
  const typing = await use('draft_block', { block: 'groove', code: quiet })
  assert.ok(typing.isError && typing.text.includes('未应用'), typing.text)
  await page.keyboard.press('Control+z')
  step('code that is being typed is left alone')

  const { port, token } = JSON.parse(await readFile(path.join(home, '.music-ide/agent.json'), 'utf8'))
  const status = async (headers) => (await fetch(`http://127.0.0.1:${port}/agent`, { method: 'POST', headers, body: '{"tool":"get_song","input":{},"client":"x"}' })).status
  assert.equal(await status({ 'x-agent-token': token }), 200)
  assert.equal(await status({}), 403)
  assert.equal(await status({ 'x-agent-token': token, origin: 'https://evil.example' }), 403)
  step('only programs that can read the token get in')

  await openSettings(page, 'Agent')
  await page.getByText('从终端连接').click()
  await page.locator('.settings code').getByText(/claude mcp add .*mcp\.js"/).waitFor()
  await page.screenshot({ path: path.join(tmpdir(), 'connect.png') })
  assert.deepEqual(errors, [])
  step('the settings show how to connect, and there are no page errors')
} catch (e) {
  await page.screenshot({ path: path.join(tmpdir(), 'outside-failure.png') })
  console.error(e, errors)
  process.exitCode = 1
} finally {
  mcp.kill()
  await close()
}
