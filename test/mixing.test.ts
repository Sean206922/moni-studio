import { execFileSync } from 'node:child_process'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { parseSong, type Clip, type Song } from '../shared/song'
import { addMarker, changeClips, changeMarker, deleteTime, duplicateTime, duplicateTrack, insertTime, moveTrack, reverseClips, sectionAt, splitClip, trimEnd, withFades } from '../src/arrange'
import { planCues } from '../src/plan'
import { crc32, zip } from '../src/zip'

const track = { volume: 1, pan: 0, mute: false, solo: false }
const clip: Clip = { id: 'c1', src: 'blocks/a.js', startBar: 1, bars: 4 }
const song: Song = {
  version: 1,
  bpm: 120,
  blocks: { a: { bars: 4 } },
  tracks: [
    { ...track, id: 't1', name: 'one', clips: [clip, { ...clip, id: 'c2', startBar: 9 }] },
    { ...track, id: 't2', name: 'two', clips: [] },
  ],
}
const places = (s: Song) => s.tracks[0]!.clips.map((c) => [c.startBar, c.bars]).toSorted((a, b) => a[0]! - b[0]!)

describe('clips', () => {
  it('never lets two fades overlap', () => {
    expect(withFades(clip, { fadeIn: 3, fadeOut: 3 })).toEqual({ ...clip, fadeIn: 3, fadeOut: 1 })
    expect(withFades({ ...clip, fadeIn: 2 }, {})).toEqual(clip)
    expect(trimEnd({ ...clip, fadeIn: 1, fadeOut: 2 }, 3)).toEqual({ ...clip, bars: 2, fadeIn: 1, fadeOut: 1 })
  })

  it('keeps the fades at the outer ends of a cut', () => {
    const faded = changeClips(song, ['c1'], () => ({ fadeIn: 1, fadeOut: 1, gain: 0.5 }))
    const [first, , second] = splitClip(faded, { track: 0, clip: 0 }, 3)!.song.tracks[0]!.clips
    expect([first!.fadeIn, first!.fadeOut, first!.gain]).toEqual([1, undefined, 0.5])
    expect([second!.fadeIn, second!.fadeOut, second!.gain]).toEqual([undefined, 1, 0.5])
  })

  it('turns the stretch that is heard around, and back again', () => {
    const cut = changeClips(song, ['c1'], () => ({ offset: 1, bars: 2 }))
    const once = reverseClips(cut, ['c1'], () => 0)
    expect(once.tracks[0]!.clips[0]).toMatchObject({ reverse: true, offset: 1, bars: 2 })
    const short = reverseClips(changeClips(song, ['c1'], () => ({ bars: 1 })), ['c1'], () => 0)
    expect(short.tracks[0]!.clips[0]).toMatchObject({ reverse: true, offset: 3 })
    expect(reverseClips(once, ['c1'], () => 0)).toEqual(cut)
  })

  it('plans gain, fades and silence', () => {
    const [cue] = planCues(changeClips(song, ['c1'], () => ({ gain: 0.5, fadeIn: 1, fadeOut: 0.5 })), () => 8, 0)
    expect(cue).toMatchObject({ gain: 0.5, fadeIn: [0, 2], fadeOut: [7, 8] })
    expect(planCues(changeClips(song, ['c1', 'c2'], () => ({ mute: true })), () => 8, 0)).toEqual([])
  })
})

describe('time', () => {
  it('inserts, takes out and repeats a stretch on all tracks', () => {
    const middle = { startBar: 3, bars: 2 }
    expect(places(insertTime(song, middle))).toEqual([[1, 2], [5, 2], [11, 4]])
    expect(places(deleteTime(song, middle))).toEqual([[1, 2], [7, 4]])
    expect(places(duplicateTime(song, { startBar: 1, bars: 4 }))).toEqual([[1, 4], [5, 4], [13, 4]])
  })

  it('takes the markers along', () => {
    const marked = addMarker(addMarker(song, 1, 'A'), 9, 'B')
    expect(insertTime(marked, { startBar: 3, bars: 2 }).markers!.map((m) => m.bar)).toEqual([1, 11])
    expect(deleteTime(marked, { startBar: 8, bars: 4 }).markers!.map((m) => m.name)).toEqual(['A'])
    const [a, b] = marked.markers!
    expect(sectionAt(marked, a!.id)).toEqual({ startBar: 1, bars: 8 })
    expect(sectionAt(marked, b!.id)).toEqual({ startBar: 9, bars: 4 })
    expect(changeMarker(marked, a!.id, null).markers).toEqual([b])
  })
})

it('keeps the colors when tracks change places', () => {
  expect(moveTrack(song, 0, 1).tracks.map((t) => [t.name, t.color])).toEqual([['two', 1], ['one', 0]])
  const twice = duplicateTrack(song, 0)
  expect(twice.tracks.map((t) => t.name)).toEqual(['one', 'one', 'two'])
  expect(new Set(twice.tracks.flatMap((t) => [t.id, ...t.clips.map((c) => c.id)])).size).toBe(7)
})

it('reads the new fields of a song and refuses wrong ones', () => {
  const full: Song = {
    ...changeClips(song, ['c1'], () => ({ gain: 2, fadeIn: 1, reverse: true, mute: true })),
    master: { volume: 0.5, fx: 'master.limit(-1)' },
    markers: [{ id: 'm', bar: 3, name: 'A' }],
  }
  expect(parseSong(structuredClone(full))).toEqual(full)
  for (const change of [{ gain: 9 }, { gain: -1 }, { fadeIn: -1 }, { mute: 'yes' }])
    expect(() => parseSong(changeClips(song, ['c1'], () => change as Partial<Clip>))).toThrow()
})

it('writes a ZIP that other programs can read', async () => {
  expect(crc32(new TextEncoder().encode('123456789'))).toBe(0xcbf43926)
  const file = path.join(mkdtempSync(path.join(tmpdir(), 'zip-')), 'a.zip')
  const bytes = (text: string) => new TextEncoder().encode(text) as Uint8Array<ArrayBuffer>
  writeFileSync(file, new Uint8Array(await zip([{ name: '01 鼓.wav', bytes: bytes('drums') }, { name: '02.wav', bytes: bytes('') }]).arrayBuffer()))
  const read = 'import sys,zipfile;z=zipfile.ZipFile(sys.argv[1]);assert z.testzip() is None;print([(i.filename,z.read(i).decode()) for i in z.infolist()])'
  expect(execFileSync(process.platform === 'win32' ? 'python' : 'python3', ['-X', 'utf8', '-c', read, file], { encoding: 'utf8' }).trim()).toBe("[('01 鼓.wav', 'drums'), ('02.wav', '')]")
})
