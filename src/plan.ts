import { blockIdOf, secondsPerBar, type Song } from '../shared/song'

/** One WAV to start. `at` counts from the moment playback begins. */
export interface Cue {
  track: number
  src: string
  at: number
  offset: number
  /** Seconds to play before a cut; undefined lets the tail ring out. */
  length?: number
}

interface Limits {
  /** Leaves out whatever was over by then and only rings on. */
  since?: number
  /** Cuts what still plays at this point. What is over by then may ring on. */
  until?: number
}

/** Works out every WAV that still has something to play from `from` seconds into the song. */
export function planCues(
  song: Song,
  soundLength: (src: string) => number | undefined,
  from: number,
  { since = 0, until = Infinity }: Limits = {},
): Cue[] {
  const bar = secondsPerBar(song.bpm)
  const cues: Cue[] = []
  for (const [track, { clips }] of song.tracks.entries()) {
    for (const { src, startBar, bars, offset: skipped = 0 } of clips) {
      const sound = soundLength(src)
      if (sound === undefined) continue
      const id = blockIdOf(src)
      const loop = id === null ? Infinity : song.blocks[id]!.bars
      for (let begin = -skipped; begin < bars - 1e-9; begin += loop) {
        const soundStart = (startBar - 1 + begin) * bar
        const soundEnd = soundStart + sound
        const clipStart = (startBar - 1) * bar
        const clipEnd = clipStart + bars * bar
        const over = Math.min(clipEnd, id === null ? soundEnd : soundStart + loop * bar)
        // Code rings out past its last bar. Anything that ends early is cut at the edge of the clip.
        const isCut = id === null ? soundEnd > clipEnd + 1e-6 : begin + loop > bars + 1e-9
        const cutAt = Math.min(isCut ? clipEnd : Infinity, over > until + 1e-6 ? until : Infinity)
        const end = Math.min(cutAt, soundEnd)
        const start = Math.max(soundStart, clipStart, from)
        if (start >= end - 1e-9 || over <= since + 1e-6) continue
        cues.push({ track, src, at: start - from, offset: start - soundStart, ...(cutAt < Infinity && { length: end - start }) })
      }
    }
  }
  return cues
}

/** Solo wins over everything else, as on a mixing desk. */
export function trackGains(song: Song): number[] {
  const anySolo = song.tracks.some((t) => t.solo)
  return song.tracks.map((t) => (t.mute || (anySolo && !t.solo) ? 0 : t.volume))
}
