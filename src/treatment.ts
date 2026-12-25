import { blockIdOf, MAX_GAIN, MAX_PITCH, NO_MASTER, type Automation, type Clip, type Master, type Point, type Song, type Track } from '../shared/song'
import { followTempo, reverseClips, changeClips, withFades } from './arrange'
import { MASTER_RIDES, TRACK_RIDES, type Ride } from './automation'
import { callsOn, KNOBS, knobCalled, withCall } from './knobs'
import { MASTER_KNOBS, NO_EFFECTS, NO_MASTER_EFFECTS, TRACK_KNOBS } from './effects'

/**
 * How sounds are treated, as code. Everything that is done to a track or a clip can be read, typed and drafted here:
 * `track.lpf("5:400 9:12000").sidechain("Drums")` and `clip.gain(0.8).transpose(-2)`.
 * The page works with the fields of the song. The code is what the user, the agent and song.json see.
 */

type Owner = Pick<Track, 'fx' | 'sidechain' | 'automation'>
type Named = Pick<Track, 'id' | 'name'>

const clean = (value: number) => String(Number(value.toFixed(4)))

// Tracks and the master

/** `5:400 9:12000`: a bar and the value there. */
const laneText = (points: Point[]) => points.map(({ bar, value }) => `${clean(bar)}:${clean(value)}`).join(' ')

function laneFrom(text: string, ride: Ride): Point[] {
  const { min, max } = ride === 'volume' ? { min: 0, max: 2 } : ride === 'pan' ? { min: -1, max: 1 } : KNOBS[ride]
  const points = text.trim().split(/\s+/).map((point): Point => {
    const [, bar, value] = /^(\d+(?:\.\d+)?):(-?(?:\d+\.?\d*|\.\d+))$/.exec(point) ?? []
    if (!bar || !value || Number(bar) < 1) throw new Error(`自动化写成“小节:数值”，例如 "5:0.5 9:1"`)
    return { bar: Number(bar), value: Math.min(max, Math.max(min, Number(value))) }
  })
  return points.toSorted((a, b) => a.bar - b.bar)
}

/** Tracks with the same name are told apart by a number: `Drums:2` is the second one. */
export function nameOf(tracks: Named[], id: string): string | null {
  const track = tracks.find((t) => t.id === id)
  if (!track) return null
  const same = tracks.filter((t) => t.name === track.name)
  return same.length > 1 ? `${track.name}:${same.indexOf(track) + 1}` : track.name
}
export const trackCalled = <T extends Named>(tracks: T[], name: string) => tracks.find((t) => nameOf(tracks, t.id) === name) ?? tracks.find((t) => t.name === name)

/** All of the code of a track, or of the master if `tracks` is left out. */
export function trackCode({ fx, sidechain, automation }: Owner, tracks: Named[] | null): string {
  const root = tracks ? NO_EFFECTS : NO_MASTER_EFFECTS
  const knobs = tracks ? TRACK_KNOBS : MASTER_KNOBS
  let code = fx ?? root
  const key = sidechain !== undefined && tracks ? nameOf(tracks, sidechain) : null
  for (const [ride, points] of Object.entries(automation ?? {})) {
    const text = JSON.stringify(laneText(points))
    // The line stands where the number is that it takes over from.
    const place = attempt(() => callsOn(code, root, '').findLast(({ name }) => knobCalled(name, knobs) === ride))
    code = place ? code.slice(0, place.at.from) + text + code.slice(place.at.to) : added(code, ride in KNOBS ? KNOBS[ride as keyof typeof KNOBS].names[0]! : ride, text)
  }
  return key === null ? code : added(code, 'sidechain', JSON.stringify(key))
}

const added = (code: string, name: string, value: string) => withCall(code, `.${name}(${value})`)

/** The fields that the code stands for. `before` keeps the numbers that automation has taken over from. */
export function trackFrom(code: string, tracks: Named[] | null, before: Owner = {}): Owner {
  const root = tracks ? NO_EFFECTS : NO_MASTER_EFFECTS
  const knobs = tracks ? TRACK_KNOBS : MASTER_KNOBS
  const rides = tracks ? TRACK_RIDES : MASTER_RIDES
  const numbers = new Map((attempt(() => callsOn(before.fx ?? root, root, '')) ?? []).map((c) => [knobCalled(c.name, knobs), c.value]))
  const automation: Automation = {}
  let sidechain: string | undefined
  let fx = code
  // From the back, so that the places in front stay where they are.
  for (const { name, value, at, call } of callsOn(code, root, `${root}.lpf(800)`).toReversed()) {
    const knob = knobCalled(name, knobs)
    const ride = rides.find((r) => r === (knob ?? name))
    const cut = () => (fx = fx.slice(0, call.from) + fx.slice(call.to))
    if (name === 'sidechain' && tracks) {
      if (typeof value !== 'string') throw new Error('.sidechain() 里要写轨道的名字，例如 .sidechain("鼓")')
      const key = trackCalled(tracks, value)
      if (!key) throw new Error(`没有叫“${value}”的轨道`)
      sidechain ??= key.id
      cut()
    } else if (typeof value === 'string' && ride) {
      const points = (automation[ride] ??= laneFrom(value, ride))
      // The knob keeps its number, for when the automation is taken away. Without one, it is where the line begins.
      const number = knob && numbers.get(knob)
      if (knob) fx = fx.slice(0, at.from) + String(typeof number === 'number' ? number : points[0]!.value) + fx.slice(at.to)
      else cut()
    } else if (!knob) {
      if (ride) throw new Error(`.${name}() 里要写自动化，例如 .${name}("5:0.5 9:1")。固定的值用推子调`)
      throw new Error(`这里没有 .${name}()。能用的有 ${[...knobs, ...(tracks ? ['volume', 'pan', 'sidechain'] : ['volume'])].join('、')}`)
    } else if (typeof value !== 'number') throw new Error(value === null ? `.${name}() 里要写一个数字` : `.${name}() 不能自动化`)
  }
  return {
    ...(fx !== root && { fx }),
    ...(sidechain !== undefined && { sidechain }),
    ...(Object.keys(automation).length > 0 && { automation }),
  }
}

/** A track or the master with new code. */
export function withTrackCode<T extends Owner>({ fx, sidechain, automation, ...owner }: T, code: string, tracks: Named[] | null): T {
  return { ...owner, ...trackFrom(code, tracks, { fx, sidechain, automation }) } as unknown as T
}

function attempt<T>(work: () => T): T | null {
  try {
    return work()
  } catch {
    return null
  }
}

// Clips

type Treatment = Pick<Clip, 'gain' | 'fadeIn' | 'fadeOut' | 'reverse' | 'pitch' | 'formant' | 'tempo'>

/** What a method sets, and between which values. The switches have no value. */
const CLIP_CALLS: Record<string, { field: keyof Treatment; min: number; max: number; isAudio?: boolean } | { field: keyof Treatment; isAudio?: boolean; min?: undefined }> = {
  gain: { field: 'gain', min: 0, max: MAX_GAIN },
  fadeIn: { field: 'fadeIn', min: 0, max: 10_000 },
  fadeOut: { field: 'fadeOut', min: 0, max: 10_000 },
  reverse: { field: 'reverse' },
  transpose: { field: 'pitch', min: -MAX_PITCH, max: MAX_PITCH, isAudio: true },
  formant: { field: 'formant', isAudio: true },
  tempo: { field: 'tempo', min: 20, max: 400, isAudio: true },
}

export function clipCode(clip: Treatment): string {
  const calls = Object.entries(CLIP_CALLS).flatMap(([name, { field }]) => {
    const value = clip[field]
    return value === undefined || value === false ? [] : `.${name}(${value === true ? '' : clean(value)})`
  })
  return `clip${calls.join('')}`
}

export function clipFrom(code: string, src: string): Treatment {
  const treatment: Record<string, number | boolean> = {}
  for (const { name, value } of callsOn(code, 'clip', 'clip.gain(0.8)')) {
    const call = Object.hasOwn(CLIP_CALLS, name) ? CLIP_CALLS[name]! : null
    if (!call) throw new Error(`这里没有 .${name}()。能用的有 ${Object.keys(CLIP_CALLS).join('、')}`)
    if (call.isAudio && blockIdOf(src)) throw new Error(`.${name}() 只用于音频片段。代码片段在代码里改`)
    if (call.min === undefined) {
      if (value !== null) throw new Error(`.${name}() 里不用写东西`)
      treatment[call.field] = true
    } else {
      if (typeof value !== 'number') throw new Error(`.${name}() 里要写一个数字`)
      treatment[call.field] = Math.min(call.max, Math.max(call.min, value))
    }
  }
  // What changes nothing stays out of the song.
  if (treatment.gain === 1) delete treatment.gain
  for (const field of ['fadeIn', 'fadeOut', 'pitch']) if (treatment[field] === 0) delete treatment[field]
  return treatment
}

/** Gives clips new code. The same stretch of the sound is still heard, however fast or in which direction. */
export function withClipCode(song: Song, ids: string[], code: string, lengthOf: (clip: Clip) => number): Song {
  for (const id of ids) {
    const find = () => song.tracks.flatMap((t) => t.clips).find((c) => c.id === id)
    const old = find()
    if (!old) continue
    const next = clipFrom(code, old.src)
    if ((old.reverse ?? false) !== (next.reverse ?? false)) song = reverseClips(song, [id], lengthOf)
    if (old.tempo !== next.tempo) song = followTempo(song, [id], () => next.tempo)
    const { fadeIn, fadeOut } = withFades(find()!, next)
    song = changeClips(song, [id], () => ({ gain: next.gain, fadeIn, fadeOut, pitch: next.pitch, formant: next.formant }))
  }
  return song
}

// Drafts

/** New code for a track, the master or a clip. */
export interface Edit {
  /** The id of a track or a clip. */
  id: string
  kind: 'track' | 'master' | 'clip'
  title: string
  before: string
  after: string
}

/** The code of what an edit is about, as it is now. Null if that is gone. */
export function codeOf(song: Song, { kind, id }: Pick<Edit, 'kind' | 'id'>): string | null {
  if (kind === 'master') return trackCode(song.master ?? NO_MASTER, null)
  const owner = kind === 'track' ? song.tracks.find((t) => t.id === id) : null
  if (owner) return trackCode(owner, song.tracks)
  const clip = kind === 'clip' && song.tracks.flatMap((t) => t.clips).find((c) => c.id === id)
  return clip ? clipCode(clip) : null
}

export function withEdits(song: Song, edits: Pick<Edit, 'kind' | 'id' | 'after'>[], lengthOf: (clip: Clip) => number): Song {
  for (const { kind, id, after } of edits) {
    if (kind === 'master') song = { ...song, master: withTrackCode(song.master ?? NO_MASTER, after, null) }
    else if (kind === 'clip') song = withClipCode(song, [id], after, lengthOf)
    else song = { ...song, tracks: song.tracks.map((t) => (t.id === id ? withTrackCode(t, after, song.tracks) : t)) }
  }
  return song
}

// The file

/** As the song is stored, and as the agent reads it: the treatment is code. */
export function toFile(song: Song): Song {
  return {
    ...song,
    ...(song.master && { master: bare(song.master, trackCode(song.master, null), NO_MASTER_EFFECTS) }),
    tracks: song.tracks.map((track) => ({
      ...bare(track, trackCode(track, song.tracks), NO_EFFECTS),
      clips: track.clips.map(({ gain, fadeIn, fadeOut, reverse, pitch, formant, tempo, ...clip }) => {
        const code = clipCode({ gain, fadeIn, fadeOut, reverse, pitch, formant, tempo })
        return code === 'clip' ? clip : { ...clip, fx: code }
      }),
    })),
  }
}

function bare<T extends Track | Master>(owner: T, code: string, nothing: string): T {
  const { fx: _, automation: __, sidechain: ___, ...rest } = owner as Track
  return { ...rest, ...(code !== nothing && { fx: code }) } as unknown as T
}

/** Files from before 1.0 have the fields themselves. Code with a slip in it stays as it is, for the user to mend. */
export function fromFile(song: Song): Song {
  const read = <T extends Track | Master>(owner: T, tracks: Named[] | null): T => {
    const found = owner.fx === undefined ? null : attempt(() => trackFrom(owner.fx!, tracks))
    if (!found) return owner
    const { fx: _, ...rest } = owner
    return { ...rest, ...found } as unknown as T
  }
  return {
    ...song,
    ...(song.master && { master: read(song.master, null) }),
    tracks: song.tracks.map((track) => ({
      ...read(track, song.tracks),
      clips: track.clips.map(({ fx, ...clip }) => {
        if (fx === undefined) return clip
        try {
          return { ...clip, ...clipFrom(fx, clip.src) }
        } catch (e) {
          throw new Error(`song.json：轨道“${track.name}”第 ${clip.startBar} 小节的片段：${(e as Error).message}`)
        }
      }),
    })),
  }
}
