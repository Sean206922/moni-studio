import { mkdtemp, readFile, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { Ai } from '../server/ai'
import type { AiReply, Conversation } from '../shared/ai'
import type { Song } from '../shared/song'
import { Assistant } from '../src/assistant'
import { brief } from '../src/brief'
import { loudness, measure } from '../src/loudness'

const text = (words: string) => ({ content: [{ type: 'text', text: words }], stop_reason: 'end_turn' }) as unknown as AiReply
const call = (name: string, input: unknown) =>
  ({ content: [{ type: 'thinking', thinking: '', signature: 's' }, { type: 'tool_use', id: 't', name, input }], stop_reason: 'tool_use' }) as unknown as AiReply
const never = new AbortController().signal

/** Answers with the given replies in turn and keeps what it was sent. */
function script(...replies: AiReply[]) {
  const sent: Conversation[] = []
  const assistant = new Assistant(async (messages) => {
    sent.push(structuredClone(messages))
    return replies.shift()!
  })
  return { assistant, sent }
}
const abilities = () => ({
  readBlock: vi.fn((id: string) => `code of ${id}`),
  tryDraft: vi.fn(async (code: string) => {
    if (code.includes('bad')) throw new Error('语法有误')
    return '渲染成功'
  }),
  treat: vi.fn(() => '已加入草稿'),
  setTempo: vi.fn(() => '速度已改为 132 BPM'),
})

describe('conversation', () => {
  it('lets the AI fix a broken draft, and only ever adds to the conversation', async () => {
    const { assistant, sent } = script(call('try_draft', { code: 'bad' }), call('try_draft', { code: 'good', name: 'pad' }), text('改好了'), text('不客气'))
    const can = abilities()
    expect(await assistant.ask('亮一点', can, never)).toBe('改好了')
    expect(can.tryDraft.mock.calls).toEqual([['bad', {}], ['good', { name: 'pad' }]])
    expect(sent[1]!.at(-1)).toEqual({ role: 'user', content: [{ type: 'tool_result', tool_use_id: 't', content: '语法有误', is_error: true }] })
    await assistant.ask('谢谢', can, never)
    for (const [i, messages] of sent.slice(1).entries()) expect(messages.slice(0, sent[i]!.length)).toEqual(sent[i])
    expect(sent[3]).toHaveLength(7)
  })

  it('stops rendering after four drafts', async () => {
    const { assistant, sent } = script(...Array.from({ length: 5 }, () => call('try_draft', { code: 'bad' })), text('不行'))
    const can = abilities()
    await assistant.ask('x', can, never)
    expect(can.tryDraft).toHaveBeenCalledTimes(4)
    expect(JSON.stringify(sent[5]!.at(-1))).toContain('已经用完')
  })

  it('forgets a request that failed or was cut off, and runs none of its drafts', async () => {
    const cut = { ...call('try_draft', { code: 'half' }), stop_reason: 'max_tokens' } as AiReply
    const { assistant, sent } = script(cut, text('好'))
    const can = abilities()
    await expect(assistant.ask('one', can, never)).rejects.toThrow('未完成')
    expect(can.tryDraft).not.toHaveBeenCalled()
    await assistant.ask('two', can, never)
    expect(sent[1]).toEqual([{ role: 'user', content: 'two' }])
  })

  it('stops when the user says stop', async () => {
    const stop = new AbortController()
    const { assistant } = script(call('try_draft', { code: 'x' }), text('never'))
    const can = { ...abilities(), tryDraft: async () => (stop.abort(), 'late') }
    await expect(assistant.ask('x', can, stop.signal)).rejects.toThrow()
  })
})

it('tells the AI about the selected block and what plays at the same time', () => {
  const clip = (id: string, startBar: number, bars: number) => ({ id: `clip-${id}`, src: `blocks/${id}.js`, startBar, bars })
  const track = { id: 'track', name: 't', volume: 1, pan: 0, mute: false, solo: false }
  const song: Song = {
    version: 1,
    bpm: 120,
    blocks: { lead: { bars: 4 }, bass: { bars: 4 }, outro: { bars: 4 } },
    tracks: [
      { ...track, clips: [clip('lead', 5, 4), clip('outro', 9, 4)] },
      { ...track, clips: [clip('bass', 1, 16), { id: 'v', src: 'audio/v.wav', startBar: 5, bars: 2 }] },
    ],
  }
  const situation = { song, audio: [], startBar: 5, bars: 4, codeOf: (id: string) => `code of ${id}`, loudnessOf: () => -20 }
  const block = { id: 'lead', bars: 4, code: 'LEAD', like: { lufs: -18.04, peakDb: -3, silentBars: [2] } }
  const said = brief({ ...situation, blocks: [block], lastOutcome: '拒绝了', request: '亮一点' })
  expect(said).toContain('<selected_block id="lead" bars="4">\nLEAD\n</selected_block>')
  expect(said).toContain('code of bass')
  expect(said).not.toContain('code of outro')
  expect(said).toContain('响度 -18.0 LUFS，峰值 -3.0 dBFS，第 2 小节没有声音')
  expect(said).toContain('上一份草稿，用户拒绝了')
  expect(said).toContain('loudness="-20.0 LUFS"')
  expect(said).not.toContain('clip-lead')

  const lines = brief({ ...situation, blocks: [{ ...block, code: 'a\nb\nc', lines: { from: 2, to: 3 } }], lastOutcome: null, request: 'x' })
  expect(lines).toContain('第 2 到 3 行：\nb\nc')
  const fresh = brief({ ...situation, blocks: [], track: '铺底', lastOutcome: null, request: '来点铺底' })
  expect(fresh).toContain('<new_clip track="铺底" startBar="5" bars="4" />')
  expect(fresh).toContain('code of lead')
  expect(fresh).not.toContain('selected_block')
})

describe('loudness', () => {
  const sine = (seconds: number, db: number, rate = 44100) =>
    Float32Array.from({ length: seconds * rate }, (_, i) => 10 ** (db / 20) * Math.sin((2 * Math.PI * 997 * i) / rate))

  it('matches the reference values of the standard', () => {
    // BS.1770-4: a full scale 997 Hz sine in one channel reads -3.01.
    expect(loudness([sine(3, 0)], 44100)).toBeCloseTo(-3.01, 1)
    expect(loudness([sine(3, 0, 48000)], 48000)).toBeCloseTo(-3.01, 1)
    // EBU Tech 3341, case 1.
    expect(loudness([sine(5, -23), sine(5, -23)], 44100)).toBeCloseTo(-23, 1)
  })

  it('does not count pauses', () => {
    const paused = new Float32Array(44100 * 10)
    paused.set(sine(5, -23))
    expect(loudness([paused, paused], 44100)).toBeCloseTo(-23, 0)
    expect(loudness([new Float32Array(44100)], 44100)).toBe(-Infinity)
  })

  it('finds bars without sound', () => {
    const data = new Float32Array(44100 * 4)
    data.set(sine(1, -6), 44100)
    const { silentBars, peakDb } = measure([data], 44100, 4, 1)
    expect(silentBars).toEqual([1, 3, 4])
    expect(peakDb).toBeCloseTo(-6, 1)
  })
})

it('keeps the key in a file only the user can read', async () => {
  const file = path.join(await mkdtemp(path.join(tmpdir(), 'music-ide-key-')), 'deep', 'key')
  await new Ai(file).setKey(' sk-ant-x\n')
  expect(await readFile(file, 'utf8')).toBe('sk-ant-x')
  if (process.platform !== 'win32') expect((await stat(file)).mode & 0o777).toBe(0o600)
})
