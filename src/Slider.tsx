import type { CSSProperties } from 'react'
import { faderOf, gainAt, inDb } from './level'
import { t } from '../shared/text'

interface Props {
  label: string
  hint: string
  min: number
  value: number
  readout: string
  /** The automation has taken over. */
  isRidden?: boolean
  onChange: (value: number) => void
  onReset: () => void
}

export function Slider({ label, hint, min, value, readout, isRidden, onChange, onReset }: Props) {
  const middle = min < 0 ? 50 : 0
  const at = ((value - min) / (1 - min)) * 100
  return (
    <label className={isRidden ? 'slider ridden' : 'slider'} data-hint={isRidden ? t('{0}由自动化控制　A', label) : hint}>
      {label}
      <input
        type="range"
        min={min}
        max={1}
        step={min < 0 ? 0.01 : 0.005}
        value={value}
        disabled={isRidden}
        aria-valuetext={readout}
        style={{ '--from': `${Math.min(middle, at)}%`, '--to': `${Math.max(middle, at)}%` } as CSSProperties}
        onChange={(e) => onChange(Number(e.target.value))}
        onDoubleClick={onReset}
      />
      <output>{isRidden ? t('自动') : readout}</output>
    </label>
  )
}

export const Fader = ({ volume, isRidden, onChange }: { volume: number; isRidden?: boolean; onChange: (volume: number) => void }) => (
  <Slider
    label={t('音量')}
    hint={t('音量　双击复位')}
    min={0}
    value={faderOf(volume)}
    readout={`${inDb(volume)} dB`}
    isRidden={isRidden}
    onChange={(fader) => onChange(gainAt(fader))}
    onReset={() => onChange(1)}
  />
)
