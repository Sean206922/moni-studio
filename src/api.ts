import type { AgentAnswer, AgentCall } from '../shared/agent'
import type { SongEntry } from '../server/library'
import type { ProjectSnapshot } from '../server/project'
import type { AgentId, AgentInfo, AgentReply, AgentRequest, AiReply, AiRequest, Needs, Progress } from '../shared/ai'
import type { ChatLine } from '../shared/chat'
import type { Choices, PageSettings } from '../shared/settings'
import type { Song } from '../shared/song'
import { fromFile, toFile } from './treatment'
import { t } from '../shared/text'

/** Differs from song to song. */
let token = document.querySelector<HTMLMetaElement>('meta[name=session-token]')?.content ?? ''

/** Calls back with the song that this page works on, now and whenever it goes on under another name or with a copy. */
export function onSong(tell: (token: string) => void) {
  tell(token)
  followers.push(tell)
}
const followers: ((token: string) => void)[] = []
let moved = new AbortController()

async function goOnWith(answer: Promise<Response>): Promise<{ name: string; canRename: boolean; place: string }> {
  const { token: next, ...song } = await (await answer).json()
  token = next
  moved.abort()
  moved = new AbortController()
  for (const tell of followers) tell(token)
  return song
}

/** A request cannot work before the person has done something. */
export class NotReady extends Error {
  constructor(
    message: string,
    readonly needs: Needs | 'forgotten',
  ) {
    super(message)
  }
}

async function call(method: 'GET' | 'PUT' | 'POST' | 'DELETE', route: string, body?: BodyInit, signal?: AbortSignal) {
  let res: Response
  try {
    res = await fetch(`/api/${route}`, { method, body, signal, headers: { 'x-session-token': token } })
  } catch {
    signal?.throwIfAborted()
    throw new Error(t('本机服务已断开，改动尚未保存。重新打开软件后继续'))
  }
  if (res.ok) return res
  if (res.status === 403) throw new Error(t('改动未保存：服务已打开另一首歌。请刷新页面'))
  // Files can be missing, but not whole functions: then the page is newer than the service that is still running.
  if (res.status === 404 && !route.includes('/')) throw new Error(t('软件已更新。请关闭后重新打开'))
  const { error, needs } = await res.json().catch(() => ({ error: t('服务出错（{0}），未保存', res.status) }))
  throw needs ? new NotReady(error, needs) : new Error(error)
}

export const loadProject = async (): Promise<ProjectSnapshot> => {
  const project: ProjectSnapshot = await (await call('GET', 'project')).json()
  return { ...project, song: fromFile(project.song) }
}
export const loadRender = async (id: string) =>
  new Uint8Array(await (await call('GET', `render/${encodeURIComponent(id)}`)).arrayBuffer())
export const loadAudio = async (name: string) =>
  new Uint8Array(await (await call('GET', `audio/${encodeURIComponent(name)}`)).arrayBuffer())
export const addAudio = (name: string, wav: Uint8Array<ArrayBuffer>) =>
  call('PUT', `audio/${encodeURIComponent(name)}`, wav)
export const saveSong = (song: Song) => call('PUT', 'song', JSON.stringify(toFile(song)))
export const saveCode = (id: string, code: string) => call('PUT', `code/${encodeURIComponent(id)}`, code)
export const saveRender = (id: string, wav: Uint8Array<ArrayBuffer>) =>
  call('PUT', `render/${encodeURIComponent(id)}`, wav)
export const listSongs = async (): Promise<SongEntry[]> => (await call('GET', 'songs')).json()
/** Without a place, a blank one in the usual folder. */
export const newSong = (wanted?: { name: string; folder: string }) => call('POST', 'new-song', wanted && JSON.stringify(wanted))
export const forgetSong = (id: string) => call('POST', 'forget-song', id)
export const loadSettings = async (): Promise<PageSettings> => (await call('GET', 'settings')).json()
export const saveSettings = async (choices: { [K in keyof Choices]: Choices[K] | null }): Promise<PageSettings> => (await call('PUT', 'settings', JSON.stringify(choices))).json()
/** Null if the person closed the window. */
export const pickFolder = async (from: string): Promise<string | null> => (await (await call('POST', 'pick-folder', from)).json()).folder
export const showFolder = () => call('POST', 'show-folder')
export const renameSong = (name: string) => goOnWith(call('POST', 'rename-song', name))
export const copySong = (name: string) => goOnWith(call('POST', 'copy-song', name))
export const loadChat = async (id: string): Promise<string> => (await (await call('GET', `chat/${id}`)).json()).text
export const addToChat = (id: string, lines: ChatLine[]) => call('POST', `chat/${id}`, JSON.stringify(lines))
export const removeChat = (id: string) => call('DELETE', `chat/${id}`)
export const openSong = (id: string) => call('POST', 'open-song', id)
export const hasAiKey = async (): Promise<boolean> => (await (await call('GET', 'ai-key')).json()).ready
export const saveAiKey = (key: string) => call('PUT', 'ai-key', key)
export const listAgents = async (): Promise<AgentInfo[]> => (await call('GET', 'agents')).json()
export const agentInfo = async (id: AgentId): Promise<AgentInfo> => (await call('GET', `agent/${id}`)).json()
export const signInTo = (id: AgentId) => call('POST', `agent-sign-in/${id}`)
export const askAi = (request: AiRequest, signal: AbortSignal, onProgress: (progress: Progress) => void) => ask<AiReply>('ai', request, signal, onProgress)
export const askAgent = (request: AgentRequest, signal: AbortSignal, onProgress: (progress: Progress) => void) => ask<AgentReply>('agent', request, signal, onProgress)

/** The answer is the last line. The lines before it say how it comes along. */
async function ask<T>(route: string, request: object, signal: AbortSignal, onProgress: (progress: Progress) => void): Promise<T> {
  const res = await call('POST', route, JSON.stringify(request), signal)
  const reader = res.body!.pipeThrough(new TextDecoderStream()).getReader()
  let rest = ''
  for (;;) {
    const { done, value } = await reader.read().catch((e) => {
      signal.throwIfAborted()
      throw new Error(t('本机服务已断开，请求没有完成'), { cause: e })
    })
    if (done) break
    const lines = (rest + value).split('\n')
    rest = lines.pop()!
    for (const line of lines) onProgress(JSON.parse(line))
  }
  if (!rest) throw new Error(t('本机服务已断开，请求没有完成'))
  const { done, error, needs } = JSON.parse(rest)
  if (done) return done
  throw needs ? new NotReady(error, needs) : new Error(error)
}
export const agentCommands = async (): Promise<Record<AgentId, string>> => (await call('GET', 'agent-commands')).json()
/** Waits a while for something to do. */
export async function nextAgentCall(signal: AbortSignal): Promise<(AgentCall & { id: string }) | null> {
  const { signal: away } = moved
  try {
    return await (await call('GET', 'agent-call', undefined, AbortSignal.any([signal, away]))).json()
  } catch (e) {
    if (away.aborted) return null
    throw e
  }
}
export const answerAgent = (id: string, answer: AgentAnswer) => call('POST', 'agent-answer', JSON.stringify({ id, ...answer }))
