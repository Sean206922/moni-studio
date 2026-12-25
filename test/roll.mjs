import assert from 'node:assert/strict'
import { readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { exportSong, openDemo } from './browser.mjs'

/** Notes and steps beside the code, the drum kit, audio of the song as a sound, and MIDI files. */
const { page, url, song, errors, close } = await openDemo()
page.setDefaultTimeout(8000)
const step = (name) => console.log(`ok  ${name}`)
const button = (name) => page.getByRole('button', { name, exact: true })
const saved = () => page.locator('.status').getByText('已保存').waitFor()
const ready = () => page.waitForFunction(() => document.querySelector('.clip') && !document.querySelector('.clip.waiting, .clip.rendering'), null, { timeout: 60_000 })
const code = async (id) => (await saved(), await readFile(path.join(song, 'blocks', `${id}.js`), 'utf8')).trim()
const notes = () => page.locator('[data-note]').evaluateAll((all) => all.map((n) => n.dataset.note))
const lane = (index) => page.locator('.track').nth(index)
const read = async (file) => readFile(await file.path())
/** The middle of a place in the piano roll, in bars and by the name of the key. */
const spot = async (bar, key, bars) => {
  const area = await page.locator('.roll-notes').boundingBox()
  const row = await button(key).boundingBox()
  return { x: area.x + 56 + (bar / bars) * (area.width - 56), y: row.y + row.height / 2 }
}
const drag = async (from, to, options = {}) => {
  await page.mouse.move(from.x, from.y)
  if (options.shift) await page.keyboard.down('Shift')
  await page.mouse.down()
  await page.mouse.move((from.x + to.x) / 2, (from.y + to.y) / 2)
  await page.mouse.move(to.x, to.y)
  await page.mouse.up()
  if (options.shift) await page.keyboard.up('Shift')
}
/** The WAV of a block as numbers from -1 to 1, left side. */
const wav = async (id) => {
  const bytes = await readFile(path.join(song, 'renders', `${id}.wav`))
  let at = 12
  while (bytes.toString('latin1', at, at + 4) !== 'data') at += 8 + bytes.readUInt32LE(at + 4) + (bytes.readUInt32LE(at + 4) % 2)
  const [channels, bits] = [bytes.readUInt16LE(22), bytes.readUInt16LE(34)]
  const frame = (channels * bits) / 8
  const isFloat = bytes.readUInt16LE(20) === 3
  return Float32Array.from({ length: Math.floor(bytes.readUInt32LE(at + 4) / frame) }, (_, i) =>
    isFloat ? bytes.readFloatLE(at + 8 + i * frame) : bits === 16 ? bytes.readInt16LE(at + 8 + i * frame) / 32768 : bytes.readIntLE(at + 8 + i * frame, 3) / 8388608,
  )
}
const loud = (data, from, to) => Math.max(...data.subarray(Math.round(from * 44100), Math.round(to * 44100)).map(Math.abs))

try {
  await page.goto(url)
  await ready()
  await button('添加轨道').click()
  await page.locator('.lane').nth(3).click({ position: { x: 5, y: 30 } })
  await page.locator('.add-here').getByRole('button', { name: '新建鼓组' }).click()
  await page.getByRole('application', { name: '步进' }).waitFor()
  assert.equal(await page.locator('.step.on').count(), 4 * (2 + 2 + 8))
  await page.getByLabel('音符网格').selectOption('1/16')
  await page.locator('[data-step="bd 4"]').click()
  assert.equal(await code('drums'), 's("<[bd ~ ~ bd ~ ~ ~ ~ bd ~ ~ ~ ~ ~ ~ ~] [bd ~] [bd ~] [bd ~]>, ~ sd ~ sd, hh hh hh hh hh hh hh hh")'.replace(/\[bd ~\]/g, '[bd bd]'))
  await page.keyboard.press('Control+z')
  assert.equal(await code('drums'), 's("bd ~ bd ~, ~ sd ~ sd, hh hh hh hh hh hh hh hh")')
  step('a drum kit opens as steps, a click changes the code, and undo takes it back')

  await ready()
  await saved()
  const drums = await wav('drums')
  const { bpm } = JSON.parse(await readFile(path.join(song, 'song.json'), 'utf8'))
  const bar = 240 / bpm
  assert.ok(loud(drums, 0, 0.05) > 0.1 && loud(drums, bar / 4, bar / 4 + 0.05) > 0.1, 'kick and snare can be heard')
  step('the drums sound')

  await button('添加一行').click()
  await page.getByRole('menuitem', { name: '拍手 cp' }).click()
  await page.locator('[data-step="cp 5"]').click()
  assert.match(await code('drums'), /cp/)
  await button('cp').click({ button: 'right' })
  await page.getByRole('menuitem', { name: '牛铃 cb' }).click()
  assert.match(await code('drums'), /cb/)
  assert.doesNotMatch(await code('drums'), /cp/)
  await button('cb').click({ button: 'right' })
  await page.getByRole('menuitem', { name: '删除这一行' }).click()
  assert.equal(await code('drums'), 's("bd bd, ~ sd ~ sd, hh hh hh hh hh hh hh hh")')
  step('lines can be added, exchanged and removed')

  await lane(3).click({ position: { x: 56 * 8 + 5, y: 5 } })
  await page.locator('.add-here').getByRole('button', { name: '新建片段' }).click()
  await page.getByRole('application', { name: '钢琴卷帘' }).waitFor()
  assert.equal((await notes()).length, 16)
  await page.locator('[data-note^="c3 0 "]').click()
  await page.keyboard.press('Control+a')
  await page.keyboard.press('Delete')
  assert.equal(await code('block'), 'note("~").s("triangle").decay(.3).sustain(0)')
  const at = await spot(0.03, 'c3', 4)
  await page.mouse.click(at.x, at.y)
  assert.deepEqual(await notes(), ['c3 0 0.25'])
  await drag(at, await spot(1.03, 'e3', 4))
  assert.deepEqual(await notes(), ['e3 1 0.25'])
  const edge = await spot(1.25, 'e3', 4)
  await drag({ x: edge.x - 3, y: edge.y }, { x: (await spot(1.5, 'e3', 4)).x - 3, y: edge.y })
  assert.deepEqual(await notes(), ['e3 1 0.5'])
  assert.equal(await code('block'), 'note("<~ [e3 ~] ~ ~>").s("triangle").decay(.3).sustain(0)')
  step('notes are added, moved and made longer with the mouse')

  await page.keyboard.press('ArrowUp')
  await page.keyboard.press('Shift+ArrowDown')
  await page.keyboard.press('ArrowRight')
  assert.deepEqual(await notes(), ['f2 1.0625 0.5'])
  await page.keyboard.press('Control+d')
  await page.keyboard.press('Control+c')
  await page.keyboard.press('Control+v')
  assert.deepEqual(await notes(), ['f2 1.0625 0.5', 'f2 1.5625 0.5', 'f2 2.0625 0.5'])
  assert.equal(await lane(3).locator('.clip').count(), 2, 'the clip is not copied')
  await drag(await spot(1.02, 'a2', 4), await spot(1.8, 'd2', 4), { shift: true })
  assert.equal(await page.locator('.note.picked').count(), 2)
  await page.keyboard.press('Delete')
  assert.deepEqual(await notes(), ['f2 2.0625 0.5'])
  const wiped = await spot(2.2, 'f2', 4)
  await page.mouse.click(wiped.x, wiped.y, { button: 'right' })
  assert.deepEqual(await notes(), [])
  step('keys, the box and the right button work on notes and leave the clip alone')

  const area = await page.locator('.velocity').boundingBox()
  const c3 = await spot(0.03, 'c3', 4)
  await page.mouse.click(c3.x, c3.y)
  await page.mouse.click(area.x + 60, area.y + area.height / 2)
  assert.match(await code('block'), /\.velocity\("\.\d+"\)$/)
  step('velocity is written into the code')

  await page.keyboard.press('n')
  await page.locator('.cm-content').click()
  await page.keyboard.press('Control+a')
  await page.keyboard.type('$: note("c3 e3").fast(2)\n$: s("bd*2").gain(.5)', { delay: 0 })
  await page.keyboard.press('Control+Enter')
  await saved()
  await page.getByRole('group', { name: '编辑方式' }).getByRole('button', { name: '音符' }).click()
  await page.locator('.roll .chips').getByRole('button', { name: 'triangle' }).click()
  await page.locator('.roll .nothing').getByText('由代码控制').waitFor()
  await page.locator('.roll .chips').getByRole('button', { name: 'bd' }).click()
  await page.getByRole('application', { name: '步进' }).waitFor()
  await button('添加声音').click()
  await page.getByRole('menuitem', { name: '贝斯' }).click()
  await page.getByRole('application', { name: '钢琴卷帘' }).waitFor()
  assert.match(await code('block'), /^\$: note\("c3 e3"\)\.fast\(2\)\n\$: s\("bd\*2"\)\.gain\(\.5\)\n\n\$: note\("~"\)\.s\("sawtooth"\)/)
  step('what the code calculates stays with the code, and every sound opens on its own')

  // A click of 10 ms, half a second in: easy to find again.
  const click = Buffer.alloc(44 + 44100 * 2)
  click.write('RIFF', 0); click.writeUInt32LE(36 + 88200, 4); click.write('WAVEfmt ', 8); click.writeUInt32LE(16, 16)
  click.writeUInt16LE(1, 20); click.writeUInt16LE(1, 22); click.writeUInt32LE(44100, 24); click.writeUInt32LE(88200, 28); click.writeUInt16LE(2, 32); click.writeUInt16LE(16, 34)
  click.write('data', 36); click.writeUInt32LE(88200, 40)
  for (let i = 0; i < 441; i++) click.writeInt16LE(Math.round(20000 * Math.sin(i / 3)), 44 + (22050 + i) * 2)
  await writeFile(path.join(path.dirname(song), 'Tick 1.wav'), click)
  const drop = async (file) => {
    await lane(3).click({ position: { x: 56 * 13 + 5, y: 5 }, button: 'right' })
    const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.getByRole('menuitem', { name: '导入', exact: true }).click()])
    await chooser.setFiles([file])
  }
  await drop(path.join(path.dirname(song), 'Tick 1.wav'))
  await page.locator('.clip', { hasText: 'Tick-1' }).waitFor()
  await lane(3).locator('.clip').first().click()
  await page.getByRole('application', { name: '步进' }).waitFor()
  await button('添加一行').click()
  await page.getByRole('menuitem', { name: 'Tick-1' }).click()
  for (const sound of ['bd', 'sd', 'hh']) {
    await page.locator('.roll-keys').getByRole('button', { name: sound, exact: true }).click({ button: 'right' })
    await page.getByRole('menuitem', { name: '删除这一行' }).click()
  }
  await page.locator('[data-step="Tick-1 1"]').click()
  assert.match(await code('drums'), /^s\("<Tick-1 ~ ~ ~>"\)$/)
  await ready()
  await saved()
  const ticks = await wav('drums')
  assert.ok(loud(ticks, 0, 0.45) < 0.01 && loud(ticks, 0.49, 0.53) > 0.1, 'the whole recording plays, at its own speed')
  step('audio of the song can be played from code')

  await page.getByRole('group', { name: '编辑方式' }).getByRole('button', { name: '代码' }).click()
  const before = await page.locator('.track').count()
  const midi = await exportSong(page, '音符')
  assert.equal(midi.suggestedFilename(), 'demo-song.mid')
  const bytes = await read(midi)
  assert.equal(bytes.toString('latin1', 0, 4), 'MThd')
  assert.equal(bytes.readUInt16BE(10), 5, 'tempo and four tracks')
  await writeFile(path.join(path.dirname(song), 'again.mid'), bytes)
  await drop(path.join(path.dirname(song), 'again.mid'))
  await page.waitForFunction((n) => document.querySelectorAll('.track').length > n, before)
  await ready()
  assert.equal(await page.locator('.clip.failed').count(), 0)
  assert.equal(await page.locator('.message.bad').count(), 0)
  await saved()
  const again = JSON.parse(await readFile(path.join(song, 'song.json'), 'utf8'))
  assert.equal(again.bpm, bpm)
  const from = again.tracks.at(-4).clips[0].src
  assert.match(await readFile(path.join(song, from), 'utf8'), /^note\("<\[d3,f3,a3,c4,e4\] /)
  await page.keyboard.press('Control+z')
  await page.waitForFunction((n) => document.querySelectorAll('.track').length === n, before)
  step('a song goes out as MIDI and comes back as code, in one step')

  await writeFile(path.join(path.dirname(song), 'bad.mid'), Buffer.from('MThd'))
  await drop(path.join(path.dirname(song), 'bad.mid'))
  await page.locator('.message.bad').getByText('无法导入 bad.mid').waitFor()
  step('a broken MIDI file is refused')
  assert.deepEqual(errors, [])
} catch (e) {
  await page.screenshot({ path: '/tmp/roll-fail.png' })
  throw e
} finally {
  await close()
}
