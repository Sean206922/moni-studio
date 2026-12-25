import { X } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { MAX_BLOCK_BARS } from '../shared/song'
import type { Entry } from './coauthor'
import type { Session, SessionState } from './session'

export function AgentPanel({ session, state }: { session: Session; state: SessionState }) {
  const { log, step, needsKey, proposal, unsent } = state.ai
  const end = useRef<HTMLDivElement>(null)
  useEffect(() => {
    end.current!.scrollIntoView({ block: 'end' })
  }, [log, step, proposal, needsKey])

  return (
    <aside className="ai" aria-label="Agent" hidden={!state.panels.agent}>
      <div className="ai-bar">
        <strong>Agent</strong>
        {log.length > 0 && (
          <button className="plain" onClick={() => session.ai.startOver()}>
            新对话
          </button>
        )}
      </div>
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
        {needsKey && <KeyForm reason={needsKey} unsent={unsent} onSave={(key) => session.ai.setKey(key)} />}
        <div ref={end} />
      </div>
      <Ask session={session} state={state} />
    </aside>
  )
}

function LogEntry({ entry, session, state }: { entry: Entry; session: Session; state: SessionState }) {
  const { accepted, title } = entry
  const canTakeBack =
    accepted &&
    !state.ai.proposal &&
    accepted.id in state.song.blocks &&
    state.blocks[accepted.id]!.draft === accepted.after &&
    (accepted.before !== null || state.song.tracks.some((t) => t.clips.some((c) => c.id === accepted.clip)))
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
  const block = target.kind === 'block' ? state.blocks[target.id]! : null
  const uses = target.kind === 'block' ? session.usesOf(target.clip.src) : 0
  const pointed = lines && target.kind === 'block' && lines.id === target.id ? lines : null
  const obstacle =
    proposal || !block || target.kind !== 'block'
      ? null
      : block.draft !== block.code
        ? `${target.id} 有未应用的改动，先应用或还原`
        : /waiting|rendering/.test(block.status)
          ? `${target.id} 渲染完就能发送`
          : null
  const send = () => {
    if (step || obstacle || !text.trim()) return
    void session.ai.ask({ text: text.trim(), onlyThis: onlyThis && uses > 1, onlyAnswer: mode === 'ask' })
    setText('')
  }
  const example = proposal
    ? '接着改这份草稿，例如：再暗一点'
    : mode === 'ask'
      ? '只回答，不改歌，例如：这里为什么显得挤？'
      : block
        ? '描述要改什么，例如：更亮一点，节奏留空一些'
        : '描述想要什么，例如：一层很轻的铺底'
  return (
    <div className="ai-ask">
      <div className="ai-about">
        <span className="target">{proposal ? `${proposal.id} 的草稿` : target.kind === 'block' ? `${target.id}.js` : target.title}</span>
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
            data-hint="新片段的长度，最长 8 小节"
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
            data-hint="几个片段共用这段代码。只改这一处，会给选中的片段一份自己的代码"
            value={onlyThis ? 'one' : 'all'}
            onChange={(e) => setOnlyThis(e.target.value === 'one')}
          >
            <option value="all">改全部 {uses} 处</option>
            <option value="one">只改这一处</option>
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
          data-hint="Agent 会写草稿给你试听。Ask 只回答问题"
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

function KeyForm({ reason, unsent, onSave }: { reason: string; unsent: boolean; onSave: (key: string) => void }) {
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
        Claude API 密钥
        <input type="password" autoComplete="off" value={key} placeholder="sk-ant-…" onChange={(e) => setKey(e.target.value)} />
      </label>
      <small>
        在 platform.claude.com 创建，按用量付费。只存在这台电脑的用户文件夹里，不进工程文件夹。
      </small>
      <button className="apply" disabled={!key.trim()}>
        {unsent ? '保存并发送' : '保存'}
      </button>
    </form>
  )
}
