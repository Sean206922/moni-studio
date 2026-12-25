import type { Song } from '../shared/song'
import { planCues, trackGains } from './plan'
import { effectsIn, ringOut } from './trackEffects'
import { createStrip, startVoice } from './voices'

const SAMPLE_RATE = 44100
const HEADROOM = 0.97

export interface Mixdown {
  wav: Uint8Array<ArrayBuffer>
  /** How far the whole song had to be turned down to avoid distortion, in dB. 0 in most songs. */
  turnedDown: number
}

/** Renders the whole song faster than real time, from the same WAVs the player uses. */
export async function mixdown(song: Song, sounds: ReadonlyMap<string, AudioBuffer>): Promise<Mixdown> {
  const cues = planCues(song, (src) => sounds.get(src)?.duration, 0)
  const effects = song.tracks.map((track) => effectsIn(track.fx))
  const seconds = Math.max(0, ...cues.map((c) => c.at + (c.length ?? sounds.get(c.src)!.duration - c.offset) + ringOut(effects[c.track]!, song.bpm)))
  if (seconds === 0) throw new Error('没有可导出的声音。先在时间线上放一个片段')
  const context = new OfflineAudioContext(2, Math.ceil(seconds * SAMPLE_RATE), SAMPLE_RATE)
  const gains = trackGains(song)
  const strips = song.tracks.map((track, i) => {
    const strip = createStrip(context)
    strip.gain.gain.value = gains[i]!
    strip.pan.pan.value = track.pan
    strip.effects.set(effects[i]!, song.bpm)
    return strip
  })
  for (const cue of cues) startVoice(context, cue, sounds.get(cue.src)!, strips[cue.track]!, 0)
  const mix = await context.startRendering()
  const left = mix.getChannelData(0)
  const right = mix.getChannelData(1)
  let peak = 0
  for (let i = 0; i < left.length; i++) peak = Math.max(peak, Math.abs(left[i]!), Math.abs(right[i]!))
  const scale = peak > 1 ? HEADROOM / peak : 1
  return { wav: encode24(left, right, scale), turnedDown: scale < 1 ? -20 * Math.log10(scale) : 0 }
}

/** 24-bit PCM, which every music program opens. */
export function encode24(left: Float32Array, right: Float32Array, scale: number): Uint8Array<ArrayBuffer> {
  const dataBytes = left.length * 6
  const bytes = new Uint8Array(44 + dataBytes)
  const view = new DataView(bytes.buffer)
  const tag = (at: number, s: string) => bytes.set(new TextEncoder().encode(s), at)
  tag(0, 'RIFF')
  view.setUint32(4, 36 + dataBytes, true)
  tag(8, 'WAVEfmt ')
  view.setUint32(16, 16, true)
  view.setUint16(20, 1, true)
  view.setUint16(22, 2, true)
  view.setUint32(24, SAMPLE_RATE, true)
  view.setUint32(28, SAMPLE_RATE * 6, true)
  view.setUint16(32, 6, true)
  view.setUint16(34, 24, true)
  tag(36, 'data')
  view.setUint32(40, dataBytes, true)
  let at = 44
  for (let i = 0; i < left.length; i++) {
    for (const sample of [left[i]!, right[i]!]) {
      const v = Math.round(Math.max(-1, Math.min(1, sample * scale)) * 0x7fffff)
      bytes[at++] = v
      bytes[at++] = v >> 8
      bytes[at++] = v >> 16
    }
  }
  return bytes
}
