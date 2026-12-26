import { Check, Copy } from 'lucide-react'
import { useEffect } from 'react'
import type { AgentId, AgentInfo } from '../shared/ai'
import { openTerminal } from './api'
import { WINDOWS } from './keys'
import type { Session, SessionState } from './session'
import { languageNow, t } from '../shared/text'

/** From the manuals of the makers. The commands work in the command prompt and in PowerShell. */
const SETUP: Record<AgentId, { account: string; script: string; npm: string; signIn: string; manual: string }> = {
  'claude-code': {
    account: t('需要 Claude 付费套餐'),
    script: 'https://claude.ai/install.ps1',
    npm: '@anthropic-ai/claude-code',
    signIn: 'claude auth login',
    manual: `https://code.claude.com/docs/${languageNow() === 'zh' ? 'zh-CN' : 'en'}/terminal-guide`,
  },
  codex: {
    account: t('需要 ChatGPT 账号'),
    script: 'https://chatgpt.com/codex/install.ps1',
    npm: '@openai/codex',
    signIn: 'codex login',
    manual: 'https://learn.chatgpt.com/docs/codex/cli',
  },
  grok: {
    account: t('原 Cursor，需要 Grok 账号'),
    script: 'https://x.ai/cli/unified/install.ps1',
    npm: '@xai-official/grok',
    signIn: 'grok login',
    manual: 'https://docs.grok.com/build/overview',
  },
}
const installOf = (id: AgentId) => (WINDOWS ? `powershell -ExecutionPolicy ByPass -c "irm ${SETUP[id].script} | iex"` : `npm install -g ${SETUP[id].npm}`)

interface Props {
  session: Session
  state: SessionState
}

/** Who works in the panel. With `canConnect`, also what is still missing for it. */
export function AgentRows({ session, state, canConnect = false }: Props & { canConnect?: boolean }) {
  const { agents, source, step } = state.ai
  return (
    <div className="agents" role="radiogroup" aria-label={t('使用的 Agent')}>
      {agents.map((agent) => (
        <div key={agent.id}>
          <label>
            <input type="radio" name="agent" checked={source === agent.id} disabled={step !== null} onChange={() => void session.ai.choose(agent.id)} />
            {agent.name}
            <small>{SETUP[agent.id].account}</small>
          </label>
          <AgentState agent={agent} />
          {canConnect && agent.state !== 'ready' && (
            <button
              type="button"
              className="plain"
              aria-label={t('连接 {0}', agent.name)}
              disabled={step !== null}
              onClick={() => {
                void session.ai.choose(agent.id)
                session.openDialog('connect')
              }}
            >
              {t('连接')}
            </button>
          )}
        </div>
      ))}
    </div>
  )
}

function AgentState({ agent: { state } }: { agent: AgentInfo }) {
  if (state === 'ready') return <span className="ready">{t('已登录')}</span>
  return <span>{state === 'missing' ? t('未安装') : t('未登录')}</span>
}

/** How to install the chosen agent and sign in to it. It notices by itself when each is done. */
export function AgentGuide({ session, state }: Props) {
  const { source, agents, signingIn } = state.ai
  const agent = agents.find(({ id }) => id === source)
  const isReady = agent?.state === 'ready'
  useEffect(() => (isReady ? undefined : session.ai.watch(source)), [session, source, isReady])
  if (!agent) return null
  const { id, name } = agent
  const isThere = agent.state !== 'missing'
  return (
    <ol className="guide">
      <Part number={1} title={t('安装')} isDone={isThere} done={t('已安装')}>
        <p>{WINDOWS ? t('打开命令提示符：按 Win 键，输入 cmd，按 Enter。粘贴这条命令，再按 Enter：') : t('在终端运行：')}</p>
        <Command session={session} text={installOf(id)} />
        {id !== 'claude-code' && <p>{t('这是命令行程序。已有 {0} 桌面版的电脑也要安装', id === 'grok' ? 'Cursor' : name)}</p>}
        <div className="guide-buttons">
          {WINDOWS && (
            <button type="button" className="plain" onClick={() => openTerminal().catch((e: Error) => session.tell(e.message, true))}>
              {t('打开命令提示符')}
            </button>
          )}
          <a className="plain" href={SETUP[id].manual} target="_blank" rel="noreferrer">
            {t('官方手册')}
          </a>
          <span role="status">{t('等待安装完成')}</span>
        </div>
      </Part>
      <Part number={2} title={t('登录')} isDone={isReady} done={t('已登录')} isLater={!isThere}>
        <div className="guide-buttons">
          <SignIn session={session} state={state} id={id} name={name} />
          {signingIn === id && <span role="status">{t('请在浏览器里完成登录')}</span>}
        </div>
        <p>{t('浏览器没有打开时，在新的命令行窗口运行：')}</p>
        <Command session={session} text={SETUP[id].signIn} />
      </Part>
    </ol>
  )
}

function Part({ number, title, isDone, done, isLater = false, children }: { number: number; title: string; isDone: boolean; done: string; isLater?: boolean; children: React.ReactNode }) {
  return (
    <li className={isDone ? 'done' : isLater ? 'later' : undefined} aria-current={!isDone && !isLater ? 'step' : undefined}>
      <span className="guide-mark">{isDone ? <Check size={13} aria-hidden /> : number}</span>
      <div>
        <h3>
          {title}
          {isDone && <span className="ready">{done}</span>}
        </h3>
        {!isDone && !isLater && children}
      </div>
    </li>
  )
}

export function Command({ session, text }: { session: Session; text: string }) {
  return (
    <div className="command">
      <code>{text}</code>
      <button
        type="button"
        className="icon"
        aria-label={t('复制命令')}
        data-hint={t('复制命令')}
        onClick={() => navigator.clipboard.writeText(text).then(() => session.tell(t('已复制')), () => session.tell(t('无法复制，请手动选中')))}
      >
        <Copy size={14} />
      </button>
    </div>
  )
}

/** The sign-in is the one of the agent itself. It opens the browser. */
function SignIn({ session, state, id, name }: Props & { id: AgentId; name: string }) {
  const isWaiting = state.ai.signingIn === id
  return (
    <button type="button" className="plain" aria-label={t('登录 {0}', name)} data-hint={t('打开浏览器，登录 {0}', name)} disabled={isWaiting} onClick={() => void session.ai.signIn(id)}>
      {isWaiting ? t('等待登录') : t('登录')}
    </button>
  )
}

/** In the panel: the one thing that is in the way of a request. */
export function AgentNeeds({ session, state }: Props) {
  const { needs, source, signingIn, agents } = state.ai
  if (!needs) return null
  const agent = agents.find(({ id }) => id === source)
  return (
    <div className="ai-needs" role="status">
      <p>{signingIn !== null && signingIn === source ? t('请在浏览器里完成登录') : needs.reason}</p>
      <div>
        {needs.what === 'signed-out' && agent && <SignIn session={session} state={state} id={agent.id} name={agent.name} />}
        {needs.what === 'missing' && agent && (
          <button className="plain" aria-label={t('连接 {0}', agent.name)} onClick={() => session.openDialog('connect')}>
            {t('连接')}
          </button>
        )}
        <button className="plain" onClick={() => session.openDialog('settings agent')}>
          {t('更换 Agent')}
        </button>
      </div>
    </div>
  )
}
