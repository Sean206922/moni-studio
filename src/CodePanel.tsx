import { javascript } from '@codemirror/lang-javascript'
import { unifiedMergeView } from '@codemirror/merge'
import { EditorState, Prec } from '@codemirror/state'
import { oneDark } from '@codemirror/theme-one-dark'
import { EditorView, keymap, lineNumbers } from '@codemirror/view'
import { basicSetup } from 'codemirror'
import { useEffect, useRef } from 'react'
import { blockIdOf, MAX_BLOCK_BARS } from '../shared/song'
import { clipAt } from './arrange'
import type { Session, SessionState } from './session'

const LENGTHS = Array.from({ length: MAX_BLOCK_BARS }, (_, i) => i + 1)

export function CodePanel({ session, state }: { session: Session; state: SessionState }) {
  const clip = state.selected && clipAt(state.song, state.selected)
  if (!clip) return <section className="code empty">点一个音频块，在这里改它的代码。</section>
  const id = blockIdOf(clip.src)
  if (!id) return <OutsideAudio src={clip.src} session={session} state={state} />

  const block = state.blocks[id]!
  const { proposal } = state.ai
  if (proposal?.id === id) return <Changes key={id} id={id} before={proposal.before} after={proposal.block.recipe.code} />
  const changed = block.draft !== block.code
  const uses = state.song.tracks.flatMap((t) => t.clips).filter((c) => c.src === clip.src).length
  return (
    <section className="code" aria-label="代码">
      <div className="code-bar">
        <strong>{id}</strong>
        <label>
          块长{' '}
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
            用在 {uses} 处，改了都会变
            <button className="plain" onClick={() => session.separateSelected()}>
              把这一处拆成新块
            </button>
          </span>
        )}
        <span className="code-state">
          {changed && '改动还没应用'}
          {!changed && block.status === 'rendering' && '渲染中'}
          {!changed && block.status === 'ready' && block.milliseconds !== undefined && `${block.milliseconds} 毫秒渲染完`}
        </span>
        <button className="plain" disabled={changed || block.status !== 'ready'} onClick={() => session.exportBlock(id)}>
          导出这一块
        </button>
        <button className="apply" disabled={!changed && block.status !== 'failed'} onClick={() => session.apply(id)}>
          应用 <kbd>Ctrl Enter</kbd>
        </button>
      </div>
      <Editor key={id} text={block.draft} onEdit={(d) => session.edit(id, d)} onApply={() => session.apply(id)} />
      {block.error && !changed && (
        <p className="code-error" role="alert">
          {block.error}
          {session.sounds.has(clip.src) && <small>时间线上还是上一版的声音</small>}
        </p>
      )}
    </section>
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
    <section className="code" aria-label="草稿改了什么">
      <div className="code-bar">
        <strong>{id}</strong>
        <span>红色是删掉的，绿色是新写的。在右边接受或拒绝。</span>
      </div>
      <div ref={host} className="editor" />
    </section>
  )
}

function OutsideAudio({ src, session, state }: { src: string; session: Session; state: SessionState }) {
  const sound = session.sounds.get(src)
  return (
    <section className="code empty" aria-label="外来音频">
      {state.missing[src] ?? (
        <p>
          <strong>{src}</strong>
          {sound && `，${sound.duration.toFixed(1)} 秒`}
          <br />
          外来音频原样保存，可以移动和裁剪，声音本身不会被改动。
        </p>
      )}
    </section>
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
