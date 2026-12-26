import { useEffect, useState } from 'react'
import { version } from '../package.json'
import { MOD } from './keys'
import type { Session, SessionState } from './session'

/** With nothing under the mouse, what fits to the selection. */
function hintFor({ target, state }: Session): string {
  if (state.picked.length > 0) return `${MOD} D 重复　Delete 删除　U 循环　Esc 取消选择`
  if (target.kind === 'place' && state.spot) return '双击 新建片段　Esc 取消选择'
  return `空格 播放　单击或拖动 选择　${MOD}+滚轮 缩放`
}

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
      <span className="hint">{hint ?? hintFor(session)}</span>
      <span role="status">{busy > 0 && `渲染中 ${busy}`}</span>
      <Save state={state.save} />
      <span data-hint="版本">v{version}</span>
    </footer>
  )
}

function Save({ state }: { state: SessionState['save'] }) {
  if (typeof state === 'string') return <span data-hint="自动保存">{state === 'saved' ? '已保存' : '保存中'}</span>
  return (
    <span className="unsaved" role="alert" data-hint={state.failed}>
      {`未保存，重试中：${state.failed}`}
    </span>
  )
}
