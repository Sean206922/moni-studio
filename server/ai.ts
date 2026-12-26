import Anthropic from '@anthropic-ai/sdk'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import path from 'node:path'
import type { AiReply, AiRequest, Needs, Progress } from '../shared/ai'
import { CODE, TREATMENT, withWishes } from './guide'
import { progressOf } from './progress'
import { t } from '../shared/text'

const SYSTEM = `你在一个音乐制作软件里帮用户改歌。时间线上的每个音频块是一段 Strudel 代码渲染出来的声音。请求里有 <selected_block> 时，你改这一块；有好几个 <selected_block> 时，你一次改这一批；有 <new_clip> 时，你在那条轨道的那几个小节新写一块；有 <whole_song /> 时，用户没有选中任何地方，范围是整首歌。用户要的只是轨道或片段的处理时，不用写块。块的代码写好就用 try_draft 试渲染。用户会放进整首歌里对比试听，再决定要不要。你的草稿在用户接受之前不会写进工程。

${CODE}

怎么改：
- 只改 <selected_block>，留住用户没提到的部分，包括注释和写法。
- 用户指着几行代码时，改动集中在那几行。
- 用户说接着上一份草稿改时，<selected_block> 里就是那份草稿。
- 用户的话有几种理解时，选最可能的一种直接做。
- 和同一时段的其他块配合：调性、节奏、音区不要打架。
- 音量参考同一时段其他块的 loudness 和轨道的 volume：改写时和原来差不多响，铺底和点缀要明显比主角轻。
- try_draft 报错就改好再试。测量结果只能发现没声音、太响这类错误。你听不到声音，所以不要说它好听，也不要描述你听到了什么。
- 最后用一句话说改了什么，用用户的语言，写法像版本说明，例如“低通降到 600 Hz，去掉了反拍的镲”。不寒暄，不反问，不解释过程，不贴代码。
- 用户只是提问时，直接回答，不要写草稿，也不要改速度。

- 用户会用旋钮接着调。能写成一个数字的参数就写成一个数字，例如 .lpf(800)，不要写成算式。

${TREATMENT}

一次改好几块时：
- 每个要改的块各用一次 try_draft，用 block 说明是哪一块。不需要改的块不要动，也不要交草稿。
- 用户要的是同一个改动贯穿整条轨道，所以手法要一致，同时留住各块之间原有的差别，例如主歌轻、副歌重。
- 最后一句话里带上哪几块没有动。

范围是整首歌时：
- 歌里的代码在 <selected_block> 里。代码多的时候 <selected_blocks> 只列出名字，要改的块先用 read_block 读。只改用户说到的，别的不要动。改已有的块用 block 说明是哪一块。
- 也可以新写片段：try_draft 不写 block，写 name、track、startBar 和 bars。track 写已有轨道的名字，没有这个名字就会新建一条。同一个 name 再交一次，就换掉上一次的。
- 需要几层声音时，每一层各写一个片段，放在各自的轨道上。空歌也从这里开始。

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
        track: { type: 'string', description: '只在范围是整首歌、新写片段时填：轨道的名字' },
        startBar: { type: 'integer', description: '同上：从第几小节开始，从 1 数起' },
        bars: { type: 'integer', description: '同上：长度，1 到 8 小节' },
      },
      required: ['code'],
      additionalProperties: false,
    },
  },
  {
    name: 'set_tempo',
    description: '把整首歌的速度改成另一个 BPM，立刻生效，用户可以撤销。只在用户要求某个速度，或者要的风格明显需要时用，并且先改速度，再写草稿。有草稿待决定时不能改。',
    input_schema: { type: 'object', properties: { bpm: { type: 'number', description: '20 到 400' } }, required: ['bpm'], additionalProperties: false },
  },
  {
    name: 'change_track',
    description: '起草一条轨道或主输出的效果、侧链和自动化。写错会报错。改动和其他草稿一起交给用户试听。',
    input_schema: {
      type: 'object',
      properties: {
        track: { type: 'string', description: '轨道的名字，主输出写 master' },
        code: { type: 'string', description: '完整的一行，例如 track.hpf(200).lpf("5:400 9:12000")。没有任何处理时写 track' },
      },
      required: ['track', 'code'],
      additionalProperties: false,
    },
  },
  {
    name: 'change_clip',
    description: '起草一个片段的处理：增益、淡入淡出、倒放，以及音频片段的变调和变速。写错会报错。改动和其他草稿一起交给用户试听。',
    input_schema: {
      type: 'object',
      properties: {
        track: { type: 'string', description: '片段所在轨道的名字' },
        startBar: { type: 'number', description: '片段的 startBar' },
        code: { type: 'string', description: '完整的一行，例如 clip.gain(0.8).transpose(-2)。没有任何处理时写 clip' },
      },
      required: ['track', 'startBar', 'code'],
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
    /** `forgotten`: the conversation is gone, a new one can begin. */
    readonly needs?: Needs | 'forgotten',
  ) {
    super(message)
  }
}

/** Keeps the key on this computer, outside every song folder. The page can set it but never read it. */
export class Ai {
  constructor(
    private readonly keyFile = path.join(homedir(), '.music-ide', 'claude-key'),
    private readonly wishes: () => string | undefined = () => undefined,
  ) {}

  async setKey(key: string) {
    await mkdir(path.dirname(this.keyFile), { recursive: true, mode: 0o700 })
    await writeFile(this.keyFile, key.trim(), { mode: 0o600 })
  }

  /** Only a guess for the page: the SDK may find a sign-in elsewhere, so a request is always worth a try. */
  async hasKey() {
    const { ANTHROPIC_API_KEY, ANTHROPIC_AUTH_TOKEN } = process.env
    return Boolean(ANTHROPIC_API_KEY || ANTHROPIC_AUTH_TOKEN || (await readFile(this.keyFile, 'utf8').catch(() => '')))
  }

  async reply({ messages, model, effort }: AiRequest, signal: AbortSignal, report: (progress: Progress) => void = () => {}): Promise<AiReply> {
    const apiKey = await readFile(this.keyFile, 'utf8').catch(() => '')
    try {
      // Without a key of our own, the SDK looks for ANTHROPIC_API_KEY or an `ant auth login`.
      const client = new Anthropic(apiKey ? { apiKey } : {})
      const stream = client.beta.messages.stream(
        {
          model,
          max_tokens: 32_000,
          output_config: { effort },
          cache_control: { type: 'ephemeral' },
          // Haiku has none.
          ...(!model.includes('haiku') && { betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default' as const }),
          system: withWishes(SYSTEM, this.wishes()),
          tools: TOOLS,
          messages,
        },
        { signal },
      )
      stream.on('streamEvent', (event) => {
        const progress = progressOf(event)
        if (progress) report(progress)
      })
      const { content, stop_reason } = await stream.finalMessage()
      return { content, stop_reason }
    } catch (e) {
      throw explain(e)
    }
  }
}

function explain(e: unknown): unknown {
  if (e instanceof Anthropic.CredentialsError) return new AiError(t('未设置 Claude API 密钥'), 'key')
  if (e instanceof Anthropic.AuthenticationError) return new AiError(t('Claude API 密钥无效'), 'key')
  if (e instanceof Anthropic.APIConnectionError) return new AiError(t('无法连接 Claude，请检查网络'))
  if (e instanceof Anthropic.RateLimitError) return new AiError(t('请求过多，请稍后重试'))
  if (e instanceof Anthropic.InternalServerError) return new AiError(t('Claude 繁忙，请稍后重试'))
  if (e instanceof Anthropic.APIError) {
    const detail = (e.error as { error?: { message?: string } } | undefined)?.error?.message
    return new AiError(t('Claude 请求失败：{0}', detail ?? e.message))
  }
  return e
}
