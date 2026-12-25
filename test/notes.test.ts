import { mini } from '@strudel/mini'
import { describe, expect, it } from 'vitest'
import { addVoice, midiOf, nameOf, readNotes, TICKS, writeNotes, type Note, type NoteSheet } from '../src/notes'

const read = (code: string, bars = 1, voice = 0) => readNotes(code, voice, bars) as NoteSheet
const short = (notes: Note[]) => notes.map((n) => [n.start / TICKS, n.length / TICKS, n.value])
const note = (start: number, length: number, value: string, velocity = 1): Note => ({ start: start * TICKS, length: length * TICKS, value, velocity })

describe('reading', () => {
  it('shows what the pattern plays', () => {
    expect(short(read('note("c3 [e3 g3]").s("sine")').notes)).toEqual([[0, 0.5, 'c3'], [0.5, 0.25, 'e3'], [0.75, 0.25, 'g3']])
    expect(short(read('note("<[c3,e3] a2>")', 2).notes)).toEqual([[0, 1, 'c3'], [0, 1, 'e3'], [1, 1, 'a2']])
    expect(read('s("bd:1*2, ~ sd").gain(.5)')).toMatchObject({ kind: 'steps', hasVelocity: true })
    expect(read('s("bd sd").velocity("1 .4")').notes.map((n) => n.velocity)).toEqual([1, 0.4])
  })

  it('leaves to the code what the code calculates', () => {
    for (const code of ['note("c3 e3").fast(2)', 'n("0 2").scale("C:minor")', "note('c3')", 'note("c3?")', 's("bd").euclid(3,8)', 'note(`c${1}`)', 'stack(note("c3"), s("bd")).slow(2)'])
      expect(readNotes(code, 0, 1), code).toEqual({ reason: '由代码控制' })
    expect(readNotes('note("c3', 0, 1)).toEqual({ reason: '代码有语法错误' })
    expect(readNotes('note("[c3 d3 e3 f3 g3]")', 0, 1)).toEqual({ reason: '节奏过细，由代码控制' })
    expect(read('note("c3").velocity(rand)').hasVelocity).toBe(false)
  })
})

describe('writing', () => {
  const write = (notes: Note[], bars = 1, code = 'note("c3").s("sine").gain(.5)') => writeNotes(code, 0, bars, notes)

  it('writes patterns that a person would write', () => {
    expect(write([note(0, 0.25, 'c3'), note(0.5, 0.25, 'e3')])).toBe('note("c3 ~ e3 ~").s("sine").gain(.5)')
    expect(write([note(0, 0.75, 'c3'), note(0.75, 0.25, 'e3')])).toBe('note("c3@3 e3").s("sine").gain(.5)')
    expect(write([note(0, 1, 'c3'), note(0, 1, 'g3'), note(1, 0.5, 'a3')], 2)).toBe('note("<[c3,g3] [a3 ~]>").s("sine").gain(.5)')
    expect(write([note(0, 2, 'c3'), note(0.5, 0.5, 'g3')], 2)).toBe('note("[c3]/2, <[~ g3] ~>").s("sine").gain(.5)')
    expect(write([], 2)).toBe('note("~").s("sine").gain(.5)')
    expect(writeNotes('s("bd")', 0, 2, [0, 0.5, 1, 1.5].map((at) => note(at, 0.25, 'bd')).concat(note(0.25, 0.25, 'sd'), note(1.25, 0.25, 'sd')))).toBe('s("bd bd, ~ sd ~ ~")')
  })

  it('writes, changes and takes away the velocity', () => {
    const soft = write([note(0, 0.5, 'c3', 0.5), note(0.5, 0.5, 'c3')])
    expect(soft).toBe('note("c3 c3").s("sine").gain(.5).velocity(".5 1")')
    expect(read(soft).notes.map((n) => n.velocity)).toEqual([0.5, 1])
    expect(write([note(0, 1, 'c3')], 1, soft)).toBe('note("c3").s("sine").gain(.5)')
    expect(write([note(0, 1, 'c3', 0.3)], 1, 'note("c3").velocity(.5)')).toBe('note("c3").velocity(".3")')
  })

  it('changes only its own line', () => {
    const code = '// beat\n$: s("bd")\n$: note(`c3 ~`).s("sine")'
    expect(writeNotes(code, 1, 1, [note(0, 1, 'd3')])).toBe('// beat\n$: s("bd")\n$: note(`d3`).s("sine")')
  })

  it('always reads back what it has written', { timeout: 30_000 }, () => {
    let seed = 7
    const random = (n: number) => (seed = (seed * 48271) % 0x7fffffff) % n
    for (let round = 0; round < 400; round++) {
      const bars = 1 + random(8)
      const grid = [48, 24, 12, 16, 8, 6][random(6)]!
      const kind = round % 2 ? 'note("c3")' : 's("bd")'
      const notes = Array.from({ length: random(14) }, (): Note => {
        const start = random((bars * TICKS) / grid) * grid
        return { start, length: Math.min(bars * TICKS - start, grid * (1 + random(12))), value: round % 2 ? nameOf(40 + random(30), random(2) > 0) : ['bd', 'hh', 'sd:1'][random(3)]!, velocity: 1 }
      })
      const once = writeNotes(kind, 0, bars, notes)
      const { notes: back } = read(once, bars)
      const key = (n: Note) => `${n.start} ${round % 2 ? `${midiOf(n.value)} ${n.length}` : n.value}`
      const wanted = new Map(notes.map((n) => [`${n.start} ${midiOf(n.value) ?? n.value}`, n]))
      expect(back.map((n) => `${n.start} ${midiOf(n.value) ?? n.value}`).sort(), once).toEqual([...wanted.keys()].sort())
      if (wanted.size === notes.length) expect(back.map(key).sort(), once).toEqual(notes.map(key).sort())
      expect(writeNotes(once, 0, bars, back)).toBe(once)
    }
  })
})

it('knows the names of notes as Strudel does', () => {
  expect(['c3', 'c', 'eb4', 'f#2', 'fs2', '60', 'bd', 'c-1'].map(midiOf)).toEqual([48, 48, 63, 42, 42, 60, null, 0])
  expect([nameOf(63), nameOf(63, true), nameOf(0)]).toEqual(['d#4', 'eb4', 'c-1'])
  expect(() => mini('c-1 d#4')).not.toThrow()
})

it('adds a sound beside the others', () => {
  expect(addVoice('', 's("bd")')).toBe('$: s("bd")\n')
  expect(addVoice('const a = 1\nnote("c3")\n', 's("bd")')).toBe('const a = 1\n$: note("c3")\n\n$: s("bd")\n')
  expect(addVoice('$: note("c3")', 's("bd")')).toBe('$: note("c3")\n\n$: s("bd")\n')
})
