import { useRef, type CSSProperties, type KeyboardEvent, type PointerEvent } from 'react'

const TURN = 270
/** Pixels of mouse movement for the whole way of a knob. */
const WAY = 180

interface Props {
  label: string
  hint: string
  readout: string
  /** Where the mark stands, from 0 to 1. */
  place: number
  /** The lit part of the ring. */
  lit: [number, number]
  /** Whether the value is the engine's own and nobody has set it. */
  isUnset?: boolean
  onHold: () => void
  /** `by` is counted from where the knob was when it was taken, in parts of its whole way. */
  onTurn: (by: number) => void
  onLetGo?: () => void
  onReset: () => void
  /** For the right button. */
  onMenu?: () => void
}

/** A knob: the mouse drags it up and down, the arrow keys turn it, a double click resets it. */
export function Dial({ label, hint, readout, place, lit, isUnset, onHold, onTurn, onLetGo, onReset, onMenu }: Props) {
  const from = useRef<{ y: number; by: number } | null>(null)
  const letGo = () => {
    if (from.current) onLetGo?.()
    from.current = null
  }
  const onKeyDown = (e: KeyboardEvent) => {
    const step = { ArrowUp: 1, ArrowRight: 1, ArrowDown: -1, ArrowLeft: -1, PageUp: 5, PageDown: -5 }[e.key]
    if (step) {
      onHold()
      onTurn(step * 0.02)
      onLetGo?.()
    } else if (e.key === 'Delete' || e.key === 'Backspace') onReset()
    else return
    e.preventDefault()
    e.stopPropagation()
  }
  return (
    <div className={isUnset ? 'knob unwritten' : 'knob'}>
      <div
        className="dial"
        role="slider"
        tabIndex={0}
        aria-label={label}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.round(place * 100)}
        aria-valuetext={readout}
        data-hint={hint}
        onPointerDown={(e: PointerEvent<HTMLElement>) => {
          if (e.button !== 0) return
          e.currentTarget.setPointerCapture(e.pointerId)
          from.current = { y: e.clientY, by: 0 }
          onHold()
        }}
        onPointerMove={(e) => {
          if (!from.current) return
          const { y, by } = from.current
          if (e.clientY === y) return
          from.current = { y: e.clientY, by: by + ((y - e.clientY) / WAY) * (e.shiftKey ? 0.1 : 1) }
          onTurn(from.current.by)
        }}
        onPointerUp={(e) => {
          letGo()
          // The keys go to the clips again. The knob only has them when Tab leads there.
          e.currentTarget.blur()
        }}
        onPointerCancel={letGo}
        onDoubleClick={onReset}
        onContextMenu={(e) => {
          if (onMenu) e.preventDefault()
          onMenu?.()
        }}
        onKeyDown={onKeyDown}
      >
        <Cap place={place} lit={lit} />
      </div>
      <span>{label}</span>
      <output>{readout}</output>
    </div>
  )
}

/** A ring that lights up as far as the value goes, and in it the cap with its mark. */
export function Cap({ place, lit }: { place: number | null; lit?: [number, number] }) {
  return (
    <>
      <svg viewBox="0 0 40 40" aria-hidden>
        <path className="way" d={arc(0, 1)} />
        {lit && lit[1] - lit[0] > 0.002 && <path className="amount" d={arc(...lit)} />}
      </svg>
      <i className="cap" style={{ '--turn': `${((place ?? 0.5) - 0.5) * TURN}deg` } as CSSProperties}>
        {place !== null && <b />}
      </i>
    </>
  )
}

function point(place: number, radius: number) {
  const angle = ((place - 0.5) * TURN * Math.PI) / 180
  return { x: 20 + radius * Math.sin(angle), y: 20 - radius * Math.cos(angle) }
}

function arc(from: number, to: number): string {
  const [a, b] = [point(from, 17.5), point(to, 17.5)]
  return `M ${a.x} ${a.y} A 17.5 17.5 0 ${(to - from) * TURN > 180 ? 1 : 0} 1 ${b.x} ${b.y}`
}
