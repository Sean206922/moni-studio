import assert from 'node:assert/strict'
import { readFile, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { openDemo } from './browser.mjs'

/** Knobs are heard while they turn, long before anything is rendered. */
const { page, url, song, errors, close } = await openDemo({ record: true })
page.setDefaultTimeout(8000)
const step = (name) => console.log(`ok  ${name}`)
const knob = (name) => page.locator('.knobs').getByRole('slider', { name, exact: true })
const settled = async () => {
  await page.waitForFunction(() => !document.querySelector('.clip.waiting, .clip.rendering'), null, { timeout: 60_000 })
  await page.locator('.status').getByText('已保存').waitFor()
}
const render = (id) => stat(path.join(song, 'renders', `${id}.wav`)).then((s) => s.mtimeMs)
const code = (id) => readFile(path.join(song, 'blocks', `${id}.js`), 'utf8')
/** How loud and how bright the next so many seconds are, and how loud their quietest tenth of a second. */
const listen = (seconds) =>
  page.evaluate(async (seconds) => {
    recorded.length = 0
    await new Promise((r) => setTimeout(r, seconds * 1000))
    const all = recorded.flatMap((b) => [...b])
    let [sum, steps, jump] = [0, 0, 0]
    for (let i = 1; i < all.length; i++) {
      sum += all[i] ** 2
      steps += (all[i] - all[i - 1]) ** 2
      jump = Math.max(jump, Math.abs(all[i] - all[i - 1]))
    }
    const tenth = Math.round(all.length / seconds / 10)
    const parts = Array.from({ length: Math.floor(all.length / tenth) }, (_, i) => all.slice(i * tenth, (i + 1) * tenth))
    const low = Math.min(...parts.map((part) => Math.sqrt(part.reduce((s, v) => s + v * v, 0) / part.length)))
    return { low, rms: Math.sqrt(sum / all.length), brightness: Math.sqrt(steps / sum), jump }
  }, seconds)
/** Takes a knob, moves it and says how long it takes until less than half of the sound is left. */
const quieten = async (name, pixels) => {
  const box = await knob(name).boundingBox()
  await page.mouse.move(box.x + 20, box.y + 18)
  await page.mouse.down()
  const heard = page.evaluate(async () => {
    const level = (from, to) => Math.sqrt(recorded.slice(from, to).flatMap((b) => [...b]).reduce((s, v) => s + v * v, 0) / ((to - from) * 128))
    recorded.length = 0
    await new Promise((r) => setTimeout(r, 400))
    const before = level(0, recorded.length)
    let moved = 0
    addEventListener('pointermove', () => (moved ||= performance.now()), { capture: true })
    for (const start = performance.now(); performance.now() < start + 8000; ) {
      await new Promise((r) => setTimeout(r, 5))
      const n = recorded.length
      if (moved && level(n - 12, n) < before / 2) return { before, ms: performance.now() - moved }
    }
    return { before, ms: Infinity }
  })
  await page.waitForTimeout(600)
  await page.mouse.move(box.x + 20, box.y + 18 - pixels)
  return heard
}

try {
  await page.goto(url)
  await settled()
  await page.waitForTimeout(800)
  await settled()
  await page.locator('.head').nth(1).getByRole('button', { name: 'S', exact: true }).or(page.locator('.head').nth(1).getByRole('button', { name: /独奏/ })).first().click()
  await page.locator('.clip', { hasText: 'chords' }).first().click()
  await page.keyboard.press('c')
  const [before, rendered] = [await code('chords'), await render('chords')]
  await page.keyboard.press('Space')
  await page.waitForTimeout(500)
  const wav = await listen(2)

  const first = await quieten('音量', -100)
  console.log('    first turn, ms:', Math.round(first.ms))
  assert.ok(first.ms < 1500, JSON.stringify(first))
  assert.equal(await render('chords'), rendered)
  assert.equal(await code('chords'), before)
  step('a knob is heard while it is held, and nothing has been rendered')

  const box = await knob('音量').boundingBox()
  await page.mouse.move(box.x + 20, box.y + 18)
  await page.waitForTimeout(300)
  const again = await listen(2)
  assert.ok(Math.abs(again.rms / wav.rms - 1) < 0.25 && Math.abs(again.brightness / wav.brightness - 1) < 0.3, JSON.stringify({ wav, again }))
  // Held notes are taken up anew with every turn, and must go on.
  const turned = listen(1.5)
  for (let i = 1; i <= 5; i++) {
    await page.mouse.move(box.x + 20, box.y + 18 - i)
    await page.waitForTimeout(250)
  }
  const louder = await turned
  assert.ok(louder.low > wav.low * 0.7, JSON.stringify({ wav, louder }))
  await page.mouse.move(box.x + 20, box.y + 18)
  await page.mouse.up()
  await settled()
  assert.equal(await render('chords'), rendered)
  step(`played live, the block sounds like its render (${wav.rms.toFixed(3)} and ${again.rms.toFixed(3)})`)

  const second = await quieten('音量', -100)
  console.log('    second turn, ms:', Math.round(second.ms))
  assert.ok(second.ms < 400, JSON.stringify(second))
  await page.mouse.up()
  const live = await listen(1)
  await settled()
  await page.waitForTimeout(200)
  const done = await listen(1)
  assert.notEqual(await render('chords'), rendered)
  assert.ok(Math.abs(done.rms - live.rms) < 0.02, JSON.stringify({ live, done }))
  step('let go, it is rendered in the background and goes on alike')

  await page.keyboard.press('Control+z')
  await page.waitForTimeout(350)
  const undone = await listen(0.5)
  assert.ok(undone.rms > wav.rms / 2, JSON.stringify({ undone, wav }))
  await settled()
  step('an undo is heard at once as well')

  // The other blocks: drums with ducking, and short notes.
  for (const [track, id, from] of [[0, 'groove', 5], [2, 'pluck', 9]]) {
    await page.keyboard.press('Space')
    await page.locator('.head').nth(track).getByRole('button', { name: /独奏/ }).click({ modifiers: ['Control'] })
    await page.locator('.clip', { hasText: id }).last().click()
    await page.keyboard.press('u')
    await page.locator('.ruler').click({ position: { x: 56 * (from - 1) + 2, y: 12 } })
    await page.keyboard.press('Space')
    await page.waitForTimeout(500)
    const file = await listen(3.7)
    const box = await knob('音量').boundingBox()
    await page.mouse.move(box.x + 20, box.y + 18)
    await page.mouse.down()
    await page.mouse.move(box.x + 20, box.y + 48)
    await page.waitForTimeout(100)
    await page.mouse.move(box.x + 20, box.y + 18)
    await page.waitForTimeout(500)
    const played = await listen(3.7)
    await page.mouse.up()
    console.log(`    ${id}`, JSON.stringify({ file, played }))
    assert.ok(Math.abs(played.rms / file.rms - 1) < 0.2 && Math.abs(played.brightness / file.brightness - 1) < 0.3)
    step(`${id} sounds like its render as well`)
  }

  // Quick turns, as a hand would make them.
  await page.mouse.move(box.x + 20, box.y + 18)
  await page.mouse.down()
  for (let i = 0; i < 60; i++) {
    await page.mouse.move(box.x + 20, box.y + 18 + 30 * Math.sin(i / 5))
    await page.waitForTimeout(16)
  }
  await page.mouse.up()
  await settled()
  assert.deepEqual(errors, [])
  step('no page errors after many quick turns')
} catch (e) {
  await page.screenshot({ path: path.join(tmpdir(), 'live-failure.png') })
  console.error(e, errors)
  process.exitCode = 1
} finally {
  await close()
}
