import assert from 'node:assert/strict'
import { readFile, readdir } from 'node:fs/promises'
import path from 'node:path'
import { choose, openDemo, parseFile } from './browser.mjs'

/** Recording. The "microphone" hears what the page plays, so a take can be compared with the song itself. */
const { page, url, song, errors, close } = await openDemo()
page.setDefaultTimeout(10_000)
const step = (name) => console.log(`ok  ${name}`)
const button = (name) => page.getByRole('button', { name, exact: true })
const recordButton = page.getByRole('group', { name: '走带' }).getByRole('button', { name: '录音', exact: true })
const saved = () => page.locator('.status').getByText('已保存').waitFor()
const settled = () => page.waitForFunction(() => document.querySelector('.clip') && !document.querySelector('.clip.waiting, .clip.rendering'), null, { timeout: 60_000 })
const read = async () => {
  await saved()
  return parseFile(await readFile(path.join(song, 'song.json'), 'utf8'))
}
const RATE = 44100
const BAR = 240 / 132
const audio = async (src) => {
  const wav = await readFile(path.join(song, src))
  return Float32Array.from({ length: (wav.length - 44) / 6 }, (_, i) => wav.readIntLE(44 + i * 6, 3) / 0x7fffff)
}
const loud = (x, from, to) => Math.max(...Array.from(x.subarray(Math.round(from * RATE), Math.round(to * RATE)), Math.abs))
const recording = () => page.locator('.take').waitFor()
const playedTo = (bar) => page.waitForFunction((b) => Number.parseFloat(document.querySelector('.position').textContent) >= b, bar, { timeout: 20_000 })
const stopped = async (count) => {
  await page.waitForFunction((n) => document.querySelectorAll('.clip.outside').length === n && !document.querySelector('.take'), count)
  await settled()
}

await page.addInitScript(() => {
  let ear
  const connect = AudioNode.prototype.connect
  AudioNode.prototype.connect = function (to, ...rest) {
    const { context } = this
    if (to === context.destination && context instanceof AudioContext) connect.call(this, (ear ??= new MediaStreamAudioDestinationNode(context)))
    return connect.call(this, to, ...rest)
  }
  // The loop does not go through a sound card, whose latency changes.
  Object.defineProperty(AudioContext.prototype, 'outputLatency', { get() { return 0.02 } })
  navigator.mediaDevices.getUserMedia = async (wanted) => {
    globalThis.wanted = wanted
    if (globalThis.refuse) throw new DOMException('no', 'NotAllowedError')
    if (globalThis.tone) return globalThis.tone.stream.clone()
    return ear.stream.clone()
  }
})

try {
  await page.goto(url)
  await settled()

  await page.evaluate(() => (globalThis.refuse = true))
  await page.keyboard.press('F9')
  await page.getByRole('alert').getByText('浏览器未允许使用麦克风').waitFor()
  assert.equal(await page.locator('.take').count(), 0)
  await page.evaluate(() => (globalThis.refuse = false))
  await button('关闭提示').click()
  step('without permission, the page says what to do')

  // One track alone, with a hit at the start of every bar to go by.
  const before = await read()
  await button('添加轨道').click()
  const count = before.tracks.length + 1
  await page.keyboard.press('Home')
  await page.keyboard.press('F9')
  await recording()
  assert.deepEqual(await page.evaluate(() => [wanted.audio.echoCancellation, wanted.audio.noiseSuppression, wanted.audio.autoGainControl]), [false, false, false])
  const began = Date.now()
  await page.waitForFunction(() => document.querySelector('.position').textContent !== '1.1.1')
  assert.ok(Date.now() - began > BAR * 800, 'a bar of clicks comes first')
  await page.keyboard.press('Control+z')
  await page.locator('.message', { hasText: '录音中' }).waitFor()
  await playedTo(4)
  await page.keyboard.press(' ')
  await stopped(1)
  let now = await read()
  assert.equal(now.tracks.length, count)
  const [clip] = now.tracks.at(-1).clips
  assert.equal(clip.startBar, 1)
  assert.equal(clip.tempo, 132)
  assert.ok(clip.bars > 3 && clip.bars < 3.6, `${clip.bars}`)
  const first = await audio(clip.src)
  assert.ok(Math.abs(first.length / RATE / BAR - clip.bars) < 1e-3)
  assert.ok(loud(first, 0, 1) > 0.05)
  step('a take begins after the count-in and lands on the current track')

  // What came back is the song: find how late it is by comparing it with an export of the same bars.
  const { exportSong } = await import('./browser.mjs')
  await clipOff()
  const file = await exportSong(page, '混音')
  await clipOff()
  const wav = await readFile(await file.path())
  const mix = Float32Array.from({ length: Math.min(3 * BAR * RATE, (wav.length - 44) / 6) }, (_, i) => wav.readIntLE(44 + i * 6, 3) / 0x7fffff)
  const lateness = (take) => {
    let [best, at] = [-Infinity, 0]
    for (let lag = -6000; lag <= 6000; lag += 1) {
      let sum = 0
      for (let i = 20_000; i < 100_000; i += 7) sum += mix[i] * (take[i + lag] ?? 0)
      if (sum > best) [best, at] = [sum, lag]
    }
    return (at / RATE) * 1000
  }
  const late = lateness(first)
  console.log(`    the loop through the browser takes ${late.toFixed(1)} ms`)
  assert.ok(late > -50 && late < 100, `${late}`)

  await choose(page, '走带', '录音设置')
  const dialog = page.getByRole('dialog', { name: '设置' })
  await dialog.getByText('自动补偿').waitFor()
  await dialog.getByLabel('额外补偿').fill('40')
  await dialog.getByLabel('关', { exact: true }).check()
  await page.screenshot({ path: '/tmp/record-dialog.png' })
  await dialog.getByRole('button', { name: '完成' }).click()
  await page.keyboard.press('Home')
  await recordButton.click()
  await recording()
  await playedTo(3)
  await page.screenshot({ path: '/tmp/recording.png' })
  await recordButton.click()
  await stopped(2)
  now = await read()
  assert.equal(now.tracks.length, count + 1, 'a second take does not cover the first one')
  const second = lateness(await audio(now.tracks.at(-1).clips[0].src))
  console.log(`    with 40 ms more: ${second.toFixed(1)} ms`)
  assert.ok(Math.abs(late - 40 - second) < 25, `${late} and ${second}`)
  step('recordings are moved forward by the latency that is set')

  // Into a song that plays already, in the middle of a loop.
  await page.keyboard.press('Home')
  await page.keyboard.press('c')
  await page.keyboard.press(' ')
  await playedTo(4)
  await page.keyboard.press('F9')
  await recording()
  await playedTo(6)
  await page.keyboard.press('F9')
  await stopped(3)
  now = await read()
  const punched = now.tracks.flatMap((t) => t.clips).filter((c) => c.src.startsWith('audio/')).at(-1)
  const all = now.tracks.flatMap((t) => t.clips).filter((c) => c.src.startsWith('audio/')).map((c) => c.startBar)
  assert.ok(all.some((bar) => bar >= 4 && bar < 5), `${all} ${punched.bars}`)
  step('recording can begin while the song plays, and goes past the end of the loop')

  const files = (await readdir(path.join(song, 'audio'))).length
  await page.keyboard.press('Control+z')
  await saved()
  assert.equal(await page.locator('.clip.outside').count(), 2)
  assert.equal((await readdir(path.join(song, 'audio'))).length, files)
  step('undo takes a take out of the song and leaves the file')

  await page.getByRole('spinbutton', { name: '速度', exact: true }).fill('120')
  await page.keyboard.press('Enter')
  await settled()
  now = await read()
  assert.equal(now.tracks.flatMap((t) => t.clips).find((c) => c.src === clip.src).bars, clip.bars)
  step('a take follows when the song gets another tempo')

  // A tone as input, on a track of its own.
  await page.evaluate(() => {
    const context = new AudioContext()
    globalThis.tone = new MediaStreamAudioDestinationNode(context)
    const source = new OscillatorNode(context)
    source.connect(tone)
    source.start()
  })
  await button('添加轨道').click()
  const meter = page.locator('.track:not(.master)').last().locator('.meter i').first()
  const level = async (isOn) => {
    await choose(page, '走带', '录音设置')
    await dialog.getByRole('button', { name: '测试输入', exact: true }).click()
    await page.waitForFunction(() => Number(document.querySelector('.input-level i').dataset.place) > 0.9)
    await dialog.getByRole('checkbox').setChecked(isOn)
    await dialog.getByRole('button', { name: '完成' }).click()
    await recordButton.click()
    await recording()
    await page.waitForTimeout(400)
    const clip = await meter.evaluate((i) => i.style.clipPath)
    await recordButton.click()
    await page.locator('.take').waitFor({ state: 'detached' })
    await saved()
    await page.keyboard.press('Control+z')
    await saved()
    return clip ? 100 - Number(/inset\(([\d.]+)%/.exec(clip)[1]) : 0
  }
  assert.equal(await level(false), 0)
  assert.ok((await level(true)) > 80)
  step('the input shows its level, and is heard only if that is switched on')
  assert.deepEqual(errors, [])
} catch (e) {
  await page.screenshot({ path: '/tmp/record.png' })
  console.log(errors)
  throw e
} finally {
  await close()
}

/** Switches the takes off or on again. */
async function clipOff() {
  await page.locator('.clip.outside').first().click()
  await page.keyboard.press('0')
  await saved()
}
