import { useEffect, useState } from 'react'
import { version } from '../package.json'
import { MOD } from './keys'
import type { Session, SessionState } from './session'
import { t } from '../shared/text'

/** With nothing under the mouse, what fits to the selection. */
function hintFor({ target, state }: Session): string {
  if (state.picked.length > 0) return t('{0} D 重复　Delete 删除　U 循环　Esc 取消选择', MOD)
  if (target.kind === 'place' && state.spot) return t('双击 新建片段　Esc 取消选择')
  return t('空格 播放　单击或拖动 选择　{0}+滚轮 缩放', MOD)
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
      <span role="status">{busy > 0 && t('渲染中 {0}', busy)}</span>
      <Save state={state.save} />
      <span data-hint={t('版本')}>v{version}</span>
    </footer>
  )
}

function Save({ state }: { state: SessionState['save'] }) {
  if (typeof state === 'string') return <span data-hint={t('自动保存')}>{state === 'saved' ? t('已保存') : t('保存中')}</span>
  return (
    <span className="unsaved" role="alert" data-hint={state.failed}>
      {t('未保存，重试中：{0}', state.failed)}
    </span>
  )
}
