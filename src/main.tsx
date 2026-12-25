import { createRoot } from 'react-dom/client'
import { onSong } from './api'
import { App } from './App'
import { serveOutside } from './outside'
import { Session } from './session'
import './styles.css'

const root = createRoot(document.getElementById('root')!)

Session.open().then(
  (session) => {
    root.render(<App session={session} />)
    const retired = new AbortController()
    let release = () => {}
    onSong((token) => {
      release()
      // The newest page of a song has the lock. An older one hears about it and stops saving.
      void navigator.locks.request(`song ${token}`, { steal: true }, () => new Promise<void>((done) => (release = done))).catch(() => {
        session.retire()
        retired.abort()
      })
    })
    void serveOutside(session, retired.signal)
    addEventListener('beforeunload', (e) => {
      if (session.isUnsaved) e.preventDefault()
    })
  },
  (e: Error) => root.render(<p className="fatal">{e.message}</p>),
)
