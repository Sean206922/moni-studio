import { t } from './text'

/** The arrangement file (song.json). Bars are 1-based and every bar is 4/4. */
export interface Song {
  version: 1
  bpm: number
  /** Natural length of each code block, keyed by block id. */
  blocks: Record<string, { bars: number }>
  tracks: Track[]
  /** What everything goes through at the end. Left out while nothing is changed there. */
  master?: Master
  /** Names for places in the song, in no particular order. */
  markers?: Marker[]
}

/** A point of a line that a value follows while the song plays. Between two points it goes straight. */
export interface Point {
  bar: number
  value: number
}

/** By what it moves: `volume`, `pan`, or an effect such as `lpf`. Points are in the order of time. */
export type Automation = Record<string, Point[]>

export interface Master {
  volume: number
  automation?: Automation
  /** `master.hpf(30).limit(-1)` */
  fx?: string
}

export interface Marker {
  id: string
  bar: number
  name: string
}

export interface Track {
  /** Stays the same for the life of the track, wherever it moves. */
  id: string
  name: string
  volume: number
  pan: number
  mute: boolean
  solo: boolean
  /** One of `HUES`. Without it, the place in the list decides. */
  color?: number
  /** Effects on everything the track plays, as code: `track.hpf(200).room(.3)`. */
  fx?: string
  /** The id of the track that the compressor listens to instead of this one. In the file, this and the automation are part of the code in `fx`. */
  sidechain?: string
  automation?: Automation
  clips: Clip[]
}

export interface Clip {
  id: string
  /** Set by the user. Without it, a clip is called after its code or its file. */
  name?: string
  /** One of `HUES`. Without it, the clip has the color of its track. */
  color?: number
  /** `blocks/<id>.js` for code, `audio/<name>.wav` for a sound from outside. */
  src: string
  startBar: number
  /** Longer than the block loops it, shorter cuts it. Audio from outside never loops. */
  bars: number
  /** Bars cut off at the front. */
  offset?: number
  /** A factor, like the volume of a track. */
  gain?: number
  /** In bars, from the edge of the clip inwards. */
  fadeIn?: number
  fadeOut?: number
  /** Plays the sound backwards. `offset` then counts from the end of the sound. */
  reverse?: boolean
  /** In semitones. Only for audio from outside, like the next two: code has notes and a tempo of its own. */
  pitch?: number
  /** Keeps the color of a voice when the pitch changes. */
  formant?: boolean
  /** The tempo of the recording. With it, the clip follows the tempo of the song. */
  tempo?: number
  /** Only in the file: how the sound is treated, as code. `clip.gain(0.8).transpose(-2)` stands for the fields above. */
  fx?: string
  /** Switched off, but still in its place. */
  mute?: boolean
}

export const newId = () => crypto.randomUUID().slice(0, 8)

export const MAX_BLOCK_BARS = 8

/** How many colors there are, for tracks and clips. */
export const HUES = 6

/** The most that a clip can be turned up: +12 dB. */
export const MAX_GAIN = 4

/** How far audio can be transposed, in semitones. */
export const MAX_PITCH = 24

export const NO_MASTER: Master = { volume: 1 }

export const secondsPerBar = (bpm: number) => 240 / bpm

export const isBlockId = (id: string) => /^[\p{L}\p{N}_-]{1,64}$/u.test(id)

export const blockSrc = (id: string) => `blocks/${id}.js`

export function blockIdOf(src: string): string | null {
  const id = /^blocks\/(.+)\.js$/.exec(src)?.[1]
  return id && isBlockId(id) ? id : null
}

export const audioSrc = (name: string) => `audio/${name}.wav`

export function audioNameOf(src: string): string | null {
  const name = /^audio\/(.+)\.wav$/.exec(src)?.[1]
  return name && isBlockId(name) ? name : null
}

/** Turns any file name into a legal id that is not taken yet. */
export function freeId(wanted: string, taken: (id: string) => boolean): string {
  const base = wanted.normalize('NFC').replace(/[^\p{L}\p{N}_-]+/gu, '-').replace(/^-+|-+$/g, '').slice(0, 50) || 'block'
  for (let n = 1; ; n++) {
    const id = n === 1 ? base : `${base}-${n}`
    if (!taken(id)) return id
  }
}

export const songBars = (song: Song) =>
  Math.max(0, ...song.tracks.flatMap((track) => track.clips.map((c) => c.startBar - 1 + c.bars)))

type Obj = Record<string, unknown>

/** Validates untrusted JSON. Errors name the exact field, because people edit this file by hand. */
export function parseSong(data: unknown): Song {
  const root = object(data, 'song.json')
  if (root.version !== 1) throw new Error(t('song.json：version 必须是 1'))

  const blocks: Song['blocks'] = {}
  for (const [id, value] of Object.entries(object(root.blocks, 'blocks'))) {
    if (!isBlockId(id)) throw new Error(t('blocks：块名 "{0}" 只能用文字、数字、- 和 _', id))
    const bars = number(object(value, `blocks.${id}`).bars, `blocks.${id}.bars`, 1, MAX_BLOCK_BARS)
    if (!Number.isInteger(bars)) throw new Error(t('blocks.{0}.bars 必须是整数', id))
    blocks[id] = { bars }
  }

  // Songs from before 0.5 have no ids, and a copy made by hand has the same one twice.
  const used = new Set<string>()
  const idOf = (value: unknown) => {
    const id = typeof value === 'string' && value && !used.has(value) ? value : newId()
    used.add(id)
    return id
  }
  const tracks = array(root.tracks, 'tracks').map((value, i): Track => {
    const at = `tracks[${i}]`
    const track = object(value, at)
    return {
      id: idOf(track.id),
      name: string(track.name, `${at}.name`),
      volume: number(track.volume ?? 1, `${at}.volume`, 0, 2),
      pan: number(track.pan ?? 0, `${at}.pan`, -1, 1),
      mute: boolean(track.mute ?? false, `${at}.mute`),
      solo: boolean(track.solo ?? false, `${at}.solo`),
      ...(track.color !== undefined && { color: number(track.color, `${at}.color`, 0, HUES - 1) }),
      ...(track.fx !== undefined && { fx: string(track.fx, `${at}.fx`) }),
      ...(track.sidechain !== undefined && { sidechain: string(track.sidechain, `${at}.sidechain`) }),
      ...(track.automation !== undefined && { automation: automation(track.automation, `${at}.automation`) }),
      clips: array(track.clips, `${at}.clips`).map((clipValue, j): Clip => {
        const where = `${at}.clips[${j}]`
        const c = object(clipValue, where)
        const src = string(c.src, `${where}.src`)
        const id = blockIdOf(src)
        if (id ? !Object.hasOwn(blocks, id) : !audioNameOf(src)) throw new Error(t('{0}.src：找不到 "{1}"', where, src))
        const clip: Clip = {
          id: idOf(c.id),
          src,
          startBar: number(c.startBar, `${where}.startBar`, 1, 10_000),
          bars: number(c.bars, `${where}.bars`, 1 / 64, 10_000),
          ...(c.name !== undefined && { name: string(c.name, `${where}.name`) }),
          ...(c.color !== undefined && { color: number(c.color, `${where}.color`, 0, HUES - 1) }),
          ...(c.gain !== undefined && { gain: number(c.gain, `${where}.gain`, 0, MAX_GAIN) }),
          ...(c.fadeIn !== undefined && { fadeIn: number(c.fadeIn, `${where}.fadeIn`, 0, 10_000) }),
          ...(c.fadeOut !== undefined && { fadeOut: number(c.fadeOut, `${where}.fadeOut`, 0, 10_000) }),
          ...(c.reverse !== undefined && { reverse: boolean(c.reverse, `${where}.reverse`) }),
          ...(c.fx !== undefined && { fx: string(c.fx, `${where}.fx`) }),
          ...(c.pitch !== undefined && { pitch: number(c.pitch, `${where}.pitch`, -MAX_PITCH, MAX_PITCH) }),
          ...(c.formant !== undefined && { formant: boolean(c.formant, `${where}.formant`) }),
          ...(c.tempo !== undefined && { tempo: number(c.tempo, `${where}.tempo`, 20, 400) }),
          ...(c.mute !== undefined && { mute: boolean(c.mute, `${where}.mute`) }),
        }
        const offset = number(c.offset ?? 0, `${where}.offset`, 0, 10_000)
        return offset > 0 ? { ...clip, offset } : clip
      }),
    }
  })

  const master = root.master === undefined ? undefined : object(root.master, 'master')
  const markers = root.markers === undefined ? undefined : array(root.markers, 'markers')
  return {
    version: 1,
    bpm: number(root.bpm, 'bpm', 20, 400),
    blocks,
    tracks,
    ...(master && {
      master: {
        volume: number(master.volume ?? 1, 'master.volume', 0, 2),
        ...(master.fx !== undefined && { fx: string(master.fx, 'master.fx') }),
        ...(master.automation !== undefined && { automation: automation(master.automation, 'master.automation') }),
      },
    }),
    ...(markers && {
      markers: markers.map((value, i): Marker => {
        const m = object(value, `markers[${i}]`)
        return { id: idOf(m.id), bar: number(m.bar, `markers[${i}].bar`, 1, 10_000), name: string(m.name, `markers[${i}].name`) }
      }),
    }),
  }
}

function automation(value: unknown, at: string): Automation {
  const lanes = Object.entries(object(value, at)).map(([ride, points]): [string, Point[]] => {
    const all = array(points, `${at}.${ride}`).map((point, i): Point => {
      const where = `${at}.${ride}[${i}]`
      const p = object(point, where)
      return { bar: number(p.bar, `${where}.bar`, 1, 10_000), value: number(p.value, `${where}.value`, -100, 20_000) }
    })
    return [ride, all.toSorted((a, b) => a.bar - b.bar)]
  })
  return Object.fromEntries(lanes.filter(([, points]) => points.length > 0))
}

function object(v: unknown, at: string): Obj {
  if (typeof v !== 'object' || v === null || Array.isArray(v)) throw new Error(t('{0} 必须是对象', at))
  return v as Obj
}
function array(v: unknown, at: string): unknown[] {
  if (!Array.isArray(v)) throw new Error(t('{0} 必须是数组', at))
  return v
}
function string(v: unknown, at: string): string {
  if (typeof v !== 'string') throw new Error(t('{0} 必须是文字', at))
  return v
}
function boolean(v: unknown, at: string): boolean {
  if (typeof v !== 'boolean') throw new Error(t('{0} 必须是 true 或 false', at))
  return v
}
function number(v: unknown, at: string, min: number, max: number): number {
  if (typeof v !== 'number' || !(v >= min && v <= max)) throw new Error(t('{0} 必须是 {1} 到 {2} 之间的数字', at, min, max))
  return v
}
