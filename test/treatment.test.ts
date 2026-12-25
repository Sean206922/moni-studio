import { expect, it } from 'vitest'
import { parseSong, type Clip, type Song, type Track } from '../shared/song'
import { clipCode, clipFrom, codeOf, fromFile, toFile, trackCode, trackFrom, withClipCode, withEdits } from '../src/treatment'

const track = (id: string, name: string, more: Partial<Track> = {}): Track => ({ id, name, volume: 1, pan: 0, mute: false, solo: false, clips: [], ...more })
const clip = (more: Partial<Clip> = {}): Clip => ({ id: 'c', src: 'audio/voice.wav', startBar: 1, bars: 4, ...more })
const song = (...tracks: Track[]): Song => ({ version: 1, bpm: 120, blocks: { a: { bars: 4 } }, tracks })
const drums = track('d', '鼓')
const lead = track('l', '主音', {
  fx: 'track.hpf(200).lpf(800) // dark',
  sidechain: 'd',
  automation: { lpf: [{ bar: 5, value: 400 }, { bar: 9.5, value: 12000 }], pan: [{ bar: 1, value: -0.5 }] },
})

it('writes effects, automation and sidechain as one line of code, and reads the same from it', () => {
  const code = trackCode({ ...lead, fx: 'track.hpf(200).lpf(800)' }, [drums, lead])
  expect(code).toBe('track.hpf(200).lpf("5:400 9.5:12000").pan("1:-0.5").sidechain("鼓")')
  expect(trackFrom(code, [drums, lead], lead)).toEqual({ fx: 'track.hpf(200).lpf(800)', sidechain: 'd', automation: lead.automation })
  expect(trackCode(lead, [drums, lead])).toBe(`${code} // dark`)
  // Without the old number, it is where the line begins.
  expect(trackFrom(code, [drums, lead]).fx).toBe('track.hpf(200).lpf(400)')
  expect(trackFrom('track', [drums])).toEqual({})
})

it('tells tracks with the same name apart', () => {
  const tracks = [drums, track('e', '鼓'), lead]
  expect(trackCode({ sidechain: 'e' }, tracks)).toBe('track.sidechain("鼓:2")')
  expect(trackFrom('track.sidechain("鼓:2")', tracks).sidechain).toBe('e')
  const quoted = [track('q', 'a "b" \\')]
  expect(trackFrom(trackCode({ sidechain: 'q' }, quoted), quoted).sidechain).toBe('q')
})

it('says what is wrong with code', () => {
  for (const [code, words] of [
    ['track.sidechain("x")', '没有叫“x”'],
    ['track.lpf("5-400")', '小节:数值'],
    ['track.volume(1)', '自动化'],
    ['track.distort("1:1")', '不能自动化'],
    ['track.nope(1)', '没有 .nope()'],
    ['track.lpf(', '没有写完'],
    ['clip.gain(1)', '要以 track 开头'],
  ])
    expect(() => trackFrom(code!, [drums]), code).toThrow(words)
  expect(() => clipFrom('clip.transpose(2)', 'blocks/a.js')).toThrow('音频片段')
  expect(() => clipFrom('clip.constructor()', 'audio/a.wav')).toThrow('没有 .constructor()')
  expect(() => clipFrom('clip.gain()', 'audio/a.wav')).toThrow('数字')
})

it('writes the treatment of a clip as code', () => {
  const treated = { gain: 0.8, fadeIn: 1, reverse: true, pitch: -2.5, formant: true, tempo: 98.5 }
  const code = 'clip.gain(0.8).fadeIn(1).reverse().transpose(-2.5).formant().tempo(98.5)'
  expect(clipCode(treated)).toBe(code)
  expect(clipFrom(code, 'audio/a.wav')).toEqual(treated)
  expect(clipFrom('clip.gain(1).transpose(0).gain(99)', 'audio/a.wav')).toEqual({ gain: 4 })
})

it('keeps the same stretch of sound when code turns it around or gives it a tempo', () => {
  const before = song(track('t', 't', { clips: [clip({ offset: 1 })] }))
  const length = () => 10
  const turned = withClipCode(before, ['c'], 'clip.reverse()', length).tracks[0]!.clips[0]!
  expect(turned).toMatchObject({ reverse: true, offset: 5, bars: 4 })
  // A recording at 60 is played twice as fast in a song at 120.
  expect(withClipCode(before, ['c'], 'clip.tempo(60).fadeIn(1)', length).tracks[0]!.clips[0]).toMatchObject({ tempo: 60, bars: 2, offset: 0.5, fadeIn: 1 })
})

it('stores code in the file, and still reads files from before', () => {
  const now = song(drums, { ...lead, clips: [clip({ gain: 0.5, pitch: 3 }), clip({ id: 'x', src: 'blocks/a.js' })] })
  const file = toFile(now)
  expect(JSON.stringify(file)).not.toMatch(/automation|"sidechain"|"gain"|"pitch"/)
  expect(file.tracks[1]!.clips.map((c) => c.fx)).toEqual(['clip.gain(0.5).transpose(3)', undefined])
  const back = fromFile(parseSong(JSON.parse(JSON.stringify(file))))
  expect(toFile(back)).toEqual(file)
  expect(back.tracks[1]).toMatchObject({ sidechain: 'd', automation: lead.automation })
  expect(fromFile(parseSong(now))).toEqual(parseSong(now))
  const slip = song({ ...drums, fx: 'track.oops(1)' })
  expect(toFile(fromFile(slip))).toEqual(slip)
  expect(() => fromFile(song({ ...drums, clips: [clip({ fx: 'clip.oops()' })] }))).toThrow('轨道“鼓”第 1 小节')
})

it('drafts changes and takes them back', () => {
  const now = song(drums, { ...lead, clips: [clip()] })
  const edits = [
    { kind: 'track', id: 'l', after: 'track.room(0.3)' },
    { kind: 'clip', id: 'c', after: 'clip.gain(0.5)' },
    { kind: 'master', id: 'master', after: 'master.limit(-1)' },
  ] as const
  const next = withEdits(now, [...edits], () => 4)
  expect(edits.map((edit) => codeOf(next, edit))).toEqual(edits.map(({ after }) => after))
  const back = withEdits(next, edits.map((edit) => ({ ...edit, after: codeOf(now, edit)! })), () => 4)
  expect(edits.map((edit) => codeOf(back, edit))).toEqual(edits.map((edit) => codeOf(now, edit)))
  expect(codeOf(now, { kind: 'clip', id: 'gone' })).toBeNull()
})
