import type { SyntaxNode } from '@lezer/common'
import { parser } from '@lezer/javascript'
import { isSample } from '../shared/drums'
import { listed, t, type Words } from '../shared/text'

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
  // Only on tracks and on the master
  | 'low' | 'mid' | 'midf' | 'high'
  | 'compressor' | 'compressorRatio' | 'compressorAttack' | 'compressorRelease' | 'postgain'
  | 'roomsize' | 'delaysync' | 'delayfeedback'
  | 'limit'

export interface Knob {
  label: string
  hint: string
  min: number
  max: number
  /** How the way of the knob is spread over the range. A power above 1 gives small values more room. */
  curve: 'log' | number
  /** Values between these steps make no sense or are too much work. */
  step?: number
  /** What the engine does when the code says nothing. */
  otherwise: number
  /** All spellings of the method in Strudel. The first one is used for new code. */
  names: string[]
  show: (value: number) => string
}

const seconds = (v: number) => t('{0} 秒', short(v))
const hertz = (v: number) => (v >= 1000 ? `${short(v / 1000)} kHz` : `${short(v)} Hz`)
const decibels = (v: number) => `${v > 0 ? '+' : ''}${short(v)} dB`
const sixteenths = (v: number) => `${Math.round(v * 16)}/16`
const short = (v: number) => String(Number(v.toPrecision(3)))

export const KNOBS: Record<KnobName, Knob> = {
  attack: { label: t('起音'), hint: t('起音时间'), min: 0, max: 2, curve: 3, otherwise: 0.001, names: ['attack', 'att'], show: seconds },
  decay: { label: t('衰减'), hint: t('衰减时间'), min: 0.01, max: 4, curve: 3, otherwise: 0.05, names: ['decay', 'dec'], show: seconds },
  sustain: { label: t('延音'), hint: t('延音电平'), min: 0, max: 1, curve: 1, otherwise: 0.6, names: ['sustain', 'sus'], show: short },
  release: { label: t('释放'), hint: t('释放时间'), min: 0.01, max: 4, curve: 3, otherwise: 0.01, names: ['release', 'rel'], show: seconds },
  lpf: { label: t('低通'), hint: t('低通截止频率'), min: 40, max: 20000, curve: 'log', otherwise: 20000, names: ['lpf', 'cutoff', 'ctf', 'lp'], show: hertz },
  lpq: { label: t('共振'), hint: t('低通共振'), min: 0, max: 25, curve: 2, otherwise: 1, names: ['lpq', 'resonance'], show: short },
  hpf: { label: t('高通'), hint: t('高通截止频率'), min: 20, max: 12000, curve: 'log', otherwise: 20, names: ['hpf', 'hcutoff', 'hp'], show: hertz },
  distort: { label: t('失真'), hint: t('失真量'), min: 0, max: 4, curve: 1, otherwise: 0, names: ['distort', 'dist'], show: short },
  crush: { label: t('位深'), hint: t('位深　16 为关闭'), min: 1, max: 16, curve: 1, otherwise: 16, names: ['crush'], show: (v) => t('{0} 位', short(v)) },
  room: { label: t('混响'), hint: t('混响发送'), min: 0, max: 1, curve: 1, otherwise: 0, names: ['room'], show: short },
  delay: { label: t('延迟'), hint: t('延迟发送'), min: 0, max: 1, curve: 1, otherwise: 0, names: ['delay'], show: short },
  gain: { label: t('音量'), hint: t('声音的音量'), min: 0, max: 2, curve: 2, otherwise: 0.8, names: ['gain'], show: short },
  pan: { label: t('声像'), hint: t('声像　0.5 居中'), min: 0, max: 1, curve: 1, otherwise: 0.5, names: ['pan'], show: short },
  low: { label: t('低频'), hint: t('低频增益　120 Hz 以下'), min: -18, max: 18, curve: 1, otherwise: 0, names: ['low'], show: decibels },
  mid: { label: t('中频'), hint: t('中频增益'), min: -18, max: 18, curve: 1, otherwise: 0, names: ['mid'], show: decibels },
  midf: { label: t('中频点'), hint: t('中频的中心频率'), min: 100, max: 10000, curve: 'log', otherwise: 1000, names: ['midf'], show: hertz },
  high: { label: t('高频'), hint: t('高频增益　8 kHz 以上'), min: -18, max: 18, curve: 1, otherwise: 0, names: ['high'], show: decibels },
  compressor: { label: t('阈值'), hint: t('压缩阈值'), min: -60, max: 0, curve: 1, otherwise: 0, names: ['compressor'], show: decibels },
  compressorRatio: { label: t('比率'), hint: t('压缩比率'), min: 1, max: 20, curve: 2, otherwise: 4, names: ['compressorRatio'], show: (v) => `${short(v)}:1` },
  compressorAttack: { label: t('起始'), hint: t('压缩起始时间'), min: 0, max: 0.2, curve: 3, otherwise: 0.005, names: ['compressorAttack'], show: seconds },
  compressorRelease: { label: t('恢复'), hint: t('压缩恢复时间'), min: 0.01, max: 1, curve: 2, otherwise: 0.1, names: ['compressorRelease'], show: seconds },
  postgain: { label: t('补偿'), hint: t('压缩后的增益'), min: 0.25, max: 4, curve: 'log', otherwise: 1, names: ['postgain'], show: (v) => decibels(Number((20 * Math.log10(v)).toFixed(1))) },
  roomsize: { label: t('混响长度'), hint: t('混响长度'), min: 0.5, max: 8, curve: 1, step: 0.5, otherwise: 2, names: ['roomsize', 'size'], show: seconds },
  delaysync: { label: t('延迟时间'), hint: t('延迟时间　以小节为单位'), min: 1 / 16, max: 0.5, curve: 1, step: 1 / 16, otherwise: 3 / 16, names: ['delaysync'], show: sixteenths },
  delayfeedback: { label: t('反馈'), hint: t('延迟反馈'), min: 0, max: 0.9, curve: 1, otherwise: 0.5, names: ['delayfeedback', 'delayfb'], show: short },
  limit: { label: t('上限'), hint: t('限制器上限　0 为不留余量'), min: -12, max: 0, curve: 1, otherwise: 0, names: ['limit'], show: decibels },
}

/** In the order of the sound. */
export const GROUPS: { label: Words; knobs: KnobName[] }[] = [
  { label: '包络', knobs: ['attack', 'decay', 'sustain', 'release'] },
  { label: '滤波', knobs: ['lpf', 'lpq', 'hpf'] },
  { label: '均衡', knobs: ['low', 'mid', 'midf', 'high'] },
  { label: '失真', knobs: ['distort', 'crush'] },
  { label: '压缩', knobs: ['compressor', 'compressorRatio', 'compressorAttack', 'compressorRelease', 'postgain'] },
  { label: '空间', knobs: ['room', 'delay'] },
  { label: '混响', knobs: ['room', 'roomsize'] },
  { label: '延迟', knobs: ['delay', 'delaysync', 'delayfeedback'] },
  { label: '限制', knobs: ['limit'] },
  { label: '输出', knobs: ['gain', 'pan'] },
]

/** The groups for the sounds in a block. */
export const BLOCK_GROUPS: Words[] = ['包络', '滤波', '失真', '空间', '输出']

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
  /** The pattern that decides what is played when. Null if a calculation has a say in it. */
  pattern: { kind: 'notes' | 'steps'; text: string; at: Span } | null
  /** Null if there is none. Its text is null if it is a calculation. */
  velocity: { text: string | null; isNumber: boolean; at: Span; call: Span } | null
}

/** Methods that change how something sounds, but not when. The knobs' own ones come on top. */
const STILL = new Set(
  `s sound bank n orbit velocity postgain clip legato cut speed begin end loop loopBegin loopEnd unit unison spread detune vib vibmod
  penv pattack pdecay psustain prelease pcurve panchor fm fmh fmattack fmdecay fmsustain fmrelease fmenv fmwave noise
  lpenv lpattack lpa lpdecay lpd lpsustain lps lprelease lpr hpenv hpattack hpa hpdecay hpd hpsustain hps hprelease hpr hpq hresonance
  bpf bandf bp bpq bandq bpenv bpattack bpa bpdecay bpd bpsustain bps bprelease bpr ftype vowel shape coarse distorttype
  phaser phaserdepth phasercenter phasersweep tremolo tremolosync tremolodepth tremoloskew tremolophase tremoloshape
  roomsize size roomfade roomlp roomdim delaytime delayt delayfeedback delayfb delaysync dry iresponse
  duckorbit duckattack duckdepth duckonset swing swingBy color`.split(/\s+/),
)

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
  } else fillEnvelope(settings, sounds.length > 0 && sounds.every(isSample))
  return [{ from: body.from, to: body.to, name: sounds.join(' ') || 'triangle', settings, pattern: patternOf(code, calls, outer), velocity: velocityOf(code, [...outer, ...calls]) }]
}

function patternOf(code: string, calls: Call[], outer: Call[]): Voice['pattern'] {
  const base = calls.at(-1)
  if (!base || base.call) return null
  const kind = base.name === 'note' ? 'notes' : base.name === 's' || base.name === 'sound' ? 'steps' : null
  const isStill = ({ name }: Call) => STILL.has(name) || OWNER.has(name)
  if (!kind || ![...outer, ...calls.slice(0, -1)].every(isStill)) return null
  const at = base.args.length === 1 ? insideOf(code, base.args[0]!) : null
  return at && { kind, at, text: code.slice(at.from, at.to) }
}

function velocityOf(code: string, calls: Call[]): Voice['velocity'] {
  const call = calls.find(({ name }) => name === 'velocity')
  if (!call) return null
  const [arg] = call.args
  const at = arg && insideOf(code, arg)
  const isNumber = !!arg && numberOf(code, arg) !== null
  const span = at ?? call.at
  return { text: at || isNumber ? code.slice(span.from, span.to) : null, isNumber, at: span, call: call.call ?? call.at }
}

/** What stands between the quotes that make a pattern. Single quotes make plain text. */
function insideOf(code: string, node: SyntaxNode): Span | null {
  const whole = text(code, node)
  const isPattern = (node.name === 'String' && whole.startsWith('"')) || (node.name === 'TemplateString' && !whole.includes('${'))
  return isPattern ? { from: node.from + 1, to: node.to - 1 } : null
}

/** Where a new sound can be added: the last sound, and whether the sounds have labels like `$:`. */
export function parts(code: string): { last: Span | null; isLabeled: boolean } {
  const nodes = children(parser.parse(code).topNode)
  const labeled = nodes.findLast((n) => n.name === 'LabeledStatement')
  const last = labeled ?? nodes.findLast((n) => n.name === 'ExpressionStatement')
  return { last: last ? { from: last.from, to: last.to } : null, isLabeled: !!labeled }
}

/** The engine has one envelope for code that says nothing, and another as soon as one stage is written. Samples always get the second one. */
function fillEnvelope(settings: Voice['settings'], isSampled: boolean) {
  const written = (knob: (typeof ENVELOPE)[number]) => settings[knob].kind !== 'unset'
  if (!isSampled && !ENVELOPE.some(written)) return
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

/** One call on `root`, with what stands between its brackets: nothing, a number, or a text in quotes. */
export interface PlainCall {
  name: string
  value: null | number | string
  /** What stands between the brackets. */
  at: Span
  /** From the dot to the closing bracket. */
  call: Span
}

/** Reads code that only calls methods on `root`, in the order in which it is written. Throws what the user has to know. */
export function callsOn(code: string, root: string, example: string): PlainCall[] {
  const top = parser.parse(code).topNode
  const body = statementsOf(top)
  if (hasError(top)) throw new Error(t('这里还没有写完，例如 {0}', example))
  const chain = body.length === 1 && body[0]!.name === 'ExpressionStatement' ? chainOf(code, body[0]!.firstChild!, new Map()) : null
  if (chain?.root !== root) throw new Error(t('要以 {0} 开头，例如 {1}', root, example))
  return chain.calls.toReversed().map(({ name, args, at, call }) => {
    const [arg] = args
    const quoted = arg?.name === 'String' ? unquoted(text(code, arg)) : null
    const value = arg ? (quoted ?? numberOf(code, arg)) : null
    if (!call || args.length > 1 || (arg && value === null)) throw new Error(t('.{0}() 里只能写一个数字，或一段引号里的文字', name))
    return { name, value, at, call }
  })
}

const statementsOf = (top: SyntaxNode) => children(top).filter((n) => !/Comment$/.test(n.name))

/** Hangs one more call on the end of a chain, in front of what is written behind it. */
export function withCall(code: string, call: string): string {
  const chain = statementsOf(parser.parse(code).topNode)[0]?.firstChild
  const end = chain?.to ?? code.length
  return code.slice(0, end) + call + code.slice(end)
}

const unquoted = (quoted: string) => quoted.slice(1, -1).replace(/\\(.)/g, '$1')

/** Reads code that is nothing but numbers set on `root`. */
export function numbersOn(code: string, root: string, allowed: KnobName[]): Partial<Record<KnobName, number>> {
  const values: Partial<Record<KnobName, number>> = {}
  // Of two that set the same, the last one wins.
  for (const { name, value } of callsOn(code, root, `${root}.${KNOBS[allowed[0]!].names[0]}(800)`)) {
    const knob = knobCalled(name, allowed)
    if (!knob) throw new Error(t('这里没有 .{0}()。能用的有 {1}', name, listed(allowed)))
    if (typeof value !== 'number') throw new Error(t('.{0}() 里要写一个数字', name))
    values[knob] = Math.min(KNOBS[knob].max, Math.max(KNOBS[knob].min, value))
  }
  return values
}

export const knobCalled = (name: string, allowed: KnobName[]) => allowed.find((k) => KNOBS[k].names.includes(name))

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
  if (setting.kind === 'unset') return `${code.slice(0, to)}.${KNOBS[knob].names[0]}(${plain(knob, value)})${code.slice(to)}`
  const old = code.slice(setting.at.from, setting.at.to)
  // Some people write .5 and some 0.5.
  const number = old.startsWith('.') ? plain(knob, value).replace(/^0\./, '.') : plain(knob, value)
  return code.slice(0, setting.at.from) + number + code.slice(setting.at.to)
}

/** Takes a value out of the code, so that the engine decides again. */
export function clearKnob(code: string, voice: number, knob: KnobName): string {
  const setting = voicesOf(code)?.[voice]?.settings[knob]
  if (setting?.kind !== 'set' || !setting.call) return code
  return code.slice(0, setting.call.from) + code.slice(setting.call.to)
}

const plain = (knob: KnobName, value: number) => String(Number(value.toPrecision(KNOBS[knob].step ? 6 : 3)))

// The way of a knob, from 0 to 1

export function placeOf(knob: KnobName, value: number): number {
  const { min, max, curve } = KNOBS[knob]
  const inside = Math.min(max, Math.max(min, value))
  if (curve === 'log') return Math.log(inside / min) / Math.log(max / min)
  return ((inside - min) / (max - min)) ** (1 / curve)
}

export function valueAt(knob: KnobName, place: number): number {
  const { min, max, curve, step } = KNOBS[knob]
  const inside = Math.min(1, Math.max(0, place))
  const value = curve === 'log' ? min * (max / min) ** inside : min + (max - min) * inside ** curve
  if (step) return Math.round(value / step) * step
  // Decibels are counted from the middle, where more digits would only be noise.
  return min < 0 ? Number(value.toFixed(1)) : Number(value.toPrecision(3))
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
