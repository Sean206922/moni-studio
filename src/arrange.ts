import { blockIdOf, blockSrc, newId, type Clip, type Song, type Track } from '../shared/song'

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
  return { ...rest, startBar: start, bars: end - start, ...(cut > 1e-9 && { offset: cut }) }
}

/** `length` limits audio from outside to the sound it has. Code loops, so it has no limit. */
export function trimEnd(clip: Clip, endBar: number, length = Infinity): Clip {
  const longest = length - (clip.offset ?? 0)
  return { ...clip, bars: Math.max(SHORTEST, Math.min(longest, endBar - clip.startBar)) }
}

export function addTrack(song: Song, name: string): { song: Song; track: number } {
  const track: Track = { id: newId(), name, volume: 1, pan: 0, mute: false, solo: false, clips: [] }
  return { song: { ...song, tracks: [...song.tracks, track] }, track: song.tracks.length }
}

export const removeTrack = (song: Song, index: number): Song => ({
  ...song,
  tracks: song.tracks.filter((_, i) => i !== index),
})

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

/** Null brings the color of the track back. */
export const colorClips = (song: Song, ids: string[], color: number | null): Song =>
  withPicked(song, ids, ({ color: _, ...clip }) => (color === null ? clip : { ...clip, color }))

/** Two clips in place of one, cut at `bar`. Null if `bar` is not inside the clip. */
export function splitClip(song: Song, ref: ClipRef, bar: number) {
  const clip = clipAt(song, ref)!
  if (bar < clip.startBar + SHORTEST || bar > clip.startBar + clip.bars - SHORTEST) return null
  const id = blockIdOf(clip.src)
  const front = replaceClip(song, ref, trimEnd(clip, bar))
  return addClip(front, ref.track, { ...trimStart(clip, bar, id ? song.blocks[id]!.bars : undefined), id: undefined })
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

/** Code follows the tempo. Outside audio keeps its length in seconds, so its length in bars changes. */
export const withTempo = (song: Song, bpm: number): Song => ({
  ...song,
  bpm,
  tracks: song.tracks.map((track) => ({
    ...track,
    clips: track.clips.map((clip) => {
      if (blockIdOf(clip.src)) return clip
      const scale = bpm / song.bpm
      return { ...clip, bars: clip.bars * scale, ...(clip.offset && { offset: clip.offset * scale }) }
    }),
  })),
})
