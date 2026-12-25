import { useRef } from 'react'
import { MAX_GAIN, secondsPerBar, type Clip } from '../shared/song'
import { withFades } from './arrange'
import { Dial } from './Dial'
import { inDb } from './level'
import type { Session } from './session'

/** Cubic like a fader, up to +12 dB. */
const placeOfGain = (gain: number) => Math.cbrt(gain / MAX_GAIN)
const UNITY = placeOfGain(1)

/** Lands on tenths of a dB. */
function gainAt(place: number): number {
  const gain = MAX_GAIN * Math.min(1, Math.max(0, place)) ** 3
  return gain < 0.001 ? 0 : Number(Math.min(MAX_GAIN, 10 ** (Math.round(200 * Math.log10(gain)) / 200)).toFixed(4))
}

/** What belongs to the clip and not to its code. Works on all selected clips, which keep their differences. */
export function ClipPanel({ session }: { session: Session }) {
  const held = useRef(new Map<string, Clip>())
  const clips = session.pickedClips
  const seconds = secondsPerBar(session.state.song.bpm)
  const hold = () => (held.current = new Map(session.pickedClips.map((clip) => [clip.id, clip])))
  const range = (values: number[], show: (value: number) => string) => {
    const [low, high] = [show(Math.min(...values)), show(Math.max(...values))]
    return low === high ? low : `${low}–${high}`
  }
  const gains = clips.map((clip) => clip.gain ?? 1)
  const gain = placeOfGain(Math.max(...gains))
  const fade = (side: 'fadeIn' | 'fadeOut', label: string) => {
    const lengths = clips.map((clip) => clip[side] ?? 0)
    const place = Math.sqrt(Math.max(...clips.map((clip) => (clip[side] ?? 0) / clip.bars)))
    const set = (change: (before: Clip) => number, name?: string) =>
      session.changePicked((clip) => {
        const { fadeIn, fadeOut } = withFades(clip, { ...clip, [side]: change(held.current.get(clip.id) ?? clip) })
        return { fadeIn, fadeOut }
      }, name)
    return (
      <Dial
        label={label}
        hint={`${label}　Shift 微调　双击复位`}
        readout={range(lengths, (bars) => `${(bars * seconds).toFixed(2)}`) + ' 秒'}
        place={place}
        lit={[0, place]}
        isUnset={place === 0}
        onHold={hold}
        onTurn={(by) => set((before) => before.bars * Math.min(1, Math.max(0, Math.sqrt((before[side] ?? 0) / before.bars) + by)) ** 2, side)}
        onReset={() => set(() => 0)}
      />
    )
  }
  const isReversed = clips.every((clip) => clip.reverse)
  const isOff = clips.every((clip) => clip.mute)
  return (
    <div className="clip-panel" role="group" aria-label="片段">
      <section className="device">
        <h2 className="device-title">片段</h2>
        <Dial
          label="增益"
          hint="片段增益　Shift 微调　双击复位"
          readout={`${range(gains, inDb)} dB`}
          place={gain}
          lit={gain < UNITY ? [gain, UNITY] : [UNITY, gain]}
          isUnset={gains.every((value) => value === 1)}
          onHold={hold}
          onTurn={(by) =>
            session.changePicked((clip) => {
              const next = gainAt(placeOfGain(held.current.get(clip.id)?.gain ?? 1) + by)
              return { gain: next === 1 ? undefined : next }
            }, 'gain')
          }
          onReset={() => session.changePicked(() => ({ gain: undefined }))}
        />
        <div className="switches">
          <button aria-pressed={isReversed} data-hint="倒放　R" onClick={() => session.reversePicked()}>
            倒放
          </button>
          <button aria-pressed={isOff} data-hint="停用片段　0" onClick={() => session.mutePicked()}>
            停用
          </button>
        </div>
        {fade('fadeIn', '淡入')}
        {fade('fadeOut', '淡出')}
      </section>
    </div>
  )
}
