import * as core from '@strudel/core'
import { evalScope, Pattern, stack, type Hap } from '@strudel/core'
import * as mini from '@strudel/mini'
import * as tonal from '@strudel/tonal'
import { evaluate } from '@strudel/transpiler'
import {
  getSound,
  getSuperdoughAudioController,
  initAudio,
  registerSynthSounds,
  registerWorklet,
  registerZZFXSounds,
  samples as registerSamples,
  setAudioContext,
  setLogger,
  superdough,
} from 'superdough'
import { encodeBlockWav } from '../shared/blockWav'
import { DRUM_RATE, DRUMS } from '../shared/drums'
import { audibleEnd, duckCurve, ringTime, tailLength, type Duck } from './envelope'
import type { RenderRequest, RoomEvent, RoomMessage, RoomNote, Sample } from './protocol'
import { t } from '../shared/text'

/**
 * The render room: code in, samples out. It is loaded in a sandboxed frame,
 * renders once, and is thrown away, so nothing one block does can leak into the next.
 */
const SAMPLE_RATE = 44100
/** A note placed right at the start of an offline render comes out wrong; 50 ms of run-up fixes it. */
const RUN_UP = 0.05

const post = (message: RoomMessage, transfer: Transferable[] = []) => parent.postMessage(message, '*', transfer)

seedRandom()
registerWorklet(`data:text/javascript,${encodeURIComponent(`(${seedRandom})()`)}`)
setLogger(() => {})
const reverbsReady = trackSideRenders()
const scopeReady = evalScope(core, mini, tonal)

addEventListener('message', async (event: MessageEvent<RenderRequest>) => {
  if (event.source !== parent) return
  try {
    await scopeReady
    if (event.data.onlyEvents) return post({ type: 'events', events: await eventsOf(event.data) })
    if (event.data.onlyNotes) return post({ type: 'notes', notes: await notesOf(event.data) })
    const { left, right, events } = await render(event.data)
    post({ type: 'done', left, right, sampleRate: SAMPLE_RATE, events }, [left.buffer, right.buffer])
  } catch (e) {
    post({ type: 'failed', error: explain(e) })
  }
})
post({ type: 'ready' })

async function hapsOf({ code, bpm, bars }: RenderRequest): Promise<Hap[]> {
  return (await patternOf(code))
    .queryArc(0, bars, { _cps: bpm / 240 })
    .filter((hap: Hap) => hap.hasOnset())
    .toSorted((a: Hap, b: Hap) => a.whole.begin.valueOf() - b.whole.begin.valueOf())
}

async function eventsOf(request: RenderRequest): Promise<RoomEvent[]> {
  return (await hapsOf(request)).map((hap) => {
    hap.ensureObjectValue()
    return { start: hap.whole.begin.valueOf(), bars: hap.duration.valueOf(), value: { ...hap.value }, at: (hap.context?.locations ?? []).map(({ start, end }: { start: number; end: number }) => [start, end]) }
  })
}

async function notesOf(request: RenderRequest): Promise<RoomNote[]> {
  return (await hapsOf(request)).map((hap) => {
    hap.ensureObjectValue()
    const { value } = hap
    const { gain = 0.8, velocity = 1 } = value
    return {
      start: hap.whole.begin.valueOf(),
      bars: hap.duration.valueOf(),
      midi: pitchOf(value),
      sound: [value.bank, value.s ?? 'triangle'].filter(Boolean).join('_'),
      velocity: Math.min(1, Math.max(0, Number(gain) * Number(velocity))) || 0,
    }
  })
}

function pitchOf({ note, freq }: Record<string, unknown>): number | null {
  if (freq !== undefined) return Math.round(69 + 12 * Math.log2(Number(freq) / 440))
  if (note === undefined) return null
  const midi = typeof note === 'number' ? note : core.noteToMidi(String(note))
  return Number.isFinite(midi) ? midi : null
}

async function render(request: RenderRequest) {
  const { bpm, bars, samples } = request
  const cps = bpm / 240
  const blockLength = bars / cps
  const haps = await hapsOf(request)
  const lengths = provide(samples)

  let lastSound = 0
  const notes = haps.map((hap: Hap) => {
    hap.ensureObjectValue()
    const start = hap.whole.begin.valueOf() / cps
    const duration = hap.duration.valueOf() / cps
    lastSound = Math.max(lastSound, start + ringTime(hap.value, duration, cps, sampleTime(hap.value, lengths)))
    return { value: { ...hap.value }, start, duration, cycle: hap.whole.begin.valueOf() }
  })

  const seconds = RUN_UP + blockLength + tailLength(lastSound, blockLength)
  const context = new OfflineAudioContext(2, Math.ceil(seconds * SAMPLE_RATE), SAMPLE_RATE)
  setAudioContext(context)
  registerSynthSounds()
  registerZZFXSounds()
  await registerSamples(Object.fromEntries([...lengths].map(([name, list]) => [name, list.map((_, i) => urlOf(name, i))])), '')
  await initAudio({ maxPolyphony: 100_000 })

  const ducks = new Map<string, Duck[]>()
  for (const { value, start, duration, cycle } of notes) {
    const time = RUN_UP + start
    collectDucks(ducks, value, time)
    const name = [value.bank, value.s].filter(Boolean).join('_')
    if (name && !['-', '~', '_'].includes(name) && !getSound(name)) throw new UnknownSound(name)
    await superdough(value, time, duration, cps, cycle)
  }
  const { nodes } = getSuperdoughAudioController()
  for (const [orbit, list] of ducks) {
    const gain = nodes[orbit]?.output.gain
    if (!gain) throw new Error(t('duckorbit({0})：这一块里没有 orbit({1}) 的声音', orbit, orbit))
    for (const step of duckCurve(list)) {
      if (step.kind === 'set') gain.setValueAtTime(step.value, step.time)
      else gain.exponentialRampToValueAtTime(step.value, step.time)
    }
  }

  await reverbsReady()
  const buffer = await context.startRendering()
  const runUp = Math.round(RUN_UP * SAMPLE_RATE)
  const channels = [0, 1].map((c) => buffer.getChannelData(c).subarray(runUp))
  const end = audibleEnd(channels, Math.min(channels[0]!.length, Math.ceil(blockLength * SAMPLE_RATE)))
  const [left, right] = channels.map((c) => c.slice(0, end)) as [Float32Array<ArrayBuffer>, Float32Array<ArrayBuffer>]
  return { left, right, events: notes.length }
}

const urlOf = (name: string, index: number) => `sample:${encodeURIComponent(name)}/${index}`

/** Makes drums and audio of the song available, and tells how long they are. The engine loads samples from the web, so it is handed them there. */
function provide(samples: Record<string, Sample>): Map<string, number[]> {
  const lengths = new Map<string, number[]>()
  const files = new Map<string, () => Uint8Array<ArrayBuffer>>()
  for (const { name, variants } of DRUMS) {
    const sounds = variants.map((make) => make())
    lengths.set(name, sounds.map((data) => data.length / DRUM_RATE))
    sounds.forEach((data, i) => files.set(urlOf(name, i), () => encodeBlockWav(data, data, DRUM_RATE, null)))
  }
  for (const [name, { left, right, sampleRate }] of Object.entries(samples)) {
    lengths.set(name.toLowerCase(), [left.length / sampleRate])
    files.set(urlOf(name.toLowerCase(), 0), () => encodeBlockWav(left, right, sampleRate, null))
  }
  globalThis.fetch = async (url) => {
    const file = files.get(String(url))
    if (!file) throw new Error(t('这里不能联网：{0}', url))
    return new Response(file())
  }
  return lengths
}

/** How long a sample plays if nothing cuts it. */
function sampleTime(value: Record<string, unknown>, lengths: Map<string, number[]>): number {
  const list = lengths.get(String(value.s).toLowerCase())
  if (!list) return 0
  const seconds = list[Math.abs(Math.round(Number(value.n ?? 0))) % list.length]!
  const pitch = pitchOf(value)
  const speed = Math.abs(Number(value.speed ?? 1)) * 2 ** (((pitch ?? 36) - 36) / 12)
  return speed > 0 ? seconds / speed : 0
}

/**
 * superdough builds each reverb in a small offline render of its own and does not
 * wait for it. Starting ours too early would leave the first notes without reverb.
 */
function trackSideRenders() {
  const running: Promise<unknown>[] = []
  const start = OfflineAudioContext.prototype.startRendering
  OfflineAudioContext.prototype.startRendering = function () {
    running.push(new Promise((done) => this.addEventListener('complete', done)))
    return start.call(this)
  }
  return () => Promise.all(running)
}

/** Accepts both styles people write: one expression, or several `$:` lines. */
async function patternOf(code: string): Promise<Pattern> {
  const lines: Pattern[] = []
  Pattern.prototype.p = function (id) {
    if (!/^_|_$/.test(String(id))) lines.push(this)
    return this
  }
  const { pattern } = await evaluate(code)
  if (lines.length > 0) return stack(...lines)
  if (!(pattern instanceof Pattern)) throw new Error(t('最后一行要是一段声音，比如 note("c3 e3").s("sawtooth")'))
  return pattern
}

function collectDucks(ducks: Map<string, Duck[]>, value: Record<string, unknown>, time: number) {
  const { duckorbit, duckonset, duckattack, duckdepth } = value
  delete value.duckorbit
  if (duckorbit == null) return
  const pick = (v: unknown, i: number, fallback: number) => {
    const list = [v].flat()
    const n = Number(list[i] ?? list[0])
    return v == null || Number.isNaN(n) ? fallback : n
  }
  for (const [i, orbit] of [duckorbit].flat().entries()) {
    const list = ducks.get(String(orbit)) ?? []
    list.push({ time, onset: pick(duckonset, i, 0), attack: pick(duckattack, i, 0.1), depth: pick(duckdepth, i, 1) })
    ducks.set(String(orbit), list)
  }
}

class UnknownSound extends Error {
  constructor(name: string) {
    super(t('没有叫 "{0}" 的音色。可以用合成器（sine、triangle、sawtooth、square、supersaw、white 等）、鼓（bd、sd、cp、hh、oh 等）或歌里的音频', name))
  }
}

function explain(e: unknown): string {
  const message = e instanceof Error ? e.message : String(e)
  const missing = /^(\S+) is not defined$/.exec(message)?.[1]
  if (missing) return t('不认识 {0}，检查一下拼写或引号', missing)
  const method = /(\w+) is not a function$/.exec(message)?.[1]
  if (method) return t('没有 .{0}() 这个方法', method)
  if (e instanceof SyntaxError) return t('语法有误：{0}', message)
  return message
}

/**
 * Noise, reverb and some synths use Math.random, in this page and in the audio
 * worklet. A fixed seed keeps repeated renders alike. Not always identical: Chrome
 * may process the voices of a chord in another order, so the stored WAV stays the reference.
 */
function seedRandom() {
  let state = 0x9e3779b9
  Math.random = () => {
    state = (state + 0x6d2b79f5) | 0
    let t = Math.imul(state ^ (state >>> 15), 1 | state)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}
