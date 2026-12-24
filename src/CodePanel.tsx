import { javascript } from '@codemirror/lang-javascript'
import { unifiedMergeView } from '@codemirror/merge'
import { EditorState, Prec } from '@codemirror/state'
import { oneDark } from '@codemirror/theme-one-dark'
import { EditorView, keymap, lineNumbers } from '@codemirror/view'
import { basicSetup } from 'codemirror'
import { useEffect, useRef } from 'react'
import { audioNameOf, blockIdOf, MAX_BLOCK_BARS } from '../shared/song'
import { clipAt } from './arrange'
import { MOD } from './keys'
import { NameField } from './NameField'
import type { Session, SessionState } from './session'

const LENGTHS = Array.from({ length: MAX_BLOCK_BARS }, (_, i) => i + 1)

export function CodePanel({ session, state }: { session: Session; state: SessionState }) {
  return (
    <section className="code" aria-label="代码" hidden={!state.panels.code}>
      <Content session={session} state={state} />
    </section>
  )
}

function Content({ session, state }: { session: Session; state: SessionState }) {
  const clip = state.selected && clipAt(state.song, state.selected)
  if (!clip) return <p className="nothing">选中一个片段，在这里编辑它的代码</p>
  const id = blockIdOf(clip.src)
  if (!id) return <OutsideAudio src={clip.src} session={session} state={state} />

  const block = state.blocks[id]!
  const { proposal } = state.ai
  if (proposal?.id === id) return <Changes key={id} id={id} before={proposal.before} after={proposal.block.recipe.code} />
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
      <Editor key={id} text={block.draft} onEdit={(d) => session.edit(id, d)} onApply={() => session.apply(id)} />
      {block.error && !changed && (
        <p className="code-error" role="alert">
          {block.error}
          {session.sounds.has(clip.src) && <small>时间线上仍是上一版的声音</small>}
        </p>
      )}
    </>
  )
}

function Changes({ id, before, after }: { id: string; before: string; after: string }) {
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
        unifiedMergeView({ original: before, mergeControls: false, gutter: false }),
      ],
    })
    return () => view.destroy()
  }, [before, after])
  return (
    <>
      <div className="code-bar">
        <strong>{id}</strong>
        <span>AI 草稿，还没写入工程。红色删除，绿色新增</span>
      </div>
      <div ref={host} className="editor" />
    </>
  )
}

function OutsideAudio({ src, session, state }: { src: string; session: Session; state: SessionState }) {
  const sound = session.sounds.get(src)
  return (
    <p className="nothing">
      {state.missing[src] ?? (
        <>
          <strong>{audioNameOf(src)}</strong>
          <br />
          导入的音频{sound && `，${sound.duration.toFixed(1)} 秒`}。可以移动、裁剪和分割，原文件不会改动
        </>
      )}
    </p>
  )
}

function Editor(props: { text: string; onEdit: (draft: string) => void; onApply: () => void }) {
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
