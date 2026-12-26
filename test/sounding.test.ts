import { expect, test } from 'vitest'
import type { Song } from '../shared/song'
import { lanesAt, linesOf, litSpans, piecesOf, placeIn, placeOf } from '../src/sounding'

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

const brief = (lanes: ReturnType<typeof lanesAt>) => lanes.map(({ clip, isOn }) => [clip?.id, isOn])

test('every track keeps its place, and shows what it waits for', () => {
  const all = song([track('one', [clip('a', 1, 2), clip('b', 6, 2, { src: 'blocks/b.js' })]), track('empty', []), track('two', [clip('c', 1, 8), clip('off', 9, 8, { mute: true })], { mute: true })])
  expect(brief(lanesAt(all, 1))).toEqual([['a', true], [undefined, false], ['c', true]])
  expect(brief(lanesAt(all, 3.5))[0]).toEqual(['b', false])
  expect(brief(lanesAt(all, 8))[0]).toEqual(['b', false])
  expect(lanesAt(all, 1).map((l) => l.isMuted)).toEqual([false, false, true])
})

test('in a loop, what comes next may be at its start', () => {
  const all = song([track('one', [clip('a', 1, 4), clip('b', 9, 4, { src: 'blocks/b.js' })])])
  expect(brief(lanesAt(all, 6, { startBar: 3, bars: 4 }))).toEqual([['a', false]])
  expect(brief(lanesAt(all, 6))).toEqual([['b', false]])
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

test('lines keep their places in the code and know whether they can light up', () => {
  const events = [{ start: 0, bars: 1, value: {}, at: [[12, 14]] }] as unknown as Parameters<typeof litSpans>[0]
  expect(linesOf('// hi\n\ns(  "bd")\n.lpf(9)', events).map(({ pieces, canLight }) => [pieces.map(({ from, text }) => `${from} ${text}`), canLight])).toEqual([
    [['0 // hi'], false],
    [[], false],
    [['7 s(  "', '12 bd', '14 ")'], true],
    [['17 .lpf(9)'], false],
  ])
})
