import type { AiReply, Conversation, ToolResult } from '../shared/ai'
import { t } from '../shared/text'

/** For each block that the request is about. */
const MAX_DRAFTS = 4
const MAX_TURNS = 10

/** What the AI can do. It has no way to write to the song. */
export interface Abilities {
  readBlock(id: string): string
  /** Renders a draft and describes the result. Throws the message the AI needs to fix its code. */
  tryDraft(code: string, about: { name?: string; block?: string; track?: string; startBar?: number; bars?: number }): Promise<string>
  /** Drafts new effects and automation of a track or the master, or a new treatment of the clip that begins at a bar. */
  treat(code: string, track: string, startBar?: number): string
  /** Changes the tempo of the song at once. */
  setTempo(bpm: number): string
}

/** The conversation with the AI. Messages are only ever added at the end, because its thinking is tied to them. */
export class Assistant {
  constructor(
    private readonly send: (messages: Conversation, signal: AbortSignal) => Promise<AiReply>,
    readonly messages: Conversation = [],
  ) {}

  /** Returns what the AI says to the user. After a failure the conversation is as it was before. */
  async ask(request: string, abilities: Abilities, signal: AbortSignal, blocks = 1): Promise<string> {
    const before = this.messages.length
    let drafts = 0
    const run = async (name: string, input: unknown) => {
      const { id, code, name: wanted, block, track, startBar, bars } = input as Record<string, unknown>
      if (name === 'read_block' && typeof id === 'string') return abilities.readBlock(id)
      if (name === 'set_tempo' && typeof input === 'object') return abilities.setTempo(Number((input as { bpm: unknown }).bpm))
      if (name === 'change_track' && typeof code === 'string' && typeof track === 'string') return abilities.treat(code, track)
      if (name === 'change_clip' && typeof code === 'string' && typeof track === 'string' && typeof startBar === 'number') return abilities.treat(code, track, startBar)
      if (name !== 'try_draft' || typeof code !== 'string') throw new Error('没有这个工具，或者参数不对')
      if (++drafts > MAX_DRAFTS * blocks) throw new Error(`这个请求的 ${MAX_DRAFTS * blocks} 次试渲染已经用完。不要再试了，告诉用户卡在哪里。`)
      const word = (value: unknown) => (typeof value === 'string' ? value : undefined)
      return abilities.tryDraft(code, {
        name: word(wanted),
        block: word(block),
        ...(typeof track === 'string' && { track, startBar: Number(startBar), bars: Number(bars) }),
      })
    }

    try {
      this.messages.push({ role: 'user', content: request })
      for (let turn = 0; turn < MAX_TURNS * blocks; turn++) {
        const { content, stop_reason } = await this.send(this.messages, signal)
        const calls = content.filter((block) => block.type === 'tool_use')
        if (stop_reason === 'refusal') throw new Error(t('Claude 拒绝了这个请求'))
        if (stop_reason === 'max_tokens') throw new Error(t('回复过长，未完成。请缩小范围重试'))
        if (stop_reason !== (calls.length > 0 ? 'tool_use' : 'end_turn')) throw new Error(t('Claude 中断（{0}），请重试', stop_reason))
        this.messages.push({ role: 'assistant', content })
        if (calls.length === 0) return content.flatMap((block) => (block.type === 'text' ? [block.text] : [])).join('\n').trim()

        const results: ToolResult[] = []
        for (const { id, name, input } of calls) {
          const result = await run(name, input).then(
            (text) => ({ content: text }),
            (e: Error) => ({ content: e.message, is_error: true }),
          )
          signal.throwIfAborted()
          results.push({ type: 'tool_result', tool_use_id: id, ...result })
        }
        this.messages.push({ role: 'user', content: results })
      }
      throw new Error(t('尝试次数过多，已停止'))
    } catch (e) {
      this.messages.length = before
      throw e
    }
  }
}
