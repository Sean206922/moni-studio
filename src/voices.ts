import type { Cue } from './plan'

/** Playback and export both start their sounds here, so an exported song is what was heard. */

export const FADE = 0.012

export interface Voice {
  /** The id of the track. */
  track: string
  src: string
  source: AudioBufferSourceNode
  gain: GainNode
  /** The last node, to take the voice out of the mix again. */
  end: AudioNode
  startsAt: number
  endsAt: number
}

/** Both sides of a crossfade together are as loud as one sound alone. */
export const fadeShape = (place: number) => Math.sin((Math.min(1, Math.max(0, place)) * Math.PI) / 2)

export function startVoice(context: BaseAudioContext, cue: Cue, buffer: AudioBuffer, track: string, to: AudioNode, base: number): Voice {
  // Between two samples the browser would interpolate, which dulls the sound a little.
  const onGrid = (t: number) => Math.round(t * context.sampleRate) / context.sampleRate
  const { gain: level = 1, reverse } = cue
  const start = onGrid(base + cue.at)
  const offset = onGrid(cue.offset)
  const played = reverse === undefined ? buffer : reversed(buffer, reverse)
  const endsAt = start + (cue.length ?? played.duration - offset)
  const source = new AudioBufferSourceNode(context, { buffer: played })
  const gain = new GainNode(context, { gain: level })
  const fade = Math.min(FADE, (endsAt - start) / 2)
  // Starting in the middle of a sound would click, and so would a hard cut.
  if (offset > 0) {
    gain.gain.setValueAtTime(0, start)
    gain.gain.linearRampToValueAtTime(level, start + fade)
  }
  if (cue.length !== undefined) {
    gain.gain.setValueAtTime(level, endsAt - fade)
    gain.gain.linearRampToValueAtTime(0, endsAt)
  }
  source.connect(gain)
  let end: AudioNode = gain
  if (cue.fadeIn) end = end.connect(faded(context, [cue.fadeIn[0] + base, cue.fadeIn[1] + base], start, fadeShape))
  if (cue.fadeOut) end = end.connect(faded(context, [cue.fadeOut[0] + base, cue.fadeOut[1] + base], start, (place) => fadeShape(1 - place)))
  end.connect(to)
  source.start(start, offset)
  source.stop(endsAt)
  return { track, src: cue.src, source, gain, end, startsAt: start, endsAt }
}

/** A gain that follows the shape of a fade, or what is left of it at `start`. */
function faded(context: BaseAudioContext, [from, to]: [number, number], start: number, shape: (place: number) => number): GainNode {
  const begin = Math.max(from, start)
  const node = new GainNode(context, { gain: shape((begin - from) / (to - from)) })
  const steps = 64
  const curve = Float32Array.from({ length: steps + 1 }, (_, i) => shape((begin + ((to - begin) * i) / steps - from) / (to - from)))
  if (to - begin > 1e-3) node.gain.setValueCurveAtTime(curve, begin, to - begin)
  return node
}

const silences = new Map<number, AudioBuffer>()

/** Holds the place of a sound that is played live. */
export function silence(context: BaseAudioContext, seconds: number): AudioBuffer {
  const length = Math.ceil(seconds * context.sampleRate)
  let buffer = silences.get(length)
  if (!buffer) silences.set(length, (buffer = new AudioBuffer({ length, sampleRate: context.sampleRate })))
  return buffer
}

const backwards = new WeakMap<AudioBuffer, Map<number, AudioBuffer>>()

/** The first `seconds` of a sound, from their end to their start. Made once and kept as long as the sound. */
export function reversed(buffer: AudioBuffer, seconds = buffer.duration): AudioBuffer {
  const length = Math.max(1, Math.min(buffer.length, Math.round(seconds * buffer.sampleRate)))
  const known = backwards.get(buffer) ?? new Map<number, AudioBuffer>()
  backwards.set(buffer, known)
  let result = known.get(length)
  if (!result) {
    result = new AudioBuffer({ length, numberOfChannels: buffer.numberOfChannels, sampleRate: buffer.sampleRate })
    for (let c = 0; c < buffer.numberOfChannels; c++) result.copyToChannel(buffer.getChannelData(c).slice(0, length).reverse(), c)
    known.set(length, result)
  }
  return result
}
