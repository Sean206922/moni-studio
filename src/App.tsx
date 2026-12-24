import { useEffect, useRef, useSyncExternalStore } from 'react'
import { secondsPerBar } from '../shared/song'
import { CodePanel } from './CodePanel'
import type { Session } from './session'
import { Timeline } from './Timeline'

export function App({ session }: { session: Session }) {
  const state = useSyncExternalStore(session.subscribe, session.getState)

  useEffect(() => {
    document.title = state.name
    const onKey = (e: KeyboardEvent) => {
      const typing = (e.target as Element).closest('input, button, .cm-editor')
      if (e.code !== 'Space' || typing) return
      e.preventDefault()
      session.toggle()
    }
    addEventListener('keydown', onKey)
    return () => removeEventListener('keydown', onKey)
  }, [session, state.name])

  const busy = Object.values(state.blocks).filter((b) => b.status === 'waiting' || b.status === 'rendering').length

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
        <span className="fact">
          {state.song.bpm} <small>BPM</small>
        </span>
        <h1>{state.name}</h1>
        <span className="work" role="status">
          {busy > 0 && `正在渲染，还剩 ${busy} 块`}
        </span>
      </header>
      {state.problem && (
        <div className="problem" role="alert">
          {state.problem}
          <button onClick={() => session.dismissProblem()}>知道了</button>
        </div>
      )}
      <Timeline session={session} state={state} />
      <CodePanel session={session} state={state} />
    </div>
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
