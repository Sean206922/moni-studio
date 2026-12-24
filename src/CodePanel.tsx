import { javascript } from '@codemirror/lang-javascript'
import { Prec } from '@codemirror/state'
import { oneDark } from '@codemirror/theme-one-dark'
import { EditorView, keymap } from '@codemirror/view'
import { basicSetup } from 'codemirror'
import { useEffect, useRef } from 'react'
import type { Session, SessionState } from './session'

export function CodePanel({ session, state }: { session: Session; state: SessionState }) {
  const id = state.selected
  if (!id) return <section className="code empty">点一个音频块，在这里改它的代码。</section>
  const block = state.blocks[id]!
  const changed = block.draft !== block.code
  const { bars } = state.song.blocks[id]!
  return (
    <section className="code" aria-label="代码">
      <div className="code-bar">
        <strong>{id}</strong>
        <span>{bars} 小节</span>
        <span className="code-state">
          {changed && '改动还没应用'}
          {!changed && block.status === 'rendering' && '渲染中'}
          {!changed && block.status === 'ready' && block.milliseconds !== undefined && `${block.milliseconds} 毫秒渲染完`}
        </span>
        <button className="apply" disabled={!changed && block.status !== 'failed'} onClick={() => session.apply(id)}>
          应用 <kbd>Ctrl Enter</kbd>
        </button>
      </div>
      <Editor key={id} initial={block.draft} onEdit={(d) => session.edit(id, d)} onApply={() => session.apply(id)} />
      {block.error && !changed && (
        <p className="code-error" role="alert">
          {block.error}
          {session.sounds.has(id) && <small>时间线上还是上一版的声音</small>}
        </p>
      )}
    </section>
  )
}

function Editor(props: { initial: string; onEdit: (draft: string) => void; onApply: () => void }) {
  const host = useRef<HTMLDivElement>(null)
  const latest = useRef(props)
  latest.current = props

  useEffect(() => {
    const apply = () => {
      latest.current.onApply()
      return true
    }
    const view = new EditorView({
      doc: latest.current.initial,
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
    return () => view.destroy()
  }, [])

  return <div ref={host} className="editor" />
}
