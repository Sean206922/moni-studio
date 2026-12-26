import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtemp, readdir, readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { choose, openDemo, nameSong } from './browser.mjs'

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
const offer = page.getByRole('toolbar', { name: '在这里添加' })
const tags = async () => (await page.locator('.ai-about .target').allInnerTexts()).map((t) => t.trim())
/** Drags over empty space, from a bar on one track to a bar on the same or another one. */
const sweep = async (from, startBar, to, endBar) => {
  const at = async (index, bar) => {
    const box = await lane(index).boundingBox()
    return [box.x + bar * 56, box.y + 40]
  }
  await page.mouse.move(...(await at(from, startBar)))
  await page.mouse.down()
  await page.mouse.move(...(await at(to, endBar)), { steps: 6 })
  await page.mouse.up()
}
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
  assert.equal(await lane(3).getByRole('button').count() + (await offer.count()), 0)
  assert.deepEqual(await tags(), ['整首歌'])
  await lane(3).click({ position: { x: 56 * 6 + 5, y: 5 } })
  assert.deepEqual((await offer.getByRole('button').allInnerTexts()).map((t) => t.trim()), ['新建片段', '新建鼓组', '导入', '录音', '用 Agent 编写'])
  assert.deepEqual(await tags(), ['轨道 4 · 7–10 小节'])
  await page.keyboard.press('Escape')
  await offer.waitFor({ state: 'detached' })
  assert.equal(await page.locator('.spot').count(), 0)
  assert.deepEqual(await tags(), ['整首歌'])
  step('an empty track says nothing until a place is chosen, and Esc lets go of it')

  await sweep(3, 2.2, 3, 7.8)
  assert.deepEqual(await tags(), ['轨道 4 · 3–8 小节'])
  const spot = await page.locator('.spot').boundingBox()
  assert.ok(Math.abs(spot.width - 6 * 56) < 3, `${spot.width}`)
  await page.locator('.ai').getByRole('button', { name: /^取消选择/ }).click()
  await offer.waitFor({ state: 'detached' })
  assert.equal(await page.locator('.spot').count(), 0)
  await sweep(3, 1.5, 0, 9.5)
  assert.equal(await page.locator('.clip[aria-pressed=true]').count(), 4)
  await page.getByRole('button', { name: '取消选择 chords' }).click()
  assert.equal(await page.locator('.clip[aria-pressed=true]').count(), 3)
  await page.keyboard.press('Escape')
  step('a drag selects a stretch or the clips it touches, and the tags of the agent are the same selection')

  await page.getByLabel('对 Agent 说').pressSequentially('把 @plu')
  await page.getByRole('option', { name: /pluck/ }).waitFor()
  await page.keyboard.press('Enter')
  assert.deepEqual(await tags(), ['pluck'])
  assert.equal(await page.locator('.clip[aria-pressed=true]').count(), 2)
  assert.equal(await page.getByLabel('对 Agent 说').inputValue(), '把 ')
  await page.getByLabel('对 Agent 说').fill('')
  await page.locator('.head').nth(0).click({ position: { x: 20, y: 66 } })
  assert.deepEqual(await tags(), ['鼓和贝斯'])
  await page.getByText('鼓和贝斯 · 轨道效果').waitFor()
  await page.keyboard.press('Escape')
  assert.equal(await page.locator('.code').isVisible(), false)
  step('an @ selects as well, and so does a click on the head of a track')

  await lane(3).click({ position: { x: 56 * 6 + 5, y: 5 } })
  await offer.getByRole('button', { name: '新建片段' }).click()
  await saved()
  assert.deepEqual(await clips(song, 3), [['blocks/轨道4.js', 7, 4]])
  await lane(3).click({ position: { x: 56 * 4 + 5, y: 5 } })
  await offer.getByRole('button', { name: '新建片段' }).click()
  await saved()
  assert.deepEqual(await clips(song, 3), [['blocks/轨道4.js', 7, 4], ['blocks/轨道4-2.js', 5, 2]])
  step('new code lands at the marked place, and stops before the next clip')

  await lane(3).click({ position: { x: 56 * 11 + 5, y: 5 }, button: 'right' })
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.getByRole('menuitem', { name: '导入', exact: true }).click()])
  await chooser.setFiles([tone('Hook 1.mp3')])
  await page.locator('.clip', { hasText: 'Hook-1' }).waitFor()
  await saved()
  const [src, startBar] = (await clips(song, 3)).at(-1)
  assert.deepEqual([src, startBar], ['audio/Hook-1.wav', 12])
  assert.equal((await readFile(path.join(song, src))).toString('latin1', 0, 4), 'RIFF')
  await page.locator('.whole-sound canvas').waitFor()
  assert.match(await page.locator('.ai .target').last().innerText(), /Hook-1/)
  step('an MP3 can be picked from a dialog, and the agent offers to write something for it')

  await page.locator('.cm-content, .nothing, .whole-sound').first().waitFor()
  await stop()
  await button('旋律：静音').click()
  await page.getByText(/未保存，重试中/).waitFor()
  await restart()
  await saved()
  assert.equal(JSON.parse(await readFile(path.join(song, 'song.json'), 'utf8')).tracks[2].mute, true)
  step('a page that stayed open saves again after the service was restarted')

  await button('新建歌曲').click()
  await nameSong(page, '新歌')
  assert.equal(await page.locator('.clip').count(), 0)
  await lane(0).dblclick({ position: { x: 5, y: 30 } })
  await page.locator('.clip', { hasText: '轨道1' }).waitFor()
  await saved()
  await page.locator('h1').dblclick()
  await page.getByLabel('歌曲名称').fill('夜车')
  await page.keyboard.press('Enter')
  await page.locator('h1', { hasText: '夜车' }).waitFor()
  assert.deepEqual(await clips(path.join(songs, '夜车'), 0), [['blocks/轨道1.js', 1, 4]])
  for (let i = 0; i < 4; i++) {
    await page.locator('.head').first().click({ button: 'right', position: { x: 20, y: 66 } })
    await page.getByRole('menuitem', { name: '删除轨道' }).click()
    await page.locator('.lane').nth(3 - i).waitFor({ state: 'detached' })
  }
  await choose(page, '创建', '新建片段')
  await saved()
  assert.deepEqual((await clips(path.join(songs, '夜车'), 0)).length, 1)
  await page.locator('.browser .row', { hasText: 'demo-song' }).first().click()
  await page.locator('.clip', { hasText: 'groove' }).waitFor()
  assert.deepEqual(await readdir(songs), ['夜车'])
  step('a new song starts blank, gets a name, works without any track, and the old one opens again')

  const second = await page.context().newPage()
  await second.goto(url)
  await second.locator('.clip').first().waitFor()
  await page.getByText('这首歌已在另一个页面打开').waitFor()
  step('an older page of the same song stops saving and says so')

  const unexpected = errors.filter((e) => !/ERR_CONNECTION|ERR_SOCKET_NOT_CONNECTED|Failed to fetch|decode/.test(e))
  assert.deepEqual(unexpected, [])
  step('no unexpected page errors')
} catch (e) {
  await page.screenshot({ path: path.join(tmpdir(), 'entries-failure.png') })
  console.error(e, errors)
  process.exitCode = 1
} finally {
  await close()
}
