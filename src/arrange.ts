import { blockIdOf, type Clip, type Song, type Track } from '../shared/song'

/** Pure edits of the arrangement. Each returns a new song and leaves the old one alone, which makes undo free. */

export interface ClipRef {
  track: number
  clip: number
}

const SHORTEST = 1 / 16

/** Whole beats, or sixteenths when `fine`. */
export const snap = (bars: number, fine = false) => {
  const grid = fine ? 16 : 4
  return Math.round(bars * grid) / grid
}

export const clipAt = (song: Song, ref: ClipRef): Clip | undefined => song.tracks[ref.track]?.clips[ref.clip]

export function withTrack(song: Song, index: number, change: (track: Track) => Track): Song {
  return { ...song, tracks: song.tracks.map((t, i) => (i === index ? change(t) : t)) }
}

function withClips(song: Song, track: number, change: (clips: Clip[]) => Clip[]): Song {
  return withTrack(song, track, (t) => ({ ...t, clips: change(t.clips) }))
}

export function addClip(song: Song, track: number, clip: Clip): { song: Song; ref: ClipRef } {
  const ref = { track, clip: song.tracks[track]!.clips.length }
  return { song: withClips(song, track, (clips) => [...clips, clip]), ref }
}

export const removeClip = (song: Song, ref: ClipRef) =>
  withClips(song, ref.track, (clips) => clips.filter((_, i) => i !== ref.clip))

export const replaceClip = (song: Song, ref: ClipRef, clip: Clip) =>
  withClips(song, ref.track, (clips) => clips.map((c, i) => (i === ref.clip ? clip : c)))

export function moveClip(song: Song, ref: ClipRef, to: { track: number; startBar: number }, copy = false) {
  const track = Math.min(song.tracks.length - 1, Math.max(0, to.track))
  const clip = { ...clipAt(song, ref)!, startBar: Math.max(1, to.startBar) }
  if (copy) return addClip(song, track, clip)
  if (track === ref.track) return { song: replaceClip(song, ref, clip), ref }
  return addClip(removeClip(song, ref), track, clip)
}

export function repeatClip(song: Song, ref: ClipRef) {
  const clip = clipAt(song, ref)!
  return addClip(song, ref.track, { ...clip, startBar: clip.startBar + clip.bars })
}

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
  const track: Track = { name, volume: 0.8, pan: 0, mute: false, solo: false, clips: [] }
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
