/** The arrangement file (song.json). Bars are 1-based and every bar is 4/4. */
export interface Song {
  version: 1
  bpm: number
  /** Natural length of each code block, keyed by block id. */
  blocks: Record<string, { bars: number }>
  tracks: Track[]
}

export interface Track {
  /** Stays the same for the life of the track, wherever it moves. */
  id: string
  name: string
  volume: number
  pan: number
  mute: boolean
  solo: boolean
  /** Effects on everything the track plays, as code: `track.hpf(200).room(.3)`. */
  fx?: string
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
}

export const newId = () => crypto.randomUUID().slice(0, 8)

export const MAX_BLOCK_BARS = 8

/** How many colors there are, for tracks and clips. */
export const HUES = 6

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
  Math.max(0, ...song.tracks.flatMap((t) => t.clips.map((c) => c.startBar - 1 + c.bars)))

type Obj = Record<string, unknown>

/** Validates untrusted JSON. Errors name the exact field, because people edit this file by hand. */
export function parseSong(data: unknown): Song {
  const root = object(data, 'song.json')
  if (root.version !== 1) throw new Error('song.json：version 必须是 1')

  const blocks: Song['blocks'] = {}
  for (const [id, value] of Object.entries(object(root.blocks, 'blocks'))) {
    if (!isBlockId(id)) throw new Error(`blocks：块名 "${id}" 只能用文字、数字、- 和 _`)
    const bars = number(object(value, `blocks.${id}`).bars, `blocks.${id}.bars`, 1, MAX_BLOCK_BARS)
    if (!Number.isInteger(bars)) throw new Error(`blocks.${id}.bars 必须是整数`)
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
    const t = object(value, at)
    return {
      id: idOf(t.id),
      name: string(t.name, `${at}.name`),
      volume: number(t.volume ?? 1, `${at}.volume`, 0, 2),
      pan: number(t.pan ?? 0, `${at}.pan`, -1, 1),
      mute: boolean(t.mute ?? false, `${at}.mute`),
      solo: boolean(t.solo ?? false, `${at}.solo`),
      ...(t.fx !== undefined && { fx: string(t.fx, `${at}.fx`) }),
      clips: array(t.clips, `${at}.clips`).map((clipValue, j): Clip => {
        const where = `${at}.clips[${j}]`
        const c = object(clipValue, where)
        const src = string(c.src, `${where}.src`)
        const id = blockIdOf(src)
        if (id ? !Object.hasOwn(blocks, id) : !audioNameOf(src)) throw new Error(`${where}.src：找不到 "${src}"`)
        const clip: Clip = {
          id: idOf(c.id),
          src,
          startBar: number(c.startBar, `${where}.startBar`, 1, 10_000),
          bars: number(c.bars, `${where}.bars`, 1 / 64, 10_000),
          ...(c.name !== undefined && { name: string(c.name, `${where}.name`) }),
          ...(c.color !== undefined && { color: number(c.color, `${where}.color`, 0, HUES - 1) }),
        }
        const offset = number(c.offset ?? 0, `${where}.offset`, 0, 10_000)
        return offset > 0 ? { ...clip, offset } : clip
      }),
    }
  })

  return { version: 1, bpm: number(root.bpm, 'bpm', 20, 400), blocks, tracks }
}

function object(v: unknown, at: string): Obj {
  if (typeof v !== 'object' || v === null || Array.isArray(v)) throw new Error(`${at} 必须是对象`)
  return v as Obj
}
function array(v: unknown, at: string): unknown[] {
  if (!Array.isArray(v)) throw new Error(`${at} 必须是数组`)
  return v
}
function string(v: unknown, at: string): string {
  if (typeof v !== 'string') throw new Error(`${at} 必须是文字`)
  return v
}
function boolean(v: unknown, at: string): boolean {
  if (typeof v !== 'boolean') throw new Error(`${at} 必须是 true 或 false`)
  return v
}
function number(v: unknown, at: string, min: number, max: number): number {
  if (typeof v !== 'number' || !(v >= min && v <= max)) throw new Error(`${at} 必须是 ${min} 到 ${max} 之间的数字`)
  return v
}
