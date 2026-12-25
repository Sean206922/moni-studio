import { version } from '../package.json'
import { McpServer } from '@modelcontextprotocol/server'
import { z } from 'zod'
import type { AgentAnswer } from '../shared/agent'
import { GUIDE } from './guide'

const track = z.string().describe('轨道的名字。同名的轨道写成 鼓:1、鼓:2')
const TOOLS = {
  get_song: {
    description: '读当前打开的歌：song.json、用户选中的地方、那里和同一时段的代码块。代码多的时候只列出代码块。有待决定的草稿时，也会说明。',
    inputSchema: z.object({}),
    annotations: { readOnlyHint: true },
  },
  read_block: {
    description: '读一个代码块的代码。名字在 song.json 的 blocks 里。',
    inputSchema: z.object({ id: z.string().describe('代码块的名字，例如 bass') }),
    annotations: { readOnlyHint: true },
  },
  draft_block: {
    description: '试渲染一个已有代码块的新代码，返回响度、峰值和没有声音的小节，或者报错。成功后作为草稿出现在软件里，由用户试听后决定。用到它的片段都会变。',
    inputSchema: z.object({ block: z.string().describe('代码块的名字，或者一份新片段草稿的名字'), code: z.string().describe('这一块的完整 Strudel 代码') }),
    annotations: { destructiveHint: false },
  },
  draft_clip: {
    description: '新写一个代码片段并试渲染。成功后作为草稿出现在时间线上，由用户试听后决定。没有这个名字的轨道时，会一起新建。',
    inputSchema: z.object({
      name: z.string().describe('短名字，用字母、数字和 -，例如 pad、riser、arp'),
      track,
      startBar: z.number().int().min(1).describe('从第几小节开始，从 1 数起'),
      bars: z.number().int().min(1).max(8).describe('代码块的长度，最长 8 小节'),
      code: z.string().describe('完整的 Strudel 代码'),
    }),
    annotations: { destructiveHint: false },
  },
  set_tempo: {
    description: '把整首歌的速度改成另一个 BPM，立刻生效，用户可以撤销。只在用户要求某个速度，或者要的风格明显需要时用，并且先改速度，再写草稿。有草稿待决定时不能改。',
    inputSchema: z.object({ bpm: z.number().min(20).max(400) }),
    annotations: { destructiveHint: false },
  },
  change_track: {
    description: '起草一条轨道或主输出的效果、侧链和自动化，由用户试听后决定。',
    inputSchema: z.object({
      track: z.string().describe('轨道的名字，主输出写 master'),
      code: z.string().describe('完整的一行，例如 track.hpf(200).lpf("5:400 9:12000")。没有任何处理时写 track'),
    }),
    annotations: { destructiveHint: false },
  },
  change_clip: {
    description: '起草一个片段的处理：增益、淡入淡出、倒放，以及音频片段的变调和变速，由用户试听后决定。',
    inputSchema: z.object({
      track,
      startBar: z.number().describe('片段的 startBar'),
      code: z.string().describe('完整的一行，例如 clip.gain(0.8).transpose(-2)。没有任何处理时写 clip'),
    }),
    annotations: { destructiveHint: false },
  },
}

/** What an agent can do with the open song. `ask` passes a call on to the page. */
export function agentTools(ask: (tool: string, input: Record<string, unknown>, client: string) => Promise<AgentAnswer>) {
  const server = new McpServer(
    { name: 'music-ide', version },
    { instructions: 'music-ide 是用户正在用的音乐制作软件。改歌、写新片段、调混音和自动化时用这里的工具。第一次使用时先调用 read_guide，里面有代码写法和合作方式。' },
  )
  server.registerTool('read_guide', { description: '代码写法、能用的音色和效果，以及怎么和用户合作。每次对话开始时读一遍。', inputSchema: z.object({}), annotations: { readOnlyHint: true } }, () => ({
    content: [{ type: 'text', text: GUIDE }],
  }))
  for (const [name, tool] of Object.entries(TOOLS))
    server.registerTool(name, { ...tool, inputSchema: tool.inputSchema as z.ZodObject }, async (input) => {
      const { title, name: client } = server.server.getClientVersion() ?? { name: 'MCP' }
      const { text, isError } = await ask(name, input as Record<string, unknown>, title ?? client)
      return { content: [{ type: 'text', text }], isError }
    })
  return server
}
