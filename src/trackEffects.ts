import { secondsPerBar } from '../shared/song'
import { KNOBS, numbersOn, type KnobName } from './knobs'
import { LIMITER_DELAY } from './limiter'

/**
 * Effects on a whole track, and on the master. They run while the song plays and work on everything there,
 * imported audio included. Written as code like everything else: `track.hpf(200).room(0.3)`.
 */
export const NO_EFFECTS = 'track'
export const NO_MASTER_EFFECTS = 'master'
const EQ: KnobName[] = ['lpf', 'lpq', 'hpf', 'low', 'mid', 'midf', 'high']
const COMPRESSOR: KnobName[] = ['compressor', 'compressorRatio', 'compressorAttack', 'compressorRelease', 'postgain']
export const TRACK_KNOBS: KnobName[] = [...EQ, 'distort', ...COMPRESSOR, 'room', 'roomsize', 'delay', 'delaysync', 'delayfeedback']
export const MASTER_KNOBS: KnobName[] = [...EQ, 'distort', ...COMPRESSOR, 'limit']
export const TRACK_GROUPS = ['滤波', '均衡', '失真', '压缩', '混响', '延迟']
export const MASTER_GROUPS = ['滤波', '均衡', '失真', '压缩', '限制']

export type Effects = Partial<Record<KnobName, number>>

/** Throws what is wrong with the code. */
export const readEffects = (code: string, root = NO_EFFECTS): Effects => numbersOn(code, root, root === NO_EFFECTS ? TRACK_KNOBS : MASTER_KNOBS)

/** For playing: code that cannot be read, such as a slip in song.json, does nothing. */
export function effectsIn(code: string | undefined, root = NO_EFFECTS): Effects {
  try {
    return readEffects(code ?? root, root)
  } catch {
    return {}
  }
}

/** Long enough that a change of the chain does not click. */
const FADE_SECONDS = 0.02
/** The echo is written in bars, as `.delaysync()` in a block is. This is the longest one at the slowest tempo. */
const LONGEST_ECHO = 6

const valueOf = (effects: Effects, knob: KnobName) => effects[knob] ?? KNOBS[knob].otherwise
const echoSeconds = (effects: Effects, bpm: number) => valueOf(effects, 'delaysync') * secondsPerBar(bpm)

/** How long a track rings on after its last sound. */
export function ringOut(effects: Effects, bpm: number): number {
  const feedback = valueOf(effects, 'delayfeedback')
  // Until an echo is 60 dB down.
  const echoes = feedback > 0 ? Math.ceil(Math.log(0.001) / Math.log(feedback)) + 1 : 1
  return (effects.room ? valueOf(effects, 'roomsize') : 0) + (effects.delay ? echoes * echoSeconds(effects, bpm) : 0)
}

/** How many samples late everything comes out. */
export const delayOf = (effects: Effects) => (effects.limit === undefined ? 0 : LIMITER_DELAY)

/** Nodes that take dynamics off, and how much right now. */
class Dynamics extends AudioWorkletNode {
  /** In dB. */
  reduction = 0

  constructor(context: BaseAudioContext, name: 'compressor' | 'limiter') {
    super(context, name, { numberOfInputs: name === 'compressor' ? 2 : 1, outputChannelCount: [2] })
    this.port.onmessage = (e: MessageEvent<number>) => (this.reduction = e.data)
  }

  to(name: string, value: number) {
    this.parameters.get(name)!.value = value
  }
}

interface Parts {
  lpf?: BiquadFilterNode
  hpf?: BiquadFilterNode
  eq?: { low: BiquadFilterNode; mid: BiquadFilterNode; high: BiquadFilterNode }
  distort?: { before: AudioNode; after: GainNode; shaper: WaveShaperNode; amount: number }
  compressor?: Dynamics
  postgain?: GainNode
  room?: GainNode
  delay?: GainNode
  echo?: DelayNode
  feedback?: GainNode
  limiter?: Dynamics
}

/** The nodes between the sounds of a track and its fader. */
export class EffectChain {
  readonly input: GainNode
  readonly output: GainNode
  private key = ''
  private parts: Parts = {}
  private sidechain: AudioNode | null = null
  /** The nodes as they are now. When they change, the ones before fade out beside the new ones. */
  private chain?: { head: GainNode; end: GainNode; nodes: AudioNode[] }

  constructor(private readonly context: BaseAudioContext) {
    this.input = context.createGain()
    this.output = context.createGain()
    this.build({}, 120)
  }

  /** What the compressor and the limiter take away right now, in dB. */
  get reduction() {
    return { compressor: this.parts.compressor?.reduction ?? 0, limiter: this.parts.limiter?.reduction ?? 0 }
  }

  /** `sidechain` is what the compressor listens to in place of the track. */
  set(effects: Effects, bpm: number, sidechain: AudioNode | null = null, isRidden: (knob: KnobName) => boolean = () => false) {
    const { low, mid, high, compressor, limit } = effects
    // Everything is only rebuilt when an effect comes or goes. A knob that turns must not click.
    const key = [
      effects.lpf !== undefined,
      effects.hpf !== undefined,
      !!(low || mid || high),
      !!effects.distort,
      !!compressor,
      effects.room ? valueOf(effects, 'roomsize') : 0,
      !!effects.delay,
      limit !== undefined,
    ].join()
    if (key !== this.key) this.build(effects, bpm)
    this.key = key
    const { echo, distort, limiter } = this.parts
    for (const [knob, param] of this.params)
      if (!isRidden(knob)) param.setTargetAtTime(valueOf(effects, knob), this.context.currentTime, 0.01)
    if (echo) echo.delayTime.value = echoSeconds(effects, bpm)
    this.setDynamics(effects)
    limiter?.to('ceiling', limit!)
    if (distort && distort.amount !== effects.distort) {
      distort.before.disconnect(distort.shaper)
      distort.shaper.disconnect()
      this.shape(distort.before, distort.after, effects.distort!)
    }
    if (sidechain !== this.sidechain) {
      this.listenTo(null)
      this.sidechain = sidechain
      this.listenTo(sidechain)
    }
  }

  /** What can turn without a click, as far as it is there. */
  get params(): Map<KnobName, AudioParam> {
    const { lpf, hpf, eq, room, delay, feedback, postgain } = this.parts
    const all: [KnobName, AudioParam | undefined][] = [
      ['lpf', lpf?.frequency],
      ['lpq', lpf?.Q],
      ['hpf', hpf?.frequency],
      ['low', eq?.low.gain],
      ['mid', eq?.mid.gain],
      ['midf', eq?.mid.frequency],
      ['high', eq?.high.gain],
      ['postgain', postgain?.gain],
      ['room', room?.gain],
      ['delay', delay?.gain],
      ['delayfeedback', feedback?.gain],
    ]
    return new Map(all.filter((entry): entry is [KnobName, AudioParam] => entry[1] !== undefined))
  }

  /** Takes the chain out of the mix for good. */
  close() {
    this.listenTo(null)
    this.output.disconnect()
  }

  private setDynamics(effects: Effects) {
    const { compressor } = this.parts
    if (!compressor) return
    compressor.to('threshold', effects.compressor!)
    compressor.to('ratio', valueOf(effects, 'compressorRatio'))
    compressor.to('attack', valueOf(effects, 'compressorAttack'))
    compressor.to('release', valueOf(effects, 'compressorRelease'))
  }

  private listenTo(sidechain: AudioNode | null) {
    const { compressor } = this.parts
    if (!compressor) return
    if (sidechain) sidechain.connect(compressor, 0, 1)
    else this.sidechain?.disconnect(compressor, 0, 1)
  }

  /** A shaper cannot get another curve, so it is replaced. */
  private shape(before: AudioNode, after: GainNode, amount: number) {
    const shaper = new WaveShaperNode(this.context, { curve: curveFor(amount) })
    before.connect(shaper).connect(after)
    this.parts.distort = { before, after, shaper, amount }
  }

  private build(effects: Effects, bpm: number) {
    const { context } = this
    const value = (knob: KnobName) => valueOf(effects, knob)
    const old = this.chain
    const oldParts = this.parts
    const now = context.currentTime
    const head = context.createGain()
    const end = context.createGain()
    this.input.connect(head)
    end.connect(this.output)
    this.listenTo(null)
    const tearDown = () => {
      if (!old) return
      this.input.disconnect(old.head)
      for (const node of [...old.nodes, old.head, old.end]) node.disconnect()
      oldParts.distort?.shaper.disconnect()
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
    const parts: Parts = (this.parts = {})
    const add = <T extends AudioNode>(node: T, after: AudioNode) => {
      after.connect(node)
      nodes.push(node)
      return node
    }
    let last: AudioNode = head
    if (effects.lpf !== undefined) last = parts.lpf = add(new BiquadFilterNode(context, { type: 'lowpass', frequency: value('lpf'), Q: value('lpq') }), last)
    if (effects.hpf !== undefined) last = parts.hpf = add(new BiquadFilterNode(context, { type: 'highpass', frequency: value('hpf') }), last)
    if (effects.low || effects.mid || effects.high) {
      const bands = bandsFor(context, effects)
      for (const band of [bands.low, bands.mid, bands.high]) last = add(band, last)
      parts.eq = bands
    }
    if (effects.distort) {
      const after = context.createGain()
      nodes.push(after)
      this.shape(last, after, effects.distort)
      last = after
    }
    if (effects.compressor) {
      last = parts.compressor = add(new Dynamics(context, 'compressor'), last)
      this.setDynamics(effects)
      this.listenTo(this.sidechain)
      last = parts.postgain = add(new GainNode(context, { gain: value('postgain') }), last)
    }
    const { room, delay } = effects
    let out: AudioNode = end
    if (effects.limit !== undefined) {
      const limiter = (parts.limiter = new Dynamics(context, 'limiter'))
      nodes.push(limiter)
      limiter.connect(end)
      out = limiter
    }
    last.connect(out)
    if (room) {
      const wet = (parts.room = add(new GainNode(context, { gain: room }), last))
      add(new ConvolverNode(context, { buffer: roomFor(context, value('roomsize')) }), wet).connect(out)
    }
    if (delay) {
      const wet = (parts.delay = add(new GainNode(context, { gain: delay }), last))
      const echo = (parts.echo = add(new DelayNode(context, { maxDelayTime: LONGEST_ECHO, delayTime: echoSeconds(effects, bpm) }), wet))
      const feedback = (parts.feedback = add(new GainNode(context, { gain: value('delayfeedback') }), echo))
      feedback.connect(echo)
      echo.connect(out)
    }
  }
}

/** The three bands of the equalizer. The panel draws its curve with the same ones. */
export function bandsFor(context: BaseAudioContext, effects: Effects) {
  const value = (knob: KnobName) => valueOf(effects, knob)
  return {
    low: new BiquadFilterNode(context, { type: 'lowshelf', frequency: 120, gain: value('low') }),
    mid: new BiquadFilterNode(context, { type: 'peaking', frequency: value('midf'), Q: 0.9, gain: value('mid') }),
    high: new BiquadFilterNode(context, { type: 'highshelf', frequency: 8000, gain: value('high') }),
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

const rooms = new Map<string, AudioBuffer>()

/** Noise that dies away and gets darker. Always the same noise, so that an export sounds like the song did. */
function roomFor({ sampleRate }: BaseAudioContext, seconds: number): AudioBuffer {
  const key = `${sampleRate} ${seconds}`
  const known = rooms.get(key)
  if (known) return known
  const buffer = new AudioBuffer({ numberOfChannels: 2, length: Math.ceil(seconds * sampleRate), sampleRate })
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
  rooms.set(key, buffer)
  return buffer
}
