import { javascript } from '@codemirror/lang-javascript'
import { unifiedMergeView } from '@codemirror/merge'
import { EditorState, Prec } from '@codemirror/state'
import { oneDark } from '@codemirror/theme-one-dark'
import { EditorView, keymap, lineNumbers } from '@codemirror/view'
import { basicSetup } from 'codemirror'
import { useEffect, useRef, type PointerEvent } from 'react'
import { audioNameOf, blockIdOf, MAX_BLOCK_BARS } from '../shared/song'
import { AddHere } from './AddHere'
import { clipAt } from './arrange'
import type { Proposal } from './coauthor'
import { MOD } from './keys'
import { NameField } from './NameField'
import type { Session, SessionState } from './session'

const LENGTHS = Array.from({ length: MAX_BLOCK_BARS }, (_, i) => i + 1)

export function EditorPanel({ session, state }: { session: Session; state: SessionState }) {
  return (
    <section className="code" aria-label="编辑器" hidden={!state.panels.editor}>
      <Divider session={session} height={state.panels.height} />
      <Content session={session} state={state} />
    </section>
  )
}

function Content({ session, state }: { session: Session; state: SessionState }) {
  const clip = state.selected && clipAt(state.song, state.selected)
  const { proposal } = state.ai
  if (proposal) return <Draft proposal={proposal} busy={state.ai.step !== null} session={session} />
  if (!clip)
    return (
      <div className="nothing">
        <p>新片段放在：{session.target.title}</p>
        <AddHere session={session} />
      </div>
    )
  const id = blockIdOf(clip.src)
  if (!id) return <OutsideAudio src={clip.src} session={session} state={state} />

  const block = state.blocks[id]!
  const changed = block.draft !== block.code
  const uses = session.usesOf(clip.src)
  return (
    <>
      <div className="code-bar">
        <NameField name={id} label="代码块名称" hint="点击改名。文件名跟着变" onRename={(name) => session.renameBlock(id, name)} />
        <label data-hint="代码块的长度，最长 8 小节。片段拉得更长就会循环">
          长度{' '}
          <select value={state.song.blocks[id]!.bars} onChange={(e) => session.setBlockBars(id, Number(e.target.value))}>
            {LENGTHS.map((n) => (
              <option key={n} value={n}>
                {n} 小节
              </option>
            ))}
          </select>
        </label>
        {uses > 1 && (
          <span>
            {uses} 个片段共用
            <button className="plain" data-hint="给选中的片段一份自己的代码，改它不影响另外几个" onClick={() => session.separateSelected()}>
              设为独立
            </button>
          </span>
        )}
        <span className="code-state">
          {changed ? '未应用' : block.status === 'rendering' && '渲染中'}
          {changed && (
            <button className="plain" data-hint="丢掉没有应用的改动" onClick={() => session.edit(id, block.code)}>
              还原
            </button>
          )}
        </span>
        <button
          className="plain"
          disabled={!session.canExport(id)}
          data-hint="导出带代码的 WAV。别的软件能直接用，拖回这里还能改代码"
          onClick={() => session.exportBlock(id)}
        >
          导出代码块
        </button>
        <button
          className="apply"
          disabled={!changed && block.status !== 'failed'}
          data-hint={`保存代码，只重新渲染这个代码块　${MOD} Enter`}
          onClick={() => session.apply(id)}
        >
          应用 <kbd>{MOD} Enter</kbd>
        </button>
      </div>
      <Editor key={id} text={block.draft} onEdit={(d) => session.edit(id, d)} onApply={() => session.apply(id)} onPoint={(lines) => session.ai.pointAt(lines && { id, ...lines })} />
      {block.error && !changed && (
        <p className="code-error" role="alert">
          {block.error}
          {session.sounds.has(clip.src) && <small>时间线上仍是上一版的声音</small>}
          <button
            className="plain"
            disabled={state.ai.step !== null}
            onClick={() => {
              session.showPanel('agent', true)
              void session.ai.ask({ text: '这段代码报错了。修好它，听感尽量不变' })
            }}
          >
            让 Agent 修
          </button>
        </p>
      )}
    </>
  )
}

/** The draft and the decision about it, in one place: the ear needs both versions, the eye the changes. */
function Draft({ proposal, busy, session }: { proposal: Proposal; busy: boolean; session: Session }) {
  const { id, task, block, hearing, louder } = proposal
  const amount = louder === null ? 0 : Math.abs(louder)
  return (
    <>
      <div className="code-bar draft-bar">
        <strong>{id}.js</strong>
        <span>{task.before === null ? '新片段的草稿' : task.isNew ? '草稿，只改这一处' : '草稿'}</span>
        <div className="ab" role="group" aria-label="对比试听" data-hint="播放歌曲，来回切换对比。两版已调到同样响度">
          {(['before', 'after'] as const).map((version) => (
            <button
              key={version}
              aria-pressed={hearing === version}
              disabled={version === 'before' && louder === null && task.before !== null}
              onClick={() => session.ai.hear(version)}
            >
              {version === 'before' ? '原版' : '草稿'}
            </button>
          ))}
        </div>
        {amount >= 0.5 && (
          <span>
            草稿{louder! > 0 ? '响' : '轻'} {amount.toFixed(1)} dB，试听时已拉平
          </span>
        )}
        <button className="plain push" disabled={busy} data-hint={`丢掉草稿，歌曲不变　${MOD} Shift Backspace`} onClick={() => session.ai.reject()}>
          拒绝
        </button>
        <button className="apply" disabled={busy} data-hint={`写进工程　${MOD} Enter`} onClick={() => session.ai.accept()}>
          接受 <kbd aria-hidden>{MOD} Enter</kbd>
        </button>
      </div>
      <Changes key={block.recipe.code} before={task.before ?? ''} after={block.recipe.code} />
    </>
  )
}

/** Between the timeline and the editor. */
function Divider({ session, height }: { session: Session; height: number }) {
  const from = useRef<number | null>(null)
  const set = (wanted: number) => session.setPanels({ height: Math.round(Math.max(160, Math.min(innerHeight - 240, wanted))) })
  const move = (e: PointerEvent) => from.current !== null && set(from.current - e.clientY)
  return (
    <div
      className="divider"
      role="separator"
      aria-orientation="horizontal"
      aria-label="编辑器的高度"
      aria-valuenow={height}
      tabIndex={0}
      data-hint="拖动改变编辑器的高度"
      onPointerDown={(e) => {
        e.currentTarget.setPointerCapture(e.pointerId)
        from.current = e.clientY + height
      }}
      onPointerMove={move}
      onPointerUp={() => (from.current = null)}
      onPointerCancel={() => (from.current = null)}
      onKeyDown={(e) => {
        const step = { ArrowUp: 20, ArrowDown: -20 }[e.key]
        if (!step) return
        e.stopPropagation()
        set(height + step)
      }}
    />
  )
}

function Changes({ before, after }: { before: string; after: string }) {
  const host = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const view = new EditorView({
      doc: after,
      parent: host.current!,
      extensions: [
        lineNumbers(),
        javascript(),
        oneDark,
        EditorView.lineWrapping,
        EditorState.readOnly.of(true),
        // A new clip has nothing to compare with.
        before === '' ? [] : unifiedMergeView({ original: before, mergeControls: false, gutter: false }),
      ],
    })
    return () => view.destroy()
  }, [before, after])
  return <div ref={host} className="editor" />
}

function OutsideAudio({ src, session, state }: { src: string; session: Session; state: SessionState }) {
  const sound = session.sounds.get(src)
  return (
    <div className="nothing">
      <p>
        {state.missing[src] ?? (
          <>
            <strong>{audioNameOf(src)}</strong>
            <br />
            导入的音频{sound && `，${sound.duration.toFixed(1)} 秒`}。可以移动、裁剪和分割，原文件不会改动
          </>
        )}
      </p>
      <button className="plain" data-hint="Agent 改不了导入的音频，但可以在同一段时间另写一条轨道" onClick={() => session.goToAgent()}>
        让 Agent 写一段配它
      </button>
    </div>
  )
}

interface EditorProps {
  text: string
  onEdit: (draft: string) => void
  onApply: () => void
  /** Selected lines, counted from 1. They go along with the next request to the agent. */
  onPoint: (lines: { from: number; to: number } | null) => void
}

function Editor(props: EditorProps) {
  const host = useRef<HTMLDivElement>(null)
  const editor = useRef<EditorView>(null)
  const latest = useRef(props)
  latest.current = props

  useEffect(() => {
    const apply = () => {
      latest.current.onApply()
      return true
    }
    const view = new EditorView({
      doc: latest.current.text,
      parent: host.current!,
      extensions: [
        Prec.highest(keymap.of([{ key: 'Mod-Enter', run: apply }, { key: 'Mod-s', run: apply, preventDefault: true }])),
        basicSetup,
        javascript(),
        oneDark,
        EditorView.lineWrapping,
        EditorView.updateListener.of((u) => {
          if (u.docChanged) latest.current.onEdit(u.state.doc.toString())
          if (!u.selectionSet) return
          const { doc, selection } = u.state
          const { from, to, empty } = selection.main
          latest.current.onPoint(empty ? null : { from: doc.lineAt(from).number, to: doc.lineAt(to).number })
        }),
      ],
    })
    editor.current = view
    return () => view.destroy()
  }, [])

  // Text that did not come from typing, such as a draft that was taken back.
  useEffect(() => {
    const view = editor.current!
    const { doc } = view.state
    if (doc.toString() !== props.text) view.dispatch({ changes: { from: 0, to: doc.length, insert: props.text } })
  }, [props.text])

  return <div ref={host} className="editor" />
}
