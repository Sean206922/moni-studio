import { expect, test } from 'vitest'
import type { Song } from '../shared/song'
import { heardAt, litSpans, piecesOf, placeIn, placeOf } from '../src/sounding'

const clip = (id: string, startBar: number, bars: number, more = {}) => ({ id, src: 'blocks/a.js', startBar, bars, ...more })
const track = (id: string, clips: object[], more = {}) => ({ id, name: id, volume: 1, pan: 0, mute: false, solo: false, clips, ...more })
const song = (tracks: object[]) => ({ version: 1, bpm: 120, blocks: { a: { bars: 2 } }, tracks }) as unknown as Song

test('a place in the song is a place in the code: repeats, cuts and reverse', () => {
  expect(placeIn(clip('x', 5, 8), 8.5, 2)).toBeCloseTo(1.5)
  expect(placeIn(clip('x', 5, 8, { offset: 0.5 }), 5, 2)).toBeCloseTo(0.5)
  expect(placeIn(clip('x', 5, 8, { reverse: true }), 5.25, 2)).toBeCloseTo(1.75)
  expect(placeIn(clip('x', 5, 8), 13, 2)).toBeNull()
  expect(placeOf(song([track('one', [clip('x', 1, 2)], { mute: true }), track('two', [clip('y', 2, 2)])]), 'blocks/a.js', 2.25)).toBeCloseTo(0.25)
})

test('one clip per track that is heard, or that comes up', () => {
  const all = song([track('one', [clip('a', 1, 2), clip('b', 4, 2)]), track('two', [clip('c', 1, 8)], { mute: true }), track('three', [clip('d', 1, 8, { mute: true })])])
  expect(heardAt(all, 1).map(({ clip, isOn }) => [clip.id, isOn])).toEqual([['a', true]])
  expect(heardAt(all, 3, 2).map(({ clip, isOn }) => [clip.id, isOn])).toEqual([['b', false]])
  expect(heardAt(all, 3)).toEqual([])
})

test('only what is heard right now is lit, once', () => {
  const events = [
    { start: 0, bars: 0.5, value: {}, at: [[3, 5]] },
    { start: 0, bars: 1, value: {}, at: [[3, 5], [8, 10]] },
    { start: 0.5, bars: 0.5, value: {}, at: [[6, 7]] },
  ] as Parameters<typeof litSpans>[0]
  expect(litSpans(events, 0.1)).toEqual([[3, 5], [8, 10]])
  expect(litSpans(events, 0.5)).toEqual([[3, 5], [6, 7], [8, 10]])
  expect(piecesOf('s("bd x hh")', events).map(({ text, canLight }) => [text, canLight])).toEqual([['s("', false], ['bd', true], [' ', false], ['x', true], [' ', false], ['hh', true], ['")', false]])
})
