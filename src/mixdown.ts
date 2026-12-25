import { secondsPerBar, type Song } from '../shared/song'
import { delayOfMaster, Mixer, prepare } from './mixer'
import { planCues, trackGains, type Cue } from './plan'
import type { Range } from './player'
import { SAMPLE_RATE, type Sound } from './sound'
import { effectsIn } from './effects'
import { ringOut } from './trackEffects'
import { startVoice } from './voices'

export interface Part {
  /** Exactly these bars. Without it the whole song, until its last sound has died away. */
  range?: Range
  /** The id of the only track to be heard. The master is left out then. */
  track?: string
  /** Leaves out the effects, the volume and the pan of the track. */
  isRaw?: boolean
}

type Sounds = ReadonlyMap<string, AudioBuffer>

/** Renders the song faster than real time, from the same WAVs and through the same mixer as playback. Null if there is nothing to hear. */
export async function mixdown(song: Song, sounds: Sounds, { range, track, isRaw = false }: Part = {}): Promise<Sound | null> {
  const bar = secondsPerBar(song.bpm)
  const from = range ? (range.startBar - 1) * bar : 0
  const until = range ? from + range.bars * bar : Infinity
  let gains = trackGains(song)
  if (track !== undefined) {
    const { tracks, master: _, ...rest } = song
    gains = tracks.map((t, i) => (t.id !== track ? 0 : isRaw ? 1 : gains[i]!))
    song = { ...rest, tracks: isRaw ? tracks.map(({ fx: _fx, sidechain: _key, automation: _rides, ...t }) => ({ ...t, pan: 0 })) : tracks }
  }
  // Other tracks can still be needed: a compressor may listen to them.
  const keys = new Set(song.tracks.filter((_, i) => gains[i]! > 0).map((t) => t.sidechain))
  const isNeeded = (i: number) => gains[i]! > 0 || keys.has(song.tracks[i]!.id)
  const lengthOf = (src: string) => sounds.get(src)?.duration
  const cues = planCues(song, lengthOf, from, { since: from, until }).filter((cue) => isNeeded(cue.track))
  if (!cues.some((cue) => gains[cue.track]! > 0)) return null

  const endOf = (cue: Cue) => cue.at + (cue.length ?? (cue.reverse ?? lengthOf(cue.src)!) - cue.offset)
  const effects = song.tracks.map((t) => effectsIn(t.fx))
  const seconds = range ? until - from : Math.max(...cues.map((cue) => endOf(cue) + ringOut(effects[cue.track]!, song.bpm)))
  const late = delayOfMaster(song)
  const length = Math.ceil(seconds * SAMPLE_RATE - 1e-3)
  const context = new OfflineAudioContext(2, length + late, SAMPLE_RATE)
  await prepare(context)
  const mixer = new Mixer(context)
  mixer.set(song, gains)
  mixer.automate(song, { at: 0, from, until: from + length / SAMPLE_RATE })
  for (const cue of cues) {
    const id = song.tracks[cue.track]!.id
    startVoice(context, cue, sounds.get(cue.src)!, id, mixer.input(id), 0)
  }
  const mix = await context.startRendering()
  return { left: mix.getChannelData(0).slice(late), right: mix.getChannelData(1).slice(late) }
}
