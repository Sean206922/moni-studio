import type { SyntaxNode } from '@lezer/common'
import { parser } from '@lezer/javascript'

/**
 * The knobs beside the code. The code is the only place where a value lives:
 * a knob reads its number from there, and turning it rewrites that number and nothing else.
 */

export type KnobName =
  | 'attack' | 'decay' | 'sustain' | 'release'
  | 'lpf' | 'lpq' | 'hpf'
  | 'distort' | 'crush'
  | 'room' | 'delay'
  | 'gain' | 'pan'

export interface Knob {
  label: string
  hint: string
  min: number
  max: number
  /** How the way of the knob is spread over the range. A power above 1 gives small values more room. */
  curve: 'log' | number
  /** What the engine does when the code says nothing. */
  otherwise: number
  /** All spellings of the method in Strudel. The first one is used for new code. */
  names: string[]
  show: (value: number) => string
}

const seconds = (v: number) => `${short(v)} 秒`
const hertz = (v: number) => (v >= 1000 ? `${short(v / 1000)} kHz` : `${short(v)} Hz`)
const short = (v: number) => String(Number(v.toPrecision(3)))

export const KNOBS: Record<KnobName, Knob> = {
  attack: { label: '起音', hint: '声音从无到最响要多久', min: 0, max: 2, curve: 3, otherwise: 0.001, names: ['attack', 'att'], show: seconds },
  decay: { label: '衰减', hint: '从最响落到保持的电平要多久', min: 0.01, max: 4, curve: 3, otherwise: 0.05, names: ['decay', 'dec'], show: seconds },
  sustain: { label: '保持', hint: '音符按住时停在多响。0 就是一碰即收', min: 0, max: 1, curve: 1, otherwise: 0.6, names: ['sustain', 'sus'], show: short },
  release: { label: '释放', hint: '音符结束后多久消失', min: 0.01, max: 4, curve: 3, otherwise: 0.01, names: ['release', 'rel'], show: seconds },
  lpf: { label: '低通', hint: '只留下这个频率以下的声音，越小越暗', min: 40, max: 20000, curve: 'log', otherwise: 20000, names: ['lpf', 'cutoff', 'ctf', 'lp'], show: hertz },
  lpq: { label: '共振', hint: '低通频率附近有多尖', min: 0, max: 25, curve: 2, otherwise: 1, names: ['lpq', 'resonance'], show: short },
  hpf: { label: '高通', hint: '只留下这个频率以上的声音，越大越薄', min: 20, max: 12000, curve: 'log', otherwise: 20, names: ['hpf', 'hcutoff', 'hp'], show: hertz },
  distort: { label: '失真', hint: '越大越脏，也会变响', min: 0, max: 4, curve: 1, otherwise: 0, names: ['distort', 'dist'], show: short },
  crush: { label: '位深', hint: '越小越粗糙，16 就是没有', min: 1, max: 16, curve: 1, otherwise: 16, names: ['crush'], show: (v) => `${short(v)} 位` },
  room: { label: '混响', hint: '送多少声音进混响', min: 0, max: 1, curve: 1, otherwise: 0, names: ['room'], show: short },
  delay: { label: '延迟', hint: '送多少声音进回声', min: 0, max: 1, curve: 1, otherwise: 0, names: ['delay'], show: short },
  gain: { label: '音量', hint: '这个声音自己的音量', min: 0, max: 2, curve: 2, otherwise: 0.8, names: ['gain'], show: short },
  pan: { label: '声像', hint: '0 在最左，0.5 在正中，1 在最右', min: 0, max: 1, curve: 1, otherwise: 0.5, names: ['pan'], show: short },
}

export const GROUPS: { label: string; knobs: KnobName[] }[] = [
  { label: '包络', knobs: ['attack', 'decay', 'sustain', 'release'] },
  { label: '滤波', knobs: ['lpf', 'lpq', 'hpf'] },
  { label: '失真', knobs: ['distort', 'crush'] },
  { label: '空间', knobs: ['room', 'delay'] },
  { label: '输出', knobs: ['gain', 'pan'] },
]

/** The other methods that set some of the same values. */
const ALSO: Record<string, KnobName[]> = {
  adsr: ['attack', 'decay', 'sustain', 'release'],
  ad: ['attack', 'decay'],
  ar: ['attack', 'release'],
}
const OWNER = new Map<string, KnobName[]>([
  ...Object.entries(ALSO),
  ...Object.entries(KNOBS).flatMap(([knob, { names }]) => names.map((name): [string, KnobName[]] => [name, [knob as KnobName]])),
])
const ENVELOPE = ['attack', 'decay', 'sustain', 'release'] as const

export interface Span {
  from: number
  to: number
}

export type Setting =
  /** A plain number in the code, at `at`. `call` is the method with it, unless the code cannot do without it. */
  | { kind: 'set'; value: number; at: Span; call: Span | null }
  /** Not in the code. `value` is what the engine does then. */
  | { kind: 'unset'; value: number }
  /** A pattern or a calculation. A knob would destroy it, so it stays with the code. */
  | { kind: 'code'; at: Span }
  /** This sound takes no notice of it. */
  | { kind: 'none' }

/** One sound in the code: a `$:` line, a part of a stack, or the whole expression. */
export interface Voice extends Span {
  /** The name of the sound, or the label in front of the line. */
  name: string
  settings: Record<KnobName, Setting>
}

interface Call {
  name: string
  args: SyntaxNode[]
  at: Span
  /** Null for the function that everything else hangs on. */
  call: Span | null
}

/** The sounds that a block makes, in the order of the code. Null while the code cannot be read. */
export function voicesOf(code: string): Voice[] | null {
  const top = parser.parse(code).topNode
  if (hasError(top)) return null
  const constants = new Map<string, SyntaxNode>()
  const labeled: { label: string; body: SyntaxNode }[] = []
  let last: SyntaxNode | null = null
  for (const node of children(top)) {
    if (node.name === 'VariableDeclaration') {
      const parts = children(node)
      parts.forEach((part, i) => part.name === 'VariableDefinition' && parts[i + 2] && constants.set(text(code, part), parts[i + 2]!))
    }
    if (node.name === 'LabeledStatement') {
      const body = node.lastChild!
      if (body.name === 'ExpressionStatement') labeled.push({ label: text(code, node.firstChild!), body: body.firstChild! })
    }
    if (node.name === 'ExpressionStatement') last = node.firstChild
  }
  const heard = labeled.filter(({ label }) => !/^_|_$/.test(label))
  const lines = labeled.length > 0 ? heard : last ? [{ label: '$', body: last }] : []
  return lines.flatMap(({ label, body }) => {
    const voices = split(code, body, constants, [])
    return label === '$' ? voices : voices.map((voice) => ({ ...voice, name: voices.length > 1 ? `${label} ${voice.name}` : label }))
  })
}

/** The calls in a chain, the last one first: that is the order in which they win. */
function chainOf(code: string, body: SyntaxNode, constants: Map<string, SyntaxNode>): { calls: Call[]; root: string | null } {
  const calls: Call[] = []
  const seen = new Set<string>()
  let root: string | null = null
  let node: SyntaxNode | null = body
  while (node) {
    if (node.name === 'ParenthesizedExpression') node = children(node)[1] ?? null
    else if (node.name === 'MemberExpression') node = node.firstChild
    else if (node.name === 'VariableName') {
      root = text(code, node)
      node = seen.has(root) ? null : (constants.get(root) ?? null)
      seen.add(root)
    } else if (node.name === 'CallExpression') {
      const callee: SyntaxNode = node.firstChild!
      const list = node.lastChild!
      const args = children(list).filter((n) => !/^[(),]$/.test(n.name) && !/Comment$/.test(n.name))
      const at = { from: list.from + 1, to: list.to - 1 }
      const inside = callee.name === 'MemberExpression' ? callee.firstChild! : null
      const name = text(code, inside ? callee.lastChild! : callee)
      calls.push({ name, args, at, call: inside && { from: inside.to, to: node.to } })
      root = name
      node = inside
    } else node = null
  }
  return { calls, root }
}

/** `outer` are the calls on the stack around this, which win over the ones inside. */
function split(code: string, body: SyntaxNode, constants: Map<string, SyntaxNode>, outer: Call[]): Voice[] {
  const { calls } = chainOf(code, body, constants)
  const base = calls.at(-1)
  if (base?.name === 'stack' && !base.call && base.args.length > 0)
    return base.args.flatMap((arg) => split(code, arg, constants, [...outer, ...calls.slice(0, -1)]))
  const sounds = soundsIn(code, calls)
  const settings = {} as Voice['settings']
  for (const knob of Object.keys(KNOBS) as KnobName[]) {
    const mine = (call: Call) => OWNER.get(call.name)?.includes(knob) ?? false
    const above = outer.find(mine)
    const call = calls.find(mine)
    settings[knob] = above ? { kind: 'code', at: above.at } : call ? settingOf(code, call) : { kind: 'unset', value: KNOBS[knob].otherwise }
  }
  const drum = sounds.length > 0 && sounds.every((s) => s === 'sbd')
  if (drum) {
    // The synthetic kick has an envelope of its own and only listens to the decay.
    for (const knob of ['attack', 'sustain', 'release'] as const) settings[knob] = { kind: 'none' }
    if (settings.decay.kind === 'unset') settings.decay.value = 0.5
  } else fillEnvelope(settings)
  return [{ from: body.from, to: body.to, name: sounds.join(' ') || 'triangle', settings }]
}

/** The engine has one envelope for code that says nothing, and another as soon as one stage is written. */
function fillEnvelope(settings: Voice['settings']) {
  const written = (knob: (typeof ENVELOPE)[number]) => settings[knob].kind !== 'unset'
  if (!ENVELOPE.some(written)) return
  const otherwise = { attack: 0.001, decay: 0.001, sustain: written('decay') ? 0.001 : 1, release: 0.01 }
  for (const knob of ENVELOPE) if (!written(knob)) settings[knob] = { kind: 'unset', value: otherwise[knob] }
}

function settingOf(code: string, { name, args, at, call }: Call): Setting {
  const value = args.length === 1 && !(name in ALSO) ? numberOf(code, args[0]!) : null
  return value === null ? { kind: 'code', at } : { kind: 'set', value, at: { from: args[0]!.from, to: args[0]!.to }, call }
}

function numberOf(code: string, node: SyntaxNode): number | null {
  const isNumber = node.name === 'Number' || (node.name === 'UnaryExpression' && node.lastChild!.name === 'Number')
  const value = Number(text(code, node).replaceAll('_', ''))
  return isNumber && Number.isFinite(value) ? value : null
}

function soundsIn(code: string, calls: Call[]): string[] {
  const call = calls.find(({ name }) => name === 's' || name === 'sound')
  const arg = call?.args[0]
  if (!arg || !/String$/.test(arg.name)) return []
  return [...new Set(text(code, arg).slice(1, -1).match(/[a-z]\w*/gi) ?? [])]
}

const text = (code: string, { from, to }: Span) => code.slice(from, to)

function children(node: SyntaxNode): SyntaxNode[] {
  const list: SyntaxNode[] = []
  for (let child = node.firstChild; child; child = child.nextSibling) list.push(child)
  return list
}

function hasError(top: SyntaxNode): boolean {
  let found = false
  top.cursor().iterate((node) => {
    found ||= node.type.isError
  })
  return found
}

/** Reads code that is nothing but numbers set on `root`. Throws what the user has to know. */
export function numbersOn(code: string, root: string, allowed: KnobName[]): Partial<Record<KnobName, number>> {
  const example = `${root}.${KNOBS[allowed[0]!].names[0]}(800)`
  const top = parser.parse(code).topNode
  const body = children(top).filter((n) => !/Comment$/.test(n.name))
  if (hasError(top)) throw new Error(`这里还没有写完，例如 ${example}`)
  const chain = body.length === 1 && body[0]!.name === 'ExpressionStatement' ? chainOf(code, body[0]!.firstChild!, new Map()) : null
  if (chain?.root !== root) throw new Error(`要以 ${root} 开头，例如 ${example}`)
  const values: Partial<Record<KnobName, number>> = {}
  for (const { name, args } of chain.calls) {
    const knob = allowed.find((k) => KNOBS[k].names.includes(name))
    if (!knob) throw new Error(`这里没有 .${name}()。能用的有 ${allowed.join('、')}`)
    const value = args.length === 1 ? numberOf(code, args[0]!) : null
    if (value === null) throw new Error(`.${name}() 里要写一个数字`)
    values[knob] ??= Math.min(KNOBS[knob].max, Math.max(KNOBS[knob].min, value))
  }
  return values
}

// Changing the code

/** Writes one value into the code of one voice. Values that belong to the code stay as they are. */
export function setKnob(code: string, voice: number, knob: KnobName, value: number): string {
  const before = voicesOf(code)?.[voice]
  if (!before) return code
  const next = write(code, before, knob, value)
  if (!(ENVELOPE as readonly string[]).includes(knob)) return next
  // Writing one stage can change what the engine does with the others. They are written down as they were.
  return ENVELOPE.reduce((text, stage) => {
    const now = voicesOf(text)![voice]!
    const [was, is] = [before.settings[stage], now.settings[stage]]
    return stage !== knob && was.kind === 'unset' && is.kind === 'unset' && was.value !== is.value ? write(text, now, stage, was.value) : text
  }, next)
}

function write(code: string, { settings, to }: Voice, knob: KnobName, value: number): string {
  const setting = settings[knob]
  if (setting.kind === 'code' || setting.kind === 'none') return code
  if (setting.kind === 'unset') return `${code.slice(0, to)}.${KNOBS[knob].names[0]}(${plain(value)})${code.slice(to)}`
  const old = code.slice(setting.at.from, setting.at.to)
  // Some people write .5 and some 0.5.
  const number = old.startsWith('.') ? plain(value).replace(/^0\./, '.') : plain(value)
  return code.slice(0, setting.at.from) + number + code.slice(setting.at.to)
}

/** Takes a value out of the code, so that the engine decides again. */
export function clearKnob(code: string, voice: number, knob: KnobName): string {
  const setting = voicesOf(code)?.[voice]?.settings[knob]
  if (setting?.kind !== 'set' || !setting.call) return code
  return code.slice(0, setting.call.from) + code.slice(setting.call.to)
}

const plain = (value: number) => String(Number(value.toPrecision(3)))

// The way of a knob, from 0 to 1

export function placeOf(knob: KnobName, value: number): number {
  const { min, max, curve } = KNOBS[knob]
  const inside = Math.min(max, Math.max(min, value))
  if (curve === 'log') return Math.log(inside / min) / Math.log(max / min)
  return ((inside - min) / (max - min)) ** (1 / curve)
}

export function valueAt(knob: KnobName, place: number): number {
  const { min, max, curve } = KNOBS[knob]
  const inside = Math.min(1, Math.max(0, place))
  const value = curve === 'log' ? min * (max / min) ** inside : min + (max - min) * inside ** curve
  return Number(value.toPrecision(3))
}

// Many voices at once

export interface Part {
  /** The key of the code in `codes`. */
  id: string
  voice: number
}

/**
 * Turns the same knob on many voices. Each moves by the same way from where it was,
 * so that differences between them survive, as with several selected clips in other music software.
 */
export function turnAll(codes: Record<string, string>, parts: Part[], knob: KnobName, by: number): Record<string, string> {
  const next = { ...codes }
  for (const { id, voice } of parts) {
    const setting = voicesOf(codes[id]!)?.[voice]?.settings[knob]
    if (setting?.kind !== 'set' && setting?.kind !== 'unset') continue
    next[id] = setKnob(next[id]!, voice, knob, valueAt(knob, placeOf(knob, setting.value) + by))
  }
  return next
}

export const clearAll = (codes: Record<string, string>, parts: Part[], knob: KnobName) =>
  parts.reduce((next, { id, voice }) => ({ ...next, [id]: clearKnob(next[id]!, voice, knob) }), { ...codes })
