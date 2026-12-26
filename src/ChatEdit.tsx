import { useEffect, useRef } from 'react'
import type { ChatInfo } from '../shared/chat'
import type { Session } from './session'
import { t } from '../shared/text'

/** What the browser and the panel both do with a conversation. */

/** Esc keeps the old name. */
export function ChatName({ title, onDone }: { title: string; onDone: (title: string | null) => void }) {
  const isCancelled = useRef(false)
  return (
    <input
      className="name chat-name"
      aria-label={t('对话名称')}
      defaultValue={title}
      maxLength={64}
      autoFocus
      onFocus={(e) => e.target.select()}
      onBlur={(e) => onDone(isCancelled.current ? null : e.target.value.trim())}
      onKeyDown={(e) => {
        e.stopPropagation()
        isCancelled.current = e.key === 'Escape'
        if (e.key === 'Escape' || (e.key === 'Enter' && !e.nativeEvent.isComposing)) e.currentTarget.blur()
      }}
    />
  )
}

/** The file is gone afterwards, so this asks first. */
export function RemoveChat({ chat, session, onClose }: { chat: ChatInfo; session: Session; onClose: () => void }) {
  const box = useRef<HTMLDialogElement>(null)
  useEffect(() => box.current!.showModal(), [])
  return (
    <dialog ref={box} className="dialog name-dialog" aria-label={t('删除对话')} onClose={onClose}>
      <h2>{t('删除对话')}</h2>
      <p>{t('“{0}”会从硬盘删除，无法撤销。歌曲不变', chat.title)}</p>
      <div className="dialog-buttons">
        <button className="plain" onClick={() => box.current!.close()}>
          {t('取消')}
        </button>
        <button
          className="apply"
          onClick={() => {
            session.ai.removeChat(chat.id)
            box.current!.close()
          }}
        >
          {t('删除')}
        </button>
      </div>
    </dialog>
  )
}

/** Short, the way file lists have it. */
export function dayOf(time: number): string {
  const [then, now] = [new Date(time), new Date()]
  const days = Math.round((now.setHours(0, 0, 0, 0) - new Date(time).setHours(0, 0, 0, 0)) / 86_400_000)
  if (days <= 0) return t('今天')
  if (days === 1) return t('昨天')
  return then.getFullYear() === new Date().getFullYear() ? `${then.getMonth() + 1}/${then.getDate()}` : String(then.getFullYear())
}
