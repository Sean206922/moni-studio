import { useEffect, useState } from 'react'
import { MOD } from './keys'
import type { Session, SessionState } from './session'

const GRID_NAMES: Record<number, string> = { [1 / 16]: '1/16', [1 / 8]: '1/8', [1 / 4]: '1/4', 1: '1 小节', 4: '4 小节' }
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
      <span data-hint="吸附网格　随缩放变化">网格 {GRID_NAMES[session.grid]}</span>
    </footer>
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
