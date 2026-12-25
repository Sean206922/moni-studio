import { ArrowRightToLine, Spline, ZoomIn, ZoomOut } from 'lucide-react'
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
import { audioNameOf, blockIdOf, blockSrc, HUES, songBars, type Clip, type Song, type Track } from '../shared/song'
import { AddHere, waysToAdd } from './AddHere'
import { clipAt, findClip, FREE, moveClips, moveTrack, replaceClip, snap, trimEnd, trimStart, withFades } from './arrange'
import { AutomationLane } from './AutomationLane'
import { pointsOf, restOf } from './automation'
import { SOURCE } from './Browser'
import { ClipView } from './ClipView'
import { trackHue } from './hue'
import { isTyping, MOD, nameOf, wantsCopy, wantsFree } from './keys'
import { Menu, type MenuState } from './Menu'
import { Ruler } from './Ruler'
import type { Session, SessionState } from './session'
import { MasterHead, TrackHead } from './TrackHead'
import { effectsIn, NO_EFFECTS, NO_MASTER_EFFECTS } from './trackEffects'

const HEADS = 230
const AXIS = 56
const ROW = 77
const MASTER_ROW = 74
const EDGE = 7
const ZOOM_STEP = 1.4

interface Drag {
  /** The clip under the mouse. Moving takes the other selected ones along. In mode `track` it is the track. */
  id: string
  mode: 'move' | 'start' | 'end' | 'fadeIn' | 'fadeOut' | 'track'
  x: number
  y: number
  /** Works from the song as it is now, because an import can finish during a drag. */
  result?: () => Preview | null
}
interface Preview {
  song: Song
  picked: string[]
}

export function Timeline({ session, state }: { session: Session; state: SessionState }) {
  const drag = useRef<Drag | null>(null)
  const scroller = useRef<HTMLElement>(null)
  const grid = useRef<HTMLDivElement>(null)
  const playhead = useRef<HTMLDivElement>(null)
  const take = useRef<HTMLDivElement>(null)
  const [preview, setPreview] = useState<Preview | null>(null)
  const [dropping, setDropping] = useState(false)
  const [menu, setMenu] = useState<MenuState | null>(null)
  /** The clip whose name is being typed. */
  const [naming, setNaming] = useState<string | null>(null)
  const closeMenu = useCallback(() => setMenu(null), [])

  const { zoom } = state
  const real = preview?.song ?? state.song
  const { proposal } = state.ai
  const song = proposal ? session.ai.withDraft(real) : real
  /** A clip that is only there while its draft is being tried. */
  const isDraft = (src: string) => proposal?.drafts.some(({ id }) => src === blockSrc(id) && !(id in state.song.blocks)) ?? false
  const picked = preview?.picked ?? state.picked
  const current = state.song.tracks[state.track]?.id
  const pickedSrcs = new Set(song.tracks.flatMap((t) => t.clips.filter((c) => picked.includes(c.id)).map((c) => c.src)))
  const { target } = session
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
      if (session.state.panels.follow && now !== last && inSight(last) && !inSight(now) && !drag.current)
        view.scrollLeft = (now - 1) * session.state.zoom - (view.clientWidth - HEADS) * 0.1
      last = now
      const { recording, zoom } = session.state
      if (take.current && recording) take.current.style.width = `${Math.max(0, now - recording.startBar) * zoom}px`
      playhead.current!.style.transform = `translateX(${(now - 1) * session.state.zoom}px)`
      // Scrolled out to the left, it would run across the track heads.
      playhead.current!.hidden = (now - 1) * session.state.zoom < view.scrollLeft
      frame = requestAnimationFrame(tick)
    })
    return () => cancelAnimationFrame(frame)
  }, [session])

  // A new track can be below the visible ones.
  const count = state.song.tracks.length
  const counted = useRef(count)
  useEffect(() => {
    if (count > counted.current) grid.current!.querySelector('.track.current')?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
    counted.current = count
  }, [count])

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
      if (key === 'Escape' && drag.current) return cancelDrag()
      if (isTyping(e)) return
      if (key === 'Escape' && session.state.picked.length > 1) session.pick(session.state.picked.slice(0, 1))
      if (key === '+' || key === '=') zoomTo(session.state.zoom * ZOOM_STEP)
      if (key === '-') zoomTo(session.state.zoom / ZOOM_STEP)
      if (key === 'z') zoomToSong()
      if (key === 'F2') setNaming(session.state.picked[0] ?? null)
    }
    addEventListener('keydown', onKey)
    return () => removeEventListener('keydown', onKey)
  }, [session, zoomTo, zoomToSong])

  /** Measured on the content, so that scrolling during a drag counts too. */
  const pointAt = (e: { clientX: number; clientY: number }) => {
    const box = grid.current!.getBoundingClientRect()
    return { x: e.clientX - box.left - HEADS, y: e.clientY - box.top - AXIS }
  }

  const beginDrag = (e: PointerEvent<HTMLElement>, { id }: Clip) => {
    if (e.button !== 0) return
    if (e.shiftKey) return session.togglePick(id)
    const box = e.currentTarget.getBoundingClientRect()
    // A narrow clip still has a middle to grab.
    const edge = Math.min(EDGE, box.width / 4)
    const fade = (e.target as HTMLElement).dataset.fade as 'fadeIn' | 'fadeOut' | undefined
    const mode = fade ?? (e.clientX - box.left < edge ? 'start' : box.right - e.clientX < edge ? 'end' : 'move')
    drag.current = { id, mode, ...pointAt(e) }
    // The timeline holds the pointer, because the clip itself can jump to another track.
    grid.current!.setPointerCapture(e.pointerId)
    // The one that is grabbed leads. The others stay selected, in case this becomes a drag.
    const { picked } = session.state
    session.pick(picked.includes(id) ? [id, ...picked.filter((other) => other !== id)] : [id])
  }

  const beginTrackDrag = (e: PointerEvent, id: string) => {
    drag.current = { id, mode: 'track', ...pointAt(e) }
    grid.current!.setPointerCapture(e.pointerId)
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
    if (result) session.commit(result.song, { picked: result.picked })
    else if (drag.current && !drag.current.result && drag.current.mode !== 'track') session.pick([drag.current.id])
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
    const src = e.dataTransfer.getData(SOURCE)
    if (src) void session.addClip(src, track, startBar)
    else void session.importFiles([...e.dataTransfer.files], track, startBar)
  }

  /** Like a click in the empty part of a track: the next thing lands here. */
  const goTo = (e: MouseEvent, track: number) => {
    const { startBar } = placeOf(e)
    session.setSpot(track, startBar)
    if (!session.player.playing) session.seekBar(startBar)
  }

  const openClipMenu = (e: MouseEvent, clip: Clip, track: number) => {
    e.preventDefault()
    if (!session.state.picked.includes(clip.id)) session.pick([clip.id])
    const { src } = clip
    const id = blockIdOf(src)
    const inside = session.pickedClips.some((c) => session.playhead > c.startBar && session.playhead < c.startBar + c.bars)
    const many = session.pickedClips.length > 1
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
        [{ label: '重命名', keys: 'F2', run: () => setNaming(clip.id) }],
        [
          ...Array.from({ length: HUES }, (_, i) => ({ label: `颜色 ${i + 1}`, swatch: `hue-${i}`, run: () => session.colorPicked(i) })),
          { label: '轨道颜色', swatch: `${trackHue(state.song.tracks[track], track)} own`, run: () => session.colorPicked(null) },
        ],
        [
          { label: '在播放头处分割', keys: `${MOD} E`, disabled: !inside, run: () => session.splitSelected() },
          { label: '合并为音频', keys: `${MOD} J`, run: () => void session.bouncePicked() },
          { label: clip.reverse ? '取消倒放' : '倒放', keys: 'R', run: () => session.reversePicked() },
          { label: clip.mute ? '启用' : '停用', keys: '0', run: () => session.mutePicked() },
          { label: many ? '循环这一段' : '循环这个片段', keys: 'U', run: () => session.loopSelected() },
        ],
        [
          { label: '选择共用此代码的片段', disabled: session.usesOf(src) < 2, run: () => session.pickAll({ src }) },
          { label: '选择轨道上的全部片段', run: () => session.pickAll({ track }) },
        ],
        id && !many
          ? [
              { label: '设为独立', disabled: session.usesOf(src) < 2, run: () => session.separateSelected() },
              { label: '导出代码块', disabled: !session.canExport(id), run: () => session.exportBlock(id) },
              { label: '导出 MIDI', run: () => void session.exportBlockMidi(id) },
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
          ...waysToAdd(session).map(({ label, run }) => ({ label, run, ...(label === '新建片段' && { keys: '双击' }) })),
        ],
        [
          { label: '粘贴', keys: `${MOD} V`, disabled: !session.canPaste, run: () => session.paste(startBar) },
        ],
      ],
    })
  }

  const lane = (track: Track | null, index: number | null) => {
    const ride = state.rides[track?.id ?? 'master'] ?? 'volume'
    const owner = track ?? song.master
    return (
      <AutomationLane
        key={ride}
        session={session}
        ride={ride}
        points={pointsOf(owner?.automation, ride)}
        rest={restOf(owner, ride, effectsIn(owner?.fx, track ? NO_EFFECTS : NO_MASTER_EFFECTS))}
        zoom={zoom}
        width={width}
        height={track ? ROW - 1 : MASTER_ROW}
        onChange={(points) => session.changePoints(index, ride, points)}
        onMenu={setMenu}
      />
    )
  }

  const step = session.grid * zoom
  return (
    <main
      ref={scroller}
      className={`timeline${dropping ? ' dropping' : ''}${state.panels.automation ? ' automating' : ''}`}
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
        style={{ width: HEADS + width, gridTemplateRows: `auto ${'auto '.repeat(song.tracks.length)}1fr auto` }}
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
          <button className="plain" data-hint="显示整首歌　Z" onClick={zoomToSong}>
            全曲
          </button>
          <button
            className="icon push"
            aria-label="自动化"
            aria-pressed={state.panels.automation}
            data-hint="自动化　A"
            onClick={() => session.setPanels({ automation: !state.panels.automation })}
          >
            <Spline size={16} />
          </button>
          <button
            className="icon"
            aria-label="自动滚屏"
            aria-pressed={state.panels.follow}
            data-hint="自动滚屏"
            onClick={() => session.setPanels({ follow: !state.panels.follow })}
          >
            <ArrowRightToLine size={16} />
          </button>
        </div>
        <Ruler session={session} state={state} bars={bars} onMenu={setMenu} />
        {song.tracks.map((track, i) => (
          <div key={track.id} className={`track ${trackHue(track, i)}${track.id === current ? ' current' : ''}`}>
            <TrackHead session={session} song={song} index={i} onMenu={setMenu} onGrab={(e) => beginTrackDrag(e, track.id)} />
            <div
              className="lane"
              style={{ width }}
              data-hint="双击 新建片段　拖入 音频或 MIDI　右键 更多"
              onPointerDown={(e) => e.button === 0 && e.target === e.currentTarget && goTo(e, i)}
              onDoubleClick={(e) => {
                if (e.target === e.currentTarget) {
                  session.setSpot(i, 1 + pointAt(e).x / zoom)
                  session.newBlock()
                }
              }}
              onContextMenu={(e) => e.target === e.currentTarget && openLaneMenu(e, i)}
            >
              {i === state.track && picked.length === 0 && !state.effects && !proposal && target.kind === 'place' && (
                <div className="spot" style={{ left: (target.startBar - 1) * zoom, width: target.bars * zoom - 1 }} />
              )}
              {state.recording?.track === track.id && <div ref={take} className="take" style={{ left: (state.recording.startBar - 1) * zoom }} />}
              {track.clips.length === 0 && !state.recording && (
                <AddHere session={session} before={() => state.track !== i && session.setSpot(i, session.playhead)} />
              )}
              {track.clips.map((clip) => (
                <ClipView
                  key={clip.id}
                  draft={isDraft(clip.src)}
                  clip={clip}
                  track={i}
                  song={song}
                  session={session}
                  state={state}
                  selected={picked.includes(clip.id)}
                  related={pickedSrcs.has(clip.src)}
                  onGrab={(e) => beginDrag(e, clip)}
                  onSelect={() => session.pick([clip.id])}
                  onOpen={() => session.showPanel('editor', true)}
                  onMenu={(e) => openClipMenu(e, clip, i)}
                />
              ))}
              {track.clips.map(
                (clip) =>
                  clip.id === naming && (
                    <ClipName
                      key={clip.id}
                      name={clip.name ?? blockIdOf(clip.src) ?? audioNameOf(clip.src)!}
                      left={(clip.startBar - 1) * zoom}
                      width={clip.bars * zoom}
                      onDone={(name) => {
                        setNaming(null)
                        if (name !== null) session.renamePicked(name)
                      }}
                    />
                  ),
              )}
              {state.panels.automation && lane(track, i)}
            </div>
          </div>
        ))}
        <div className="more">
          <button className="plain" onClick={() => session.addTrack()}>
            添加轨道
          </button>
          {song.tracks.length === 0 && <AddHere session={session} />}
        </div>
        <div className="track master">
          <MasterHead session={session} song={song} />
          {state.panels.automation && <div style={{ width }}>{lane(null, null)}</div>}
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

/** Lies over the title of a clip. Enter keeps the name, Esc does not, and an empty one brings the default back. */
function ClipName({ name, left, width, onDone }: { name: string; left: number; width: number; onDone: (name: string | null) => void }) {
  const isOver = useRef(false)
  const finish = (value: string | null) => {
    if (isOver.current) return
    isOver.current = true
    onDone(value === name ? null : value)
  }
  return (
    <input
      className="clip-name"
      aria-label="片段名称"
      defaultValue={name}
      autoFocus
      maxLength={64}
      style={{ left, width: Math.max(90, width) }}
      onFocus={(e) => e.target.select()}
      onBlur={(e) => finish(e.target.value)}
      onKeyDown={(e) => {
        if (e.nativeEvent.isComposing) return
        if (e.key === 'Enter') finish(e.currentTarget.value)
        if (e.key === 'Escape') finish(null)
      }}
    />
  )
}

function dragged(session: Session, drag: Drag, dBars: number, dTracks: number, { step, copy }: { step: number; copy: boolean }): Preview | null {
  const { song, picked } = session.state
  const { mode } = drag
  if (mode === 'track') {
    const from = song.tracks.findIndex((t) => t.id === drag.id)
    return from < 0 ? null : { song: moveTrack(song, from, from + dTracks), picked }
  }
  const ref = findClip(song, drag.id)
  if (!ref) return null
  const clip = clipAt(song, ref)!
  const id = blockIdOf(clip.src)
  const at = (bar: number) => 1 + snap(bar - 1 + dBars, step)
  if (mode === 'move') {
    const next = moveClips(song, picked, { bars: at(clip.startBar) - clip.startBar, tracks: dTracks }, copy)
    return { song: next.song, picked: next.ids }
  }
  if (mode === 'fadeIn' || mode === 'fadeOut') {
    const end = clip.startBar + clip.bars
    const length = mode === 'fadeIn' ? at(clip.startBar + (clip.fadeIn ?? 0)) - clip.startBar : end - at(end - (clip.fadeOut ?? 0))
    return { song: replaceClip(song, ref, withFades(clip, { ...clip, [mode]: length })), picked }
  }
  if (mode === 'start') return { song: replaceClip(song, ref, trimStart(clip, at(clip.startBar), id ? song.blocks[id]!.bars : undefined)), picked }
  const length = id ? undefined : session.barsOf(clip) || undefined
  return { song: replaceClip(song, ref, trimEnd(clip, at(clip.startBar + clip.bars), length)), picked }
}
