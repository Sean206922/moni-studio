import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdtemp, readdir, readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { openDemo, pick } from './browser.mjs'
import { fakeClaude } from './fake-claude.mjs'

/** The whole way from a request to a decision, with a stand-in for Claude. */
const KEY = 'sk-ant-test'
const BROKEN = 'note("a4*4").nope()'
const LOUD = 'note("a4*8").s("square").decay(.1).sustain(.3).gain(1)'
const draft = (code) => [
  { type: 'thinking', thinking: '', signature: 'sig' },
  { type: 'tool_use', id: `toolu_${Math.random().toString(36).slice(2)}`, name: 'try_draft', input: { code } },
]
let script = []
const claude = await fakeClaude(KEY, async () => script.shift()())
const home = await mkdtemp(path.join(tmpdir(), 'music-ide-home-'))
const { ANTHROPIC_API_KEY: _, ANTHROPIC_AUTH_TOKEN: __, CLAUDECODE: ___, ...env } = process.env
const { page, url, song, errors, close } = await openDemo({
  env: { ...env, HOME: home, USERPROFILE: home, ANTHROPIC_BASE_URL: claude.url },
  record: true,
})
page.setDefaultTimeout(8000)
const step = (name) => console.log(`ok  ${name}`)

/** One fingerprint for every file name and every byte in the song folder. */
const fingerprint = async () => {
  const names = (await readdir(song, { recursive: true, withFileTypes: true })).filter((f) => f.isFile() && !f.parentPath.endsWith('chats')).map((f) => path.join(f.parentPath, f.name)).sort()
  const hash = createHash('sha256')
  for (const name of names) hash.update(name).update(await readFile(name))
  return hash.digest('hex')
}
const code = () => readFile(path.join(song, 'blocks/pluck.js'), 'utf8')
const settled = () =>
  page.waitForFunction(() => document.querySelector('.clip') && !document.querySelector('.clip.waiting, .clip.rendering'), null, { timeout: 60_000 })
const ask = async (text) => {
  await page.getByLabel('对 Agent 说').fill(text)
  await page.keyboard.press('Enter')
}
const button = (name) => page.getByRole('button', { name, exact: true })
const heardPeak = () =>
  page.evaluate(async () => {
    recorded.length = 0
    await new Promise((r) => setTimeout(r, 1500))
    return Math.max(...recorded.map((block) => Math.max(...block)))
  })

try {
  await page.goto(url)
  await settled()
  await page.waitForTimeout(500)
  await page.locator('.clip', { hasText: 'pluck' }).last().click()
  const original = await code()
  const untouched = await fingerprint()

  script = [() => draft(BROKEN), () => draft(LOUD), () => [{ type: 'text', text: '改成了方波。' }]]
  await page.getByText('未设置 Claude API 密钥').waitFor()
  await button('设置密钥').waitFor()
  await ask('更有冲劲')
  await button('保存并发送').waitFor()
  await page.getByLabel('Claude API 密钥').fill('sk-ant-wrong')
  await button('保存并发送').click()
  await page.getByText('Claude API 密钥无效').waitFor()
  await page.getByLabel('Claude API 密钥').fill(KEY)
  await button('保存并发送').click()
  await button('接受').waitFor()
  assert.equal(await page.locator('.ai-user').count(), 1)
  assert.equal(await readFile(path.join(home, '.music-ide/claude-key'), 'utf8'), KEY)
  step('asks for a key in advance, notices a wrong one, then sends the waiting request')

  assert.equal(claude.requests.length, 3)
  const [first, second, third] = claude.requests.map((r) => r.body)
  assert.equal(first.model, 'claude-opus-5-6')
  assert.match(first.messages[0].content, /<selected_block id="pluck"[\s\S]*更有冲劲/)
  assert.match(first.messages[0].content, /<block id="groove"/)
  assert.deepEqual(second.messages[2].content[0].content, '没有 .nope() 这个方法')
  assert.deepEqual(third.messages.slice(0, 3), second.messages)
  assert.equal(third.messages[1].content[0].signature, 'sig')
  assert.match(third.messages[4].content[0].content, /渲染成功。响度 -\d/)
  step('sends the block and its neighbours, and lets Claude fix a broken draft')

  await page.locator('.cm-deletedChunk').first().waitFor()
  assert.match(await page.locator('.cm-changedLine').first().textContent(), /square/)
  await page.screenshot({ path: path.join(tmpdir(), 'ai.png') })
  assert.equal(await fingerprint(), untouched)
  step('shows the changes, with nothing written yet')

  await button('旋律：独奏').click()
  await page.waitForTimeout(400)
  const withSolo = await fingerprint()
  await page.locator('.ruler').click({ position: { x: 8 * 56 + 1, y: 5 } })
  await page.locator('.play').click()
  const after = await heardPeak()
  await button('原版').click()
  await page.waitForTimeout(300)
  const before = await heardPeak()
  assert.ok(after > 0.02 && before > 0.02 && Math.abs(after - before) > 0.005, `peaks ${after} and ${before}`)
  step(`both versions can be heard in the running song (peaks ${after.toFixed(3)} and ${before.toFixed(3)})`)

  await button('拒绝').click()
  await page.waitForTimeout(500)
  assert.equal(await fingerprint(), withSolo)
  assert.equal(await code(), original)
  assert.equal(await page.locator('.cm-content').innerText().then((t) => t.includes('square')), false)
  step('after a rejection every byte in the song folder is the same')

  script = [() => draft(LOUD), () => [{ type: 'text', text: '再来一版。' }]]
  await ask('再试一次')
  await button('接受').click()
  assert.match(JSON.stringify(claude.requests.at(-1).body.messages), /上一份草稿，用户拒绝了/)
  for (let i = 0; i < 40 && (await code()) !== LOUD; i++) await page.waitForTimeout(50)
  assert.equal(await code(), LOUD)
  for (let i = 0; i < 40 && !(await readFile(path.join(song, 'renders/pluck.wav'))).includes(JSON.stringify(LOUD)); i++) await page.waitForTimeout(50)
  assert.ok((await readFile(path.join(song, 'renders/pluck.wav'))).includes(JSON.stringify(LOUD)))
  assert.match(await page.locator('.cm-content').innerText(), /square/)
  await page.locator('.ai').getByRole('button', { name: '还原' }).click()
  await settled()
  await page.waitForTimeout(300)
  assert.equal(await code(), original)
  assert.equal((await page.locator('.cm-content').innerText()).trim(), original.trim())
  step('accepting writes the draft, and it can be taken back')

  let release
  script = [() => new Promise((done) => (release = () => done([{ type: 'text', text: '太晚了' }])))]
  await ask('慢慢想')
  await button('停止').click()
  await page.getByText('已停止').waitFor()
  release()
  script = [() => draft(LOUD), () => [{ type: 'text', text: '好了。' }]]
  await ask('那就简单点')
  await button('接受').waitFor()
  assert.equal(JSON.stringify(claude.requests.at(-1).body.messages).includes('慢慢想'), false)
  await page.getByRole('spinbutton').fill('100')
  await page.keyboard.press('Enter')
  await page.getByText('草稿已失效').waitFor()
  assert.equal(await button('接受').count(), 0)
  step('a request can be stopped, and a draft that no longer fits is dropped')

  await page.keyboard.press('ControlOrMeta+z')
  await settled()
  const readSong = async () => JSON.parse(await readFile(path.join(song, 'song.json'), 'utf8'))
  const saved = () => page.locator('.status').getByText('已保存').waitFor()
  const last = () => claude.requests.at(-1).body.messages.at(-1).content
  const said = (body) => JSON.stringify(body)
  const PAD = 'note("[d3,a3]").s("triangle").attack(.3).gain(.4)'
  const newClip = (code, name) => {
    const [thinking, call] = draft(code)
    return [thinking, { ...call, input: { code, name } }]
  }

  await button('新对话').click()
  await button('添加轨道').click()
  await page.locator('.lane').nth(3).click({ position: { x: 56 * 4 + 5, y: 5 } })
  await page.locator('.add-here').getByRole('button', { name: '用 Agent 编写' }).click()
  assert.equal(await page.evaluate(() => document.activeElement.getAttribute('aria-label')), '对 Agent 说')
  await saved()
  const beforeDraft = await fingerprint()
  script = [() => newClip(PAD, 'pad'), () => [{ type: 'text', text: '写了一层铺底。' }]]
  await ask('来点铺底')
  await button('接受').waitFor()
  assert.match(said(claude.requests.at(-2).body.messages), /<new_clip track=.{1,3}轨道 4.{1,3} startBar=.{1,2}5.{1,2} bars=.{1,2}4/)
  assert.equal(await page.locator('.clip.draft', { hasText: 'pad' }).count(), 1)
  assert.equal(await fingerprint(), beforeDraft)
  await button('原版').click()
  await button('草稿').click()
  script = [() => newClip(PAD.replace('.4', '.3')), () => [{ type: 'text', text: '轻了一点。' }]]
  await ask('再轻一点')
  await page.getByText('轻了一点。').waitFor()
  assert.match(said(claude.requests.at(-2).body.messages.at(-1)), /要求接着这份草稿改.*gain\(\.4\)/)
  assert.equal(await fingerprint(), beforeDraft)
  await page.locator('.cm-content').first().waitFor()
  await page.screenshot({ path: path.join(tmpdir(), 'new-clip.png') })
  await page.keyboard.press('ControlOrMeta+Enter')
  await page.getByText('已接受 pad').waitFor()
  await saved()
  assert.deepEqual((await readSong()).tracks[3].clips.map(({ src, startBar, bars }) => [src, startBar, bars]), [['blocks/pad.js', 5, 4]])
  assert.equal(await readFile(path.join(song, 'blocks/pad.js'), 'utf8'), PAD.replace('.4', '.3'))
  assert.equal(await page.locator('.clip.waiting, .clip.rendering').count(), 0)
  await page.locator('.ai').getByRole('button', { name: '还原' }).click()
  await saved()
  assert.equal((await readSong()).tracks[3].clips.length, 0)
  step('a new clip is written into an empty track, refined as a draft, accepted and taken back')

  await page.locator('.clip', { hasText: 'pluck' }).first().click()
  await page.getByLabel('改哪几处').selectOption('one')
  script = [() => draft(LOUD), () => [{ type: 'text', text: '只改了这里。' }]]
  await ask('这里不一样')
  await button('接受').click()
  await saved()
  assert.deepEqual((await readSong()).tracks[2].clips.map((c) => c.src), ['blocks/pluck-2.js', 'blocks/pluck.js'])
  assert.equal(await code(), original)
  assert.equal(await readFile(path.join(song, 'blocks/pluck-2.js'), 'utf8'), LOUD)
  step('one of two clips that share code can be changed alone')

  await page.locator('.cm-line').first().click({ clickCount: 3 })
  await page.keyboard.press('ControlOrMeta+l')
  await page.getByText(/^第 1 到 [12] 行/).waitFor()
  await pick(page, '模式', 'Ask')
  script = [() => draft(LOUD), () => [{ type: 'text', text: '因为很密。' }]]
  await ask('为什么挤')
  await page.getByText('因为很密。').waitFor()
  assert.match(said(last()), /用户选了 Ask/)
  assert.match(said(claude.requests.at(-2).body.messages.at(-1)), /用户指着第 1 到/)
  assert.equal(await button('接受').count(), 0)
  await pick(page, '模式', 'Agent')
  step('selected lines go along with a request, and Ask never makes a draft')

  await page.locator('.cm-content').click()
  await page.keyboard.press('ControlOrMeta+a')
  await page.keyboard.insertText('note("a4").nope()')
  await page.keyboard.press('ControlOrMeta+Enter')
  await page.locator('.code-error').waitFor()
  script = [() => draft(LOUD), () => [{ type: 'text', text: '修好了。' }]]
  await button('用 Agent 修复').click()
  await button('接受').click()
  assert.match(said(claude.requests.at(-2).body.messages.at(-1)), /现在渲染报错：没有 \.nope\(\) 这个方法/)
  assert.equal(await page.locator('.clip.failed').count(), 0)
  step('broken code can be handed to the agent')

  await button('旋律：轨道效果').click()
  await page.locator('.ai .target').last().getByText('旋律', { exact: true }).waitFor()
  await page.keyboard.press('Control+a')
  await page.getByText(/^\d 个片段，\d 个代码块$/).waitFor()
  const all = async () => Object.fromEntries(await Promise.all(['groove', 'chords', 'pluck'].map(async (id) => [id, await readFile(path.join(song, 'blocks', `${id}.js`), 'utf8')])))
  const old = await all()
  const quieter = (id) => draft(old[id] + '// ' + id).map((b) => (b.input ? { ...b, input: { ...b.input, block: id } } : b))
  script = [() => draft(LOUD), () => quieter('groove'), () => quieter('chords'), () => quieter('pluck'), () => [{ type: 'text', text: '三块都收了。' }]]
  await ask('都收短一点')
  await page.getByRole('button', { name: /^全部接受/ }).waitFor()
  const batch = claude.requests.slice(-5).map((r) => said(r.body.messages.at(-1)))
  assert.equal(batch[0].match(/<selected_block/g).length >= 3, true)
  assert.match(batch[1], /用 block 说明这是哪一块/)
  assert.match(batch[2], /渲染成功/)
  assert.equal(await page.locator('.draft-rows .chip').count(), 3)
  await page.screenshot({ path: path.join(tmpdir(), 'ai-many.png') })
  assert.deepEqual(await all(), old)
  await page.locator('.clip.changed', { hasText: 'chords' }).first().click()
  await page.locator('.draft-of').getByText('chords').waitFor()
  await button('拒绝 和弦').click()
  await page.getByRole('button', { name: /^全部接受/ }).click()
  await page.getByText(/^已接受 groove、pluck$/).waitFor()
  await page.locator('.status').getByText('已保存').waitFor()
  assert.deepEqual(await all(), { ...old, groove: old.groove + '// groove', pluck: old.pluck + '// pluck' })
  await page.locator('.head').first().click({ position: { x: 6, y: 5 } })
  await page.keyboard.press('Control+z')
  await page.waitForTimeout(300)
  await page.locator('.status').getByText('已保存').waitFor()
  assert.deepEqual(await all(), old)
  step('one request changes many blocks, one of them can be left out, and one undo takes all back')
  await settled()
  await page.locator('.clip', { hasText: 'pluck-2' }).click()

  let go
  script = [() => new Promise((done) => (go = () => done(draft(LOUD)))), () => [{ type: 'text', text: '好了。' }]]
  await ask('再来')
  await page.locator('.ai-step').waitFor()
  while (!go) await page.waitForTimeout(20)
  await page.locator('.clip', { hasText: 'pluck-2' }).click()
  await page.keyboard.press('Delete')
  go()
  await page.getByText(/草稿已失效：pluck-2/).waitFor()
  assert.equal(await button('接受').count(), 0)
  step('a draft for a clip that was deleted meanwhile is dropped, with a reason')

  const use = (name, input) => [{ type: 'thinking', thinking: '', signature: 'sig' }, { type: 'tool_use', id: `toolu_${Math.random().toString(36).slice(2)}`, name, input }]
  const treated = async () => {
    const { tracks } = await readSong()
    return [tracks[2].fx, tracks[2].clips.at(-1).fx]
  }
  await saved()
  await page.locator('.clip', { hasText: 'pluck' }).last().click()
  const { startBar } = (await readSong()).tracks[2].clips.at(-1)
  const beforeEdits = await fingerprint()
  const TRACK = 'track.lpf("1:400 5:9000").sidechain("鼓和贝斯")'
  const CLIP = 'clip.gain(0.5).fadeIn(1)'
  const both = [() => use('change_track', { track: '旋律', code: 'track.lpf(' }), () => use('change_track', { track: '旋律', code: TRACK }), () => use('change_clip', { track: '旋律', startBar, code: CLIP }), () => [{ type: 'text', text: '打开了滤波。' }]]
  script = [...both]
  await ask('慢慢打开')
  await page.getByText('打开了滤波。').waitFor()
  assert.match(said(claude.requests.at(-3).body.messages.at(-1)), /is_error\\?":true/)
  assert.match(said(claude.requests.at(-3).body.messages.at(-1)), /没有写完/)
  assert.equal(await fingerprint(), beforeEdits)
  await page.screenshot({ path: path.join(tmpdir(), 'ai-edits.png') })
  await button('原版').click()
  await button('草稿').click()
  await page.keyboard.press('ControlOrMeta+Shift+Backspace')
  await page.waitForTimeout(700)
  assert.equal(await fingerprint(), beforeEdits)
  step('the agent drafts code for a track and a clip, and rejecting it leaves no trace')

  script = [...both]
  await ask('再试一次')
  await page.getByText('打开了滤波。').nth(1).waitFor()
  await page.keyboard.press('ControlOrMeta+Enter')
  await page.waitForTimeout(500)
  await saved()
  assert.deepEqual(await treated(), [TRACK, CLIP])
  await page.locator('.ai').getByRole('button', { name: '还原' }).last().click()
  await page.waitForTimeout(500)
  await saved()
  assert.deepEqual(await treated(), [undefined, undefined])
  step('accepted, they are in the song, and can be taken back')

  await button('片段').click()
  const line = page.getByLabel('片段代码')
  await line.fill('clip.gain(0.7).reverse()')
  await line.press('Enter')
  await page.waitForTimeout(500)
  await saved()
  assert.equal((await treated())[1], 'clip.gain(0.7).reverse()')
  await line.fill('clip.transpose(2)')
  await line.press('Enter')
  await page.locator('.clip-line [role=alert]').getByText('音频片段').waitFor()
  assert.equal((await treated())[1], 'clip.gain(0.7).reverse()')
  step('the code of a clip can be typed, and says what is wrong')

  const wrongKey = errors.filter((e) => !e.includes('502'))
  assert.deepEqual(wrongKey, [])
  step('no unexpected page errors')
} catch (e) {
  await page.screenshot({ path: path.join(tmpdir(), 'ai-failure.png') })
  console.error(e, errors)
  process.exitCode = 1
} finally {
  await close()
  claude.close()
}
