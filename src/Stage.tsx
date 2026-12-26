import { X } from 'lucide-react'
import { useEffect, useMemo, useRef, useState, type CSSProperties } from 'react'
import type { RoomEvent } from '../room/protocol'
import { audioNameOf, blockIdOf, secondsPerBar, type Clip, type Track } from '../shared/song'
import { soundOf } from '../shared/warp'
import { trackHue } from './hue'
import { midiOf } from './notes'
import type { Session, SessionState } from './session'
import { lanesAt, litSpans, piecesOf, placeIn, type Lane } from './sounding'

/** What the notes and waveforms cover, before and after now. All tracks share it, so the present is one line down the page. */
const [PAST, NEXT] = [1, 3]
/** Notes do not get higher than this many pixels. */
const MAX_ROW = 28
/** What comes next is announced this many bars before. */
const AHEAD = 4

/** The song as code while it plays, instead of the timeline: every track keeps its place from start to end. For watching, not for editing. */
export function Stage({ session, state }: { session: Session; state: SessionState }) {
  const [lanes, setLanes] = useState<Lane[]>([])
  const [large, setLarge] = useState<string | null>(null)
  const { song } = session.ai
  const { loop } = state
  useEffect(() => {
    let known = ''
    let frame = requestAnimationFrame(function tick() {
      frame = requestAnimationFrame(tick)
      const now = lanesAt(session.ai.song, session.playhead, loop.on ? loop : null)
      const key = now.map(({ clip, isOn, next }) => `${clip?.id} ${isOn} ${next?.clip.id} ${next?.bars}`).join()
      if (key !== known) setLanes(now)
      known = key
    })
    return () => cancelAnimationFrame(frame)
    // Clips, names and mutes come from the song.
  }, [session, song, loop])

  // One of the tracks may just have been deleted.
  const shown = lanes.filter(({ track }) => song.tracks.some((t) => t.id === track.id))
  const isOneLarge = shown.some(({ track }) => track.id === large)
  const rows = shown.map(({ track }) => (!isOneLarge ? 'minmax(104px, 1fr)' : track.id === large ? 'minmax(240px, 1fr)' : '36px')).join(' ')
  return (
    <main className="stage" aria-label="现场">
      <div className="voices" style={{ gridTemplateRows: rows }}>
        {shown.map((lane) => (
          <LaneView key={lane.track.id} lane={lane} size={!isOneLarge ? '' : lane.track.id === large ? ' large' : ' thin'} onLarge={() => setLarge(lane.track.id === large ? null : lane.track.id)} session={session} state={state} />
        ))}
      </div>
      {song.tracks.length === 0 && <p className="nothing">没有轨道</p>}
      <button className="icon leave" aria-label="关闭现场" data-hint="回到时间线　L" onClick={() => session.setPanels({ stage: false })}>
        <X size={16} />
      </button>
    </main>
  )
}

function LaneView({ lane, size, onLarge, session, state }: { lane: Lane; size: string; onLarge: () => void; session: Session; state: SessionState }) {
  const { track, index, clip, isOn, isMuted, next } = lane
  const name = (c: Clip) => c.name ?? blockIdOf(c.src) ?? audioNameOf(c.src)
  const id = clip ? blockIdOf(clip.src) : null
  const code = id === null ? null : session.ai.codeOf(id)
  const events = id === null ? undefined : session.notesIn(id)
  // One size of letters for all clips of a track, so that they do not grow and shrink with the song.
  const lines = Math.max(
    3,
    ...track.clips.map((c) => {
      const other = blockIdOf(c.src)
      return other === null ? 1 : (session.ai.codeOf(other) ?? '').trimEnd().split('\n').length
    }),
  )
  const status = isMuted ? '静音' : isOn ? next && next.bars <= AHEAD && `${next.bars} 小节后 ${name(next.clip)}` : next ? `${next.bars} 小节后` : clip && '已结束'
  return (
    <section className={`voice ${trackHue(track, index)}${isOn && !isMuted ? '' : ' waits'}${size}`} aria-label={track.name}>
      <button className="voice-head" aria-expanded={size === ' large'} data-hint={size === ' large' ? '单击 还原' : '单击 放大这条轨道'} onClick={onLarge}>
        <strong>{track.name}</strong>
        {clip && <small>{name(clip)}</small>}
        {status && <small className="status-line">{status}</small>}
      </button>
      <button
        className="voice-code"
        aria-label={clip && `在时间线上编辑 ${name(clip)}`}
        data-hint="单击 在时间线上编辑"
        disabled={!clip}
        style={{ '--lines': lines } as CSSProperties}
        onClick={() => {
          session.setPanels({ stage: false })
          // A draft is not in the song yet, so it cannot be selected.
          if (state.song.tracks.some((t) => t.clips.some((c) => c.id === clip!.id))) session.pick([clip!.id])
        }}
      >
        {clip && code !== null && <Lines key={code} code={code} events={isOn && !isMuted ? events : undefined} notes={events} clip={clip} session={session} />}
      </button>
      <Strip track={track} session={session} />
    </section>
  )
}

/** What is heard gets a frame, without React, because that happens many times a second. */
function Lines({ code, events, notes, clip, session }: { code: string; events: RoomEvent[] | undefined; notes: RoomEvent[] | undefined; clip: Clip; session: Session }) {
  const ref = useRef<HTMLPreElement>(null)
  const pieces = useMemo(() => piecesOf(code, notes ?? []), [code, notes])

  useEffect(() => {
    if (!events) return
    const box = ref.current!
    const words = [...box.querySelectorAll<HTMLElement>('[data-at]')].map((element) => ({ element, at: Number(element.dataset.at) }))
    const bars = session.ai.song.blocks[blockIdOf(clip.src)!]?.bars ?? clip.bars
    let known = ''
    let frame = requestAnimationFrame(function tick() {
      frame = requestAnimationFrame(tick)
      const at = session.player.playing ? placeIn(clip, session.playhead, bars) : null
      const lit = at === null ? [] : litSpans(events, at)
      const key = lit.join(' ')
      if (key === known) return
      known = key
      const on: HTMLElement[] = []
      for (const { element, at } of words) {
        const isLit = lit.some(([from, to]) => from <= at && at < to)
        element.classList.toggle('lit', isLit)
        if (isLit) on.push(element)
      }
      // Long code moves only when nothing of what is heard can be seen.
      if (on[0] && !on.some((e) => e.offsetTop >= box.scrollTop && e.offsetTop + e.offsetHeight <= box.scrollTop + box.clientHeight)) box.scrollTop = on[0].offsetTop - box.clientHeight / 3
    })
    return () => {
      cancelAnimationFrame(frame)
      for (const { element } of words) element.classList.remove('lit')
    }
  }, [events, pieces, clip, session])

  return (
    <pre ref={ref}>
      {pieces.map(({ from, text, canLight }) => (canLight ? <b key={from} data-at={from}>{text}</b> : <span key={from}>{text}</span>))}
    </pre>
  )
}

/** What there is to draw of a clip: notes, or the waveform of audio. */
interface Drawn {
  loop: number
  rows?: ReturnType<typeof rowsOf>
  sound?: AudioBuffer
}

/** The track on its way past the present: the notes of its code, and the waveform of audio. */
function Strip({ track, session }: { track: Track; session: Session }) {
  const ref = useRef<HTMLCanvasElement>(null)
  const { song } = session.ai
  useEffect(() => {
    const canvas = ref.current!
    const pen = canvas.getContext('2d')!
    const bar = secondsPerBar(song.bpm)
    const known = new Map<string, Drawn>()
    const drawnOf = (clip: Clip): Drawn | undefined => {
      const old = known.get(clip.id)
      if (old) return old
      const id = blockIdOf(clip.src)
      const events = id === null ? undefined : session.notesIn(id)
      const sound = id === null ? session.player.heard(soundOf(clip, song.bpm)) : undefined
      if (!events && !sound) return
      const drawn = { loop: id === null ? Infinity : song.blocks[id]!.bars, rows: events && rowsOf(events), sound }
      known.set(clip.id, drawn)
      return drawn
    }
    const [hue, light] = [getComputedStyle(canvas).color, '#fff']
    let size = { width: 0, height: 0 }
    let last = { now: -1, known: 0 }
    const watch = new ResizeObserver(([entry]) => {
      const { width, height } = entry!.contentRect
      size = { width, height }
      canvas.width = Math.round(width * devicePixelRatio)
      canvas.height = Math.round(height * devicePixelRatio)
      last.now = -1
    })
    watch.observe(canvas)
    let frame = requestAnimationFrame(function tick() {
      frame = requestAnimationFrame(tick)
      const now = session.playhead
      const { width, height } = size
      const scale = width / (PAST + NEXT)
      const clips = track.clips.filter((c) => !c.mute && c.startBar < now + NEXT && c.startBar + c.bars > now - PAST).flatMap((clip) => {
        const drawn = drawnOf(clip)
        return drawn ? [{ clip, ...drawn }] : []
      })
      // Less than half a pixel is nothing to see.
      if (width === 0 || (Math.abs(now - last.now) * scale < 0.5 && known.size === last.known)) return
      last = { now, known: known.size }
      pen.setTransform(devicePixelRatio, 0, 0, devicePixelRatio, 0, 0)
      pen.clearRect(0, 0, width, height)
      const x = (at: number) => (at - now + PAST) * scale
      for (const { clip, loop, rows, sound } of clips) {
        const [start, end] = [clip.startBar, clip.startBar + clip.bars]
        const begin = start - (clip.offset ?? 0)
        if (rows) {
          const row = Math.min(MAX_ROW, height / Math.max(3, rows.count))
          const top = (height - row * rows.count) / 2
          const passed = Math.max(0, Math.floor((Math.max(start, now - PAST) - begin) / loop))
          for (let base = begin + passed * loop; base < Math.min(end, now + NEXT); base += loop)
            for (const note of rows.notes) {
              const from = base + (clip.reverse ? loop - note.start - note.bars : note.start)
              const to = Math.min(end, from + note.bars)
              if (from < start - 1e-6 || from >= end || to < now - PAST || from > now + NEXT) continue
              const isOn = from <= now && now < to
              pen.fillStyle = isOn ? light : hue
              pen.globalAlpha = isOn ? 1 : 0.75
              pen.fillRect(x(from), top + note.row * row + 1, Math.max(1.5, (to - from) * scale - 1), Math.max(1, row - 2))
            }
        } else if (sound) {
          const peaks = peaksOf(sound)
          pen.fillStyle = hue
          for (let px = Math.max(0, x(start)); px < Math.min(width, x(end)); px += 2) {
            const at = now - PAST + px / scale
            const seconds = (at - begin) * bar
            const peak = peaks[Math.floor((clip.reverse ? sound.duration - seconds : seconds) * PEAKS)] ?? 0
            const h = Math.max(1, Math.min(1, peak) * height)
            pen.globalAlpha = at < now ? 1 : 0.55
            pen.fillRect(px, (height - h) / 2, 1.5, h)
          }
        }
      }
      pen.globalAlpha = 0.9
      pen.fillStyle = light
      pen.fillRect(PAST * scale, 0, 1, height)
      pen.globalAlpha = 1
    })
    return () => {
      cancelAnimationFrame(frame)
      watch.disconnect()
    }
  }, [track, song, session])
  return <canvas ref={ref} className="strip" aria-hidden="true" />
}

/** Low notes at the bottom, and drums in the order in which they come in. */
function rowsOf(events: RoomEvent[]) {
  const pitch = ({ value: { note, n, s } }: RoomEvent) => (typeof note === 'number' ? note : typeof note === 'string' ? (midiOf(note) ?? note) : `${s ?? ''} ${n ?? ''}`)
  const all = [...new Set(events.map(pitch))]
  if (all.every((p) => typeof p === 'number')) all.sort((a, b) => Number(b) - Number(a))
  return { count: all.length, notes: events.map((e) => ({ start: e.start, bars: e.bars, row: all.indexOf(pitch(e)) })) }
}

/** How many peaks a second has. */
const PEAKS = 100
const known = new WeakMap<AudioBuffer, Float32Array>()

function peaksOf(sound: AudioBuffer): Float32Array {
  const old = known.get(sound)
  if (old) return old
  const step = sound.sampleRate / PEAKS
  const peaks = new Float32Array(Math.ceil(sound.length / step))
  const data = sound.getChannelData(0)
  // Every fourth sample shows the shape well enough.
  for (let i = 0; i < data.length; i += 4) {
    const at = Math.floor(i / step)
    peaks[at] = Math.max(peaks[at]!, Math.abs(data[i]!))
  }
  known.set(sound, peaks)
  return peaks
}
