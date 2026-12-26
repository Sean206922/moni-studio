import type { RoomEvent } from '../room/protocol'
import { blockIdOf, type Clip, type Song, type Track } from '../shared/song'
import { trackGains } from './plan'
import type { Range } from './player'

/** Which part of the code is heard right now, and on which tracks. */

export type Span = [from: number, to: number]

export interface Lane {
  track: Track
  /** Its place among all tracks. */
  index: number
  /** What plays, or else what comes next, or else what was last. Undefined on an empty track. */
  clip?: Clip
  isOn: boolean
  /** Muted, or another track is on solo. */
  isMuted: boolean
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

/** Every track of the song, always in the same order, with what it plays or waits for. */
export function lanesAt(song: Song, bar: number, loop: Range | null = null): Lane[] {
  const gains = trackGains(song)
  const end = loop && loop.startBar + loop.bars
  const around = loop && end && bar >= loop.startBar && bar < end ? { start: loop.startBar, end } : null
  /** How long until a clip is heard from its start, or from the start of the loop. */
  const wait = (c: Clip) => {
    if (c.startBar > bar && (!around || c.startBar < around.end)) return c.startBar - bar
    if (around && c.startBar < around.end && c.startBar + c.bars > around.start) return around.end - bar + Math.max(0, c.startBar - around.start)
    return Infinity
  }
  return song.tracks.map((track, index) => {
    const clips = track.clips.filter((c) => !c.mute).sort((a, b) => a.startBar - b.startBar)
    // Where clips overlap, the later one has just come in.
    const now = clips.findLast((c) => c.startBar <= bar && bar < c.startBar + c.bars)
    const next = clips.filter((c) => wait(c) < Infinity).sort((a, b) => wait(a) - wait(b))[0]
    return { track, index, clip: now ?? next ?? clips.at(-1), isOn: now !== undefined, isMuted: gains[index] === 0 }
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

/** The same by lines, and which of them can light up. */
export function linesOf(code: string, events: RoomEvent[]): { pieces: ReturnType<typeof piecesOf>; canLight: boolean }[] {
  const lines = [{ pieces: [] as ReturnType<typeof piecesOf>, canLight: false }]
  for (const { from, text, canLight } of piecesOf(code, events)) {
    let at = from
    for (const [i, part] of text.split('\n').entries()) {
      if (i > 0) lines.push({ pieces: [], canLight: false })
      const line = lines.at(-1)!
      if (part) line.pieces.push({ from: at, text: part, canLight })
      line.canLight ||= canLight && part.trim() !== ''
      at += part.length + 1
    }
  }
  return lines
}
