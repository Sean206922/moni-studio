import { ChevronDown, ChevronRight, PanelRightClose, SlidersVertical } from 'lucide-react'
import { useState, type ReactNode } from 'react'
import { Cap, Dial } from './Dial'
import { BLOCK_GROUPS, GROUPS, KNOBS, placeOf, voicesOf, type KnobName, type Part, type Span, type Voice } from './knobs'
import { CompressorView, EnvelopeView, EqualizerView, FilterView } from './KnobViews'
import type { Session } from './session'
import type { Automation } from '../shared/song'
import { isRidden, type Ride } from './automation'
import { listed, t, type Words } from '../shared/text'

const VIEWS: Record<string, (props: { voices: Pick<Voice, 'settings'>[] }) => ReactNode> = {
  包络: EnvelopeView,
  滤波: FilterView,
  均衡: EqualizerView,
  压缩: CompressorView,
}

interface Props {
  session: Session
  /** Whose code the knobs are for: blocks, or the effects of a track. */
  ids: string[]
  /** The devices to show, and which of their knobs make sense here. */
  groups?: Words[]
  only?: KnobName[]
  /** The automation of the track, or of the master. */
  automation?: { owner: string; rides: Ride[]; lanes?: Automation }
  /** More for a device, by its name. */
  extras?: Record<string, ReactNode>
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
    <button className="rack-bar" aria-expanded={false} data-hint={t('展开旋钮　B')} onClick={() => session.showPanel('knobs', true)}>
      <SlidersVertical size={14} />
      <span>{t('旋钮')}</span>
    </button>
  )
}

/** The usual controls of a synth, for code. They stand beside it and always say what it says. */
function Rack({ session, ids, groups: wanted = BLOCK_GROUPS, only, automation, extras, voice = null, onVoice, onShow }: Props) {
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
  const groups = GROUPS.filter(({ label }) => wanted.includes(label)).map(({ label, knobs }) => ({ label, knobs: knobs.filter((knob) => !only || only.includes(knob)) }))

  const { folded } = session.state.panels
  const fold = (label: string) =>
    session.setPanels({ folded: folded.includes(label) ? folded.filter((other) => other !== label) : [...folded, label] })
  return (
    <div className="knobs" role="group" aria-label={t('旋钮')}>
      <div className="rack-top">
        <div className="chips" role="group" aria-label={t('声音')} hidden={chips.length < 2}>
          <button aria-pressed={shown.length === sounds.length} data-hint={t('全部声音')} onClick={() => (isOne ? onVoice?.(null) : setName(null))}>
            {t('全部')}
          </button>
          {chips.map(({ key, label, on, pick }) => (
            <button key={key} aria-pressed={on} data-hint={t('只调整 {0}', label)} onClick={pick}>
              {label}
            </button>
          ))}
        </div>
        <button className="icon push" aria-label={t('收起旋钮')} data-hint={t('收起旋钮　B')} onClick={() => session.showPanel('knobs', false)}>
          <PanelRightClose size={14} />
        </button>
      </div>
      {sounds.length === 0 ? (
        <p className="no-knobs">{broken.length > 0 ? t('代码有语法错误') : t('没有声音')}</p>
      ) : (
        <div className="devices">
          {groups.map(({ label, knobs }) => {
            const title = t(label)
            const isOpen = !folded.includes(label)
            const isUsed = shown.some(({ settings }) => knobs.some((knob) => settings[knob].kind === 'set' || settings[knob].kind === 'code'))
            const Icon = isOpen ? ChevronDown : ChevronRight
            const View = VIEWS[label]
            return (
              <section key={label} className="device" aria-label={title}>
                <button className="device-title" aria-expanded={isOpen} data-hint={isOpen ? t('收起{0}', title) : t('展开{0}', title)} onClick={() => fold(label)}>
                  <i className={isUsed ? 'lamp on' : 'lamp'} />
                  {title}
                  <Icon size={12} />
                </button>
                {isOpen && View && <View voices={shown} />}
                {isOpen && extras?.[label]}
                {isOpen && (
                  <div className="device-knobs">
                    {knobs.map((knob) => (
                      <KnobView key={knob} session={session} knob={knob} sounds={shown} onShow={onShow} automation={automation} />
                    ))}
                  </div>
                )}
              </section>
            )
          })}
        </div>
      )}
      {broken.length > 0 && sounds.length > 0 && <small>{t('{0} 有语法错误', listed(broken))}</small>}
    </div>
  )
}

const numbered = (sounds: Sound[], sound: Sound) => {
  const same = sounds.filter((s) => s.name === sound.name)
  return same.length > 1 ? `${sound.name} ${same.indexOf(sound) + 1}` : sound.name
}

function KnobView({ session, knob, sounds, onShow, automation }: { session: Session; knob: KnobName; sounds: Sound[] } & Pick<Props, 'onShow' | 'automation'>) {
  const { label, hint, show, otherwise } = KNOBS[knob]
  const showRide = automation?.rides.includes(knob) ? () => session.showRide(automation.owner, knob) : undefined
  if (isRidden(automation?.lanes, knob))
    return (
      <div className="knob off">
        <button className="dial" aria-label={t('{0}：自动化', label)} data-hint={t('{0}由自动化控制　点击显示', label)} onClick={showRide}>
          <Cap place={null} />
        </button>
        <span>{label}</span>
        <output>{t('自动')}</output>
      </div>
    )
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
          aria-label={t('{0}：由代码控制', label)}
          data-hint={first ? t('{0}由代码控制{1}', label, onShow ? t('　点击定位') : '') : t('此声音没有{0}', label)}
          onClick={() => first?.kind === 'code' && onShow?.(first.at)}
        >
          <Cap place={null} />
        </button>
        <span>{label}</span>
        <output>{first ? t('代码') : '–'}</output>
      </div>
    )
  }

  const [low, high] = [Math.min(...values), Math.max(...values)]
  const places = [placeOf(knob, low), placeOf(knob, high)] as const
  const middle = values.reduce((sum, v) => sum + placeOf(knob, v), 0) / values.length
  const readout = low === high ? show(low) : `${brief(low)}–${brief(high)}`
  const parts = sounds.map(({ id, voice }) => ({ id, voice }))
  const kept = byCode.length > 0 ? t('　{0} 个由代码控制', byCode.length) : ''
  return (
    <Dial
      label={label}
      hint={t('{0}　Shift 微调　双击复位{1}{2}', hint, showRide ? t('　右键 自动化') : '', kept)}
      onMenu={showRide}
      readout={readout}
      place={middle}
      lit={low === high ? ordered(placeOf(knob, isWay(knob) ? otherwise : KNOBS[knob].min), places[1]) : [...places]}
      isUnset={!isWritten}
      onHold={() => session.holdKnob(parts)}
      onTurn={(by) => session.turnKnob(parts, knob, by)}
      onLetGo={() => session.letGoOfKnob()}
      onReset={() => session.clearKnob(parts, knob)}
    />
  )
}

/** These have their neutral place in the middle or at the top. */
const WAYS: KnobName[] = ['pan', 'lpf', 'crush', 'low', 'mid', 'midf', 'high', 'compressor', 'postgain', 'limit']
const isWay = (knob: KnobName) => WAYS.includes(knob)
const ordered = (a: number, b: number): [number, number] => (a < b ? [a, b] : [b, a])
/** Two of them have to fit under one knob: `.029–1`, `520–2.2k`. */
function brief(value: number): string {
  const [size, unit] = value >= 1000 ? [value / 1000, 'k'] : [value, '']
  return String(Number(size.toPrecision(2))).replace(/^0\./, '.') + unit
}
