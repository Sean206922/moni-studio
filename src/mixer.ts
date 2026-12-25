import { NO_MASTER, type Automation, type Song } from '../shared/song'
import { isRidden, pointsOf, schedule, withRides, type Ride } from './automation'
import dynamics from './dynamics.worklet.ts?worker&url'
import { trackGains } from './plan'
import { effectsIn, NO_MASTER_EFFECTS, type Effects } from './effects'
import { delayOf, EffectChain } from './trackEffects'

/** A mixer needs this once in its context: compressor and limiter run on the audio thread. */
export const prepare = (context: BaseAudioContext) => context.audioWorklet.addModule(dynamics)

/** `from` is heard at `at` on the audio clock, and `until` is where it ends. All in seconds. */
export interface Stretch {
  at: number
  from: number
  until: number
}

/** The effects, the fader and the meter of a track, or of the master. */
class Strip {
  readonly effects: EffectChain
  /** Holds mute and solo as well, so the automation of the volume has a node of its own. */
  private readonly fader: GainNode
  private readonly ride: GainNode
  private readonly pan: StereoPannerNode
  private readonly meters: AnalyserNode[] = []
  private readonly samples = new Float32Array(2048)
  private isNew = true
  private readonly ridden = new Set<AudioParam>()

  constructor(
    private readonly context: BaseAudioContext,
    to: AudioNode,
    hasMeter: boolean,
  ) {
    this.effects = new EffectChain(context)
    this.fader = context.createGain()
    this.ride = context.createGain()
    this.pan = context.createStereoPanner()
    this.effects.output.connect(this.ride).connect(this.fader)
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

  set(gain: number, pan: number, effects: Effects, bpm: number, automation?: Automation, sidechain: AudioNode | null = null) {
    const { currentTime } = this.context
    this.letGo(currentTime)
    const values: [AudioParam, number, Ride?][] = [[this.fader.gain, gain], [this.ride.gain, 1, 'volume'], [this.pan.pan, pan, 'pan']]
    for (const [param, value, ride] of values) {
      if (ride && isRidden(automation, ride)) continue
      if (this.isNew) param.value = value
      else param.setTargetAtTime(value, currentTime, 0.01)
    }
    this.isNew = false
    this.effects.set(withRides(effects, automation), bpm, sidechain, (knob) => isRidden(automation, knob))
  }

  /** Lines up what the automation does during a stretch of the song. */
  automate(automation: Automation | undefined, pass: Stretch, bpm: number) {
    if (!automation) return
    const params = new Map<Ride, AudioParam>([...this.effects.params, ['volume', this.ride.gain], ['pan', this.pan.pan]])
    for (const [ride, param] of params) {
      const points = pointsOf(automation, ride)
      if (points.length === 0) continue
      schedule(param, ride, points, pass, bpm)
      this.ridden.add(param)
    }
  }

  /** Forgets what the automation would do from `at` on. The values stay where they are then. */
  letGo(at: number) {
    for (const param of this.ridden) param.cancelAndHoldAtTime(at)
    this.ridden.clear()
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
    for (const [i, { id, pan, fx, sidechain, automation }] of tracks.entries()) {
      // What the compressor hears is taken before the effects of the other track, so no circle can come about.
      const source = sidechain !== undefined && sidechain !== id ? this.strips.get(sidechain) : undefined
      this.strips.get(id)!.set(gains[i]!, pan, effectsIn(fx), bpm, automation, source?.effects.input ?? null)
    }
    this.master.set(master.automation?.volume ? 1 : master.volume, 0, effectsIn(master.fx, NO_MASTER_EFFECTS), bpm, master.automation)
    for (const [id, strip] of this.strips) {
      if (tracks.some((t) => t.id === id)) continue
      strip.close()
      this.strips.delete(id)
    }
  }

  automate({ bpm, tracks, master }: Song, pass: Stretch) {
    for (const { id, automation } of tracks) this.strips.get(id)!.automate(automation, pass, bpm)
    this.master.automate(master?.automation, pass, bpm)
  }

  letGo(at: number) {
    for (const strip of [this.master, ...this.strips.values()]) strip.letGo(at)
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
