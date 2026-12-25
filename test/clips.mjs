import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { openDemo, parseFile } from './browser.mjs'

/** Telling clips apart: names, colors and shared code. The browser at the left, and the knobs folded away. */
const { page, url, song, errors, close } = await openDemo()
page.setDefaultTimeout(8000)
const step = (name) => console.log(`ok  ${name}`)
const button = (name) => page.getByRole('button', { name, exact: true })
const clip = (track, index) => page.locator('.track').nth(track).locator('.clip').nth(index)
const row = (name) => page.locator('.browser .row', { hasText: name })
const title = async (track, index) => (await clip(track, index).locator('.clip-title').innerText()).replace(/\s+/g, ' ').trim()
const readClips = async (track) => parseFile(await readFile(path.join(song, 'song.json'), 'utf8')).tracks[track].clips
const saved = () => page.locator('.status').getByText('已保存').waitFor()
const rename = async (name) => {
  await page.keyboard.press('F2')
  await page.getByLabel('片段名称').fill(name)
  await page.keyboard.press('Enter')
  await saved()
}

try {
  await page.goto(url)
  await page.waitForFunction(() => document.querySelector('.clip') && !document.querySelector('.clip.waiting, .clip.rendering'), null, { timeout: 60_000 })
  assert.deepEqual([await title(2, 0), await title(2, 1), await title(0, 0)], ['pluck 1/2', 'pluck 2/2', 'groove'])
  await clip(2, 0).click()
  assert.match(await clip(2, 1).getAttribute('class'), /related/)
  step('clips that share code say so, and one points at the other')

  await rename('前奏')
  assert.deepEqual([await title(2, 0), await title(2, 1)], ['前奏 1/2', 'pluck 2/2'])
  assert.deepEqual((await readClips(2)).map((c) => c.name), ['前奏', undefined])
  await clip(2, 1).click({ modifiers: ['Shift'] })
  await rename('旋律 1')
  assert.deepEqual([await title(2, 0), await title(2, 1)], ['旋律 1 1/2', '旋律 2 2/2'])
  await page.keyboard.press('Control+z')
  await rename('')
  assert.deepEqual([await title(2, 0), await title(2, 1)], ['pluck 1/2', 'pluck 2/2'])
  step('clips have names of their own, several at once count up, and an empty name brings the default back')

  await clip(2, 1).click()
  await clip(2, 1).click({ button: 'right' })
  await page.getByRole('menuitem', { name: '颜色 5' }).click()
  await saved()
  assert.match(await clip(2, 1).getAttribute('class'), /hue-4/)
  assert.match(await clip(2, 0).getAttribute('class'), /hue-2/)
  assert.equal((await readClips(2))[1].color, 4)
  await clip(2, 1).click({ button: 'right' })
  await page.getByRole('menuitem', { name: '轨道颜色' }).click()
  await saved()
  assert.equal('color' in (await readClips(2))[1], false)
  await button('设为独立').click()
  await saved()
  assert.deepEqual([await title(2, 0), await title(2, 1)], ['pluck', 'pluck-2'])
  step('a clip can have its own color and its own code')

  const names = async (group) => (await page.locator(`.browser section[aria-label="${group}"] .row span`).allInnerTexts())
  assert.deepEqual(await names('代码块'), ['chords', 'groove', 'pluck', 'pluck-2'])
  await row('groove').click()
  assert.equal(await clip(0, 0).getAttribute('aria-pressed'), 'true')
  await page.keyboard.press('Delete')
  await saved()
  assert.deepEqual(await names('未使用'), ['groove'])
  await row('groove').dragTo(page.locator('.lane').nth(0), { targetPosition: { x: 56 * 8 + 4, y: 30 } })
  await saved()
  assert.deepEqual((await readClips(0)).map(({ src, startBar, bars }) => [src, startBar, bars]), [['blocks/groove.js', 9, 4]])
  assert.equal(await page.locator('.browser section[aria-label="未使用"]').count(), 0)
  step('the browser finds clips, keeps what is not used any more, and puts it back by a drag')

  await button('收起旋钮').click()
  assert.equal(await page.locator('.knobs').count(), 0)
  await page.locator('.rack-bar').click()
  await page.getByRole('button', { name: '包络', exact: true }).click()
  assert.equal(await page.getByRole('slider', { name: '起音' }).count(), 0)
  await page.reload()
  await clip(0, 0).click()
  await page.locator('.device-title').first().waitFor()
  assert.equal(await page.getByRole('slider', { name: '起音' }).count(), 0)
  await page.keyboard.press('Control+b')
  assert.equal(await page.locator('.browser').isVisible(), false)
  step('the knobs fold away as a whole or by group, and stay that way')

  assert.deepEqual(errors, [])
  step('no page errors')
} catch (e) {
  await page.screenshot({ path: path.join(tmpdir(), 'clips-failure.png') })
  console.error(e, errors)
  process.exitCode = 1
} finally {
  await close()
}
