import type { SongEntry } from '../server/library'
import type { ProjectSnapshot } from '../server/project'
import type { AiReply, Conversation } from '../shared/ai'
import type { Song } from '../shared/song'

/** Differs from song to song. */
export const token = document.querySelector<HTMLMetaElement>('meta[name=session-token]')?.content ?? ''

export class NeedsKey extends Error {}

async function call(method: 'GET' | 'PUT' | 'POST', route: string, body?: BodyInit, signal?: AbortSignal) {
  let res: Response
  try {
    res = await fetch(`/api/${route}`, { method, body, signal, headers: { 'x-session-token': token } })
  } catch {
    signal?.throwIfAborted()
    throw new Error('连不上本机服务，新的改动还没有保存。重新打开 start.bat，这一页会自动接着保存，不用刷新')
  }
  if (res.ok) return res
  if (res.status === 403) throw new Error('本机服务现在开着另一首歌，这一页的改动没有保存。刷新页面继续')
  // Files can be missing, but not whole functions: then the page is newer than the service that is still running.
  if (res.status === 404 && !route.includes('/')) throw new Error('软件更新过，要重新启动：关掉 start.bat 的黑色窗口，再双击 start.bat')
  const { error, needsKey } = await res.json().catch(() => ({ error: `本机服务出错（${res.status}），这一步没有保存` }))
  throw needsKey ? new NeedsKey(error) : new Error(error)
}

export const loadProject = async (): Promise<ProjectSnapshot> => (await call('GET', 'project')).json()
export const loadRender = async (id: string) =>
  new Uint8Array(await (await call('GET', `render/${encodeURIComponent(id)}`)).arrayBuffer())
export const loadAudio = async (name: string) =>
  new Uint8Array(await (await call('GET', `audio/${encodeURIComponent(name)}`)).arrayBuffer())
export const addAudio = (name: string, wav: Uint8Array<ArrayBuffer>) =>
  call('PUT', `audio/${encodeURIComponent(name)}`, wav)
export const saveSong = (song: Song) => call('PUT', 'song', JSON.stringify(song))
export const saveCode = (id: string, code: string) => call('PUT', `code/${encodeURIComponent(id)}`, code)
export const saveRender = (id: string, wav: Uint8Array<ArrayBuffer>) =>
  call('PUT', `render/${encodeURIComponent(id)}`, wav)
export const listSongs = async (): Promise<SongEntry[]> => (await call('GET', 'songs')).json()
export const newSong = (name: string) => call('POST', 'new-song', name)
export const openSong = (id: string) => call('POST', 'open-song', id)
export const hasAiKey = async (): Promise<boolean> => (await (await call('GET', 'ai-key')).json()).ready
export const saveAiKey = (key: string) => call('PUT', 'ai-key', key)
export const askAi = async (messages: Conversation, signal: AbortSignal): Promise<AiReply> =>
  (await call('POST', 'ai', JSON.stringify(messages), signal)).json()
