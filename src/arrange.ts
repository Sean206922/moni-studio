import { blockIdOf, blockSrc, HUES, newId, songBars, type Clip, type Marker, type Song, type Track } from '../shared/song'
import { speedOf } from '../shared/warp'
import { deleteRides, duplicateRides, insertRides } from './automation'
import type { Range } from './player'

/** Pure edits of the arrangement. Each returns a new song and leaves the old one alone, which makes undo free. */

export interface ClipRef {
  track: number
  clip: number
}

const SHORTEST = 1 / 16

/** Fine enough to feel free, and still a clean number in song.json. */
export const FREE = 1 / 192

export const snap = (bars: number, step: number) => Math.round(bars / step) * step

/** The finest grid that is still easy to hit at this zoom, in bars. */
export const gridAt = (pixelsPerBar: number) => [1 / 16, 1 / 8, 1 / 4, 1].find((step) => step * pixelsPerBar >= 12) ?? 4

export const clipAt = (song: Song, ref: ClipRef): Clip | undefined => song.tracks[ref.track]?.clips[ref.clip]

/** Where a clip is now. Undo, imports and drags all move clips to other places in the list. */
export function findClip(song: Song, id: string | undefined): ClipRef | null {
  for (const [track, { clips }] of song.tracks.entries()) {
    const clip = clips.findIndex((c) => c.id === id)
    if (clip >= 0) return { track, clip }
  }
  return null
}

/** Whole bars that a new clip can take before it runs into the next one, up to `wanted`. */
export function roomAt(song: Song, track: number, startBar: number, wanted: number): number {
  const next = Math.min(...song.tracks[track]!.clips.map((c) => c.startBar).filter((bar) => bar > startBar + 1e-9))
  return Math.max(1, Math.min(wanted, Math.floor(next - startBar + 1e-9)))
}

export const isEmpty = (song: Song, track: number, { startBar, bars }: Range) =>
  song.tracks[track]?.clips.every((c) => c.startBar >= startBar + bars - 1e-9 || c.startBar + c.bars <= startBar + 1e-9) ?? false

export function withTrack(song: Song, index: number, change: (track: Track) => Track): Song {
  return { ...song, tracks: song.tracks.map((t, i) => (i === index ? change(t) : t)) }
}

function withClips(song: Song, track: number, change: (clips: Clip[]) => Clip[]): Song {
  return withTrack(song, track, (t) => ({ ...t, clips: change(t.clips) }))
}

/** A clip without an id is a new one. */
export function addClip(song: Song, track: number, { id = newId(), ...clip }: Omit<Clip, 'id'> & { id?: string }): { song: Song; ref: ClipRef } {
  const ref = { track, clip: song.tracks[track]!.clips.length }
  return { song: withClips(song, track, (clips) => [...clips, { id, ...clip }]), ref }
}

export const replaceClip = (song: Song, ref: ClipRef, clip: Clip) =>
  withClips(song, ref.track, (clips) => clips.map((c, i) => (i === ref.clip ? clip : c)))

export function moveClip(song: Song, ref: ClipRef, to: { track: number; startBar: number }, copy = false) {
  const track = Math.min(song.tracks.length - 1, Math.max(0, to.track))
  const clip = { ...clipAt(song, ref)!, startBar: Math.max(1, to.startBar) }
  if (copy) return addClip(song, track, { ...clip, id: undefined })
  if (track === ref.track) return { song: replaceClip(song, ref, clip), ref }
  return addClip(removeClips(song, [clip.id]), track, clip)
}

/** Moves or copies clips together. They stop as one at the start of the song and at the first and last track. */
export function moveClips(song: Song, ids: string[], by: { bars: number; tracks: number }, copy = false): { song: Song; ids: string[] } {
  const found = ids.flatMap((id) => findClip(song, id) ?? [])
  if (found.length === 0) return { song, ids: [] }
  const clips = found.map((ref) => ({ ...clipAt(song, ref)!, track: ref.track }))
  const rows = clips.map((c) => c.track)
  const bars = Math.max(by.bars, 1 - Math.min(...clips.map((c) => c.startBar)))
  const tracks = Math.min(Math.max(by.tracks, -Math.min(...rows)), song.tracks.length - 1 - Math.max(...rows))
  const moved = clips.map(({ id, track, startBar }) => {
    const next = moveClip(song, findClip(song, id)!, { track: track + tracks, startBar: startBar + bars }, copy)
    song = next.song
    return clipAt(song, next.ref)!.id
  })
  return { song, ids: moved }
}

/** Puts copies right behind the originals, as one group. */
export function repeatClips(song: Song, ids: string[]) {
  const clips = ids.flatMap((id) => clipAt(song, findClip(song, id) ?? { track: -1, clip: -1 }) ?? [])
  const span = Math.max(...clips.map((c) => c.startBar + c.bars)) - Math.min(...clips.map((c) => c.startBar))
  return moveClips(song, ids, { bars: span, tracks: 0 }, true)
}

export const removeClips = (song: Song, ids: string[]): Song => ({
  ...song,
  // Tracks that lose nothing stay the same objects, so that they play on undisturbed.
  tracks: song.tracks.map((t) => (t.clips.some((c) => ids.includes(c.id)) ? { ...t, clips: t.clips.filter((c) => !ids.includes(c.id)) } : t)),
})

/**
 * Drags the front edge to `startBar`; what is left stays where it was in time.
 * `loop` is the block length for code. Audio from outside passes none and stops at its first sample.
 */
export function trimStart(clip: Clip, startBar: number, loop?: number): Clip {
  const end = clip.startBar + clip.bars
  const offset = clip.offset ?? 0
  const earliest = loop === undefined ? Math.max(1, clip.startBar - offset) : 1
  const start = Math.min(end - SHORTEST, Math.max(earliest, startBar))
  let cut = offset + start - clip.startBar
  if (loop !== undefined) cut = ((cut % loop) + loop) % loop
  const { offset: _, ...rest } = clip
  return withFades({ ...rest, startBar: start, bars: end - start, ...(cut > 1e-9 && { offset: cut }) }, clip)
}

/** `length` limits audio from outside to the sound it has. Code loops, so it has no limit. */
export function trimEnd(clip: Clip, endBar: number, length = Infinity): Clip {
  const longest = length - (clip.offset ?? 0)
  return withFades({ ...clip, bars: Math.max(SHORTEST, Math.min(longest, endBar - clip.startBar)) }, clip)
}

/** The two fades never overlap. The one that changes pushes back the other one, and none is as good as 0. */
export function withFades({ fadeIn: _in, fadeOut: _out, ...clip }: Clip, { fadeIn = 0, fadeOut = 0 }: Pick<Clip, 'fadeIn' | 'fadeOut'>): Clip {
  const first = Math.min(clip.bars, Math.max(0, fadeIn))
  const last = Math.min(clip.bars - first, Math.max(0, fadeOut))
  return { ...clip, ...(first > 1e-9 && { fadeIn: first }), ...(last > 1e-9 && { fadeOut: last }) }
}

export function addTrack(song: Song, name: string): { song: Song; track: number } {
  const track: Track = { id: newId(), name, volume: 1, pan: 0, mute: false, solo: false, clips: [] }
  return { song: { ...song, tracks: [...song.tracks, track] }, track: song.tracks.length }
}

/** A track without a color has the one of its place. Before places change, it is written down. */
const withColors = (tracks: Track[]) => tracks.map((track, i) => (track.color === undefined ? { ...track, color: i % HUES } : track))

export const removeTrack = (song: Song, index: number): Song => ({
  ...song,
  tracks: withColors(song.tracks).filter((_, i) => i !== index),
})

export function moveTrack(song: Song, from: number, to: number): Song {
  const tracks = withColors(song.tracks)
  tracks.splice(Math.max(0, Math.min(tracks.length - 1, to)), 0, ...tracks.splice(from, 1))
  return { ...song, tracks }
}

/** The copy stands below. Its clips share the code of the originals. */
export function duplicateTrack(song: Song, index: number): Song {
  const tracks = withColors(song.tracks)
  const track = tracks[index]!
  tracks.splice(index + 1, 0, { ...track, id: newId(), clips: track.clips.map((clip) => ({ ...clip, id: newId() })) })
  return { ...song, tracks }
}

export const withBlock = (song: Song, id: string, bars: number): Song => ({
  ...song,
  blocks: { ...song.blocks, [id]: { bars } },
})

/** Clips that play the same source, in the order of the song. */
export const usesOf = (song: Song, src: string): Clip[] =>
  song.tracks.flatMap((t) => t.clips.filter((c) => c.src === src)).sort((a, b) => a.startBar - b.startBar)

const withPicked = (song: Song, ids: string[], change: (clip: Clip) => Clip): Song => ({
  ...song,
  tracks: song.tracks.map((t) => (t.clips.some((c) => ids.includes(c.id)) ? { ...t, clips: t.clips.map((c) => (ids.includes(c.id) ? change(c) : c)) } : t)),
})

/** No name brings the default back. A number at the end counts up over several clips, as in Logic. */
export function renameClips(song: Song, ids: string[], name: string): Song {
  const [, base, number] = /^(.*?)(\d*)$/s.exec(name.trim())!
  const order = song.tracks.flatMap((t) => t.clips.filter((c) => ids.includes(c.id)).sort((a, b) => a.startBar - b.startBar)).map((c) => c.id)
  return withPicked(song, ids, ({ name: _, ...clip }) => {
    const title = number && ids.length > 1 ? `${base}${Number(number) + order.indexOf(clip.id)}` : name.trim()
    return title ? { ...clip, name: title } : clip
  })
}

/** One change to every one of these clips. Undefined takes a property away. */
export const changeClips = (song: Song, ids: string[], change: (clip: Clip) => Partial<Clip>): Song =>
  withPicked(song, ids, (clip) => Object.fromEntries(Object.entries({ ...clip, ...change(clip) }).filter(([, value]) => value !== undefined)) as unknown as Clip)

/** Turns clips around, so that the same stretch of the sound is heard backwards. `lengthOf` tells the length of outside audio in bars. */
export const reverseClips = (song: Song, ids: string[], lengthOf: (clip: Clip) => number): Song =>
  withPicked(song, ids, (whole) => {
    const { offset = 0, reverse, ...clip } = whole
    const id = blockIdOf(clip.src)
    const length = id ? song.blocks[id]!.bars : lengthOf(whole)
    const behind = length - offset - clip.bars
    const cut = id ? ((behind % length) + length) % length : Math.max(0, behind)
    return { ...clip, ...(!reverse && { reverse: true }), ...(cut > 1e-9 && { offset: cut }) }
  })

/** Null brings the color of the track back. */
export const colorClips = (song: Song, ids: string[], color: number | null): Song =>
  withPicked(song, ids, ({ color: _, ...clip }) => (color === null ? clip : { ...clip, color }))

/** Two clips in place of one, cut at `bar`. Null if `bar` is not inside the clip. */
export function splitClip(song: Song, ref: ClipRef, bar: number) {
  const clip = clipAt(song, ref)!
  if (bar < clip.startBar + SHORTEST || bar > clip.startBar + clip.bars - SHORTEST) return null
  const id = blockIdOf(clip.src)
  // Each part keeps the fade at its outer edge.
  const { fadeIn, fadeOut } = clip
  const front = replaceClip(song, ref, withFades(trimEnd(clip, bar), { fadeIn }))
  const behind = trimStart(clip, bar, id ? song.blocks[id]!.bars : undefined)
  return addClip(front, ref.track, { ...withFades(behind, { fadeOut }), id: undefined })
}

// Time: all tracks and the markers together

const shifted = <T extends { startBar: number }>(clips: T[], from: number, by: number): T[] =>
  clips.map((clip) => (clip.startBar >= from - 1e-9 ? { ...clip, startBar: clip.startBar + by } : clip))

const withMarkers = (song: Song, change: (marker: Marker) => Marker | null): Song =>
  song.markers ? { ...song, markers: song.markers.flatMap((marker) => change(marker) ?? []) } : song

/** Cuts every clip that `bar` runs through. */
function splitAll(song: Song, bar: number): Song {
  for (const { clips } of song.tracks) for (const { id } of clips) song = splitClip(song, findClip(song, id)!, bar)?.song ?? song
  return song
}

/** Moves everything from `startBar` on to the right and leaves the bars empty. */
export function insertTime(song: Song, range: Range, rides = insertRides): Song {
  const { startBar, bars } = range
  const cut = splitAll(rides(song, range), startBar)
  return withMarkers({ ...cut, tracks: cut.tracks.map((t) => ({ ...t, clips: shifted(t.clips, startBar, bars) })) }, (m) =>
    m.bar >= startBar ? { ...m, bar: m.bar + bars } : m,
  )
}

/** Takes the bars out, and what comes after them moves up. */
export function deleteTime(song: Song, range: Range): Song {
  const { startBar, bars } = range
  const end = startBar + bars
  const cut = splitAll(splitAll(deleteRides(song, range), startBar), end)
  const isInside = (bar: number) => bar >= startBar - 1e-9 && bar < end - 1e-9
  return withMarkers(
    { ...cut, tracks: cut.tracks.map((t) => ({ ...t, clips: shifted(t.clips.filter((c) => !isInside(c.startBar)), end, -bars) })) },
    (m) => (isInside(m.bar) ? null : m.bar >= end ? { ...m, bar: m.bar - bars } : m),
  )
}

/** Repeats the bars right behind themselves. */
export function duplicateTime(song: Song, range: Range): Song {
  const { startBar, bars } = range
  const end = startBar + bars
  const whole = splitAll(splitAll(song, startBar), end)
  const wide = insertTime(whole, { startBar: end, bars }, () => duplicateRides(whole, range))
  return {
    ...wide,
    tracks: wide.tracks.map((t) => {
      const inside = t.clips.filter((c) => c.startBar >= startBar - 1e-9 && c.startBar < end - 1e-9)
      return { ...t, clips: [...t.clips, ...inside.map((c) => ({ ...c, id: newId(), startBar: c.startBar + bars }))] }
    }),
  }
}

// Markers

export const markersOf = (song: Song): Marker[] => (song.markers ?? []).toSorted((a, b) => a.bar - b.bar)

export const addMarker = (song: Song, bar: number, name: string): Song => ({ ...song, markers: [...(song.markers ?? []), { id: newId(), bar, name }] })

/** Null takes the marker away. */
export const changeMarker = (song: Song, id: string, change: Partial<Marker> | null): Song =>
  withMarkers(song, (marker) => (marker.id !== id ? marker : change && { ...marker, ...change }))

/** From a marker to the next one, or to the end of the song. */
export function sectionAt(song: Song, id: string): Range | null {
  const markers = markersOf(song)
  const at = markers.findIndex((m) => m.id === id)
  const startBar = markers[at]!.bar
  const end = markers[at + 1]?.bar ?? Math.ceil(songBars(song)) + 1
  return end > startBar ? { startBar, bars: end - startBar } : null
}

export function renameBlock(song: Song, from: string, to: string): Song {
  const { [from]: block, ...others } = song.blocks
  const renamed = (clip: Clip) => (clip.src === blockSrc(from) ? { ...clip, src: blockSrc(to) } : clip)
  return {
    ...song,
    blocks: { ...others, [to]: block! },
    tracks: song.tracks.map((track) => ({ ...track, clips: track.clips.map(renamed) })),
  }
}

/** The same stretch of the sound takes up more bars, or fewer. */
function scaled(clip: Clip, by: number): Clip {
  const { bars, offset, fadeIn, fadeOut } = clip
  return {
    ...clip,
    bars: bars * by,
    ...(offset && { offset: offset * by }),
    ...(fadeIn && { fadeIn: fadeIn * by }),
    ...(fadeOut && { fadeOut: fadeOut * by }),
  }
}

/** Says at which tempo audio was recorded, so that it follows the song. Undefined lets it run at its own speed. */
export const followTempo = (song: Song, ids: string[], tempoOf: (clip: Clip) => number | undefined): Song =>
  withPicked(song, ids, (clip) => {
    if (blockIdOf(clip.src)) return clip
    const { tempo: _, ...rest } = clip
    const tempo = tempoOf(clip)
    const next = tempo === undefined ? rest : { ...rest, tempo }
    return scaled(next, speedOf(clip, song.bpm) / speedOf(next, song.bpm))
  })

/** Code follows the tempo, and so does audio that has one. Other audio keeps its length in seconds, so its length in bars changes. */
export const withTempo = (song: Song, bpm: number): Song => ({
  ...song,
  bpm,
  tracks: song.tracks.map((track) => ({
    ...track,
    clips: track.clips.map((clip) => (blockIdOf(clip.src) || clip.tempo !== undefined ? clip : scaled(clip, bpm / song.bpm))),
  })),
})
