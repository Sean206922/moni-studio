import { AArrowDown, AArrowUp, X } from 'lucide-react'
import { Fragment, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type PointerEvent } from 'react'
import type { RoomEvent } from '../room/protocol'
import { audioNameOf, blockIdOf, secondsPerBar, type Clip, type Track } from '../shared/song'
import { soundOf } from '../shared/warp'
import { trackHue } from './hue'
import { MOD } from './keys'
import { midiOf } from './notes'
import type { Session, SessionState } from './session'
import { lanesAt, linesOf, litSpans, placeIn, type Lane } from './sounding'
import { columnsFor, evenSizes, keepSizes, MAX_COLUMNS, rowLengths, shared, sizesOf, type Sizes } from './stageLayout'
import { t } from '../shared/text'

/** What the notes and waveforms cover, before and after now. All tracks share it, so the present is one line down the page. */
const [PAST, NEXT] = [1, 3]
/** Notes do not get higher than this many pixels. */
const MAX_ROW = 28
const LETTERS = [10, 32] as const

/** The song as code while it plays, instead of the timeline: every track keeps its place from start to end. For watching, not for editing. */
export function Stage({ session, state }: { session: Session; state: SessionState }) {
  const [lanes, setLanes] = useState<Lane[]>([])
  const [large, setLarge] = useState<string | null>(null)
  const [width, setWidth] = useState(0)
  const [, setResized] = useState(0)
  const main = useRef<HTMLElement>(null)
  const { song } = session.ai
  const { loop, panels } = state
  useEffect(() => {
    let known = ''
    let frame = requestAnimationFrame(function tick() {
      frame = requestAnimationFrame(tick)
      const now = lanesAt(session.ai.song, session.playhead, loop.on ? loop : null)
      const key = now.map(({ clip, isOn }) => `${clip?.id} ${isOn}`).join()
      if (key !== known) setLanes(now)
      known = key
    })
    return () => cancelAnimationFrame(frame)
    // Clips, names and mutes come from the song.
  }, [session, song, loop])

  useEffect(() => {
    const watch = new ResizeObserver(([entry]) => setWidth(entry!.contentRect.width))
    watch.observe(main.current!)
    let wanted: number | undefined
    const onWheel = (e: WheelEvent) => {
      if (!e.ctrlKey && !e.metaKey) return
      e.preventDefault()
      const now = session.state.panels.stageLetters
      if (wanted === undefined || Math.round(wanted) !== now) wanted = now
      wanted = Math.max(LETTERS[0], Math.min(LETTERS[1], wanted * Math.exp(-e.deltaY * 0.001)))
      if (Math.round(wanted) !== now) session.setPanels({ stageLetters: Math.round(wanted) })
    }
    // React listens passively, and then the browser would zoom the whole page as well.
    const view = main.current!
    view.addEventListener('wheel', onWheel, { passive: false })
    return () => {
      watch.disconnect()
      view.removeEventListener('wheel', onWheel)
    }
  }, [session])

  // One of the tracks may just have been deleted.
  const shown = lanes.filter(({ track }) => song.tracks.some((t) => t.id === track.id))
  const isOneLarge = shown.some(({ track }) => track.id === large)
  const isTiles = panels.stageView === 'tiles'
  const columns = isTiles ? columnsFor(shown.length, width, panels.stageColumns) : 1
  const lengths = rowLengths(shown.length, columns)
  const places = `${panels.stageView} ${lengths.join()}`
  const kept = sizesOf(state.name, places)
  const sizes = kept ?? evenSizes(lengths)
  const resize = (change: Partial<Sizes>) => {
    keepSizes(state.name, places, { ...sizes, ...change })
    setResized((n) => n + 1)
  }
  const usual = isTiles ? 168 : 96

  const voice = (lane: Lane, size = '', weight = 1) => (
    <LaneView
      key={lane.track.id}
      lane={lane}
      size={size}
      weight={weight}
      split={isTiles && !isOneLarge ? undefined : sizes.split}
      onSplit={(split) => resize({ split })}
      onLarge={() => setLarge(lane.track.id === large ? null : lane.track.id)}
      session={session}
      state={state}
    />
  )
  let first = 0
  return (
    <main ref={main} className={`stage ${isTiles && !isOneLarge ? 'tiles' : 'rows'}`} aria-label={t('现场')} style={{ '--letters': `${panels.stageLetters}px` } as CSSProperties}>
      <div className="stage-bar">
        <div className="ab" role="group" aria-label={t('排列')}>
          <button aria-pressed={isTiles} data-hint={t('方格　V')} onClick={() => session.setPanels({ stageView: 'tiles' })}>
            {t('方格')}
          </button>
          <button aria-pressed={!isTiles} data-hint={t('横排　V')} onClick={() => session.setPanels({ stageView: 'rows' })}>
            {t('横排')}
          </button>
        </div>
        {isTiles && (
          <label>
            {t('列数')}
            <select value={panels.stageColumns} onChange={(e) => session.setPanels({ stageColumns: Number(e.target.value) })}>
              <option value={0}>{t('自动')}</option>
              {Array.from({ length: MAX_COLUMNS }, (_, i) => (
                <option key={i} value={i + 1}>
                  {i + 1}
                </option>
              ))}
            </select>
          </label>
        )}
        <div className="letters" role="group" aria-label={t('字号')} data-hint={t('字号　{0} 滚轮', MOD)}>
          <button className="icon" aria-label={t('缩小字号')} disabled={panels.stageLetters <= LETTERS[0]} onClick={() => session.setPanels({ stageLetters: panels.stageLetters - 1 })}>
            <AArrowDown size={16} />
          </button>
          {panels.stageLetters}
          <button className="icon" aria-label={t('放大字号')} disabled={panels.stageLetters >= LETTERS[1]} onClick={() => session.setPanels({ stageLetters: panels.stageLetters + 1 })}>
            <AArrowUp size={16} />
          </button>
        </div>
        {kept && (
          <button className="plain" data-hint={t('所有轨道恢复一样大')} onClick={() => resize(evenSizes(lengths))}>
            {t('还原大小')}
          </button>
        )}
        <button className="icon leave" aria-label={t('关闭现场')} data-hint={t('回到时间线　L')} onClick={() => session.setPanels({ stage: false })}>
          <X size={16} />
        </button>
      </div>
      <div className="voices">
        {isOneLarge
          ? shown.map((lane) => voice(lane, lane.track.id === large ? ' large' : ' thin'))
          : lengths.map((length, row) => {
              const lanes = shown.slice(first, (first += length))
              const weights = sizes.cells[row]!
              return (
                <Fragment key={row}>
                  {row > 0 && <Grip axis="y" label={t('行高')} weights={sizes.rows} index={row - 1} min={56} onChange={(rows) => resize({ rows })} />}
                  <div className="voice-row" style={{ flexGrow: sizes.rows[row], minHeight: Math.max(56, usual * sizes.rows[row]!) }}>
                    {lanes.map((lane, i) => (
                      <Fragment key={lane.track.id}>
                        {i > 0 && <Grip axis="x" label={t('列宽')} weights={weights} index={i - 1} min={120} onChange={(cells) => resize({ cells: sizes.cells.map((old, r) => (r === row ? cells : old)) })} />}
                        {voice(lane, '', weights[i])}
                      </Fragment>
                    ))}
                  </div>
                </Fragment>
              )
            })}
      </div>
      {song.tracks.length === 0 && <p className="nothing">{t('没有轨道')}</p>}
    </main>
  )
}

/** The line between two neighbours. What one gains, the other one loses. */
function Grip({ axis, label, weights, index, min, onChange }: { axis: 'x' | 'y'; label: string; weights: number[]; index: number; min: number; onChange: (weights: number[]) => void }) {
  const from = useRef<{ at: number; first: number; both: number } | null>(null)
  const measure = (grip: Element) => {
    const [a, b] = [grip.previousElementSibling!, grip.nextElementSibling!].map((e) => e.getBoundingClientRect()[axis === 'x' ? 'width' : 'height'])
    return { first: a!, both: a! + b! }
  }
  const set = (first: number, both: number) => onChange(shared(weights, index, Math.max(min, Math.min(both - min, first)) / both))
  const placeOf = (e: PointerEvent) => (axis === 'x' ? e.clientX : e.clientY)
  return (
    <div
      className={`grip ${axis}`}
      role="separator"
      aria-orientation={axis === 'x' ? 'vertical' : 'horizontal'}
      aria-label={label}
      aria-valuenow={Math.round((weights[index]! / (weights[index]! + weights[index + 1]!)) * 100)}
      tabIndex={0}
      data-hint={t('拖动 调整{0}　双击 平均', label)}
      onPointerDown={(e) => {
        e.currentTarget.setPointerCapture(e.pointerId)
        from.current = { at: placeOf(e), ...measure(e.currentTarget) }
      }}
      onPointerMove={(e) => from.current && set(from.current.first + placeOf(e) - from.current.at, from.current.both)}
      onPointerUp={() => (from.current = null)}
      onPointerCancel={() => (from.current = null)}
      onDoubleClick={() => onChange(shared(weights, index, 0.5))}
      onKeyDown={(e) => {
        const step = { x: ['ArrowLeft', 'ArrowRight'], y: ['ArrowUp', 'ArrowDown'] }[axis].indexOf(e.key) * 40 - 20
        if (step < -20) return
        e.stopPropagation()
        e.preventDefault()
        const { first, both } = measure(e.currentTarget)
        set(first + step, both)
      }}
    />
  )
}

interface LaneProps {
  lane: Lane
  size: string
  weight: number
  /** Code and notes side by side, or undefined if the notes are below. */
  split?: number[]
  onSplit: (split: number[]) => void
  onLarge: () => void
  session: Session
  state: SessionState
}

function LaneView({ lane, size, weight, split, onSplit, onLarge, session, state }: LaneProps) {
  const { track, index, clip, isOn, isMuted } = lane
  const name = (c: Clip) => c.name ?? blockIdOf(c.src) ?? audioNameOf(c.src)
  const id = clip ? blockIdOf(clip.src) : null
  const code = id === null ? null : session.ai.codeOf(id)
  const events = id === null ? undefined : session.notesIn(id)
  return (
    <section className={`voice ${trackHue(track, index)}${isOn && !isMuted ? '' : ' waits'}${clip && id === null ? ' sound' : ''}${size}`} aria-label={track.name} style={{ flexGrow: weight }}>
      <button className="voice-head" aria-expanded={size === ' large'} data-hint={size === ' large' ? t('单击 还原') : t('单击 放大这条轨道')} onClick={onLarge}>
        <strong>{track.name}</strong>
        {clip && <small>{name(clip)}</small>}
        {isMuted && <small>{t('静音')}</small>}
      </button>
      <button
        className="voice-code"
        aria-label={clip && t('在时间线上编辑 {0}', name(clip))}
        data-hint={t('单击 在时间线上编辑')}
        disabled={!clip}
        style={split && { flexGrow: split[0] }}
        onClick={() => {
          session.setPanels({ stage: false })
          // A draft is not in the song yet, so it cannot be selected.
          if (state.song.tracks.some((t) => t.clips.some((c) => c.id === clip!.id))) session.pick([clip!.id])
        }}
      >
        {clip && code !== null && <Lines key={code} code={code} letters={state.panels.stageLetters} events={events} isOn={isOn && !isMuted} clip={clip} session={session} />}
      </button>
      {split && size !== ' thin' && <Grip axis="x" label={t('代码宽度')} weights={split} index={0} min={120} onChange={onSplit} />}
      <Strip track={track} weight={split?.[1]} session={session} />
    </section>
  )
}

/** What is heard gets a frame, without React, because that happens many times a second. */
function Lines({ code, letters, events, isOn, clip, session }: { code: string; letters: number; events: RoomEvent[] | undefined; isOn: boolean; clip: Clip; session: Session }) {
  const ref = useRef<HTMLPreElement>(null)
  const lines = useMemo(() => linesOf(code.trimEnd(), events ?? []), [code, events])

  // Where not all of it fits, the lines go that never light up.
  useLayoutEffect(() => {
    const box = ref.current!
    const fit = () => {
      box.classList.remove('folded')
      if (box.scrollHeight > box.clientHeight + 1 && lines.some((l) => l.canLight)) box.classList.add('folded')
    }
    const watch = new ResizeObserver(fit)
    watch.observe(box)
    fit()
    return () => watch.disconnect()
  }, [lines, letters])

  useEffect(() => {
    if (!events || !isOn) return
    const box = ref.current!
    const words = [...box.querySelectorAll<HTMLElement>('[data-at]')].map((element) => ({ element, at: Number(element.dataset.at) }))
    const bars = session.ai.song.blocks[blockIdOf(clip.src)!]?.bars ?? clip.bars
    let known = ''
    let movedAt = -Infinity
    let frame = requestAnimationFrame(function tick() {
      frame = requestAnimationFrame(tick)
      const at = session.player.playing ? placeIn(clip, session.playhead, bars) : null
      const lit = at === null ? [] : litSpans(events, at)
      const key = lit.join(' ')
      if (key === known) return
      known = key
      const on: HTMLElement[] = []
      const fresh: HTMLElement[] = []
      for (const { element, at } of words) {
        const isLit = lit.some(([from, to]) => from <= at && at < to)
        if (isLit) (element.classList.contains('lit') ? on : fresh).push(element)
        element.classList.toggle('lit', isLit)
      }
      if (box.scrollHeight <= box.clientHeight) return
      const isSeen = (e: HTMLElement) => e.offsetTop >= box.scrollTop && e.offsetTop + e.offsetHeight <= box.scrollTop + box.clientHeight
      // Long code follows what moves, but not more than once a bar, or nobody can read it.
      const isLost = ![...on, ...fresh].some(isSeen)
      const isElsewhere = fresh.length > 0 && !fresh.some(isSeen) && Math.abs(session.playhead - movedAt) >= 1
      const target = fresh[0] ?? on[0]
      if (!target || !(isLost || isElsewhere)) return
      box.scrollTop = target.offsetTop - box.clientHeight / 3
      movedAt = session.playhead
    })
    return () => {
      cancelAnimationFrame(frame)
      for (const { element } of words) element.classList.remove('lit')
    }
  }, [events, isOn, lines, clip, session])

  return (
    <pre ref={ref}>
      {lines.map(({ pieces, canLight }, i) => (
        <span key={i} className={canLight ? 'line' : 'line still'}>
          {pieces.length === 0 ? '\n' : pieces.map(({ from, text, canLight }) => (canLight ? <b key={from} data-at={from}>{text}</b> : <span key={from}>{text}</span>))}
        </span>
      ))}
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
function Strip({ track, weight, session }: { track: Track; weight?: number; session: Session }) {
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
  return <canvas ref={ref} className="strip" style={{ flexGrow: weight }} aria-hidden="true" />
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
