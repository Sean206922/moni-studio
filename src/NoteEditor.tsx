import { Grid3x3, Plus } from 'lucide-react'
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react'
import { DRUMS } from '../shared/drums'
import { blockSrc } from '../shared/song'
import { voicesOf } from './knobs'
import { Menu, type MenuState } from './Menu'
import { addVoice, keyOf, midiOf, nameOf, orderOf, readNotes, isWord, tidy, TICKS, usesFlats, writeNotes, type Note } from './notes'
import type { Session, SessionState } from './session'
import { t } from '../shared/text'

const KEYS = 56
const ROW = 14
const ZOOM = 4
const STEP_ROW = 24
const HEAD = 20
const VELOCITY = 52
const [LOWEST, HIGHEST] = [21, 108]
const NARROWEST_BAR = 150
/** How near the right end a drag changes the length. */
const EDGE = 6

const GRIDS: [number, string][] = [
  [1 / 4, '1/4'],
  [1 / 8, '1/8'],
  [1 / 12, t('1/8 三连音')],
  [1 / 16, '1/16'],
  [1 / 24, t('1/16 三连音')],
  [1 / 32, '1/32'],
]

interface Props {
  session: Session
  state: SessionState
  id: string
  voice: number | null
  onVoice: (voice: number) => void
}

/** Notes instead of code, for one sound of a block. Every change is written into the code at once. */
export function NoteEditor({ session, state, id, voice, onVoice }: Props) {
  const code = state.blocks[id]!.draft
  const { bars } = state.song.blocks[id]!
  const voices = voicesOf(code) ?? []
  const at = Math.min(voice ?? 0, Math.max(0, voices.length - 1))
  const sheet = readNotes(code, at, bars)
  const [grid, setGrid] = useState(1 / 16)
  const [menu, setMenu] = useState<MenuState | null>(null)
  const closeMenu = useCallback(() => setMenu(null), [])
  const write = (notes: Note[]) => session.rewrite(id, writeNotes(code, at, bars, notes))
  const add = (line: string) => {
    session.rewrite(id, addVoice(code, line))
    onVoice(voices.length)
  }
  return (
    <div className="roll" tabIndex={-1}>
      <div className="roll-bar">
        <div className="chips" role="group" aria-label={t('声音')}>
          {voices.map((v, i) => (
            <button key={i} aria-pressed={i === at} onClick={() => onVoice(i)}>
              {v.name}
            </button>
          ))}
        </div>
        <button
          className="icon"
          aria-label={t('添加声音')}
          data-hint={t('添加声音')}
          onClick={(e) =>
            setMenu({
              x: e.clientX,
              y: e.clientY,
              groups: [
                [
                  { label: t('旋律'), run: () => add('note("~").s("triangle").decay(.3).sustain(.2)') },
                  { label: t('贝斯'), run: () => add('note("~").s("sawtooth").lpf(600).decay(.3).sustain(.4)') },
                  { label: t('和弦'), run: () => add('note("~").s("supersaw").attack(.03).release(.3).lpf(1800).gain(.4)') },
                  { label: t('鼓组'), run: () => add('s("~")') },
                ],
              ],
            })
          }
        >
          <Plus size={14} />
        </button>
        {'kind' in sheet && (
          <>
            <label className="push" data-hint={t('音符的网格')}>
              {t('网格')}{' '}
              <select aria-label={t('音符网格')} value={grid} onChange={(e) => setGrid(Number(e.target.value))}>
                {GRIDS.map(([value, label]) => (
                  <option key={label} value={value}>
                    {label}
                  </option>
                ))}
              </select>
            </label>
            {sheet.kind === 'notes' && (
              <button className="plain" data-hint={t('把音符的起点对齐到网格')} onClick={() => write(sheet.notes.map((n) => ({ ...n, start: Math.round(n.start / (grid * TICKS)) * grid * TICKS })))}>
                <Grid3x3 size={12} /> {t('量化')}
              </button>
            )}
          </>
        )}
      </div>
      {!('kind' in sheet) ? (
        <div className="nothing">
          <p>{voices.length === 0 ? t('没有声音') : sheet.reason}</p>
          <button className="plain" onClick={() => session.showTab('code')}>
            {t('打开代码')}
          </button>
        </div>
      ) : (
        <Sheet key={`${id} ${at} ${sheet.kind}`} session={session} id={id} grid={Math.round(grid * TICKS)} bars={bars} sheet={sheet} onWrite={write} onMenu={setMenu} />
      )}
      {menu && <Menu {...menu} onClose={closeMenu} />}
    </div>
  )
}

interface SheetProps {
  session: Session
  id: string
  /** In ticks. */
  grid: number
  bars: number
  sheet: { kind: 'notes' | 'steps'; notes: Note[]; hasVelocity: boolean }
  onWrite: (notes: Note[]) => void
  onMenu: (menu: MenuState) => void
}

/** Copied notes, counted from the line of the grid before the first one. */
let copied: { notes: Note[] } | null = null

type Drag =
  /** `made` is a note that this press has just put down. */
  | { kind: 'move'; tick: number; row: number; from: Note[]; keys: Set<string>; made: boolean; moved: boolean }
  | { kind: 'length'; tick: number; from: Note[]; keys: Set<string> }
  | { kind: 'box'; x: number; y: number }
  | { kind: 'paint'; on: boolean; row: number; notes: Note[] }
  | { kind: 'velocity'; notes: Note[] }

function Sheet({ session, id, grid, bars, sheet, onWrite, onMenu }: SheetProps) {
  const { kind, hasVelocity } = sheet
  const isSteps = kind === 'steps'
  const scroller = useRef<HTMLDivElement>(null)
  const canvas = useRef<SVGSVGElement>(null)
  const levels = useRef<SVGSVGElement>(null)
  const playhead = useRef<SVGLineElement>(null)
  const drag = useRef<Drag | null>(null)
  const [width, setWidth] = useState(0)
  const [zoom, setZoom] = useState(1)
  /** What is being drawn right now, before it is written. */
  const [draft, setDraft] = useState<Note[] | null>(null)
  const [picked, setPicked] = useState<Set<string>>(new Set())
  const [box, setBox] = useState<{ x: number; y: number; w: number; h: number } | null>(null)
  /** Lines of the drum machine that have no hit yet, so that the code does not know them. */
  const [empty, setEmpty] = useState<string[]>([])
  const lastLength = useRef(grid)
  const notes = draft ?? sheet.notes

  const barWidth = Math.max(NARROWEST_BAR, (width - KEYS - 2) / bars) * zoom
  const total = bars * TICKS
  const xOf = (tick: number) => KEYS + (tick / TICKS) * barWidth
  const sounds = isSteps ? [...new Set([...sheet.notes.map((n) => n.value), ...notes.map((n) => n.value), ...empty])].toSorted((a, b) => orderOf(a) - orderOf(b)) : []
  const rowHeight = isSteps ? STEP_ROW : ROW
  const rows = isSteps ? sounds.length : HIGHEST - LOWEST + 1
  const rowOf = (note: Note) => (isSteps ? sounds.indexOf(note.value) : HIGHEST - midiOf(note.value)!)
  const flats = usesFlats(sheet.notes)
  const height = rows * rowHeight

  useLayoutEffect(() => {
    const view = scroller.current!
    const watch = new ResizeObserver(() => setWidth(view.clientWidth))
    watch.observe(view)
    if (!isSteps) {
      const pitches = sheet.notes.map((n) => midiOf(n.value)!)
      const middle = pitches.length > 0 ? (Math.min(...pitches) + Math.max(...pitches)) / 2 : 60
      view.scrollTop = (HIGHEST - middle) * ROW - (view.clientHeight - VELOCITY - HEAD) / 2
    }
    return () => watch.disconnect()
    // Only when it opens: afterwards the user decides where to look.
  }, [])

  // React listens to the wheel passively, and then the whole page would zoom.
  useEffect(() => {
    const view = scroller.current!
    const onWheel = (e: WheelEvent) => {
      if (!e.ctrlKey && !e.metaKey) return
      e.preventDefault()
      setZoom((z) => Math.min(ZOOM, Math.max(1, z * Math.exp(-e.deltaY / 400))))
    }
    view.addEventListener('wheel', onWheel, { passive: false })
    return () => view.removeEventListener('wheel', onWheel)
  }, [])

  // Where the clip that is open plays right now.
  useEffect(() => {
    let frame = requestAnimationFrame(function tick() {
      const line = playhead.current!
      const clip = session.selectedClip?.clip
      const inside = clip && clip.src === blockSrc(id) && !clip.reverse && session.playhead >= clip.startBar && session.playhead < clip.startBar + clip.bars
      line.style.visibility = inside && session.player.playing ? 'visible' : 'hidden'
      if (inside) line.setAttribute('transform', `translate(${KEYS + ((session.playhead - clip.startBar + (clip.offset ?? 0)) % bars) * barWidth} 0)`)
      frame = requestAnimationFrame(tick)
    })
    return () => cancelAnimationFrame(frame)
  }, [session, id, bars, barWidth])

  const commit = (next: Note[]) => {
    setDraft(null)
    const now = tidy(next)
    if (JSON.stringify(now) !== JSON.stringify(sheet.notes)) onWrite(now)
  }

  const pointAt = (e: { clientX: number; clientY: number }) => {
    const frame = canvas.current!.getBoundingClientRect()
    const [x, y] = [e.clientX - frame.left, e.clientY - frame.top]
    return { x, y, tick: ((x - KEYS) / barWidth) * TICKS, row: Math.floor(y / rowHeight) }
  }
  const down = (tick: number) => Math.floor(tick / grid + 1e-6) * grid
  const near = (tick: number) => Math.round(tick / grid) * grid
  const valueAt = (row: number) => (isSteps ? sounds[row]! : nameOf(HIGHEST - row, flats))
  const noteAt = (tick: number, row: number) => sheet.notes.findLast((n) => rowOf(n) === row && n.start <= tick && tick < n.start + (isSteps ? grid : n.length))
  const hear = (value: string) => void session.hear(value)

  const press = (e: PointerEvent<SVGSVGElement>) => {
    const { x, y, tick, row } = pointAt(e)
    if (row < 0 || row >= rows || tick >= total) return
    if (x < KEYS) return e.button === 0 ? hear(valueAt(row)) : undefined
    const hit = noteAt(tick, row)
    // The right button wipes notes away, as in FL Studio.
    if (e.button === 2) {
      if (hit) commit(sheet.notes.filter((n) => n !== hit && !(picked.has(keyOf(hit)) && picked.has(keyOf(n)))))
      return
    }
    if (e.button !== 0) return
    e.currentTarget.setPointerCapture(e.pointerId)
    if (isSteps) {
      drag.current = { kind: 'paint', on: !hit, row, notes: sheet.notes }
      if (!hit) hear(valueAt(row))
      return paint(tick)
    }
    if (hit) {
      const key = keyOf(hit)
      if (e.shiftKey) return setPicked(new Set(picked.has(key) ? [...picked].filter((k) => k !== key) : [...picked, key]))
      const keys = picked.has(key) ? picked : new Set([key])
      setPicked(keys)
      lastLength.current = hit.length
      hear(hit.value)
      const isEnd = xOf(hit.start + hit.length) - x < Math.min(EDGE, (xOf(hit.length) - KEYS) / 3)
      drag.current = isEnd ? { kind: 'length', tick, from: sheet.notes, keys } : { kind: 'move', tick, row, from: sheet.notes, keys, made: false, moved: false }
      return
    }
    if (e.shiftKey || e.ctrlKey || e.metaKey) {
      drag.current = { kind: 'box', x, y }
      return
    }
    const start = down(tick)
    const note: Note = { start, length: Math.min(total - start, lastLength.current), value: valueAt(row), velocity: 1 }
    const next = [...sheet.notes, note]
    const keys = new Set([keyOf(note)])
    setPicked(keys)
    setDraft(next)
    hear(note.value)
    drag.current = { kind: 'move', tick, row, from: next, keys, made: true, moved: false }
  }

  const paint = (tick: number) => {
    const d = drag.current
    if (d?.kind !== 'paint' || tick < 0 || tick >= total) return
    const [start, value] = [down(tick), sounds[d.row]!]
    const others = d.notes.filter((n) => n.value !== value || n.start < start || n.start >= start + grid)
    // Beside a note at the same time, the new one takes its velocity.
    const velocity = d.notes.find((n) => n.start === start)?.velocity ?? 1
    d.notes = d.on ? [...others, { start, length: grid, value, velocity }] : others
    setDraft(d.notes)
  }

  const move = (e: PointerEvent) => {
    const d = drag.current
    if (!d) return
    const { x, y, tick, row } = pointAt(e)
    if (d.kind === 'paint') return paint(tick)
    if (d.kind === 'velocity') return setLevel(e)
    if (d.kind === 'box') {
      const area = { x: Math.min(x, d.x), y: Math.min(y, d.y), w: Math.abs(x - d.x), h: Math.abs(y - d.y) }
      setBox(area)
      const inside = sheet.notes.filter((n) => {
        const top = rowOf(n) * rowHeight
        return xOf(n.start) < area.x + area.w && xOf(n.start + n.length) > area.x && top < area.y + area.h && top + rowHeight > area.y
      })
      return setPicked(new Set(inside.map(keyOf)))
    }
    if (d.kind === 'length') {
      const by = near(tick - d.tick)
      return setDraft(
        d.from.map((n) => {
          if (!d.keys.has(keyOf(n))) return n
          const length = Math.min(total - n.start, Math.max(Math.min(grid, n.length), n.length + by))
          lastLength.current = length
          return { ...n, length }
        }),
      )
    }
    const [by, up] = [near(tick - d.tick), d.row - row]
    if (by === 0 && up === 0 && !d.moved) return
    d.moved = true
    setDraft(shifted(d.from, d.keys, by, up))
  }

  /** Moves notes together, no further than all of them fit. */
  const shifted = (from: Note[], keys: Set<string>, by: number, up: number) => {
    const chosen = from.filter((n) => keys.has(keyOf(n)))
    if (chosen.length === 0) return from
    const pitches = chosen.map((n) => midiOf(n.value)!)
    const steps = Math.max(LOWEST - Math.min(...pitches), Math.min(HIGHEST - Math.max(...pitches), up))
    const time = Math.max(-Math.min(...chosen.map((n) => n.start)), Math.min(total - grid - Math.max(...chosen.map((n) => n.start)), by))
    const moved = chosen.map((n) => {
      const start = n.start + time
      return { ...n, start, length: Math.min(n.length, total - start), value: steps === 0 ? n.value : nameOf(midiOf(n.value)! + steps, flats) }
    })
    setPicked(new Set(moved.map(keyOf)))
    return [...from.filter((n) => !keys.has(keyOf(n))), ...moved]
  }

  const release = () => {
    const d = drag.current
    drag.current = null
    setBox(null)
    if (d && draft) commit(draft)
  }
  const cancel = () => {
    drag.current = null
    setDraft(null)
    setBox(null)
  }

  /** The height of the mouse is the velocity of what starts there, or of everything selected. */
  const setLevel = (e: PointerEvent) => {
    const d = drag.current
    if (d?.kind !== 'velocity') return
    const { tick } = pointAt(e)
    const frame = levels.current!.getBoundingClientRect()
    const level = Math.min(1, Math.max(0.05, Number(((frame.bottom - e.clientY - 2) / (VELOCITY - 6)).toFixed(2))))
    const starts = [...new Set(d.notes.map((n) => n.start))]
    const start = starts.findLast((s) => s <= tick + 4)
    if (start === undefined) return
    const together = d.notes.some((n) => n.start === start && picked.has(keyOf(n))) ? d.notes.filter((n) => picked.has(keyOf(n))).map((n) => n.start) : [start]
    d.notes = d.notes.map((n) => (together.includes(n.start) ? { ...n, velocity: level } : n))
    setDraft(d.notes)
  }

  /** The next line of the grid behind the notes. */
  const endOf = (some: Note[]) => Math.ceil(Math.max(...some.map((n) => n.start + n.length)) / grid - 1e-6) * grid
  const paste = ({ notes: some }: { notes: Note[] }, at: number) => {
    const copies = some.flatMap((n) => (n.start + at < total ? [{ ...n, start: n.start + at, length: Math.min(n.length, total - n.start - at) }] : []))
    if (copies.length === 0) return
    setPicked(new Set(copies.map(keyOf)))
    commit([...sheet.notes, ...copies])
  }

  /** Keys can carry a note out of sight. */
  const reveal = (note: Note) => {
    const view = scroller.current!
    const top = rowOf(note) * rowHeight
    const seen = view.clientHeight - HEAD - VELOCITY
    if (top < view.scrollTop) view.scrollTop = top
    else if (top + rowHeight > view.scrollTop + seen) view.scrollTop = top + rowHeight - seen
  }

  const onKeyDown = (e: KeyboardEvent) => {
    const isMod = e.ctrlKey || e.metaKey
    const chosen = sheet.notes.filter((n) => picked.has(keyOf(n)))
    const step = { ArrowLeft: [-grid, 0], ArrowRight: [grid, 0], ArrowUp: [0, e.shiftKey ? 12 : 1], ArrowDown: [0, e.shiftKey ? -12 : -1] }[e.key]
    if (e.key === 'Escape' && (drag.current || picked.size > 0)) {
      cancel()
      setPicked(new Set())
    } else if (isMod && e.key.toLowerCase() === 'a') setPicked(new Set(sheet.notes.map(keyOf)))
    else if (isMod && e.key.toLowerCase() === 'v' && !isSteps && copied) paste(copied, chosen.length > 0 ? endOf(chosen) : 0)
    else if (isSteps || chosen.length === 0) return
    else if (isMod && /^[xc]$/i.test(e.key)) {
      const from = down(Math.min(...chosen.map((n) => n.start)))
      copied = { notes: chosen.map((n) => ({ ...n, start: n.start - from })) }
      if (e.key.toLowerCase() === 'x') commit(sheet.notes.filter((n) => !picked.has(keyOf(n))))
    }
    else if (e.key === 'Delete' || e.key === 'Backspace') commit(sheet.notes.filter((n) => !picked.has(keyOf(n))))
    else if (step) {
      const next = shifted(sheet.notes, picked, step[0]!, step[1]!)
      commit(next)
      reveal(next.at(-1)!)
    }
    else if (isMod && e.key.toLowerCase() === 'd') {
      const from = down(Math.min(...chosen.map((n) => n.start)))
      paste({ notes: chosen.map((n) => ({ ...n, start: n.start - from })) }, endOf(chosen))
    } else return
    e.preventDefault()
    e.stopPropagation()
  }

  const lines = Array.from({ length: Math.round(total / grid) + 1 }, (_, i) => i * grid)
  const starts = [...new Map(notes.map((n) => [n.start, n])).values()]
  const known = [...DRUMS.map(({ name, label }) => ({ name, label: `${label}　${name}` })), ...session.state.audio.filter(isWord).map((name) => ({ name, label: name }))]
  const addRow = (name: string) => setEmpty((rows) => (sounds.includes(name) ? rows : [...rows, name]))
  return (
    <div ref={scroller} className="sheet" tabIndex={0} aria-label={isSteps ? t('步进') : t('钢琴卷帘')} role="application" onKeyDown={onKeyDown}>
      <svg className="roll-head" width={KEYS + barWidth * bars} height={HEAD} aria-hidden>
        {Array.from({ length: bars }, (_, bar) => (
          <text key={bar} x={xOf(bar * TICKS) + 5} y={14}>
            {bar + 1}
          </text>
        ))}
      </svg>
      <svg
        ref={canvas}
        className="roll-notes"
        width={KEYS + barWidth * bars}
        height={height}
        data-hint={isSteps ? t('点击开关　拖动连续绘制') : t('点击添加　拖动移动　拖右边缘改长度　右键删除　Shift 拖动框选')}
        onPointerDown={press}
        onPointerMove={move}
        onPointerUp={release}
        onPointerCancel={cancel}
        onContextMenu={(e) => e.preventDefault()}
      >
        {Array.from({ length: rows }, (_, row) => {
          const midi = HIGHEST - row
          const isDark = isSteps ? row % 2 === 1 : /#/.test(nameOf(midi))
          return <rect key={row} className={isDark ? 'lane-row dark' : 'lane-row'} x={KEYS} y={row * rowHeight} width={barWidth * bars} height={rowHeight} />
        })}
        {lines.map((tick) => (
          <line key={tick} className={tick % TICKS === 0 ? 'bar' : tick % (TICKS / 4) === 0 ? 'beat' : undefined} x1={xOf(tick)} x2={xOf(tick)} y1={0} y2={height} />
        ))}
        {isSteps
          ? sounds.flatMap((sound, row) =>
              lines.slice(0, -1).map((tick) => {
                const isOn = notes.some((n) => n.value === sound && n.start >= tick && n.start < tick + grid)
                const isOdd = Math.floor(tick / (TICKS / 4)) % 2 === 1
                return (
                  <rect
                    key={`${sound} ${tick}`}
                    className={`step${isOn ? ' on' : ''}${isOdd ? ' odd' : ''}`}
                    data-step={`${sound} ${Math.round(tick / grid) + 1}`}
                    x={xOf(tick) + 1.5}
                    y={row * rowHeight + 3}
                    width={xOf(grid) - KEYS - 3}
                    height={rowHeight - 6}
                    rx={2}
                    opacity={isOn ? 0.4 + 0.6 * notes.find((n) => n.value === sound && n.start >= tick && n.start < tick + grid)!.velocity : undefined}
                  />
                )
              }),
            )
          : notes.map((n) => (
              <rect
                key={keyOf(n)}
                className={picked.has(keyOf(n)) ? 'note picked' : 'note'}
                data-note={`${n.value} ${n.start / TICKS} ${n.length / TICKS}`}
                x={xOf(n.start) + 0.5}
                y={rowOf(n) * rowHeight + 0.5}
                width={Math.max(3, xOf(n.length) - KEYS - 1)}
                height={rowHeight - 1}
                rx={2}
                opacity={0.45 + 0.55 * n.velocity}
              />
            ))}
        {box && <rect className="select-box" x={box.x} y={box.y} width={box.w} height={box.h} />}
        <line ref={playhead} className="roll-playhead" y1={0} y2={height} />
      </svg>
      <svg
        ref={levels}
        className="velocity"
        width={KEYS + barWidth * bars}
        height={VELOCITY}
        data-hint={hasVelocity ? t('力度　上下拖动') : t('力度由代码控制')}
        onPointerDown={(e) => {
          if (!hasVelocity || e.button !== 0) return
          e.currentTarget.setPointerCapture(e.pointerId)
          drag.current = { kind: 'velocity', notes: sheet.notes }
          setLevel(e)
        }}
        onPointerMove={setLevel}
        onPointerUp={release}
        onPointerCancel={cancel}
      >
        {hasVelocity &&
          starts.map((n) => {
            const h = n.velocity * (VELOCITY - 6)
            return <rect key={n.start} className="level" x={xOf(n.start) + 1} y={VELOCITY - 2 - h} width={isSteps ? xOf(grid) - KEYS - 3 : 5} height={h} />
          })}
      </svg>
      <span className="velocity-name" style={{ width: KEYS }}>
        {t('力度')}
      </span>
      <div className="roll-keys" style={{ width: KEYS, height }}>
        {isSteps ? (
          sounds.map((sound, row) => (
              <button
                key={sound}
                style={{ top: row * rowHeight, height: rowHeight }}
                data-hint={t('{0}　点击试听　右键 更换', DRUMS.find((d) => d.name === sound.split(':')[0])?.label ?? sound)}
                onClick={() => hear(sound)}
                onContextMenu={(e) => {
                  e.preventDefault()
                  const swap = (to: string) => {
                    setEmpty((rows) => rows.map((r) => (r === sound ? to : r)))
                    commit(sheet.notes.map((n) => (n.value === sound ? { ...n, value: to } : n)))
                  }
                  onMenu({
                    x: e.clientX,
                    y: e.clientY,
                    groups: [
                      [
                        {
                          label: t('删除这一行'),
                          run: () => {
                            setEmpty((rows) => rows.filter((r) => r !== sound))
                            commit(sheet.notes.filter((n) => n.value !== sound))
                          },
                        },
                      ],
                      known.filter(({ name }) => !sounds.includes(name)).map(({ name, label }) => ({ label, run: () => swap(name) })),
                    ],
                  })
                }}
              >
                {sound}
              </button>
            ))
        ) : (
          Array.from({ length: rows }, (_, row) => {
            const name = nameOf(HIGHEST - row)
            return (
              <button
                key={name}
                tabIndex={-1}
                aria-label={name}
                className={/#/.test(name) ? 'black' : undefined}
                style={{ top: row * rowHeight, height: rowHeight }}
                onPointerDown={() => hear(name)}
              >
                {/^c-?\d/.test(name) && name.toUpperCase()}
              </button>
            )
          })
        )}
      </div>
      {isSteps && (
        <button
          className="plain add-row"
          data-hint={t('添加鼓或者歌里的音频')}
          onClick={(e) =>
            onMenu({
              x: e.clientX,
              y: e.clientY,
              groups: [known.filter(({ name }) => !sounds.includes(name)).map(({ name, label }) => ({ label, run: () => (addRow(name), void session.hear(name)) }))],
            })
          }
        >
          <Plus size={12} /> {t('添加一行')}
        </button>
      )}
    </div>
  )
}

