import { Check, LoaderCircle, Plug, Square, X } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { agentCommand } from './api'
import { MODELS, type ModelName } from '../shared/ai'
import type { Entry, Run, Source, Step } from './coauthor'
import { titleOf } from './EditorPanel'
import { mentionables, tagsOf, type Mentionable } from './mentions'
import type { Session, SessionState } from './session'
import { codeOf } from './treatment'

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
        <strong>Agent</strong>
        <button className="plain push" aria-label="从外部连接" aria-expanded={isConnecting} data-hint="从终端里的 Claude Code 改这首歌" onClick={() => setIsConnecting(!isConnecting)}>
          <Plug size={14} />
        </button>
        {log.length > 0 && (
          <button className="plain" onClick={() => session.ai.startOver()}>
            新对话
          </button>
        )}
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
        <time>{Math.max(0, Math.floor((now - since) / 1000))} 秒</time>
      </div>
    </div>
  )
}

const Done = ({ did }: { did: string[] }) =>
  did.map((what, i) => (
    <div key={i}>
      {what.endsWith('重写') ? <X size={13} /> : <Check size={13} />}
      {what}
    </div>
  ))

/** One line about a finished request. The steps are behind it. */
function RunLine({ run: { did, seconds, model } }: { run: Run }) {
  const line = [model && modelName(model), `${seconds} 秒`, did.length > 0 && `${did.length} 步`].filter(Boolean).join(' · ')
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
  return family ? `${capital(family)} ${version.replace('-', '.')}` : id
}
const capital = (word: string) => word[0]!.toUpperCase() + word.slice(1)

/** For people who would rather use the agent that they have already. */
function Connect({ session }: { session: Session }) {
  const [command, setCommand] = useState('')
  useEffect(() => {
    agentCommand().then(setCommand, (e: Error) => session.tell(e.message))
  }, [session])
  return (
    <div className="ai-key ai-connect">
      <p>从终端连接</p>
      <code>{command}</code>
      <small>在终端运行一次，再重开 Claude Code。草稿仍在这里试听和接受</small>
      <button className="apply" disabled={!command} onClick={() => navigator.clipboard.writeText(command).then(() => session.tell('已复制'), () => session.tell('无法复制，请手动选中'))}>
        复制命令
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
          还原
        </button>
      )}
    </div>
  )
}

function Ask({ session, state }: { session: Session; state: SessionState }) {
  const [text, setText] = useState('')
  const [onlyThis, setOnlyThis] = useState(false)
  const [mode, setMode] = useState<'agent' | 'ask'>('agent')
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
        if (draft !== code) return `${id} 有未应用的改动`
        return /waiting|rendering/.test(status) ? `${id} 渲染中` : null
      })
      .find((reason) => reason !== null) ?? null
  const send = () => {
    if (step || obstacle || !text.trim()) return
    void session.ai.ask({ text: text.trim(), onlyThis: onlyThis && uses > 1, onlyAnswer: mode === 'ask' })
    setText('')
  }
  const example = proposal
    ? '继续修改'
    : mode === 'ask'
      ? '提问'
      : ids.length > 0
        ? `修改 ${tags.length === 1 ? tags[0]!.label : `${ids.length} 个代码块`}`
        : target.kind === 'song'
        ? '编写或修改　@ 引用轨道和代码块'
        : target.kind === 'place' && target.isTrack
        ? `编写或修改 ${target.title}`
        : '描述新片段'
  return (
    <div className="ai-ask">
      <div className="ai-about">
        {proposal ? (
          <span className="target">{titleOf(proposal)}  · 草稿</span>
        ) : (
          <>
            {tags.length === 0 && (
              <span className="target whole" data-hint="没有选择时，范围是整首歌">
                整首歌
              </span>
            )}
            {tags.map(({ key, label, hue, remove }) => (
              <Tag key={key} label={label} hue={hue} onRemove={remove} />
            ))}
            {pointed && <Tag label={`第 ${pointed.from} 到 ${pointed.to} 行`} onRemove={() => session.ai.pointAt(null)} />}
          </>
        )}
        {!proposal && uses > 1 && (
          <select
            aria-label="改哪几处"
            data-hint="修改范围　仅此片段会复制一份代码"
            value={onlyThis ? 'one' : 'all'}
            onChange={(e) => setOnlyThis(e.target.value === 'one')}
          >
            <option value="all">全部 {uses} 个片段</option>
            <option value="one">仅此片段</option>
          </select>
        )}
      </div>
      {found.length > 0 && (
        <div className="mentions" role="listbox" aria-label="引用">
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
        aria-label="对 Agent 说"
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
        <select
          aria-label="模式"
          data-hint="Agent 编写和修改　Ask 只回答"
          value={mode}
          onChange={(e) => setMode(e.target.value as typeof mode)}
        >
          <option value="agent">Agent</option>
          <option value="ask">Ask</option>
        </select>
        <select
          aria-label="模型"
          data-hint="套餐额度通过 Claude Code 使用　API 密钥按用量计费　Fable 可能在套餐外计费"
          value={`${state.ai.source}/${state.ai.source === 'key' ? (state.ai.model ?? 'opus') : (state.ai.model ?? '')}`}
          disabled={step !== null}
          onChange={(e) => {
            const [source, model] = e.target.value.split('/')
            void session.ai.choose(source as Source, (model || null) as ModelName | null)
          }}
        >
          <optgroup label="Claude 套餐">
            <option value="claude-code/">默认模型</option>
            {MODELS.map((model) => (
              <option key={model} value={`claude-code/${model}`}>
                {capital(model)}
              </option>
            ))}
          </optgroup>
          <optgroup label="API 密钥">
            {MODELS.map((model) => (
              <option key={model} value={`key/${model}`}>
                {capital(model)} · API
              </option>
            ))}
          </optgroup>
        </select>
        <small>{text.trim() && obstacle}</small>
        {step ? (
          <button className="plain" data-hint="停止这次请求" onClick={() => session.ai.cancel()}>
            <Square size={11} fill="currentColor" /> 停止
          </button>
        ) : (
          <button className="apply" disabled={obstacle !== null || !text.trim()} onClick={send}>
            发送 <kbd>Enter</kbd>
          </button>
        )}
      </div>
    </div>
  )
}

/** One part of the selection. The cross takes it out of the selection as well. */
function Tag({ label, hue = '', onRemove }: { label: string; hue?: string; onRemove: () => void }) {
  return (
    <span className={`target tag ${hue}`}>
      {label}
      <button aria-label={`取消选择 ${label}`} data-hint="取消选择" onClick={onRemove}>
        <X size={12} />
      </button>
    </span>
  )
}

/** Claude Code answers with the plan of the user, once it is there and signed in. */
function CodeSetup({ session, needs }: { session: Session; needs: NonNullable<SessionState['ai']['needs']> }) {
  return (
    <div className="ai-key ai-setup" role="status">
      <p>{needs.isSigningIn ? '请在浏览器里完成登录' : needs.reason}</p>
      {needs.what === 'signed-out' ? (
        <button className="apply" disabled={needs.isSigningIn} data-hint="打开浏览器，登录 Claude 账号" onClick={() => void session.ai.signIn()}>
          {needs.isSigningIn ? '等待登录' : '登录'}
        </button>
      ) : (
        <>
          <a href="https://code.claude.com/docs/en/overview" target="_blank" rel="noreferrer">
            安装
          </a>
          <button className="plain" onClick={() => void session.ai.choose('claude-code')}>
            重新检查
          </button>
        </>
      )}
      <button className="plain" data-hint="按用量计费" onClick={() => void session.ai.choose('key')}>
        改用 API 密钥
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
          设置密钥
        </button>
        <button className="plain" data-hint="使用套餐额度，不需要密钥" onClick={onOther}>
          改用 Claude Code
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
        <input type="password" aria-label="Claude API 密钥" autoComplete="off" value={key} placeholder="sk-ant-…" onChange={(e) => setKey(e.target.value)} />
      </label>
      <small>
        从 platform.claude.com 获取，按用量计费。仅保存在本机
      </small>
      <button className="apply" disabled={!key.trim()}>
        {unsent ? '保存并发送' : '保存'}
      </button>
      <button type="button" className="plain" data-hint="使用套餐额度，不需要密钥" onClick={onOther}>
        改用 Claude Code
      </button>
    </form>
  )
}
