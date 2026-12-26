import type { Progress } from '../shared/ai'

/** What matters here of the events of the Messages API. The agents pass them on. */
export type StreamEvent =
  | { type: 'message_start'; message: { model: string } }
  | { type: 'content_block_start'; content_block: { type: 'text' | 'thinking' } | { type: 'tool_use'; name: string } }
  | { type: 'content_block_delta'; delta: { type: 'text_delta'; text: string } | { type: 'signature_delta' } }
  | { type: 'message_stop' }

/** What an event means for somebody who waits. */
export function progressOf(event: StreamEvent): Progress | null {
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
