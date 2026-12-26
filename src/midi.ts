import type { RoomNote } from '../room/protocol'
import { DRUMS } from '../shared/drums'
import type { Clip } from '../shared/song'
import { nameOf, TICKS, writeNotes, type Note } from './notes'
import { t } from '../shared/text'

/** Standard MIDI files. Read and written here, because the format is small and stable. */

export interface MidiTrack {
  name: string
  isDrums: boolean
  notes: MidiNote[]
}

/** In bars of 4/4. */
export interface MidiNote {
  start: number
  bars: number
  midi: number
  velocity: number
  isDrum?: boolean
}

const DRUM_CHANNEL = 9
const SUSTAIN = 64
/** Fine enough for triplets of 1/64, and common in other programs. */
const PER_BEAT = 480

export function readMidi(bytes: Uint8Array<ArrayBuffer>): { bpm: number | null; tracks: MidiTrack[] } {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const word = (at: number) => String.fromCharCode(...bytes.subarray(at, at + 4))
  if (word(0) !== 'MThd') throw new Error(t('不是 MIDI 文件'))
  const perBeat = view.getUint16(12)
  if (perBeat & 0x8000) throw new Error(t('不支持以时间码计时的 MIDI 文件'))
  let bpm: number | null = null
  const tracks: MidiTrack[] = []
  for (let at = 8 + view.getUint32(4); at + 8 <= bytes.length; ) {
    const end = Math.min(bytes.length, at + 8 + view.getUint32(at + 4))
    const isTrack = word(at) === 'MTrk'
    at += 8
    if (!isTrack) {
      at = end
      continue
    }
    const number = () => {
      let value = 0
      for (;;) {
        const byte = view.getUint8(at++)
        value = value * 128 + (byte & 127)
        if (byte < 128) return value
      }
    }
    let [time, status, name] = [0, 0, '']
    const open = new Map<number, MidiNote[]>()
    const channels = new Map<number, MidiNote[]>()
    const bar = () => time / perBeat / 4
    /** Notes that the pedal holds after their key has gone up, by channel. Only while it is down. */
    const held = new Map<number, Map<number, MidiNote>>()
    while (at < end) {
      time += number()
      if (view.getUint8(at) >= 128) status = view.getUint8(at++)
      if (status === 0xff) {
        const kind = view.getUint8(at++)
        const length = number()
        const data = bytes.subarray(at, at + length)
        if (kind === 0x03) name = textOf(data)
        if (kind === 0x51 && bpm === null) bpm = 60_000_000 / ((data[0]! << 16) | (data[1]! << 8) | data[2]!)
        at += length
        if (kind === 0x2f) break
      } else if (status === 0xf0 || status === 0xf7) {
        const skipped = number()
        at += skipped
      } else {
        const [kind, channel] = [status >> 4, status & 15]
        const first = view.getUint8(at++)
        const second = kind === 0xc || kind === 0xd ? 0 : view.getUint8(at++)
        const key = channel * 128 + first
        const pedal = held.get(channel)
        const end = (note: MidiNote | undefined) => note && (note.bars = bar() - note.start)
        if (kind === 0xb && first === SUSTAIN) {
          if (second >= 64) held.set(channel, pedal ?? new Map())
          else {
            for (const note of pedal?.values() ?? []) end(note)
            held.delete(channel)
          }
        } else if (kind === 9 && second > 0) {
          // The same string is struck again.
          end(pedal?.get(first))
          pedal?.delete(first)
          const note: MidiNote = { start: bar(), bars: 0, midi: first, velocity: second / 127 }
          channels.set(channel, [...(channels.get(channel) ?? []), note])
          open.set(key, [...(open.get(key) ?? []), note])
        } else if (kind === 8 || kind === 9) {
          const note = open.get(key)?.shift()
          if (note && pedal) pedal.set(first, note)
          else end(note)
        }
      }
    }
    // What nobody ended lasts until the end of the track.
    for (const note of [...[...open.values()].flat(), ...[...held.values()].flatMap((notes) => [...notes.values()])]) note.bars = bar() - note.start
    for (const [channel, notes] of channels) tracks.push({ name, isDrums: channel === DRUM_CHANNEL, notes })
    at = end
  }
  return { bpm, tracks }
}

function textOf(data: Uint8Array): string {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(data).trim()
  } catch {
    return new TextDecoder('gb18030').decode(data).trim()
  }
}

/** What other programs play on these keys of the drum channel. The nearest sound in the kit. */
const OTHER_DRUMS: Record<number, string> = { 35: 'bd', 40: 'sd', 41: 'lt', 43: 'lt', 44: 'hh', 48: 'ht', 52: 'cr', 53: 'rd', 55: 'cr', 57: 'cr', 59: 'rd', 69: 'sh', 82: 'sh' }
const drumOf = (midi: number) => DRUMS.find((d) => d.midi === midi)?.name ?? OTHER_DRUMS[midi] ?? 'rim'

export interface Piece {
  /** Counted from 0. */
  startBar: number
  bars: number
  code: string
}

/** Cuts a track into blocks of code. Silent stretches get none. */
export function piecesOf(track: MidiTrack, longest: number): Piece[] {
  const { isDrums, notes } = track
  const exact = notes.map(({ start, bars, midi, velocity }): Note => {
    const from = tick(start, 1)
    return {
      start: from,
      length: Math.max(3, tick(start + bars, 2) - from),
      value: isDrums ? drumOf(midi) : nameOf(midi),
      // Two digits are enough, and full velocity stays out of the code.
      velocity: Number(velocity.toFixed(2)),
    }
  })
  const all = isLoose(track) ? onGrid(exact) : exact
  const window = longest * TICKS
  const pieces: Piece[] = []
  const last = Math.max(0, ...all.map((n) => n.start))
  for (let from = 0; from <= last; from += window) {
    const inside = all.filter((n) => n.start >= from && n.start < from + window).map((n) => ({ ...n, start: n.start - from }))
    if (inside.length === 0) continue
    const skipped = Math.floor(Math.min(...inside.map((n) => n.start)) / TICKS)
    const end = Math.max(...inside.map((n) => (isDrums ? n.start + 1 : n.start + n.length)))
    const bars = Math.min(longest, Math.ceil(end / TICKS)) - skipped
    const moved = inside.map((n) => ({ ...n, start: n.start - skipped * TICKS }))
    const code = writeNotes(isDrums ? 's("~")\n' : 'note("~").s("triangle").release(.1).gain(.6)\n', 0, bars, moved)
    pieces.push({ startBar: from / TICKS + skipped, bars, code })
  }
  return pieces
}

/** Whether somebody played this by hand. Then its notes stand between all steps that a program would use. */
export function isLoose({ notes }: MidiTrack): boolean {
  const off = (bars: number, step: number) => Math.abs(bars * TICKS - Math.round((bars * TICKS) / step) * step)
  return notes.filter(({ start }) => Math.min(off(start, 3), off(start, 4)) > 0.5).length > notes.length / 10
}

const BEAT = TICKS / 4
/** Steps to align to, and how much closer the notes have to be before a rarer one is taken. In ticks. */
const GRIDS = [
  { step: 12, handicap: 0 },
  { step: 16, handicap: 0.5 },
  { step: 8, handicap: 1.5 },
  { step: 6, handicap: 3 },
]
/** Notes this close together are one chord. */
const CHORD = 5

/** Code with the exact time of every finger is too long to read or change. Each beat goes to the grid that fits it best. */
function onGrid(notes: Note[]): Note[] {
  const near = (tick: number, step: number) => Math.round(tick / step) * step
  const beats = new Map<number, Note[]>()
  for (const note of notes) {
    const beat = Math.floor((note.start + CHORD) / BEAT)
    beats.set(beat, [...(beats.get(beat) ?? []), note])
  }
  return [...beats.values()].flatMap((beat) => {
    const costs = GRIDS.map(({ step, handicap }) => {
      const missed = beat.reduce((sum, { start }) => sum + Math.abs(near(start, step) - start), 0) / beat.length
      const merged = beat.some((a) => beat.some((b) => b.start - a.start > CHORD && near(a.start, step) === near(b.start, step)))
      return missed + handicap + (merged ? BEAT : 0)
    })
    const { step } = GRIDS[costs.indexOf(Math.min(...costs))]!
    return beat.map((note) => {
      const start = near(note.start, step)
      const end = Math.max(start + step, near(note.start + note.length, step))
      return { ...note, start, length: end - start, velocity: Math.max(0.1, Number(note.velocity.toFixed(1))) }
    })
  })
}

/** Goes to the nearest simple step if that is no further than `slack`, so that the code stays short. */
function tick(bars: number, slack: number): number {
  const exact = bars * TICKS
  for (const step of [48, 24, 12, 16, 8, 6, 4, 3]) {
    const near = Math.round(exact / step) * step
    if (Math.abs(near - exact) <= slack) return near
  }
  return Math.round(exact)
}

/** What a sound of the engine is in a MIDI file. Null for sounds without a pitch that are no drums. */
export function toMidi({ start, bars, midi, sound, velocity }: RoomNote): MidiNote | null {
  const drum = DRUMS.find((d) => d.name === (sound === 'sbd' ? 'bd' : sound))
  if (drum && midi === null) return { start, bars, midi: drum.midi, velocity, isDrum: true }
  // Noise stands in for a hi-hat in most code.
  if (/^(white|pink|brown|crackle)$/.test(sound)) return { start, bars, midi: 42, velocity, isDrum: true }
  return midi === null || midi < 0 || midi > 127 ? null : { start, bars, midi: Math.round(midi), velocity }
}

/** What a clip plays of its block: from its offset on, again and again, and only inside of `range`. */
export function clipNotes(clip: Clip, notes: MidiNote[], blockBars: number, range: { startBar: number; bars: number } = { startBar: 1, bars: Infinity }): MidiNote[] {
  if (clip.mute || clip.reverse) return []
  const { offset = 0, startBar, bars } = clip
  const [from, to] = [Math.max(startBar, range.startBar), Math.min(startBar + bars, range.startBar + range.bars)]
  const rounds = Math.ceil((offset + bars) / blockBars)
  return Array.from({ length: rounds }, (_, round) =>
    notes.flatMap((note) => {
      const start = startBar - offset + round * blockBars + note.start
      if (start < from - 1e-9 || start >= to - 1e-9) return []
      return { ...note, start: start - range.startBar, bars: Math.min(note.bars, to - start) }
    }),
  ).flat()
}

export function writeMidi(bpm: number, tracks: { name: string; notes: MidiNote[] }[]): Uint8Array<ArrayBuffer> {
  const tempo = Math.round(60_000_000 / bpm)
  const head = chunk('MTrk', [0, 0xff, 0x51, 3, tempo >> 16, (tempo >> 8) & 255, tempo & 255, 0, 0xff, 0x58, 4, 4, 2, 24, 8, 0, 0xff, 0x2f, 0])
  const body = tracks.flatMap(({ name, notes }, i) => {
    const melodic = i % 15
    const events = notes.flatMap(({ start, bars, midi, velocity, isDrum }) => {
      const channel = isDrum ? DRUM_CHANNEL : melodic < DRUM_CHANNEL ? melodic : melodic + 1
      const from = Math.round(start * 4 * PER_BEAT)
      const to = Math.max(from + 1, Math.round((start + bars) * 4 * PER_BEAT))
      return [
        { at: from, bytes: [0x90 | channel, midi, Math.max(1, Math.min(127, Math.round(velocity * 127)))] },
        { at: to, bytes: [0x80 | channel, midi, 64] },
      ]
    })
    // A note that ends makes way for one that starts at the same moment.
    events.sort((a, b) => a.at - b.at || a.bytes[0]! - b.bytes[0]!)
    const title = new TextEncoder().encode(name)
    const data = [0, 0xff, 0x03, ...length(title.length), ...title]
    let now = 0
    for (const { at, bytes } of events) {
      data.push(...length(at - now), ...bytes)
      now = at
    }
    return chunk('MTrk', [...data, 0, 0xff, 0x2f, 0])
  })
  return Uint8Array.from([...chunk('MThd', [0, 1, ...short(tracks.length + 1), ...short(PER_BEAT)]), ...head, ...body])
}

const short = (n: number) => [n >> 8, n & 255]
const chunk = (name: string, data: number[]) => [...name].map((c) => c.charCodeAt(0)).concat(short(data.length >>> 16), short(data.length & 0xffff), data)

/** Seven bits in each byte, and the eighth says that more follow. */
function length(n: number): number[] {
  const bytes = [n & 127]
  for (let rest = n >> 7; rest > 0; rest >>= 7) bytes.unshift((rest & 127) | 128)
  return bytes
}
