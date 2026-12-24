import { ZoomIn, ZoomOut } from 'lucide-react'
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type DragEvent,
  type MouseEvent,
  type PointerEvent,
} from 'react'
import { flushSync } from 'react-dom'
import { blockIdOf, secondsPerBar, songBars, type Song } from '../shared/song'
import { clipAt, FREE, moveClip, replaceClip, snap, trimEnd, trimStart, type ClipRef } from './arrange'
import { ClipView } from './ClipView'
import { isTyping, MOD, nameOf, wantsCopy, wantsFree } from './keys'
import { Menu, type MenuState } from './Menu'
import { Ruler } from './Ruler'
import type { Session, SessionState } from './session'
import { TrackHead } from './TrackHead'

const HEADS = 216
const AXIS = 40
const ROW = 77
const EDGE = 7
const ZOOM_STEP = 1.4

interface Drag {
  ref: ClipRef
  mode: 'move' | 'start' | 'end'
  x: number
  y: number
  /** Works from the song as it is now, because an import can finish during a drag. */
  result?: () => Preview | null
}
interface Preview {
  song: Song
  ref: ClipRef
}

export function Timeline({ session, state }: { session: Session; state: SessionState }) {
  const drag = useRef<Drag | null>(null)
  const scroller = useRef<HTMLElement>(null)
  const grid = useRef<HTMLDivElement>(null)
  const playhead = useRef<HTMLDivElement>(null)
  const [preview, setPreview] = useState<Preview | null>(null)
  const [dropping, setDropping] = useState(false)
  const [menu, setMenu] = useState<MenuState | null>(null)
  const closeMenu = useCallback(() => setMenu(null), [])

  const { zoom } = state
  const song = preview?.song ?? state.song
  const selected = preview?.ref ?? state.selected
  const bars = Math.max(32, Math.ceil(songBars(song)) + 8, Math.ceil(innerWidth / zoom))
  const width = bars * zoom

  useEffect(() => {
    let last = session.playhead
    let frame = requestAnimationFrame(function tick() {
      const view = scroller.current!
      const inSight = (bar: number) => {
        const x = (bar - 1) * session.state.zoom - view.scrollLeft
        return x >= 0 && x <= view.clientWidth - HEADS
      }
      const now = session.playhead
      // The view turns the page when the playhead walks out of it, but not when the user has scrolled away.
      if (now !== last && inSight(last) && !inSight(now) && !drag.current)
        view.scrollLeft = (now - 1) * session.state.zoom - (view.clientWidth - HEADS) * 0.1
      last = now
      playhead.current!.style.transform = `translateX(${(now - 1) * session.state.zoom}px)`
      // Scrolled out to the left, it would run across the track heads.
      playhead.current!.hidden = (now - 1) * session.state.zoom < view.scrollLeft
      frame = requestAnimationFrame(tick)
    })
    return () => cancelAnimationFrame(frame)
  }, [session])

  /** Keeps the bar at `x` where it is on the screen. */
  const zoomTo = useCallback(
    (pixelsPerBar: number, x = (scroller.current!.clientWidth - HEADS) / 2) => {
      const view = scroller.current!
      const bar = (view.scrollLeft + x) / session.state.zoom
      flushSync(() => session.setZoom(pixelsPerBar))
      view.scrollLeft = bar * session.state.zoom - x
    },
    [session],
  )
  const zoomToSong = useCallback(() => {
    zoomTo((scroller.current!.clientWidth - HEADS - 24) / Math.max(4, songBars(session.state.song)))
    scroller.current!.scrollLeft = 0
  }, [session, zoomTo])

  useEffect(() => {
    const view = scroller.current!
    let wanted = session.state.zoom
    let frame = 0
    const onWheel = (e: WheelEvent) => {
      if (!e.ctrlKey && !e.metaKey) return
      e.preventDefault()
      if (Math.round(wanted) !== session.state.zoom && !frame) wanted = session.state.zoom
      wanted *= Math.exp(-e.deltaY * 0.002)
      const x = Math.max(0, e.clientX - view.getBoundingClientRect().left - HEADS)
      frame ||= requestAnimationFrame(() => {
        frame = 0
        zoomTo(wanted, x)
      })
    }
    // React listens passively, and then the browser would zoom the whole page as well.
    view.addEventListener('wheel', onWheel, { passive: false })
    return () => {
      view.removeEventListener('wheel', onWheel)
      cancelAnimationFrame(frame)
    }
  }, [session, zoomTo])

  const cancelDrag = () => {
    drag.current = null
    setPreview(null)
  }
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const key = nameOf(e)
      if (key === 'Escape') return cancelDrag()
      if (isTyping(e)) return
      if (key === '+' || key === '=') zoomTo(session.state.zoom * ZOOM_STEP)
      if (key === '-') zoomTo(session.state.zoom / ZOOM_STEP)
      if (key === 'z') zoomToSong()
    }
    addEventListener('keydown', onKey)
    return () => removeEventListener('keydown', onKey)
  }, [session, zoomTo, zoomToSong])

  /** Measured on the content, so that scrolling during a drag counts too. */
  const pointAt = (e: { clientX: number; clientY: number }) => {
    const box = grid.current!.getBoundingClientRect()
    return { x: e.clientX - box.left - HEADS, y: e.clientY - box.top - AXIS }
  }

  const beginDrag = (e: PointerEvent<HTMLElement>, ref: ClipRef) => {
    if (e.button !== 0) return
    const box = e.currentTarget.getBoundingClientRect()
    // A narrow clip still has a middle to grab.
    const edge = Math.min(EDGE, box.width / 4)
    const mode = e.clientX - box.left < edge ? 'start' : box.right - e.clientX < edge ? 'end' : 'move'
    drag.current = { ref, mode, ...pointAt(e) }
    // The timeline holds the pointer, because the clip itself can jump to another track.
    grid.current!.setPointerCapture(e.pointerId)
    session.select(ref)
  }

  const continueDrag = (e: PointerEvent) => {
    const d = drag.current
    if (!d) return
    const { x, y } = pointAt(e)
    const [dx, dy] = [x - d.x, y - d.y]
    if (!preview && Math.abs(dx) < 4 && Math.abs(dy) < 4) return
    const how = { step: wantsFree(e) ? FREE : session.grid, copy: wantsCopy(e) }
    d.result = () => dragged(session, d, dx / zoom, Math.round(dy / ROW), how)
    setPreview(d.result())
  }

  const endDrag = () => {
    const result = drag.current?.result?.()
    if (result) session.commit(result.song, { selected: result.ref })
    cancelDrag()
  }

  const placeOf = (e: { clientX: number; clientY: number }) => {
    const { x, y } = pointAt(e)
    const row = Math.floor(y / ROW)
    return {
      track: row >= 0 && row < song.tracks.length ? row : null,
      startBar: 1 + Math.max(0, snap(x / zoom, session.grid)),
    }
  }

  const drop = (e: DragEvent) => {
    e.preventDefault()
    setDropping(false)
    const { track, startBar } = placeOf(e)
    void session.importFiles([...e.dataTransfer.files], track, startBar)
  }

  /** Like a click in the empty part of a track: the next thing lands here. */
  const goTo = (e: MouseEvent, track: number) => {
    session.select(null, track)
    if (!session.player.playing) session.seekBar(placeOf(e).startBar)
  }

  const openClipMenu = (e: MouseEvent, ref: ClipRef) => {
    e.preventDefault()
    session.select(ref)
    const { src, startBar, bars: length } = clipAt(state.song, ref)!
    const id = blockIdOf(src)
    const inside = session.playhead > startBar && session.playhead < startBar + length
    setMenu({
      x: e.clientX,
      y: e.clientY,
      groups: [
        [
          { label: '剪切', keys: `${MOD} X`, run: () => session.cutSelected() },
          { label: '复制', keys: `${MOD} C`, run: () => session.copySelected() },
          { label: '重复', keys: `${MOD} D`, run: () => session.repeatSelected() },
          { label: '删除', keys: 'Delete', run: () => session.removeSelected() },
        ],
        [
          { label: '在播放头处分割', keys: `${MOD} E`, disabled: !inside, run: () => session.splitSelected() },
          { label: '循环这个片段', run: () => session.loopSelected() },
        ],
        id
          ? [
              { label: '设为独立', disabled: session.usesOf(src) < 2, run: () => session.separateSelected() },
              { label: '导出代码块', disabled: !session.canExport(id), run: () => session.exportBlock(id) },
            ]
          : [],
      ],
    })
  }

  const openLaneMenu = (e: MouseEvent, track: number) => {
    e.preventDefault()
    goTo(e, track)
    const { startBar } = placeOf(e)
    setMenu({
      x: e.clientX,
      y: e.clientY,
      groups: [
        [
          { label: '新建片段', keys: '双击', run: () => session.newBlockAt(track, startBar) },
          { label: '粘贴', keys: `${MOD} V`, disabled: !session.canPaste, run: () => session.paste(startBar) },
        ],
      ],
    })
  }

  const step = session.grid * zoom
  return (
    <main
      ref={scroller}
      className={dropping ? 'timeline dropping' : 'timeline'}
      style={{ '--bar': `${zoom < 12 ? 4 * zoom : zoom}px`, '--step': `${step}px`, '--heads': `${HEADS}px` } as CSSProperties}
      onDragOver={(e) => {
        e.preventDefault()
        setDropping(true)
      }}
      onDragLeave={(e) => e.currentTarget.contains(e.relatedTarget as Node | null) || setDropping(false)}
      onDrop={drop}
    >
      <div
        ref={grid}
        className="grid"
        style={{ width: HEADS + width }}
        onPointerMove={continueDrag}
        onPointerUp={endDrag}
        onPointerCancel={cancelDrag}
      >
        <div className="corner">
          <button className="icon" aria-label="缩小" data-hint={`缩小时间线　-　或 ${MOD} 加滚轮`} onClick={() => zoomTo(zoom / ZOOM_STEP)}>
            <ZoomOut size={16} />
          </button>
          <button className="icon" aria-label="放大" data-hint={`放大时间线　+　或 ${MOD} 加滚轮`} onClick={() => zoomTo(zoom * ZOOM_STEP)}>
            <ZoomIn size={16} />
          </button>
          <button className="plain" data-hint="缩放到看见整首歌　Z" onClick={zoomToSong}>
            全曲
          </button>
        </div>
        <Ruler session={session} state={state} bars={bars} />
        {song.tracks.map((track, i) => (
          <div key={i} className={`track hue-${i % 6}${i === state.track ? ' current' : ''}`}>
            <TrackHead session={session} song={song} index={i} onMenu={setMenu} />
            <div
              className="lane"
              style={{ width }}
              data-hint="双击新建代码片段，拖入 WAV 导入音频，右键粘贴"
              onPointerDown={(e) => e.button === 0 && e.target === e.currentTarget && goTo(e, i)}
              onDoubleClick={(e) => {
                if (e.target === e.currentTarget) session.newBlockAt(i, 1 + Math.floor(pointAt(e).x / zoom))
              }}
              onContextMenu={(e) => e.target === e.currentTarget && openLaneMenu(e, i)}
            >
              {track.clips.map((clip, j) => (
                <ClipView
                  key={j}
                  clip={clip}
                  song={song}
                  session={session}
                  state={state}
                  selected={selected?.track === i && selected.clip === j}
                  related={selected !== null && clipAt(song, selected)?.src === clip.src}
                  onGrab={(e) => beginDrag(e, { track: i, clip: j })}
                  onSelect={() => session.select({ track: i, clip: j })}
                  onOpen={() => session.showPanel('code', true)}
                  onMenu={(e) => openClipMenu(e, { track: i, clip: j })}
                />
              ))}
            </div>
          </div>
        ))}
        <div className="more">
          <button className="plain" onClick={() => session.addTrack()}>
            添加轨道
          </button>
          {song.tracks.every((track) => track.clips.length === 0) && (
            <span>{song.tracks.length > 0 && '双击轨道空白处新建片段，'}把 WAV 拖进来导入音频</span>
          )}
        </div>
        <div className="playhead-area">
          <div ref={playhead} className="playhead">
            <i />
          </div>
        </div>
      </div>
      {menu && <Menu {...menu} onClose={closeMenu} />}
    </main>
  )
}

function dragged(session: Session, drag: Drag, dBars: number, dTracks: number, { step, copy }: { step: number; copy: boolean }): Preview | null {
  const { song } = session.state
  const { ref, mode } = drag
  const clip = clipAt(song, ref)
  if (!clip) return null
  const id = blockIdOf(clip.src)
  const at = (bar: number) => 1 + snap(bar - 1 + dBars, step)
  if (mode === 'move') return moveClip(song, ref, { track: ref.track + dTracks, startBar: at(clip.startBar) }, copy)
  if (mode === 'start') return { song: replaceClip(song, ref, trimStart(clip, at(clip.startBar), id ? song.blocks[id]!.bars : undefined)), ref }
  const sound = session.sounds.get(clip.src)
  const length = id || !sound ? undefined : sound.duration / secondsPerBar(song.bpm)
  return { song: replaceClip(song, ref, trimEnd(clip, at(clip.startBar + clip.bars), length)), ref }
}
