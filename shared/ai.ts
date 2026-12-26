import type Anthropic from '@anthropic-ai/sdk'

/** What the page and the local service say to each other about the AI. */

export type Conversation = Anthropic.Beta.BetaMessageParam[]

export type ToolResult = Anthropic.Beta.BetaToolResultBlockParam

export type AiReply = Pick<Anthropic.Beta.BetaMessage, 'content' | 'stop_reason'>

/** What is missing before a request can work. */
export type Needs = 'key' | 'signed-out' | 'missing'

/** The coding agents that can work in the panel. The first is the default. */
export const AGENTS = ['claude-code', 'codex', 'grok'] as const
export type AgentId = (typeof AGENTS)[number]
export const isAgent = (name: unknown): name is AgentId => AGENTS.includes(name as AgentId)
export type AgentState = 'ready' | 'signed-out' | 'missing'

export interface ModelInfo {
  id: string
  name: string
}

/** A coding agent on this computer. */
export interface AgentInfo {
  id: AgentId
  name: string
  state: AgentState
  /** The first is the default. */
  models: ModelInfo[]
}

export interface AgentRequest {
  agent: AgentId
  prompt: string
  model: string
  effort: Effort
  /** From the last reply, to go on from there. */
  conversation: string | null
  /** Leaves that one as it is and goes on with a copy. */
  isCopy?: boolean
}

export interface AgentReply {
  text: string
  conversation: string
}

export interface AiRequest {
  messages: Conversation
  model: ModelName
  effort: Effort
}

/** The first is the default. With exact versions, so that everybody knows what answers. */
export const MODELS = ['claude-opus-5-6', 'claude-sonnet-5-6', 'claude-haiku-5-5', 'claude-fable-5-2'] as const
export type ModelName = (typeof MODELS)[number]
/** How much it thinks. More takes longer and uses more of the plan. */
export const EFFORTS = ['low', 'medium', 'high'] as const
export type Effort = (typeof EFFORTS)[number]
export const isEffort = (name: unknown): name is Effort => EFFORTS.includes(name as Effort)
export const isModel = (name: unknown): name is ModelName => MODELS.includes(name as ModelName)

/** `claude-sonnet-5-6` as people say it. */
export function nameOfClaude(id: string) {
  const [, family = '', version = ''] = /^claude-([a-z]+)-(\d+(?:-\d)?)(?!\d)/.exec(id) ?? []
  return family ? `${family[0]!.toUpperCase()}${family.slice(1)} ${version.replace('-', '.')}` : id
}

/** What reaches the page while it waits for an answer, one per line. */
export type Progress =
  | { model: string }
  /** Known before the answer, so that a request that was stopped is remembered as well. */
  | { conversation: string }
  | { now: 'thinking' | 'answering' | 'retrying' }
  | { now: 'calling'; tool: string }
  /** The next words of the answer. */
  | { text: string }
  /** Nothing new, only a sign of life. */
  | { now: null }
