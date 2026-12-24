import type Anthropic from '@anthropic-ai/sdk'

/** What the page and the local service say to each other about the AI. Types only. */

export type Conversation = Anthropic.Beta.BetaMessageParam[]

export type ToolResult = Anthropic.Beta.BetaToolResultBlockParam

export type AiReply = Pick<Anthropic.Beta.BetaMessage, 'content' | 'stop_reason'>
