import { describe, expect, it } from 'vitest'
import { piecesOf, readMidi, toMidi, writeMidi, type MidiNote } from '../src/midi'

const note = (start: number, bars: number, midi: number, velocity = 1): MidiNote => ({ start, bars, midi, velocity })

it('reads what it writes', () => {
  const lead = [note(0, 0.25, 60), note(0.25, 0.25, 60, 0.5), note(3.5, 1, 72)]
  const drums = [{ ...note(0, 0.0625, 36), isDrum: true }]
  const { bpm, tracks } = readMidi(writeMidi(96, [{ name: '旋律', notes: lead }, { name: 'Drums', notes: drums }]))
  expect(bpm).toBeCloseTo(96, 3)
  expect(tracks.map(({ name, isDrums }) => [name, isDrums])).toEqual([['旋律', false], ['Drums', true]])
  expect(tracks[0]!.notes.map((n) => [n.start, n.bars, n.midi])).toEqual([[0, 0.25, 60], [0.25, 0.25, 60], [3.5, 1, 72]])
  expect(tracks[0]!.notes[1]!.velocity).toBeCloseTo(0.5, 2)
})

it('understands running status, notes that end with velocity 0, and data it does not need', () => {
  const track = [0, 0xf0, 2, 1, 0xf7, 0, 0xc0, 5, 0, 0x90, 60, 127, 96, 60, 0, 0, 64, 127, 96, 64, 0, 0, 0xff, 0x2f, 0]
  const file = Uint8Array.from([...'MThd'].map((c) => c.charCodeAt(0)).concat([0, 0, 0, 6, 0, 0, 0, 1, 0, 96], [...'MTrk'].map((c) => c.charCodeAt(0)), [0, 0, 0, track.length], track))
  expect(readMidi(file)).toEqual({ bpm: null, tracks: [{ name: '', isDrums: false, notes: [note(0, 0.25, 60), note(0.25, 0.25, 64)] }] })
  expect(() => readMidi(new Uint8Array(20))).toThrow('不是 MIDI 文件')
})

describe('code from MIDI', () => {
  it('stays short for notes that are played a little off or a little short', () => {
    const notes = [note(0.002, 0.24, 60), note(0.25, 0.243, 64), note(0.5, 0.49, 67)]
    expect(piecesOf({ name: '', isDrums: false, notes }, 8)).toEqual([{ startBar: 0, bars: 1, code: 'note("c4 e4 g4@2").s("triangle").release(.1).gain(.6)\n' }])
  })

  it('cuts long tracks and leaves out silence', () => {
    const notes = [note(2, 0.1, 35), note(2.5, 0.1, 38), note(17, 0.1, 42)]
    expect(piecesOf({ name: '', isDrums: true, notes }, 8)).toEqual([
      { startBar: 2, bars: 1, code: 's("bd, ~ sd")\n' },
      { startBar: 17, bars: 1, code: 's("hh")\n' },
    ])
  })
})

it('puts drums and noise on the drum channel', () => {
  const sound = { start: 0, bars: 1, midi: null, velocity: 1 }
  expect(toMidi({ ...sound, sound: 'sd' })).toMatchObject({ midi: 38, isDrum: true })
  expect(toMidi({ ...sound, sound: 'white' })).toMatchObject({ midi: 42, isDrum: true })
  expect(toMidi({ ...sound, sound: 'Hook-1' })).toBeNull()
  expect(toMidi({ ...sound, sound: 'sine', midi: 60 })).toEqual({ start: 0, bars: 1, midi: 60, velocity: 1 })
})
