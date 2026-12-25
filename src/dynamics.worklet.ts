import { LIMITER_DELAY } from './limiter'

/** Compressor and limiter. They run on the audio thread, for playback and export alike. */

declare const sampleRate: number
declare function registerProcessor(name: string, processor: unknown): void
declare class AudioWorkletProcessor {
  readonly port: MessagePort
}

type Channels = Float32Array[]
type Parameters = Record<string, Float32Array>

/** Decibels over which the compressor sets in, so that nobody hears the threshold. */
const KNEE = 6
/** How often the page hears how much is taken away, in blocks of 128 samples. */
const REPORT = 12

const decibels = (level: number) => (level > 1e-6 ? 20 * Math.log10(level) : -120)
const factor = (db: number) => 10 ** (db / 20)
function loudest(channels: Channels, i: number) {
  let most = 0
  for (const data of channels) most = Math.max(most, Math.abs(data[i]!))
  return most
}

/** The second input decides how much is taken away, if anything is connected there. Adds no delay, so tracks stay together. */
class Compressor extends AudioWorkletProcessor {
  /** What is taken away right now, in dB. */
  private reduction = 0
  private blocks = 0

  static parameterDescriptors = [
    { name: 'threshold', defaultValue: 0, minValue: -60, maxValue: 0, automationRate: 'k-rate' },
    { name: 'ratio', defaultValue: 4, minValue: 1, maxValue: 20, automationRate: 'k-rate' },
    { name: 'attack', defaultValue: 0.005, minValue: 0, maxValue: 1, automationRate: 'k-rate' },
    { name: 'release', defaultValue: 0.1, minValue: 0.001, maxValue: 4, automationRate: 'k-rate' },
  ]

  process([input = [], key = []]: Channels[], [output = []]: Channels[], parameters: Parameters) {
    const [threshold, ratio, attack, release] = ['threshold', 'ratio', 'attack', 'release'].map((name) => parameters[name]![0]!) as [number, number, number, number]
    const down = Math.exp(-1 / (Math.max(1e-4, attack) * sampleRate))
    const up = Math.exp(-1 / (release * sampleRate))
    const heard = key.length > 0 ? key : input
    const length = output[0]?.length ?? 0
    for (let i = 0; i < length; i++) {
      const over = decibels(loudest(heard, i)) - threshold
      const excess = over <= -KNEE / 2 ? 0 : over >= KNEE / 2 ? over : (over + KNEE / 2) ** 2 / (2 * KNEE)
      const wanted = excess * (1 - 1 / ratio)
      const speed = wanted > this.reduction ? down : up
      this.reduction = wanted + (this.reduction - wanted) * speed
      const gain = factor(-this.reduction)
      for (const [c, data] of output.entries()) data[i] = (input[c]?.[i] ?? input[0]?.[i] ?? 0) * gain
    }
    if (++this.blocks % REPORT === 0) this.port.postMessage(this.reduction)
    return true
  }
}

/** Nothing gets past the ceiling. It looks a little ahead to turn down in time, which delays everything by `LIMITER_DELAY`. */
class Limiter extends AudioWorkletProcessor {
  static LOOK_AHEAD = LIMITER_DELAY + 1
  private readonly delayed = [new Float32Array(Limiter.LOOK_AHEAD), new Float32Array(Limiter.LOOK_AHEAD)]
  /** What each sample on its way needs, and the least of them over the time to come. */
  private readonly needs = new Float32Array(Limiter.LOOK_AHEAD).fill(1)
  private readonly smooth = new Float32Array(Limiter.LOOK_AHEAD).fill(1)
  private sum = Limiter.LOOK_AHEAD
  private least = 1
  private held = 1
  private at = 0
  private blocks = 0

  static parameterDescriptors = [{ name: 'ceiling', defaultValue: 0, minValue: -24, maxValue: 0, automationRate: 'k-rate' }]

  process([input = []]: Channels[], [output = []]: Channels[], { ceiling }: Parameters) {
    const top = factor(ceiling![0]!)
    const release = Math.exp(-1 / (0.08 * sampleRate))
    const { LOOK_AHEAD } = Limiter
    const length = output[0]?.length ?? 0
    for (let i = 0; i < length; i++) {
      const { at } = this
      const gone = this.needs[at]!
      const need = Math.min(1, top / Math.max(1e-9, loudest(input, i)))
      this.needs[at] = need
      if (need <= this.least) this.least = need
      else if (gone <= this.least) this.least = this.needs.reduce((a, b) => Math.min(a, b))
      this.held = Math.min(this.least, 1 + (this.held - 1) * release)
      this.sum += this.held - this.smooth[at]!
      this.smooth[at] = this.held
      const next = (at + 1) % LOOK_AHEAD
      // The mean of values that are all low enough is low enough itself, and it moves without a step.
      const gain = this.sum / LOOK_AHEAD
      for (const [c, data] of output.entries()) {
        const late = this.delayed[c]!
        const sample = late[next]!
        late[at] = input[c]?.[i] ?? input[0]?.[i] ?? 0
        data[i] = Math.max(-top, Math.min(top, sample * gain))
      }
      this.at = next
    }
    if (++this.blocks % REPORT === 0) this.port.postMessage(-decibels(this.sum / LOOK_AHEAD))
    return true
  }
}

registerProcessor('compressor', Compressor)
registerProcessor('limiter', Limiter)
