import { useState } from 'react'
import type { AgentId, AgentInfo } from '../shared/ai'
import type { Session, SessionState } from './session'
import { t } from '../shared/text'

const PAGES: Record<AgentId, string> = {
  'claude-code': 'https://code.claude.com/docs/en/overview',
  codex: 'https://developers.openai.com/codex/cli',
  grok: 'https://docs.x.ai/build/overview',
}

/** Who can work in the panel, and what is still missing for it. */
export function AgentRows({ session, state }: { session: Session; state: SessionState }) {
  const { agents, source, hasKey, step } = state.ai
  const [isTyping, setTyping] = useState(false)
  const choice = (id: typeof source, name: string, detail?: string) => (
    <label>
      <input type="radio" name="agent" checked={source === id} disabled={step !== null} onChange={() => void session.ai.choose(id)} />
      {name}
      {detail && <small>{detail}</small>}
    </label>
  )
  return (
    <div className="agents" role="radiogroup" aria-label={t('使用的 Agent')}>
      {agents.map((agent) => (
        <div key={agent.id}>
          {choice(agent.id, agent.name, agent.id === 'grok' ? t('原 Cursor') : undefined)}
          <AgentState session={session} state={state} agent={agent} />
        </div>
      ))}
      <div>
        {choice('key', 'Claude API', t('按用量计费'))}
        <span className={hasKey ? 'ready' : undefined}>{hasKey ? t('已设置密钥') : t('未设置密钥')}</span>
        <button type="button" className="plain" onClick={() => setTyping(!isTyping)}>
          {hasKey ? t('更换') : t('输入密钥')}
        </button>
      </div>
      {isTyping && <KeyField isWanted onSave={(key) => void session.ai.setKey(key).then(() => setTyping(false))} />}
    </div>
  )
}

function AgentState({ session, state, agent: { id, name, state: at } }: { session: Session; state: SessionState; agent: AgentInfo }) {
  if (at === 'ready') return <span className="ready">{t('已登录')}</span>
  if (at === 'missing')
    return (
      <>
        <span>{t('未安装')}</span>
        <a className="plain" href={PAGES[id]} target="_blank" rel="noreferrer" aria-label={t('安装 {0}', name)}>
          {t('安装')}
        </a>
      </>
    )
  return (
    <>
      <span>{t('未登录')}</span>
      <SignIn session={session} state={state} id={id} name={name} />
    </>
  )
}

/** The sign-in is the one of the agent itself. It opens the browser. */
function SignIn({ session, state, id, name }: { session: Session; state: SessionState; id: AgentId; name: string }) {
  const isWaiting = state.ai.signingIn === id
  return (
    <button type="button" className="plain" aria-label={t('登录 {0}', name)} data-hint={t('打开浏览器，登录 {0}', name)} disabled={isWaiting} onClick={() => void session.ai.signIn(id)}>
      {isWaiting ? t('等待登录') : t('登录')}
    </button>
  )
}

export function KeyField({ action = t('保存'), isWanted = false, onSave }: { action?: string; isWanted?: boolean; onSave: (key: string) => void }) {
  const [key, setKey] = useState('')
  const save = () => key.trim() && onSave(key)
  return (
    <div className="key-field">
      <input
        type="password"
        aria-label={t('Claude API 密钥')}
        autoComplete="off"
        // It also comes up by itself, and then it must not take the keys from what the user is doing.
        autoFocus={isWanted}
        value={key}
        placeholder="sk-ant-…"
        onChange={(e) => setKey(e.target.value)}
        onKeyDown={(e) => {
          if (e.key !== 'Enter') return
          // The dialog around it has a button of its own.
          e.preventDefault()
          save()
        }}
      />
      <button type="button" className="apply" disabled={!key.trim()} onClick={save}>
        {action}
      </button>
      <small>{t('从 platform.claude.com 获取，按用量计费。仅保存在本机')}</small>
    </div>
  )
}

/** In the panel: the one thing that is in the way of a request. */
export function AgentNeeds({ session, state }: { session: Session; state: SessionState }) {
  const { needs, unsent, source, signingIn, agents } = state.ai
  if (!needs) return null
  const agent = agents.find(({ id }) => id === source)
  return (
    <div className="ai-needs" role="status">
      <p>{signingIn !== null && signingIn === source ? t('请在浏览器里完成登录') : needs.reason}</p>
      {needs.what === 'key' && <KeyField action={unsent ? t('保存并发送') : undefined} onSave={(key) => void session.ai.setKey(key)} />}
      <div>
        {needs.what === 'signed-out' && agent && <SignIn session={session} state={state} id={agent.id} name={agent.name} />}
        {needs.what === 'missing' && agent && (
          <>
            <a className="plain" href={PAGES[agent.id]} target="_blank" rel="noreferrer">
              {t('安装')}
            </a>
            <button className="plain" onClick={() => void session.ai.choose(source)}>
              {t('重新检查')}
            </button>
          </>
        )}
        <button className="plain" onClick={() => session.openDialog('settings agent')}>
          {t('更换 Agent')}
        </button>
      </div>
    </div>
  )
}
