import { ChevronDown } from 'lucide-react'
import { useState } from 'react'
import type { SongEntry } from '../server/library'
import { listSongs, newSong, openSong } from './api'
import { Menu, type MenuState } from './Menu'
import type { Session, SessionState } from './session'

/** The name of the song. It opens the others and makes new ones. */
export function SongMenu({ session, state }: { session: Session; state: SessionState }) {
  const [menu, setMenu] = useState<MenuState | null>(null)
  const [naming, setNaming] = useState(false)
  const [error, setError] = useState('')

  const go = async (work: Promise<unknown>) => {
    await work
    location.assign('/')
  }
  const open = async (box: DOMRect) => {
    const songs = await listSongs().catch((e: Error): SongEntry[] => (session.tell(e.message, true), []))
    setMenu({
      x: box.left,
      y: box.bottom + 4,
      groups: [
        [{ label: '新建歌曲…', run: () => setNaming(true) }],
        songs.map(({ id, name, open, place }) => ({
          label: name,
          keys: open ? '已打开' : place,
          disabled: open,
          run: () => void go(openSong(id)).catch((e: Error) => session.tell(e.message, true)),
        })),
      ],
    })
  }

  if (naming)
    return (
      <form
        className="new-song"
        onSubmit={(e) => {
          e.preventDefault()
          const name = String(new FormData(e.currentTarget).get('name'))
          if (name.trim()) void go(newSong(name)).catch((e: Error) => setError(e.message))
        }}
        onKeyDown={(e) => e.key === 'Escape' && (setNaming(false), setError(''))}
      >
        <input name="name" className="name" aria-label="新歌的名字" placeholder="新歌的名字" autoFocus maxLength={64} />
        <button className="apply">新建</button>
        <button type="button" className="plain" onClick={() => (setNaming(false), setError(''))}>
          取消
        </button>
        {error && <small role="alert">{error}</small>}
      </form>
    )
  return (
    <h1>
      <button className="song-name" aria-haspopup="menu" data-hint="打开另一首歌，或者新建一首" onClick={(e) => void open(e.currentTarget.getBoundingClientRect())}>
        <span>{state.name}</span> <ChevronDown size={14} />
      </button>
      {menu && <Menu {...menu} onClose={() => setMenu(null)} />}
    </h1>
  )
}
