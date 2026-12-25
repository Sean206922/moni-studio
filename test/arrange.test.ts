import { expect, it } from 'vitest'
import type { Clip, Song } from '../shared/song'
import { addClip, findClip, gridAt, moveClip, moveClips, removeClips, renameBlock, repeatClips, roomAt, snap, splitClip, trimEnd, trimStart, withTempo } from '../src/arrange'
import { faderOf, gainAt, inDb, inSides } from '../src/level'
import { encode24 } from '../src/sound'

const clip: Clip = { id: 'c1', src: 'blocks/a.js', startBar: 5, bars: 4 }
const track = { volume: 1, pan: 0, mute: false, solo: false }
const song: Song = {
  version: 1,
  bpm: 120,
  blocks: { a: { bars: 4 } },
  tracks: [
    { ...track, id: 't1', name: 'one', clips: [clip, { ...clip, id: 'c2', startBar: 9 }] },
    { ...track, id: 't2', name: 'two', clips: [] },
  ],
}
const starts = (s: Song) => s.tracks.map((t) => t.clips.map((c) => c.startBar))

it('snaps to a grid that gets finer as the view zooms in', () => {
  expect([snap(1.3, 1 / 4), snap(1.3, 1 / 16)]).toEqual([1.25, 1.3125])
  expect([4, 11, 12, 56, 100, 400].map(gridAt)).toEqual([4, 4, 1, 1 / 4, 1 / 8, 1 / 16])
})

it('moves, copies, repeats and removes without touching the old song', () => {
  const before = structuredClone(song)
  const moved = moveClip(song, { track: 0, clip: 0 }, { track: 1, startBar: 2 })
  expect([starts(moved.song), moved.ref]).toEqual([[[9], [2]], { track: 1, clip: 0 }])
  const outside = moveClip(song, { track: 0, clip: 0 }, { track: 7, startBar: -3 })
  expect(starts(outside.song)).toEqual([[9], [1]])
  const copied = moveClip(song, { track: 0, clip: 0 }, { track: 0, startBar: 1 }, true)
  expect([starts(copied.song), copied.ref]).toEqual([[[5, 9, 1], []], { track: 0, clip: 2 }])
  expect(starts(repeatClips(song, ['c2']).song)).toEqual([[5, 9, 13], []])
  expect(starts(removeClips(song, ['c1']))).toEqual([[9], []])
  expect(starts(addClip(song, 1, clip).song)).toEqual([[5, 9], [5]])
  expect(song).toEqual(before)
  // A clip that moves stays the same clip. A copy is a new one.
  expect(findClip(moved.song, 'c1')).toEqual(moved.ref)
  expect(findClip(copied.song, 'c1')).toEqual({ track: 0, clip: 0 })
  const ids = repeatClips(song, ['c2']).song.tracks[0]!.clips.map((c) => c.id)
  expect(new Set(ids).size).toBe(3)
})

it('trims the front without moving what is left', () => {
  expect(trimStart(clip, 6, 4)).toEqual({ ...clip, startBar: 6, bars: 3, offset: 1 })
  // Pulling a loop to the left shows the end of the pass before.
  expect(trimStart(clip, 4, 4)).toEqual({ ...clip, startBar: 4, bars: 5, offset: 3 })
  expect(trimStart(trimStart(clip, 6, 4), 5, 4)).toEqual(clip)
  expect(trimStart(clip, 99, 4).bars).toBe(1 / 16)
})

it('splits a clip into two that sound like the one before', () => {
  const long = { ...clip, bars: 8 }
  const parts = splitClip(addClip(song, 1, long).song, { track: 1, clip: 0 }, 10.5)!
  expect(parts.song.tracks[1]!.clips).toMatchObject([
    { ...clip, bars: 5.5 },
    { src: clip.src, startBar: 10.5, bars: 2.5, offset: 1.5 },
  ])
  expect(parts.ref).toEqual({ track: 1, clip: 1 })
  for (const outside of [5, 9, 20]) expect(splitClip(song, { track: 0, clip: 0 }, outside)).toBeNull()
})

it('renames a block everywhere', () => {
  const renamed = renameBlock(song, 'a', 'kick')
  expect(renamed.blocks).toEqual({ kick: { bars: 4 } })
  expect(new Set(renamed.tracks.flatMap((t) => t.clips.map((c) => c.src)))).toEqual(new Set(['blocks/kick.js']))
})

it('shows and sets levels in tenths of a dB', () => {
  expect([0, 0.5, 1, 2].map(inDb)).toEqual(['-∞', '-6.0', '0.0', '6.0'])
  for (const gain of [1, 0.8, 0.1, 2]) expect(inDb(gainAt(faderOf(gain)))).toBe(inDb(gain))
  expect([gainAt(0), gainAt(faderOf(1.001))]).toEqual([0, 1])
  expect([-1, -0.2, 0, 0.35].map(inSides)).toEqual(['L100', 'L20', 'C', 'R35'])
})

it('never stretches outside audio past the sound it has', () => {
  const vocal = { ...clip, src: 'audio/v.wav', offset: 1 }
  expect(trimStart(vocal, 1)).toEqual({ id: clip.id, src: vocal.src, startBar: 4, bars: 5 })
  expect(trimEnd(vocal, 99, 6.5).bars).toBe(5.5)
  expect(trimEnd(clip, 99).bars).toBe(94)
  expect(trimEnd(clip, 1).bars).toBe(1 / 16)
})

it('keeps outside audio at its own speed when the tempo changes', () => {
  const vocal = { id: 'v', src: 'audio/v.wav', startBar: 3, bars: 1.5, offset: 0.5 }
  const faster = withTempo(addClip(song, 1, vocal).song, 240)
  expect(faster.tracks[1]!.clips).toEqual([{ ...vocal, bars: 3, offset: 1 }])
  expect(faster.tracks[0]).toEqual(song.tracks[0])
})

it('writes 24-bit samples', () => {
  const wav = encode24({ left: Float32Array.of(0.5, -1), right: Float32Array.of(0, 2) })
  const view = new DataView(wav.buffer)
  expect([view.getUint32(4, true), view.getUint32(40, true)]).toEqual([wav.length - 8, 12])
  const sample = (i: number) => (view.getInt8(46 + i * 3) << 16) | view.getUint16(44 + i * 3, true)
  expect([0, 1, 2, 3].map(sample)).toEqual([0x400000, 0, -0x7fffff, 0x7fffff])
})

it('finds room for a new clip up to the next one', () => {
  expect([roomAt(song, 0, 1, 8), roomAt(song, 0, 4, 4), roomAt(song, 0, 9, 4), roomAt(song, 1, 3, 4)]).toEqual([4, 1, 4, 4])
})

it('moves, copies and repeats several clips as one', () => {
  const ids = ['c2', 'c1']
  expect(starts(moveClips(song, ids, { bars: -10, tracks: 5 }).song)).toEqual([[], [5, 1]])
  expect(starts(moveClips(song, ids, { bars: 1, tracks: -1 }).song)).toEqual([[6, 10], []])
  const copied = moveClips(song, ids, { bars: 20, tracks: 1 }, true)
  expect(starts(copied.song)).toEqual([[5, 9], [29, 25]])
  expect(copied.ids.map((id) => findClip(copied.song, id))).toEqual([{ track: 1, clip: 0 }, { track: 1, clip: 1 }])
  expect(starts(repeatClips(song, ids).song)).toEqual([[5, 9, 17, 13], []])
  expect(moveClips(song, ['gone'], { bars: 1, tracks: 0 })).toEqual({ song, ids: [] })
  expect(removeClips(song, ids).tracks[1]).toBe(song.tracks[1])
})
