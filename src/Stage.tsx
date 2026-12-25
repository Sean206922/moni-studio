import { X } from 'lucide-react'
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { RoomEvent } from '../room/protocol'
import { audioNameOf, blockIdOf, secondsPerBar, type Clip, type Track } from '../shared/song'
import { soundOf } from '../shared/warp'
import { clipHue } from './hue'
import { midiOf } from './notes'
import type { Session, SessionState } from './session'
import { heardAt, litSpans, piecesOf, placeIn, type Heard } from './sounding'

/** Code that comes up is shown this many bars before, so that gaps do not make the page jump. */
const AHEAD = 2
/** What the strip below the code covers, before and after now. */
const [PAST, NEXT] = [1, 3]
const SIZES = [30, 26, 22, 19, 17, 15, 13, 12]

/** The song as code while it plays: one field per track that is heard, instead of the timeline. For watching, not for editing. */
export function Stage({ session, state }: { session: Session; state: SessionState }) {
  const [heard, setHeard] = useState<Heard[]>([])
  const { song } = session.ai
  useEffect(() => {
    let known = ''
    let frame = requestAnimationFrame(function tick() {
      const now = heardAt(session.ai.song, session.playhead, AHEAD)
      const key = now.map(({ track, clip, isOn }) => `${track.id} ${clip.id} ${isOn}`).join()
      if (key !== known) setHeard(now)
      known = key
      frame = requestAnimationFrame(tick)
    })
    return () => cancelAnimationFrame(frame)
    // Clips, names and colors come from the song.
  }, [session, song])

  // One of the clips may just have been deleted.
  const fields = heard.filter(({ clip, track }) => song.tracks.some((t) => t.id === track.id && t.clips.some((c) => c.id === clip.id)))
  const columns = fields.length <= 1 ? 1 : fields.length <= 4 ? 2 : fields.length <= 9 ? 3 : 4
  return (
    <main className="stage" aria-label="现场" style={{ gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))` }}>
      {fields.map((field, i) => (
        // The last one takes what is left of its row.
        <Field key={field.track.id} {...field} span={i === fields.length - 1 ? columns - (i % columns) : 1} session={session} state={state} />
      ))}
      {fields.length === 0 && <p className="nothing">播放头处没有片段</p>}
      <button className="icon leave" aria-label="关闭现场" data-hint="回到时间线　L" onClick={() => session.setPanels({ stage: false })}>
        <X size={16} />
      </button>
    </main>
  )
}

function Field({ track, index, clip, isOn, span, session, state }: Heard & { span: number; session: Session; state: SessionState }) {
  const id = blockIdOf(clip.src)
  const code = id === null ? null : session.ai.codeOf(id)
  const events = id === null ? undefined : session.notesIn(id)
  return (
    <button
      className={`field ${clipHue(clip, track, index)}${isOn ? '' : ' next'}`}
      style={{ gridColumn: `span ${span}` }}
      data-hint="单击 在时间线上编辑"
      onClick={() => {
        session.setPanels({ stage: false })
        // A draft is not in the song yet, so it cannot be selected.
        if (state.song.tracks.some((t) => t.clips.some((c) => c.id === clip.id))) session.pick([clip.id])
      }}
    >
      <span className="field-title">
        {track.name}
        <small>{clip.name ?? id ?? audioNameOf(clip.src)}</small>
      </span>
      {code !== null && <Lines key={code} code={code} events={events} clip={clip} session={session} />}
      <Strip track={track} session={session} isTall={code === null} />
    </button>
  )
}

/** The code as large as fits. What is heard gets a frame, without React, because that happens many times a second. */
function Lines({ code, events, clip, session }: { code: string; events: RoomEvent[] | undefined; clip: Clip; session: Session }) {
  const ref = useRef<HTMLPreElement>(null)
  const pieces = useMemo(() => piecesOf(code, events ?? []), [code, events])

  useLayoutEffect(() => {
    const box = ref.current!
    const fit = () => {
      for (const size of SIZES) {
        box.style.fontSize = `${size}px`
        if (box.scrollHeight <= box.clientHeight) break
      }
    }
    const watch = new ResizeObserver(fit)
    watch.observe(box)
    fit()
    return () => watch.disconnect()
  }, [code])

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
      let first: HTMLElement | undefined
      for (const { element, at } of words) {
        const isLit = lit.some(([from, to]) => from <= at && at < to)
        element.classList.toggle('lit', isLit)
        if (isLit) first ??= element
      }
      // Long code does not fit even when it is small.
      if (first && box.scrollHeight > box.clientHeight && (first.offsetTop < box.scrollTop || first.offsetTop + first.offsetHeight > box.scrollTop + box.clientHeight)) box.scrollTop = first.offsetTop - box.clientHeight / 3
    })
    return () => cancelAnimationFrame(frame)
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
function Strip({ track, session, isTall }: { track: Track; session: Session; isTall: boolean }) {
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
          const row = height / Math.max(3, rows.count)
          const passed = Math.max(0, Math.floor((Math.max(start, now - PAST) - begin) / loop))
          for (let base = begin + passed * loop; base < Math.min(end, now + NEXT); base += loop)
            for (const note of rows.notes) {
              const from = base + (clip.reverse ? loop - note.start - note.bars : note.start)
              const to = Math.min(end, from + note.bars)
              if (from < start - 1e-6 || from >= end || to < now - PAST || from > now + NEXT) continue
              const isOn = from <= now && now < to
              pen.fillStyle = isOn ? light : hue
              pen.globalAlpha = isOn ? 1 : 0.75
              pen.fillRect(x(from), note.row * row + 1, Math.max(1.5, (to - from) * scale - 1), Math.max(1, row - 2))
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
  return <canvas ref={ref} className={isTall ? 'strip tall' : 'strip'} aria-hidden="true" />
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
