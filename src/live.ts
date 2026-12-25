import worklets from '../node_modules/superdough/worklets.mjs?worker&url'
import type { RoomEvent } from '../room/protocol'
import { encodeBlockWav } from '../shared/blockWav'
import { DRUM_RATE, DRUMS } from '../shared/drums'
import type { Voice } from './voices'

type Engine = typeof import('superdough')

/** How far ahead notes are handed to the audio clock. */
const AHEAD = 0.12
const TICK = 30
/** Long enough to connect a new note before it is due. */
const SOON = 0.03
/** From the old version of a note that is being held to the new one. */
const BLEND = 0.04
/** What is left of a held note has to be worth it. */
const WORTH = 0.15
const MANY = 1000

/** A block that is being played by the synthesizer, inside one voice of the player. */
interface Performance {
  voice: Voice
  src: string
  /** When the block begins on the audio clock, even if that was before the voice. */
  zero: number
  bar: number
  events: RoomEvent[]
  orbits: Map<string, Orbit>
  notes: Map<number, Note>
  /** Events before this moment have been handed over. */
  done: number
}

interface Note {
  at: number
  until: number
  value: string
  gate: Gate
}

/**
 * Plays code blocks note by note while they are being changed, so that a knob is heard at once.
 * The code itself never runs here: the render room works out the notes and hands them over as data.
 */
export class Live {
  private engine: Engine | null = null
  private starting: Promise<Engine> | null = null
  private readonly blocks = new Map<string, RoomEvent[]>()
  private readonly playing = new Set<Performance>()
  private readonly samples = new Set<string>()
  private timer?: ReturnType<typeof setInterval>

  constructor(private readonly context: AudioContext) {}

  has = (src: string) => this.blocks.has(src)

  /** Loads the synthesizer the first time it is needed. */
  start(): Promise<Engine> {
    this.starting ??= (async () => {
      const engine = await import('superdough')
      engine.setLogger(() => {})
      engine.setAudioContext(this.context)
      engine.registerSynthSounds()
      engine.registerZZFXSounds()
      await this.addSamples(engine, Object.fromEntries(DRUMS.map(({ name, variants }) => [name, variants.map((make) => ({ make, rate: DRUM_RATE }))])))
      await engine.initAudio({ maxPolyphony: MANY, disableWorklets: true })
      await this.context.audioWorklet.addModule(worklets)
      return (this.engine = engine)
    })()
    return this.starting
  }

  /** Audio of the song that code can play by its name. */
  async provide(sounds: Record<string, AudioBuffer>) {
    const news = Object.entries(sounds).filter(([name]) => !this.samples.has(name))
    if (news.length === 0) return
    const engine = await this.start()
    for (const [name, sound] of news) {
      this.samples.add(name)
      await this.addSamples(engine, { [name.toLowerCase()]: [{ sound }] })
    }
  }

  private async addSamples(engine: Engine, all: Record<string, ({ make: () => Float32Array<ArrayBuffer>; rate: number } | { sound: AudioBuffer })[]>) {
    const urls: Record<string, string[]> = {}
    for (const [name, list] of Object.entries(all)) {
      urls[name] = list.map((one) => {
        if ('sound' in one) return urlOf(one.sound.getChannelData(0), one.sound.getChannelData(one.sound.numberOfChannels - 1), one.sound.sampleRate)
        const data = one.make()
        return urlOf(data, data, one.rate)
      })
    }
    await engine.samples(urls, '')
    // Decoded in advance: the first note must not wait for it.
    await Promise.all(Object.entries(urls).flatMap(([name, list]) => list.map((url, n) => engine.loadBuffer(url, this.context, name, n))))
  }

  /** What a block plays from now on. Notes that stay the same are not touched. */
  set(src: string, events: RoomEvent[]) {
    this.blocks.set(src, events)
    for (const performance of this.playing) if (performance.src === src) this.change(performance, events)
  }

  /** The block has a finished sound again. */
  drop(src: string) {
    return this.blocks.delete(src)
  }

  /** The voice is the frame: its gain, fades and end are those of the clip. */
  perform(voice: Voice, src: string, zero: number, bar: number) {
    const events = this.blocks.get(src)!
    const performance: Performance = { voice, src, zero, bar, events, orbits: new Map(), notes: new Map(), done: voice.startsAt }
    for (const { value } of events) this.orbitOf(performance, value.orbit)
    this.playing.add(performance)
    this.resume(performance, voice.startsAt)
    this.timer ??= setInterval(() => this.tick(), TICK)
    this.tick()
  }

  end(voice: Voice) {
    for (const performance of this.playing) {
      if (performance.voice !== voice) continue
      this.playing.delete(performance)
      for (const orbit of performance.orbits.values()) orbit.disconnect()
    }
    if (this.playing.size > 0) return
    clearInterval(this.timer)
    this.timer = undefined
  }

  private tick() {
    const until = this.context.currentTime + AHEAD
    for (const performance of this.playing) {
      const { events, zero, bar, done, voice } = performance
      for (const [i, event] of events.entries()) {
        const at = zero + event.start * bar
        if (at >= done - 1e-6 && at < until && at < voice.endsAt) this.play(performance, i, Math.max(at, this.context.currentTime + 0.005))
      }
      performance.done = Math.max(done, until)
      for (const [i, note] of performance.notes) if (note.until < this.context.currentTime) performance.notes.delete(i)
    }
  }

  /** Takes up the notes that are being held at `at`. */
  private resume(performance: Performance, at: number) {
    for (const [i, event] of performance.events.entries()) {
      const start = performance.zero + event.start * performance.bar
      if (start < at - 1e-6 && this.isHeld(performance, event, at)) this.play(performance, i, at, true)
    }
  }

  private isHeld({ zero, bar }: Performance, { start, bars, value }: RoomEvent, at: number) {
    const isSynth = !this.isSample(value)
    const { sustain, decay } = value
    // With a decay alone, a note dies away by itself.
    const level = sustain === undefined ? (decay === undefined ? 1 : 0) : Number(sustain)
    return isSynth && level > 0.02 && zero + (start + bars) * bar - at > WORTH
  }

  private isSample({ s, bank }: RoomEvent['value']) {
    const name = [bank, s].filter(Boolean).join('_').toLowerCase()
    return name === 'sbd' || DRUMS.some((drum) => drum.name === name) || [...this.samples].some((sample) => sample.toLowerCase() === name)
  }

  private change(performance: Performance, events: RoomEvent[]) {
    const now = this.context.currentTime
    const at = now + SOON
    const isSame = events.length === performance.events.length && events.every((e, i) => e.start === performance.events[i]!.start)
    performance.events = events
    for (const { value } of events) this.orbitOf(performance, value.orbit)
    for (const [i, note] of performance.notes) {
      const event = isSame ? events[i]! : null
      if (event && JSON.stringify([event.bars, event.value]) === note.value) continue
      const isAhead = note.at >= at
      const isHeld = event !== null && this.isHeld(performance, event, at)
      // What was struck and is dying away may do so.
      if (!isAhead && event && !isHeld) continue
      note.gate.close(isAhead ? now : at, isAhead ? 0.001 : BLEND)
      performance.notes.delete(i)
      if (event) this.play(performance, i, isAhead ? note.at : at, !isAhead)
    }
    if (isSame) return
    // Other notes than before: from here on, everything is new.
    performance.done = at
    this.resume(performance, at)
  }

  private play(performance: Performance, index: number, at: number, isTakenUp = false) {
    const { engine } = this
    const { zero, bar, events, voice } = performance
    const { start, bars, value } = events[index]!
    const name = [value.bank, value.s].filter(Boolean).join('_')
    if (!engine || (name && !engine.getSound(name))) return
    const until = zero + (start + bars) * bar
    // In the middle of a note, its attack is long over.
    const now = isTakenUp ? { ...value, attack: BLEND, decay: 0.01, sustain: value.sustain ?? 1 } : { ...value }
    const gate = new Gate(this.context)
    engine.setSuperdoughAudioController({
      nodes: Object.fromEntries(performance.orbits),
      buses: {},
      output: { connectToDestination: () => {} },
      getOrbit: (orbit: unknown) => this.orbitOf(performance, orbit).through(gate),
      getBus: (bus: unknown) => this.orbitOf(performance, `bus ${bus}`).input,
      duck: (targets: unknown, t: number, onset: unknown, attack: unknown, depth: unknown) => {
        const pick = (list: unknown, i: number, otherwise: number) => Number([list].flat()[i] ?? [list].flat()[0] ?? otherwise)
        for (const [i, orbit] of [targets].flat().entries()) performance.orbits.get(String(orbit))?.duck(t, pick(onset, i, 0), pick(attack, i, 0.1), pick(depth, i, 1))
      },
    })
    performance.notes.set(index, { at, until: Math.max(until, at + 0.05), value: JSON.stringify([bars, value]), gate })
    const length = Math.min(until, voice.endsAt) - at
    engine.superdough(now, at, Math.max(0.01, isTakenUp ? length : bars * bar), 1 / bar, start).catch(() => {})
  }

  private orbitOf(performance: Performance, name: unknown = 1): Orbit {
    const key = String(name)
    const orbit = performance.orbits.get(key) ?? new Orbit(this.context, key.startsWith('bus ') ? null : performance.voice.gain)
    performance.orbits.set(key, orbit)
    return orbit
  }
}

const urlOf = (left: Float32Array<ArrayBuffer>, right: Float32Array<ArrayBuffer>, rate: number) =>
  URL.createObjectURL(new Blob([encodeBlockWav(left, right, rate, null)], { type: 'audio/wav' }))

/** Lets one note be taken away without the echo it has left behind. */
class Gate {
  private readonly gains: GainNode[] = []
  private closed: [number, number] | null = null

  constructor(private readonly context: AudioContext) {}

  /** A way to `to` that this gate can close. */
  into(to: AudioNode, level = 1): GainNode {
    const gain = new GainNode(this.context, { gain: level })
    gain.connect(to)
    this.gains.push(gain)
    if (this.closed) this.fade(gain, ...this.closed)
    return gain
  }

  close(at: number, seconds: number) {
    this.closed = [at, seconds]
    for (const gain of this.gains) this.fade(gain, at, seconds)
  }

  private fade({ gain }: GainNode, at: number, seconds: number) {
    gain.setValueAtTime(gain.value, at)
    gain.linearRampToValueAtTime(0, at + seconds)
  }
}

/** What superdough expects of an orbit: echo, reverb and a sum. Here every note reaches them through its gate. */
class Orbit {
  readonly input: GainNode
  private readonly output: GainNode
  private delay: FeedbackDelay | null = null
  private reverb: ReverbNode | null = null
  private filter: AudioWorkletNode | null = null

  constructor(
    private readonly context: AudioContext,
    to: AudioNode | null,
  ) {
    const stereo = { channelCount: 2, channelCountMode: 'explicit' } as const
    this.input = new GainNode(context, stereo)
    this.output = new GainNode(context, stereo)
    this.input.connect(this.output)
    if (to) this.output.connect(to)
  }

  through(gate: Gate) {
    const send = (node: AudioNode, to: AudioNode, amount: number) => {
      const way = gate.into(to, amount)
      node.connect(way)
      return way
    }
    return {
      connectToOutput: (node: AudioNode) => void send(node, this.input, 1),
      getDelay: (time: number, feedback: number, t: number) => this.getDelay(time, feedback, t),
      sendDelay: (node: AudioNode, amount: number) => send(node, this.delay!, amount),
      getReverb: (...settings: (number | undefined)[]) => this.getReverb(settings),
      sendReverb: (node: AudioNode, amount: number) => send(node, this.reverb!, amount),
      getDjf: (value: number, t: number) => this.getFilter(value, t),
    }
  }

  duck(t: number, onset: number, attack: number, depth: number) {
    const { gain } = this.output
    const start = Math.max(t - 0.01, this.context.currentTime)
    gain.cancelAndHoldAtTime(start)
    const bottom = t + Math.max(0.002, onset)
    gain.linearRampToValueAtTime(Math.min(1, Math.max(0.01, 1 - Math.sqrt(depth))), bottom)
    gain.exponentialRampToValueAtTime(1, bottom + Math.max(0.002, attack))
  }

  disconnect() {
    for (const node of [this.input, this.output, this.delay, this.reverb, this.filter]) node?.disconnect()
  }

  private getDelay(time: number, feedback: number, t: number) {
    const kept = Math.min(0.98, Math.max(0, feedback))
    if (!this.delay) {
      this.delay = (this.context as EffectContext).createFeedbackDelay(1, time, kept)
      this.delay.connect(this.input)
    }
    this.delay.delayTime.setValueAtTime(time, t)
    this.delay.feedback.setValueAtTime(kept, t)
    return this.delay
  }

  private getReverb(settings: (number | undefined)[]) {
    if (!this.reverb) {
      this.reverb = (this.context as EffectContext).createReverb(...settings)
      this.reverb.connect(this.input)
      this.settings = JSON.stringify(settings)
    }
    if (this.settings !== JSON.stringify(settings)) this.reverb.generate(...settings)
    this.settings = JSON.stringify(settings)
    return this.reverb
  }
  private settings = ''

  private getFilter(value: number, t: number) {
    if (!this.filter) {
      this.filter = new AudioWorkletNode(this.context, 'djf-processor', { outputChannelCount: [2], parameterData: { value } })
      this.input.disconnect(this.output)
      this.input.connect(this.filter).connect(this.output)
    }
    this.filter.parameters.get('value')!.setValueAtTime(value, t)
    return this.filter
  }
}

/** What superdough adds to every audio context. */
interface EffectContext extends AudioContext {
  createFeedbackDelay(wet: number, time: number, feedback: number): FeedbackDelay
  createReverb(...settings: (number | undefined)[]): ReverbNode
}
type FeedbackDelay = AudioNode & { delayTime: AudioParam; feedback: AudioParam }
type ReverbNode = AudioNode & { generate(...settings: (number | undefined)[]): void }
