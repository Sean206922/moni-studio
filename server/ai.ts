import Anthropic from '@anthropic-ai/sdk'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import path from 'node:path'
import type { AiReply, Conversation } from '../shared/ai'

/** The only file that knows which company's model is used. */
const MODEL = 'claude-opus-5-6'

const SYSTEM = `你在一个音乐制作软件里帮用户改歌。时间线上的每个音频块是一段 Strudel 代码渲染出来的声音。用户选中一块，说想要什么；你写这一块的新代码，用 try_draft 试渲染。用户会对比试听改前和改后，再决定要不要。你的草稿在用户接受之前不会写进工程。

这个软件和 Strudel 网页版不同的地方：
- 1 个 cycle 就是 1 小节，4/4 拍。速度由工程决定，代码里没有 setcps、setcpm、samples、slider，也不能联网。
- 一块长 bars 小节，只渲染第 1 到第 bars 个 cycle。块在时间线上拉长就会循环，最后一个音的尾巴会自然延续到下一遍里。
- 每块单独渲染，最后再相加，所以块和块不能互相影响。要让鼓压低贝斯（duckorbit），两者必须写在同一块。
- 代码可以是一个表达式，也可以是多行 \`$:\`。能用 @strudel/core、@strudel/mini、@strudel/tonal 里的函数，以及 superdough 的声音参数。
- 只有合成音色：sine、triangle、square、sawtooth、supersaw、pulse、sbd（合成底鼓）、bytebeat、white、pink、brown、crackle，以及 z_sine、z_triangle、z_square、z_sawtooth、z_tan、z_noise。没有 bd、sd、hh 这类采样；军鼓和镲用噪声加短 decay 做。

怎么改：
- 只改用户选中的这一块，留住用户没提到的部分，包括注释和写法。
- 用户的话有几种理解时，选最可能的一种直接做，并在回复里说你是怎么理解的。
- 和同一时段的其他块配合：调性、节奏、音区不要打架。
- try_draft 报错就改好再试。测量结果只能发现没声音、太响这类错误。你听不到声音，所以不要说它好听，也不要描述你听到了什么。
- 最后用一两句话告诉用户你改了什么，用用户的语言。不要贴代码，用户会看到代码差异。
- 用户只是提问时，直接回答，不用写草稿。`

const TOOLS: Anthropic.Beta.BetaTool[] = [
  {
    name: 'try_draft',
    description:
      '把选中那一块的新代码试渲染一遍，返回响度、峰值和没有声音的小节，或者报错。code 是这一块的完整代码，不是片段。最后一次成功的草稿会交给用户试听。每个请求最多试 4 次。',
    input_schema: {
      type: 'object',
      properties: { code: { type: 'string', description: '这一块的完整 Strudel 代码' } },
      required: ['code'],
      additionalProperties: false,
    },
  },
  {
    name: 'read_block',
    description: '读另一块的代码。块的名字在 song.json 的 blocks 里。同一时段的块已经随请求给出，不用再读。',
    input_schema: {
      type: 'object',
      properties: { id: { type: 'string', description: '块的名字，例如 bass' } },
      required: ['id'],
      additionalProperties: false,
    },
  },
]

export class AiError extends Error {
  constructor(
    message: string,
    readonly needsKey = false,
  ) {
    super(message)
  }
}

/** Keeps the key on this computer, outside every song folder. The page can set it but never read it. */
export class Ai {
  constructor(private readonly keyFile = path.join(homedir(), '.music-ide', 'claude-key')) {}

  async setKey(key: string) {
    await mkdir(path.dirname(this.keyFile), { recursive: true, mode: 0o700 })
    await writeFile(this.keyFile, key.trim(), { mode: 0o600 })
  }

  async reply(messages: Conversation, signal: AbortSignal): Promise<AiReply> {
    const apiKey = await readFile(this.keyFile, 'utf8').catch(() => '')
    try {
      // Without a key of our own, the SDK looks for ANTHROPIC_API_KEY or an `ant auth login`.
      const client = new Anthropic(apiKey ? { apiKey } : {})
      const { content, stop_reason } = await client.beta.messages
        .stream(
          {
            model: MODEL,
            max_tokens: 32_000,
            output_config: { effort: 'medium' },
            cache_control: { type: 'ephemeral' },
            betas: ['server-side-fallback-2026-07-01'],
            fallbacks: 'default',
            system: SYSTEM,
            tools: TOOLS,
            messages,
          },
          { signal },
        )
        .finalMessage()
      return { content, stop_reason }
    } catch (e) {
      throw explain(e)
    }
  }
}

function explain(e: unknown): unknown {
  if (e instanceof Anthropic.CredentialsError) return new AiError('还没有填 Claude 的密钥', true)
  if (e instanceof Anthropic.AuthenticationError) return new AiError('Claude 不认这个密钥，检查一下有没有复制全', true)
  if (e instanceof Anthropic.APIConnectionError) return new AiError('连不上 Claude 的服务器，检查一下网络')
  if (e instanceof Anthropic.RateLimitError) return new AiError('Claude 那边说请求太多了，等一会儿再试')
  if (e instanceof Anthropic.InternalServerError) return new AiError('Claude 现在太忙，等一会儿再试')
  if (e instanceof Anthropic.APIError) {
    const detail = (e.error as { error?: { message?: string } } | undefined)?.error?.message
    return new AiError(`Claude 没有接受这个请求：${detail ?? e.message}`)
  }
  return e
}
