import { javascript } from '@codemirror/lang-javascript'
import { unifiedMergeView } from '@codemirror/merge'
import { EditorState } from '@codemirror/state'
import { oneDark } from '@codemirror/theme-one-dark'
import { EditorView, lineNumbers } from '@codemirror/view'
import { useEffect, useLayoutEffect, useRef, useState, type PointerEvent } from 'react'
import { audioNameOf, blockIdOf, MAX_BLOCK_BARS, NO_MASTER, secondsPerBar, type Clip, type Track } from '../shared/song'
import { speedOf } from '../shared/warp'
import { AddHere } from './AddHere'
import { MASTER_RIDES, TRACK_RIDES } from './automation'
import { ClipPanel } from './ClipPanel'
import { CodeEditor } from './CodeEditor'
import type { Proposal } from './coauthor'
import { clipHue, trackHue } from './hue'
import { MOD } from './keys'
import { KnobPanel } from './KnobPanel'
import { voicesOf, type Span } from './knobs'
import { Reduction } from './Meter'
import { NoteEditor } from './NoteEditor'
import { NameField } from './NameField'
import { effectsOf, MASTER_EFFECTS, type Session, type SessionState } from './session'
import { MASTER_GROUPS, MASTER_KNOBS, NO_EFFECTS, NO_MASTER_EFFECTS, readEffects, TRACK_GROUPS, TRACK_KNOBS } from './trackEffects'
import { reversed } from './voices'
import { Waveform } from './Waveform'

const LENGTHS = Array.from({ length: MAX_BLOCK_BARS }, (_, i) => i + 1)

export function EditorPanel({ session, state }: { session: Session; state: SessionState }) {
  const selected = session.selectedClip
  const { tracks } = state.song
  const hue =
    state.effects === 'master' ? 'hue-master' : selected ? clipHue(selected.clip, tracks[selected.ref.track]!, selected.ref.track) : trackHue(tracks[state.track], state.track)
  return (
    <section className={`code ${hue}`} aria-label="编辑器" hidden={!state.panels.editor}>
      <Divider session={session} height={state.panels.height} />
      <Content session={session} state={state} />
    </section>
  )
}

function Content({ session, state }: { session: Session; state: SessionState }) {
  const clip = session.selectedClip?.clip
  const { proposal } = state.ai
  if (proposal) return <Draft proposal={proposal} busy={state.ai.step !== null} session={session} />
  if (state.effects) {
    const track = state.effects === 'track' ? state.song.tracks[state.track]! : null
    return <EffectsEditor key={track?.id ?? 'master'} track={track} session={session} state={state} />
  }
  if (!clip)
    return (
      <div className="nothing">
        <p>{session.target.title}</p>
        <AddHere session={session} />
      </div>
    )
  const srcs = [...new Set(session.pickedClips.map(({ src }) => src))]
  if (srcs.length > 1) return <Many srcs={srcs} session={session} />
  const id = blockIdOf(clip.src)
  if (!id) return <OutsideAudio key={clip.src} src={clip.src} session={session} state={state} />
  return <Block key={id} id={id} src={clip.src} session={session} state={state} />
}

function Block({ id, src, session, state }: { id: string; src: string; session: Session; state: SessionState }) {
  /** The sound that the knobs are for. Null means all of them. */
  const [voice, setVoice] = useState<number | null>(null)
  const [shown, setShown] = useState<Span | null>(null)
  const showCode = (at: Span) => {
    session.setPanels({ notes: false })
    setShown(at)
  }
  const block = state.blocks[id]!
  const changed = block.draft !== block.code
  const uses = session.usesOf(src)
  const picked = session.pickedClips.length
  return (
    <>
      <div className="code-bar">
        <div className="ab" role="group" aria-label="编辑方式" data-hint="代码或音符　N">
          {[false, true].map((notes) => (
            <button key={String(notes)} aria-pressed={state.panels.notes === notes} onClick={() => session.setPanels({ notes })}>
              {notes ? '音符' : '代码'}
            </button>
          ))}
        </div>
        <NameField name={id} label="代码块名称" hint="代码块名称" onRename={(name) => session.renameBlock(id, name)} />
        <label data-hint="代码块长度　片段更长时循环">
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
              <button className="plain" data-hint="复制一份代码，只用于选中的片段" onClick={() => session.separateSelected()}>
                {picked > 1 ? `选中的 ${picked} 个设为独立` : '设为独立'}
              </button>
            )}
          </span>
        )}
        <span className="code-state">
          {changed ? '未应用' : block.status === 'rendering' && '渲染中'}
          {changed && (
            <button className="plain" data-hint="放弃未应用的改动" onClick={() => session.edit(id, block.code)}>
              还原
            </button>
          )}
        </span>
        <button
          className="plain"
          disabled={!session.canExport(id)}
          data-hint="导出 WAV　内含代码，可再次导入编辑"
          onClick={() => session.exportBlock(id)}
        >
          导出代码块
        </button>
        <button
          className="apply"
          disabled={!changed && block.status !== 'failed'}
          data-hint={`应用并渲染　${MOD} Enter`}
          onClick={() => session.apply(id)}
        >
          应用 <kbd>{MOD} Enter</kbd>
        </button>
      </div>
      <div className="work">
        <ClipPanel session={session} />
        {state.panels.notes ? (
          <NoteEditor session={session} state={state} id={id} voice={voice} onVoice={setVoice} />
        ) : (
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
        )}
        <KnobPanel session={session} ids={[id]} voice={voice} onVoice={setVoice} onShow={showCode} />
      </div>
      {block.error && !changed && (
        <p className="code-error" role="alert">
          {block.error}
          {session.sounds.has(src) && <small>播放的是上一版</small>}
          <button
            className="plain"
            disabled={state.ai.step !== null}
            onClick={() => {
              session.showPanel('agent', true)
              void session.ai.ask({ text: '修复报错，声音不变' })
            }}
          >
            用 Agent 修复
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
  return (
    <>
      <div className="code-bar">
        <strong>
          {clips.length} 个片段，{ids.length} 个代码块
        </strong>
        {outside > 0 && <span>另有 {outside} 个音频片段</span>}
        <button className="plain push" data-hint="整条轨道的效果" onClick={() => session.showEffects(session.state.track)}>
          轨道效果
        </button>
      </div>
      {ids.length > 0 ? (
        <div className="work">
          <ClipPanel session={session} />
          <div className="many">
            {ids.map((id) => (
              <section key={id}>
                <button
                  className="plain"
                  data-hint="单独打开"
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
        <div className="work">
          <ClipPanel session={session} />
          <div className="nothing">
            <p>音频片段没有代码</p>
          </div>
        </div>
      )}
    </>
  )
}

/** The effects of a track, or of the master. They run while the song plays, so there is nothing to render and nothing to apply. */
function EffectsEditor({ track, session, state }: { track: Track | null; session: Session; state: SessionState }) {
  const master = state.song.master ?? NO_MASTER
  const root = track ? NO_EFFECTS : NO_MASTER_EFFECTS
  const code = (track ?? master).fx ?? root
  /** Typed text that is not right yet. */
  const [typed, setTyped] = useState<{ text: string; error: string } | null>(null)
  const [error, setError] = useState<string | null>(null)
  useEffect(() => {
    setTyped(null)
    try {
      readEffects(code, root)
      setError(null)
    } catch (e) {
      setError((e as Error).message)
    }
  }, [code, root])
  const edit = (text: string) => {
    try {
      readEffects(text, root)
      setTyped(null)
      if (track) session.changeTrack(state.track, { fx: text })
      else session.changeMaster({ fx: text })
    } catch (e) {
      setTyped({ text, error: (e as Error).message })
    }
  }
  const blocks = new Set(track?.clips.flatMap(({ src }) => blockIdOf(src) ?? [])).size
  const problem = typed?.error ?? error
  return (
    <>
      <div className="code-bar">
        <strong>{track ? `${track.name} · 轨道效果` : '主输出 · 效果'}</strong>
        {blocks > 0 && (
          <button className="plain push" data-hint="选择轨道上的全部片段" onClick={() => session.pickAll({ track: state.track })}>
            编辑 {blocks} 个代码块
          </button>
        )}
      </div>
      <div className="work effects">
        <CodeEditor text={typed?.text ?? code} onEdit={edit} onApply={() => {}} onUndo={() => session.undo()} />
        <KnobPanel
          session={session}
          ids={[track ? effectsOf(track) : MASTER_EFFECTS]}
          groups={track ? TRACK_GROUPS : MASTER_GROUPS}
          only={track ? TRACK_KNOBS : MASTER_KNOBS}
          automation={{ owner: track?.id ?? 'master', rides: track ? TRACK_RIDES : MASTER_RIDES, lanes: (track ?? master).automation }}
          extras={{
            压缩: (
              <>
                <Reduction session={session} track={track?.id} kind="compressor" />
                {track && <Sidechain track={track} session={session} state={state} />}
              </>
            ),
            限制: <Reduction session={session} kind="limiter" />,
          }}
        />
      </div>
      {problem && (
        <p className="code-error" role="alert">
          {problem}
        </p>
      )}
    </>
  )
}

/** Which track the compressor listens to. */
function Sidechain({ track, session, state }: { track: Track; session: Session; state: SessionState }) {
  return (
    <label className="sidechain" data-hint="侧链　由另一条轨道触发压缩">
      侧链
      <select value={track.sidechain ?? ''} onChange={(e) => session.changeTrack(state.track, { sidechain: e.target.value || undefined })}>
        <option value="">关</option>
        {state.song.tracks
          .filter(({ id }) => id !== track.id)
          .map(({ id, name }) => (
            <option key={id} value={id}>
              {name}
            </option>
          ))}
      </select>
    </label>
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
        <span>{piece.before === null ? '新片段' : task.isNew ? '仅此片段' : '草稿'}</span>
        <div className="ab" role="group" aria-label="对比试听" data-hint="A/B 对比　响度已匹配">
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
            {louder! > 0 ? '+' : '−'}{amount.toFixed(1)} dB，试听已匹配
          </span>
        )}
        <button className="plain push" disabled={busy} data-hint={`拒绝草稿　${MOD} Shift Backspace`} onClick={() => session.ai.reject()}>
          {isMany ? '全部拒绝' : '拒绝'}
        </button>
        <button className="apply" disabled={busy} data-hint={`接受草稿　${MOD} Enter`} onClick={() => session.ai.accept()}>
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
          <button className="plain" disabled={busy} data-hint={`从草稿中移除 ${id}`} onClick={() => session.ai.drop(id)}>
            排除 {id}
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
      data-hint="调整编辑器高度"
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
  const problem = state.missing[src]
  return (
    <>
      <div className="code-bar">
        <strong>{audioNameOf(src)}</strong>
        {sound && (
          <span>
            {sound.duration.toFixed(1)} 秒　{sound.numberOfChannels > 1 ? '立体声' : '单声道'}
          </span>
        )}
        {sound && <Tempo session={session} clip={session.selectedClip!.clip} />}
        <button className="plain push" data-hint="在新轨道上编写同一段" onClick={() => session.goToAgent()}>
          用 Agent 配一轨
        </button>
      </div>
      <div className="work">
        <ClipPanel session={session} />
        {problem ? (
          <div className="nothing">
            <p>{problem}</p>
          </div>
        ) : (
          <WholeSound sound={sound} session={session} />
        )}
      </div>
    </>
  )
}

/** Audio with a tempo follows the song. */
function Tempo({ session, clip: { id, tempo } }: { session: Session; clip: Clip }) {
  const isOn = tempo !== undefined
  const set = (value: number) => session.followPicked(true, Number(value.toFixed(2)))
  return (
    <span className="tempo-of-clip">
      <button aria-pressed={isOn} data-hint="音频跟随歌曲速度，音高不变" onClick={() => session.followPicked(!isOn)}>
        跟随速度
      </button>
      {isOn && (
        <>
          <input
            key={`${id} ${tempo}`}
            type="number"
            min={20}
            max={400}
            step="any"
            defaultValue={tempo}
            aria-label="原始速度"
            data-hint="录音原来的速度"
            onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
            onBlur={(e) => {
              const value = Number(e.target.value)
              if (value >= 20 && value <= 400 && value !== tempo) set(value)
              else e.target.value = String(tempo)
            }}
          />
          BPM
          <button data-hint="原始速度减半" disabled={tempo / 2 < 20} onClick={() => set(tempo / 2)}>
            ÷2
          </button>
          <button data-hint="原始速度加倍" disabled={tempo * 2 > 400} onClick={() => set(tempo * 2)}>
            ×2
          </button>
        </>
      )}
    </span>
  )
}

/** The whole file. The part that the clip plays is lit. */
function WholeSound({ sound, session }: { sound: AudioBuffer | undefined; session: Session }) {
  const box = useRef<HTMLDivElement>(null)
  const [size, setSize] = useState({ width: 0, height: 0 })
  useLayoutEffect(() => {
    const watch = new ResizeObserver(([entry]) => {
      const { width, height } = entry!.contentRect
      setSize({ width: Math.floor(width), height: Math.floor(height) })
    })
    watch.observe(box.current!)
    return () => watch.disconnect()
  }, [])
  const { clip } = session.selectedClip!
  const { offset = 0, bars, reverse, gain } = clip
  const pixelsPerSecond = sound ? size.width / sound.duration : 0
  const pixelsPerBar = pixelsPerSecond * secondsPerBar(session.state.song.bpm) * speedOf(clip, session.state.song.bpm)
  return (
    <div ref={box} className="whole-sound">
      {sound && size.width > 0 && (
        <>
          <Waveform sound={reverse ? reversed(sound) : sound} pixelsPerSecond={pixelsPerSecond} width={size.width} height={size.height} gain={gain} />
          <i style={{ left: 0, width: offset * pixelsPerBar }} />
          <i style={{ left: Math.min(size.width, (offset + bars) * pixelsPerBar), right: 0 }} />
        </>
      )}
    </div>
  )
}
