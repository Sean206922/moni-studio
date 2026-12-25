import { describe, expect, it } from 'vitest'
import { audibleEnd, duckCurve, ringTime, tailLength } from '../room/envelope'
import type { Clip, Song } from '../shared/song'
import { planCues, trackGains } from '../src/plan'

const track = { id: 't', name: 't', volume: 0.5, pan: 0, mute: false, solo: false }
/** 120 bpm: one bar is 2 seconds. Block "a" is 4 bars, 8 seconds. */
const song = (clips: Partial<Clip>[]): Song => ({
  version: 1,
  bpm: 120,
  blocks: { a: { bars: 4 } },
  tracks: [{ ...track, clips: clips.map((c) => ({ id: 'c', src: 'blocks/a.js', startBar: 1, bars: 4, ...c })) }],
})
const nineSeconds = () => 9

describe('playback plan', () => {
  it('loops a long clip and lets the last tail ring', () => {
    expect(planCues(song([{ startBar: 2, bars: 8 }]), nineSeconds, 0)).toEqual([
      { track: 0, src: 'blocks/a.js', at: 2, offset: 0 },
      { track: 0, src: 'blocks/a.js', at: 10, offset: 0 },
    ])
  })

  it('cuts a repeat that does not fit', () => {
    expect(planCues(song([{ startBar: 1, bars: 6 }]), nineSeconds, 0)).toEqual([
      { track: 0, src: 'blocks/a.js', at: 0, offset: 0 },
      { track: 0, src: 'blocks/a.js', at: 8, offset: 0, length: 4 },
    ])
  })

  it('starts in the middle, still ringing tails included', () => {
    expect(planCues(song([{ startBar: 1, bars: 8 }]), nineSeconds, 8.5)).toEqual([
      { track: 0, src: 'blocks/a.js', at: 0, offset: 8.5 },
      { track: 0, src: 'blocks/a.js', at: 0, offset: 0.5 },
    ])
    expect(planCues(song([{ startBar: 1, bars: 2 }]), nineSeconds, 3)).toEqual([
      { track: 0, src: 'blocks/a.js', at: 0, offset: 3, length: 1 },
    ])
  })

  it('skips blocks without a sound yet, and clips already over', () => {
    expect(planCues(song([{ startBar: 1, bars: 4 }]), () => undefined, 0)).toEqual([])
    expect(planCues(song([{ startBar: 1, bars: 4 }]), nineSeconds, 9)).toEqual([])
  })

  it('starts a trimmed clip inside the block, and loops on from there', () => {
    expect(planCues(song([{ startBar: 2, bars: 5, offset: 1 }]), nineSeconds, 0)).toEqual([
      { track: 0, src: 'blocks/a.js', at: 2, offset: 2 },
      { track: 0, src: 'blocks/a.js', at: 8, offset: 0, length: 4 },
    ])
  })

  it('plays outside audio once, and cuts it only where the clip ends early', () => {
    const vocal = { src: 'audio/vocal.wav', startBar: 3 }
    expect(planCues(song([{ ...vocal, bars: 4.5 }]), nineSeconds, 0)).toEqual([{ track: 0, src: vocal.src, at: 4, offset: 0 }])
    expect(planCues(song([{ ...vocal, bars: 2, offset: 0.5 }]), nineSeconds, 0)).toEqual([
      { track: 0, src: vocal.src, at: 4, offset: 1, length: 4 },
    ])
  })

  it('cuts what still plays at the end of a loop, and lets the rest ring on', () => {
    // Bars 3 and 4 of a block that goes on: cut at the end of the loop.
    expect(planCues(song([{ bars: 8 }]), nineSeconds, 4, { since: 4, until: 6 })).toEqual([
      { track: 0, src: 'blocks/a.js', at: 0, offset: 4, length: 2 },
    ])
    // The block ends with the loop: its tail rings into the next pass.
    expect(planCues(song([{ bars: 8 }]), nineSeconds, 0, { since: 0, until: 8 })).toEqual([{ track: 0, src: 'blocks/a.js', at: 0, offset: 0 }])
    // So the tail of the block before the loop must not be played again.
    expect(planCues(song([{ bars: 8 }]), nineSeconds, 8, { since: 8, until: 16 })).toEqual([{ track: 0, src: 'blocks/a.js', at: 0, offset: 0 }])
  })

  it('lets solo silence the others, and mute win over solo', () => {
    const three = { ...song([]), tracks: [{ ...track, clips: [] }, { ...track, solo: true, clips: [] }, { ...track, solo: true, mute: true, clips: [] }] }
    expect(trackGains(three)).toEqual([0, 0.5, 0])
  })
})

describe('tail', () => {
  it('covers long notes, struck sounds, echoes and reverb', () => {
    expect(ringTime({ release: 1 }, 6, 0.5)).toBe(7)
    expect(ringTime({ s: 'sbd' }, 0.1, 0.5)).toBeCloseTo(0.51)
    // Feedback .5 needs 10 repeats to fall by 60 dB.
    expect(ringTime({ delay: 0.5, delaytime: 0.25 }, 1, 0.5)).toBeCloseTo(1.01 + 0.25 * 11)
    expect(ringTime({ room: 0.5, roomsize: 4 }, 1, 0.5)).toBeCloseTo(5.11)
  })
  it('is limited, and trimmed to what can be heard', () => {
    expect(tailLength(1000, 8)).toBe(20)
    expect(tailLength(3, 8)).toBeCloseTo(0.05)
    const quiet = new Float32Array(10)
    const ringing = Float32Array.from([1, 1, 1, 0, 0.5, 0, 0, 0, 0, 0])
    expect(audibleEnd([quiet, ringing], 2)).toBe(5)
    expect(audibleEnd([quiet, quiet], 2)).toBe(2)
  })
})

describe('ducking', () => {
  const at = (steps: ReturnType<typeof duckCurve>, time: number) => {
    let previous = { value: 1, time: 0 }
    for (const step of steps) {
      if (step.time >= time) {
        if (step.kind === 'set' || step.time === previous.time) return previous.value
        return previous.value * (step.value / previous.value) ** ((time - previous.time) / (step.time - previous.time))
      }
      previous = step
    }
    return previous.value
  }

  it('goes down on the hit and comes back afterwards', () => {
    const curve = duckCurve([{ time: 1, onset: 0, attack: 0.2, depth: 0.64 }])
    expect(at(curve, 0.98)).toBe(1)
    expect(at(curve, 1)).toBeCloseTo(0.2)
    expect(at(curve, 1.1)).toBeCloseTo(Math.sqrt(0.2))
    expect(at(curve, 1.3)).toBe(1)
  })

  it('has no jumps when a hit lands before the last one has recovered', () => {
    const curve = duckCurve([
      { time: 1.1, onset: 0, attack: 0.2, depth: 0.64 },
      { time: 1, onset: 0, attack: 0.2, depth: 0.64 },
      { time: 1.105, onset: 0.02, attack: 0.2, depth: 0.64 },
    ])
    const times = curve.map((s) => s.time)
    expect(times).toEqual(times.toSorted((a, b) => a - b))
    for (let t = 0.995; t < 1.5; t += 0.0005) expect(Math.abs(at(curve, t + 0.0005) - at(curve, t))).toBeLessThan(0.13)
    expect(at(curve, 2)).toBe(1)
  })
})
