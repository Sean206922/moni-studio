import Anthropic from '@anthropic-ai/sdk'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import path from 'node:path'
import type { AiReply, Conversation } from '../shared/ai'

/** The only file that knows which company's model is used. */
const MODEL = 'claude-opus-5-6'

const SYSTEM = `你在一个音乐制作软件里帮用户改歌。时间线上的每个音频块是一段 Strudel 代码渲染出来的声音。请求里有 <selected_block> 时，你改这一块；有好几个 <selected_block> 时，你一次改这一批；有 <new_clip> 时，你在那条轨道的那几个小节新写一块。写好就用 try_draft 试渲染。用户会放进整首歌里对比试听，再决定要不要。你的草稿在用户接受之前不会写进工程。

这个软件和 Strudel 网页版不同的地方：
- 1 个 cycle 就是 1 小节，4/4 拍。速度由工程决定，代码里没有 setcps、setcpm、samples、slider，也不能联网。
- 一块长 bars 小节，只渲染第 1 到第 bars 个 cycle。块在时间线上拉长就会循环，最后一个音的尾巴会自然延续到下一遍里。
- 每块单独渲染，最后再相加，所以块和块不能互相影响。要让鼓压低贝斯（duckorbit），两者必须写在同一块。
- 代码可以是一个表达式，也可以是多行 \`$:\`。能用 @strudel/core、@strudel/mini、@strudel/tonal 里的函数，以及 superdough 的声音参数。
- 只有合成音色：sine、triangle、square、sawtooth、supersaw、pulse、sbd（合成底鼓）、bytebeat、white、pink、brown、crackle，以及 z_sine、z_triangle、z_square、z_sawtooth、z_tan、z_noise。没有 bd、sd、hh 这类采样；军鼓和镲用噪声加短 decay 做。

怎么改：
- 只改 <selected_block>，留住用户没提到的部分，包括注释和写法。
- 用户指着几行代码时，改动集中在那几行。
- 用户说接着上一份草稿改时，<selected_block> 里就是那份草稿。
- 用户的话有几种理解时，选最可能的一种直接做，并在回复里说你是怎么理解的。
- 和同一时段的其他块配合：调性、节奏、音区不要打架。
- 音量参考同一时段其他块的 loudness 和轨道的 volume：改写时和原来差不多响，铺底和点缀要明显比主角轻。
- try_draft 报错就改好再试。测量结果只能发现没声音、太响这类错误。你听不到声音，所以不要说它好听，也不要描述你听到了什么。
- 最后用一两句话告诉用户你改了什么，用用户的语言。不要贴代码，用户会看到代码差异。
- 用户只是提问时，直接回答，不用写草稿。

- 用户会用旋钮接着调。能写成一个数字的参数就写成一个数字，例如 .lpf(800)，不要写成算式。
- 轨道的 fx 是加在整条轨道上的效果，例如 track.hpf(200).room(0.3)，你改不了它，但是要把它算进去。

一次改好几块时：
- 每个要改的块各用一次 try_draft，用 block 说明是哪一块。不需要改的块不要动，也不要交草稿。
- 用户要的是同一个改动贯穿整条轨道，所以手法要一致，同时留住各块之间原有的差别，例如主歌轻、副歌重。
- 最后说清楚改了哪几块，哪几块没有动、为什么。

新写一块时：
- 先看同一时段其他块的和弦、节奏和音区，写出它们缺的那一部分，不要重复它们。
- 长度就是 <new_clip> 的 bars。它会接在前后的片段之间，开头和结尾要衔接得上。
- 在 try_draft 里用 name 给它起一个短名字，例如 pad、riser、arp。`

const TOOLS: Anthropic.Beta.BetaTool[] = [
  {
    name: 'try_draft',
    description:
      '把这一块的新代码试渲染一遍，返回响度、峰值和没有声音的小节，或者报错。code 是这一块的完整代码，不是片段。最后一次成功的草稿会交给用户试听。平均每一块最多试 4 次。',
    input_schema: {
      type: 'object',
      properties: {
        code: { type: 'string', description: '这一块的完整 Strudel 代码' },
        block: { type: 'string', description: '有好几个 <selected_block> 时，这是哪一块的代码。写它的 id' },
        name: { type: 'string', description: '新写一块时给它的短名字，用字母、数字和 -。改已有的块时不用填' },
      },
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

  /** Only a guess for the page: the SDK may find a sign-in elsewhere, so a request is always worth a try. */
  async hasKey() {
    const { ANTHROPIC_API_KEY, ANTHROPIC_AUTH_TOKEN } = process.env
    return Boolean(ANTHROPIC_API_KEY || ANTHROPIC_AUTH_TOKEN || (await readFile(this.keyFile, 'utf8').catch(() => '')))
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
