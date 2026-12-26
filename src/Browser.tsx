import { AudioLines, ChevronDown, ChevronRight, FileCode, Music, Play, Plus, Square } from 'lucide-react'
import { useCallback, useEffect, useRef, useState, type DragEvent, type MouseEvent, type ReactNode } from 'react'
import type { SongEntry } from '../server/library'
import type { ChatInfo } from '../shared/chat'
import { audioNameOf, audioSrc, blockIdOf, blockSrc } from '../shared/song'
import { listSongs, newSong, openSong } from './api'
import { usesOf } from './arrange'
import { clipHue } from './hue'
import { Menu, type MenuState } from './Menu'
import { NO_CHAT, type Session, type SessionState } from './session'
import { t } from '../shared/text'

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
    { label: t('代码块'), items: used.filter((src) => blockIdOf(src)) },
    { label: t('音频'), items: used.filter((src) => audioNameOf(src)) },
    { label: t('未使用'), items: all.filter((src) => !used.includes(src)) },
  ]
  return (
    <nav className="browser" aria-label={t('浏览器')} hidden={!panels.browser}>
      <Songs session={session} state={state} onMenu={setMenu} />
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

/** How many conversations a song shows before it folds the rest away. */
const FEW = 5

/** Every song with its conversations, as projects have them in a coding tool. */
function Songs({ session, state, onMenu }: { session: Session; state: SessionState; onMenu: (menu: MenuState) => void }) {
  const [songs, setSongs] = useState<SongEntry[]>([])
  const [removing, setRemoving] = useState<ChatInfo | null>(null)
  const { name } = state
  useEffect(() => {
    const load = () => void listSongs().then(setSongs, (e: Error) => session.tell(e.message, true))
    load()
    // Folders can come and go while another program is in front.
    addEventListener('focus', load)
    return () => removeEventListener('focus', load)
  }, [session, name])

  return (
    <Group
      label={t('歌曲')}
      action={
        <button className="icon" aria-label={t('新建歌曲')} data-hint={t('新建歌曲')} onClick={() => void session.goTo(newSong)}>
          <Plus size={14} />
        </button>
      }
    >
      {songs.map((song) => (
        <SongRow key={song.id} song={song} session={session} state={state} onMenu={onMenu} onRemove={setRemoving} />
      ))}
      {removing && <RemoveChat chat={removing} session={session} onClose={() => setRemoving(null)} />}
    </Group>
  )
}

interface SongRowProps {
  song: SongEntry
  session: Session
  state: SessionState
  onMenu: (menu: MenuState) => void
  onRemove: (chat: ChatInfo) => void
}

function SongRow({ song: { id, name: title, open, place, changed, chats: stored }, session, state, onMenu, onRemove }: SongRowProps) {
  const [isOpen, setOpen] = useState(open)
  const [isLong, setLong] = useState(false)
  const [renaming, setRenaming] = useState<string | null>(null)
  const chats = open ? state.ai.chats : stored
  const name = open ? state.name : title
  const go = (chat: string) => {
    if (!open) return void session.goTo(() => openSong(id), chat)
    session.showPanel('agent', true)
    if (chat === NO_CHAT) session.ai.newChat()
    else void session.ai.openChat(chat)
  }
  const openMenu = (e: MouseEvent, chat: ChatInfo) => {
    e.preventDefault()
    if (!open) return
    onMenu({
      x: e.clientX,
      y: e.clientY,
      groups: [
        [
          { label: t('重命名'), keys: 'F2', run: () => setRenaming(chat.id) },
          { label: t('删除'), disabled: state.ai.step !== null && chat.id === state.ai.chat, run: () => onRemove(chat) },
        ],
      ],
    })
  }
  return (
    <>
      <div className="source song">
        <button className="fold" aria-label={t('{0} 的对话', name)} aria-expanded={isOpen} disabled={chats.length === 0} onClick={() => setOpen(!isOpen)}>
          {chats.length > 0 && (isOpen ? <ChevronDown size={12} /> : <ChevronRight size={12} />)}
        </button>
        <button className="row" aria-current={open || undefined} data-hint={place ?? name} onClick={() => (open ? setOpen(!isOpen) : void session.goTo(() => openSong(id)))}>
          <Music size={14} />
          <span>{name}</span>
          <small>{place ? folderOf(place) : dayOf(changed)}</small>
        </button>
        <button className="icon" aria-label={t('在 {0} 中新建对话', name)} data-hint={t('新对话')} onClick={() => go(NO_CHAT)}>
          <Plus size={13} />
        </button>
      </div>
      {isOpen &&
        (isLong ? chats : chats.slice(0, FEW)).map((chat) =>
          renaming === chat.id ? (
            <ChatName
              key={chat.id}
              title={chat.title}
              onDone={(wanted) => {
                setRenaming(null)
                if (wanted && wanted !== chat.title) session.ai.renameChat(chat.id, wanted)
              }}
            />
          ) : (
            <button
              key={chat.id}
              className="row chat"
              aria-current={(open && chat.id === state.ai.chat) || undefined}
              data-hint={chat.title}
              onClick={() => go(chat.id)}
              onContextMenu={(e) => openMenu(e, chat)}
              onKeyDown={(e) => e.key === 'F2' && open && setRenaming(chat.id)}
            >
              <span>{chat.title}</span>
              <small>{dayOf(chat.changed)}</small>
            </button>
          ),
        )}
      {isOpen && !isLong && chats.length > FEW && (
        <button className="row chat" onClick={() => setLong(true)}>
          {t('其他 {0} 个对话', chats.length - FEW)}
        </button>
      )}
    </>
  )
}

/** Esc keeps the old name. */
function ChatName({ title, onDone }: { title: string; onDone: (title: string | null) => void }) {
  const isCancelled = useRef(false)
  return (
    <input
      className="name chat-name"
      aria-label={t('对话名称')}
      defaultValue={title}
      maxLength={64}
      autoFocus
      onFocus={(e) => e.target.select()}
      onBlur={(e) => onDone(isCancelled.current ? null : e.target.value.trim())}
      onKeyDown={(e) => {
        e.stopPropagation()
        isCancelled.current = e.key === 'Escape'
        if (e.key === 'Escape' || (e.key === 'Enter' && !e.nativeEvent.isComposing)) e.currentTarget.blur()
      }}
    />
  )
}

/** The file is gone afterwards, so this asks first. */
function RemoveChat({ chat, session, onClose }: { chat: ChatInfo; session: Session; onClose: () => void }) {
  const box = useRef<HTMLDialogElement>(null)
  useEffect(() => box.current!.showModal(), [])
  return (
    <dialog ref={box} className="dialog name-dialog" aria-label={t('删除对话')} onClose={onClose}>
      <h2>{t('删除对话')}</h2>
      <p>{t('“{0}”会从硬盘删除，无法撤销。歌曲不变', chat.title)}</p>
      <div className="dialog-buttons">
        <button className="plain" onClick={() => box.current!.close()}>
          {t('取消')}
        </button>
        <button
          className="apply"
          onClick={() => {
            session.ai.removeChat(chat.id)
            box.current!.close()
          }}
        >
          {t('删除')}
        </button>
      </div>
    </dialog>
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
          { label: t('添加到时间线'), keys: t('双击'), run: add },
          { label: t('选择片段'), disabled: uses.length === 0, run: () => session.pickAll({ src }) },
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
        data-hint={t('拖到时间线，或双击添加')}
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
      <button className="icon listen" aria-label={t('试听 {0}', nameOf(src))} aria-pressed={isHeard} data-hint={isHeard ? t('停止试听') : t('试听')} onClick={() => void session.listen(src)}>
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
  if (days <= 0) return t('今天')
  if (days === 1) return t('昨天')
  return then.getFullYear() === new Date().getFullYear() ? `${then.getMonth() + 1}/${then.getDate()}` : String(then.getFullYear())
}
