import type { ProjectSnapshot } from '../server/project'
import type { AiReply, Conversation } from '../shared/ai'
import type { Song } from '../shared/song'

const token = document.querySelector<HTMLMetaElement>('meta[name=session-token]')?.content ?? ''

export class NeedsKey extends Error {}

async function call(method: 'GET' | 'PUT' | 'POST', route: string, body?: BodyInit, signal?: AbortSignal) {
  let res: Response
  try {
    res = await fetch(`/api/${route}`, { method, body, signal, headers: { 'x-session-token': token } })
  } catch {
    signal?.throwIfAborted()
    throw new Error('连不上本机小服务，看看它的窗口是不是关掉了')
  }
  if (res.ok) return res
  if (res.status === 403) throw new Error('小服务重启过，刷新一下页面')
  const { error, needsKey } = await res.json().catch(() => ({ error: `出错了（${res.status}）` }))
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
export const saveAiKey = (key: string) => call('PUT', 'ai-key', key)
export const askAi = async (messages: Conversation, signal: AbortSignal): Promise<AiReply> =>
  (await call('POST', 'ai', JSON.stringify(messages), signal)).json()
