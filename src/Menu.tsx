import { Check } from 'lucide-react'
import { useEffect, useLayoutEffect, useRef, type KeyboardEvent } from 'react'

export interface MenuItem {
  label: string
  keys?: string
  disabled?: boolean
  /** Shows a field of this color instead of the label. */
  swatch?: string
  hint?: string
  /** On the first one of a group: puts the group in one line, behind this title. */
  title?: string
  /** It takes something away for good. */
  isBad?: boolean
  /** For a choice: whether this is the current one. */
  checked?: boolean
  run: () => void
}

export interface MenuState {
  x: number
  y: number
  groups: MenuItem[][]
  /** Opens upwards from y. */
  isAbove?: boolean
}

/** The menu of a right click. Closes on any click outside, on Esc and on scrolling. */
export function Menu({ x, y, groups, isAbove = false, onClose, onSide }: MenuState & { onClose: () => void; /** In a menu bar, left and right go to the menus beside it. */ onSide?: (by: number) => void }) {
  const box = useRef<HTMLDivElement>(null)
  const cameFrom = useRef(document.activeElement as HTMLElement | null)

  useLayoutEffect(() => {
    const { style, offsetWidth, offsetHeight } = box.current!
    style.left = `${Math.max(4, Math.min(x, innerWidth - offsetWidth - 4))}px`
    style.top = `${Math.max(4, Math.min(isAbove ? y - offsetHeight : y, innerHeight - offsetHeight - 4))}px`
    box.current!.querySelector<HTMLElement>(isAbove ? '[aria-checked=true]' : 'button:enabled')?.focus()
  }, [x, y, isAbove])

  useEffect(() => {
    const outside = (e: Event) => box.current!.contains(e.target as Node) || onClose()
    addEventListener('pointerdown', outside, true)
    addEventListener('wheel', outside, { capture: true, passive: true })
    addEventListener('blur', onClose)
    return () => {
      removeEventListener('pointerdown', outside, true)
      removeEventListener('wheel', outside, true)
      removeEventListener('blur', onClose)
    }
  }, [onClose])

  const leave = () => {
    onClose()
    cameFrom.current?.focus()
  }
  const onKey = (e: KeyboardEvent) => {
    // Space and the arrows mean something else outside of the menu.
    e.stopPropagation()
    if (e.key === 'Escape' || e.key === 'Tab') {
      e.preventDefault()
      return leave()
    }
    if (onSide && /^Arrow(Left|Right)$/.test(e.key)) return onSide(e.key === 'ArrowLeft' ? -1 : 1)
    const step = { ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1 }[e.key]
    if (!step) return
    e.preventDefault()
    const items = [...box.current!.querySelectorAll<HTMLElement>('button:enabled')]
    const at = items.indexOf(document.activeElement as HTMLElement)
    items.at((at + step) % items.length)?.focus()
  }

  return (
    <div ref={box} className="menu" role="menu" onKeyDown={onKey} onContextMenu={(e) => e.preventDefault()}>
      {groups.map((items, i) => (
        <div key={i} role="group" className={items[0]?.swatch ? 'swatches' : items[0]?.title ? 'in-line' : undefined} aria-label={items[0]?.title}>
          {items[0]?.title && <span>{items[0].title}</span>}
          {items.map(({ label, keys, disabled, swatch, hint, checked, isBad, run }) => (
            <button
              key={`${label} ${keys}`}
              role={checked === undefined ? 'menuitem' : 'menuitemradio'}
              aria-checked={checked}
              className={swatch ?? (isBad ? 'bad' : items.some((item) => item.checked !== undefined) ? 'choice' : undefined)}
              aria-label={swatch && label}
              data-hint={hint}
              disabled={disabled}
              onClick={() => {
                leave()
                run()
              }}
            >
              {!swatch && <span>{label}</span>}
              {checked && <Check size={14} />}
              {keys && <kbd>{keys}</kbd>}
            </button>
          ))}
        </div>
      ))}
    </div>
  )
}
