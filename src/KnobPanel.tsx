import { ChevronDown, ChevronRight, PanelRightClose, SlidersVertical } from 'lucide-react'
import { useRef, useState, type CSSProperties, type KeyboardEvent, type PointerEvent } from 'react'
import { GROUPS, KNOBS, placeOf, voicesOf, type KnobName, type Part, type Span, type Voice } from './knobs'
import { EnvelopeView, FilterView } from './KnobViews'
import type { Session } from './session'

const TURN = 270
/** Pixels of mouse movement for the whole way of a knob. */
const WAY = 180

interface Props {
  session: Session
  /** Whose code the knobs are for: blocks, or the effects of a track. */
  ids: string[]
  /** The knobs that make sense here. All of them if left out. */
  only?: KnobName[]
  /** The sound that the cursor is in, if there is just one code. */
  voice?: number | null
  onVoice?: (voice: number | null) => void
  /** Shows the place in the code that a knob cannot turn. */
  onShow?: (at: Span) => void
}

interface Sound extends Part {
  voice: number
  name: string
  settings: Voice['settings']
}

/** Folded away, the panel leaves a narrow bar at the same edge, like a device in Ableton Live. */
export function KnobPanel(props: Props) {
  const { session } = props
  if (session.state.panels.knobs) return <Rack {...props} />
  return (
    <button className="rack-bar" aria-expanded={false} data-hint="展开旋钮　B" onClick={() => session.showPanel('knobs', true)}>
      <SlidersVertical size={14} />
      <span>旋钮</span>
    </button>
  )
}

/** The usual controls of a synth, for code. They stand beside it and always say what it says. */
function Rack({ session, ids, only, voice = null, onVoice, onShow }: Props) {
  const [name, setName] = useState<string | null>(null)
  const isOne = ids.length === 1
  const read = ids.map((id) => ({ id, voices: voicesOf(session.codeAt(id)) }))
  const sounds: Sound[] = read.flatMap(({ id, voices }) => (voices ?? []).map((v, i) => ({ id, voice: i, name: v.name, settings: v.settings })))
  const broken = read.filter(({ voices }) => voices === null).map(({ id }) => id)

  // In one block every line has a button. Over many blocks, there is one for all sounds of the same name.
  const chips = isOne
    ? sounds.map((s) => ({ key: String(s.voice), label: numbered(sounds, s), on: voice === s.voice, pick: () => onVoice?.(s.voice) }))
    : [...new Set(sounds.map((s) => s.name))].map((n) => ({ key: n, label: n, on: name === n, pick: () => setName(n) }))
  const chosen = sounds.filter((s) => (isOne ? voice === null || s.voice === voice : name === null || s.name === name))
  const shown = chosen.length > 0 ? chosen : sounds
  const groups = GROUPS.map(({ label, knobs }) => ({ label, knobs: knobs.filter((knob) => !only || only.includes(knob)) })).filter(({ knobs }) => knobs.length > 0)

  const { folded } = session.state.panels
  const fold = (label: string) =>
    session.setPanels({ folded: folded.includes(label) ? folded.filter((other) => other !== label) : [...folded, label] })
  return (
    <div className="knobs" role="group" aria-label="旋钮">
      <div className="rack-top">
        <div className="chips" role="group" aria-label="声音" hidden={chips.length < 2}>
          <button aria-pressed={shown.length === sounds.length} data-hint="全部声音" onClick={() => (isOne ? onVoice?.(null) : setName(null))}>
            全部
          </button>
          {chips.map(({ key, label, on, pick }) => (
            <button key={key} aria-pressed={on} data-hint={`只调整 ${label}`} onClick={pick}>
              {label}
            </button>
          ))}
        </div>
        <button className="icon push" aria-label="收起旋钮" data-hint="收起旋钮　B" onClick={() => session.showPanel('knobs', false)}>
          <PanelRightClose size={14} />
        </button>
      </div>
      {sounds.length === 0 ? (
        <p className="no-knobs">{broken.length > 0 ? '代码有语法错误' : '没有声音'}</p>
      ) : (
        <div className="devices">
          {groups.map(({ label, knobs }) => {
            const isOpen = !folded.includes(label)
            const isUsed = shown.some(({ settings }) => knobs.some((knob) => settings[knob].kind === 'set' || settings[knob].kind === 'code'))
            const Icon = isOpen ? ChevronDown : ChevronRight
            return (
              <section key={label} className="device" aria-label={label}>
                <button className="device-title" aria-expanded={isOpen} data-hint={isOpen ? `收起${label}` : `展开${label}`} onClick={() => fold(label)}>
                  <i className={isUsed ? 'lamp on' : 'lamp'} />
                  {label}
                  <Icon size={12} />
                </button>
                {isOpen && label === '包络' && <EnvelopeView voices={shown} />}
                {isOpen && label === '滤波' && <FilterView voices={shown} />}
                {isOpen && (
                  <div className="device-knobs">
                    {knobs.map((knob) => (
                      <KnobView key={knob} session={session} knob={knob} sounds={shown} onShow={onShow} />
                    ))}
                  </div>
                )}
              </section>
            )
          })}
        </div>
      )}
      {broken.length > 0 && sounds.length > 0 && <small>{broken.join('、')} 有语法错误</small>}
    </div>
  )
}

const numbered = (sounds: Sound[], sound: Sound) => {
  const same = sounds.filter((s) => s.name === sound.name)
  return same.length > 1 ? `${sound.name} ${same.indexOf(sound) + 1}` : sound.name
}

function KnobView({ session, knob, sounds, onShow }: { session: Session; knob: KnobName; sounds: Sound[]; onShow?: (at: Span) => void }) {
  const { label, hint, show, otherwise } = KNOBS[knob]
  const from = useRef<{ y: number; by: number } | null>(null)
  const settings = sounds.map((s) => s.settings[knob])
  const values = settings.flatMap((s) => (s.kind === 'set' || s.kind === 'unset' ? [s.value] : []))
  const byCode = settings.filter((s) => s.kind === 'code')
  const isWritten = settings.some((s) => s.kind === 'set')

  if (values.length === 0) {
    const [first] = byCode
    return (
      <div className="knob off">
        <button
          className="dial"
          disabled={!first || !onShow}
          aria-label={`${label}：由代码控制`}
          data-hint={first ? `${label}由代码控制${onShow ? '　点击定位' : ''}` : `此声音没有${label}`}
          onClick={() => first?.kind === 'code' && onShow?.(first.at)}
        >
          <Cap place={null} />
        </button>
        <span>{label}</span>
        <output>{first ? '代码' : '–'}</output>
      </div>
    )
  }

  const [low, high] = [Math.min(...values), Math.max(...values)]
  const places = [placeOf(knob, low), placeOf(knob, high)] as const
  const middle = values.reduce((sum, v) => sum + placeOf(knob, v), 0) / values.length
  const readout = low === high ? show(low) : `${brief(low)}–${brief(high)}`
  const parts = sounds.map(({ id, voice }) => ({ id, voice }))
  const turnTo = (by: number) => {
    from.current!.by = by
    session.turnKnob(parts, knob, by)
  }
  const nudge = (by: number) => {
    session.holdKnob(parts)
    session.turnKnob(parts, knob, by)
    session.letGoOfKnob()
  }
  const letGo = () => {
    if (from.current) session.letGoOfKnob()
    from.current = null
  }
  const onKeyDown = (e: KeyboardEvent) => {
    const step = { ArrowUp: 1, ArrowRight: 1, ArrowDown: -1, ArrowLeft: -1, PageUp: 5, PageDown: -5 }[e.key]
    if (step) nudge(step * 0.02)
    else if (e.key === 'Delete' || e.key === 'Backspace') session.clearKnob(parts, knob)
    else return
    e.preventDefault()
    e.stopPropagation()
  }
  const kept = byCode.length > 0 ? `　${byCode.length} 个由代码控制` : ''
  return (
    <div className={isWritten ? 'knob' : 'knob unwritten'}>
      <div
        className="dial"
        role="slider"
        tabIndex={0}
        aria-label={label}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.round(middle * 100)}
        aria-valuetext={readout}
        data-hint={`${hint}　Shift 微调　双击复位${kept}`}
        onPointerDown={(e: PointerEvent<HTMLElement>) => {
          if (e.button !== 0) return
          e.currentTarget.setPointerCapture(e.pointerId)
          from.current = { y: e.clientY, by: 0 }
          session.holdKnob(parts)
        }}
        onPointerMove={(e) => {
          if (!from.current) return
          const { y, by } = from.current
          if (e.clientY === y) return
          from.current.y = e.clientY
          turnTo(by + ((y - e.clientY) / WAY) * (e.shiftKey ? 0.1 : 1))
        }}
        onPointerUp={letGo}
        onPointerCancel={letGo}
        onDoubleClick={() => session.clearKnob(parts, knob)}
        onKeyDown={onKeyDown}
      >
        <Cap place={middle} lit={low === high ? ordered(placeOf(knob, isWay(knob) ? otherwise : KNOBS[knob].min), places[1]) : [...places]} />
      </div>
      <span>{label}</span>
      <output>{readout}</output>
    </div>
  )
}

/** A ring that lights up as far as the value goes, and in it the cap with its mark. */
function Cap({ place, lit }: { place: number | null; lit?: [number, number] }) {
  return (
    <>
      <svg viewBox="0 0 40 40" aria-hidden>
        <path className="way" d={arc(0, 1)} />
        {lit && lit[1] - lit[0] > 0.002 && <path className="amount" d={arc(...lit)} />}
      </svg>
      <i className="cap" style={{ '--turn': `${((place ?? 0.5) - 0.5) * TURN}deg` } as CSSProperties}>
        {place !== null && <b />}
      </i>
    </>
  )
}

/** These have their neutral place in the middle or at the top. */
const isWay = (knob: KnobName) => knob === 'pan' || knob === 'lpf' || knob === 'crush'
const ordered = (a: number, b: number): [number, number] => (a < b ? [a, b] : [b, a])
/** Two of them have to fit under one knob: `.029–1`, `520–2.2k`. */
function brief(value: number): string {
  const [size, unit] = value >= 1000 ? [value / 1000, 'k'] : [value, '']
  return String(Number(size.toPrecision(2))).replace(/^0\./, '.') + unit
}

function point(place: number, radius: number) {
  const angle = ((place - 0.5) * TURN * Math.PI) / 180
  return { x2: 20 + radius * Math.sin(angle), y2: 20 - radius * Math.cos(angle) }
}

function arc(from: number, to: number): string {
  const [a, b] = [point(from, 17.5), point(to, 17.5)]
  return `M ${a.x2} ${a.y2} A 17.5 17.5 0 ${(to - from) * TURN > 180 ? 1 : 0} 1 ${b.x2} ${b.y2}`
}
