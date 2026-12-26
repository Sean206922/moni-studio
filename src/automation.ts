import { NO_MASTER, secondsPerBar, type Automation, type Master, type Point, type Song, type Track } from '../shared/song'
import { KNOBS, placeOf, valueAt as knobAt, type KnobName } from './knobs'
import { faderOf, gainAt, inDb, inSides } from './level'
import type { Range } from './player'
import type { Effects } from './effects'
import { t } from '../shared/text'

/** What can move while the song plays: the fader, the pan, and the knobs that turn without a click. */
export type Ride = 'volume' | 'pan' | KnobName
export const TRACK_RIDES: Ride[] = ['volume', 'pan', 'lpf', 'lpq', 'hpf', 'low', 'mid', 'high', 'room', 'delay', 'delayfeedback']
export const MASTER_RIDES: Ride[] = ['volume', 'lpf', 'lpq', 'hpf', 'low', 'mid', 'high']

export const labelOf = (ride: Ride) => (ride === 'volume' ? t('音量') : ride === 'pan' ? t('声像') : KNOBS[ride].label)
export const showValue = (ride: Ride, value: number) => (ride === 'volume' ? `${inDb(value)} dB` : ride === 'pan' ? inSides(value) : KNOBS[ride].show(value))

/** From 0 at the bottom to 1 at the top, spread as on the fader or the knob. Lines are straight on this scale. */
export const heightOf = (ride: Ride, value: number) => (ride === 'volume' ? faderOf(value) : ride === 'pan' ? (value + 1) / 2 : placeOf(ride, value))
export function valueFrom(ride: Ride, height: number): number {
  const h = Math.min(1, Math.max(0, height))
  return ride === 'volume' ? gainAt(h) : ride === 'pan' ? Number((h * 2 - 1).toFixed(2)) : knobAt(ride, h)
}

/** Where the line runs without any points. */
export function restOf(owner: Track | Master | undefined, ride: Ride, effects: Effects): number {
  if (ride === 'volume') return (owner ?? NO_MASTER).volume
  if (ride === 'pan') return (owner as Track).pan
  return effects[ride] ?? KNOBS[ride].otherwise
}

export const pointsOf = (automation: Automation | undefined, ride: Ride): Point[] => automation?.[ride] ?? []
export const isRidden = (automation: Automation | undefined, ride: Ride) => pointsOf(automation, ride).length > 0

/** Where two points share a bar, the line jumps, and the later one counts. */
export function valueAt(ride: Ride, points: Point[], bar: number): number {
  const next = points.findIndex((p) => p.bar > bar)
  if (next === 0) return points[0]!.value
  if (next < 0) return points.at(-1)!.value
  return between(ride, points[next - 1]!, points[next]!, bar)
}

/** Exact, where a value for the user would be rounded. */
function between(ride: Ride, a: Point, b: Point, bar: number): number {
  const part = b.bar === a.bar ? 1 : (bar - a.bar) / (b.bar - a.bar)
  const [low, high] = [heightOf(ride, a.value), heightOf(ride, b.value)]
  const height = low + (high - low) * part
  if (ride === 'volume') return 2 * height ** 3
  if (isStraight(ride)) return a.value + (b.value - a.value) * part
  const { min, max, curve } = KNOBS[ride as KnobName]
  return curve === 'log' ? min * (max / min) ** height : min + (max - min) * height ** curve
}

const isStraight = (ride: Ride) => ride === 'pan' || (ride !== 'volume' && KNOBS[ride].curve === 1)

/** Adds or takes away one lane. */
export function withPoints<T extends { automation?: Automation }>({ automation, ...owner }: T, ride: Ride, points: Point[]): T {
  const { [ride]: _, ...others } = automation ?? {}
  const next = points.length > 0 ? { ...others, [ride]: points } : others
  return { ...owner, ...(Object.keys(next).length > 0 && { automation: next }) } as T
}

/** An effect that only the automation switches on has to be there from the start, as strong as it gets. */
export function withRides(effects: Effects, automation: Automation | undefined): Effects {
  const all = { ...effects }
  for (const ride of Object.keys(automation ?? {})) {
    if (ride === 'pan' || !(ride in KNOBS)) continue
    const values = pointsOf(automation, ride as Ride).map((p) => p.value)
    all[ride as KnobName] = values.reduce((most, v) => (Math.abs(v) > Math.abs(most) ? v : most), 0) || 1e-4
  }
  return all
}

/** How many pieces a curved line is made of. */
const PIECES = 24

/** Lines up a lane on the audio clock: `from` is heard at `at`, and it goes on until `until`, all in seconds. */
export function schedule(param: AudioParam, ride: Ride, points: Point[], { at, from, until }: { at: number; from: number; until: number }, bpm: number) {
  const bar = secondsPerBar(bpm)
  const [first, last] = [1 + from / bar, 1 + until / bar]
  const clock = (b: number) => at + (b - first) * bar
  param.setValueAtTime(valueAt(ride, points, first), at)
  for (const [i, b] of points.entries()) {
    const a = points[i - 1]
    if (b.bar <= first) continue
    if (b.bar === a?.bar) param.setValueAtTime(b.value, clock(b.bar))
    else if (a && a.value !== b.value) {
      const [start, end] = [Math.max(a.bar, first), Math.min(b.bar, last)]
      // The value stays the same up to here, and a ramp would begin at the event before.
      param.setValueAtTime(between(ride, a, b, start), clock(start))
      const pieces = isStraight(ride) ? 1 : PIECES
      for (let n = 1; n <= pieces; n++) {
        const to = start + ((end - start) * n) / pieces
        param.linearRampToValueAtTime(between(ride, a, b, to), clock(to))
      }
    }
    if (b.bar >= last) break
  }
}

// Time

const lanes = <T extends { automation?: Automation }>(owner: T, change: (points: Point[], ride: Ride) => Point[]): T =>
  owner.automation ? { ...owner, automation: Object.fromEntries(Object.entries(owner.automation).map(([ride, points]) => [ride, change(points, ride as Ride)])) } : owner

const allLanes = (song: Song, change: (points: Point[], ride: Ride) => Point[]): Song => ({
  ...song,
  tracks: song.tracks.map((track) => lanes(track, change)),
  ...(song.master && { master: lanes(song.master, change) }),
})

const later = (points: Point[], by: number) => points.map((p) => ({ ...p, bar: p.bar + by }))

/** What the line does at `bar`, if there is something on both sides. The shape stays when time is cut there. */
const edge = (points: Point[], ride: Ride, bar: number): Point[] =>
  points.some((p) => p.bar < bar) && points.some((p) => p.bar > bar) ? [{ bar, value: Number(valueAt(ride, points, bar).toPrecision(6)) }] : []

export const insertRides = (song: Song, { startBar, bars }: Range): Song =>
  allLanes(song, (points, ride) => {
    const cut = edge(points, ride, startBar)
    return [...points.filter((p) => p.bar < startBar), ...cut, ...later([...cut, ...points.filter((p) => p.bar >= startBar)], bars)]
  })

export const deleteRides = (song: Song, { startBar, bars }: Range): Song =>
  allLanes(song, (points, ride) => {
    const end = startBar + bars
    const kept = [
      ...points.filter((p) => p.bar < startBar),
      ...edge(points, ride, startBar),
      ...later([...edge(points, ride, end), ...points.filter((p) => p.bar >= end)], -bars),
    ]
    // The track goes on as loud as it was, even if all of its points were in there.
    return kept.length > 0 ? kept : [{ bar: startBar, value: points.at(-1)!.value }]
  })

/** Call it before the clips are copied: `range` is the time that comes twice. */
export const duplicateRides = (song: Song, { startBar, bars }: Range): Song =>
  allLanes(song, (points, ride) => {
    const end = startBar + bars
    const inside = [...edge(points, ride, startBar), ...points.filter((p) => p.bar >= startBar && p.bar < end), ...edge(points, ride, end)]
    return [...points.filter((p) => p.bar < end), ...edge(points, ride, end), ...later(inside, bars), ...later(points.filter((p) => p.bar >= end), bars)]
  })
