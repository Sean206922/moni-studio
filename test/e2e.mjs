import assert from 'node:assert/strict'
import { readFile, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { openDemo } from './browser.mjs'

const { page, url, song, errors, close } = await openDemo()
const settled = () =>
  page.waitForFunction(
    () => document.querySelector('.clip') && !document.querySelector('.clip.waiting, .clip.rendering'),
    null,
    { timeout: 60_000 },
  )
const wavTimes = async () =>
  Object.fromEntries(
    await Promise.all(
      ['groove', 'chords', 'pluck'].map(async (id) => [id, (await stat(path.join(song, 'renders', `${id}.wav`))).mtimeMs]),
    ),
  )
const bytes = (id) => readFile(path.join(song, 'renders', `${id}.wav`))
const write = async (code) => {
  await page.locator('.cm-content').click()
  await page.keyboard.press('ControlOrMeta+a')
  await page.evaluate((text) => {
    const data = new DataTransfer()
    data.setData('text/plain', text)
    document.querySelector('.cm-content').dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }))
  }, code)
}
const select = (id) => page.locator('.clip', { hasText: id }).first().click()
/** Waits until the stored WAV was made from this code, and returns its bytes. */
const savedAs = async (id, code) => {
  for (let i = 0; i < 100; i++) {
    const wav = await bytes(id)
    if (wav.includes(JSON.stringify(code))) return wav
    await page.waitForTimeout(100)
  }
  throw new Error(`${id}.wav was never saved with the new code`)
}
const step = (name) => console.log(`ok  ${name}`)

try {
  await page.goto(url)
  await settled()
  await page.locator('.status').getByText('已保存').waitFor()
  const first = await wavTimes()
  assert.equal(await page.locator('.clip.failed').count(), 0)
  step('a new song renders every block')

  await page.reload()
  await settled()
  await page.locator('.status').getByText('已保存').waitFor()
  assert.deepEqual(await wavTimes(), first)
  step('opening it again renders nothing')

  await page.getByRole('button', { name: '播放' }).click()
  await page.waitForTimeout(700)
  assert.notEqual(await page.locator('.position').textContent(), '1.1.1')

  await select('pluck')
  const changed = 'note("a4*4").s("square").decay(.1).sustain(0)'
  await write(changed)
  await page.keyboard.press('ControlOrMeta+Enter')
  await savedAs('pluck', changed)
  const second = await wavTimes()
  assert.equal(second.groove, first.groove)
  assert.equal(second.chords, first.chords)
  assert.notEqual(second.pluck, first.pluck)
  assert.equal(await page.getByRole('button', { name: '暂停' }).count(), 1)
  step('changing one block while playing re-renders that block only')

  await write('note("a4*4").nope()')
  await page.keyboard.press('ControlOrMeta+Enter')
  await page.locator('.code-error').waitFor()
  assert.match(await page.locator('.code-error').textContent(), /没有 \.nope\(\) 这个方法时间线上仍是上一版的声音/)
  assert.equal((await wavTimes()).pluck, second.pluck)
  step('broken code shows an error and keeps the last sound')

  await write('s("bd*4")')
  await page.keyboard.press('ControlOrMeta+Enter')
  await page.getByText('没有叫 "bd" 的音色').waitFor()
  step('an unknown sound is named')

  await write('while (true) {}\nnote("c3")')
  await page.keyboard.press('ControlOrMeta+Enter')
  await page.locator('.clip.rendering').first().waitFor()
  const longestPause = await page.evaluate(async () => {
    let worst = 0
    let last = performance.now()
    const end = performance.now() + 1500
    while (performance.now() < end) {
      await new Promise((r) => setTimeout(r, 4))
      const now = performance.now()
      worst = Math.max(worst, now - last)
      last = now
    }
    return worst
  })
  assert.ok(longestPause < 250, `page froze for ${longestPause} ms`)
  await write('note("c3")')
  await page.keyboard.press('ControlOrMeta+Enter')
  await settled()
  assert.equal(await page.locator('.clip.failed').count(), 0)
  step(`an endless loop does not freeze the page (longest pause ${Math.round(longestPause)} ms), and new code replaces it`)

  await write(`
    let reached = []
    try { parent.document; reached.push('page') } catch {}
    try { localStorage; reached.push('storage') } catch {}
    for (const url of ['/', '/api/project', 'https://example.com/'])
      await fetch(new URL(url, '${url}'), { mode: 'no-cors' }).then(() => reached.push(url), () => {})
    if (reached.length) throw new Error(reached.join())
    note('c3')`)
  await page.keyboard.press('ControlOrMeta+Enter')
  await settled()
  assert.deepEqual(await page.locator('.code-error').allInnerTexts(), [])
  step('block code cannot reach the page, the service or the internet')

  const reverb = 's("white*4").decay(.1).sustain(0).room(.5)'
  const takes = []
  for (const code of [reverb, 'note("c3")', reverb]) {
    await write(code)
    await page.keyboard.press('ControlOrMeta+Enter')
    const wav = await savedAs('pluck', code)
    takes.push(new Float32Array(new Uint8Array(wav.subarray(-8 * 44100 * 7)).buffer))
  }
  assert.ok(takes[0].some((v) => Math.abs(v) > 0.05))
  const difference = takes[0].reduce((worst, v, i) => Math.max(worst, Math.abs(v - takes[2][i])), 0)
  assert.ok(difference < 1e-6, `renders differ by ${difference}`)
  step('noise and reverb come out the same on every render')

  await page.getByRole('button', { name: '和弦：独奏' }).click()
  await page.waitForTimeout(600)
  const saved = JSON.parse(await readFile(path.join(song, 'song.json'), 'utf8'))
  assert.equal(saved.tracks[1].solo, true)
  step('track settings are saved')

  const unexpected = errors.filter((e) => !e.includes('Content Security Policy') && !e.includes('localhost:1'))
  assert.deepEqual(unexpected, [])
  step('no unexpected page errors')
} catch (e) {
  await page.screenshot({ path: path.join(tmpdir(), 'e2e-failure.png') })
  console.error(e)
  process.exitCode = 1
} finally {
  await close()
}
