import { describe, expect, it } from 'vitest'
import { encodeBlockWav, isFresh, readRecipe, type Recipe } from '../shared/blockWav'
import { audioNameOf, blockIdOf, freeId, parseSong, songBars } from '../shared/song'

const recipe: Recipe = { v: 1, code: 'note("c3 e3") // 贝斯 🎹', bpm: 128, bars: 4, engine: 'superdough@1.4.0' }
const left = Float32Array.from([0, 0.5, -0.25, 1.5])
const right = Float32Array.from([1, -1, 0.125, 0])

const song = () => ({
  version: 1,
  bpm: 120,
  blocks: { bass: { bars: 4 } },
  tracks: [{ id: 't', name: '贝斯', volume: 1, pan: 0, mute: false, solo: false, clips: [{ id: 'c', src: 'blocks/bass.js', startBar: 3, bars: 6 }] }],
})

describe('block WAV', () => {
  it('gives the recipe back exactly', () => {
    expect(readRecipe(encodeBlockWav(left, right, 44100, recipe))).toEqual(recipe)
  })

  it('keeps every sample, including peaks above full scale', () => {
    const bytes = encodeBlockWav(left, right, 44100, recipe)
    const samples = new Float32Array(bytes.slice(-left.length * 8).buffer)
    expect([...samples]).toEqual([0, 1, 0.5, -1, -0.25, 0.125, 1.5, 0])
    expect(new DataView(bytes.buffer).getUint32(4, true)).toBe(bytes.length - 8)
  })

  it('treats other files as having no recipe', () => {
    const wav = encodeBlockWav(left, right, 44100, recipe)
    const renamed = wav.slice()
    renamed.set(new TextEncoder().encode('junk'), 50)
    expect(readRecipe(renamed)).toBeNull()
    expect(readRecipe(new Uint8Array([1, 2, 3]))).toBeNull()
  })

  it('is stale after a change of code, tempo or length, but not of engine', () => {
    expect(isFresh(recipe, recipe.code, 128, 4)).toBe(true)
    expect(isFresh({ ...recipe, engine: 'superdough@9' }, recipe.code, 128, 4)).toBe(true)
    expect(isFresh(recipe, recipe.code + ' ', 128, 4)).toBe(false)
    expect(isFresh(recipe, recipe.code, 129, 4)).toBe(false)
    expect(isFresh(recipe, recipe.code, 128, 2)).toBe(false)
    expect(isFresh(null, recipe.code, 128, 4)).toBe(false)
  })
})

describe('song.json', () => {
  it('accepts a valid song and fills in track defaults', () => {
    const data = song()
    expect(parseSong(data)).toEqual(data)
    const bare = { ...data, tracks: [{ id: 'x', name: 'x', clips: [] }] }
    expect(parseSong(bare).tracks[0]).toEqual({ id: 'x', name: 'x', volume: 1, pan: 0, mute: false, solo: false, clips: [] })
    expect(songBars(parseSong(data))).toBe(8)
  })

  it('gives an id to whatever has none, or has one that is taken', () => {
    const [clip] = song().tracks[0]!.clips
    const { id: _, ...old } = clip!
    const data = { ...song(), tracks: [{ name: 'x', clips: [clip, clip, old] }] }
    const [track] = parseSong(data).tracks
    const ids = [track!.id, ...track!.clips.map((c) => c.id)]
    expect(ids[1]).toBe('c')
    expect(new Set(ids.filter(Boolean)).size).toBe(4)
  })

  it('keeps outside audio and front cuts', () => {
    const data = song()
    Object.assign(data.tracks[0]!.clips[0]!, { src: 'audio/人声.wav', offset: 0.25 })
    expect(parseSong(data)).toEqual(data)
  })

  it.each([
    ['version', { ...song(), version: 2 }],
    ['bpm', { ...song(), bpm: '120' }],
    ['bpm', { ...song(), bpm: Number.NaN }],
    ['blocks.bass.bars', { ...song(), blocks: { bass: { bars: 9 } } }],
    ['blocks/other.js', { ...song(), tracks: [{ name: 'x', clips: [{ src: 'blocks/other.js', startBar: 1, bars: 1 }] }] }],
    ['../secret', { ...song(), tracks: [{ name: 'x', clips: [{ src: 'blocks/../secret.js', startBar: 1, bars: 1 }] }] }],
    ['tracks[0].clips[0].startBar', { ...song(), tracks: [{ name: 'x', clips: [{ src: 'blocks/bass.js', startBar: 0, bars: 1 }] }] }],
  ])('names the field that is wrong: %s', (field, data) => {
    expect(() => parseSong(data)).toThrow(field)
  })

  it('only maps safe names to block ids', () => {
    expect(blockIdOf('blocks/低音-a.js')).toBe('低音-a')
    expect(blockIdOf('blocks/a/b.js')).toBeNull()
    expect(blockIdOf('audio/vocal.wav')).toBeNull()
    expect(audioNameOf('audio/vocal.wav')).toBe('vocal')
    expect(audioNameOf('audio/../song.wav')).toBeNull()
  })

  it('makes a free, legal name out of any file name', () => {
    const taken = (id: string) => ['kick', 'kick-2'].includes(id)
    expect(freeId('kick', taken)).toBe('kick-3')
    expect(freeId('Lead Vox (take 3)', taken)).toBe('Lead-Vox-take-3')
    expect(freeId('人声 干声', taken)).toBe('人声-干声')
    expect(freeId('../..', taken)).toBe('block')
  })
})
