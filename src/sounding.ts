import type { RoomEvent } from '../room/protocol'
import { blockIdOf, type Clip, type Song, type Track } from '../shared/song'
import { trackGains } from './plan'

/** Which part of the code is heard right now, and on which tracks. */

export type Span = [from: number, to: number]

export interface Heard {
  track: Track
  /** Its place among all tracks. */
  index: number
  clip: Clip
  /** False if it comes up soon. */
  isOn: boolean
}

/** What has begun and is not over, by its place in the code. The notes are sorted by their start. */
export function litSpans(events: RoomEvent[], at: number): Span[] {
  const lit = new Map<string, Span>()
  for (const { start, bars, at: spans } of events) {
    if (start > at) break
    if (at < start + bars) for (const span of spans) lit.set(span.join(), span)
  }
  return [...lit.values()].sort((a, b) => a[0] - b[0] || a[1] - b[1])
}

/** Where in its block a clip is when the song is at `bar`. Null outside of it. */
export function placeIn(clip: Clip, bar: number, blockBars: number): number | null {
  const since = bar - clip.startBar
  if (since < 0 || since >= clip.bars) return null
  const at = (since + (clip.offset ?? 0)) % blockBars
  return clip.reverse ? blockBars - at : at
}

/** One clip per track that can be heard: the one that plays, or else the one that starts within `ahead` bars. */
export function heardAt(song: Song, bar: number, ahead = 0): Heard[] {
  const gains = trackGains(song)
  return song.tracks.flatMap((track, index) => {
    if (gains[index] === 0) return []
    const clips = track.clips.filter((c) => !c.mute && c.startBar + c.bars > bar && c.startBar <= bar + ahead).sort((a, b) => a.startBar - b.startBar)
    // Where clips overlap, the later one has just come in.
    const clip = clips.findLast((c) => c.startBar <= bar) ?? clips[0]
    return clip ? [{ track, index, clip, isOn: clip.startBar <= bar }] : []
  })
}

/** Where a block is right now, whichever clip plays it. */
export function placeOf(song: Song, src: string, bar: number): number | null {
  const id = blockIdOf(src)
  const block = id === null ? undefined : song.blocks[id]
  if (!block) return null
  const gains = trackGains(song)
  for (const [i, { clips }] of song.tracks.entries()) {
    if (gains[i] === 0) continue
    for (const clip of clips) {
      const at = clip.src === src && !clip.mute ? placeIn(clip, bar, block.bars) : null
      if (at !== null) return at
    }
  }
  return null
}

/** The code cut wherever something begins or ends that can light up. */
export function piecesOf(code: string, events: RoomEvent[]): { from: number; text: string; canLight: boolean }[] {
  const spans = events.flatMap(({ at }) => at)
  const cuts = [...new Set([0, code.length, ...spans.flat()])].filter((c) => c >= 0 && c <= code.length).sort((a, b) => a - b)
  return cuts.slice(0, -1).map((from, i) => ({ from, text: code.slice(from, cuts[i + 1]), canLight: spans.some(([a, b]) => a <= from && from < b) }))
}
