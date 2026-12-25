import { Plug, X } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { MAX_BLOCK_BARS } from '../shared/song'
import { agentCommand } from './api'
import type { Entry } from './coauthor'
import { titleOf } from './EditorPanel'
import type { Session, SessionState } from './session'
import { codeOf } from './treatment'

export function AgentPanel({ session, state }: { session: Session; state: SessionState }) {
  const { log, step, needsKey, proposal, unsent } = state.ai
  const [isConnecting, setIsConnecting] = useState(false)
  const end = useRef<HTMLDivElement>(null)
  useEffect(() => {
    end.current!.scrollIntoView({ block: 'end' })
  }, [log, step, proposal, needsKey])

  return (
    <aside className="ai" aria-label="Agent" hidden={!state.panels.agent}>
      <div className="ai-bar">
        <strong>Agent</strong>
        <button className="plain push" aria-label="连接外部 Agent" aria-expanded={isConnecting} data-hint="连接 Claude Code　使用套餐额度" onClick={() => setIsConnecting(!isConnecting)}>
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
        {step && (
          <p className="ai-step" role="status">
            {step.text}
            <button className="plain" onClick={() => session.ai.cancel()}>
              停止
            </button>
          </p>
        )}
        {needsKey && <KeyForm reason={needsKey} unsent={unsent} onSave={(key) => session.ai.setKey(key)} onOther={isConnecting ? undefined : () => setIsConnecting(true)} />}
        <div ref={end} />
      </div>
      <Ask session={session} state={state} />
    </aside>
  )
}

/** For people who would rather use the agent that they have already. */
function Connect({ session }: { session: Session }) {
  const [command, setCommand] = useState('')
  useEffect(() => {
    agentCommand().then(setCommand, (e: Error) => session.tell(e.message))
  }, [session])
  return (
    <div className="ai-key ai-connect">
      <p>连接 Claude Code</p>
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
  const { step, proposal, lines } = state.ai
  const { target } = session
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
      : ids.length > 1
        ? `修改 ${ids.length} 个代码块`
        : ids.length > 0
        ? `修改 ${ids[0]}`
        : '描述新片段'
  return (
    <div className="ai-ask">
      <div className="ai-about">
        <span className="target">{proposal ? `${titleOf(proposal)}  · 草稿` : target.kind === 'block' ? `${target.id}.js` : target.title}</span>
        {!proposal && pointed && (
          <span className="target">
            第 {pointed.from} 到 {pointed.to} 行
            <button aria-label="不带这几行" onClick={() => session.ai.pointAt(null)}>
              <X size={12} />
            </button>
          </span>
        )}
        {!proposal && target.kind === 'place' && target.track && (
          <select
            aria-label="新片段的长度"
            data-hint="新片段长度"
            value={target.bars}
            onChange={(e) => session.setTargetBars(Number(e.target.value))}
          >
            {Array.from({ length: MAX_BLOCK_BARS }, (_, i) => (
              <option key={i} value={i + 1}>
                {i + 1} 小节
              </option>
            ))}
          </select>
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
      <textarea
        aria-label="对 Agent 说"
        rows={3}
        value={text}
        placeholder={obstacle ?? example}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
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
        <small>{text.trim() && obstacle}</small>
        <button className="apply" disabled={step !== null || obstacle !== null || !text.trim()} onClick={send}>
          发送 <kbd>Enter</kbd>
        </button>
      </div>
    </div>
  )
}

function KeyForm({ reason, unsent, onSave, onOther }: { reason: string; unsent: boolean; onSave: (key: string) => void; onOther?: () => void }) {
  const [key, setKey] = useState('')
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
      {onOther && (
        <button type="button" className="plain" data-hint="使用套餐额度，不需要密钥" onClick={onOther}>
          改用 Claude Code
        </button>
      )}
    </form>
  )
}
