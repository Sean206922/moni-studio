import { t } from './text'
/**
 * The drum kit. Every sound is calculated here, so there are no recordings of others in it
 * and it needs no download. The names are the usual ones in Strudel.
 */
export interface Drum {
  name: string
  label: string
  /** The note in General MIDI, for MIDI files. */
  midi: number
  /** `s("bd:1")` is the second one. */
  variants: (() => Float32Array<ArrayBuffer>)[]
}

export const DRUM_RATE = 44100

/** From one moment to the next: what the sound is there, in seconds since its start. */
type Shape = (t: number, noise: () => number) => number

function draw(seconds: number, shape: Shape, level = 0.9): Float32Array<ArrayBuffer> {
  let seed = 22222
  // Always the same noise, so that the same code always sounds the same.
  const noise = () => {
    seed = Math.imul(seed, 48271) % 0x7fffffff
    return (seed / 0x7fffffff) * 2 - (seed < 0 ? -1 : 1)
  }
  const length = Math.round(seconds * DRUM_RATE)
  const data = Float32Array.from({ length }, (_, i) => shape(i / DRUM_RATE, noise))
  const fade = Math.min(length, Math.round(0.005 * DRUM_RATE))
  for (let i = 0; i < fade; i++) data[length - 1 - i]! *= i / fade
  const peak = data.reduce((most, v) => Math.max(most, Math.abs(v)), 1e-9)
  return data.map((v) => (v / peak) * level)
}

const fall = (t: number, seconds: number) => Math.exp((-6.9 * t) / seconds)
const drive = (v: number, amount: number) => Math.tanh(v * amount)

/** A tone whose pitch drops from `high` to `low`. The phase is the exact sum of all pitches before. */
const drop = (t: number, high: number, low: number, seconds: number) => {
  const speed = 6.9 / seconds
  return Math.sin(2 * Math.PI * (low * t + ((high - low) * (1 - Math.exp(-speed * t))) / speed))
}

/** Lets through what is above `hertz`. One for each sound, because it remembers. */
function highpass(hertz: number) {
  const k = 1 / (1 + (2 * Math.PI * hertz) / DRUM_RATE)
  let [before, out] = [0, 0]
  return (v: number) => {
    out = k * (out + v - before)
    before = v
    return out
  }
}

/** Lets through what is around `hertz`. */
function bandpass(hertz: number, q: number) {
  const w = (2 * Math.PI * hertz) / DRUM_RATE
  const a = Math.sin(w) / (2 * q)
  let [x1, x2, y1, y2] = [0, 0, 0, 0]
  return (x: number) => {
    const y = (a * (x - x2) + 2 * Math.cos(w) * y1 - (1 - a) * y2) / (1 + a)
    ;[x2, x1, y2, y1] = [x1, x, y1, y]
    return y
  }
}

const square = (t: number, hertz: number) => ((t * hertz) % 1 < 0.5 ? 1 : -1)
/** Six squares that do not fit together: the metal in hats and cymbals. */
const METAL = [205.3, 304.4, 369.6, 522.7, 540, 800].map((hertz) => hertz * 1.6)
const metal = (t: number) => METAL.reduce((sum, hertz) => sum + square(t, hertz), 0) / 6

const kick = (high: number, low: number, bend: number, length: number, click: number, amount: number) => () =>
  draw(length, (t, noise) => drive(drop(t, high, low, bend) * fall(t, length) + click * noise() * fall(t, 0.012), amount))

const snare = (tone: number, length: number, rattle: number) => () => {
  const bright = highpass(1400)
  return draw(length, (t, noise) => {
    const body = (Math.sin(2 * Math.PI * tone * t) + 0.6 * Math.sin(2 * Math.PI * tone * 1.78 * t)) * fall(t, length * 0.55)
    return drive(body * 0.7 + bright(noise()) * rattle * fall(t, length), 1.4)
  })
}

const hat = (length: number, hertz: number) => () => {
  const [first, second] = [highpass(hertz), highpass(hertz)]
  return draw(length, (t, noise) => second(first(metal(t) + 0.35 * noise())) * fall(t, length), 0.6)
}

const tom = (hertz: number) => () => draw(0.5, (t, noise) => drive(drop(t, hertz * 1.6, hertz, 0.12) * fall(t, 0.5) + 0.12 * noise() * fall(t, 0.03), 1.2))

const clap = (tail: number) => () => {
  const band = bandpass(1300, 1.1)
  const bursts = [0, 0.011, 0.022]
  return draw(tail + 0.03, (t, noise) => {
    const hands = bursts.reduce((sum, at) => sum + (t >= at ? fall(t - at, 0.02) : 0), 0)
    return band(noise() * (hands + (t >= 0.03 ? 0.8 * fall(t - 0.03, tail) : 0)))
  })
}

const cymbal = (length: number, wash: number, bell: number) => () => {
  const high = highpass(4200)
  return draw(length, (t, noise) => high(metal(t) * (1 - wash) + noise() * wash) * fall(t, length) + bell * Math.sin(2 * Math.PI * 3150 * t) * fall(t, length * 0.4), 0.6)
}

const shaker = () => {
  const band = bandpass(6500, 1.2)
  return draw(0.11, (t, noise) => band(noise()) * Math.min(1, t / 0.018) * fall(Math.max(0, t - 0.018), 0.1), 0.5)
}

const cowbell = () => {
  const band = bandpass(1100, 1.4)
  return draw(0.35, (t) => band(square(t, 562) + square(t, 845)) * (0.6 * fall(t, 0.06) + 0.4 * fall(t, 0.35)), 0.6)
}

const tambourine = () => {
  const high = highpass(6000)
  return draw(0.22, (t, noise) => high(noise() * 0.6 + metal(t * 2.3)) * (fall(t, 0.05) + 0.4 * fall(t, 0.22)), 0.5)
}

export const DRUMS: Drum[] = [
  { name: 'bd', label: t('底鼓'), midi: 36, variants: [kick(190, 50, 0.07, 0.4, 0.5, 1.6), kick(120, 42, 0.12, 1.1, 0.1, 1.2), kick(260, 58, 0.05, 0.26, 0.9, 3)] },
  { name: 'sd', label: t('军鼓'), midi: 38, variants: [snare(185, 0.22, 0.9), snare(160, 0.32, 0.6), snare(240, 0.14, 1.2)] },
  { name: 'rim', label: t('边击'), midi: 37, variants: [() => draw(0.05, (t) => (Math.sin(2 * Math.PI * 1720 * t) + Math.sin(2 * Math.PI * 520 * t)) * fall(t, 0.035), 0.7)] },
  { name: 'cp', label: t('拍手'), midi: 39, variants: [clap(0.2), clap(0.42)] },
  { name: 'hh', label: t('闭镲'), midi: 42, variants: [hat(0.06, 7000), hat(0.035, 8500), hat(0.11, 6000)] },
  { name: 'oh', label: t('开镲'), midi: 46, variants: [hat(0.4, 7000), hat(0.75, 6000)] },
  { name: 'cr', label: t('碎音镲'), midi: 49, variants: [cymbal(1.8, 0.7, 0)] },
  { name: 'rd', label: t('叮叮镲'), midi: 51, variants: [cymbal(1.1, 0.35, 0.25)] },
  { name: 'ht', label: t('高嗵'), midi: 50, variants: [tom(196)] },
  { name: 'mt', label: t('中嗵'), midi: 47, variants: [tom(142)] },
  { name: 'lt', label: t('低嗵'), midi: 45, variants: [tom(98)] },
  { name: 'sh', label: t('沙锤'), midi: 70, variants: [shaker] },
  { name: 'cb', label: t('牛铃'), midi: 56, variants: [cowbell] },
  { name: 'tb', label: t('铃鼓'), midi: 54, variants: [tambourine] },
]

/** The sounds of the engine that are made from code and not from a recording. */
const SYNTHS = /^(z_)?(sine|sin|triangle|tri|square|sqr|sawtooth|saw|tan|noise)$|^(supersaw|pulse|sbd|bytebeat|white|pink|brown|crackle|zzfx|user|one)$/

/** Whether a name stands for a sample: a drum, or audio in the song. */
export const isSample = (name: string) => !SYNTHS.test(name)
