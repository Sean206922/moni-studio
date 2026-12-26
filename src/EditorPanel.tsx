import { javascript } from '@codemirror/lang-javascript'
import { unifiedMergeView } from '@codemirror/merge'
import { EditorState } from '@codemirror/state'
import { oneDark } from '@codemirror/theme-one-dark'
import { EditorView, lineNumbers } from '@codemirror/view'
import { X } from 'lucide-react'
import { useEffect, useLayoutEffect, useRef, useState, type PointerEvent } from 'react'
import { audioNameOf, blockIdOf, MAX_BLOCK_BARS, NO_MASTER, secondsPerBar, type Clip, type Track } from '../shared/song'
import { speedOf } from '../shared/warp'
import { MASTER_RIDES, TRACK_RIDES } from './automation'
import { ClipPanel } from './ClipPanel'
import { CodeEditor } from './CodeEditor'
import type { Proposal } from './coauthor'
import { idsOf, rowsOf } from './review'
import { clipHue, trackHue } from './hue'
import { MOD } from './keys'
import { KnobPanel } from './KnobPanel'
import { voicesOf, type Span } from './knobs'
import { Reduction } from './Meter'
import { NoteEditor } from './NoteEditor'
import { NameField } from './NameField'
import { effectsOf, MASTER_EFFECTS, type Session, type SessionState } from './session'
import { MASTER_GROUPS, MASTER_KNOBS, NO_EFFECTS, NO_MASTER_EFFECTS, TRACK_GROUPS, TRACK_KNOBS } from './effects'
import { clipCode, trackCode, trackFrom, withTrackCode } from './treatment'
import { reversed } from './voices'
import { Waveform } from './Waveform'
import { t } from '../shared/text'

const LENGTHS = Array.from({ length: MAX_BLOCK_BARS }, (_, i) => i + 1)

export function EditorPanel({ session, state }: { session: Session; state: SessionState }) {
  const selected = session.selectedClip
  const { tracks } = state.song
  const hue =
    state.effects === 'master' ? 'hue-master' : selected ? clipHue(selected.clip, tracks[selected.ref.track]!, selected.ref.track) : trackHue(tracks[state.track], state.track)
  return (
    <section className={`code ${hue}`} aria-label={t('编辑器')} hidden={!session.isEditorOpen}>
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
      <>
        <div className="code-bar">
          <Tabs session={session} state={state} />
        </div>
        <div className="nothing">
          <p>{t('未选择片段')}</p>
        </div>
      </>
    )
  const srcs = [...new Set(session.pickedClips.map(({ src }) => src))]
  if (srcs.length > 1) return <Many srcs={srcs} session={session} state={state} />
  const id = blockIdOf(clip.src)
  if (!id) return <OutsideAudio key={clip.src} src={clip.src} session={session} state={state} />
  return <Block key={id} id={id} src={clip.src} session={session} state={state} />
}

/** What there is to see of the selection. One page at a time, and always in the same place. */
function Tabs({ session, state }: { session: Session; state: SessionState }) {
  const isCode = session.pickedClips.length === 0 || session.pickedClips.some(({ src }) => blockIdOf(src))
  const shown = state.effects ? 'effects' : isCode ? state.panels.tab : 'clip'
  const tabs = [
    ['code', t('代码'), t('代码和声音旋钮　N 切换音符')],
    ['notes', t('音符'), t('钢琴卷帘和步进　N 切换代码')],
    ['clip', t('片段'), t('增益、淡入淡出、倒放、变调')],
    ['effects', t('效果'), t('整条轨道的效果')],
  ] as const
  return (
    <div className="ab tabs" role="group" aria-label={t('编辑方式')}>
      {tabs.map(([tab, label, hint]) => (
        <button
          key={tab}
          aria-pressed={shown === tab}
          disabled={tab === 'effects' ? state.song.tracks.length === 0 : tab !== 'clip' && !isCode}
          data-hint={hint}
          onClick={() => session.showTab(tab)}
        >
          {label}
        </button>
      ))}
    </div>
  )
}

/** The clip itself, apart from its code: knobs, the same as code, and its sound. */
function ClipPage({ session }: { session: Session }) {
  const { clip } = session.selectedClip!
  const problem = session.state.missing[clip.src]
  return (
    <div className="work">
      <ClipPanel session={session} />
      <div className="clip-page">
        <ClipLine session={session} />
        {problem ? (
          <div className="nothing">
            <p>{problem}</p>
          </div>
        ) : (
          <WholeSound sound={session.sounds.get(clip.src)} session={session} />
        )}
      </div>
    </div>
  )
}

function Block({ id, src, session, state }: { id: string; src: string; session: Session; state: SessionState }) {
  /** The sound that the knobs are for. Null means all of them. */
  const [voice, setVoice] = useState<number | null>(null)
  const [shown, setShown] = useState<Span | null>(null)
  const showCode = (at: Span) => {
    session.showTab('code')
    setShown(at)
  }
  const block = state.blocks[id]!
  const changed = block.draft !== block.code
  const uses = session.usesOf(src)
  const picked = session.pickedClips.length
  return (
    <>
      <div className="code-bar">
        <Tabs session={session} state={state} />
        <NameField name={id} label={t('代码块名称')} hint={t('代码块名称')} onRename={(name) => session.renameBlock(id, name)} />
        <label data-hint={t('代码块长度　片段更长时循环')}>
          {t('长度')}{' '}
          <select value={state.song.blocks[id]!.bars} onChange={(e) => session.setBlockBars(id, Number(e.target.value))}>
            {LENGTHS.map((n) => (
              <option key={n} value={n}>
                {t('{0} 小节', n)}
              </option>
            ))}
          </select>
        </label>
        {uses > 1 && (
          <span>
            {t('{0} 个片段共用', uses)}
            {picked < uses && (
              <button className="plain" data-hint={t('复制一份代码，只用于选中的片段')} onClick={() => session.separateSelected()}>
                {picked > 1 ? t('选中的 {0} 个设为独立', picked) : t('设为独立')}
              </button>
            )}
          </span>
        )}
        <span className="code-state">
          {changed ? t('未应用') : block.status === 'rendering' && t('渲染中')}
          {changed && (
            <button className="plain" data-hint={t('放弃未应用的改动')} onClick={() => session.edit(id, block.code)}>
              {t('还原')}
            </button>
          )}
        </span>
        <button
          className="apply"
          disabled={!changed && block.status !== 'failed'}
          data-hint={t('应用并渲染　{0} Enter', MOD)}
          onClick={() => session.apply(id)}
        >
          {t('应用')} <kbd>{MOD} Enter</kbd>
        </button>
      </div>
      {state.panels.tab === 'clip' ? (
        <ClipPage session={session} />
      ) : (
      <div className="work">
        {state.panels.tab === 'notes' ? (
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
            // While typed changes are not applied, the places are those of other code.
            lit={changed ? undefined : () => session.litIn(id)}
          />
        )}
        <KnobPanel session={session} ids={[id]} voice={voice} onVoice={setVoice} onShow={showCode} />
      </div>
      )}
      {block.error && !changed && (
        <p className="code-error" role="alert">
          {block.error}
          {session.sounds.has(src) && <small>{t('播放的是上一版')}</small>}
          <button
            className="plain"
            disabled={state.ai.step !== null}
            onClick={() => {
              session.showPanel('agent', true)
              void session.ai.ask({ text: t('修复报错，声音不变') })
            }}
          >
            {t('用 Agent 修复')}
          </button>
        </p>
      )}
    </>
  )
}

/** Several blocks at once: the knobs work on all of them, and the code shows what they do. */
function Many({ srcs, session, state }: { srcs: string[]; session: Session; state: SessionState }) {
  const ids = srcs.flatMap((src) => blockIdOf(src) ?? [])
  const outside = srcs.length - ids.length
  const clips = session.pickedClips
  return (
    <>
      <div className="code-bar">
        <Tabs session={session} state={state} />
        <strong>
          {t('{0} 个片段，{1} 个代码块', clips.length, ids.length)}
        </strong>
        {outside > 0 && <span>{t('另有 {0} 个音频片段', outside)}</span>}
      </div>
      {state.panels.tab === 'clip' || ids.length === 0 ? (
        <ClipPage session={session} />
      ) : (
        <div className="work">
          <div className="many">
            {ids.map((id) => (
              <section key={id}>
                <button
                  className="plain"
                  data-hint={t('单独打开')}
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
      )}
    </>
  )
}

/** The effects of a track, or of the master. They run while the song plays, so there is nothing to render and nothing to apply. */
function EffectsEditor({ track, session, state }: { track: Track | null; session: Session; state: SessionState }) {
  const master = state.song.master ?? NO_MASTER
  const root = track ? NO_EFFECTS : NO_MASTER_EFFECTS
  const tracks = track ? state.song.tracks : null
  const code = trackCode(track ?? master, tracks)
  /** Text as it was typed. The song has it in its own spelling, unless there is an error in it. */
  const [typed, setTyped] = useState<{ text: string; error: string | null; code: string } | null>(null)
  const [error, setError] = useState<string | null>(null)
  useEffect(() => {
    // What is being typed stays as it is written, as long as it means the same.
    setTyped((now) => (now && now.error === null && now.code === code ? now : null))
    try {
      trackFrom(code, tracks)
      setError(null)
    } catch (e) {
      setError((e as Error).message)
    }
    // The names of other tracks only matter together with the code.
  }, [code, root])
  const edit = (text: string) => {
    // Without effects there is nothing to write down.
    const wanted = text.trim() ? text : root
    try {
      const next = withTrackCode(track ?? master, wanted, tracks)
      setTyped({ text, error: null, code: trackCode(next, tracks) })
      session.treatTrack(track ? state.track : null, wanted)
    } catch (e) {
      setTyped({ text, error: (e as Error).message, code })
    }
  }
  const problem = typed?.error ?? error
  return (
    <>
      <div className="code-bar">
        <Tabs session={session} state={state} />
        <strong>{track ? t('{0} · 轨道效果', track.name) : t('主输出 · 效果')}</strong>
      </div>
      <div className="work effects">
        <CodeEditor text={typed?.text ?? (code === root ? '' : code)} example={`${root}.${track ? 'hpf(200).room(0.3)' : 'low(1.5).limit(-1)'}`} onEdit={edit} onApply={() => {}} onUndo={() => session.undo()} />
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
    <label className="sidechain" data-hint={t('侧链　由另一条轨道触发压缩')}>
      {t('侧链')}
      <select value={track.sidechain ?? ''} onChange={(e) => session.changeTrack(state.track, { sidechain: e.target.value || undefined })}>
        <option value="">{t('关')}</option>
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

/** One name for one change, or how many there are. */
export function titleOf({ drafts, edits }: Proposal): string {
  const [first] = [...drafts.map((d) => `${d.id}.js`), ...edits.map((e) => e.title)]
  const count = drafts.length + edits.length
  return count === 1 ? first! : edits.length === 0 ? t('{0} 个代码块', count) : t('{0} 处改动', count)
}

/** What the two buttons say: they stand for all changes, or for the section that is heard. */
export const decisionsOn = (proposal: Proposal, section: unknown) =>
  section ? [t('拒绝此段'), t('接受此段')] : idsOf(proposal).length > 1 ? [t('全部拒绝'), t('全部接受')] : [t('拒绝'), t('接受')]

/** Without a sound of the old version there is nothing to compare with. */
export const hasNoOriginal = ({ drafts, edits, louder }: Proposal) => louder === null && edits.length === 0 && drafts.length === 1 && drafts[0]!.piece.before !== null

/** The drafts and the decision about them, for the whole song or the section that is heard. Code only shows on demand. */
function Draft({ proposal, busy, session }: { proposal: Proposal; busy: boolean; session: Session }) {
  const { drafts, edits, hearing, louder, looking } = proposal
  const changes = [
    ...drafts.map(({ id, piece, block }) => ({ id, title: id, before: piece.before ?? '', after: block.recipe.code, kind: piece.before === null ? t('新片段') : piece.isNew ? t('仅此片段') : t('草稿') })),
    ...edits.map(({ id, title, before, after }) => ({ id, title, before, after, kind: t('草稿') })),
  ]
  const { section } = session.ai
  const isMany = changes.length > 1
  const shown = isMany ? changes.find((c) => c.id === looking) : changes[0]!
  const ids = section?.ids ?? idsOf(proposal)
  const rows = rowsOf(session.ai.withDraft(session.state.song), proposal, ids)
  const amount = louder === null ? 0 : Math.abs(louder)
  const isAlone = hasNoOriginal(proposal)
  const [no, yes] = decisionsOn(proposal, section)
  return (
    <>
      <div className="code-bar draft-bar">
        <strong>{section ? section.title : titleOf(proposal)}</strong>
        <span>{section ? t('{0} 处改动', ids.length) : isMany ? '' : shown!.kind}</span>
        {section && (
          <button className="plain" data-hint={t('回到全部改动')} onClick={() => session.ai.listen(null)}>
            {t('全部')}
          </button>
        )}
        <div className="ab" role="group" aria-label={t('对比试听')} data-hint={t('A/B 对比　按住 O 听原版{0}', louder === null ? '' : t('　响度已匹配'))}>
          {(['before', 'after'] as const).map((version) => (
            <button key={version} aria-pressed={hearing === version} disabled={version === 'before' && isAlone} onClick={() => session.ai.hear(version)}>
              {version === 'before' ? t('原版') : t('草稿')}
            </button>
          ))}
        </div>
        {amount >= 0.5 && (
          <span>
            {t('{0}{1} dB，试听已匹配', louder! > 0 ? '+' : '−', amount.toFixed(1))}
          </span>
        )}
        <button className="plain push" disabled={busy} data-hint={`${no}　${MOD} Shift Backspace`} onClick={() => session.ai.reject()}>
          {no}
        </button>
        <button className="apply" disabled={busy} data-hint={`${yes}　${MOD} Enter`} onClick={() => session.ai.accept()}>
          {yes} <kbd aria-hidden>{MOD} Enter</kbd>
        </button>
      </div>
      {isMany && (
        <div className="draft-rows" role="group" aria-label={t('按轨道')}>
          {rows.map(({ key, title, ids }) => (
            <div key={key} className="chip">
              <button
                aria-pressed={ids.includes(looking ?? '')}
                data-hint={ids.length > 1 ? t('{0}　{1} 处改动　点击逐个查看代码', title, ids.length) : t('{0}　查看代码', title)}
                onClick={() => session.ai.look(ids.at((ids.indexOf(looking ?? '') + 1) % (ids.length + 1)) ?? null)}
              >
                {title} {ids.length > 1 && <small>{ids.length}</small>}
              </button>
              <button className="icon" disabled={busy} aria-label={t('拒绝 {0}', title)} data-hint={t('拒绝 {0} 的改动', title)} onClick={() => session.ai.reject(ids)}>
                <X size={12} />
              </button>
            </div>
          ))}
        </div>
      )}
      {shown ? (
        <>
          {isMany && (
            <div className="draft-of">
              <strong>{shown.title}</strong>
              <span>{shown.kind}</span>
              <button className="icon push" aria-label={t('收起代码')} data-hint={t('收起代码')} onClick={() => session.ai.look(null)}>
                <X size={14} />
              </button>
            </div>
          )}
          <Changes key={shown.id + shown.after} before={shown.before} after={shown.after} />
        </>
      ) : null}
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
      aria-label={t('编辑器的高度')}
      aria-valuenow={height}
      tabIndex={0}
      data-hint={t('调整编辑器高度')}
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
    <>
      <div className="code-bar">
        <Tabs session={session} state={state} />
        <strong>{audioNameOf(src)}</strong>
        {sound && (
          <span>
            {t('{0} 秒', sound.duration.toFixed(1))}　{sound.numberOfChannels > 1 ? t('立体声') : t('单声道')}
          </span>
        )}
        {sound && <Tempo session={session} clip={session.selectedClip!.clip} />}
      </div>
      <ClipPage session={session} />
    </>
  )
}

/** How the selected clips are treated, as code. It says the same as the knobs beside it. */
function ClipLine({ session }: { session: Session }) {
  const codes = [...new Set(session.pickedClips.map(clipCode))]
  const code = codes.length === 1 ? codes[0]! : ''
  const [error, setError] = useState<string | null>(null)
  const about = `${session.state.picked} ${code}`
  useEffect(() => setError(null), [about])
  const apply = (field: HTMLInputElement) => {
    if (field.value.trim() === code) return setError(null)
    try {
      session.treatPicked(field.value)
      setError(null)
      const now = [...new Set(session.pickedClips.map(clipCode))]
      field.value = now.length === 1 ? now[0]! : ''
    } catch (e) {
      setError((e as Error).message)
    }
  }
  return (
    <div className="clip-line">
      <small>{t('片段代码')}</small>
      <input
        key={about}
        aria-label={t('片段代码')}
        data-hint={t('片段的处理　Enter 应用')}
        spellCheck={false}
        defaultValue={code}
        placeholder={codes.length > 1 ? t('各不相同') : ''}
        onBlur={(e) => e.target.value.trim() !== '' && apply(e.target)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') apply(e.currentTarget)
          if (e.key !== 'Escape') return
          e.currentTarget.value = code
          setError(null)
          e.currentTarget.blur()
        }}
      />
      {error && <span role="alert">{error}</span>}
    </div>
  )
}

/** Audio with a tempo follows the song. */
function Tempo({ session, clip: { id, tempo } }: { session: Session; clip: Clip }) {
  const isOn = tempo !== undefined
  const set = (value: number) => session.followPicked(true, Number(value.toFixed(2)))
  return (
    <span className="tempo-of-clip">
      <button aria-pressed={isOn} data-hint={t('音频跟随歌曲速度，音高不变')} onClick={() => session.followPicked(!isOn)}>
        {t('跟随速度')}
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
            aria-label={t('原始速度')}
            data-hint={t('录音原来的速度')}
            onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
            onBlur={(e) => {
              const value = Number(e.target.value)
              if (value >= 20 && value <= 400 && value !== tempo) set(value)
              else e.target.value = String(tempo)
            }}
          />
          BPM
          <button data-hint={t('原始速度减半')} disabled={tempo / 2 < 20} onClick={() => set(tempo / 2)}>
            ÷2
          </button>
          <button data-hint={t('原始速度加倍')} disabled={tempo * 2 > 400} onClick={() => set(tempo * 2)}>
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
