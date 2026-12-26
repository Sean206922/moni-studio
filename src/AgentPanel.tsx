import { ArrowUp, AudioLines, Check, ChevronDown, Ellipsis, LoaderCircle, Monitor, Play, Square, X } from 'lucide-react'
import { useCallback, useEffect, useRef, useState, type MouseEvent, type RefObject } from 'react'
import { EFFORTS, nameOfClaude } from '../shared/ai'
import type { Entry, Run } from '../shared/chat'
import { t, type Words } from '../shared/text'
import { AgentNeeds } from './AgentSetup'
import { ChatName, dayOf, RemoveChat } from './ChatEdit'
import type { Proposal, Step } from './coauthor'
import { decisionsOn, hasNoOriginal, titleOf } from './EditorPanel'
import { PathText } from './FolderField'
import { Menu, type MenuItem } from './Menu'
import { mentionables, tagsOf, type Mentionable } from './mentions'
import type { Session, SessionState } from './session'
import { codeOf } from './treatment'

export function AgentPanel({ session, state }: { session: Session; state: SessionState }) {
  const { log, step, needs, proposal } = state.ai
  const [text, setText] = useState('')
  const field = useRef<HTMLTextAreaElement>(null)
  const end = useRef<HTMLDivElement>(null)
  useEffect(() => {
    end.current!.scrollIntoView({ block: 'end' })
  }, [log, step, proposal, needs])
  const isBlank = log.length === 0 && !step && !proposal
  const start = (words: string) => {
    setText(words)
    field.current!.focus()
  }

  return (
    <aside className="ai" aria-label="Agent" hidden={!state.panels.agent}>
      <ChatBar session={session} state={state} />
      <div className="ai-log">
        {isBlank && <Beginning session={session} state={state} onStart={start} />}
        {log.map((entry, i) => (
          <LogEntry key={i} entry={entry} session={session} state={state} />
        ))}
        {step && <Working step={step} />}
        {proposal && !step && <ChangeCard proposal={proposal} session={session} />}
        <AgentNeeds session={session} state={state} />
        <div ref={end} />
      </div>
      <Ask session={session} state={state} text={text} setText={setText} field={field} />
      <SongPlace session={session} place={state.place} />
    </aside>
  )
}

/** Opens a menu at the button that was pressed. */
function useMenu(isAbove = false) {
  const [at, setAt] = useState<{ x: number; y: number } | null>(null)
  const close = useCallback(() => setAt(null), [])
  const open = (e: MouseEvent<HTMLElement>) => {
    const { left, top, bottom } = e.currentTarget.getBoundingClientRect()
    setAt({ x: left, y: isAbove ? top - 4 : bottom + 2 })
  }
  const menu = (groups: MenuItem[][]) => at && <Menu {...at} isAbove={isAbove} groups={groups} onClose={close} />
  return { isOpen: at !== null, open, menu }
}

/** The name of the conversation, with the others of this song behind it, and what can be done with it. */
function ChatBar({ session, state }: { session: Session; state: SessionState }) {
  const { chat, chats, title, log, step } = state.ai
  const others = useMenu()
  const more = useMenu()
  const [isRenaming, setRenaming] = useState(false)
  const [isRemoving, setRemoving] = useState(false)
  const info = chats.find(({ id }) => id === chat)
  return (
    <div className="ai-bar">
      {isRenaming && chat ? (
        <ChatName
          title={title}
          onDone={(wanted) => {
            setRenaming(false)
            if (wanted && wanted !== title) session.ai.renameChat(chat, wanted)
          }}
        />
      ) : (
        <button
          className="chat-pick"
          aria-label={t('对话：{0}', title)}
          aria-haspopup="menu"
          aria-expanded={others.isOpen}
          disabled={chats.length === 0}
          data-hint={title}
          onClick={others.open}
          onDoubleClick={() => chat && setRenaming(true)}
          onKeyDown={(e) => e.key === 'F2' && chat && setRenaming(true)}
        >
          <strong>{title}</strong>
          {chats.length > 0 && <ChevronDown size={13} />}
        </button>
      )}
      <button className="icon" aria-label={t('对话选项')} aria-haspopup="menu" aria-expanded={more.isOpen} data-hint={t('对话选项')} onClick={more.open}>
        <Ellipsis size={16} />
      </button>
      {others.menu([chats.slice(0, 12).map((one) => ({ label: one.title, checked: one.id === chat, run: () => void session.ai.openChat(one.id) }))])}
      {more.menu([
        [
          { label: t('新对话'), disabled: log.length === 0, run: () => session.ai.newChat() },
          { label: t('重命名'), keys: 'F2', disabled: !chat, run: () => setRenaming(true) },
        ],
        [
          { label: t('打开歌曲文件夹'), run: () => void session.showFolder() },
          { label: t('Agent 设置'), run: () => session.openDialog('settings agent') },
        ],
        [{ label: t('删除对话'), isBad: true, disabled: !info || step !== null, run: () => setRemoving(true) }],
      ])}
      {isRemoving && info && <RemoveChat chat={info} session={session} onClose={() => setRemoving(false)} />}
    </div>
  )
}

/** Which folder the Agent works on. */
function SongPlace({ session, place }: { session: Session; place: string }) {
  const { isOpen, open, menu } = useMenu(true)
  return (
    <>
      <button className="ai-place" aria-label={t('歌曲文件夹：{0}', place)} aria-haspopup="menu" aria-expanded={isOpen} data-hint={place} onClick={open}>
        <Monitor size={13} />
        <PathText path={place} />
      </button>
      {menu([
        [
          { label: t('打开文件夹'), run: () => void session.showFolder() },
          { label: t('复制路径'), run: () => void navigator.clipboard.writeText(place).then(() => session.tell(t('已复制')), () => session.tell(t('无法复制，请手动选中'))) },
        ],
      ])}
    </>
  )
}

/** What people often want from a selection like this one. */
function startersFor(session: Session, { song }: SessionState): Words[] {
  const { target } = session
  if (target.kind === 'block' || target.kind === 'blocks') return ['换一种节奏', '减少音符', '更换音色']
  if (target.kind === 'place' || song.tracks.every(({ clips }) => clips.length === 0)) return ['编写鼓', '编写贝斯', '编写和弦']
  return ['平衡各轨音量', '加强段落对比', '添加旋律']
}

/** A new conversation. The words go into the field, where they can still be changed. */
function Beginning({ session, state, onStart }: { session: Session; state: SessionState; onStart: (words: string) => void }) {
  const { chats } = state.ai
  return (
    <div className="ai-beginning">
      {startersFor(session, state).map((words) => (
        <button key={words} className="starter" onClick={() => onStart(t(words))}>
          <AudioLines size={14} />
          {t(words)}
        </button>
      ))}
      {chats.length > 0 && (
        <section aria-label={t('最近')}>
          <h3>{t('最近')}</h3>
          {chats.slice(0, 4).map(({ id, title, changed }) => (
            <button key={id} onClick={() => void session.ai.openChat(id)}>
              <span>{title}</span>
              <small>{dayOf(changed)}</small>
            </button>
          ))}
        </section>
      )}
    </div>
  )
}

/** All that has changed, by the parts of the song. The code is in the editor. */
function ChangeCard({ proposal, session }: { proposal: Proposal; session: Session }) {
  const { sections, section } = session.ai
  const { hearing, louder } = proposal
  const [no, yes] = decisionsOn(proposal, section)
  return (
    <div className="ai-card" role="group" aria-label={t('改动')}>
      <header>
        <strong>{titleOf(proposal)}</strong>
        {louder !== null && Math.abs(louder) >= 0.5 && <small>{`${louder > 0 ? '+' : '−'}${Math.abs(louder).toFixed(1)} dB`}</small>}
      </header>
      {sections.map((one) => {
        const isHeard = one.startBar === section?.startBar
        return (
          <button key={one.startBar} aria-pressed={isHeard} aria-label={t('试听 {0}', one.title)} data-hint={isHeard ? t('点击回到全部') : t('点击循环播放')} onClick={() => session.ai.listen(isHeard ? null : one)}>
            {isHeard ? <Square size={11} fill="currentColor" /> : <Play size={12} />}
            <span>{one.title}</span>
            <small>{t('{0} 处', one.ids.length)}</small>
          </button>
        )
      })}
      <footer>
        <button className="plain" aria-pressed={hearing === 'before'} disabled={hasNoOriginal(proposal)} data-hint={t('A/B 对比　按住 O 听原版{0}', louder === null ? '' : t('　响度已匹配'))} onClick={() => session.ai.hear(hearing === 'before' ? 'after' : 'before')}>
          {t('原版')}
        </button>
        <button className="plain push" onClick={() => session.ai.reject()}>
          {no}
        </button>
        <button className="apply" onClick={() => session.ai.accept()}>
          {yes}
        </button>
      </footer>
    </div>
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
      {did.length > 0 && (
        <div className="did" ref={(box) => void box?.scrollTo(0, box.scrollHeight)}>
          <Done did={did} />
        </div>
      )}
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
  const line = [model && nameOfClaude(model), t('{0} 秒', seconds), did.length > 0 && t('{0} 步', did.length)].filter(Boolean).join(' · ')
  if (did.length === 0) return <small>{line}</small>
  return (
    <details className="ai-run">
      <summary>{line}</summary>
      <div className="did">
        <Done did={did} />
      </div>
    </details>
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
      {entry.run && <RunLine run={entry.run} />}
      {title && <small>{title}</small>}
      <p>{entry.text}</p>
      {canTakeBack && (
        <button className="plain" onClick={() => session.ai.takeBack(accepted)}>
          {t('还原')}
        </button>
      )}
    </div>
  )
}

interface AskProps {
  session: Session
  state: SessionState
  text: string
  setText: (text: string) => void
  field: RefObject<HTMLTextAreaElement | null>
}

function Ask({ session, state, text, setText, field }: AskProps) {
  const [onlyThis, setOnlyThis] = useState(false)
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
        rows={2}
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
          <button className="send" aria-label={t('停止')} data-hint={t('停止这次请求')} onClick={() => session.ai.cancel()}>
            <Square size={11} fill="currentColor" />
          </button>
        ) : (
          <button className="send" aria-label={t('发送')} data-hint={t('发送　Enter')} disabled={obstacle !== null || !text.trim()} onClick={send}>
            <ArrowUp size={16} />
          </button>
        )}
      </div>
    </div>
  )
}

const EFFORT_NAMES = { low: t('低'), medium: t('中'), high: t('高') }

/** One list for who answers and how. The models come first, one click away. */
function ModelPick({ session, state }: { session: Session; state: SessionState }) {
  const { source, model, effort, step, agents, hasKey } = state.ai
  const { isOpen, open, menu } = useMenu(true)
  const { models } = session.ai
  const name = models.find(({ id }) => id === model)?.name ?? agents.find(({ id }) => id === source)?.name ?? 'Agent'
  const sources = [...agents.filter(({ id, state }) => state !== 'missing' || id === source), ...(hasKey || source === 'key' ? [{ id: 'key' as const, name: 'Claude API' }] : [])]
  return (
    <>
      <button type="button" className="pick" aria-label={t('模型：{0} {1}', name, EFFORT_NAMES[effort])} aria-haspopup="menu" aria-expanded={isOpen} disabled={step !== null} onClick={open}>
        {name} <small>{EFFORT_NAMES[effort]}</small>
        <ChevronDown size={12} />
      </button>
      {menu([
        models.map((one) => ({
          label: one.name,
          hint: one.id.includes('fable') && source === 'claude-code' ? t('可能在套餐外计费') : undefined,
          checked: one.id === model,
          run: () => session.ai.chooseModel(one.id, effort),
        })),
        EFFORTS.map((one, i) => ({ label: EFFORT_NAMES[one], title: i === 0 ? t('思考') : undefined, hint: t('思考程度　越高越慢，用量越多'), checked: one === effort, run: () => session.ai.chooseModel(model, one) })),
        [
          ...sources.map(({ id, name }) => ({ label: name, checked: id === source, run: () => void session.ai.choose(id) })),
          { label: t('Agent 设置'), run: () => session.openDialog('settings agent') },
        ],
      ].filter((group) => group.length > 0))}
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
