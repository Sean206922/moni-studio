import type Anthropic from '@anthropic-ai/sdk'
import type { Progress } from '../shared/ai'

/** What an event of the Messages API means for somebody who waits. Claude Code passes on the same events. */
export function progressOf(event: Anthropic.Beta.BetaRawMessageStreamEvent): Progress | null {
  if (event.type === 'message_start') return { model: event.message.model }
  if (event.type === 'content_block_start') {
    const block = event.content_block
    if (block.type === 'text') return { now: 'answering' }
    if (block.type === 'tool_use') return { now: 'calling', tool: block.name.replace(/^mcp__.+?__/, '') }
    return { now: 'thinking' }
  }
  if (event.type === 'content_block_delta' && event.delta.type === 'text_delta') return { text: event.delta.text }
  return null
}
