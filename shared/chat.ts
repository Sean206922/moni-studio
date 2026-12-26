import type { AgentId, Conversation } from './ai'
import { t } from './text'

/**
 * A conversation with the agent is a file in the folder of its song, so it stays with the song wherever that goes.
 * Every line is one thing that happened. Lines are only ever added, and reading them again gives the state.
 */

/** New code of a track, the master or a clip. */
export interface Edit {
  /** The id of a track or a clip. */
  id: string
  kind: 'track' | 'master' | 'clip'
  title: string
  before: string
  after: string
}

/** Where a draft goes. */
export type Spot =
  /** The block changes wherever it is used. `clip` is the one that stays selected. */
  | { kind: 'block'; clip?: string }
  /** One clip gets a block of its own. */
  | { kind: 'copy'; clip: string; src: string }
  /** A clip that does not exist yet, on a track that is there or on a new one. */
  | { kind: 'new'; clip: string; track: { id: string; name?: string; isNew: boolean }; startBar: number; bars: number }

/** One block that a request can change, or the new clip it is for. */
export interface Piece {
  /** The block whose code changes or is copied. Null for a new clip. */
  origin: string | null
  before: string | null
  /** The length of the block. */
  bars: number
  /** Set when the draft becomes a block of its own. */
  isNew: boolean
  spot: Spot
}

/** A finished request, to look up later. */
export interface Run {
  did: string[]
  seconds: number
  model: string | null
}

export interface Entry {
  from: 'user' | 'ai' | 'error'
  text: string
  /** On a request: what it was about. */
  title?: string
  /** On the end of a request: how it went. */
  run?: Run
  /** Set once a draft was accepted, so that it can be taken back. */
  accepted?: { codes: { id: string; before: string | null; after: string }[]; edits: Edit[]; clips: string[] }
}

/** What the user decided so far about one lot of drafts, by their ids. */
export interface Verdict {
  accepted: string[]
  rejected: string[]
}

/** In words, for the agent. */
export function outcomeOf({ accepted, rejected }: Verdict): string {
  if (accepted.length === 0) return '拒绝了'
  if (rejected.length === 0) return '接受了'
  return `接受了 ${accepted.join('、')}，拒绝了 ${rejected.join('、')}`
}

export interface SavedDraft {
  id: string
  piece: Piece
  code: string
}

/** `n` counts the lines of a page, because one that was sent twice may be there twice. */
export type ChatLine = { n?: number } & (
  | { type: 'chat'; version: 1; created: number }
  | { type: 'title'; title: string }
  | { type: 'entry'; entry: Entry }
  /** The last request was not sent after all. */
  | { type: 'unsaid' }
  /** What the coding agent calls this conversation. */
  | { type: 'agent'; agent: AgentId; conversation: string }
  /** The same from before 1.10, when there was only Claude Code. */
  | { type: 'claude'; conversation: string }
  /** The song was copied. From here on, the two go their own ways. */
  | { type: 'copied' }
  /** What was said to the API and back. */
  | { type: 'messages'; messages: Conversation }
  | { type: 'draft'; draft: SavedDraft }
  | { type: 'edit'; edit: Edit }
  /** These are decided, and the others still wait. The words are for the agent. */
  | { type: 'dropped'; ids: string[]; verdict: Verdict }
  /** All drafts are done with. Null when they no longer fitted. */
  | { type: 'decided'; outcome: string | null }
)

export interface ChatInfo {
  id: string
  title: string
  /** When something was last said, in milliseconds. */
  changed: number
}

export interface Chat {
  title: string
  log: Entry[]
  /** Who answered last, and what it calls the conversation. */
  agent: AgentId | null
  conversation: string | null
  /** The agent has to go on with a copy of the conversation. */
  isCopy: boolean
  messages: Conversation
  drafts: SavedDraft[]
  edits: Edit[]
  /** What the agent has not heard of yet. */
  outcome: string | null
  /** What is decided of the drafts that wait. */
  verdict: Verdict
  /** The number of the last line. */
  n: number
}

const MAX_TITLE = 40
export const newChat = () => t('新对话')

export function readChat(text: string): Chat {
  const chat: Chat = { title: '', log: [], agent: null, conversation: null, isCopy: false, messages: [], drafts: [], edits: [], outcome: null, verdict: { accepted: [], rejected: [] }, n: 0 }
  for (const row of text.split('\n')) {
    const line = parse(row)
    if (!line || (line.n !== undefined && line.n <= chat.n)) continue
    chat.n = line.n ?? chat.n
    apply(chat, line)
  }
  chat.title ||= titleFrom(chat.log)
  return chat
}

/** The first request says what it is about. */
export function titleFrom(log: Entry[]): string {
  const text = log.find(({ from }) => from === 'user')?.text.trim().replace(/\s+/g, ' ') ?? newChat()
  return text.length > MAX_TITLE ? `${text.slice(0, MAX_TITLE)}…` : text
}

function apply(chat: Chat, line: ChatLine) {
  const put = <T extends { id: string }>(list: T[], one: T) => {
    const at = list.findIndex(({ id }) => id === one.id)
    list.splice(at < 0 ? list.length : at, 1, one)
  }
  if (line.type === 'title') chat.title = line.title
  else if (line.type === 'entry') {
    chat.log.push(line.entry)
    if (line.entry.from === 'ai' && line.entry.run) chat.outcome = null
  } else if (line.type === 'unsaid') chat.log.pop()
  else if (line.type === 'agent') Object.assign(chat, { agent: line.agent, conversation: line.conversation, isCopy: false })
  else if (line.type === 'claude') Object.assign(chat, { agent: 'claude-code', conversation: line.conversation, isCopy: false })
  else if (line.type === 'copied') chat.isCopy = chat.conversation !== null
  else if (line.type === 'messages') chat.messages.push(...line.messages)
  else if (line.type === 'draft') put(chat.drafts, line.draft)
  else if (line.type === 'edit') put(chat.edits, line.edit)
  else if (line.type === 'dropped') {
    chat.verdict = line.verdict
    chat.drafts = chat.drafts.filter(({ id }) => !line.ids.includes(id))
    chat.edits = chat.edits.filter(({ id }) => !line.ids.includes(id))
  } else if (line.type === 'decided') Object.assign(chat, { drafts: [], edits: [], outcome: line.outcome, verdict: { accepted: [], rejected: [] } })
}

/** The last line is cut off if the computer went down while it was written. */
function parse(row: string): ChatLine | null {
  if (!row.trim()) return null
  try {
    return JSON.parse(row)
  } catch {
    return null
  }
}
