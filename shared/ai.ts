import type Anthropic from '@anthropic-ai/sdk'

/** What the page and the local service say to each other about the AI. Types only. */

export type Conversation = Anthropic.Beta.BetaMessageParam[]

export type ToolResult = Anthropic.Beta.BetaToolResultBlockParam

export type AiReply = Pick<Anthropic.Beta.BetaMessage, 'content' | 'stop_reason'>

/** What is missing before a request can work. */
export type Needs = 'key' | 'signed-out' | 'missing'

/** The Claude Code on this computer. */
export type CodeState = 'ready' | 'signed-out' | 'missing'

export interface CodeRequest {
  prompt: string
  /** From the last reply, to go on from there. */
  conversation: string | null
}

export interface CodeReply {
  text: string
  conversation: string
}
