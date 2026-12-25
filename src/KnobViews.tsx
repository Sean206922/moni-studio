import { KNOBS, placeOf, type KnobName, type Voice } from './knobs'

const WIDTH = 200
const HEIGHT = 40
const EDGE = 3
/** More curves than this are only a smear. */
const MOST = 8

type Voices = Pick<Voice, 'settings'>[]

/** A pattern has no single value. The curve then takes the engine's own and is drawn dashed. */
const valueOf = ({ settings }: Voices[number], knob: KnobName) => {
  const setting = settings[knob]
  return 'value' in setting ? setting.value : KNOBS[knob].otherwise
}
const isPartly = ({ settings }: Voices[number], knobs: KnobName[]) => knobs.some((knob) => settings[knob].kind === 'code')

/** The shape of a note in time. Each stage gets as much room as its knob is turned up. */
export function EnvelopeView({ voices }: { voices: Voices }) {
  const stages: KnobName[] = ['attack', 'decay', 'sustain', 'release']
  const heard = voices.filter(({ settings }) => settings.attack.kind !== 'none')
  return (
    <Curves
      curves={heard.map((voice) => {
        const wide = (knob: KnobName) => placeOf(knob, valueOf(voice, knob)) * WIDTH * 0.27
        const top = (level: number) => HEIGHT - EDGE - level * (HEIGHT - 2 * EDGE)
        const peak = EDGE + wide('attack')
        const held = peak + wide('decay')
        const off = held + WIDTH * 0.16
        const sustain = top(Math.min(1, valueOf(voice, 'sustain')))
        const end = off + wide('release')
        return {
          path: `M ${EDGE} ${top(0)} L ${peak} ${top(1)} Q ${peak + (held - peak) * 0.25} ${sustain} ${held} ${sustain} L ${off} ${sustain} Q ${off + (end - off) * 0.25} ${top(0)} ${end} ${top(0)}`,
          isPartly: isPartly(voice, stages),
        }
      })}
    />
  )
}

/** What the filters let through, from 20 Hz to 20 kHz. */
export function FilterView({ voices }: { voices: Voices }) {
  return (
    <Curves
      curves={voices.map((voice) => {
        const [low, peak, high] = [valueOf(voice, 'lpf'), 10 ** (valueOf(voice, 'lpq') / 20), valueOf(voice, 'hpf')]
        const points = Array.from({ length: 101 }, (_, i) => {
          const hertz = 20 * 1000 ** (i / 100)
          const through =
            (low < KNOBS.lpf.max ? past(hertz / low, peak) : 1) * (high > KNOBS.hpf.min ? past(high / hertz, 1) : 1)
          const db = Math.max(-30, Math.min(18, 20 * Math.log10(through)))
          return `${(i / 100) * WIDTH} ${(HEIGHT * (18 - db)) / 48}`
        })
        return { path: `M ${points.join(' L ')}`, isPartly: isPartly(voice, ['lpf', 'lpq', 'hpf']) }
      })}
    />
  )
}

/** The level behind a filter with two poles, `x` times beyond its frequency. */
const past = (x: number, q: number) => 1 / Math.hypot(1 - x * x, x / q)

function Curves({ curves }: { curves: { path: string; isPartly: boolean }[] }) {
  const shown = curves.slice(0, MOST)
  return (
    <svg className="screen" viewBox={`0 0 ${WIDTH} ${HEIGHT}`} preserveAspectRatio="none" aria-hidden>
      {shown.map(({ path, isPartly }, i) => (
        <g key={i} opacity={1 / Math.sqrt(shown.length)}>
          {!isPartly && <path className="under" d={`${path} L ${WIDTH} ${HEIGHT + 2} L 0 ${HEIGHT + 2} Z`} />}
          <path className="line" d={path} strokeDasharray={isPartly ? '4 3' : undefined} />
        </g>
      ))}
    </svg>
  )
}
