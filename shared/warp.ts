import { blockIdOf, type Clip } from './song'

/** How outside audio is changed before it plays. Code has its own notes and follows the tempo by itself. */
export interface Warp {
  /** 2 is twice as fast. */
  speed: number
  /** In semitones. */
  pitch: number
  /** Whether a voice keeps its color when the pitch changes. */
  formant: boolean
}

export const speedOf = ({ src, tempo }: Pick<Clip, 'src' | 'tempo'>, bpm: number) => (tempo === undefined || blockIdOf(src) ? 1 : bpm / tempo)

/** Null if the clip plays its audio as it is. */
export function warpOf(clip: Clip, bpm: number): Warp | null {
  if (blockIdOf(clip.src)) return null
  const speed = Number(speedOf(clip, bpm).toFixed(6))
  const { pitch = 0, formant = false } = clip
  return speed === 1 && pitch === 0 ? null : { speed, pitch, formant: formant && pitch !== 0 }
}

/** Under which name the finished sound of a clip is kept: its source, or a changed version of it. */
export function soundOf(clip: Clip, bpm: number): string {
  const warp = warpOf(clip, bpm)
  return warp ? `${clip.src}?${warp.speed},${warp.pitch}${warp.formant ? ',formant' : ''}` : clip.src
}

/** The tempo at which a loop of this length fills a whole number of bars. Longer recordings are taken to fit already. */
export function guessTempo(seconds: number, bpm: number): number {
  const bars = (seconds * bpm) / 240
  if (bars > 16) return bpm
  return Number(((2 ** Math.round(Math.log2(bars)) * 240) / seconds).toFixed(2))
}

/** While a changed version is being made: another one of the same length, so that turning a knob does not leave a hole. */
export function closest<T>(sounds: ReadonlyMap<string, T>, name: string): T | undefined {
  const [src, change] = name.split('?')
  if (!change) return undefined
  const speed = change.split(',')[0]!
  const same = [...sounds.keys()].findLast((other) => other.startsWith(`${src}?${speed},`))
  return sounds.get(same ?? (speed === '1' ? src! : ''))
}
