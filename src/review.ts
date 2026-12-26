import type { Edit, Piece } from '../shared/chat'
import { blockSrc, songBars, type Song } from '../shared/song'
import { markersOf } from './arrange'
import type { Range } from './player'
import { t } from '../shared/text'

/** Drafts in the order of the song: people hear a part of it, not a file. */

export interface Section extends Range {
  title: string
  /** What changes in it. The same code can play in several sections, and then it is one decision. */
  ids: string[]
  tracks: number
}

export interface Row {
  key: string
  title: string
  ids: string[]
}

interface Changes {
  drafts: { id: string; piece: Piece }[]
  edits: Edit[]
}

interface Place extends Range {
  id: string
  track: number
}

/** Changes that follow each other for longer than this are cut into parts. */
const LONG = 32
const MAX_SECTIONS = 8

/** Where the changes are heard. `song` has the drafts in it. Effects of whole tracks are nowhere in particular. */
function placesOf(song: Song, { drafts, edits }: Changes): Place[] {
  const byClip = new Map(edits.filter(({ kind }) => kind === 'clip').map(({ id }) => [id, id]))
  const bySrc = new Map(drafts.map(({ id }) => [blockSrc(id), id]))
  return song.tracks.flatMap(({ clips }, track) =>
    clips.flatMap(({ id: clip, src, startBar, bars }) => [byClip.get(clip), bySrc.get(src)].flatMap((id) => (id === undefined ? [] : { id, track, startBar, bars }))),
  )
}

/** The markers of the song decide, or else the gaps between the changes. */
export function sectionsOf(song: Song, changes: Changes): Section[] {
  const places = placesOf(song, changes)
  const markers = markersOf(song)
  const ranges = markers.length > 0 ? betweenMarkers(song, markers) : stretches(places)
  return ranges.flatMap(({ startBar, bars, title }) => {
    const inside = places.filter((p) => p.startBar < startBar + bars - 1e-6 && startBar < p.startBar + p.bars - 1e-6)
    if (inside.length === 0) return []
    return { startBar, bars, title, ids: [...new Set(inside.map(({ id }) => id))], tracks: new Set(inside.map(({ track }) => track)).size }
  })
}

const barsTitle = (startBar: number, bars: number) => (bars === 1 ? t('第 {0} 小节', startBar) : t('第 {0}–{1} 小节', startBar, startBar + bars - 1))

function betweenMarkers(song: Song, markers: { bar: number; name: string }[]) {
  const end = Math.ceil(songBars(song)) + 1
  const all = markers[0]!.bar > 1 ? [{ bar: 1, name: '' }, ...markers] : markers
  return all.flatMap(({ bar, name }, i) => {
    const bars = (all[i + 1]?.bar ?? Math.max(end, bar + 1)) - bar
    return bars > 0 ? { startBar: bar, bars, title: name || barsTitle(bar, bars) } : []
  })
}

function stretches(places: Place[]) {
  const joined: { from: number; to: number }[] = []
  for (const { startBar, bars } of places.toSorted((a, b) => a.startBar - b.startBar)) {
    const [from, to] = [Math.floor(startBar + 1e-6), Math.ceil(startBar + bars - 1e-6)]
    const last = joined.at(-1)
    if (last && from <= last.to) last.to = Math.max(last.to, to)
    else joined.push({ from, to })
  }
  const total = joined.reduce((sum, { from, to }) => sum + to - from, 0)
  let part = LONG / 2
  while (total / part > MAX_SECTIONS) part *= 2
  return joined.flatMap(({ from, to }) => {
    const step = to - from > LONG ? part : to - from
    return Array.from({ length: Math.ceil((to - from) / step) }, (_, i) => {
      const startBar = from + i * step
      const bars = Math.min(step, to - startBar)
      return { startBar, bars, title: barsTitle(startBar, bars) }
    })
  })
}

/** By track, and what belongs to no clip on its own. `ids` are the changes that count. */
export function rowsOf(song: Song, changes: Changes, ids: string[]): Row[] {
  const places = placesOf(song, changes)
  const rows = song.tracks.flatMap((track, i): Row[] => {
    const own = [...new Set(places.filter((p) => p.track === i && ids.includes(p.id)).map(({ id }) => id))]
    return own.length > 0 ? [{ key: track.id, title: track.name, ids: own }] : []
  })
  const effects = changes.edits.filter(({ kind, id }) => kind !== 'clip' && ids.includes(id)).map(({ id, title }) => ({ key: `fx ${id}`, title, ids: [id] }))
  return [...rows, ...effects]
}

export const idsOf = ({ drafts, edits }: Changes) => [...drafts, ...edits].map(({ id }) => id)
