import { useCallback, useState, type MouseEvent } from 'react'
import { gridAt } from './arrange'
import { Menu, type MenuState } from './Menu'
import type { Session, SessionState } from './session'
import { t } from '../shared/text'

const GRIDS: [number, string][] = [
  [4, t('4 小节')],
  [1, t('1 小节')],
  [1 / 2, '1/2'],
  [1 / 4, '1/4'],
  [1 / 8, '1/8'],
  [1 / 16, '1/16'],
  [1 / 32, '1/32'],
]

export function GridChoice({ session, state }: { session: Session; state: SessionState }) {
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
          { label: t('自动'), checked: grid === 'auto', run: () => session.setPanels({ grid: 'auto' }) },
          ...GRIDS.map(([bars, label]) => ({ label, checked: grid === bars, run: () => session.setPanels({ grid: bars }) })),
          { label: t('不吸附'), checked: grid === 'off', run: () => session.setPanels({ grid: 'off' }) },
        ],
        [{ label: t('三连音'), checked: triplets, run: () => session.setPanels({ triplets: !triplets }) }],
      ],
    })
  return (
    <>
      <button className="grid-choice" aria-haspopup="menu" data-hint={grid === 'auto' ? t('吸附网格　随缩放变化') : t('吸附网格')} onClick={open}>
        {t('网格')} {grid === 'off' ? t('关') : name}
        {triplets && step !== 'off' && step < 1 && t(' 三连音')}
      </button>
      {menu && <Menu {...menu} onClose={closeMenu} />}
    </>
  )
}
