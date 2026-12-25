/** Pure timing maths for the render room. Times are in seconds. */

const MAX_TAIL = 20
const SILENCE = 3e-5

const num = (v: unknown, fallback: number) => (typeof v === 'number' && Number.isFinite(v) ? v : fallback)

/**
 * How long one note can still be heard after its start. Guesses high on
 * purpose: the render is trimmed afterwards, but a cut-off note is lost.
 */
/** `sample` is the length of a sample that plays to its end, whatever the length of the note. */
export function ringTime(value: Record<string, unknown>, duration: number, cps: number, sample = 0): number {
  const release = Math.max(num(value.release, 0.01), num(value.FXrelease, 0))
  // Struck sounds such as sbd ignore the note length and use attack and decay.
  const struck = num(value.attack, 0) + num(value.decay, 0.5)
  let time = Math.max(duration, struck, sample) + release
  if (num(value.delay, 0) > 0) {
    const step = num(value.delaytime, num(value.delaysync, 3 / 16) / cps)
    const feedback = Math.min(0.98, Math.max(0, num(value.delayfeedback, 0.5)))
    const repeats = feedback > 0 ? Math.ceil(Math.log(0.001) / Math.log(feedback)) : 1
    time += step * (repeats + 1)
  }
  if (num(value.room, 0) > 0) time += num(value.roomsize, 2) + num(value.roomfade, 0.1)
  return time
}

export const tailLength = (lastSound: number, blockLength: number) =>
  Math.min(MAX_TAIL, Math.max(0, lastSound - blockLength) + 0.05)

/** Index just past the last audible sample, never shorter than `minimum`. */
export function audibleEnd(channels: Float32Array[], minimum: number): number {
  let end = minimum
  for (const data of channels) {
    let i = data.length
    while (i > end && Math.abs(data[i - 1]!) < SILENCE) i--
    end = i
  }
  return end
}

export interface Duck {
  time: number
  onset: number
  attack: number
  depth: number
}
export type GainStep = { kind: 'set' | 'ramp'; value: number; time: number }

/**
 * Turns "this sound pushes that one down" into an exact gain curve. superdough
 * does this with timers while playing, and timers fire late in a fast render.
 */
export function duckCurve(ducks: Duck[]): GainStep[] {
  const steps: GainStep[] = []
  const lead = 0.01
  const sorted = ducks.toSorted((a, b) => a.time - b.time)
  let low = 1
  let lowAt = 0
  let highAt = 0
  const gainAt = (t: number) => {
    if (t >= highAt) return 1
    return low * (1 / low) ** ((t - lowAt) / (highAt - lowAt))
  }
  for (const [i, duck] of sorted.entries()) {
    const next = sorted[i + 1]
    const start = Math.max(0, duck.time - lead)
    const from = i === 0 ? 1 : gainAt(start)
    if (i === 0) steps.push({ kind: 'set', value: 1, time: 0 })
    steps.push({ kind: from < 1 ? 'ramp' : 'set', value: from, time: start })
    low = Math.min(from, Math.max(0.01, 1 - Math.sqrt(duck.depth)))
    lowAt = duck.time + Math.max(0, duck.onset)
    highAt = lowAt + Math.max(0.002, duck.attack)
    const nextStart = next ? Math.max(0, next.time - lead) : Infinity
    if (nextStart <= lowAt) {
      // The next push arrives before this one bottoms out: go down once, together.
      lowAt = nextStart
      highAt = lowAt + Math.max(0.002, duck.attack)
      if (nextStart > start) steps.push({ kind: 'ramp', value: low, time: nextStart })
      continue
    }
    steps.push({ kind: 'ramp', value: low, time: lowAt })
    if (highAt <= nextStart) steps.push({ kind: 'ramp', value: 1, time: highAt })
  }
  return steps
}
