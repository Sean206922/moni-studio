import assert from 'node:assert/strict'
import { readdir, readFile, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { exportSong, openDemo, parseFile } from './browser.mjs'

/** Everything here is done with the mouse and keyboard, on a song at 120 bpm: a bar is 88200 samples. */
const BAR = 88200
const { page, url, song, errors, close } = await openDemo({ record: true })
const step = (name) => console.log(`ok  ${name}`)
const readSong = async () => parseFile(await readFile(path.join(song, 'song.json'), 'utf8'))
const clips = (index) => async () => (await readSong()).tracks[index]?.clips.map(({ src, startBar, bars, offset }) => [src.replace(/.*\/|\.\w+$/g, ''), startBar, bars, offset ?? 0])
/** The song is saved a moment after each change. */
const becomes = async (read, expected) => {
  let actual
  for (let i = 0; i < 60; i++) {
    actual = await read()
    if (JSON.stringify(actual) === JSON.stringify(expected)) return
    await page.waitForTimeout(50)
  }
  assert.deepEqual(actual, expected)
}
const settled = () =>
  page.waitForFunction(() => document.querySelector('.clip') && !document.querySelector('.clip.waiting, .clip.rendering'), null, { timeout: 60_000 })
const clip = (track, index) => page.locator('.track').nth(track).locator('.clip').nth(index)
const drag = async (target, { edge = 'middle', bars = 0, tracks = 0, hold, before }) => {
  const box = await target.boundingBox()
  const x = edge === 'start' ? box.x + 3 : edge === 'end' ? box.x + box.width - 3 : box.x + Math.min(40, box.width / 2)
  // Below the handles of the fades.
  const y = box.y + 45
  await page.mouse.move(x, y)
  await page.mouse.down()
  if (hold) await page.keyboard.down(hold)
  await page.mouse.move(x + bars * 28, y + tracks * 77, { steps: 3 })
  await page.mouse.move(x + bars * 56, y + tracks * 77, { steps: 3 })
  await before?.()
  await page.mouse.up()
  if (hold) await page.keyboard.up(hold)
}
const dropFiles = (files, track, bar) =>
  page.evaluate(
    async ({ files, track, bar }) => {
      const data = new DataTransfer()
      for (const { name, base64 } of files) data.items.add(new File([Uint8Array.from(atob(base64), (c) => c.charCodeAt(0))], name))
      const lane = document.querySelectorAll('.lane')[track].getBoundingClientRect()
      const at = { clientX: lane.left + (bar - 1) * 56 + 1, clientY: lane.top + 20, dataTransfer: data, bubbles: true, cancelable: true }
      for (const type of ['dragover', 'drop']) document.querySelector('.timeline').dispatchEvent(new DragEvent(type, at))
    },
    { files, track, bar },
  )
const asFile = (name, bytes) => ({ name, base64: Buffer.from(bytes).toString('base64') })
const kept = async (download) => {
  const file = await download
  return { name: file.suggestedFilename(), bytes: await readFile(await file.path()) }
}
const download = (button) => kept(Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: button }).click()]).then(([file]) => file))
const toBar = (bar) => page.locator('.ruler').click({ position: { x: (bar - 1) * 56 + 1, y: 12 } })
const pcm16 = (samples) => {
  const wav = Buffer.alloc(44 + samples.length * 2)
  wav.write('RIFF', 0)
  wav.writeUInt32LE(36 + samples.length * 2, 4)
  wav.write('WAVEfmt ', 8)
  wav.writeUInt32LE(16, 16)
  wav.writeUInt16LE(1, 20)
  wav.writeUInt16LE(1, 22)
  wav.writeUInt32LE(44100, 24)
  wav.writeUInt32LE(88200, 28)
  wav.writeUInt16LE(2, 32)
  wav.writeUInt16LE(16, 34)
  wav.write('data', 36)
  wav.writeUInt32LE(samples.length * 2, 40)
  samples.forEach((v, i) => wav.writeInt16LE(Math.round(v * 32767), 44 + i * 2))
  return wav
}
const pluck = ['pluck', 3, 2, 0]
const pluck2 = ['pluck', 9, 8, 0]

try {
  const demo = await readSong()
  // Quiet enough that no export has to be turned down.
  const tracks = demo.tracks.map((track) => ({ ...track, volume: 0.4 }))
  await writeFile(path.join(song, 'song.json'), JSON.stringify({ ...demo, bpm: 120, tracks }))
  await page.goto(url)
  await settled()

  await drag(clip(2, 0), { bars: 2 })
  await becomes(clips(2), [['pluck', 5, 2, 0], pluck2])
  await page.keyboard.press('ControlOrMeta+z')
  await becomes(clips(2), [pluck, pluck2])
  await page.keyboard.press('ControlOrMeta+Shift+z')
  await becomes(clips(2), [['pluck', 5, 2, 0], pluck2])
  await page.keyboard.press('ControlOrMeta+z')
  await drag(clip(2, 0), { bars: 4, before: () => page.keyboard.press('Escape') })
  await page.waitForTimeout(300)
  await becomes(clips(2), [pluck, pluck2])
  step('drag moves a clip, undo and redo work, Esc cancels')

  await drag(clip(2, 0), { bars: 2, tracks: -2, hold: 'Control' })
  await becomes(clips(0), [['groove', 5, 12, 0], ['pluck', 5, 2, 0]])
  await becomes(clips(2), [pluck, pluck2])
  await page.keyboard.press('ControlOrMeta+d')
  await becomes(clips(0), [['groove', 5, 12, 0], ['pluck', 5, 2, 0], ['pluck', 7, 2, 0]])
  await page.keyboard.press('Delete')
  await becomes(clips(0), [['groove', 5, 12, 0], ['pluck', 5, 2, 0]])
  await page.keyboard.press('ControlOrMeta+z')
  await page.keyboard.press('ControlOrMeta+z')
  await page.keyboard.press('ControlOrMeta+z')
  await becomes(clips(0), [['groove', 5, 12, 0]])
  step('Ctrl drag copies to another track, Ctrl+D repeats, Delete removes')

  await drag(clip(2, 1), { edge: 'start', bars: 1 })
  await becomes(clips(2), [pluck, ['pluck', 10, 7, 1]])
  await drag(clip(2, 1), { edge: 'end', bars: -2.25 })
  await becomes(clips(2), [pluck, ['pluck', 10, 4.75, 1]])
  step('both edges trim')

  await drag(clip(2, 1), { bars: 0.4, hold: 'Alt' })
  await page.waitForTimeout(400)
  const free = (await readSong()).tracks[2].clips[1].startBar
  assert.ok(Math.abs(free - 10.4) < 0.01 && free % 0.25 !== 0, `free move landed on ${free}`)
  await page.keyboard.press('ControlOrMeta+z')
  await becomes(clips(2), [pluck, ['pluck', 10, 4.75, 1]])
  step('Alt drag leaves the grid')

  await toBar(12)
  await clip(2, 1).click({ button: 'right' })
  await page.getByRole('menuitem', { name: '在播放头处分割' }).click()
  await becomes(clips(2), [pluck, ['pluck', 10, 2, 1], ['pluck', 12, 2.75, 3]])
  await page.keyboard.press('ArrowRight')
  await page.keyboard.press('ArrowRight')
  await becomes(clips(2), [pluck, ['pluck', 10, 2, 1], ['pluck', 12.5, 2.75, 3]])
  await page.keyboard.press('ControlOrMeta+z')
  await page.keyboard.press('ControlOrMeta+c')
  await toBar(20)
  await page.locator('.head').nth(0).click({ position: { x: 20, y: 66 } })
  await page.keyboard.press('ControlOrMeta+v')
  await page.keyboard.press('ControlOrMeta+v')
  await becomes(clips(0), [['groove', 5, 12, 0], ['pluck', 20, 2.75, 3], ['pluck', 22.75, 2.75, 3]])
  await page.keyboard.press('ControlOrMeta+z')
  await page.keyboard.press('ControlOrMeta+z')
  await page.keyboard.press('ControlOrMeta+z')
  await becomes(clips(2), [pluck, ['pluck', 10, 4.75, 1]])
  step('splits at the playhead, nudges with the arrows, pastes one copy behind the other')

  await clip(2, 0).click()
  await page.keyboard.press('Space')
  await page.getByRole('button', { name: '暂停' }).waitFor()
  await page.keyboard.press('Space')
  await page.getByRole('button', { name: '播放' }).waitFor()
  step('Space plays right after a click on a clip')

  await page.getByRole('button', { name: '设为独立' }).click()
  await becomes(clips(2), [['pluck-2', 3, 2, 0], ['pluck', 10, 4.75, 1]])
  assert.deepEqual(await readFile(path.join(song, 'blocks/pluck-2.js')), await readFile(path.join(song, 'blocks/pluck.js')))
  assert.equal(await page.locator('.clip.waiting, .clip.rendering').count(), 0)
  await page.getByLabel('代码块名称').fill('high notes')
  await page.keyboard.press('Enter')
  await becomes(clips(2), [['high-notes', 3, 2, 0], ['pluck', 10, 4.75, 1]])
  assert.deepEqual(await readFile(path.join(song, 'blocks/high-notes.js')), await readFile(path.join(song, 'blocks/pluck.js')))
  assert.equal(await page.locator('.clip.waiting, .clip.rendering').count(), 0)
  await becomes(async () => (await readFile(path.join(song, 'renders/high-notes.wav')).catch(() => Buffer.alloc(0))).equals(await readFile(path.join(song, 'renders/pluck.wav'))), true)
  await page.keyboard.press('ControlOrMeta+z')
  await becomes(clips(2), [['pluck-2', 3, 2, 0], ['pluck', 10, 4.75, 1]])
  step('a block can be renamed, and gets its old name back')

  await page.getByRole('button', { name: '添加轨道' }).click()
  const lane = await page.locator('.lane').nth(3).boundingBox()
  await page.mouse.dblclick(lane.x + 56 * 2 + 20, lane.y + 10)
  await becomes(clips(3), [['block', 3, 4, 0]])
  await page.getByLabel('长度').selectOption('2')
  await becomes(async () => (await readSong()).blocks.block, { bars: 2 })
  await settled()
  step('a clip gets its own code, and a double click makes a new block')

  // A 3 second tone that starts at half volume, so every cut and shift shows up in the samples.
  const tone = Array.from({ length: 3 * 44100 }, (_, i) => 0.5 * Math.cos(i / 20))
  await dropFiles([asFile('My Vocal.wav', pcm16(tone)), asFile('notes.txt', [1])], 1, 21)
  await becomes(clips(1), [['chords', 1, 16, 0], ['My-Vocal', 21, 1.5, 0]])
  await page.getByText('无法导入 notes.txt').waitFor()
  assert.deepEqual(await readFile(path.join(song, 'audio/My-Vocal.wav')), pcm16(tone))
  await drag(clip(1, 1), { edge: 'end', bars: 3 })
  await drag(clip(1, 1), { edge: 'start', bars: 0.5 })
  await becomes(clips(1), [['chords', 1, 16, 0], ['My-Vocal', 21.5, 1, 0.5]])
  step('a dropped WAV is stored untouched, and trims inside its own length')

  await clip(2, 1).click()
  const exported = await download('导出代码块')
  assert.equal(exported.name, 'pluck.wav')
  const filesBefore = await readdir(path.join(song, 'blocks'))
  await dropFiles([asFile('pluck.wav', exported.bytes)], 3, 10)
  await becomes(clips(3), [['block', 3, 4, 0], ['pluck', 10, 4, 0]])
  assert.deepEqual(await readdir(path.join(song, 'blocks')), filesBefore)
  const other = Buffer.from(exported.bytes)
  const at = other.indexOf('note(')
  assert.ok(at > 0)
  other.write('NOTE', at)
  await dropFiles([asFile('Idea 1.wav', other)], 3, 20)
  await becomes(clips(3), [['block', 3, 4, 0], ['pluck', 10, 4, 0], ['Idea-1', 20, 4, 0]])
  assert.match(await readFile(path.join(song, 'blocks/Idea-1.js'), 'utf8'), /NOTE/)
  assert.equal(await page.locator('.clip.failed').count(), 0)
  step('an exported block comes back as code, without a second copy of the same block')

  await settled()
  const mix = await kept(exportSong(page))
  assert.equal(mix.name, 'demo-song.wav')
  const difference = await compareWithRenders(mix.bytes, await readSong())
  assert.ok(difference < 2e-6, `export differs by ${difference}`)
  step(`the exported song is the sum of its clips (largest difference ${difference.toExponential(1)})`)

  await page.locator('.ruler').click({ position: { x: 0, y: 5 } })
  await page.evaluate(() => (recorded.length = 0))
  await page.keyboard.press('Space')
  await page.waitForTimeout(7000)
  await page.keyboard.press('Space')
  const heard = await page.evaluate(() => {
    const all = recorded.flatMap((block) => [...block])
    const start = all.findIndex((v) => v !== 0)
    return all.slice(start, start + 6 * 44100)
  })
  const left = (i) => mix.bytes.readIntLE(44 + i * 6, 3) / 0x7fffff
  let first = 0
  while (left(first) === 0) first++
  // The first audible sample can round to zero in 24 bits, so try the neighbours too.
  const gap = Math.min(...[-3, -2, -1, 0, 1].map((shift) => heard.reduce((worst, v, i) => Math.max(worst, Math.abs(v - left(Math.max(0, first + shift + i)))), 0)))
  assert.equal(heard.length, 6 * 44100)
  assert.ok(gap < 1e-6, `playback differs from the export by ${gap}`)
  step(`playback is the exported song (6 seconds, largest difference ${gap.toExponential(1)})`)

  await page.keyboard.press('Home')
  await page.locator('.head').nth(0).click({ position: { x: 20, y: 66 } })
  await page.keyboard.press('s')
  await page.evaluate(() => document.querySelector('.timeline').scrollTo(0, 0))
  const strip = await page.locator('.loop-strip').boundingBox()
  await page.mouse.move(strip.x + 56 * 5, strip.y + 8)
  await page.mouse.down()
  await page.mouse.move(strip.x + 56 * 6, strip.y + 8, { steps: 4 })
  await page.mouse.up()
  await page.evaluate(() => (recorded.length = 0))
  await page.keyboard.press('Space')
  await page.waitForTimeout(6500)
  assert.match(await page.locator('.position').textContent(), /^6\./)
  await page.keyboard.press('Space')
  await page.keyboard.press('c')
  const groove = await readFile(path.join(song, 'renders/groove.wav'))
  const frames = groove.indexOf('data', 12) + 8
  // The second bar of the block, without the fades at both ends.
  const once = Array.from({ length: BAR - 1200 }, (_, i) => groove.readFloatLE(frames + (BAR + 600 + i) * 8) * 0.4)
  const passes = await page.evaluate(
    ({ once, BAR }) => {
      const all = recorded.flatMap((block) => [...block])
      const loud = once.reduce((best, v, i) => (Math.abs(v) > Math.abs(once[best]) ? i : best), 0)
      // The first pass can hold the last trace of the tracks that solo turned off.
      const differs = (at) => once.reduce((worst, v, i) => Math.max(worst, Math.abs(v - (all[at + i] ?? 9))), 0)
      const starts = []
      for (let at = 0; at < all.length - once.length; at++)
        if (Math.abs(all[at + loud] - once[loud]) < 1e-3 && differs(at) < 1e-3) starts.push(at)
      return starts.map((at) => at - starts[0]).filter((at) => at % BAR < 2 || at % BAR > BAR - 2).map((at) => Math.round(at / BAR))
    },
    { once, BAR },
  )
  assert.deepEqual([...new Set(passes)], [0, 1, 2])
  step('a loop plays the same bar again and again, without a gap')

  await page.keyboard.press('s')
  await page.locator('.head').nth(0).getByLabel('音量').dblclick()
  await becomes(async () => (await readSong()).tracks[0].volume, 1)
  assert.equal(await page.locator('.head').nth(0).locator('output').first().textContent(), '0.0 dB')
  await page.keyboard.press('ControlOrMeta+z')
  const before = await readSong()
  await page.locator('.head').nth(1).click({ button: 'right', position: { x: 20, y: 66 } })
  await page.getByRole('menuitem', { name: '删除轨道' }).click()
  await becomes(async () => (await readSong()).tracks.length, before.tracks.length - 1)
  await page.keyboard.press('ControlOrMeta+z')
  await becomes(async () => (await readSong()).tracks.length, before.tracks.length)
  step('a double click resets the volume, and a deleted track comes back')

  const under = (x) => page.evaluate((x) => {
    const [a, b] = [...document.querySelectorAll('.ruler span')].map((s) => ({ bar: Number(s.textContent), x: s.getBoundingClientRect().left }))
    return a.bar + ((x - a.x) / (b.x - a.x)) * (b.bar - a.bar)
  }, x)
  await page.mouse.move(900, 200)
  const barBefore = await under(900)
  await page.keyboard.down('Control')
  await page.mouse.wheel(0, -600)
  await page.keyboard.up('Control')
  await page.waitForTimeout(200)
  assert.ok(Math.abs((await under(900)) - barBefore) < 0.05, `bar ${barBefore} became ${await under(900)}`)
  await page.getByText('网格 1/8').waitFor()
  await page.keyboard.press('z')
  assert.ok(await page.evaluate(() => document.querySelector('.timeline').scrollLeft === 0))
  step('zooming keeps the bar under the mouse, and the grid follows')

  const times = async () => Promise.all((await readdir(path.join(song, 'renders'))).map(async (f) => (await stat(path.join(song, 'renders', f))).mtimeMs))
  const rendersBefore = await times()
  await page.getByRole('spinbutton').fill('90')
  await page.keyboard.press('Enter')
  await page.locator('.clip.rendering').first().waitFor()
  await becomes(clips(1), [['chords', 1, 16, 0], ['My-Vocal', 21.5, 0.75, 0.375]])
  await page.keyboard.press('ControlOrMeta+z')
  await settled()
  await page.waitForTimeout(300)
  assert.equal(await page.locator('.clip.failed').count(), 0)
  assert.equal((await readSong()).bpm, 120)
  const redone = (await times()).filter((t, i) => t !== rendersBefore[i]).length
  assert.ok(redone <= 1, `${redone} blocks were rendered again`)
  step('undoing a tempo change stops the renders it started')

  await page.reload()
  await settled()
  assert.equal(await page.locator('.clip').count(), (await readSong()).tracks.flatMap((t) => t.clips).length)
  assert.equal(await page.locator('.clip.failed').count(), 0)
  await page.screenshot({ path: path.join(tmpdir(), 'edit.png') })
  assert.deepEqual(errors, [])
  step('everything is there after opening the song again')
} catch (e) {
  await page.screenshot({ path: path.join(tmpdir(), 'edit-failure.png') })
  console.error(e)
  process.exitCode = 1
} finally {
  await close()
}

/** Mixes the song a second time with plain arithmetic, away from the 12 ms fades, and returns the largest difference. */
async function compareWithRenders(wav, { tracks, blocks }) {
  const samples = (wav.length - 44) / 6
  const mix = [new Float64Array(samples), new Float64Array(samples)]
  const skip = new Uint8Array(samples)
  for (const { volume, clips } of tracks) {
    for (const { src, startBar, bars, offset = 0 } of clips) {
      const block = /^blocks\/(.+)\.js$/.exec(src)?.[1]
      const file = await readFile(path.join(song, block ? `renders/${block}.wav` : src))
      const data = file.indexOf('data', 12) + 8
      const channels = file.readUInt16LE(22)
      const width = file.readUInt16LE(34) / 8
      const frames = Math.floor(file.readUInt32LE(data - 4) / width / channels)
      const read = (i, c) => {
        const p = data + (i * channels + (c % channels)) * width
        if (width === 4) return file.readFloatLE(p)
        // Chrome maps both ends of the 16-bit range to exactly 1 and -1.
        const v = file.readInt16LE(p)
        return v / (v < 0 ? 32768 : 32767)
      }
      // A mono file goes to both sides, 3 dB down, as a centred pan does.
      const level = volume * (channels === 1 ? Math.SQRT1_2 : 1)
      const loop = block ? blocks[block].bars : Infinity
      const first = Math.round((startBar - 1) * BAR)
      const last = Math.round((startBar - 1 + bars) * BAR)
      for (let begin = -offset; begin < bars; begin += loop) {
        const zero = first + Math.round(begin * BAR)
        const cut = block ? begin + loop > bars : zero + frames > last
        const end = Math.min(zero + frames, cut ? last : Infinity)
        for (let i = Math.max(zero, first); i < end; i++) for (const c of [0, 1]) mix[c][i] += read(i - zero, c) * level
        if (begin < 0) skip.fill(1, first, first + 600)
        if (cut) skip.fill(1, Math.max(0, end - 600), end + 1)
      }
    }
  }
  let peak = 0
  for (const side of mix) for (const v of side) peak = Math.max(peak, Math.abs(v))
  let worst = 0
  for (let i = 0; i < samples; i++)
    for (const c of [0, 1]) if (!skip[i]) worst = Math.max(worst, Math.abs(wav.readIntLE(44 + i * 6 + c * 3, 3) / 0x7fffff - mix[c][i]))
  assert.ok(peak < 1 && peak > 0.1, `peak ${peak}`)
  return worst
}
