import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtemp, readdir, readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { openDemo } from './browser.mjs'

/** Every way into an empty place, a new song, two pages, and a service that goes away. */
const home = await mkdtemp(path.join(tmpdir(), 'music-ide-home-'))
const songs = path.join(home, 'songs')
const { page, url, song, errors, close, restart, stop } = await openDemo({
  env: { ...process.env, HOME: home, USERPROFILE: home, MUSIC_IDE_SONGS: songs },
})
page.setDefaultTimeout(8000)
const step = (name) => console.log(`ok  ${name}`)
const button = (name) => page.getByRole('button', { name, exact: true })
const lane = (index) => page.locator('.lane').nth(index)
const saved = () => page.locator('.status').getByText('已保存').waitFor()
const clips = async (dir, index) =>
  JSON.parse(await readFile(path.join(dir, 'song.json'), 'utf8')).tracks[index].clips.map(({ src, startBar, bars }) => [src, startBar, bars])
/** Two seconds of a tone, as MP3 when ffmpeg is there. */
const tone = (name) => {
  const file = path.join(home, name)
  execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'sine=440:d=2', file])
  return file
}

try {
  await page.goto(url)
  await page.locator('.clip').first().waitFor()
  await button('添加轨道').click()
  assert.deepEqual(await lane(3).getByRole('button').allInnerTexts(), ['让 Agent 写', '写代码', '导入音频'].map((t) => t))
  assert.match(await page.locator('.ai .target').last().innerText(), /轨道 4，第 1 小节起/)
  step('a new track offers all three ways to fill it')

  await lane(3).click({ position: { x: 56 * 6 + 5, y: 5 } })
  await lane(3).getByRole('button', { name: '写代码' }).click()
  await saved()
  assert.deepEqual(await clips(song, 3), [['blocks/block.js', 7, 4]])
  await lane(3).click({ position: { x: 56 * 4 + 5, y: 5 } })
  await page.locator('.nothing').getByRole('button', { name: '写代码' }).click()
  await saved()
  assert.deepEqual(await clips(song, 3), [['blocks/block.js', 7, 4], ['blocks/block-2.js', 5, 2]])
  step('new code lands at the marked place, and stops before the next clip')

  await lane(3).click({ position: { x: 56 * 11 + 5, y: 5 }, button: 'right' })
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.getByRole('menuitem', { name: '导入音频' }).click()])
  await chooser.setFiles([tone('Hook 1.mp3')])
  await page.locator('.clip', { hasText: 'Hook-1' }).waitFor()
  await saved()
  const [src, startBar] = (await clips(song, 3)).at(-1)
  assert.deepEqual([src, startBar], ['audio/Hook-1.wav', 12])
  assert.equal((await readFile(path.join(song, src))).toString('latin1', 0, 4), 'RIFF')
  await page.locator('.nothing').getByText('导入的音频').waitFor()
  assert.match(await page.locator('.ai .target').last().innerText(), /新轨道，第 12 小节起，配 Hook-1/)
  step('an MP3 can be picked from a dialog, and the agent offers to write something for it')

  await page.locator('.cm-content, .nothing').first().waitFor()
  await stop()
  await button('旋律：静音').click()
  await page.getByText(/没有保存，正在重试/).waitFor()
  await restart()
  await saved()
  assert.equal(JSON.parse(await readFile(path.join(song, 'song.json'), 'utf8')).tracks[2].mute, true)
  step('a page that stayed open saves again after the service was restarted')

  await page.locator('.song-name').click()
  await page.getByRole('menuitem', { name: '新建歌曲' }).click()
  await page.getByLabel('新歌的名字').fill('夜车')
  await page.keyboard.press('Enter')
  await page.locator('.song-name', { hasText: '夜车' }).waitFor()
  await lane(0).getByRole('button', { name: '写代码' }).click()
  await saved()
  assert.deepEqual(await clips(path.join(songs, '夜车'), 0), [['blocks/block.js', 1, 4]])
  await page.locator('.head').first().click({ button: 'right', position: { x: 20, y: 66 } })
  await page.getByRole('menuitem', { name: '删除轨道' }).click()
  await page.getByText('已删除轨道').waitFor()
  await page.locator('.more').getByRole('button', { name: '写代码' }).click()
  await saved()
  assert.deepEqual((await clips(path.join(songs, '夜车'), 0)).length, 1)
  await page.locator('.song-name').click()
  await page.getByRole('menuitem', { name: path.dirname(song) }).click()
  await page.locator('.clip', { hasText: 'groove' }).waitFor()
  assert.deepEqual(await readdir(songs), ['夜车'])
  step('a new song starts empty, works without any track, and the old one opens again')

  const second = await page.context().newPage()
  await second.goto(url)
  await second.locator('.clip').first().waitFor()
  await page.getByText('这首歌已经在另一个页面打开').waitFor()
  step('an older page of the same song stops saving and says so')

  const unexpected = errors.filter((e) => !/ERR_CONNECTION|Failed to fetch|decode/.test(e))
  assert.deepEqual(unexpected, [])
  step('no unexpected page errors')
} catch (e) {
  await page.screenshot({ path: path.join(tmpdir(), 'entries-failure.png') })
  console.error(e, errors)
  process.exitCode = 1
} finally {
  await close()
}
