import type Anthropic from '@anthropic-ai/sdk'

/** What the page and the local service say to each other about the AI. */

export type Conversation = Anthropic.Beta.BetaMessageParam[]

export type ToolResult = Anthropic.Beta.BetaToolResultBlockParam

export type AiReply = Pick<Anthropic.Beta.BetaMessage, 'content' | 'stop_reason'>

/** What is missing before a request can work. */
export type Needs = 'key' | 'signed-out' | 'missing'

/** The Claude Code on this computer. */
export type CodeState = 'ready' | 'signed-out' | 'missing'

export interface CodeRequest {
  prompt: string
  /** Null for the one that the user has set in Claude Code. */
  model: ModelName | null
  /** From the last reply, to go on from there. */
  conversation: string | null
}

export interface CodeReply {
  text: string
  conversation: string
}

export interface AiRequest {
  messages: Conversation
  model: ModelName
}

/** The newest of each family. */
export const MODELS = ['opus', 'sonnet', 'haiku', 'fable'] as const
export type ModelName = (typeof MODELS)[number]
export const isModel = (name: unknown): name is ModelName => MODELS.includes(name as ModelName)

/** What reaches the page while it waits for an answer, one per line. */
export type Progress =
  | { model: string }
  | { now: 'thinking' | 'answering' | 'retrying' }
  | { now: 'calling'; tool: string }
  /** The next words of the answer. */
  | { text: string }
  /** Nothing new, only a sign of life. */
  | { now: null }
