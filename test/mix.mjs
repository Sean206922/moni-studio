import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtemp, readFile, readdir } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { exportSong, openDemo } from './browser.mjs'

/** What the mixer does to the sound, measured in exported files, and what its meters show. */
const { page, url, song, errors, close } = await openDemo({ record: true })
page.setDefaultTimeout(10_000)
const step = (name) => console.log(`ok  ${name}`)
const saved = () => page.locator('.status').getByText('已保存').waitFor()
const RATE = 44100
const BAR = (4 * 60 * RATE) / 132

const samplesOf = (wav) => {
  const count = (wav.length - 44) / 6
  const left = new Float32Array(count)
  for (let i = 0; i < count; i++) left[i] = wav.readIntLE(44 + i * 6, 3) / 0x7fffff
  return left
}
const mix = async (...options) => samplesOf(await readFile(await (await exportSong(page, ...options)).path()))
const stems = async (...options) => {
  const file = await exportSong(page, ...options)
  const folder = await mkdtemp(path.join(tmpdir(), 'stems-'))
  execFileSync('unzip', ['-q', await file.path(), '-d', folder])
  const names = (await readdir(folder)).sort()
  return { zip: file.suggestedFilename(), names, sounds: await Promise.all(names.map(async (n) => samplesOf(await readFile(path.join(folder, n))))) }
}
const rms = (x, from = 0, to = x.length) => Math.sqrt(x.subarray(from, to).reduce((sum, v) => sum + v * v, 0) / (to - from))
const db = (a, b) => 20 * Math.log10(a / b)
const peak = (x) => x.reduce((most, v) => Math.max(most, Math.abs(v)), 0)
const difference = (a, b) => rms(Float32Array.from({ length: Math.min(a.length, b.length) }, (_, i) => a[i] - b[i]))
const write = async (code) => {
  await page.locator('.cm-content').click()
  await page.keyboard.press('Control+a')
  await page.keyboard.type(code)
  await saved()
}
const effects = async (name, code) => {
  await page.getByRole('button', { name: `${name}：`, exact: false }).filter({ hasText: 'FX' }).click()
  await write(code)
}

try {
  await page.goto(url)
  await page.waitForFunction(() => document.querySelector('.clip') && !document.querySelector('.clip.waiting, .clip.rendering'), null, { timeout: 60_000 })
  const plain = await mix()
  const parts = await stems('分轨')
  assert.equal(parts.zip, 'demo-song 分轨.zip')
  assert.deepEqual(parts.names, ['01 鼓和贝斯.wav', '02 和弦.wav', '03 旋律.wav'])
  const sum = Float32Array.from(plain, (_, i) => parts.sounds.reduce((all, part) => all + (part[i] ?? 0), 0))
  assert.ok(difference(sum, plain) < 1e-5, `${difference(sum, plain)}`)
  step('the stems together are the mix')

  const loop = await mix('循环区域')
  assert.equal(loop.length, Math.ceil(4 * BAR - 1e-3))
  // The very end is faded, because the music goes on there.
  const body = loop.subarray(0, loop.length - 600)
  assert.ok(difference(body, plain) < 1e-5, `${difference(body, plain)}`)
  const mp3 = await exportSong(page, 'MP3', '循环区域')
  assert.equal(mp3.suggestedFilename(), 'demo-song.mp3')
  const about = JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-show_streams', '-of', 'json', await mp3.path()])).streams[0]
  assert.deepEqual([about.codec_name, about.sample_rate, about.channels, about.bit_rate], ['mp3', '44100', 2, '320000'])
  assert.ok(Math.abs(Number(about.duration) - loop.length / RATE) < 0.1, about.duration)
  step('a part of the song, and MP3')

  await effects('主输出', 'master.limit(0)')
  const limited = await mix()
  assert.equal(limited.length, plain.length)
  assert.ok(peak(plain) > 1 || difference(limited, plain) < 1e-4, `${peak(plain)} ${difference(limited, plain)}`)
  await write('master.limit(-9)')
  const low = await mix()
  assert.ok(Math.abs(20 * Math.log10(peak(low)) + 9) < 0.2, `${20 * Math.log10(peak(low))}`)
  await write('master.low(6)')
  assert.ok(rms(await mix()) > rms(plain) * 1.05)
  await write('master')
  assert.ok(difference(await mix(), plain) < 1e-5)
  step('the limiter keeps to its ceiling and to the time, and the master has an equalizer')

  await effects('和弦', 'track.compressor(-40).compressorRatio(8).compressorRelease(.05)')
  const pressed = (await stems('分轨')).sounds[1]
  const before = parts.sounds[1]
  assert.ok(db(rms(pressed, 0, 4 * BAR), rms(before, 0, 4 * BAR)) < -6)
  await page.getByLabel('侧链').selectOption({ label: '鼓和贝斯' })
  await saved()
  const ducked = (await stems('分轨')).sounds[1]
  // The drums come in at bar 5.
  assert.ok(Math.abs(db(rms(ducked, 0, 3.9 * BAR), rms(before, 0, 3.9 * BAR))) < 0.01)
  assert.ok(db(rms(ducked, 5 * BAR, 7 * BAR), rms(before, 5 * BAR, 7 * BAR)) < -3)
  step('the compressor works on its own track, or listens to another one')

  await page.locator('.ruler').click({ position: { x: 56 * 5 + 1, y: 12 } })
  await page.keyboard.press('Space')
  await page.waitForFunction(() => Number(document.querySelector('.reduction output').textContent) < -3)
  const heights = () => page.locator('.meter').evaluateAll((all) => all.map((m) => 100 - parseFloat((m.querySelector('i').style.clipPath || 'inset(100%').slice(6))))
  await page.waitForFunction(() => [...document.querySelectorAll('.meter i')].filter((i) => i.style.clipPath && parseFloat(i.style.clipPath.slice(6)) < 70).length >= 6)
  assert.equal((await heights()).length, 4)
  assert.match(await page.locator('.peak').innerText(), /^-\d+\.\d$/)
  await page.keyboard.press('Space')
  await page.waitForFunction(() => [...document.querySelectorAll('.meter i')].every((i) => !i.style.clipPath || i.style.clipPath.startsWith('inset(100%')))
  await page.screenshot({ path: path.join(tmpdir(), 'mix-track.png') })
  step('the meters move with the music and fall back')

  // Only the click is left when all tracks are silent.
  await page.locator('.head').first().getByRole('button', { name: '鼓和贝斯：静音' }).click()
  await page.locator('.head').nth(1).getByRole('button', { name: '和弦：静音' }).click()
  await page.locator('.head').nth(2).getByRole('button', { name: '旋律：静音' }).click()
  await page.waitForTimeout(300)
  await page.keyboard.press('Home')
  const heard = () => page.evaluate(() => {
    const all = recorded.splice(0)
    const levels = all.map((block) => Math.max(...block.map(Math.abs)))
    return levels.flatMap((v, i) => (v > 0.02 && levels.slice(Math.max(0, i - 40), i).every((w) => w < 0.02) ? [(i * 128) / 44100] : []))
  })
  await heard()
  await page.keyboard.press('Space')
  await page.waitForTimeout(1500)
  assert.deepEqual(await heard(), [])
  await page.keyboard.press('Control+m')
  await page.waitForTimeout(2300)
  const clicks = await heard()
  await page.keyboard.press('Space')
  const gaps = clicks.slice(1).map((at, i) => at - clicks[i])
  assert.ok(clicks.length >= 4 && gaps.every((gap) => Math.abs(gap - 60 / 132) < 0.01), JSON.stringify(clicks))
  await page.keyboard.press('Control+m')
  assert.ok((await readFile(path.join(song, 'song.json'), 'utf8')).includes('.sidechain(\\"鼓和贝斯\\")'))
  step('the metronome clicks on every beat')

  assert.deepEqual(errors, [])
} finally {
  await close()
}
