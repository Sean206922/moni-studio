import { Check, ChevronDown, LoaderCircle, Plug, Plus, Square, X } from 'lucide-react'
import { useCallback, useEffect, useRef, useState } from 'react'
import { agentCommand } from './api'
import { EFFORTS, MODELS } from '../shared/ai'
import { Menu, type MenuItem } from './Menu'
import type { Entry, Run } from '../shared/chat'
import type { Step } from './coauthor'
import { titleOf } from './EditorPanel'
import { mentionables, tagsOf, type Mentionable } from './mentions'
import type { Session, SessionState } from './session'
import { codeOf } from './treatment'
import { t } from '../shared/text'

export function AgentPanel({ session, state }: { session: Session; state: SessionState }) {
  const { log, step, needs, proposal, unsent } = state.ai
  const [isConnecting, setIsConnecting] = useState(false)
  const end = useRef<HTMLDivElement>(null)
  useEffect(() => {
    end.current!.scrollIntoView({ block: 'end' })
  }, [log, step, proposal, needs])

  return (
    <aside className="ai" aria-label="Agent" hidden={!state.panels.agent}>
      <div className="ai-bar">
        <ChatPick session={session} state={state} />
        <button className="plain push" aria-label={t('从外部连接')} aria-expanded={isConnecting} data-hint={t('从终端里的 Claude Code 改这首歌')} onClick={() => setIsConnecting(!isConnecting)}>
          <Plug size={14} />
        </button>
        <button className="plain" aria-label={t('新对话')} data-hint={t('新对话')} disabled={log.length === 0} onClick={() => session.ai.newChat()}>
          <Plus size={15} />
        </button>
      </div>
      {isConnecting && <Connect session={session} />}
      <div className="ai-log">
        {log.map((entry, i) => (
          <LogEntry key={i} entry={entry} session={session} state={state} />
        ))}
        {step && <Working step={step} />}
        {needs?.what === 'key' && <KeyForm reason={needs.reason} unsent={unsent} onSave={(key) => session.ai.setKey(key)} onOther={() => void session.ai.choose('claude-code')} />}
        {needs && needs.what !== 'key' && <CodeSetup session={session} needs={needs} />}
        <div ref={end} />
      </div>
      <Ask session={session} state={state} />
    </aside>
  )
}

/** The conversation that is open. The others of this song are behind it. */
function ChatPick({ session, state }: { session: Session; state: SessionState }) {
  const [at, setAt] = useState<{ x: number; y: number } | null>(null)
  const close = useCallback(() => setAt(null), [])
  const { chat, chats, title } = state.ai
  return (
    <>
      <button
        className="chat-pick"
        aria-label={t('对话：{0}', title)}
        aria-haspopup="menu"
        aria-expanded={at !== null}
        disabled={chats.length === 0}
        data-hint={title}
        onClick={(e) => {
          const { left, bottom } = e.currentTarget.getBoundingClientRect()
          setAt({ x: left, y: bottom + 2 })
        }}
      >
        <strong>{title}</strong>
        {chats.length > 0 && <ChevronDown size={12} />}
      </button>
      {at && <Menu {...at} groups={[chats.slice(0, 12).map((one) => ({ label: one.title, checked: one.id === chat, run: () => void session.ai.openChat(one.id) }))]} onClose={close} />}
    </>
  )
}

/** What has been done, what is being done, and the answer as it comes. */
function Working({ step: { text, since, did, answer } }: { step: Step }) {
  const [now, setNow] = useState(Date.now)
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [])
  return (
    <div className="ai-step">
      <Done did={did} />
      {answer && <p className="ai-answer">{answer}</p>}
      <div role="status">
        <LoaderCircle size={13} className="turning" />
        {text}
        <time>{t('{0} 秒', Math.max(0, Math.floor((now - since) / 1000)))}</time>
      </div>
    </div>
  )
}

const Done = ({ did }: { did: string[] }) =>
  did.map((what, i) => (
    <div key={i}>
      {/重写$|rewriting$/.test(what) ? <X size={13} /> : <Check size={13} />}
      {what}
    </div>
  ))

/** One line about a finished request. The steps are behind it. */
function RunLine({ run: { did, seconds, model } }: { run: Run }) {
  const line = [model && modelName(model), t('{0} 秒', seconds), did.length > 0 && t('{0} 步', did.length)].filter(Boolean).join(' · ')
  if (did.length === 0) return <small>{line}</small>
  return (
    <details className="ai-run">
      <summary>{line}</summary>
      <Done did={did} />
    </details>
  )
}

/** `claude-sonnet-5-6` as people say it. */
function modelName(id: string) {
  const [, family = '', version = ''] = /^claude-([a-z]+)-(\d+(?:-\d)?)(?!\d)/.exec(id) ?? []
  return family ? `${family[0]!.toUpperCase()}${family.slice(1)} ${version.replace('-', '.')}` : id
}

/** For people who would rather use the agent that they have already. */
function Connect({ session }: { session: Session }) {
  const [command, setCommand] = useState('')
  useEffect(() => {
    agentCommand().then(setCommand, (e: Error) => session.tell(e.message))
  }, [session])
  return (
    <div className="ai-key ai-connect">
      <p>{t('从终端连接')}</p>
      <code>{command}</code>
      <small>{t('在终端运行一次，再重开 Claude Code。草稿仍在这里试听和接受')}</small>
      <button className="apply" disabled={!command} onClick={() => navigator.clipboard.writeText(command).then(() => session.tell(t('已复制')), () => session.tell(t('无法复制，请手动选中')))}>
        {t('复制命令')}
      </button>
    </div>
  )
}

function LogEntry({ entry, session, state }: { entry: Entry; session: Session; state: SessionState }) {
  const { accepted, title } = entry
  const canTakeBack =
    accepted &&
    !state.ai.proposal &&
    accepted.codes.every(({ id, after }) => id in state.song.blocks && state.blocks[id]!.code === after && state.blocks[id]!.draft === after) &&
    accepted.edits.every((edit) => codeOf(state.song, edit) === edit.after) &&
    (accepted.edits.length > 0 || accepted.codes.some(({ before }) => before !== null) || state.song.tracks.some((t) => t.clips.some((c) => accepted.clips.includes(c.id))))
  return (
    <div className={`ai-${entry.from}`} role={entry.from === 'error' ? 'alert' : undefined}>
      {title && <span className="target">{title}</span>}
      <p>{entry.text}</p>
      {entry.run && <RunLine run={entry.run} />}
      {canTakeBack && (
        <button className="plain" onClick={() => session.ai.takeBack(accepted)}>
          {t('还原')}
        </button>
      )}
    </div>
  )
}

function Ask({ session, state }: { session: Session; state: SessionState }) {
  const [text, setText] = useState('')
  const [onlyThis, setOnlyThis] = useState(false)
  const field = useRef<HTMLTextAreaElement>(null)
  /** What stands behind an @ that is being typed, up to the cursor. */
  const [query, setQuery] = useState<string | null>(null)
  const [at, setAt] = useState(0)
  const { step, proposal, lines } = state.ai
  const { target } = session
  const tags = tagsOf(session)
  const found = query === null || proposal ? [] : mentionables(session).filter(({ label }) => label.toLowerCase().includes(query.toLowerCase())).slice(0, 8)
  const look = ({ value, selectionStart }: HTMLTextAreaElement) => {
    setQuery(/@([^\s@]*)$/.exec(value.slice(0, selectionStart))?.[1] ?? null)
    setAt(0)
  }
  /** Selects it, so that the timeline shows the same as the tags. */
  const mention = ({ add }: Mentionable) => {
    const { value, selectionStart } = field.current!
    const start = value.slice(0, selectionStart).lastIndexOf('@')
    setText(value.slice(0, start) + value.slice(selectionStart))
    setQuery(null)
    add()
  }
  const ids = target.kind === 'block' ? [target.id] : target.kind === 'blocks' ? target.ids : []
  const uses = target.kind === 'block' ? session.usesOf(target.clip.src) : 0
  const pointed = lines && target.kind === 'block' && lines.id === target.id ? lines : null
  const obstacle =
    ids
      .map((id) => {
        const { draft, code, status } = state.blocks[id]!
        if (proposal) return null
        if (draft !== code) return t('{0} 有未应用的改动', id)
        return /waiting|rendering/.test(status) ? t('{0} 渲染中', id) : null
      })
      .find((reason) => reason !== null) ?? null
  const send = () => {
    if (step || obstacle || !text.trim()) return
    void session.ai.ask({ text: text.trim(), onlyThis: onlyThis && uses > 1 })
    setText('')
  }
  const example = proposal
    ? t('继续修改')
      : ids.length > 0
        ? t('修改 {0}', tags.length === 1 ? tags[0]!.label : t('{0} 个代码块', ids.length))
        : target.kind === 'song'
        ? t('编写或修改　@ 引用轨道和代码块')
        : target.kind === 'place' && target.isTrack
        ? t('编写或修改 {0}', target.title)
        : t('描述新片段')
  return (
    <div className="ai-ask">
      <div className="ai-about">
        {proposal ? (
          <span className="target">{t('{0} · 草稿', titleOf(proposal))}</span>
        ) : (
          <>
            {tags.length === 0 && (
              <span className="target whole" data-hint={t('没有选择时，范围是整首歌')}>
                {t('整首歌')}
              </span>
            )}
            {tags.map(({ key, label, hue, remove }) => (
              <Tag key={key} label={label} hue={hue} onRemove={remove} />
            ))}
            {pointed && <Tag label={t('第 {0} 到 {1} 行', pointed.from, pointed.to)} onRemove={() => session.ai.pointAt(null)} />}
          </>
        )}
        {!proposal && uses > 1 && (
          <select
            aria-label={t('改哪几处')}
            data-hint={t('修改范围　仅此片段会复制一份代码')}
            value={onlyThis ? 'one' : 'all'}
            onChange={(e) => setOnlyThis(e.target.value === 'one')}
          >
            <option value="all">{t('全部 {0} 个片段', uses)}</option>
            <option value="one">{t('仅此片段')}</option>
          </select>
        )}
      </div>
      {found.length > 0 && (
        <div className="mentions" role="listbox" aria-label={t('引用')}>
          {found.map((one, i) => (
            <button
              key={one.key}
              role="option"
              aria-selected={i === at}
              // Before the field loses the focus.
              onPointerDown={(e) => {
                e.preventDefault()
                mention(one)
              }}
            >
              <i className={one.hue} />
              {one.label}
              <small>{one.kind}</small>
            </button>
          ))}
        </div>
      )}
      <textarea
        ref={field}
        aria-label={t('对 Agent 说')}
        rows={3}
        value={text}
        placeholder={obstacle ?? example}
        onChange={(e) => {
          setText(e.target.value)
          look(e.target)
        }}
        onSelect={(e) => query !== null && look(e.currentTarget)}
        onBlur={() => setQuery(null)}
        onKeyDown={(e) => {
          if (found.length > 0 && !e.nativeEvent.isComposing) {
            const by = { ArrowDown: 1, ArrowUp: -1 }[e.key]
            if (by) {
              e.preventDefault()
              return setAt((at + by + found.length) % found.length)
            }
            if (e.key === 'Enter' || e.key === 'Tab') {
              e.preventDefault()
              return mention(found[at]!)
            }
            if (e.key === 'Escape') return setQuery(null)
          }
          // Enter also confirms a word in Chinese input. That Enter must not send.
          if (e.key !== 'Enter' || e.shiftKey || e.ctrlKey || e.metaKey || e.nativeEvent.isComposing) return
          e.preventDefault()
          send()
        }}
      />
      <div className="ai-buttons">
        <ModelPick session={session} state={state} />
        <small>{text.trim() && obstacle}</small>
        {step ? (
          <button className="plain" data-hint={t('停止这次请求')} onClick={() => session.ai.cancel()}>
            <Square size={11} fill="currentColor" /> {t('停止')}
          </button>
        ) : (
          <button className="apply" disabled={obstacle !== null || !text.trim()} onClick={send}>
            {t('发送')} <kbd>Enter</kbd>
          </button>
        )}
      </div>
    </div>
  )
}

const EFFORT_NAMES = { low: t('低'), medium: t('中'), high: t('高') }

/** One list for everything about the model. The models themselves come first, one click away. */
function ModelPick({ session, state }: { session: Session; state: SessionState }) {
  const { source, model, effort, step } = state.ai
  const usesKey = source === 'key'
  return (
    <Pick
      label={t('模型')}
      value={modelName(model)}
      detail={EFFORT_NAMES[effort]}
      disabled={step !== null}
      groups={[
        MODELS.map((one) => ({
          label: modelName(one),
          hint: one.includes('fable') && !usesKey ? t('可能在套餐外计费') : undefined,
          checked: one === model,
          run: () => session.ai.chooseModel(one, effort),
        })),
        EFFORTS.map((one, i) => ({ label: EFFORT_NAMES[one], title: i === 0 ? t('思考') : undefined, hint: t('思考程度　越高越慢，用量越多'), checked: one === effort, run: () => session.ai.chooseModel(model, one) })),
        [{ label: t('使用 API 密钥'), hint: t('按用量计费　关闭时使用 Claude 套餐'), checked: usesKey, run: () => void session.ai.choose(usesKey ? 'claude-code' : 'key') }],
      ]}
    />
  )
}

/** A quiet button that shows the choice and opens the list above it. */
function Pick({ label, value, detail, disabled, groups }: { label: string; value: string; detail?: string; disabled?: boolean; groups: MenuItem[][] }) {
  const [at, setAt] = useState<{ x: number; y: number } | null>(null)
  const close = useCallback(() => setAt(null), [])
  return (
    <>
      <button
        type="button"
        className="pick"
        aria-label={`${label}：${value}${detail ? ` ${detail}` : ''}`}
        aria-haspopup="menu"
        aria-expanded={at !== null}
        disabled={disabled}
        onClick={(e) => {
          const { left, top } = e.currentTarget.getBoundingClientRect()
          setAt({ x: left, y: top - 4 })
        }}
      >
        {value} {detail && <small>{detail}</small>}
        <ChevronDown size={12} />
      </button>
      {at && <Menu {...at} isAbove groups={groups} onClose={close} />}
    </>
  )
}

/** One part of the selection. The cross takes it out of the selection as well. */
function Tag({ label, hue = '', onRemove }: { label: string; hue?: string; onRemove: () => void }) {
  return (
    <span className={`target tag ${hue}`}>
      {label}
      <button aria-label={t('取消选择 {0}', label)} data-hint={t('取消选择')} onClick={onRemove}>
        <X size={12} />
      </button>
    </span>
  )
}

/** Claude Code answers with the plan of the user, once it is there and signed in. */
function CodeSetup({ session, needs }: { session: Session; needs: NonNullable<SessionState['ai']['needs']> }) {
  return (
    <div className="ai-key ai-setup" role="status">
      <p>{needs.isSigningIn ? t('请在浏览器里完成登录') : needs.reason}</p>
      {needs.what === 'signed-out' ? (
        <button className="apply" disabled={needs.isSigningIn} data-hint={t('打开浏览器，登录 Claude 账号')} onClick={() => void session.ai.signIn()}>
          {needs.isSigningIn ? t('等待登录') : t('登录')}
        </button>
      ) : (
        <>
          <a href="https://code.claude.com/docs/en/overview" target="_blank" rel="noreferrer">
            {t('安装')}
          </a>
          <button className="plain" onClick={() => void session.ai.choose('claude-code')}>
            {t('重新检查')}
          </button>
        </>
      )}
      <button className="plain" data-hint={t('按用量计费')} onClick={() => void session.ai.choose('key')}>
        {t('改用 API 密钥')}
      </button>
    </div>
  )
}

function KeyForm({ reason, unsent, onSave, onOther }: { reason: string; unsent: boolean; onSave: (key: string) => void; onOther: () => void }) {
  const [key, setKey] = useState('')
  const [isOpen, setOpen] = useState(false)
  if (!isOpen && !unsent)
    return (
      <div className="ai-key ai-setup">
        <p>{reason}</p>
        <button className="plain" onClick={() => setOpen(true)}>
          {t('设置密钥')}
        </button>
        <button className="plain" data-hint={t('使用套餐额度，不需要密钥')} onClick={onOther}>
          {t('改用 Claude 套餐')}
        </button>
      </div>
    )
  return (
    <form
      className="ai-key"
      onSubmit={(e) => {
        e.preventDefault()
        if (key.trim()) onSave(key)
      }}
    >
      <p>{reason}</p>
      <label>
        <input type="password" aria-label={t('Claude API 密钥')} autoComplete="off" value={key} placeholder="sk-ant-…" onChange={(e) => setKey(e.target.value)} />
      </label>
      <small>
        {t('从 platform.claude.com 获取，按用量计费。仅保存在本机')}
      </small>
      <button className="apply" disabled={!key.trim()}>
        {unsent ? t('保存并发送') : t('保存')}
      </button>
      <button type="button" className="plain" data-hint={t('使用套餐额度，不需要密钥')} onClick={onOther}>
        {t('改用 Claude 套餐')}
      </button>
    </form>
  )
}
