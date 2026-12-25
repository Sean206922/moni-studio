import { javascript } from '@codemirror/lang-javascript'
import { undoDepth } from '@codemirror/commands'
import { Prec, StateEffect, StateField, Transaction } from '@codemirror/state'
import { oneDark } from '@codemirror/theme-one-dark'
import { Decoration, EditorView, keymap, placeholder, type DecorationSet } from '@codemirror/view'
import { basicSetup } from 'codemirror'
import { useEffect, useRef } from 'react'
import type { Span } from './knobs'

interface Props {
  text: string
  /** Shown while there is no text. */
  example?: string
  onEdit: (draft: string) => void
  onApply: () => void
  /** Ctrl+Z when nothing typed is left to undo. */
  onUndo: () => void
  /** Selected lines, counted from 1. They go along with the next request to the agent. */
  onPoint?: (lines: { from: number; to: number } | null) => void
  /** Where the cursor was put. */
  onCursor?: (at: number) => void
  /** A place to go to. A new object goes there again. */
  show?: Span | null
  /** The places that are heard right now. It is asked again and again. */
  lit?: () => [from: number, to: number][]
}

const light = StateEffect.define<[from: number, to: number][]>()
const mark = Decoration.mark({ class: 'lit' })
/** Frames around what is heard. They are gone as soon as the text changes, until somebody says where they are now. */
const lights = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update(shown, { effects, docChanged, newDoc }) {
    for (const effect of effects) {
      if (effect.is(light)) return Decoration.set(effect.value.filter(([from, to]) => from < to && to <= newDoc.length).map(([from, to]) => mark.range(from, to)), true)
    }
    return docChanged ? Decoration.none : shown
  },
  provide: (field) => EditorView.decorations.from(field),
})

export function CodeEditor(props: Props) {
  const host = useRef<HTMLDivElement>(null)
  const editor = useRef<EditorView>(null)
  const latest = useRef(props)
  latest.current = props

  useEffect(() => {
    const apply = () => {
      latest.current.onApply()
      return true
    }
    const undo = (view: EditorView) => {
      if (undoDepth(view.state) > 0) return false
      latest.current.onUndo()
      return true
    }
    const view = new EditorView({
      doc: latest.current.text,
      parent: host.current!,
      extensions: [
        Prec.highest(
          keymap.of([
            { key: 'Mod-Enter', run: apply },
            { key: 'Mod-s', run: apply, preventDefault: true },
            { key: 'Mod-z', run: undo },
          ]),
        ),
        basicSetup,
        placeholder(latest.current.example ?? ''),
        javascript(),
        lights,
        oneDark,
        EditorView.lineWrapping,
        EditorView.updateListener.of((u) => {
          const isOurs = u.transactions.some((t) => t.annotation(Transaction.remote))
          if (u.docChanged && !isOurs) latest.current.onEdit(u.state.doc.toString())
          if (!u.selectionSet || isOurs) return
          const { doc, selection } = u.state
          const { from, to, empty, head } = selection.main
          latest.current.onPoint?.(empty ? null : { from: doc.lineAt(from).number, to: doc.lineAt(to).number })
          latest.current.onCursor?.(head)
        }),
      ],
    })
    editor.current = view
    return () => view.destroy()
  }, [])

  // Text that did not come from typing: a knob, an undo, a draft that was taken back.
  useEffect(() => {
    const view = editor.current!
    const change = difference(view.state.doc.toString(), props.text)
    if (change) view.dispatch({ changes: change, annotations: [Transaction.remote.of(true), Transaction.addToHistory.of(false)] })
  }, [props.text])

  useEffect(() => {
    if (!props.show) return
    editor.current!.dispatch({ selection: { anchor: props.show.from, head: props.show.to }, scrollIntoView: true })
    editor.current!.focus()
  }, [props.show])

  const isLit = props.lit !== undefined
  useEffect(() => {
    if (!isLit) return
    let known = ''
    let frame = requestAnimationFrame(function tick() {
      frame = requestAnimationFrame(tick)
      const now = latest.current.lit?.() ?? []
      const key = now.join(' ')
      if (key === known) return
      known = key
      editor.current?.dispatch({ effects: light.of(now) })
    })
    return () => {
      cancelAnimationFrame(frame)
      if (known) editor.current?.dispatch({ effects: light.of([]) })
    }
  }, [isLit, props.text])

  return <div ref={host} className="editor" />
}

/** The smallest replacement that leads from one text to the other, so that the cursor stays where it is. */
export function difference(from: string, to: string) {
  if (from === to) return null
  const most = Math.min(from.length, to.length)
  let start = 0
  while (start < most && from[start] === to[start]) start++
  let end = 0
  while (end < most - start && from.at(-1 - end) === to.at(-1 - end)) end++
  return { from: start, to: from.length - end, insert: to.slice(start, to.length - end) }
}
