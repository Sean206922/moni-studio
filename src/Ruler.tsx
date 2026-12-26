import { useRef, useState, type MouseEvent, type PointerEvent } from 'react'
import { FREE, markersOf, sectionAt, snap } from './arrange'
import { FREE_KEY, wantsFree } from './keys'
import type { MenuState } from './Menu'
import type { Range } from './player'
import type { Session, SessionState } from './session'
import { t } from '../shared/text'

const EDGE = 6
const LABEL = 30

/** Bar numbers to move the playhead, and above them the loop and the markers. */
export function Ruler({ session, state, bars, onMenu }: { session: Session; state: SessionState; bars: number; onMenu: (menu: MenuState) => void }) {
  const { zoom } = state
  const every = [1, 2, 4, 8, 16, 32].find((n) => n * zoom >= LABEL) ?? 64
  const seek = (e: PointerEvent<HTMLElement>) => session.seekBar(1 + snap(barsAt(e, zoom), wantsFree(e) ? FREE : session.grid))
  /** Works on the loop, which is the only stretch of time that there is to select. */
  const openMenu = (e: MouseEvent<HTMLElement>) => {
    e.preventDefault()
    const bar = 1 + snap(barsAt(e, zoom), session.grid)
    const length = t('{0} 小节', Number(state.loop.bars.toFixed(2)))
    onMenu({
      x: e.clientX,
      y: e.clientY,
      groups: [
        [{ label: t('添加标记'), run: () => session.addMarker(bar) }],
        [
          { label: t('复制循环区域（{0}）', length), run: () => session.duplicateTime() },
          { label: t('删除循环区域（{0}）', length), run: () => session.deleteTime() },
          { label: t('插入空白（{0}）', length), run: () => session.insertTime() },
        ],
      ],
    })
  }
  return (
    <div className="time" style={{ width: bars * zoom }} onContextMenu={(e) => e.defaultPrevented || openMenu(e)}>
      <MarkerStrip session={session} state={state} onMenu={onMenu} />
      <LoopStrip session={session} state={state} />
      <div
        className="ruler"
        data-hint={t('移动播放头　{0} 忽略网格', FREE_KEY)}
        onPointerDown={(e) => {
          if (e.button !== 0) return
          e.currentTarget.setPointerCapture(e.pointerId)
          seek(e)
        }}
        onPointerMove={(e) => e.currentTarget.hasPointerCapture(e.pointerId) && seek(e)}
      >
        {Array.from({ length: Math.ceil(bars / every) }, (_, i) => (
          <span key={i} style={{ left: i * every * zoom }}>
            {i * every + 1}
          </span>
        ))}
      </div>
    </div>
  )
}

/** Bars from the start of the song to the pointer. */
const barsAt = (e: MouseEvent<HTMLElement>, zoom: number) =>
  Math.max(0, (e.clientX - e.currentTarget.getBoundingClientRect().left) / zoom)

/** Names for places in the song. A double click on empty space adds one, a drag moves it, a double click on it renames it. */
function MarkerStrip({ session, state, onMenu }: { session: Session; state: SessionState; onMenu: (menu: MenuState) => void }) {
  const { zoom, song } = state
  const [naming, setNaming] = useState<string | null>(null)
  const drag = useRef<{ id: string; from: number; x: number } | null>(null)
  const markers = markersOf(song)
  return (
    <div
      className="marker-strip"
      data-hint={t('双击 添加标记')}
      onDoubleClick={(e) => e.target === e.currentTarget && session.addMarker(1 + snap(barsAt(e, zoom), session.grid))}
    >
      {markers.map(({ id, bar, name }, i) => {
        const room = ((markers[i + 1]?.bar ?? Infinity) - bar) * zoom
        const style = { left: (bar - 1) * zoom, maxWidth: Math.max(14, Math.min(200, room - 2)) }
        if (id === naming)
          return (
            <input
              key={id}
              className="marker-name"
              aria-label={t('标记名称')}
              defaultValue={name}
              autoFocus
              maxLength={40}
              style={{ left: style.left }}
              onFocus={(e) => e.target.select()}
              onBlur={(e) => {
                const wanted = e.target.value.trim()
                setNaming(null)
                if (wanted && wanted !== name) session.changeMarker(id, { name: wanted })
              }}
              onKeyDown={(e) => {
                if (e.nativeEvent.isComposing) return
                if (e.key === 'Escape') e.currentTarget.value = name
                if (e.key === 'Escape' || e.key === 'Enter') e.currentTarget.blur()
              }}
            />
          )
        return (
          <button
            key={id}
            className="marker"
            style={style}
            data-hint={t('{0}　点击跳转　双击重命名　, 和 . 上一个和下一个', name)}
            onPointerDown={(e) => {
              if (e.button !== 0) return
              e.currentTarget.setPointerCapture(e.pointerId)
              drag.current = { id, from: bar, x: e.clientX }
            }}
            onPointerMove={(e) => {
              const from = drag.current
              if (from?.id !== id || Math.abs(e.clientX - from.x) < 4) return
              const to = 1 + Math.max(0, snap(from.from - 1 + (e.clientX - from.x) / zoom, wantsFree(e) ? FREE : session.grid))
              if (to !== bar) session.changeMarker(id, { bar: to }, `marker ${id}`)
            }}
            onPointerUp={() => (drag.current = null)}
            onPointerCancel={() => (drag.current = null)}
            onClick={() => session.seekBar(bar)}
            onDoubleClick={() => setNaming(id)}
            onContextMenu={(e) => {
              e.preventDefault()
              onMenu({
                x: e.clientX,
                y: e.clientY,
                groups: [
                  [
                    { label: t('循环这一段'), disabled: !sectionAt(song, id), run: () => session.loopSection(id) },
                    { label: t('重命名'), run: () => setNaming(id) },
                    { label: t('删除标记'), run: () => session.changeMarker(id, null) },
                  ],
                ],
              })
            }}
          >
            {name}
          </button>
        )
      })}
    </div>
  )
}

/** Drag on empty space to draw the loop, on its ends to resize it, on its middle to move it. A click turns it on and off. */
function LoopStrip({ session, state }: { session: Session; state: SessionState }) {
  const { zoom, loop } = state
  const drag = useRef<((bar: number) => Range) | null>(null)
  const [draft, setDraft] = useState<Range | null>(null)
  const shown = draft ?? loop

  const grab = (e: PointerEvent<HTMLElement>) => {
    if (e.button !== 0) return
    e.currentTarget.setPointerCapture(e.pointerId)
    const step = session.grid
    const at = barsAt(e, zoom)
    const from = loop.startBar - 1
    const to = from + loop.bars
    const near = (bar: number) => Math.abs(bar - at) * zoom < EDGE
    const between = (fixed: number) => (bar: number) => {
      const end = snap(bar, step)
      return { startBar: 1 + Math.min(fixed, end), bars: Math.max(step, Math.abs(end - fixed)) }
    }
    if (near(from)) drag.current = between(to)
    else if (near(to)) drag.current = between(from)
    else if (at > from && at < to) drag.current = (bar) => ({ startBar: 1 + Math.max(0, snap(from + bar - at, step)), bars: loop.bars })
    else drag.current = between(snap(at, step))
  }
  const release = () => {
    if (draft) session.setLoop({ ...draft, on: true })
    drag.current = null
    setDraft(null)
  }
  return (
    <div
      className="loop-strip"
      data-hint={t('循环区域　拖动设定，点击开关')}
      onPointerDown={grab}
      onPointerMove={(e) => {
        if (!drag.current) return
        const next = drag.current(barsAt(e, zoom))
        if (draft || next.startBar !== loop.startBar || next.bars !== loop.bars) setDraft(next)
      }}
      onPointerUp={release}
      onPointerCancel={() => {
        drag.current = null
        setDraft(null)
      }}
    >
      <div
        className={loop.on || draft ? 'loop-range on' : 'loop-range'}
        style={{ left: (shown.startBar - 1) * zoom, width: shown.bars * zoom }}
        onClick={() => !draft && session.setLoop({ on: !loop.on })}
      />
    </div>
  )
}
