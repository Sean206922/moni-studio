const MAC = navigator.platform.startsWith('Mac')
export const WINDOWS = navigator.platform.startsWith('Win')

/** Keys as text, the way the menus and hints show them. */
export const MOD = MAC ? '⌘' : 'Ctrl'

/** While dragging, as in most music software: one key copies, another leaves the grid. */
export const COPY_KEY = MAC ? 'Option' : 'Ctrl'
export const FREE_KEY = MAC ? '⌘' : 'Alt'
export const wantsCopy = (e: MouseEvent | React.MouseEvent) => (MAC ? e.altKey : e.ctrlKey)
export const wantsFree = (e: MouseEvent | React.MouseEvent) => (MAC ? e.metaKey : e.altKey)

export const isTyping = (e: KeyboardEvent) =>
  (e.target as Element).closest?.('input:not([type=range]), textarea, select, .cm-editor') != null

/** Names a key press: `c`, `mod c`, `mod shift z`, `ArrowLeft`. */
export function nameOf(e: KeyboardEvent): string {
  const key = e.key.length === 1 ? e.key.toLowerCase() : e.key
  return e.ctrlKey || e.metaKey ? `mod ${e.shiftKey ? 'shift ' : ''}${key}` : key
}
