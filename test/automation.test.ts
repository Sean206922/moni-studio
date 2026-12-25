import { describe, expect, it } from 'vitest'
import { deleteRides, duplicateRides, insertRides, schedule, valueAt, withPoints, withRides } from '../src/automation'
import { parseSong, type Point, type Song } from '../shared/song'

const p = (bar: number, value: number): Point => ({ bar, value })
const song = (points: Point[]): Song => ({ version: 1, bpm: 120, blocks: {}, tracks: [{ id: 'a', name: 'a', volume: 1, pan: 0, mute: false, solo: false, clips: [], automation: { pan: points } }] })
const pan = ({ tracks }: Song) => tracks[0]!.automation!.pan!.map(({ bar, value }) => [bar, value])

describe('the line', () => {
  it('goes straight between points, holds outside of them, and can jump', () => {
    const line = [p(2, -1), p(4, 1), p(4, 0), p(5, 0)]
    expect([1, 2, 3, 3.999999, 4, 9].map((bar) => Number(valueAt('pan', line, bar).toFixed(3)))).toEqual([-1, -1, 0, 1, 0, 0])
    expect(valueAt('lpf', [p(1, 100), p(3, 10000)], 2)).toBeCloseTo(1000, 0)
  })

  it('is lined up from the middle of a ramp to the end of a pass', () => {
    const events: [string, number, number][] = []
    const round = (n: number) => Number(n.toFixed(6))
    const param = {
      setValueAtTime: (v: number, t: number) => events.push(['set', round(v), round(t)]),
      linearRampToValueAtTime: (v: number, t: number) => events.push(['ramp', round(v), round(t)]),
    } as unknown as AudioParam
    // Two seconds are a bar. Heard from the middle of bar 2 to the middle of bar 3.
    schedule(param, 'pan', [p(1, -1), p(3, 1), p(4, 0)], { at: 10, from: 3, until: 5 }, 120)
    expect(events).toEqual([['set', 0.5, 10], ['set', 0.5, 10], ['ramp', 1, 11], ['set', 1, 11], ['ramp', 0.5, 12]])
  })
})

it('moves with the time of the song', () => {
  const line = song([p(1, -1), p(3, 1), p(5, 0)])
  expect(pan(insertRides(line, { startBar: 2, bars: 4 }))).toEqual([[1, -1], [2, 0], [6, 0], [7, 1], [9, 0]])
  expect(pan(deleteRides(line, { startBar: 2, bars: 2 }))).toEqual([[1, -1], [2, 0], [2, 0.5], [3, 0]])
  expect(pan(deleteRides(line, { startBar: 1, bars: 8 }))).toEqual([[1, 0]])
  expect(pan(duplicateRides(line, { startBar: 1, bars: 2 }))).toEqual([[1, -1], [3, 1], [3, -1], [5, 1], [5, 1], [7, 0]])
})

it('switches on the effects it needs, and leaves nothing behind when it goes', () => {
  expect(withRides({ low: 3 }, { room: [p(1, 0), p(2, 0.4)], hpf: [p(1, 20)], volume: [p(1, 1)] })).toEqual({ low: 3, room: 0.4, hpf: 20 })
  expect(withPoints({ automation: { pan: [p(1, 0)] } }, 'pan', [])).toEqual({})
  const read = parseSong(JSON.parse(JSON.stringify(song([p(3, 1), p(1, 0)]))))
  expect(pan(read)).toEqual([[1, 0], [3, 1]])
  expect(() => parseSong({ ...song([]), tracks: [{ ...song([]).tracks[0], automation: { pan: [{ bar: 0, value: 1 }] } }] })).toThrow('tracks[0].automation.pan[0].bar')
})
