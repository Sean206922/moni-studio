import { useCallback, useEffect, useState, type MouseEvent } from 'react'
import { gridAt } from './arrange'
import { MOD } from './keys'
import { Menu, type MenuState } from './Menu'
import type { Session, SessionState } from './session'

const GRIDS: [number, string][] = [
  [4, '4 小节'],
  [1, '1 小节'],
  [1 / 2, '1/2'],
  [1 / 4, '1/4'],
  [1 / 8, '1/8'],
  [1 / 16, '1/16'],
  [1 / 32, '1/32'],
]
const START = `空格 播放　${MOD}+滚轮 缩放　右键 更多`

/** Explains whatever is under the mouse or has the focus, so that the panels themselves need no explanations. */
export function StatusBar({ session, state }: { session: Session; state: SessionState }) {
  const [hint, setHint] = useState<string | null>(null)
  useEffect(() => {
    const look = (e: Event) => setHint((e.target as Element).closest?.<HTMLElement>('[data-hint]')?.dataset.hint ?? null)
    addEventListener('pointerover', look)
    addEventListener('focusin', look)
    return () => {
      removeEventListener('pointerover', look)
      removeEventListener('focusin', look)
    }
  }, [])
  const busy = Object.keys(state.song.blocks).filter((id) => /waiting|rendering/.test(state.blocks[id]!.status)).length
  return (
    <footer className="status">
      <span className="hint">{hint ?? START}</span>
      <span role="status">{busy > 0 && `渲染中 ${busy}`}</span>
      <Save state={state.save} />
      <Grid session={session} state={state} />
    </footer>
  )
}

function Grid({ session, state }: { session: Session; state: SessionState }) {
  const { grid, triplets } = state.panels
  const [menu, setMenu] = useState<MenuState | null>(null)
  const closeMenu = useCallback(() => setMenu(null), [])
  const step = grid === 'auto' ? gridAt(state.zoom) : grid
  const name = GRIDS.find(([bars]) => bars === step)?.[1]
  const open = (e: MouseEvent) =>
    setMenu({
      x: e.clientX,
      y: e.clientY,
      groups: [
        [
          { label: '自动', checked: grid === 'auto', run: () => session.setPanels({ grid: 'auto' }) },
          ...GRIDS.map(([bars, label]) => ({ label, checked: grid === bars, run: () => session.setPanels({ grid: bars }) })),
          { label: '不吸附', checked: grid === 'off', run: () => session.setPanels({ grid: 'off' }) },
        ],
        [{ label: '三连音', checked: triplets, run: () => session.setPanels({ triplets: !triplets }) }],
      ],
    })
  return (
    <>
      <button className="grid-choice" aria-haspopup="menu" data-hint={grid === 'auto' ? '吸附网格　随缩放变化' : '吸附网格'} onClick={open}>
        网格 {grid === 'off' ? '关' : name}
        {triplets && step !== 'off' && step < 1 && ' 三连音'}
      </button>
      {menu && <Menu {...menu} onClose={closeMenu} />}
    </>
  )
}

function Save({ state }: { state: SessionState['save'] }) {
  if (typeof state === 'string') return <span data-hint="自动保存">{state === 'saved' ? '已保存' : '保存中'}</span>
  return (
    <span className="unsaved" role="alert" data-hint={state.failed}>
      未保存，重试中：{state.failed}
    </span>
  )
}
