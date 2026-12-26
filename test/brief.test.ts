import { describe, expect, it } from 'vitest'
import type { Song } from '../shared/song'
import { brief } from '../src/brief'
import { loudness, measure } from '../src/loudness'

it('tells the AI about the selected block and what plays at the same time', () => {
  const clip = (id: string, startBar: number, bars: number) => ({ id: `clip-${id}`, src: `blocks/${id}.js`, startBar, bars })
  const track = { id: 'track', name: 't', volume: 1, pan: 0, mute: false, solo: false }
  const song: Song = {
    version: 1,
    bpm: 120,
    blocks: { lead: { bars: 4 }, bass: { bars: 4 }, outro: { bars: 4 } },
    tracks: [
      { ...track, clips: [clip('lead', 5, 4), clip('outro', 9, 4)] },
      { ...track, clips: [clip('bass', 1, 16), { id: 'v', src: 'audio/v.wav', startBar: 5, bars: 2 }] },
    ],
  }
  const situation = { song, audio: [], startBar: 5, bars: 4, codeOf: (id: string) => `code of ${id}`, loudnessOf: () => -20 }
  const block = { id: 'lead', bars: 4, code: 'LEAD', like: { lufs: -18.04, peakDb: -3, silentBars: [2] } }
  const said = brief({ ...situation, blocks: [block], lastOutcome: '拒绝了' })
  expect(said).toContain('<selected_block id="lead" bars="4">\nLEAD\n</selected_block>')
  expect(said).toContain('code of bass')
  expect(said).not.toContain('code of outro')
  expect(said).toContain('响度 -18.0 LUFS，峰值 -3.0 dBFS，第 2 小节没有声音')
  expect(said).toContain('上一份草稿，用户拒绝了')
  expect(said).toContain('loudness="-20.0 LUFS"')
  expect(said).not.toContain('clip-lead')

  const lines = brief({ ...situation, blocks: [{ ...block, code: 'a\nb\nc', lines: { from: 2, to: 3 } }], lastOutcome: null })
  expect(lines).toContain('第 2 到 3 行：\nb\nc')
  const fresh = brief({ ...situation, blocks: [], track: '铺底', lastOutcome: null })
  expect(fresh).toContain('<new_clip track="铺底" startBar="5" bars="4" />')
  expect(fresh).toContain('code of lead')
  expect(fresh).not.toContain('selected_block')
})

describe('loudness', () => {
  const sine = (seconds: number, db: number, rate = 44100) =>
    Float32Array.from({ length: seconds * rate }, (_, i) => 10 ** (db / 20) * Math.sin((2 * Math.PI * 997 * i) / rate))

  it('matches the reference values of the standard', () => {
    // BS.1770-4: a full scale 997 Hz sine in one channel reads -3.01.
    expect(loudness([sine(3, 0)], 44100)).toBeCloseTo(-3.01, 1)
    expect(loudness([sine(3, 0, 48000)], 48000)).toBeCloseTo(-3.01, 1)
    // EBU Tech 3341, case 1.
    expect(loudness([sine(5, -23), sine(5, -23)], 44100)).toBeCloseTo(-23, 1)
  })

  it('does not count pauses', () => {
    const paused = new Float32Array(44100 * 10)
    paused.set(sine(5, -23))
    expect(loudness([paused, paused], 44100)).toBeCloseTo(-23, 0)
    expect(loudness([new Float32Array(44100)], 44100)).toBe(-Infinity)
  })

  it('finds bars without sound', () => {
    const data = new Float32Array(44100 * 4)
    data.set(sine(1, -6), 44100)
    const { silentBars, peakDb } = measure([data], 44100, 4, 1)
    expect(silentBars).toEqual([1, 3, 4])
    expect(peakDb).toBeCloseTo(-6, 1)
  })
})
