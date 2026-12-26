import assert from 'node:assert/strict'
import { mkdtemp, readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { openDemo } from './browser.mjs'
import { fakeClaudeCode } from './fake-claude-code.mjs'

/** Many drafts at once: by section, heard at once, decided in parts. */
const code = await fakeClaudeCode({ signedIn: true })
const home = await mkdtemp(path.join(tmpdir(), 'music-ide-home-'))
const { MUSIC_IDE_SONGS: _, CLAUDECODE: __, ...env } = process.env
const { page, url, errors, close } = await openDemo({ blank: true, agent: null, env: { ...env, HOME: home, USERPROFILE: home, PATH: code.dir + path.delimiter + process.env.PATH } })
page.setDefaultTimeout(8000)
const step = (name) => console.log(`ok  ${name}`)
const button = (name) => page.getByRole('button', { name, exact: true }).first()
const ask = async (text) => {
  await page.getByLabel('对 Agent 说').fill(text)
  await page.keyboard.press('Enter')
}
const saved = async () => {
  await page.waitForTimeout(400)
  await page.locator('.status').getByText('已保存').waitFor()
}
const clips = async () => {
  await saved()
  const song = JSON.parse(await readFile(path.join(home, 'Music/music-ide/未命名/song.json'), 'utf8'))
  return song.tracks.flatMap((t) => t.clips.map((c) => c.src.slice(7, -3)))
}
const sections = () => page.locator('.review-strip button').evaluateAll((all) => all.map((b) => b.getAttribute('aria-label')))
const BEATS = ['bd*4', '~ sd', 'hh*8', 'a1*8']
const clip = (name, track, startBar, bars = 4) => ['draft_clip', { name, track: `轨道 ${track}`, startBar, bars, code: track === 4 ? `note("a1*8").s("sawtooth").lpf(${300 + startBar})` : `s("${BEATS[track - 1]}").gain(${(5 + (startBar % 4)) / 10})` }]
const play = () => page.locator('.icon.play').getAttribute('aria-pressed')

try {
  await page.goto(url)
  await page.locator('.head').first().waitFor()
  await code.plan(
    [clip('intro', 1, 1), 2500, clip('intro-hat', 3, 1), clip('kick', 1, 9), clip('kick-b', 1, 13), clip('snare', 2, 9, 8), clip('bass', 4, 9), clip('bass-b', 4, 13), clip('end', 1, 25), ['change_track', { track: '轨道 4', code: 'track.room(0.3)' }], '三段都写好了。'],
    ['改好了。'],
  )
  await ask('写一首')
  await page.locator('.review-strip button').waitFor()
  await page.locator('.review-strip button').click()
  assert.equal(await play(), 'true')
  assert.ok(await page.locator('.draft-bar .apply').isDisabled())
  step('what is finished can be heard while the agent still writes')

  await page.getByText('三段都写好了。').waitFor({ timeout: 30_000 })
  assert.deepEqual(await sections(), ['第 1–4 小节，2 处改动', '第 9–16 小节，5 处改动', '第 25–28 小节，1 处改动'])
  assert.equal(await page.locator('.code .cm-content').count(), 0)
  if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT })
  await page.keyboard.down('o')
  assert.equal(await button('原版').getAttribute('aria-pressed'), 'true')
  await page.keyboard.up('o')
  assert.equal(await button('草稿').getAttribute('aria-pressed'), 'true')
  await page.getByRole('button', { name: /^接受此段/ }).first().click()
  assert.deepEqual((await clips()).sort(), ['intro', 'intro-hat'])
  assert.deepEqual(await sections(), ['第 9–16 小节，5 处改动', '第 25–28 小节，1 处改动'])
  assert.equal(await page.locator('.review-strip [aria-pressed=true]').getAttribute('aria-label'), '第 9–16 小节，5 处改动')
  assert.equal(await play(), 'true')
  step('one section is taken over, and the next one plays')

  assert.deepEqual(await page.locator('.draft-rows .chip').allInnerTexts().then((all) => all.map((t) => t.replace(/\s+/g, ' ').trim())), ['轨道 1 2', '轨道 2', '轨道 4 2'])
  await page.locator('.clip.draft', { hasText: 'snare' }).click()
  await page.locator('.draft-of').getByText('snare').waitFor()
  await page.locator('.code .cm-content', { hasText: '~ sd' }).waitFor()
  if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT.replace('.png', '-code.png') })
  await button('收起代码').click()
  await button('拒绝 轨道 4').click()
  assert.deepEqual(await sections(), ['第 9–16 小节，3 处改动', '第 25–28 小节，1 处改动'])
  await page.keyboard.press('Control+Enter')
  assert.deepEqual((await clips()).sort(), ['intro', 'intro-hat', 'kick', 'kick-b', 'snare'])
  step('one track of a section can be left out')

  await page.reload()
  await page.locator('.review-strip button').waitFor()
  assert.deepEqual(await sections(), ['第 25–28 小节，1 处改动'])
  await page.getByRole('button', { name: /^全部拒绝/ }).first().click()
  await page.locator('.review-strip').waitFor({ state: 'detached' })
  await code.plan(['好的。'])
  await ask('谢谢')
  await page.getByText('好的。').waitFor()
  assert.match((await code.runs()).at(-1).prompt, /用户接受了 intro、intro-hat、kick、kick-b、snare，拒绝了 bass、bass-b、end、轨道 4 · 轨道效果/)
  assert.equal((await clips()).length, 5)
  step('what is not decided yet is there after a reload, and the agent hears what was taken and what not')

  assert.deepEqual(errors, [])
  step('no page errors')
} catch (e) {
  await page.screenshot({ path: path.join(tmpdir(), 'review-failure.png') })
  console.error(e, errors, await page.locator('.ai-log').innerText().catch(() => ''))
  process.exitCode = 1
} finally {
  await close()
}
