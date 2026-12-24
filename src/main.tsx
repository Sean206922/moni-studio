import { createRoot } from 'react-dom/client'
import { App } from './App'
import { Session } from './session'
import './styles.css'

const root = createRoot(document.getElementById('root')!)

Session.open().then(
  (session) => root.render(<App session={session} />),
  (e: Error) => root.render(<p className="fatal">{e.message}</p>),
)
