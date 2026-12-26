import { Link2 } from 'lucide-react'
import type { MouseEvent, PointerEvent } from 'react'
import { audioNameOf, blockIdOf, secondsPerBar, type Clip, type Song } from '../shared/song'
import { soundOf, speedOf } from '../shared/warp'
import { usesOf } from './arrange'
import { clipHue } from './hue'
import { COPY_KEY, FREE_KEY } from './keys'
import type { Session, SessionState } from './session'
import { fadeShape, reversed } from './voices'
import { Waveform } from './Waveform'
import { t } from '../shared/text'

/** A clip narrower than this has no room for the handles of its fades. */
const ROOM_FOR_HANDLES = 36
const TITLE = 18

interface Props {
  clip: Clip
  track: number
  /** The song as it looks during a drag. */
  song: Song
  session: Session
  state: SessionState
  selected: boolean
  related: boolean
  /** Not in the project yet, so there is nothing to do with it. */
  draft: boolean
  /** Out of sight, a clip is only a box with a name. With all of them drawn, the browser needs seconds for a long song. */
  near: boolean
  /** Its start can be scrolled away while it is in sight. */
  long: boolean
  onGrab: (e: PointerEvent<HTMLElement>) => void
  onSelect: () => void
  onOpen: () => void
  /** Shows the draft for this clip. */
  onLook: () => void
  /** Something about it is new or different while drafts wait. */
  drafted: boolean
  onMenu: (e: MouseEvent) => void
}

export function ClipView({ clip, track, song, session, state, selected, related, draft, near, long, onGrab, onSelect, onOpen, onLook, drafted, onMenu }: Props) {
  const { zoom } = state
  const id = blockIdOf(clip.src)
  const block = (id && state.blocks[id]) || null
  const name = soundOf(clip, song.bpm)
  const changed = session.player.heard(name)
  // Until the changed version is there, the original stands in, drawn as long as that will be.
  const sound = changed ?? session.player.heard(clip.src)
  const speed = changed ? 1 : speedOf(clip, song.bpm)
  const isReady = name === clip.src ? !!sound : session.sounds.has(name)
  const status = block ? block.status : state.missing[clip.src] || state.warpFailed.includes(name) ? 'failed' : isReady ? 'ready' : 'waiting'
  const unsaved = block && block.draft !== block.code
  const label = { waiting: id ? t('等待渲染') : sound ? t('处理中') : t('载入中'), rendering: t('渲染中'), failed: t('出错'), ready: '' }[status]
  const uses = id ? usesOf(song, clip.src) : []
  const width = Math.max(2, clip.bars * zoom - 1)
  const loopBars = id ? song.blocks[id]!.bars : undefined
  const [fadeIn, fadeOut] = [(clip.fadeIn ?? 0) * zoom, (clip.fadeOut ?? 0) * zoom]
  return (
    <button
      className={`clip ${clipHue(clip, song.tracks[track]!, track)} ${status}${id ? '' : ' outside'}${related ? ' related' : ''}${draft ? ' draft' : ''}${drafted ? ' changed' : ''}${clip.mute ? ' off' : ''}`}
      aria-pressed={selected}
      data-hint={t('{0}{1} 拖动复制　{2} 忽略网格　拖边缘{3}　F2 重命名', uses.length > 1 ? t('{0} 个片段共用 {1}　', uses.length, id) : '', COPY_KEY, FREE_KEY, id ? t('裁剪或循环') : t('裁剪'))}
      style={{ left: (clip.startBar - 1) * zoom, width }}
      onPointerDown={(e) => {
        if (drafted && e.button === 0) onLook()
        if (!draft) onGrab(e)
      }}
      // The mouse selects on the way down. This is for the keyboard.
      onClick={(e) => e.detail === 0 && (draft ? onLook() : onSelect())}
      onDoubleClick={onOpen}
      onContextMenu={(e) => (draft ? e.preventDefault() : onMenu(e))}
    >
      {near ? (
        <>
          <span className={long ? 'clip-title long' : 'clip-title'}>
            <span>
              {clip.name ?? id ?? audioNameOf(clip.src)}
              {uses.length > 1 && (
                <small>
                  <Link2 size={11} /> {uses.findIndex((c) => c.id === clip.id) + 1}/{uses.length}
                </small>
              )}
              {clip.reverse && <small>{t('倒放')}</small>}
              {!!clip.pitch && <small>{showPitch(clip.pitch)}</small>}
              {(label || unsaved || drafted) && <em>{drafted ? t('草稿') : unsaved ? t('未应用') : label}</em>}
            </span>
          </span>
          <Waveform
            sound={sound && clip.reverse ? reversed(sound, loopBars && loopBars * secondsPerBar(song.bpm)) : sound}
            pixelsPerSecond={zoom / secondsPerBar(song.bpm) / speed}
            loopPixels={loopBars && loopBars * zoom}
            skipPixels={(clip.offset ?? 0) * zoom}
            width={width}
            gain={clip.gain}
            fadeIn={fadeIn}
            fadeOut={fadeOut}
          />
          {fadeIn > 0 && <Fade width={fadeIn} side="in" />}
          {fadeOut > 0 && <Fade width={fadeOut} side="out" />}
        </>
      ) : (
        <span className="clip-title">{clip.name ?? id ?? audioNameOf(clip.src)}</span>
      )}
      {near && !draft && width > ROOM_FOR_HANDLES && (
        <>
          <i className="fade-handle" data-fade="fadeIn" data-hint={t('淡入　拖动　Alt 忽略网格')} style={{ left: Math.min(width - 9, fadeIn) }} />
          <i className="fade-handle" data-fade="fadeOut" data-hint={t('淡出　拖动　Alt 忽略网格')} style={{ right: Math.min(width - 9, fadeOut) }} />
        </>
      )}
    </button>
  )
}

export const showPitch = (pitch: number) => `${pitch > 0 ? '+' : pitch < 0 ? '−' : ''}${Number(Math.abs(pitch).toFixed(2))}`

function Fade({ width, side }: { width: number; side: 'in' | 'out' }) {
  const points = Array.from({ length: 17 }, (_, i) => `${i} ${(1 - fadeShape(side === 'in' ? i / 16 : 1 - i / 16)) * 10}`)
  return (
    <svg className={`fade ${side}`} style={{ width, top: TITLE }} viewBox="0 0 16 10" preserveAspectRatio="none" aria-hidden>
      <path className="shade" d={`M ${points.join(' L ')} L ${side === 'in' ? 0 : 16} 0 Z`} />
      <path className="line" d={`M ${points.join(' L ')}`} />
    </svg>
  )
}
