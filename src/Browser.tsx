import { AudioLines, ChevronDown, ChevronRight, FileCode, Music, Play, Plus, Square } from 'lucide-react'
import { useCallback, useEffect, useState, type DragEvent, type MouseEvent, type ReactNode } from 'react'
import type { SongEntry } from '../server/library'
import { audioNameOf, audioSrc, blockIdOf, blockSrc } from '../shared/song'
import { listSongs, newSong, openSong } from './api'
import { usesOf } from './arrange'
import { clipHue } from './hue'
import { Menu, type MenuState } from './Menu'
import type { Session, SessionState } from './session'

/** What a drag from here to the timeline carries: the source of the new clip. */
export const SOURCE = 'application/x-song-source'

/** The songs on this computer, and below them what the open one is made of: by kind, with the leftovers apart. */
export function Browser({ session, state }: { session: Session; state: SessionState }) {
  const { song, audio, panels } = state
  const [menu, setMenu] = useState<MenuState | null>(null)
  const closeMenu = useCallback(() => setMenu(null), [])
  const all = [...Object.keys(song.blocks).map(blockSrc), ...audio.map(audioSrc)].sort((a, b) => nameOf(a).localeCompare(nameOf(b), 'zh', { numeric: true }))
  const used = all.filter((src) => session.usesOf(src) > 0)
  const source = (src: string) => <Source key={src} src={src} session={session} state={state} onMenu={setMenu} />
  const groups = [
    { label: '代码块', items: used.filter((src) => blockIdOf(src)) },
    { label: '音频', items: used.filter((src) => audioNameOf(src)) },
    { label: '未使用', items: all.filter((src) => !used.includes(src)) },
  ]
  return (
    <nav className="browser" aria-label="浏览器" hidden={!panels.browser}>
      <Songs session={session} name={state.name} />
      {groups.map(({ label, items }) => items.length > 0 && <Group key={label} label={label} children={items.map(source)} />)}
      {menu && <Menu {...menu} onClose={closeMenu} />}
    </nav>
  )
}

function Group({ label, action, children }: { label: string; action?: ReactNode; children: ReactNode }) {
  const [isOpen, setOpen] = useState(true)
  const Icon = isOpen ? ChevronDown : ChevronRight
  return (
    <section aria-label={label}>
      <h2>
        <button aria-expanded={isOpen} onClick={() => setOpen(!isOpen)}>
          <Icon size={12} /> {label}
        </button>
        {action}
      </h2>
      {isOpen && children}
    </section>
  )
}

function Songs({ session, name }: { session: Session; name: string }) {
  const [songs, setSongs] = useState<SongEntry[]>([])
  const [naming, setNaming] = useState(false)
  const [error, setError] = useState('')
  useEffect(() => {
    const load = () => void listSongs().then(setSongs, (e: Error) => session.tell(e.message, true))
    load()
    // Folders can come and go while another program is in front.
    addEventListener('focus', load)
    return () => removeEventListener('focus', load)
  }, [session])

  const go = async (work: Promise<unknown>, failed: (message: string) => void) => {
    try {
      await work
      location.assign('/')
    } catch (e) {
      failed((e as Error).message)
    }
  }
  const stop = () => {
    setNaming(false)
    setError('')
  }
  return (
    <Group
      label="歌曲"
      action={
        <button className="icon" aria-label="新建歌曲" data-hint="新建歌曲" onClick={() => setNaming(true)}>
          <Plus size={14} />
        </button>
      }
    >
      {naming && (
        <form
          onSubmit={(e) => {
            e.preventDefault()
            const wanted = String(new FormData(e.currentTarget).get('name')).trim()
            if (wanted) void go(newSong(wanted), setError)
          }}
        >
          <input
            name="name"
            className="name"
            aria-label="歌曲名称"
            placeholder="歌曲名称"
            autoFocus
            maxLength={64}
            onKeyDown={(e) => e.key === 'Escape' && stop()}
            onBlur={(e) => e.target.value.trim() || stop()}
          />
          {error && <small role="alert">{error}</small>}
        </form>
      )}
      {songs.map(({ id, name: title, open, place, changed }) => (
        <button
          key={id}
          className="row"
          aria-current={open || undefined}
          data-hint={place ?? title}
          onClick={() => open || void go(openSong(id), (message) => session.tell(message, true))}
        >
          <Music size={14} />
          <span>{open ? name : title}</span>
          <small>{place ? folderOf(place) : dayOf(changed)}</small>
        </button>
      ))}
    </Group>
  )
}

/** Something that clips play. A click finds its clips, a double click or a drag makes a new one. */
function Source({ src, session, state, onMenu }: { src: string; session: Session; state: SessionState; onMenu: (menu: MenuState) => void }) {
  const { song } = state
  const id = blockIdOf(src)
  const uses = usesOf(song, src)
  const [first] = uses
  const track = song.tracks.findIndex((t) => t.clips.some((c) => c.id === first?.id))
  const isPicked = uses.some((clip) => state.picked.includes(clip.id))
  const Icon = id ? FileCode : AudioLines
  const add = () => {
    const isEmpty = song.tracks.length === 0
    void session.addClip(src, isEmpty ? null : state.track, session.nextBar)
  }
  const openMenu = (e: MouseEvent) => {
    e.preventDefault()
    onMenu({
      x: e.clientX,
      y: e.clientY,
      groups: [
        [
          { label: '添加到时间线', keys: '双击', run: add },
          { label: '选择片段', disabled: uses.length === 0, run: () => session.pickAll({ src }) },
        ],
      ],
    })
  }
  const isHeard = state.audition === src
  return (
    <div className="source">
      <button
        className={first ? `row ${clipHue(first, song.tracks[track]!, track)}` : 'row unused'}
        aria-pressed={isPicked}
        draggable
        data-hint="拖到时间线，或双击添加"
        onDragStart={(e: DragEvent) => {
          e.dataTransfer.setData(SOURCE, src)
          e.dataTransfer.effectAllowed = 'copy'
        }}
        onClick={(e) => e.detail < 2 && uses.length > 0 && session.pickAll({ src })}
        onDoubleClick={add}
        onContextMenu={openMenu}
      >
        <Icon size={14} />
        <span>{nameOf(src)}</span>
        {uses.length > 1 && <small>×{uses.length}</small>}
      </button>
      <button className="icon listen" aria-label={`试听 ${nameOf(src)}`} aria-pressed={isHeard} data-hint={isHeard ? '停止试听' : '试听'} onClick={() => void session.listen(src)}>
        {isHeard ? <Square size={10} fill="currentColor" /> : <Play size={10} fill="currentColor" />}
      </button>
    </div>
  )
}

const nameOf = (src: string) => blockIdOf(src) ?? audioNameOf(src)!
const folderOf = (place: string) => place.split(/[\\/]/).at(-1)

/** Short, the way file lists have it. */
function dayOf(time: number): string {
  const [then, now] = [new Date(time), new Date()]
  const days = Math.round((now.setHours(0, 0, 0, 0) - new Date(time).setHours(0, 0, 0, 0)) / 86_400_000)
  if (days <= 0) return '今天'
  if (days === 1) return '昨天'
  return then.getFullYear() === new Date().getFullYear() ? `${then.getMonth() + 1}/${then.getDate()}` : String(then.getFullYear())
}
