import { expect, it } from 'vitest'
import { clearKnob, KNOBS, numbersOn, placeOf, setKnob, turnAll, valueAt, voicesOf, type KnobName } from '../src/knobs'

const names = (code: string) => voicesOf(code)?.map((v) => v.name)
const setting = (code: string, knob: KnobName, voice = 0) => voicesOf(code)![voice]!.settings[knob]

it('finds the sounds of a block the way the render room does', () => {
  expect(names('note("c3").s("saw")')).toEqual(['saw'])
  expect(names('$: s("sbd ~ sbd")\n_$: s("pink")\n$: s("~ white")\nhat: s("white*8")')).toEqual(['sbd', 'white', 'hat'])
  expect(names('const a = note("c3").s("sine")\nstack(a.lpf(300), s("white")).room(.2)')).toEqual(['sine', 'white'])
  expect(names('note("c3")')).toEqual(['triangle'])
  expect(voicesOf('s("sbd").gain(')).toBeNull()
  expect(names('// nothing yet')).toEqual([])
})

it('tells numbers from what only the code can say', () => {
  const code = 's("white").lpf(520).gain(".1 .2").delay(60/132).decay(.13).lpf(800)'
  expect(setting(code, 'lpf')).toMatchObject({ kind: 'set', value: 800 })
  expect(setting(code, 'gain').kind).toBe('code')
  expect(setting(code, 'delay').kind).toBe('code')
  expect(setting(code, 'hpf')).toEqual({ kind: 'unset', value: 20 })
  expect(setting('note("c").adsr(".1:.1:.5:.2")', 'release').kind).toBe('code')
  expect(setting('stack(s("white").room(.1)).room(.5)', 'room').kind).toBe('code')
  expect(setting('s("sbd*4")', 'attack').kind).toBe('none')
  expect(setting('cutoff(300).s("saw")', 'lpf')).toMatchObject({ value: 300, call: null })
  expect(setting('const a = s("saw").lpf(300)\n$: a.gain(.4)', 'lpf')).toMatchObject({ value: 300 })
})

it('changes one number and leaves everything else alone', () => {
  const code = '// 底鼓\n$: s("sbd").gain(.75) // loud\n\n$: s("white*8")\n  .hpf(8000)\n'
  expect(setKnob(code, 0, 'gain', 0.5)).toBe(code.replace('.75', '.5'))
  expect(setKnob(code, 1, 'hpf', 412.3456)).toBe(code.replace('8000', '412'))
  expect(setKnob(code, 1, 'room', 0.3)).toBe(code.replace('.hpf(8000)', '.hpf(8000).room(0.3)'))
  expect(setKnob(code, 0, 'attack', 1)).toBe(code)
  expect(setKnob('s("saw").gain(".1 .2")', 0, 'gain', 1)).toBe('s("saw").gain(".1 .2")')
  expect(clearKnob(code, 0, 'gain')).toBe(code.replace('.gain(.75)', ''))
  expect(clearKnob('gain(.5).s("saw")', 0, 'gain')).toBe('gain(.5).s("saw")')
})

it('keeps the other stages of the envelope when the first one is written', () => {
  expect(setKnob('note("c3")', 0, 'attack', 0.2)).toBe('note("c3").attack(0.2).decay(0.05).sustain(0.6)')
  expect(setting('note("c3").decay(.2)', 'sustain')).toEqual({ kind: 'unset', value: 0.001 })
  expect(setKnob('note("c3").decay(.2).sustain(0)', 0, 'release', 1)).toBe('note("c3").decay(.2).sustain(0).release(1)')
})

it('gives every knob a way that leads back to the same value', () => {
  for (const knob of Object.keys(KNOBS) as KnobName[]) {
    const { min, max, step = 0 } = KNOBS[knob]
    expect([valueAt(knob, 0), valueAt(knob, 1), valueAt(knob, 7)]).toEqual([min, max, max])
    const slack = Math.max(0.005, step / 2 / (max - min) + 1e-9)
    for (const place of [0.1, 0.5, 0.9]) expect(Math.abs(placeOf(knob, valueAt(knob, place)) - place)).toBeLessThanOrEqual(slack)
  }
})

it('turns many sounds together and keeps their differences', () => {
  const codes = { a: '$: s("saw").lpf(500)\n$: s("saw").lpf("300 400")', b: 's("saw").lpf(2000)', c: 's("saw").gain(' }
  const parts = [{ id: 'a', voice: 0 }, { id: 'a', voice: 1 }, { id: 'b', voice: 0 }, { id: 'c', voice: 0 }]
  const up = turnAll(codes, parts, 'lpf', Math.log(2) / Math.log(500))
  expect(up).toEqual({ ...codes, a: codes.a.replace('500', '1000'), b: 's("saw").lpf(4000)' })
  expect(turnAll(codes, parts, 'lpf', 1).b).toBe('s("saw").lpf(20000)')
})

it('reads the effects of a track as plain numbers', () => {
  const read = (code: string) => numbersOn(code, 'track', ['lpf', 'room'])
  expect(read('track')).toEqual({})
  expect(read('track.lpf(300).room(.2) // dark').lpf).toBe(300)
  expect(read('track.lpf(90000)')).toEqual({ lpf: 20000 })
  for (const bad of ['', 'track.lpf(', 's("saw").lpf(3)', 'track.gain(1)', 'track.lpf("1 2")', 'track.lpf(300); track'])
    expect(() => read(bad), bad).toThrow()
})
