import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { exportSong, openDemo, parseFile } from './browser.mjs'

/** Automation: lines over the clips, what they do to an export, and that playback does the same. */
const { page, url, song, errors, close } = await openDemo({ record: true })
page.setDefaultTimeout(10_000)
const step = (name) => console.log(`ok  ${name}`)
const saved = () => page.locator('.status').getByText('已保存').waitFor()
const RATE = 44100
const BAR = (4 * 60 * RATE) / 132
const ZOOM = 56
const samplesOf = (wav) => Float32Array.from({ length: (wav.length - 44) / 6 }, (_, i) => wav.readIntLE(44 + i * 6, 3) / 0x7fffff)
const mix = async () => samplesOf(await readFile(await (await exportSong(page)).path()))
const level = (x, bar, length = 0.25) => {
  const part = x.subarray(Math.round((bar - 1) * BAR), Math.round((bar - 1 + length) * BAR))
  return 10 * Math.log10(part.reduce((sum, v) => sum + v * v, 0) / part.length)
}
const lane = (index) => page.locator('.track').nth(index).locator('.automation')
/** `height` is from 0 at the bottom to 1 at the top. */
const spot = async (index, bar, height) => {
  const box = await lane(index).boundingBox()
  return { x: box.x + (bar - 1) * ZOOM + 0.5, y: box.y + 7 + (1 - height) * (box.height - 14) }
}
const click = async (index, bar, height, options) => {
  const { x, y } = await spot(index, bar, height)
  await page.mouse.click(x, y, options)
}
const points = (index) => lane(index).locator('circle').evaluateAll((all) => all.map((c) => c.dataset.point.split(' ').map(Number)))
const file = async () => parseFile(await readFile(path.join(song, 'song.json'), 'utf8'))

try {
  await page.goto(url)
  await page.waitForFunction(() => document.querySelector('.clip') && !document.querySelector('.clip.waiting, .clip.rendering'), null, { timeout: 60_000 })
  // The chords alone sound all the time.
  await page.getByRole('button', { name: '和弦：独奏' }).click()
  const plain = await mix()
  const fader = (await file()).tracks[1].volume

  await page.keyboard.press('a')
  await click(1, 3, 0.8)
  await click(1, 7, 0.4)
  await saved()
  const [[from, high], [to, low]] = await points(1)
  assert.deepEqual([from, to], [3, 7])
  assert.deepEqual((await file()).tracks[1].automation.volume, [{ bar: 3, value: high }, { bar: 7, value: low }])
  const ridden = await mix()
  const change = (bar) => level(ridden, bar) - level(plain, bar)
  const wanted = (gain) => 20 * Math.log10(gain / fader)
  assert.ok(Math.abs(change(1) - wanted(high)) < 0.1, `${change(1)} ${wanted(high)}`)
  assert.ok(Math.abs(change(8) - wanted(low)) < 0.1, `${change(8)} ${wanted(low)}`)
  const middle = 2 * (0.6 ** 3)
  assert.ok(Math.abs(change(4.875) - wanted(middle)) < 0.3, `${change(4.875)} ${wanted(middle)}`)
  assert.equal(await page.locator('.track').nth(1).getByLabel('音量').first().isDisabled(), true)
  step('a line for the volume is what the export plays')

  // From the middle of the ramp, so that playback has to start inside of it.
  await page.locator('.ruler').click({ position: { x: ZOOM * 4 + 1, y: 12 } })
  await page.evaluate(() => (recorded.length = 0))
  await page.keyboard.press(' ')
  await page.waitForTimeout(6200)
  await page.keyboard.press(' ')
  const heard = Float32Array.from((await page.evaluate(() => recorded.flatMap((block) => [...block]))))
  const begin = heard.findIndex((v) => Math.abs(v) > 1e-3)
  const live = heard.subarray(begin)
  for (const bar of [1, 2, 3]) {
    const off = level(live, bar) - level(ridden, bar + 4)
    assert.ok(Math.abs(off) < 0.4, `bar ${bar}: ${off}`)
  }
  step('playback from the middle of a ramp sounds the same')

  const grab = await spot(1, 7, 0.4)
  await page.mouse.move(grab.x, grab.y)
  await page.mouse.down()
  await page.mouse.move(grab.x + 2 * ZOOM, grab.y - 10, { steps: 4 })
  await page.mouse.up()
  assert.equal((await points(1))[1][0], 9)
  await page.keyboard.press('Control+z')
  assert.deepEqual(await points(1), [[3, high], [7, low]])
  const second = await spot(1, 7, 0.4)
  await page.mouse.dblclick(second.x, second.y)
  assert.deepEqual(await points(1), [[3, high]])
  await click(1, 3, 0.8, { button: 'right' })
  await page.getByRole('menuitem', { name: '清除自动化' }).click()
  assert.deepEqual(await points(1), [])
  assert.equal(await page.locator('.track').nth(1).getByLabel('音量').first().isDisabled(), false)
  step('points move, go away one by one or together, and undo brings them back')

  await page.getByRole('button', { name: '和弦：轨道效果' }).click()
  await page.getByRole('slider', { name: '低通', exact: true }).click({ button: 'right' })
  assert.equal(await page.locator('.track').nth(1).locator('.ride-picker select').inputValue(), 'lpf')
  await click(1, 5, 1)
  await click(1, 6, 0.1)
  await page.getByRole('button', { name: '低通：自动化' }).waitFor()
  const filtered = await mix()
  assert.ok(Math.abs(level(filtered, 2) - level(plain, 2)) < 0.5, `${level(filtered, 2) - level(plain, 2)}`)
  assert.ok(level(filtered, 7) - level(plain, 7) < -10, `${level(filtered, 7) - level(plain, 7)}`)
  step('a knob opens its lane, and the filter follows it')

  await page.locator('.track.master .ride-picker select').selectOption('volume')
  await click(3, 1, 0)
  const silent = await mix().catch(() => null)
  assert.ok(!silent || silent.every((v) => Math.abs(v) < 1e-3))
  step('the master has lanes too')

  await page.keyboard.press('a')
  assert.equal(await page.locator('.automation').count(), 0)
  assert.deepEqual(errors, [])
} catch (e) {
  await page.screenshot({ path: '/tmp/rides-fail.png' })
  throw e
} finally {
  await close()
}
