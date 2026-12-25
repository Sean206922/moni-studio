import type { Cue } from './plan'
import { EffectChain } from './trackEffects'

/** Playback and export both build their sound here, so an exported song is what was heard. */

export const FADE = 0.012

export interface Voice {
  track: number
  src: string
  source: AudioBufferSourceNode
  gain: GainNode
  endsAt: number
}

export interface Strip {
  effects: EffectChain
  gain: GainNode
  pan: StereoPannerNode
}

export function createStrip(context: BaseAudioContext): Strip {
  const effects = new EffectChain(context)
  const gain = context.createGain()
  const pan = context.createStereoPanner()
  effects.output.connect(gain).connect(pan).connect(context.destination)
  return { effects, gain, pan }
}

export function startVoice(context: BaseAudioContext, cue: Cue, buffer: AudioBuffer, strip: Strip, base: number): Voice {
  // Between two samples the browser would interpolate, which dulls the sound a little.
  const onGrid = (t: number) => Math.round(t * context.sampleRate) / context.sampleRate
  const start = onGrid(base + cue.at)
  const offset = onGrid(cue.offset)
  const endsAt = start + (cue.length ?? buffer.duration - offset)
  const source = new AudioBufferSourceNode(context, { buffer })
  const gain = context.createGain()
  const fade = Math.min(FADE, (endsAt - start) / 2)
  // Starting in the middle of a sound would click, and so would a hard cut.
  if (offset > 0) {
    gain.gain.setValueAtTime(0, start)
    gain.gain.linearRampToValueAtTime(1, start + fade)
  }
  if (cue.length !== undefined) {
    gain.gain.setValueAtTime(1, endsAt - fade)
    gain.gain.linearRampToValueAtTime(0, endsAt)
  }
  source.connect(gain).connect(strip.effects.input)
  source.start(start, offset)
  source.stop(endsAt)
  return { track: cue.track, src: cue.src, source, gain, endsAt }
}
