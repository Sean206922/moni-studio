import { useRef, useState, type MouseEvent, type PointerEvent } from 'react'
import type { Point } from '../shared/song'
import { FREE, snap } from './arrange'
import { heightOf, showValue, valueFrom, type Ride } from './automation'
import { FREE_KEY, wantsFree } from './keys'
import type { MenuState } from './Menu'
import type { Session } from './session'
import { t } from '../shared/text'

const PAD = 7
const REACH = 8

interface Props {
  session: Session
  ride: Ride
  points: Point[]
  /** The value that counts while there are no points. */
  rest: number
  zoom: number
  width: number
  height: number
  onChange: (points: Point[]) => void
  onMenu: (menu: MenuState) => void
}

/** A line over the clips of a track. A click sets a point, and between two points the value goes straight. */
export function AutomationLane({ session, ride, points: saved, rest, zoom, width, height, onChange, onMenu }: Props) {
  const box = useRef<SVGSVGElement>(null)
  /** `min` and `max` are the points on both sides, which this one cannot pass. */
  const held = useRef<{ index: number; min: number; max: number } | null>(null)
  /** Whether the last two presses set a point. A double click is two of them. */
  const news = useRef([false, false])
  const [draft, setDraft] = useState<Point[] | null>(null)
  const [shown, setShown] = useState<number | null>(null)
  const points = draft ?? saved
  const xOf = (bar: number) => (bar - 1) * zoom
  const yOf = (value: number) => PAD + (1 - heightOf(ride, value)) * (height - 2 * PAD)

  const placeOf = (e: { clientX: number; clientY: number }) => {
    const frame = box.current!.getBoundingClientRect()
    return { x: e.clientX - frame.left, y: e.clientY - frame.top }
  }
  const at = (x: number, y: number, step: number): Point => ({
    bar: Number((1 + Math.max(0, snap(x / zoom, step))).toFixed(6)),
    value: valueFrom(ride, 1 - (y - PAD) / (height - 2 * PAD)),
  })
  const hit = (x: number, y: number) => {
    const near = points.map((p, index) => ({ index, far: Math.hypot(xOf(p.bar) - x, yOf(p.value) - y) })).toSorted((a, b) => a.far - b.far)[0]
    return near && near.far <= REACH ? near.index : -1
  }

  const press = (e: PointerEvent<SVGSVGElement>) => {
    if (e.button !== 0) return
    e.currentTarget.setPointerCapture(e.pointerId)
    const { x, y } = placeOf(e)
    let index = hit(x, y)
    const isNew = index < 0
    let next = points
    if (isNew) {
      const point = at(x, y, wantsFree(e) ? FREE : session.grid)
      index = points.filter((p) => p.bar <= point.bar).length
      next = points.toSpliced(index, 0, point)
      setDraft(next)
    }
    news.current = [news.current[1]!, isNew]
    held.current = { index, min: next[index - 1]?.bar ?? 1, max: next[index + 1]?.bar ?? Infinity }
    setShown(index)
  }
  const move = (e: PointerEvent) => {
    const { x, y } = placeOf(e)
    if (!held.current) return setShown(hit(x, y))
    const { index, min, max } = held.current
    const point = at(x, y, wantsFree(e) ? FREE : session.grid)
    setDraft(points.with(index, { ...point, bar: Math.min(max, Math.max(min, point.bar)) }))
  }
  const release = () => {
    if (held.current && draft) onChange(draft)
    held.current = null
    setDraft(null)
  }
  const remove = (index: number) => {
    setShown(null)
    onChange(saved.toSpliced(index, 1))
  }
  const openMenu = (e: MouseEvent) => {
    e.preventDefault()
    const { x, y } = placeOf(e)
    const index = hit(x, y)
    onMenu({
      x: e.clientX,
      y: e.clientY,
      groups: [
        [
          { label: t('删除点'), keys: t('双击'), disabled: index < 0, run: () => remove(index) },
          { label: t('清除自动化'), disabled: saved.length === 0, run: () => onChange([]) },
        ],
      ],
    })
  }

  const [first, last] = [points[0]?.value ?? rest, points.at(-1)?.value ?? rest]
  const line = [`M 0 ${yOf(first)}`, ...points.map((p) => `L ${xOf(p.bar)} ${yOf(p.value)}`), `L ${width} ${yOf(last)}`].join(' ')
  const labeled = shown === null ? undefined : points[shown]
  return (
    <svg
      ref={box}
      className="automation"
      width={width}
      height={height}
      data-hint={t('点击添加点　拖动移动　双击删除　{0} 忽略网格', FREE_KEY)}
      onPointerDown={press}
      onPointerMove={move}
      onPointerUp={release}
      onPointerCancel={() => {
        held.current = null
        setDraft(null)
      }}
      onPointerLeave={() => held.current || setShown(null)}
      onDoubleClick={(e) => {
        e.stopPropagation()
        const { x, y } = placeOf(e)
        const index = hit(x, y)
        if (index >= 0 && !news.current[0]) remove(index)
      }}
      onContextMenu={openMenu}
    >
      <path className={points.length > 0 ? 'ride' : 'ride rest'} d={line} />
      {points.map((p, i) => (
        <circle key={i} data-point={`${p.bar} ${p.value}`} className={i === shown ? 'shown' : undefined} cx={xOf(p.bar)} cy={yOf(p.value)} r={i === shown ? 5 : 3.5} />
      ))}
      {labeled && (
        <text x={xOf(labeled.bar) + (xOf(labeled.bar) > width - 70 ? -70 : 9)} y={Math.min(height - 5, Math.max(12, yOf(labeled.value) - 6))}>
          {showValue(ride, labeled.value)}
        </text>
      )}
    </svg>
  )
}
