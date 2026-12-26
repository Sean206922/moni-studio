import assert from 'node:assert/strict'
import { mkdtemp, readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { openDemo, openSettings, parseFile, pick } from './browser.mjs'
import { fakeClaudeCode } from './fake-claude-code.mjs'

/** The panel works with the user's own Claude Code, without a key. */
const code = await fakeClaudeCode({ signedIn: false })
const home = await mkdtemp(path.join(tmpdir(), 'music-ide-home-'))
const { page, url, song, errors, close } = await openDemo({
  agent: null,
  // What this test itself may have been started from must not get through.
  env: { ...process.env, HOME: home, USERPROFILE: home, PATH: code.dir + path.delimiter + process.env.PATH, CLAUDECODE: '1', CLAUDE_CODE_TEST: 'x', ANTHROPIC_AUTH_TOKEN: 'x', ANTHROPIC_BASE_URL: 'http://127.0.0.1:9' },
})
page.setDefaultTimeout(8000)
const step = (name) => console.log(`ok  ${name}`)
/** The decision about a draft is in the editor and in the panel. */
const button = (name) => page.getByRole('button', { name, exact: true }).first()
const ask = async (text) => {
  await page.getByLabel('对 Agent 说').fill(text)
  await page.keyboard.press('Enter')
}
const saved = async () => {
  await page.waitForTimeout(400)
  await page.locator('.status').getByText('已保存').waitFor()
}
const read = async () => parseFile(await readFile(path.join(song, 'song.json'), 'utf8'))
const block = (id) => readFile(path.join(song, 'blocks', `${id}.js`), 'utf8')
const settled = () => page.waitForFunction(() => document.querySelector('.clip') && !document.querySelector('.clip.waiting, .clip.rendering'), null, { timeout: 60_000 })

try {
  await page.goto(url)
  await settled()
  await page.locator('.ai-needs').getByText('Claude Code 未登录').waitFor()
  assert.equal(await page.getByLabel('Claude API 密钥').count(), 0)
  await code.plan([['draft_clip', { name: 'hats', track: '镲', startBar: 1, bars: 2, code: 's("hh*8").gain(.4)' }], '加了一轨踩镲。'])
  await ask('加一轨踩镲')
  await button('登录 Claude Code').click()
  await page.getByText('加了一轨踩镲。').waitFor({ timeout: 15_000 })
  assert.equal(await page.locator('.ai-user').count(), 1)
  assert.equal(await page.locator('.ai-needs').count(), 0)
  step('without a key, the panel lets Claude Code sign in and then sends what was waiting')

  const [first] = await code.runs()
  assert.match(first.prompt, /<whole_song \/>[\s\S]*<request>\n加一轨踩镲\n<\/request>/)
  assert.equal(first.args[first.args.indexOf('--tools') + 1], '')
  assert.equal(first.args[first.args.indexOf('--model') + 1], 'claude-opus-5-6')
  assert.ok(first.args.includes('--strict-mcp-config') && !first.args.includes('--resume'))
  assert.ok(!first.args.join(' ').includes('token'))
  assert.deepEqual(first.names.filter((n) => /^(CLAUDE|ANTHROPIC)/.test(n)), [])
  step('it gets the song and the tools of the app, and neither files nor commands nor anything of another session')

  await button('接受').click()
  await saved()
  assert.deepEqual((await read()).tracks.at(-1).clips.map((c) => c.src), ['blocks/hats.js'])
  await page.keyboard.press('Escape')
  await page.locator('.clip', { hasText: 'pluck' }).last().click()
  await page.getByLabel('改哪几处').selectOption('one')
  const old = await block('pluck')
  await code.plan([
    ['draft_block', { block: 'pluck', code: 'note("c4").nope()' }],
    ['draft_block', { block: 'pluck', code: 'note("a4*4").s("square").decay(.1).sustain(0)' }],
    ['draft_block', { block: 'pluck', code: 'note("a4*8").s("square").decay(.1).sustain(0)' }],
    ['change_track', { track: '旋律', code: 'track.room(0.3)' }],
    '换成方波，加了混响。',
  ])
  await ask('更硬一点')
  await page.getByText('换成方波，加了混响。').waitFor()
  await page.getByRole('button', { name: /接受/ }).first().click()
  await saved()
  const now = await read()
  assert.equal(await block('pluck'), old)
  assert.deepEqual(now.tracks[2].clips.map((c) => c.src).sort(), ['blocks/pluck-2.js', 'blocks/pluck.js'])
  assert.equal(await block('pluck-2'), 'note("a4*8").s("square").decay(.1).sustain(0)')
  assert.equal(now.tracks[2].fx, 'track.room(0.3)')
  const second = (await code.runs())[1]
  assert.equal(second.args[second.args.indexOf('--resume') + 1], 'session-1')
  assert.match(second.prompt, /上一份草稿，用户接受了/)
  assert.equal(second.answers[0].isError, true)
  const run = page.locator('.ai-run').last()
  assert.match(await run.locator('summary').innerText(), /^Sonnet 5\.6 · \d+ 秒 · 4 步$/)
  await run.locator('summary').click()
  assert.deepEqual((await run.locator('.did > *').allInnerTexts()).map((t) => t.trim()), ['pluck 报错，重写', '渲染 pluck', '渲染 pluck-2', '修改 旋律 · 轨道效果'])
  step('it goes on with the conversation, mends its mistakes, and can change one clip alone')

  await code.plan([['set_tempo', { bpm: 132 }], ['draft_clip', { name: 'kick', track: '底鼓', startBar: 1, bars: 1, code: 's("bd*4")' }], ['set_tempo', { bpm: 90 }], '132 BPM，四拍底鼓。'])
  await ask('快一点，加底鼓')
  await page.getByText('132 BPM，四拍底鼓。').waitFor()
  assert.deepEqual((await code.runs())[2].answers.map((a) => Boolean(a.isError)), [false, false, true])
  await page.getByRole('button', { name: /接受/ }).first().click()
  await saved()
  assert.equal((await read()).bpm, 132)
  step('it can change the tempo first and then write to it')

  await code.plan(['混响来自轨道效果。'])
  await ask('混响在哪')
  await page.getByText('混响来自轨道效果。').waitFor()
  assert.equal(await page.getByRole('button', { name: /接受/ }).count(), 0)
  step('a question leaves no draft')

  await pick(page, '模型', 'Haiku 5.5')
  await code.plan([1500, 'hats 在', -700, '第 1 小节。', -1500, 'hats 在第 1 小节。'])
  await ask('踩镲在哪')
  const status = page.locator('.ai-step [role=status]')
  await status.getByText('思考中').waitFor()
  await page.locator('.ai-answer', { hasText: 'hats 在第 1 小节。' }).waitFor()
  await status.getByText('回复中').waitFor()
  await status.getByText('3 秒').waitFor()
  assert.ok(await page.getByRole('button', { name: '模型：Haiku 5.5 中' }).isDisabled())
  await page.locator('.ai-ai', { hasText: 'hats 在第 1 小节。' }).waitFor()
  const third = (await code.runs()).at(-1)
  assert.equal(third.args[third.args.indexOf('--model') + 1], 'claude-haiku-5-5')
  assert.equal(third.args[third.args.indexOf('--effort') + 1], 'medium')
  step('the model can be chosen, and the panel shows what happens while it works')

  await code.plan([5000, ['change_track', { track: '旋律', code: 'track.room(0.9)' }], '太晚了。'])
  await ask('慢慢来')
  await page.locator('.ai-step').waitFor()
  await button('停止').click()
  await page.getByText('已停止').waitFor()
  await page.locator('.ai-step').waitFor({ state: 'detached' })
  await code.plan({ error: "You've hit your session limit · resets 3pm" })
  await ask('再来')
  await page.getByText(/Claude Code 额度已用完：.*3pm/).waitFor()
  assert.equal((await code.runs()).length, 6)
  await code.plan({ noTools: true })
  await ask('写鼓')
  await page.getByText('Claude Code 没有连上软件，请重试').waitFor()
  step('a request can be stopped, and a used-up plan says when it goes on')

  await pick(page, '模型', 'Sonnet 5.6')
  await pick(page, '模型', '低')
  await openSettings(page, 'Agent')
  await page.getByRole('radio', { name: /Claude API/ }).check()
  await button('完成').click()
  await page.getByText('未设置 Claude API 密钥').waitFor()
  await page.reload()
  await page.getByText('未设置 Claude API 密钥').waitFor()
  await page.getByRole('button', { name: '模型：Sonnet 5.6 低' }).waitFor()
  await pick(page, '模型', 'Claude Code')
  await page.locator('.ai-needs').waitFor({ state: 'detached' })
  step('who answers is a choice that stays')

  assert.deepEqual(errors, [])
  step('no page errors')
} catch (e) {
  await page.screenshot({ path: path.join(tmpdir(), 'agent-failure.png') })
  console.error(e, errors, await page.locator('.ai-log').innerText().catch(() => ''))
  process.exitCode = 1
} finally {
  await close()
}
