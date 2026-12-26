import { mini } from '@strudel/mini'
import { DRUMS } from '../shared/drums'
import { parts, voicesOf } from './knobs'
import { t } from '../shared/text'

/**
 * The piano roll and the steps show what a pattern in the code says, and write it back as a pattern.
 * As with the knobs, the notes live only in the code.
 */

/** Divides a bar, so that both 1/64 and triplets of 1/32 fall on a whole number. */
export const TICKS = 192

export interface Note {
  /** In ticks from the start of the block. */
  start: number
  length: number
  /** As it stands in the code: `c3`, `eb4`, `bd`, `bd:1`. */
  value: string
  /** 0 to 1. Notes that start together share it. */
  velocity: number
}

export interface NoteSheet {
  kind: 'notes' | 'steps'
  notes: Note[]
  /** False if the velocity is written as a calculation. */
  hasVelocity: boolean
}

export type Unreadable = { reason: string }

/** The notes of one voice, or why only its code can change them. */
export function readNotes(code: string, voice: number, bars: number): NoteSheet | Unreadable {
  const found = voicesOf(code)?.[voice]
  if (!found) return { reason: t('代码有语法错误') }
  const { pattern } = found
  if (!pattern) return { reason: t('由代码控制') }
  const events = eventsIn(pattern.text, bars)
  if (!events) return { reason: t('由代码控制') }
  if (events.some(({ start, length }) => start % 1 !== 0 || length % 1 !== 0)) return { reason: t('节奏过细，由代码控制') }
  if (pattern.kind === 'notes' && events.some(({ value }) => midiOf(value) === null)) return { reason: t('由代码控制') }
  const { velocity } = found
  const levels = velocity && velocity.text !== null ? eventsIn(velocity.text, bars) : null
  const velocityAt = (tick: number) => {
    const level = levels?.findLast(({ start, length }) => start <= tick && tick < start + length)
    return level === undefined ? 1 : Math.min(1, Math.max(0, Number(level.value) || 0))
  }
  return {
    kind: pattern.kind,
    notes: tidy(events.map((event) => ({ ...event, velocity: velocityAt(event.start) }))),
    hasVelocity: velocity === null || levels !== null,
  }
}

/** Null if the text is not a pattern, or if it leaves things to chance. */
function eventsIn(text: string, bars: number): Omit<Note, 'velocity'>[] | null {
  if (/[?|]/.test(text)) return null
  try {
    return mini(text)
      .queryArc(0, bars)
      .filter((hap) => hap.hasOnset())
      .map(({ whole, value }) => {
        const start = ticks(whole.begin.valueOf())
        return { start, length: ticks(whole.end.valueOf()) - start, value: Array.isArray(value) ? value.join(':') : String(value) }
      })
  } catch {
    return null
  }
}

/** Thirds of a bar are not exact in floating point. */
const ticks = (cycles: number) => {
  const exact = cycles * TICKS
  return Math.abs(exact - Math.round(exact)) < 1e-6 ? Math.round(exact) : exact
}

/** In the order of time and pitch, and every note only once. */
export function tidy(notes: Note[]): Note[] {
  const seen = new Set<string>()
  return notes
    .toSorted((a, b) => a.start - b.start || (midiOf(a.value) ?? 0) - (midiOf(b.value) ?? 0))
    .filter((note) => !seen.has(keyOf(note)) && seen.add(keyOf(note)))
}

export const keyOf = ({ start, value }: Note) => `${start} ${midiOf(value) ?? value}`

/** Puts the notes in place of the old pattern. Everything else in the code stays. */
export function writeNotes(code: string, voice: number, bars: number, notes: Note[]): string {
  const found = voicesOf(code)?.[voice]
  if (!found?.pattern) return code
  const { pattern, velocity } = found
  const inside = tidy(notes.filter(({ start }) => start >= 0 && start < bars * TICKS).map((n) => ({ ...n, length: Math.min(n.length, bars * TICKS - n.start) })))
  const next = splice(code, pattern.at, pattern.kind === 'steps' ? stepsText(inside, bars) : notesText(inside, bars))
  // The place of the velocity may have moved with the longer or shorter pattern.
  const now = velocity && voicesOf(next)![voice]!.velocity
  const isPlain = inside.every((note) => note.velocity === 1)
  if (now && now.text === null) return next
  if (isPlain) return now ? splice(next, now.call, '') : next
  const isEven = inside.every((note) => note.velocity === inside[0]!.velocity)
  const text = isEven ? levelText(inside[0]!.velocity) : velocityText(inside, bars)
  if (now) return splice(next, now.at, now.isNumber ? `"${text}"` : text)
  const { to } = voicesOf(next)![voice]!
  return `${next.slice(0, to)}.velocity("${text}")${next.slice(to)}`
}

const splice = (code: string, { from, to }: { from: number; to: number }, text: string) => code.slice(0, from) + text + code.slice(to)

interface Event {
  start: number
  length: number
  text: string
}

/** Every sound gets a line of its own, as in a drum machine. */
function stepsText(notes: Note[], bars: number): string {
  const sounds = [...new Set(notes.map(({ value }) => value))].toSorted((a, b) => orderOf(a) - orderOf(b))
  return joined(sounds.map((sound) => laneText(notes.filter(({ value }) => value === sound).map(({ start }) => ({ start, length: 0, text: sound })), bars)))
}

export const orderOf = (sound: string) => {
  const at = DRUMS.findIndex(({ name }) => name === sound.split(':')[0])
  return at < 0 ? DRUMS.length : at
}

/** Notes of the same length that start together become a chord. What overlaps goes to a second line. */
function notesText(notes: Note[], bars: number): string {
  const chords = new Map<string, Event & { values: string[] }>()
  for (const { start, length, value } of notes) {
    const key = `${start} ${length}`
    const chord = chords.get(key) ?? { start, length, text: '', values: [] }
    chord.values.push(value)
    chords.set(key, chord)
  }
  const lanes: Event[][] = []
  for (const { values, ...event } of chords.values()) {
    const lane = lanes.find((l) => l.at(-1)!.start + l.at(-1)!.length <= event.start)
    const chord = { ...event, text: values.length > 1 ? `[${values.join(',')}]` : values[0]! }
    if (lane) lane.push(chord)
    else lanes.push([chord])
  }
  return joined(lanes.map((lane) => laneText(lane, bars)))
}

/** One value for each moment at which something starts, up to the next one. */
function velocityText(notes: Note[], bars: number): string {
  const starts = [...new Set(notes.map(({ start }) => start))]
  const events = starts.map((start, i) => {
    const barEnd = (Math.floor(start / TICKS) + 1) * TICKS
    const level = Math.max(...notes.filter((n) => n.start === start).map((n) => n.velocity))
    return { start, length: Math.min(barEnd, starts[i + 1] ?? barEnd) - start, text: levelText(level) }
  })
  return laneText(events, bars)
}

const levelText = (level: number) => String(Number(level.toFixed(2))).replace(/^0\./, '.')

const joined = (lanes: string[]) => lanes.join(', ') || '~'

/** Events that do not overlap. A bar of its own for every bar, unless a note goes across. */
function laneText(events: Event[], bars: number): string {
  const crosses = events.some(({ start, length }) => Math.floor(start / TICKS) !== Math.floor((start + Math.max(1, length) - 1) / TICKS))
  if (crosses) return `[${sequence(events, 0, bars * TICKS)}]/${bars}`
  const each = Array.from({ length: bars }, (_, bar) => {
    const from = bar * TICKS
    return sequence(events.filter(({ start }) => start >= from && start < from + TICKS), from, from + TICKS)
  })
  const period = each.findIndex((_, p) => p > 0 && bars % p === 0 && each.every((text, i) => text === each[i % p]))
  const shown = period > 0 ? each.slice(0, period) : each
  return shown.length === 1 ? shown[0]! : `<${shown.map((text) => (text.includes(' ') ? `[${text}]` : text)).join(' ')}>`
}

/** Written in the largest steps that fit all events. A length of 0 is one step. */
function sequence(events: Event[], from: number, to: number): string {
  const marks = events.flatMap(({ start, length }) => [start - from, start + length - from])
  const step = marks.reduce(divisor, to - from)
  const tokens: string[] = []
  const rest = (steps: number) => (steps > 8 ? tokens.push(`~@${steps}`) : tokens.push(...Array<string>(steps).fill('~')))
  let at = from
  for (const { start, length, text } of events) {
    rest((start - at) / step)
    const steps = Math.max(1, length / step)
    tokens.push(steps > 1 ? `${text}@${steps}` : text)
    at = start + steps * step
  }
  rest((to - at) / step)
  return tokens.join(' ')
}

const divisor = (a: number, b: number): number => (b === 0 ? a : divisor(b, a % b))

/** Whether a pattern can call a sound by this name. */
export function isWord(name: string): boolean {
  const events = eventsIn(name, 1)
  return events?.length === 1 && events[0]!.value === name
}

// Pitches

const LETTERS: Record<string, number> = { c: 0, d: 2, e: 4, f: 5, g: 7, a: 9, b: 11 }
const SHARPS = ['c', 'c#', 'd', 'd#', 'e', 'f', 'f#', 'g', 'g#', 'a', 'a#', 'b']
const FLATS = ['c', 'db', 'd', 'eb', 'e', 'f', 'gb', 'g', 'ab', 'a', 'bb', 'b']

/** Strudel takes names and MIDI numbers. Without an octave it is the third. */
export function midiOf(value: string): number | null {
  if (/^-?\d+$/.test(value)) return Number(value)
  const [, letter, accidentals, octave] = /^([a-g])([#bsf]*)(-?\d+)?$/i.exec(value) ?? []
  if (!letter) return null
  const shift = [...accidentals!].reduce((sum, a) => sum + (a === '#' || a === 's' ? 1 : -1), 0)
  return LETTERS[letter.toLowerCase()]! + shift + 12 * (Number(octave ?? 3) + 1)
}

export const nameOf = (midi: number, flats = false) => `${(flats ? FLATS : SHARPS)[((midi % 12) + 12) % 12]}${Math.floor(midi / 12) - 1}`

/** Whether a tune is written with flats. New notes follow it. */
export const usesFlats = (notes: Note[]) => notes.some(({ value }) => /^[a-g]b/i.test(value))

/** A new sound beside the ones that are there. */
export function addVoice(code: string, line: string): string {
  const { last, isLabeled } = parts(code)
  const trimmed = code.trimEnd()
  if (!trimmed || !last) return `${trimmed ? `${trimmed}\n\n` : ''}$: ${line}\n`
  const before = isLabeled ? trimmed : `${trimmed.slice(0, last.from)}$: ${trimmed.slice(last.from)}`
  return `${before}\n\n$: ${line}\n`
}

