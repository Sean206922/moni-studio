import type { MouseEvent, PointerEvent } from 'react'
import { HUES, NO_MASTER, type Automation, type Song } from '../shared/song'
import { isRidden, labelOf, MASTER_RIDES, TRACK_RIDES, type Ride } from './automation'
import { MOD } from './keys'
import { inSides } from './level'
import type { MenuState } from './Menu'
import { Meter, Peak } from './Meter'
import { NameField } from './NameField'
import type { Session } from './session'
import { Fader, Slider } from './Slider'
import { NO_EFFECTS, NO_MASTER_EFFECTS } from './effects'
import { t } from '../shared/text'

interface Props {
  session: Session
  song: Song
  index: number
  onMenu: (menu: MenuState) => void
  /** Begins to move the track up or down. */
  onGrab: (e: PointerEvent) => void
}

export function TrackHead({ session, song, index, onMenu, onGrab }: Props) {
  const track = song.tracks[index]!
  const isOpen = session.state.effects === 'track' && session.state.track === index
  const openMenu = (e: MouseEvent<HTMLElement>) => {
    e.preventDefault()
    const name = e.currentTarget.querySelector('input')!
    onMenu({
      x: e.clientX,
      y: e.clientY,
      groups: [
        [
          { label: t('选择全部片段'), disabled: track.clips.length === 0, run: () => session.pickAll({ track: index }) },
          { label: t('轨道效果'), run: () => session.showEffects(index) },
          { label: t('重命名'), run: () => name.select() },
        ],
        Array.from({ length: HUES }, (_, i) => ({ label: t('颜色 {0}', i + 1), swatch: `hue-${i}`, run: () => session.changeTrack(index, { color: i }) })),
        [
          { label: t('上移'), disabled: index === 0, run: () => session.moveTrack(index, index - 1) },
          { label: t('下移'), disabled: index === song.tracks.length - 1, run: () => session.moveTrack(index, index + 1) },
          { label: t('复制轨道'), run: () => session.duplicateTrack(index) },
          { label: t('删除轨道'), run: () => session.removeTrack(index) },
        ],
      ],
    })
  }
  return (
    <div
      className="head"
      data-hint={t('单击 选择轨道　拖动 调整顺序　右键 更多')}
      onPointerDown={(e) => {
        // A click selects the track, a drag moves it. Its buttons and faders leave the selection alone.
        if (e.button === 0 && !(e.target as Element).closest('input, button, select')) onGrab(e)
      }}
      onContextMenu={openMenu}
    >
      <div className="head-top">
        <NameField
          name={track.name}
          label={t('轨道名称')}
          hint={t('轨道名称　右键 更多')}
          onRename={(name) => session.changeTrack(index, { name })}
        />
        <button
          className="toggle mute"
          aria-pressed={track.mute}
          aria-label={t('{0}：静音', track.name)}
          data-hint={t('静音　M')}
          onClick={() => session.changeTrack(index, { mute: !track.mute })}
        >
          M
        </button>
        <button
          className="toggle solo"
          aria-pressed={track.solo}
          aria-label={t('{0}：独奏', track.name)}
          data-hint={t('独奏　S　{0} 点击 只独奏这条', MOD)}
          onClick={(e) => (e.ctrlKey || e.metaKey ? session.soloOnly(index) : session.changeTrack(index, { solo: !track.solo }))}
        >
          S
        </button>
        <button
          className={track.fx && track.fx !== NO_EFFECTS ? 'toggle fx used' : 'toggle fx'}
          aria-pressed={isOpen}
          aria-label={t('{0}：轨道效果', track.name)}
          data-hint={t('轨道效果')}
          onClick={() => session.showEffects(index, !isOpen)}
        >
          FX
        </button>
      </div>
      <Fader volume={track.volume} isRidden={isRidden(track.automation, 'volume')} onChange={(volume) => session.changeTrack(index, { volume })} />
      {session.state.panels.automation ? (
        <RidePicker session={session} id={track.id} rides={TRACK_RIDES} automation={track.automation} />
      ) : (
      <Slider
        label={t('声像')}
        hint={t('声像　双击复位')}
        min={-1}
        value={track.pan}
        readout={inSides(track.pan)}
        onChange={(pan) => session.changeTrack(index, { pan })}
        onReset={() => session.changeTrack(index, { pan: 0 })}
        isRidden={isRidden(track.automation, 'pan')}
      />
      )}
      <Meter session={session} track={track.id} />
    </div>
  )
}

/** The end of the line: everything goes through here. */
export function MasterHead({ session, song }: { session: Session; song: Song }) {
  const { volume, fx, automation } = song.master ?? NO_MASTER
  const isOpen = session.state.effects === 'master'
  return (
    <div className="head">
      <div className="head-top">
        <strong>{t('主输出')}</strong>
        <Peak session={session} />
        <button
          className={fx && fx !== NO_MASTER_EFFECTS ? 'toggle fx used' : 'toggle fx'}
          aria-pressed={isOpen}
          aria-label={t('主输出：效果')}
          data-hint={t('主输出效果　均衡、压缩、限制器')}
          onClick={() => session.showMasterEffects(!isOpen)}
        >
          FX
        </button>
      </div>
      <Fader volume={volume} isRidden={isRidden(automation, 'volume')} onChange={(value) => session.changeMaster({ volume: value })} />
      {session.state.panels.automation && <RidePicker session={session} id="master" rides={MASTER_RIDES} automation={automation} />}
      <Meter session={session} />
    </div>
  )
}

/** What the lane beside it shows. A dot marks what has points. */
function RidePicker({ session, id, rides, automation }: { session: Session; id: string; rides: Ride[]; automation?: Automation }) {
  return (
    <label className="ride-picker" data-hint={t('自动化参数')}>
      {t('自动化')}
      <select value={session.state.rides[id] ?? 'volume'} onChange={(e) => session.showRide(id, e.target.value as Ride)}>
        {rides.map((ride) => (
          <option key={ride} value={ride}>
            {isRidden(automation, ride) ? `${labelOf(ride)} •` : labelOf(ride)}
          </option>
        ))}
      </select>
    </label>
  )
}
