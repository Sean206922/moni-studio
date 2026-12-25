import type { MouseEvent, PointerEvent } from 'react'
import { audioNameOf, blockIdOf, secondsPerBar, type Clip, type Song } from '../shared/song'
import { COPY_KEY, FREE_KEY } from './keys'
import type { Session, SessionState } from './session'
import { Waveform } from './Waveform'

interface Props {
  clip: Clip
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

export function ClipView({ clip, song, session, state, selected, related, draft, onGrab, onSelect, onOpen, onMenu }: Props) {
  const { zoom } = state
  const id = blockIdOf(clip.src)
  const block = (id && state.blocks[id]) || null
  const sound = session.player.heard(clip.src)
  const status = block ? block.status : state.missing[clip.src] ? 'failed' : sound ? 'ready' : 'waiting'
  const unsaved = block && block.draft !== block.code
  const label = { waiting: id ? '等待渲染' : '载入中', rendering: '渲染中', failed: '出错', ready: '' }[status]
  const isTried = state.ai.proposal?.drafts.some((d) => d.id === id) ?? false
  const width = Math.max(2, clip.bars * zoom - 1)
  return (
    <button
      disabled={draft}
      className={`clip ${status}${id ? '' : ' outside'}${related ? ' related' : ''}${draft ? ' draft' : ''}`}
      aria-pressed={selected}
      data-hint={`拖动移动，按住 ${COPY_KEY} 复制，按住 ${FREE_KEY} 不吸附网格。Shift 点击多选。拖左右边缘${id ? '裁剪或循环' : '裁剪'}。双击${id ? '编辑代码' : '看文件信息'}`}
      style={{ left: (clip.startBar - 1) * zoom, width }}
      onPointerDown={onGrab}
      // The mouse selects on the way down. This is for the keyboard.
      onClick={(e) => e.detail === 0 && onSelect()}
      onDoubleClick={onOpen}
      onContextMenu={onMenu}
    >
      <span className="clip-title">
        <span>
          {id ?? audioNameOf(clip.src)}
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
