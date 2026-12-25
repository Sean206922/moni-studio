import { NO_MASTER, type Song } from '../shared/song'
import dynamics from './dynamics.worklet.ts?worker&url'
import { trackGains } from './plan'
import { delayOf, EffectChain, effectsIn, NO_MASTER_EFFECTS, type Effects } from './trackEffects'

/** A mixer needs this once in its context: compressor and limiter run on the audio thread. */
export const prepare = (context: BaseAudioContext) => context.audioWorklet.addModule(dynamics)

/** The effects, the fader and the meter of a track, or of the master. */
class Strip {
  readonly effects: EffectChain
  private readonly fader: GainNode
  private readonly pan: StereoPannerNode
  private readonly meters: AnalyserNode[] = []
  private readonly samples = new Float32Array(2048)
  private isNew = true

  constructor(
    private readonly context: BaseAudioContext,
    to: AudioNode,
    hasMeter: boolean,
  ) {
    this.effects = new EffectChain(context)
    this.fader = context.createGain()
    this.pan = context.createStereoPanner()
    this.effects.output.connect(this.fader)
    // A fader in the middle leaves a stereo sound untouched, so the master needs no other way.
    this.fader.connect(this.pan).connect(to)
    if (!hasMeter) return
    const sides = context.createChannelSplitter(2)
    this.pan.connect(sides)
    this.meters = [0, 1].map((side) => {
      const meter = new AnalyserNode(context, { fftSize: this.samples.length })
      sides.connect(meter, side)
      return meter
    })
  }

  set(gain: number, pan: number, effects: Effects, bpm: number, sidechain: AudioNode | null = null) {
    const { currentTime } = this.context
    for (const [param, value] of [[this.fader.gain, gain], [this.pan.pan, pan]] as const) {
      if (this.isNew) param.value = value
      else param.setTargetAtTime(value, currentTime, 0.01)
    }
    this.isNew = false
    this.effects.set(effects, bpm, sidechain)
  }

  /** The highest sample of both sides in the last 46 ms. */
  get peaks(): [number, number] {
    const [left = 0, right = 0] = this.meters.map((meter) => {
      meter.getFloatTimeDomainData(this.samples)
      let peak = 0
      for (const sample of this.samples) peak = Math.max(peak, Math.abs(sample))
      return peak
    })
    return [left, right]
  }

  /** What still sounds gets the time to fade. */
  close() {
    setTimeout(() => {
      this.effects.close()
      this.pan.disconnect()
    }, 200)
  }
}

/** Every track of a song and its master. Playback and export both go through one, so that they sound the same. */
export class Mixer {
  private readonly strips = new Map<string, Strip>()
  private readonly master: Strip

  constructor(
    private readonly context: BaseAudioContext,
    private readonly hasMeters = false,
  ) {
    this.master = new Strip(context, context.destination, hasMeters)
  }

  /** `gains` stands in for the faders, mute and solo of the song. */
  set(song: Song, gains = trackGains(song)) {
    const { bpm, tracks, master = NO_MASTER } = song
    for (const { id } of tracks) if (!this.strips.has(id)) this.strips.set(id, new Strip(this.context, this.master.effects.input, this.hasMeters))
    for (const [i, { id, pan, fx, sidechain }] of tracks.entries()) {
      // What the compressor hears is taken before the effects of the other track, so no circle can come about.
      const source = sidechain !== undefined && sidechain !== id ? this.strips.get(sidechain) : undefined
      this.strips.get(id)!.set(gains[i]!, pan, effectsIn(fx), bpm, source?.effects.input ?? null)
    }
    this.master.set(master.volume, 0, effectsIn(master.fx, NO_MASTER_EFFECTS), bpm)
    for (const [id, strip] of this.strips) {
      if (tracks.some((t) => t.id === id)) continue
      strip.close()
      this.strips.delete(id)
    }
  }

  /** Where the sounds of a track go. */
  input(track: string): AudioNode {
    return this.strips.get(track)!.effects.input
  }

  /** Without an id, of the master. */
  peaks(track?: string): [number, number] {
    return this.stripOf(track)?.peaks ?? [0, 0]
  }

  reduction(track?: string) {
    return this.stripOf(track)?.effects.reduction ?? { compressor: 0, limiter: 0 }
  }

  private stripOf(track?: string) {
    return track === undefined ? this.master : this.strips.get(track)
  }
}

/** How many samples late a song comes out of its master. */
export const delayOfMaster = ({ master }: Song) => delayOf(effectsIn(master?.fx, NO_MASTER_EFFECTS))
