import { useRef, useState, type PointerEvent } from 'react'
import { FREE, snap } from './arrange'
import { FREE_KEY, wantsFree } from './keys'
import type { Range } from './player'
import type { Session, SessionState } from './session'

const EDGE = 6
const LABEL = 30

/** Bar numbers to move the playhead, and above them the strip with the loop. */
export function Ruler({ session, state, bars }: { session: Session; state: SessionState; bars: number }) {
  const { zoom } = state
  const every = [1, 2, 4, 8, 16, 32].find((n) => n * zoom >= LABEL) ?? 64
  const seek = (e: PointerEvent<HTMLElement>) => session.seekBar(1 + snap(barsAt(e, zoom), wantsFree(e) ? FREE : session.grid))
  return (
    <div className="time-axis" style={{ width: bars * zoom }}>
      <LoopStrip session={session} state={state} />
      <div
        className="ruler"
        data-hint={`点击或拖动，移动播放头。按住 ${FREE_KEY} 不吸附网格`}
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
const barsAt = (e: PointerEvent<HTMLElement>, zoom: number) =>
  Math.max(0, (e.clientX - e.currentTarget.getBoundingClientRect().left) / zoom)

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
      data-hint="拖动画出循环区域。拖两端改长度，拖中间移动，点一下开关　C"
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
