import { useEffect, useRef, useState } from 'react'
import { AgentGuide, AgentRows } from './AgentSetup'
import type { Session, SessionState } from './session'
import { LanguageChoice } from './SettingsDialog'
import { t } from '../shared/text'

interface Props {
  session: Session
  state: SessionState
  onClose: () => void
}

/** The first start: which agent, then how to connect it. Music can be made without one, so it can always wait. */
export function Welcome(props: Props) {
  return <Steps {...props} isFirstStart />
}

/** The same for later, for the agent that is chosen. */
export function Connect(props: Props) {
  return <Steps {...props} />
}

function Steps({ session, state, onClose, isFirstStart = false }: Props & { isFirstStart?: boolean }) {
  const box = useRef<HTMLDialogElement>(null)
  const [isChoosing, setChoosing] = useState(isFirstStart)
  const { source, agents, step } = state.ai
  const agent = agents.find(({ id }) => id === source)
  const isReady = agent?.state === 'ready'
  useEffect(() => box.current!.showModal(), [])
  useEffect(() => box.current!.querySelector<HTMLElement>('.apply:enabled, .guide button')?.focus(), [isChoosing, agent === undefined])
  const close = () => box.current!.close()
  return (
    <dialog
      ref={box}
      className="dialog welcome"
      aria-label={isChoosing ? t('欢迎使用') : t('连接 {0}', agent?.name ?? 'Agent')}
      onClose={() => {
        if (isFirstStart) void session.choose({ isWelcomed: true })
        onClose()
      }}
    >
      {isChoosing ? (
        <>
          <h2>music-ide</h2>
          <fieldset>
            <legend>{t('语言')}</legend>
            <LanguageChoice session={session} state={state} />
          </fieldset>
          <section>
            <h3>{t('选择 Agent')}</h3>
            <AgentRows session={session} state={state} />
          </section>
        </>
      ) : (
        <>
          <h2>{t('连接 {0}', agent?.name ?? 'Agent')}</h2>
          <AgentGuide session={session} state={state} />
        </>
      )}
      <div className="dialog-buttons">
        {!isChoosing && (
          <button className="plain back" disabled={step !== null} onClick={() => setChoosing(true)}>
            {t('上一步')}
          </button>
        )}
        {!isReady && (
          <button className="plain" onClick={close}>
            {t('以后再说')}
          </button>
        )}
        {isChoosing && !isReady ? (
          <button className="apply" disabled={!agent} onClick={() => setChoosing(false)}>
            {t('下一步')}
          </button>
        ) : (
          isReady && (
            <button className="apply" onClick={close}>
              {t('开始')}
            </button>
          )
        )}
      </div>
    </dialog>
  )
}
