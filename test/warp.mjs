import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtemp, readFile, readdir } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { exportSong, openDemo, parseFile } from './browser.mjs'

/** Outside audio: transposing it, and letting it follow the tempo of the song. */
const { page, url, song, errors, close } = await openDemo()
page.setDefaultTimeout(10_000)
const step = (name) => console.log(`ok  ${name}`)
const button = (name) => page.getByRole('button', { name, exact: true })
const saved = () => page.locator('.status').getByText('已保存').waitFor()
const settled = () => page.waitForFunction(() => document.querySelector('.clip') && !document.querySelector('.clip.waiting, .clip.rendering'), null, { timeout: 60_000 })
const RATE = 44100
const read = async () => {
  await saved()
  return parseFile(await readFile(path.join(song, 'song.json'), 'utf8')).tracks.at(-1).clips[0]
}
/** Two bars at 120 BPM with a beep of 440 Hz on every beat. */
function beeps() {
  const length = 4 * RATE
  const wav = Buffer.alloc(44 + length * 2)
  wav.write('RIFF', 0)
  wav.writeUInt32LE(36 + length * 2, 4)
  wav.write('WAVEfmt ', 8)
  wav.writeUInt32LE(16, 16)
  wav.writeUInt16LE(1, 20)
  wav.writeUInt16LE(1, 22)
  wav.writeUInt32LE(RATE, 24)
  wav.writeUInt32LE(RATE * 2, 28)
  wav.writeUInt16LE(2, 32)
  wav.writeUInt16LE(16, 34)
  wav.write('data', 36)
  wav.writeUInt32LE(length * 2, 40)
  for (let i = 0; i < length; i++) {
    const t = (i / RATE) % 0.5
    if (t < 0.2) wav.writeInt16LE(Math.round(16000 * Math.min(1, t / 0.003, (0.2 - t) / 0.01) * Math.sin(2 * Math.PI * 440 * t)), 44 + i * 2)
  }
  return wav
}
/** The imported track without effects. */
const raw = async () => {
  await settled()
  const file = await exportSong(page, '分轨，无效果')
  const folder = await mkdtemp(path.join(tmpdir(), 'warp-'))
  execFileSync('unzip', ['-q', await file.path(), '-d', folder])
  const wav = await readFile(path.join(folder, (await readdir(folder)).sort().at(-1)))
  return Float32Array.from({ length: (wav.length - 44) / 6 }, (_, i) => wav.readIntLE(44 + i * 6, 3) / 0x7fffff)
}
/** When each beep begins, in seconds: the first loud sample after a quiet stretch. */
const onsets = (x) => {
  const found = []
  let quiet = RATE
  for (let i = 0; i < x.length; i++) {
    if (Math.abs(x[i]) < 0.12) quiet++
    else {
      if (quiet > 0.08 * RATE) found.push(i / RATE)
      quiet = 0
    }
  }
  return found
}
const frequency = (x, from) => {
  const part = x.subarray(Math.round((from + 0.04) * RATE), Math.round((from + 0.14) * RATE))
  let [ups, first, last] = [0, 0, 0]
  for (let i = 1; i < part.length; i++) {
    if (part[i - 1] >= 0 || part[i] < 0) continue
    last = i - 1 + part[i - 1] / (part[i - 1] - part[i])
    if (ups++ === 0) first = last
  }
  return ((ups - 1) * RATE) / (last - first)
}
const near = (value, wanted, by, what) => assert.ok(Math.abs(value - wanted) <= by, `${what}: ${value}, not ${wanted}`)
const beats = (x, seconds, what) => {
  const found = onsets(x)
  assert.equal(found.length, 8, `${what}: ${found}`)
  for (const [i, time] of found.entries()) near(time, i * seconds, 0.015, `${what}, beat ${i}`)
}

try {
  await page.goto(url)
  await settled()
  await page.keyboard.press('Home')
  await button('添加轨道').click()
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.locator('.nothing, .track').getByRole('button', { name: '导入' }).first().click()])
  await chooser.setFiles({ name: 'beeps.wav', mimeType: 'audio/wav', buffer: beeps() })
  await page.locator('.clip.outside').waitFor()
  await page.locator('.clip.outside').click()
  near((await read()).bars, 2.2, 1e-6, 'bars')
  beats(await raw(), 0.5, 'original')

  const follow = button('跟随速度')
  await follow.click()
  const clip = await read()
  assert.equal(clip.tempo, 120)
  near(clip.bars, 2, 1e-6, 'bars')
  let sound = await raw()
  beats(sound, 60 / 132, 'following')
  near(frequency(sound, 60 / 132), 440, 3, 'pitch')
  step('audio takes the tempo of the song and keeps its pitch')

  await page.getByRole('slider', { name: '半音' }).press('PageUp')
  assert.equal((await read()).pitch, 5)
  await page.getByRole('slider', { name: '音分' }).press('PageDown')
  assert.equal((await read()).pitch, 4.9)
  sound = await raw()
  beats(sound, 60 / 132, 'transposed')
  near(frequency(sound, 60 / 132), 440 * 2 ** (4.9 / 12), 5, 'pitch')
  await button('共振峰').click()
  assert.equal((await read()).formant, true)
  await settled()
  step('it is transposed and stays in time')

  // The keys of a knob do nothing to the clip that is selected.
  const { startBar } = await read()
  await page.getByRole('slider', { name: '半音' }).press('ArrowUp')
  assert.equal((await read()).pitch, 5.9)
  await page.getByRole('slider', { name: '半音' }).press('ArrowDown')
  assert.deepEqual([(await read()).pitch, (await read()).startBar], [4.9, startBar])
  await page.getByRole('slider', { name: '音分' }).press('Delete')
  assert.equal((await read()).pitch, 5)
  await page.getByRole('slider', { name: '半音' }).dblclick()
  assert.equal((await read()).pitch, undefined)
  await button('÷2').click()
  assert.equal((await read()).tempo, 60)
  near((await read()).bars, 1, 1e-6, 'bars')
  await button('×2').click()
  await follow.click()
  assert.equal((await read()).tempo, undefined)
  near((await read()).bars, 2.2, 1e-6, 'bars')
  beats(await raw(), 0.5, 'back')
  step('every change can be taken back')

  assert.deepEqual(errors, [])
} catch (e) {
  await page.screenshot({ path: '/tmp/warp.png' })
  console.log(errors)
  throw e
} finally {
  await close()
}
