import { Pause, Play, Repeat, SkipBack, X } from 'lucide-react'
import { useEffect, useRef, useSyncExternalStore } from 'react'
import { flushSync } from 'react-dom'
import { secondsPerBar } from '../shared/song'
import { AiPanel } from './AiPanel'
import { CodePanel } from './CodePanel'
import { isTyping, MOD, nameOf } from './keys'
import type { Session, SessionState } from './session'
import { StatusBar } from './StatusBar'
import { Timeline } from './Timeline'

export function App({ session }: { session: Session }) {
  const state = useSyncExternalStore(session.subscribe, session.getState)

  useEffect(() => {
    document.title = state.name
  }, [state.name])
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const key = nameOf(e)
      const action = key === 'mod i' ? () => toAi(session) : !isTyping(e) && actionOf(session, key, e)
      if (!action) return
      e.preventDefault()
      e.stopPropagation()
      if (!e.repeat || /^mod|^Arrow/.test(key)) action()
    }
    // Before the code editor, which has its own idea of Ctrl+I.
    addEventListener('keydown', onKey, true)
    return () => removeEventListener('keydown', onKey, true)
  }, [session])

  const { panels, message } = state
  return (
    <div className={`app${panels.code ? '' : ' no-code'}${panels.ai ? '' : ' no-ai'}`}>
      <TopBar session={session} state={state} />
      {message && (
        <div className={message.bad ? 'message bad' : 'message'} role="alert">
          {message.text}
          <button className="icon" aria-label="关闭提示" onClick={() => session.dismissMessage()}>
            <X size={16} />
          </button>
        </div>
      )}
      <Timeline session={session} state={state} />
      <CodePanel session={session} state={state} />
      <AiPanel session={session} state={state} />
      <StatusBar session={session} state={state} />
    </div>
  )
}

function actionOf(session: Session, key: string, e: KeyboardEvent): (() => void) | undefined {
  const { song, track, loop, panels } = session.state
  const current = song.tracks[track]
  // On a fader the arrows belong to the fader, and in a menu every key belongs to the menu.
  if ((e.target as Element).closest?.('.menu') || (key.startsWith('Arrow') && (e.target as Element).matches?.('input'))) return
  return {
    ' ': () => session.toggle(),
    Home: () => session.seekBar(1),
    c: () => session.setLoop({ on: !loop.on }),
    m: () => current && session.changeTrack(track, { mute: !current.mute }),
    s: () => current && session.changeTrack(track, { solo: !current.solo }),
    e: () => session.showPanel('code', !panels.code),
    Delete: () => session.removeSelected(),
    Backspace: () => session.removeSelected(),
    ArrowLeft: () => session.nudgeSelected(-1, 0),
    ArrowRight: () => session.nudgeSelected(1, 0),
    ArrowUp: () => session.nudgeSelected(0, -1),
    ArrowDown: () => session.nudgeSelected(0, 1),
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

/** Goes to the AI field from anywhere, and closes the panel if that is where we are. */
function toAi(session: Session) {
  const field = document.querySelector<HTMLElement>('.ai textarea')!
  if (session.state.panels.ai && document.activeElement === field) return session.showPanel('ai', false)
  flushSync(() => session.showPanel('ai', true))
  field.focus()
}

function TopBar({ session, state }: { session: Session; state: SessionState }) {
  const { song, loop, panels, playing } = state
  return (
    <header className="top">
      <h1 data-hint="工程文件夹的名字">{state.name}</h1>
      <div className="transport" role="group" aria-label="走带">
        <button className="icon" aria-label="回到开头" data-hint="回到开头　Home" onClick={() => session.seekBar(1)}>
          <SkipBack size={16} fill="currentColor" />
        </button>
        <button
          className="icon play"
          aria-label={playing ? '暂停' : '播放'}
          aria-pressed={playing}
          data-hint={`${playing ? '暂停' : '播放'}　空格`}
          onClick={() => session.toggle()}
        >
          {playing ? <Pause size={16} fill="currentColor" /> : <Play size={16} fill="currentColor" />}
        </button>
        <button
          className="icon loop"
          aria-label="循环"
          aria-pressed={loop.on}
          data-hint="循环播放标尺上的黄色区域　C"
          onClick={() => session.setLoop({ on: !loop.on })}
        >
          <Repeat size={16} />
        </button>
        <div className="display">
          <Position session={session} />
          <Tempo key={song.bpm} bpm={song.bpm} onChange={(bpm) => session.setTempo(bpm)} />
        </div>
      </div>
      <div className="views">
        <button
          className="plain"
          aria-pressed={panels.code}
          data-hint="显示或收起代码　E"
          onClick={() => session.showPanel('code', !panels.code)}
        >
          代码
        </button>
        <button
          className="plain"
          aria-pressed={panels.ai}
          data-hint={`显示或收起 AI　${MOD} I`}
          onClick={() => session.showPanel('ai', !panels.ai)}
        >
          {state.ai.proposal && !panels.ai ? 'AI（有草稿）' : 'AI'}
        </button>
        <button className="plain" data-hint="把整首歌导出成 24 位立体声 WAV，和播放时听到的一样" onClick={() => session.exportSong()}>
          导出 WAV
        </button>
      </div>
    </header>
  )
}

function Tempo({ bpm, onChange }: { bpm: number; onChange: (bpm: number) => void }) {
  return (
    <label className="tempo" data-hint="速度，20 到 400。代码片段会按新速度重新渲染，导入的音频保持原速">
      <input
        type="number"
        aria-label="速度"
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

function Position({ session }: { session: Session }) {
  const bars = useRef<HTMLOutputElement>(null)
  const time = useRef<HTMLElement>(null)
  useEffect(() => {
    let frame = requestAnimationFrame(function tick() {
      session.stopAtEnd()
      const sixteenths = Math.floor((session.playhead - 1) * 16 + 1e-6)
      bars.current!.textContent = `${Math.floor(sixteenths / 16) + 1}.${(Math.floor(sixteenths / 4) % 4) + 1}.${(sixteenths % 4) + 1}`
      const seconds = (session.playhead - 1) * secondsPerBar(session.state.song.bpm) + 1e-6
      time.current!.textContent = `${Math.floor(seconds / 60)}:${(Math.floor((seconds % 60) * 10) / 10).toFixed(1).padStart(4, '0')}`
      frame = requestAnimationFrame(tick)
    })
    return () => cancelAnimationFrame(frame)
  }, [session])
  return (
    <>
      <output ref={bars} className="position" aria-label="位置" data-hint="播放头的位置：小节 . 拍 . 十六分音符" />
      <small ref={time} className="time" data-hint="播放头的位置：分 : 秒" />
    </>
  )
}
