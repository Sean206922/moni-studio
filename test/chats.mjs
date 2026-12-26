import assert from 'node:assert/strict'
import { mkdtemp, readdir, readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { choose, more, openDemo } from './browser.mjs'
import { fakeClaudeCode } from './fake-claude-code.mjs'

/** Conversations belong to a song and stay with it. */
const code = await fakeClaudeCode({ signedIn: true })
const home = await mkdtemp(path.join(tmpdir(), 'music-ide-home-'))
const { MUSIC_IDE_SONGS: _, CLAUDECODE: __, ...env } = process.env
const { page, url, errors, close } = await openDemo({ blank: true, agent: null, env: { ...env, HOME: home, USERPROFILE: home, PATH: code.dir + path.delimiter + process.env.PATH } })
page.setDefaultTimeout(8000)
const step = (name) => console.log(`ok  ${name}`)
const button = (name) => page.getByRole('button', { name, exact: true })
const title = (name) => page.locator('h1').getByText(name, { exact: true }).waitFor()
const songs = path.join(home, 'Music', 'music-ide')
const ask = async (text) => {
  await page.getByLabel('对 Agent 说').fill(text)
  await page.keyboard.press('Enter')
}
const saved = async () => {
  await page.waitForTimeout(400)
  await page.locator('.status').getByText('已保存').waitFor()
}
const said = () => page.locator('.ai-log p').allInnerTexts()
const chats = () => page.locator('.row.chat span').allInnerTexts()
const clip = (name, track, bars = 1) => ['draft_clip', { name, track, startBar: 1, bars, code: 's("bd*4")' }]
const accept = () => page.getByRole('button', { name: /^(全部)?接受/ }).first()

try {
  await page.goto(url)
  await title('未命名')
  await code.plan([clip('kick', '轨道 1'), '写了底鼓。'], [clip('snare', '轨道 2'), clip('hat', '轨道 3'), '加了军鼓和踩镲。'])
  await ask('写底鼓')
  await page.getByText('写了底鼓。').waitFor()
  await accept().click()
  await page.getByText('已接受 kick').waitFor()
  await ask('再加两样')
  await page.getByText('加了军鼓和踩镲。').waitFor()
  await saved()
  assert.deepEqual(await chats(), ['写底鼓'])

  await choose(page, '文件', '重命名')
  await page.getByLabel('歌曲名称').fill('夜车')
  await page.keyboard.press('Enter')
  await title('夜车')
  const before = await said()
  assert.equal(before.length, 5)
  assert.equal(await page.locator('.clip.draft').count(), 2)
  assert.equal(await page.locator('dialog').count(), 0)
  assert.deepEqual(await readdir(songs), ['夜车'])
  await page.locator('.song', { hasText: '夜车' }).waitFor()
  step('another name for the song leaves the conversation and its drafts alone')

  await saved()
  await page.reload()
  await title('夜车')
  await page.getByText('加了军鼓和踩镲。').waitFor()
  assert.deepEqual(await said(), before)
  await page.locator('.clip.draft').nth(1).waitFor()
  await accept().click()
  await page.getByText('已接受 snare、hat').waitFor()
  assert.equal(await page.locator('.clip:not(.draft)').count(), 3)
  await code.plan(['好的。'])
  await ask('谢谢')
  await page.getByText('好的。').waitFor()
  const third = (await code.runs()).at(-1)
  assert.equal(third.args[third.args.indexOf('--resume') + 1], 'session-1')
  assert.ok(!third.args.includes('--fork-session'))
  assert.match(third.prompt, /上一份草稿，用户接受了/)
  step('after a reload everything is back: what was said, the drafts, and what the agent remembers')

  await more(page, '新对话')
  assert.deepEqual(await said(), [])
  await code.plan(['F 小调。'])
  await ask('什么调')
  await page.getByText('F 小调。').waitFor()
  assert.ok(!(await code.runs()).at(-1).args.includes('--resume'))
  assert.deepEqual(await chats(), ['什么调', '写底鼓'])
  await page.locator('.row.chat', { hasText: '写底鼓' }).click()
  await page.getByText('谢谢').waitFor()
  await page.locator('.row.chat', { hasText: '写底鼓' }).press('F2')
  await page.getByLabel('对话名称').fill('鼓')
  await page.keyboard.press('Enter')
  await page.getByRole('button', { name: '对话：鼓' }).waitFor()
  await saved()
  await page.locator('.row.chat', { hasText: '什么调' }).click({ button: 'right' })
  await page.getByRole('menuitem', { name: '删除' }).click()
  await page.getByRole('dialog').getByRole('button', { name: '删除' }).click()
  await page.waitForFunction(() => document.querySelectorAll('.row.chat').length === 1)
  await saved()
  assert.equal((await readdir(path.join(songs, '夜车', 'chats'))).length, 1)
  step('a song has several conversations, which can be named and deleted')

  await choose(page, '文件', '另存为')
  await page.getByLabel('歌曲名称').fill('夜车 2')
  await page.keyboard.press('Enter')
  await title('夜车 2')
  await code.plan([['get_song', {}], '还在。'])
  await ask('还在吗')
  await page.getByText('还在。', { exact: true }).waitFor({ timeout: 15_000 })
  const fork = (await code.runs()).at(-1)
  assert.ok(fork.args.includes('--fork-session'))
  assert.equal(Boolean(fork.answers[0].isError), false)
  await saved()
  const [file] = await readdir(path.join(songs, '夜车', 'chats'))
  assert.ok(!(await readFile(path.join(songs, '夜车', 'chats', file), 'utf8')).includes('还在吗'))
  step('a copy of the song goes on with a copy of the conversation')

  await code.plan([5000, '太晚了。'])
  await ask('慢慢来')
  await page.locator('.ai-step').waitFor()
  await page.locator('.song', { hasText: '夜车' }).filter({ hasNotText: '夜车 2' }).locator('.row').click()
  await page.getByText('Agent 正在工作，请先停止').waitFor()
  await button('停止').click()
  await page.locator('.ai-step').waitFor({ state: 'detached' })
  await page.locator('.row.chat').nth(1).waitFor()
  await page.locator('.song', { hasText: '夜车' }).filter({ hasNotText: '夜车 2' }).locator('.row').click()
  await title('夜车')
  await page.getByText('谢谢').waitFor()
  assert.ok(!(await said()).includes('还在吗'))
  if (process.env.SHOT) {
    await page.locator('.browser').screenshot({ path: process.env.SHOT })
    await page.screenshot({ path: `${process.env.SHOT}.full.png` })
  }
  step('another song opens with its own last conversation, but not while the agent works')

  assert.deepEqual(errors, [])
  step('no page errors')
} catch (e) {
  await page.screenshot({ path: path.join(tmpdir(), 'chats-failure.png') })
  console.error(e, errors, await page.locator('.ai-log').innerText().catch(() => ''))
  process.exitCode = 1
} finally {
  await close()
}
