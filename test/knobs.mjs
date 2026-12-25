import assert from 'node:assert/strict'
import { readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { exportSong, openDemo, parseFile } from './browser.mjs'

/** Knobs and code, many clips at once, and effects on a whole track. Everything with the mouse and keyboard. */
const { page, url, song, errors, close } = await openDemo({ record: true })
page.setDefaultTimeout(8000)
const step = (name) => console.log(`ok  ${name}`)
const button = (name) => page.getByRole('button', { name, exact: true })
const knob = (name) => page.locator('.knobs').getByRole('slider', { name, exact: true })
const clip = (track, index) => page.locator('.track').nth(track).locator('.clip').nth(index)
const code = (id) => readFile(path.join(song, 'blocks', `${id}.js`), 'utf8')
const readSong = async () => parseFile(await readFile(path.join(song, 'song.json'), 'utf8'))
const settled = async () => {
  await page.waitForFunction(() => !document.querySelector('.clip.waiting, .clip.rendering'), null, { timeout: 60_000 })
  await page.locator('.status').getByText('已保存').waitFor()
}
const turn = async (name, pixels) => {
  await knob(name).scrollIntoViewIfNeeded()
  const box = await knob(name).boundingBox()
  await page.mouse.move(box.x + 20, box.y + 18)
  await page.mouse.down()
  await page.mouse.move(box.x + 20, box.y + 18 - pixels / 2, { steps: 4 })
  await page.mouse.move(box.x + 20, box.y + 18 - pixels, { steps: 4 })
  await page.mouse.up()
}
const text = () => page.locator('.cm-content').innerText()
const loudness = async (from, to) => {
  const file = await exportSong(page)
  const wav = await readFile(await file.path())
  const at = (s) => 44 + Math.round(s * 44100) * 6
  let [sum, steps, last] = [0, 0, 0]
  for (let i = at(from); i < at(to); i += 6) {
    const now = wav.readIntLE(i, 3) / 0x7fffff
    sum += now ** 2
    steps += (now - last) ** 2
    last = now
  }
  // Steps between samples are what high notes are made of.
  return { rms: Math.sqrt(sum / ((to - from) * 44100)), brightness: Math.sqrt(steps / sum) }
}

try {
  await page.goto(url)
  await settled()
  const original = { groove: await code('groove'), pluck: await code('pluck'), chords: await code('chords') }

  await clip(0, 0).click()
  assert.deepEqual(await page.locator('.chips button').allInnerTexts(), ['全部', 'sbd', 'white 1', 'white 2', 'sawtooth'])
  await page.locator('.chips').getByText('sawtooth').click()
  assert.equal(await knob('低通').getAttribute('aria-valuetext'), '520 Hz')
  await turn('低通', 40)
  await settled()
  const lpf = Number(/lpf\((\d+)\)/.exec(await code('groove'))[1])
  assert.ok(lpf > 1500 && lpf < 2600, `lpf ${lpf}`)
  assert.equal(await code('groove'), original.groove.replace('lpf(520)', `lpf(${lpf})`))
  assert.match(await text(), new RegExp(`lpf\\(${lpf}\\)`))
  step('a knob changes its number in the code, on disk and in the editor, and nothing else')

  await page.keyboard.press('Control+z')
  await settled()
  assert.equal(await code('groove'), original.groove)
  await page.keyboard.press('Control+y')
  await settled()
  assert.match(await code('groove'), new RegExp(`lpf\\(${lpf}\\)`))
  await page.keyboard.press('Control+z')
  await settled()
  step('one undo takes the whole turn back, code and all')

  await page.locator('.cm-content').getByText('swingBy').click()
  assert.equal(await page.locator('.chips [aria-pressed=true]').innerText(), 'white 2')
  const byCode = page.locator('.knobs').getByRole('button', { name: '音量：由代码控制' })
  await byCode.click()
  assert.equal(await page.evaluate(() => getSelection().toString()), '"[.05 .14 .08 .18]*4"')
  step('the cursor chooses the sound, and a pattern stays with the code')

  await page.locator('.chips').getByText('white 1').click()
  await turn('失真', 45)
  await settled()
  assert.match(await code('groove'), /\.room\(\.15\)\.distort\(1\)/)
  await knob('失真').dblclick()
  await settled()
  assert.equal(await code('groove'), original.groove)
  step('a knob writes what was not there, and a double click takes it out again')

  await page.locator('.cm-content').click()
  await page.keyboard.press('Control+End')
  await page.keyboard.type('\n// mine')
  await page.locator('.chips').getByText('全部').click()
  await turn('音量', 10)
  await page.waitForTimeout(300)
  assert.equal(await code('groove'), original.groove)
  await page.getByText('未应用').first().waitFor()
  await button('还原').click()
  step('typed changes that are not applied yet stay unapplied when a knob is turned')

  await clip(1, 0).click()
  await clip(2, 0).click({ modifiers: ['Shift'] })
  await clip(2, 1).click({ modifiers: ['Shift'] })
  await page.getByText('3 个片段，2 个代码块').waitFor()
  await turn('释放', 30)
  await settled()
  const release = (c) => Number(/release\(([\d.]+)\)/.exec(c)[1])
  assert.ok(release(await code('chords')) > 0.4 && release(await code('pluck')) > 0.01)
  await page.screenshot({ path: path.join(tmpdir(), 'knobs-many.png') })
  await page.keyboard.press('Control+z')
  await settled()
  assert.deepEqual([await code('chords'), await code('pluck')], [original.chords, original.pluck])
  step('one knob works on several blocks, and one undo brings all of them back')

  const starts = async () => (await readSong()).tracks.map((t) => t.clips.map((c) => c.startBar))
  await page.keyboard.press('ArrowRight')
  const box = await clip(1, 0).boundingBox()
  await page.mouse.move(box.x + 100, box.y + 30)
  await page.mouse.down()
  await page.mouse.move(box.x + 100 + 56, box.y + 30, { steps: 4 })
  await page.mouse.up()
  await settled()
  assert.deepEqual(await starts(), [[5], [2.25], [4.25, 10.25]])
  await page.keyboard.press('Control+d')
  await settled()
  assert.deepEqual((await starts())[2], [4.25, 10.25, 20.25, 26.25])
  await page.keyboard.press('Delete')
  await settled()
  assert.deepEqual(await starts(), [[5], [2.25], [4.25, 10.25]])
  await page.keyboard.press('Control+a')
  await page.keyboard.press('Control+c')
  await page.locator('.ruler').click({ position: { x: 56 * 24 + 1, y: 12 } })
  await page.locator('.head').first().click({ position: { x: 6, y: 5 } })
  await page.keyboard.press('Control+v')
  await settled()
  assert.deepEqual(await starts(), [[5, 27.75], [2.25, 25], [4.25, 10.25, 27, 33]])
  for (let i = 0; i < 4; i++) await page.keyboard.press('Control+z')
  await settled()
  step('several clips move, repeat, copy and go together')

  const dry = await loudness(10, 20)
  await button('鼓和贝斯：轨道效果').click()
  await page.getByText('鼓和贝斯 · 轨道效果').first().waitFor()
  await turn('低通', -120)
  await turn('混响', 60)
  await settled()
  const { fx } = (await readSong()).tracks[0]
  assert.match(fx, /^track\.lpf\(\d+\)\.room\(0\.\d+\)$/)
  assert.equal(await text(), fx)
  const wet = await loudness(10, 20)
  assert.ok(wet.brightness < dry.brightness * 0.95, JSON.stringify({ dry, wet }))
  assert.equal(await code('groove'), original.groove)
  await page.screenshot({ path: path.join(tmpdir(), 'knobs-track.png') })
  step('effects on a track are code too, are heard in the export, and leave the blocks alone')

  await page.locator('.cm-content').click()
  await page.keyboard.press('Control+a')
  await page.keyboard.type('track.wobble(3)')
  await page.getByText('这里没有 .wobble()').waitFor()
  assert.equal((await readSong()).tracks[0].fx, fx)
  await page.keyboard.press('Control+a')
  await page.keyboard.type('track.hpf(300)')
  await settled()
  assert.equal((await readSong()).tracks[0].fx, 'track.hpf(300)')
  assert.equal(await knob('高通').getAttribute('aria-valuetext'), '300 Hz')
  await button('编辑 1 个代码块').click()
  await page.locator('.chips').waitFor()
  step('typed effects move the knobs, and a mistake changes nothing')

  assert.deepEqual(errors, [])
  step('no page errors')
} catch (e) {
  await page.screenshot({ path: path.join(tmpdir(), 'knobs-failure.png') })
  console.error(e, errors)
  process.exitCode = 1
} finally {
  await close()
}
