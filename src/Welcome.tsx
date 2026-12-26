import { useEffect, useRef } from 'react'
import { AgentRows } from './AgentSetup'
import type { Session, SessionState } from './session'
import { LanguageChoice } from './SettingsDialog'
import { t } from '../shared/text'

/** The first start. Nothing here is needed to make music, so there is one way on. */
export function Welcome({ session, state, onClose }: { session: Session; state: SessionState; onClose: () => void }) {
  const box = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    box.current!.showModal()
    box.current!.querySelector<HTMLElement>('.apply')!.focus()
  }, [])
  return (
    <dialog
      ref={box}
      className="dialog welcome"
      aria-label={t('欢迎使用')}
      onClose={() => {
        void session.choose({ isWelcomed: true })
        onClose()
      }}
    >
      <h2>music-ide</h2>
      <fieldset>
        <legend>{t('语言')}</legend>
        <LanguageChoice session={session} state={state} />
      </fieldset>
      <section>
        <h3>Agent</h3>
        <AgentRows session={session} state={state} />
        <p>{t('可以先不连接，以后在设置里更改')}</p>
      </section>
      <button className="apply" onClick={() => box.current!.close()}>
        {t('开始')}
      </button>
    </dialog>
  )
}
