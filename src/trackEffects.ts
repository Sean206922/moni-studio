import { secondsPerBar } from '../shared/song'
import { KNOBS, numbersOn, type KnobName } from './knobs'

/**
 * Effects on a whole track. They run while the song plays and work on everything there,
 * imported audio included. Written as code like everything else: `track.hpf(200).room(0.3)`.
 */
export const NO_EFFECTS = 'track'
export const TRACK_KNOBS: KnobName[] = ['lpf', 'lpq', 'hpf', 'distort', 'room', 'delay']

export type Effects = Partial<Record<KnobName, number>>

/** Throws what is wrong with the code. */
export const readEffects = (code: string): Effects => numbersOn(code, NO_EFFECTS, TRACK_KNOBS)

/** For playing: code that cannot be read, such as a slip in song.json, does nothing. */
export function effectsIn(code = NO_EFFECTS): Effects {
  try {
    return readEffects(code)
  } catch {
    return {}
  }
}

const ROOM_SECONDS = 2
/** Long enough that a change of the chain does not click. */
const FADE_SECONDS = 0.02
const FEEDBACK = 0.5
/** The same rhythm as `.delay()` in a block. */
const echoSeconds = (bpm: number) => (3 / 16) * secondsPerBar(bpm)

/** How long a track rings on after its last sound. */
export function ringOut(effects: Effects, bpm: number): number {
  // After ten rounds at half the level, an echo is 60 dB down.
  return (effects.room ? ROOM_SECONDS : 0) + (effects.delay ? 11 * echoSeconds(bpm) : 0)
}

/** The nodes between the sounds of a track and its fader. */
export class EffectChain {
  readonly input: GainNode
  readonly output: GainNode
  private key = ''
  private parts: {
    lpf?: BiquadFilterNode
    hpf?: BiquadFilterNode
    distort?: { before: AudioNode; after: GainNode; shaper: WaveShaperNode; amount: number }
    room?: GainNode
    delay?: GainNode
    echo?: DelayNode
  } = {}
  /** The nodes as they are now. When they change, the ones before fade out beside the new ones. */
  private chain?: { head: GainNode; end: GainNode; nodes: AudioNode[] }

  constructor(private readonly context: BaseAudioContext) {
    this.input = context.createGain()
    this.output = context.createGain()
    this.build({})
  }

  set(effects: Effects, bpm: number) {
    // Everything is only rebuilt when an effect comes or goes. A knob that turns must not click.
    const key = [effects.lpf !== undefined, effects.hpf !== undefined, !!effects.distort, !!effects.room, !!effects.delay].join()
    if (key !== this.key) this.build(effects)
    this.key = key
    const { lpf, hpf, distort, room, delay, echo } = this.parts
    const to = (param: AudioParam | undefined, value: number | undefined) =>
      value !== undefined && param?.setTargetAtTime(value, this.context.currentTime, 0.01)
    to(lpf?.frequency, effects.lpf)
    to(lpf?.Q, effects.lpq ?? KNOBS.lpq.otherwise)
    to(hpf?.frequency, effects.hpf)
    to(room?.gain, effects.room)
    to(delay?.gain, effects.delay)
    if (echo) echo.delayTime.value = echoSeconds(bpm)
    if (distort && distort.amount !== effects.distort) {
      distort.before.disconnect(distort.shaper)
      distort.shaper.disconnect()
      this.shape(distort.before, distort.after, effects.distort!)
    }
  }

  /** A shaper cannot get another curve, so it is replaced. */
  private shape(before: AudioNode, after: GainNode, amount: number) {
    const shaper = new WaveShaperNode(this.context, { curve: curveFor(amount) })
    before.connect(shaper).connect(after)
    this.parts.distort = { before, after, shaper, amount }
  }

  private build({ lpf, lpq = KNOBS.lpq.otherwise, hpf, distort, room = 0, delay = 0 }: Effects) {
    const { context } = this
    const old = this.chain
    const oldDistort = this.parts.distort
    const now = context.currentTime
    const head = context.createGain()
    const end = context.createGain()
    this.input.connect(head)
    end.connect(this.output)
    const tearDown = () => {
      if (!old) return
      this.input.disconnect(old.head)
      for (const node of [...old.nodes, old.head, old.end]) node.disconnect()
      oldDistort?.shaper.disconnect()
    }
    // Before the clock runs, as in an export, nothing is heard yet and nothing has to fade.
    if (now > 0 && old) {
      end.gain.setValueAtTime(0, now).linearRampToValueAtTime(1, now + FADE_SECONDS)
      old.end.gain.cancelScheduledValues(now)
      old.end.gain.setValueAtTime(old.end.gain.value, now).linearRampToValueAtTime(0, now + FADE_SECONDS)
      setTimeout(tearDown, 200)
    } else tearDown()
    const nodes: AudioNode[] = []
    this.chain = { head, end, nodes }
    this.parts = {}
    const add = <T extends AudioNode>(node: T, after: AudioNode) => {
      after.connect(node)
      nodes.push(node)
      return node
    }
    let last: AudioNode = head
    if (lpf !== undefined) last = this.parts.lpf = add(new BiquadFilterNode(context, { type: 'lowpass', frequency: lpf, Q: lpq }), last)
    if (hpf !== undefined) last = this.parts.hpf = add(new BiquadFilterNode(context, { type: 'highpass', frequency: hpf }), last)
    if (distort) {
      const after = context.createGain()
      nodes.push(after)
      this.shape(last, after, distort)
      last = after
    }
    last.connect(end)
    if (room > 0) {
      const wet = (this.parts.room = add(new GainNode(context, { gain: room }), last))
      add(new ConvolverNode(context, { buffer: roomFor(context) }), wet).connect(end)
    }
    if (delay > 0) {
      const wet = (this.parts.delay = add(new GainNode(context, { gain: delay }), last))
      const echo = (this.parts.echo = add(new DelayNode(context, { maxDelayTime: 3 }), wet))
      add(new GainNode(context, { gain: FEEDBACK }), echo).connect(echo)
      echo.connect(end)
    }
  }
}

/** The curve of `.distort()` in superdough. */
function curveFor(amount: number): Float32Array<ArrayBuffer> {
  const k = Math.expm1(amount)
  const middle = 4096
  return Float32Array.from({ length: 2 * middle + 1 }, (_, i) => {
    const x = i / middle - 1
    return ((1 + k) * x) / (1 + k * Math.abs(x))
  })
}

const rooms = new Map<number, AudioBuffer>()

/** Noise that dies away and gets darker. Always the same noise, so that an export sounds like the song did. */
function roomFor({ sampleRate }: BaseAudioContext): AudioBuffer {
  const known = rooms.get(sampleRate)
  if (known) return known
  const buffer = new AudioBuffer({ numberOfChannels: 2, length: ROOM_SECONDS * sampleRate, sampleRate })
  let seed = 1
  for (const channel of [0, 1]) {
    const data = buffer.getChannelData(channel)
    let dark = 0
    for (let i = 0; i < data.length; i++) {
      seed = Math.imul(seed, 48271) % 0x7fffffff
      const at = i / data.length
      dark += (seed / 0x7fffffff - dark) * (0.6 - 0.5 * at)
      data[i] = dark * 1000 ** -at * Math.min(1, i / (0.01 * sampleRate))
    }
  }
  rooms.set(sampleRate, buffer)
  return buffer
}
