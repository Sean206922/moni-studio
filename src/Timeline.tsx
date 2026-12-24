import { useEffect, useRef, useState, type CSSProperties, type DragEvent, type PointerEvent } from 'react'
import { audioNameOf, blockIdOf, secondsPerBar, songBars, type Clip, type Song } from '../shared/song'
import { clipAt, moveClip, snap, trimEnd, trimStart, replaceClip, type ClipRef } from './arrange'
import type { Session, SessionState } from './session'
import { TrackHead } from './TrackHead'
import { Waveform } from './Waveform'

const BAR = 56
const HEADS = 200
const RULER = 24
const ROW = 69
const EDGE = 7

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
  const grid = useRef<HTMLDivElement>(null)
  const playhead = useRef<HTMLDivElement>(null)
  const [preview, setPreview] = useState<Preview | null>(null)
  const [dropping, setDropping] = useState(false)

  const song = preview?.song ?? state.song
  const selected = preview?.ref ?? state.selected
  const bars = Math.max(32, Math.ceil(songBars(song)) + 8)
  const width = bars * BAR

  useEffect(() => {
    let frame = requestAnimationFrame(function tick() {
      const at = (session.player.position / secondsPerBar(session.state.song.bpm)) * BAR
      playhead.current!.style.transform = `translateX(${at}px)`
      // Scrolled out to the left, it would run across the track heads.
      playhead.current!.hidden = at < grid.current!.parentElement!.scrollLeft
      frame = requestAnimationFrame(tick)
    })
    return () => cancelAnimationFrame(frame)
  }, [session])

  const cancelDrag = () => {
    drag.current = null
    setPreview(null)
  }
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && cancelDrag()
    addEventListener('keydown', onKey)
    return () => removeEventListener('keydown', onKey)
  }, [])

  const seek = (e: PointerEvent<HTMLElement>) => {
    const x = e.clientX - e.currentTarget.getBoundingClientRect().left
    session.seek((x / BAR) * secondsPerBar(song.bpm))
  }

  const beginDrag = (e: PointerEvent<HTMLElement>, ref: ClipRef) => {
    if (e.button !== 0) return
    const box = e.currentTarget.getBoundingClientRect()
    const mode = e.clientX - box.left < EDGE ? 'start' : box.right - e.clientX < EDGE ? 'end' : 'move'
    drag.current = { ref, mode, x: e.clientX, y: e.clientY }
    // The timeline holds the pointer, because the clip itself can jump to another track.
    grid.current!.setPointerCapture(e.pointerId)
    session.select(ref)
  }

  const continueDrag = (e: PointerEvent) => {
    const d = drag.current
    if (!d) return
    const [dx, dy] = [e.clientX - d.x, e.clientY - d.y]
    if (!preview && Math.abs(dx) < 4 && Math.abs(dy) < 4) return
    const keys = { fine: e.shiftKey, copy: e.altKey || e.ctrlKey }
    d.result = () => dragged(session, d, dx / BAR, Math.round(dy / ROW), keys)
    setPreview(d.result())
  }

  const endDrag = () => {
    const result = drag.current?.result?.()
    if (result) session.commit(result.song, { selected: result.ref })
    cancelDrag()
  }

  const placeOf = (e: { clientX: number; clientY: number }) => {
    const box = grid.current!.getBoundingClientRect()
    const row = Math.floor((e.clientY - box.top - RULER) / ROW)
    return {
      track: row >= 0 && row < song.tracks.length ? row : null,
      startBar: 1 + Math.max(0, snap((e.clientX - box.left - HEADS) / BAR)),
    }
  }

  const drop = (e: DragEvent) => {
    e.preventDefault()
    setDropping(false)
    const { track, startBar } = placeOf(e)
    void session.importFiles([...e.dataTransfer.files], track, startBar)
  }

  return (
    <main
      className={dropping ? 'timeline dropping' : 'timeline'}
      style={{ '--bar': `${BAR}px`, '--heads': `${HEADS}px` } as CSSProperties}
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
        <div className="corner" />
        <div className="ruler" style={{ width }} onPointerDown={seek}>
          {Array.from({ length: bars }, (_, i) => (
            <span key={i} style={{ left: i * BAR }}>
              {i + 1}
            </span>
          ))}
        </div>
        {song.tracks.map((track, i) => (
          <div key={i} className={`track hue-${i % 6}`}>
            <TrackHead session={session} song={song} index={i} />
            <div
              className="lane"
              style={{ width }}
              onPointerDown={(e) => e.target === e.currentTarget && session.select(null)}
              onDoubleClick={(e) => {
                if (e.target === e.currentTarget) session.newBlockAt(i, Math.floor(placeOf(e).startBar))
              }}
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
                />
              ))}
            </div>
          </div>
        ))}
        <div className="more">
          <button onClick={() => session.addTrack()}>+ 轨道</button>
          <span>双击空白处写一个新块，或者把 WAV 拖进来</span>
        </div>
        <div className="playhead-area">
          <div ref={playhead} className="playhead" />
        </div>
      </div>
    </main>
  )
}

function dragged(session: Session, drag: Drag, dBars: number, dTracks: number, keys: { fine: boolean; copy: boolean }): Preview | null {
  const { song } = session.state
  const { ref, mode } = drag
  const clip = clipAt(song, ref)
  if (!clip) return null
  const id = blockIdOf(clip.src)
  const at = (bar: number) => 1 + snap(bar - 1 + dBars, keys.fine)
  if (mode === 'move') return moveClip(song, ref, { track: ref.track + dTracks, startBar: at(clip.startBar) }, keys.copy)
  if (mode === 'start') return { song: replaceClip(song, ref, trimStart(clip, at(clip.startBar), id ? song.blocks[id]!.bars : undefined)), ref }
  const sound = session.sounds.get(clip.src)
  const length = id || !sound ? undefined : sound.duration / secondsPerBar(song.bpm)
  return { song: replaceClip(song, ref, trimEnd(clip, at(clip.startBar + clip.bars), length)), ref }
}

function ClipView(props: {
  clip: Clip
  song: Song
  session: Session
  state: SessionState
  selected: boolean
  related: boolean
  onGrab: (e: PointerEvent<HTMLElement>) => void
  onSelect: () => void
}) {
  const { clip, song, session, state, selected, related, onGrab, onSelect } = props
  const id = blockIdOf(clip.src)
  const sound = session.player.heard(clip.src)
  const status = id ? state.blocks[id]!.status : state.missing[clip.src] ? 'failed' : sound ? 'ready' : 'waiting'
  const label = { waiting: id ? '等待渲染' : '读取中', rendering: '渲染中', failed: '有错误', ready: '' }[status]
  const width = clip.bars * BAR - 1
  return (
    <button
      className={`clip ${status}${id ? '' : ' outside'}${related ? ' related' : ''}`}
      aria-pressed={selected}
      style={{ left: (clip.startBar - 1) * BAR, width }}
      onPointerDown={onGrab}
      onClick={onSelect}
    >
      <span className="clip-name">
        {id ?? audioNameOf(clip.src)}
        {label && <em>{label}</em>}
      </span>
      <Waveform
        sound={sound}
        pixelsPerSecond={BAR / secondsPerBar(song.bpm)}
        loopPixels={id ? song.blocks[id]!.bars * BAR : undefined}
        skipPixels={(clip.offset ?? 0) * BAR}
        width={width}
      />
    </button>
  )
}
