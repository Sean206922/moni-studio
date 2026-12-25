import { javascript } from '@codemirror/lang-javascript'
import { unifiedMergeView } from '@codemirror/merge'
import { EditorState } from '@codemirror/state'
import { oneDark } from '@codemirror/theme-one-dark'
import { EditorView, lineNumbers } from '@codemirror/view'
import { useEffect, useRef, useState, type PointerEvent } from 'react'
import { audioNameOf, blockIdOf, MAX_BLOCK_BARS } from '../shared/song'
import { AddHere } from './AddHere'
import { CodeEditor } from './CodeEditor'
import type { Proposal } from './coauthor'
import { MOD } from './keys'
import { KnobPanel } from './KnobPanel'
import { voicesOf, type Span } from './knobs'
import { NameField } from './NameField'
import { effectsOf, type Session, type SessionState } from './session'
import { NO_EFFECTS, readEffects, TRACK_KNOBS } from './trackEffects'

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
  const clip = session.selectedClip?.clip
  const { proposal } = state.ai
  if (proposal) return <Draft proposal={proposal} busy={state.ai.step !== null} session={session} />
  if (state.effects) return <TrackEffects key={state.song.tracks[state.track]!.id} session={session} state={state} />
  if (!clip)
    return (
      <div className="nothing">
        <p>新片段放在：{session.target.title}</p>
        <AddHere session={session} />
      </div>
    )
  const srcs = [...new Set(session.pickedClips.map(({ src }) => src))]
  if (srcs.length > 1) return <Many srcs={srcs} session={session} />
  const id = blockIdOf(clip.src)
  if (!id) return <OutsideAudio src={clip.src} session={session} state={state} />
  return <Block key={id} id={id} src={clip.src} session={session} state={state} />
}

function Block({ id, src, session, state }: { id: string; src: string; session: Session; state: SessionState }) {
  /** The sound that the knobs are for. Null means all of them. */
  const [voice, setVoice] = useState<number | null>(null)
  const [shown, setShown] = useState<Span | null>(null)
  const block = state.blocks[id]!
  const changed = block.draft !== block.code
  const uses = session.usesOf(src)
  const picked = session.pickedClips.length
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
            {picked < uses && (
              <button className="plain" data-hint="给选中的片段一份自己的代码，改它不影响另外几个" onClick={() => session.separateSelected()}>
                {picked > 1 ? `选中的 ${picked} 个设为独立` : '设为独立'}
              </button>
            )}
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
      <div className="work">
        <CodeEditor
          text={block.draft}
          onEdit={(d) => session.edit(id, d)}
          onApply={() => session.apply(id)}
          onUndo={() => session.undo()}
          onPoint={(lines) => session.ai.pointAt(lines && { id, ...lines })}
          onCursor={(at) => {
            const here = voicesOf(session.codeAt(id))?.findIndex((v) => v.from <= at && at <= v.to) ?? -1
            if (here >= 0) setVoice(here)
          }}
          show={shown}
        />
        <KnobPanel session={session} ids={[id]} voice={voice} onVoice={setVoice} onShow={setShown} />
      </div>
      {block.error && !changed && (
        <p className="code-error" role="alert">
          {block.error}
          {session.sounds.has(src) && <small>时间线上仍是上一版的声音</small>}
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

/** Several blocks at once: the knobs work on all of them, and the code shows what they do. */
function Many({ srcs, session }: { srcs: string[]; session: Session }) {
  const ids = srcs.flatMap((src) => blockIdOf(src) ?? [])
  const outside = srcs.length - ids.length
  const clips = session.pickedClips
  const track = session.state.song.tracks[session.state.track]!
  return (
    <>
      <div className="code-bar">
        <strong>
          {clips.length} 个片段，{ids.length} 个代码块
        </strong>
        {outside > 0 && <span>{outside} 个导入的音频没有代码，要用轨道效果</span>}
        <button className="plain push" data-hint="对整条轨道起作用，导入的音频也算" onClick={() => session.showEffects(session.state.track)}>
          {track.name}的轨道效果
        </button>
      </div>
      {ids.length > 0 ? (
        <div className="work">
          <div className="many">
            {ids.map((id) => (
              <section key={id}>
                <button
                  className="plain"
                  data-hint="只打开这一个代码块"
                  onClick={() => session.pick(clips.filter(({ src }) => blockIdOf(src) === id).map((c) => c.id))}
                >
                  {id}
                </button>
                <pre>{session.codeAt(id).trimEnd()}</pre>
              </section>
            ))}
          </div>
          <KnobPanel key={ids.join()} session={session} ids={ids} />
        </div>
      ) : (
        <div className="nothing">
          <p>选中的都是导入的音频。要一起处理它们，用轨道效果</p>
        </div>
      )}
    </>
  )
}

/** Runs while the song plays, so there is nothing to render and nothing to apply. */
function TrackEffects({ session, state }: { session: Session; state: SessionState }) {
  const track = state.song.tracks[state.track]!
  const code = track.fx ?? NO_EFFECTS
  /** Typed text that is not right yet. */
  const [typed, setTyped] = useState<{ text: string; error: string } | null>(null)
  const [error, setError] = useState<string | null>(null)
  useEffect(() => {
    setTyped(null)
    try {
      readEffects(code)
      setError(null)
    } catch (e) {
      setError((e as Error).message)
    }
  }, [code])
  const edit = (text: string) => {
    try {
      readEffects(text)
      setTyped(null)
      session.changeTrack(state.track, { fx: text })
    } catch (e) {
      setTyped({ text, error: (e as Error).message })
    }
  }
  const blocks = new Set(track.clips.flatMap(({ src }) => blockIdOf(src) ?? [])).size
  const problem = typed?.error ?? error
  return (
    <>
      <div className="code-bar">
        <strong>{track.name}的轨道效果</strong>
        <span>对这条轨道上的一切起作用，包括导入的音频</span>
        {blocks > 0 && (
          <button className="plain push" data-hint="选中这条轨道的全部片段，直接改它们代码里的包络、音量和效果" onClick={() => session.pickAll({ track: state.track })}>
            改里面的 {blocks} 个代码块
          </button>
        )}
      </div>
      <div className="work">
        <CodeEditor text={typed?.text ?? code} onEdit={edit} onApply={() => {}} onUndo={() => session.undo()} />
        <KnobPanel session={session} ids={[effectsOf(track)]} only={TRACK_KNOBS} />
      </div>
      {problem && (
        <p className="code-error" role="alert">
          {problem}
        </p>
      )}
    </>
  )
}

/** The draft and the decision about it, in one place: the ear needs both versions, the eye the changes. */
function Draft({ proposal, busy, session }: { proposal: Proposal; busy: boolean; session: Session }) {
  const { drafts, task, hearing, louder } = proposal
  const [open, setOpen] = useState(drafts[0]!.id)
  const { id, piece, block } = drafts.find((d) => d.id === open) ?? drafts[0]!
  const isMany = task.pieces.length > 1
  const amount = louder === null ? 0 : Math.abs(louder)
  return (
    <>
      <div className="code-bar draft-bar">
        <strong>{isMany ? `${drafts.length} 个代码块` : `${id}.js`}</strong>
        <span>{piece.before === null ? '新片段的草稿' : task.isNew ? '草稿，只改这一处' : '草稿'}</span>
        <div className="ab" role="group" aria-label="对比试听" data-hint="播放歌曲，来回切换对比。两版已调到同样响度">
          {(['before', 'after'] as const).map((version) => (
            <button
              key={version}
              aria-pressed={hearing === version}
              disabled={version === 'before' && louder === null && piece.before !== null}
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
          {isMany ? '全部拒绝' : '拒绝'}
        </button>
        <button className="apply" disabled={busy} data-hint={`写进工程　${MOD} Enter`} onClick={() => session.ai.accept()}>
          {isMany ? '全部接受' : '接受'} <kbd aria-hidden>{MOD} Enter</kbd>
        </button>
      </div>
      {isMany && (
        <div className="draft-files">
          <div className="chips" role="group" aria-label="看哪一个代码块">
            {drafts.map((d) => (
              <button key={d.id} aria-pressed={d.id === id} onClick={() => setOpen(d.id)}>
                {d.id}
              </button>
            ))}
          </div>
          <button className="plain" disabled={busy} data-hint={`${id} 保持原样，其余的草稿还在`} onClick={() => session.ai.drop(id)}>
            不改 {id}
          </button>
        </div>
      )}
      <Changes key={id + block.recipe.code} before={piece.before ?? ''} after={block.recipe.code} />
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
