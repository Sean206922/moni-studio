import { Link2 } from 'lucide-react'
import type { MouseEvent, PointerEvent } from 'react'
import { audioNameOf, blockIdOf, secondsPerBar, type Clip, type Song } from '../shared/song'
import { usesOf } from './arrange'
import { clipHue } from './hue'
import { COPY_KEY, FREE_KEY } from './keys'
import type { Session, SessionState } from './session'
import { Waveform } from './Waveform'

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
  onGrab: (e: PointerEvent<HTMLElement>) => void
  onSelect: () => void
  onOpen: () => void
  onMenu: (e: MouseEvent) => void
}

export function ClipView({ clip, track, song, session, state, selected, related, draft, onGrab, onSelect, onOpen, onMenu }: Props) {
  const { zoom } = state
  const id = blockIdOf(clip.src)
  const block = (id && state.blocks[id]) || null
  const sound = session.player.heard(clip.src)
  const status = block ? block.status : state.missing[clip.src] ? 'failed' : sound ? 'ready' : 'waiting'
  const unsaved = block && block.draft !== block.code
  const label = { waiting: id ? '等待渲染' : '载入中', rendering: '渲染中', failed: '出错', ready: '' }[status]
  const isTried = state.ai.proposal?.drafts.some((d) => d.id === id) ?? false
  const uses = id ? usesOf(song, clip.src) : []
  const width = Math.max(2, clip.bars * zoom - 1)
  return (
    <button
      disabled={draft}
      className={`clip ${clipHue(clip, track)} ${status}${id ? '' : ' outside'}${related ? ' related' : ''}${draft ? ' draft' : ''}`}
      aria-pressed={selected}
      data-hint={`${uses.length > 1 ? `${uses.length} 个片段共用 ${id}　` : ''}${COPY_KEY} 拖动复制　${FREE_KEY} 忽略网格　拖边缘${id ? '裁剪或循环' : '裁剪'}　F2 重命名`}
      style={{ left: (clip.startBar - 1) * zoom, width }}
      onPointerDown={onGrab}
      // The mouse selects on the way down. This is for the keyboard.
      onClick={(e) => e.detail === 0 && onSelect()}
      onDoubleClick={onOpen}
      onContextMenu={onMenu}
    >
      <span className="clip-title">
        <span>
          {clip.name ?? id ?? audioNameOf(clip.src)}
          {uses.length > 1 && (
            <small>
              <Link2 size={11} /> {uses.findIndex((c) => c.id === clip.id) + 1}/{uses.length}
            </small>
          )}
          {(label || unsaved || isTried) && <em>{isTried ? '草稿' : unsaved ? '未应用' : label}</em>}
        </span>
      </span>
      <Waveform
        sound={sound}
        pixelsPerSecond={zoom / secondsPerBar(song.bpm)}
        loopPixels={id ? song.blocks[id]!.bars * zoom : undefined}
        skipPixels={(clip.offset ?? 0) * zoom}
        width={width}
      />
    </button>
  )
}
