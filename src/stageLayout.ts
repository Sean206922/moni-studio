/** How the tracks share the stage. The same song always gets the same places, whatever is heard. */

export interface Sizes {
  /** The share of each row, 1 on average. */
  rows: number[]
  /** The share of each track in its row. */
  cells: number[][]
  /** Code and notes, where they stand side by side. */
  split: number[]
}

export const MAX_COLUMNS = 6
/** Code that is narrower than this wraps all the time. */
const NARROW = 340

/** `wanted` is 0 to go by the number of tracks and the room there is. */
export function columnsFor(tracks: number, width: number, wanted: number): number {
  const fitting = Math.max(1, Math.floor(width / NARROW))
  return Math.max(1, Math.min(tracks, wanted || Math.min(fitting, Math.ceil(Math.sqrt(tracks)), MAX_COLUMNS)))
}

/** How many tracks each row has, as even as possible, so that no track has a row to itself by accident. */
export function rowLengths(tracks: number, columns: number): number[] {
  const rows = Math.ceil(tracks / columns)
  return Array.from({ length: rows }, (_, i) => Math.floor(tracks / rows) + (i < tracks % rows ? 1 : 0))
}

export const evenSizes = (lengths: number[]): Sizes => ({ rows: lengths.map(() => 1), cells: lengths.map((n) => Array<number>(n).fill(1)), split: [1.1, 0.9] })

/** What one of two neighbours gains, the other one loses. `share` is the part of the first. */
export function shared(weights: number[], index: number, share: number): number[] {
  const both = weights[index]! + weights[index + 1]!
  return weights.map((w, i) => (i === index ? both * share : i === index + 1 ? both * (1 - share) : w))
}

const KEY = 'music-ide.stage-sizes'
type Known = Record<string, Record<string, Sizes>>
const known = (): Known => JSON.parse(localStorage.getItem(KEY) ?? '{}') as Known

/** Sizes belong to a song and to an arrangement of places. With another number of tracks they start even again. */
export const sizesOf = (song: string, places: string): Sizes | undefined => known()[song]?.[places]

export function keepSizes(song: string, places: string, sizes: Sizes) {
  const all = known()
  localStorage.setItem(KEY, JSON.stringify({ ...all, [song]: { ...all[song], [places]: sizes } }))
}
