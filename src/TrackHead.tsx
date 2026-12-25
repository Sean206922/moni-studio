import type { CSSProperties, MouseEvent } from 'react'
import type { Song } from '../shared/song'
import { faderOf, gainAt, inDb, inSides } from './level'
import type { MenuState } from './Menu'
import { NameField } from './NameField'
import type { Session } from './session'
import { NO_EFFECTS } from './trackEffects'

interface Props {
  session: Session
  song: Song
  index: number
  onMenu: (menu: MenuState) => void
}

export function TrackHead({ session, song, index, onMenu }: Props) {
  const track = song.tracks[index]!
  const isOpen = session.state.effects && session.state.track === index
  const openMenu = (e: MouseEvent<HTMLElement>) => {
    e.preventDefault()
    const name = e.currentTarget.querySelector('input')!
    onMenu({
      x: e.clientX,
      y: e.clientY,
      groups: [
        [
          { label: '选中全部片段', disabled: track.clips.length === 0, run: () => session.pickAll({ track: index }) },
          { label: '轨道效果', run: () => session.showEffects(index) },
          { label: '重命名', run: () => name.select() },
          { label: '删除轨道', run: () => session.removeTrack(index) },
        ],
      ],
    })
  }
  return (
    <div className="head" onPointerDown={() => session.goToTrack(index)} onContextMenu={openMenu}>
      <div className="head-top">
        <NameField
          name={track.name}
          label="轨道名称"
          hint="点击改名。右键选中全部片段或删除轨道"
          onRename={(name) => session.changeTrack(index, { name })}
        />
        <button
          className="toggle mute"
          aria-pressed={track.mute}
          aria-label={`${track.name}：静音`}
          data-hint="静音　M"
          onClick={() => session.changeTrack(index, { mute: !track.mute })}
        >
          M
        </button>
        <button
          className="toggle solo"
          aria-pressed={track.solo}
          aria-label={`${track.name}：独奏`}
          data-hint="独奏，只听这条轨道　S"
          onClick={() => session.changeTrack(index, { solo: !track.solo })}
        >
          S
        </button>
        <button
          className={track.fx && track.fx !== NO_EFFECTS ? 'toggle fx used' : 'toggle fx'}
          aria-pressed={isOpen}
          aria-label={`${track.name}：轨道效果`}
          data-hint="整条轨道的滤波、失真、混响和延迟。边听边调，导入的音频也算"
          onClick={() => session.showEffects(index, !isOpen)}
        >
          FX
        </button>
      </div>
      <Slider
        label="音量"
        hint="音量。双击回到 0 dB"
        min={0}
        value={faderOf(track.volume)}
        readout={`${inDb(track.volume)} dB`}
        onChange={(fader) => session.changeTrack(index, { volume: gainAt(fader) })}
        onReset={() => session.changeTrack(index, { volume: 1 })}
      />
      <Slider
        label="声像"
        hint="声像，声音偏左还是偏右。双击回到正中"
        min={-1}
        value={track.pan}
        readout={inSides(track.pan)}
        onChange={(pan) => session.changeTrack(index, { pan })}
        onReset={() => session.changeTrack(index, { pan: 0 })}
      />
    </div>
  )
}

function Slider(props: {
  label: string
  hint: string
  min: number
  value: number
  readout: string
  onChange: (value: number) => void
  onReset: () => void
}) {
  const { label, hint, min, value, readout, onChange, onReset } = props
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
