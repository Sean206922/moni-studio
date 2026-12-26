import { AudioLines, Circle, Metronome, PanelBottom, PanelLeft, PanelRight, Pause, Play, Redo2, Repeat, SkipBack, Undo2, X } from 'lucide-react'
import { useEffect, useRef, useSyncExternalStore, type CSSProperties } from 'react'
import { secondsPerBar } from '../shared/song'
import { AgentPanel } from './AgentPanel'
import { Browser } from './Browser'
import { EditorPanel } from './EditorPanel'
import { ExportDialog } from './ExportDialog'
import { MenuBar } from './MenuBar'
import { NameDialog } from './NameDialog'
import { NewSongDialog } from './NewSongDialog'
import { SettingsDialog } from './SettingsDialog'
import { Connect, Welcome } from './Welcome'
import { isTyping, MOD, nameOf } from './keys'
import type { Session, SessionState, SettingsPage } from './session'
import { Stage } from './Stage'
import { StatusBar } from './StatusBar'
import { Timeline } from './Timeline'
import { t } from '../shared/text'

export function App({ session }: { session: Session }) {
  const state = useSyncExternalStore(session.subscribe, session.getState)

  useEffect(() => {
    document.title = state.name
  }, [state.name])
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      // A dialog has the keyboard to itself.
      if (document.querySelector('dialog[open]')) return
      const key = nameOf(e)
      const action = anywhere(session, key) ?? (!isTyping(e) && actionOf(session, key, e))
      if (!action) return
      e.preventDefault()
      e.stopPropagation()
      if (!e.repeat || /^mod|^Arrow/.test(key)) action()
    }
    // Before the code editor, which has its own idea of Ctrl+I.
    addEventListener('keydown', onKey, true)
    // Held down, O plays the song without the drafts.
    const onUp = (e: KeyboardEvent) => nameOf(e) === 'o' && session.state.ai.proposal?.hearing === 'before' && session.ai.hear('after')
    addEventListener('keyup', onUp, true)
    return () => {
      removeEventListener('keydown', onKey, true)
      removeEventListener('keyup', onUp, true)
    }
  }, [session])

  const { panels, message } = state
  return (
    <div
      className={`app${panels.browser ? '' : ' no-browser'}${session.isEditorOpen ? '' : ' no-code'}${panels.agent ? '' : ' no-ai'}${session.isReviewing ? ' reviewing' : ''}${panels.stage ? ' on-stage' : ''}`}
      style={{ '--editor': session.isReviewing ? 'max-content' : `${panels.height}px` } as CSSProperties}
    >
      <TopBar session={session} state={state} />
      {message && (
        <div className={message.bad ? 'message bad' : 'message'} role="alert">
          {message.text}
          <button className="icon" aria-label={t('关闭提示')} onClick={() => session.dismissMessage()}>
            <X size={16} />
          </button>
        </div>
      )}
      <Browser session={session} state={state} />
      <Timeline session={session} state={state} />
      {panels.stage && <Stage session={session} state={state} />}
      <EditorPanel session={session} state={state} />
      <AgentPanel session={session} state={state} />
      <StatusBar session={session} state={state} />
      <Dialogs session={session} state={state} />
    </div>
  )
}

function actionOf(session: Session, key: string, e: KeyboardEvent): (() => void) | undefined {
  const { song, track, loop, panels } = session.state
  const { isEditorOpen } = session
  const current = song.tracks[track]
  // On a fader or a knob the arrows belong to it, and in a menu every key belongs to the menu.
  if ((e.target as Element).closest?.('.menu') || (key.startsWith('Arrow') && (e.target as Element).matches?.('input'))) return
  if ((e.target as Element).matches?.('[role=slider]') && /^(Arrow|Delete|Backspace)/.test(key)) return
  // Among notes, these keys are about notes.
  if ((e.target as Element).closest?.('.sheet') && /^(Arrow|Delete|Backspace|mod (a|x|c|v|d)$)/.test(key)) return
  return {
    ' ': () => session.toggle(),
    Home: () => session.seekBar(1),
    c: () => session.setLoop({ on: !loop.on }),
    m: () => current && session.changeTrack(track, { mute: !current.mute }),
    s: () => current && session.changeTrack(track, { solo: !current.solo }),
    e: () => session.showPanel('editor', !isEditorOpen),
    n: () => {
      session.showPanel('editor', true)
      session.showTab(panels.tab === 'notes' ? 'code' : 'notes')
    },
    l: () => session.setPanels({ stage: !panels.stage }),
    v: () => panels.stage && session.setPanels({ stageView: panels.stageView === 'tiles' ? 'rows' : 'tiles' }),
    Escape: () => (panels.stage ? session.setPanels({ stage: false }) : session.hasSelection && session.clearSelection()),
    a: () => session.setPanels({ automation: !panels.automation }),
    b: () => session.showPanel('knobs', !panels.knobs),
    r: () => session.reversePicked(),
    0: () => session.mutePicked(),
    u: () => session.loopSelected(),
    o: () => session.ai.hear('before'),
    ',': () => session.goToMarker(-1),
    '.': () => session.goToMarker(1),
    'mod m': () => session.setMetronome(!panels.metronome),
    'mod j': () => void session.bouncePicked(),
    Delete: () => session.removeSelected(),
    Backspace: () => session.removeSelected(),
    ArrowLeft: () => session.nudgeSelected(-1, 0),
    ArrowRight: () => session.nudgeSelected(1, 0),
    ArrowUp: () => session.nudgeSelected(0, -1),
    ArrowDown: () => session.nudgeSelected(0, 1),
    'mod a': () => session.pickAll(),
    'mod x': () => session.cutSelected(),
    'mod c': () => session.copySelected(),
    'mod v': () => session.paste(),
    'mod d': () => session.repeatSelected(),
    'mod e': () => session.splitSelected(),
    'mod z': () => session.undo(),
    'mod shift z': () => session.redo(),
    'mod y': () => session.redo(),
  }[key]
}

/** Keys that also work while typing. They are the ones Cursor has. */
function anywhere(session: Session, key: string): (() => void) | undefined {
  const { ai, panels } = session.state
  const isThere = panels.agent && document.activeElement === document.querySelector('.ai textarea')
  if (key === 'mod ,') return () => session.openDialog('settings general')
  if (key === 'F9') return () => void session.record()
  if (key === 'mod i') return () => (isThere ? session.showPanel('agent', false) : session.goToAgent())
  if (key === 'mod b') return () => session.showPanel('browser', !panels.browser)
  if (key === 'mod l' || key === 'mod k') return () => session.goToAgent()
  if (!ai.proposal) return
  if (key === 'mod Enter') return () => session.ai.accept()
  if (key === 'mod shift Backspace') return () => session.ai.reject()
}

function TopBar({ session, state }: { session: Session; state: SessionState }) {
  const { song, loop, panels, playing, recording, tapped } = state
  return (
    <header className="top">
      <div className="views start">
        <button
          className="icon"
          aria-label={t('浏览器')}
          aria-pressed={panels.browser}
          data-hint={t('浏览器　{0} B', MOD)}
          onClick={() => session.showPanel('browser', !panels.browser)}
        >
          <PanelLeft size={16} />
        </button>
        <MenuBar session={session} state={state} />
        <button className="icon" aria-label={t('撤销')} data-hint={t('撤销　{0} Z', MOD)} disabled={!session.canUndo} onClick={() => session.undo()}>
          <Undo2 size={16} />
        </button>
        <button className="icon" aria-label={t('重做')} data-hint={t('重做　{0} Y', MOD)} disabled={!session.canRedo} onClick={() => session.redo()}>
          <Redo2 size={16} />
        </button>
        <h1 data-hint={state.canRename ? t('双击重命名') : state.name} onDoubleClick={() => session.openDialog(state.canRename ? 'rename' : 'copy')}>
          {state.name}
        </h1>
      </div>
      <div className="transport" role="group" aria-label={t('走带')}>
        <button className="icon" aria-label={t('回到开头')} data-hint={t('回到开头　Home')} onClick={() => session.seekBar(1)}>
          <SkipBack size={16} fill="currentColor" />
        </button>
        <button
          className="icon play"
          aria-label={playing ? t('暂停') : t('播放')}
          aria-pressed={playing}
          data-hint={t('{0}　空格', playing ? t('暂停') : t('播放'))}
          onClick={() => session.toggle()}
        >
          {playing ? <Pause size={16} fill="currentColor" /> : <Play size={16} fill="currentColor" />}
        </button>
        <button
          className="icon record"
          aria-label={t('录音')}
          aria-pressed={recording !== null}
          data-hint={recording ? t('停止录音　F9') : t('录音到当前轨道　F9　右键 录音设置')}
          onContextMenu={(e) => {
            e.preventDefault()
            if (!recording) session.openDialog('settings audio')
          }}
          onClick={() => void session.record()}
        >
          <Circle size={16} fill="currentColor" />
        </button>
        <button
          className="icon loop"
          aria-label={t('循环')}
          aria-pressed={loop.on}
          data-hint={t('循环　C')}
          onClick={() => session.setLoop({ on: !loop.on })}
        >
          <Repeat size={16} />
        </button>
        <button
          className="icon metronome"
          aria-label={t('节拍器')}
          aria-pressed={panels.metronome}
          data-hint={t('节拍器　{0} M', MOD)}
          onClick={() => session.setMetronome(!panels.metronome)}
        >
          <Metronome size={16} />
        </button>
        <div className="display">
          <Position session={session} />
          <Tempo key={`${song.bpm} ${tapped}`} bpm={tapped ?? song.bpm} onChange={(bpm) => session.setTempo(bpm)} />
          <button className="tap" aria-label={t('打拍测速')} data-hint={t('打拍测速　连按三次以上')} onClick={() => session.tap()}>
            TAP
          </button>
        </div>
      </div>
      <div className="views">
        <button className="icon" aria-label={t('现场')} aria-pressed={panels.stage} data-hint={t('现场　看正在响的代码　L')} onClick={() => session.setPanels({ stage: !panels.stage })}>
          <AudioLines size={16} />
        </button>
        <button
          className="icon"
          aria-label={t('编辑器')}
          aria-pressed={session.isEditorOpen}
          data-hint={t('编辑器　E')}
          onClick={() => session.showPanel('editor', !session.isEditorOpen)}
        >
          <PanelBottom size={16} />
        </button>
        <button
          className="icon"
          aria-label="Agent"
          aria-pressed={panels.agent}
          data-hint={`Agent　${MOD} I`}
          onClick={() => session.showPanel('agent', !panels.agent)}
        >
          <PanelRight size={16} />
        </button>
      </div>
    </header>
  )
}

function Dialogs({ session, state }: { session: Session; state: SessionState }) {
  const { dialog, name } = state
  const props = { session, state, onClose: () => session.openDialog(null) }
  if (dialog?.startsWith('settings ')) return <SettingsDialog {...props} page={dialog.slice(9) as SettingsPage} />
  if (dialog === 'welcome') return <Welcome {...props} />
  if (dialog === 'connect') return <Connect {...props} />
  if (dialog === 'new') return <NewSongDialog {...props} />
  if (dialog === 'export') return <ExportDialog {...props} />
  if (dialog === 'rename') return <NameDialog title={t('重命名')} name={name} action={t('重命名')} onDone={(wanted) => session.rename(wanted)} onClose={props.onClose} />
  if (dialog === 'copy') return <NameDialog title={t('另存为')} name={name} action={t('保存')} onDone={(wanted) => session.saveAs(wanted)} onClose={props.onClose} />
  return null
}

function Tempo({ bpm, onChange }: { bpm: number; onChange: (bpm: number) => void }) {
  return (
    <label className="tempo" data-hint={t('速度　20 到 400 BPM。未跟随速度的音频保持原速')}>
      <input
        type="number"
        aria-label={t('速度')}
        min={20}
        max={400}
        defaultValue={bpm}
        onBlur={(e) => {
          onChange(Number(e.target.value))
          e.target.value = String(bpm)
        }}
        onKeyDown={(e) => {
          if (e.key === 'Escape') e.currentTarget.value = String(bpm)
          if (e.key === 'Escape' || e.key === 'Enter') e.currentTarget.blur()
        }}
      />
      <small>BPM</small>
    </label>
  )
}

/** Even the same text again makes the browser lay out and paint the whole page. */
const show = (element: Element, text: string) => element.textContent === text || (element.textContent = text)

function Position({ session }: { session: Session }) {
  const bars = useRef<HTMLOutputElement>(null)
  const time = useRef<HTMLElement>(null)
  useEffect(() => {
    let frame = requestAnimationFrame(function tick() {
      session.stopAtEnd()
      const sixteenths = Math.floor((session.playhead - 1) * 16 + 1e-6)
      show(bars.current!, `${Math.floor(sixteenths / 16) + 1}.${(Math.floor(sixteenths / 4) % 4) + 1}.${(sixteenths % 4) + 1}`)
      const seconds = (session.playhead - 1) * secondsPerBar(session.state.song.bpm) + 1e-6
      show(time.current!, `${Math.floor(seconds / 60)}:${(Math.floor((seconds % 60) * 10) / 10).toFixed(1).padStart(4, '0')}`)
      frame = requestAnimationFrame(tick)
    })
    return () => cancelAnimationFrame(frame)
  }, [session])
  return (
    <>
      <output ref={bars} className="position" aria-label={t('位置')} data-hint={t('位置　小节.拍.十六分音符')} />
      <small ref={time} className="time" data-hint={t('位置　分:秒')} />
    </>
  )
}
