import { useEffect, useState } from 'react'
import { MOD } from './keys'
import type { Session, SessionState } from './session'

const GRID_NAMES: Record<number, string> = { [1 / 16]: '1/16', [1 / 8]: '1/8', [1 / 4]: '1/4', 1: '1 小节', 4: '4 小节' }
const START = `空格 播放　·　双击轨道空白处 新建片段　·　右键 更多操作　·　${MOD} 加滚轮 缩放`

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
      <span role="status">{busy > 0 && `正在渲染，还剩 ${busy} 个`}</span>
      <span data-hint="拖动和裁剪对齐到这个网格。放大时间线，网格会变细">网格 {GRID_NAMES[session.grid]}</span>
    </footer>
  )
}
