import { useEffect, useRef, useState } from 'react'
import { blockIdOf } from '../shared/song'
import { clipAt } from './arrange'
import type { Entry, Proposal } from './coauthor'
import type { Session, SessionState } from './session'

export function AiPanel({ session, state }: { session: Session; state: SessionState }) {
  const { log, step, needsKey, proposal } = state.ai
  const end = useRef<HTMLDivElement>(null)
  useEffect(() => {
    end.current!.scrollIntoView({ block: 'end' })
  }, [log, step, proposal, needsKey])

  return (
    <aside className="ai" aria-label="AI" hidden={!state.panels.ai}>
      <div className="ai-bar">
        <strong>AI</strong>
        {log.length > 0 && (
          <button className="plain" onClick={() => session.ai.startOver()}>
            新对话
          </button>
        )}
      </div>
      <div className="ai-log">
        {log.length === 0 && !needsKey && <p className="ai-hint">选中代码片段，描述你要的改动。草稿先试听，接受后才写入工程。</p>}
        {log.map((entry, i) => (
          <LogEntry key={i} entry={entry} session={session} state={state} />
        ))}
        {step && (
          <p className="ai-step" role="status">
            {step}
            <button className="plain" onClick={() => session.ai.cancel()}>
              停止
            </button>
          </p>
        )}
        {needsKey && <KeyForm reason={needsKey} onSave={(key) => session.ai.setKey(key)} />}
        {proposal && <Decision proposal={proposal} session={session} />}
        <div ref={end} />
      </div>
      <Ask session={session} state={state} />
    </aside>
  )
}

function LogEntry({ entry, session, state }: { entry: Entry; session: Session; state: SessionState }) {
  const { accepted } = entry
  const canTakeBack =
    accepted && !state.ai.proposal && accepted.id in state.song.blocks && state.blocks[accepted.id]!.draft === accepted.after
  return (
    <p className={`ai-${entry.from}`} role={entry.from === 'error' ? 'alert' : undefined}>
      {entry.text}
      {canTakeBack && (
        <button className="plain" onClick={() => session.ai.takeBack(accepted)}>
          还原
        </button>
      )}
    </p>
  )
}

function Decision({ proposal, session }: { proposal: Proposal; session: Session }) {
  const { id, hearing, louder } = proposal
  const amount = louder === null ? 0 : Math.abs(louder)
  return (
    <div className="ai-decision">
      <strong>{id} 的草稿</strong>
      <div className="ab" role="group" aria-label="对比试听" data-hint="播放歌曲，来回切换对比。两版已调到同样响度">
        {(['before', 'after'] as const).map((version) => (
          <button
            key={version}
            aria-pressed={hearing === version}
            disabled={version === 'before' && louder === null}
            onClick={() => session.ai.hear(version)}
          >
            {version === 'before' ? '原版' : '草稿'}
          </button>
        ))}
      </div>
      {amount >= 0.5 && (
        <small>
          草稿比原版{louder! > 0 ? '响' : '轻'} {amount.toFixed(1)} dB，试听时已拉平。
        </small>
      )}
      <div className="ai-buttons">
        <button className="plain" onClick={() => session.ai.reject()}>
          拒绝
        </button>
        <button className="apply" onClick={() => session.ai.accept()}>
          接受
        </button>
      </div>
    </div>
  )
}

function Ask({ session, state }: { session: Session; state: SessionState }) {
  const [text, setText] = useState('')
  const { step, proposal } = state.ai
  const clip = state.selected && clipAt(state.song, state.selected)
  const id = clip && blockIdOf(clip.src)
  const block = id ? state.blocks[id]! : null
  const obstacle = proposal
    ? '先接受或拒绝上面的草稿'
    : !block
      ? '先选中一个代码片段'
      : block.draft !== block.code
        ? `${id} 有未应用的改动，先应用或还原`
        : /waiting|rendering/.test(block.status)
          ? `${id} 渲染完就能发送`
          : null
  const send = () => {
    if (step || obstacle || !text.trim()) return
    void session.ai.ask(text.trim())
    setText('')
  }
  return (
    <div className="ai-ask">
      {id && <span className="target">{id}</span>}
      <textarea
        aria-label="对 AI 说"
        rows={3}
        value={text}
        placeholder={obstacle ?? '描述要改什么，例如：更亮一点，节奏留空一些'}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          // Enter also confirms a word in Chinese input. That Enter must not send.
          if (e.key !== 'Enter' || e.shiftKey || e.nativeEvent.isComposing) return
          e.preventDefault()
          send()
        }}
      />
      <div className="ai-buttons">
        <small>{text.trim() && obstacle}</small>
        <button className="apply" disabled={step !== null || obstacle !== null || !text.trim()} onClick={send}>
          发送 <kbd>Enter</kbd>
        </button>
      </div>
    </div>
  )
}

function KeyForm({ reason, onSave }: { reason: string; onSave: (key: string) => void }) {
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
        保存并发送
      </button>
    </form>
  )
}
