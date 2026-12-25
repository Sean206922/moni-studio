import type { CSSProperties } from 'react'
import { faderOf, gainAt, inDb } from './level'

interface Props {
  label: string
  hint: string
  min: number
  value: number
  readout: string
  onChange: (value: number) => void
  onReset: () => void
}

export function Slider({ label, hint, min, value, readout, onChange, onReset }: Props) {
  const middle = min < 0 ? 50 : 0
  const at = ((value - min) / (1 - min)) * 100
  return (
    <label className="slider" data-hint={hint}>
      {label}
      <input
        type="range"
        min={min}
        max={1}
        step={min < 0 ? 0.01 : 0.005}
        value={value}
        aria-valuetext={readout}
        style={{ '--from': `${Math.min(middle, at)}%`, '--to': `${Math.max(middle, at)}%` } as CSSProperties}
        onChange={(e) => onChange(Number(e.target.value))}
        onDoubleClick={onReset}
      />
      <output>{readout}</output>
    </label>
  )
}

export const Fader = ({ volume, onChange }: { volume: number; onChange: (volume: number) => void }) => (
  <Slider
    label="音量"
    hint="音量　双击复位"
    min={0}
    value={faderOf(volume)}
    readout={`${inDb(volume)} dB`}
    onChange={(fader) => onChange(gainAt(fader))}
    onReset={() => onChange(1)}
  />
)
