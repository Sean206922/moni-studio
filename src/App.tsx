import { useEffect, useRef, useSyncExternalStore } from 'react'
import { secondsPerBar } from '../shared/song'
import { AiPanel } from './AiPanel'
import { CodePanel } from './CodePanel'
import type { Session } from './session'
import { Timeline } from './Timeline'

export function App({ session }: { session: Session }) {
  const state = useSyncExternalStore(session.subscribe, session.getState)

  useEffect(() => {
    document.title = state.name
    const onKey = (e: KeyboardEvent) => {
      if ((e.target as Element).closest('input:not([type=range]), textarea, select, .cm-editor')) return
      const key = e.ctrlKey || e.metaKey ? `mod ${e.shiftKey ? 'shift ' : ''}${e.key.toLowerCase()}` : e.key
      const action = {
        ' ': () => session.toggle(),
        Delete: () => session.removeSelected(),
        Backspace: () => session.removeSelected(),
        'mod d': () => session.repeatSelected(),
        'mod z': () => session.undo(),
        'mod shift z': () => session.redo(),
        'mod y': () => session.redo(),
      }[key]
      if (!action) return
      e.preventDefault()
      if (!e.repeat || key.startsWith('mod')) action()
    }
    addEventListener('keydown', onKey)
    return () => removeEventListener('keydown', onKey)
  }, [session, state.name])

  const busy = Object.keys(state.song.blocks).filter((id) => /waiting|rendering/.test(state.blocks[id]!.status)).length

  return (
    <div className="app">
      <header className="transport">
        <button
          className="play"
          aria-label={state.playing ? '暂停' : '播放'}
          title="空格键"
          onClick={() => session.toggle()}
        >
          <svg viewBox="0 0 16 16" aria-hidden="true">
            {state.playing ? <path d="M4 3h3v10H4zM9 3h3v10H9z" /> : <path d="M4 2.5v11l9-5.5z" />}
          </svg>
        </button>
        <Position session={session} />
        <Tempo key={state.song.bpm} bpm={state.song.bpm} onChange={(bpm) => session.setTempo(bpm)} />
        <h1>{state.name}</h1>
        <span className="work" role="status">
          {busy > 0 && `正在渲染，还剩 ${busy} 块`}
        </span>
        <button className="plain" onClick={() => session.exportSong()}>
          导出整首 WAV
        </button>
      </header>
      {state.message && (
        <div className={state.message.bad ? 'message bad' : 'message'} role="alert">
          {state.message.text}
          <button className="plain" onClick={() => session.dismissMessage()}>
            知道了
          </button>
        </div>
      )}
      <Timeline session={session} state={state} />
      <CodePanel session={session} state={state} />
      <AiPanel session={session} state={state} />
    </div>
  )
}

function Tempo({ bpm, onChange }: { bpm: number; onChange: (bpm: number) => void }) {
  return (
    <label className="fact">
      <input
        type="number"
        min={20}
        max={400}
        defaultValue={bpm}
        onBlur={(e) => {
          onChange(Number(e.target.value))
          e.target.value = String(bpm)
        }}
        onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
      />
      <small>BPM</small>
    </label>
  )
}

function Position({ session }: { session: Session }) {
  const ref = useRef<HTMLOutputElement>(null)
  useEffect(() => {
    let frame = requestAnimationFrame(function tick() {
      session.stopAtEnd()
      const beats = (session.player.position / secondsPerBar(session.state.song.bpm)) * 4 + 1e-6
      ref.current!.textContent = `${Math.floor(beats / 4) + 1}.${(Math.floor(beats) % 4) + 1}`
      frame = requestAnimationFrame(tick)
    })
    return () => cancelAnimationFrame(frame)
  }, [session])
  return <output ref={ref} className="position" aria-label="小节和拍" />
}
