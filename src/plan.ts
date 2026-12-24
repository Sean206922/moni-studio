import { blockIdOf, secondsPerBar, type Song } from '../shared/song'

/** One WAV to start. `at` counts from the moment playback begins. */
export interface Cue {
  track: number
  block: string
  at: number
  offset: number
  /** Seconds to play before a cut; undefined lets the tail ring out. */
  length?: number
}

/** Works out every WAV that still has something to play from `from` seconds into the song. */
export function planCues(song: Song, soundLength: (block: string) => number | undefined, from: number): Cue[] {
  const bar = secondsPerBar(song.bpm)
  const cues: Cue[] = []
  for (const [track, { clips }] of song.tracks.entries()) {
    for (const clip of clips) {
      const block = blockIdOf(clip.src)!
      const sound = soundLength(block)
      if (sound === undefined) continue
      const blockBars = song.blocks[block]!.bars
      for (let done = 0; done < clip.bars; done += blockBars) {
        const start = (clip.startBar - 1 + done) * bar
        const cut = done + blockBars > clip.bars ? (clip.bars - done) * bar : undefined
        const audible = Math.min(sound, cut ?? Infinity)
        const offset = Math.max(0, from - start)
        if (offset >= audible) continue
        cues.push({
          track,
          block,
          at: Math.max(0, start - from),
          offset,
          ...(cut === undefined ? {} : { length: audible - offset }),
        })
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
