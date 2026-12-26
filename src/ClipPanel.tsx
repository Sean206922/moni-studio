import { useRef } from 'react'
import { blockIdOf, MAX_GAIN, MAX_PITCH, secondsPerBar, type Clip } from '../shared/song'
import { withFades } from './arrange'
import { showPitch } from './ClipView'
import { Dial } from './Dial'
import { inDb } from './level'
import type { Session } from './session'
import { t } from '../shared/text'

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
        hint={t('{0}　Shift 微调　双击复位', label)}
        readout={range(lengths, (bars) => `${(bars * seconds).toFixed(2)}`) + t(' 秒')}
        place={place}
        lit={[0, place]}
        isUnset={place === 0}
        onHold={hold}
        onTurn={(by) => set((before) => before.bars * Math.min(1, Math.max(0, Math.sqrt((before[side] ?? 0) / before.bars) + by)) ** 2, side)}
        onReset={() => set(() => 0)}
      />
    )
  }
  const outside = clips.filter((clip) => !blockIdOf(clip.src))
  const changeAudio = (change: (clip: Clip) => Partial<Clip>, name?: string) => session.changePicked((clip) => (blockIdOf(clip.src) ? {} : change(clip)), name)
  /** Whole semitones and the cents on top have a knob each. */
  const turnPitch = (change: (semitones: number, cents: number) => number, name: string) =>
    changeAudio((clip) => {
      const { pitch = 0 } = held.current.get(clip.id) ?? clip
      const semitones = Math.round(pitch)
      const next = Math.min(MAX_PITCH, Math.max(-MAX_PITCH, change(semitones, Math.round((pitch - semitones) * 100))))
      return { pitch: Number(next.toFixed(2)) || undefined }
    }, name)
  const pitches = outside.map((clip) => clip.pitch ?? 0)
  const semitones = pitches.map(Math.round)
  const cents = pitches.map((pitch) => Math.round((pitch - Math.round(pitch)) * 100))
  const pitchDial = (label: string, name: string, values: number[], most: number, unit: string, change: (by: number, semitones: number, cents: number) => number) => {
    const place = (values[0]! / most + 1) / 2
    return (
      <Dial
        label={label}
        hint={t('{0}　Shift 微调　双击复位', label)}
        readout={`${range(values, showPitch)} ${unit}`}
        place={place}
        lit={place < 0.5 ? [place, 0.5] : [0.5, place]}
        isUnset={values.every((value) => value === 0)}
        onHold={hold}
        onTurn={(by) => turnPitch((s, c) => change(Math.round(by * 2 * most), s, c), name)}
        onReset={() => {
          hold()
          turnPitch((s, c) => (name === 'pitch' ? c / 100 : s), `${name} reset`)
        }}
      />
    )
  }
  const keepsColor = outside.every((clip) => clip.formant)
  const isReversed = clips.every((clip) => clip.reverse)
  const isOff = clips.every((clip) => clip.mute)
  return (
    <div className="clip-panel" role="group" aria-label={t('片段')}>
      <section className="device">
        <h2 className="device-title">{t('片段')}</h2>
        <Dial
          label={t('增益')}
          hint={t('片段增益　Shift 微调　双击复位')}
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
          <button aria-pressed={isReversed} data-hint={t('倒放　R')} onClick={() => session.reversePicked()}>
            {t('倒放')}
          </button>
          <button aria-pressed={isOff} data-hint={t('停用片段　0')} onClick={() => session.mutePicked()}>
            {t('停用')}
          </button>
        </div>
        {fade('fadeIn', t('淡入'))}
        {fade('fadeOut', t('淡出'))}
      </section>
      {outside.length > 0 && (
        <section className="device">
          <h2 className="device-title">{t('变调')}</h2>
          {pitchDial(t('半音'), 'pitch', semitones, MAX_PITCH, '', (by, s, c) => Math.min(MAX_PITCH, Math.max(-MAX_PITCH, s + by)) + c / 100)}
          {pitchDial(t('音分'), 'cents', cents, 49, '', (by, s, c) => s + Math.min(49, Math.max(-49, c + by)) / 100)}
          <div className="switches">
            <button aria-pressed={keepsColor} data-hint={t('保留共振峰　变调后音色不变')} onClick={() => changeAudio(() => ({ formant: !keepsColor || undefined }))}>
              {t('共振峰')}
            </button>
          </div>
        </section>
      )}
    </div>
  )
}
