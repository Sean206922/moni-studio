import type { Outcome as Decision } from '../shared/chat'
import { blockIdOf, type Song } from '../shared/song'
import type { Measurement } from './loudness'
import { toFile } from './treatment'

/** Beyond what the user can decide, drafts can still be open. */
type Outcome = Decision | '没有接受，要求接着这份草稿改' | '还没有决定，草稿已经算在下面的内容里'

/** How much code goes along unasked, in characters. The rest is only listed, and can be read. */
const MAX_CODE = 6000

/** Numbers that catch mistakes. They say nothing about whether it sounds good. */
export function report({ lufs, peakDb, silentBars }: Measurement) {
  const silence = silentBars.length > 0 ? `第 ${silentBars.join('、')} 小节没有声音` : '每个小节都有声音'
  return `响度 ${lufs.toFixed(1)} LUFS，峰值 ${peakDb.toFixed(1)} dBFS，${silence}。`
}

interface Situation {
  song: Song
  /** Names of the audio that code can use. */
  audio: string[]
  /** Nothing is selected: the request is about all of it. */
  isSong?: boolean
  /** The bars that the request is about. */
  startBar: number
  bars: number
  /** The code to change. Without any, a new clip is wanted. */
  blocks: { id: string; bars: number; code: string; error?: string; like?: Measurement; lines?: Lines }[]
  /** Set for a new clip: the name of its track, or null for a new track. */
  track?: string | null
  /** The user selected the track, not a place on it. */
  isTrack?: boolean
  codeOf: (id: string) => string
  loudnessOf: (id: string) => number | undefined
  lastOutcome: Outcome | null
  /** Left out for an agent that hears from the user elsewhere. */
  request?: string
}

/** Lines that the user points at, counted from 1. */
export interface Lines {
  from: number
  to: number
}

/** Everything the AI gets to see with a request. */
export function brief({ song, audio, isSong, startBar, bars, blocks, track, isTrack, codeOf, loudnessOf, lastOutcome, request }: Situation): string {
  const end = startBar + bars
  const sameTime = song.tracks
    .flatMap((t) => t.clips)
    .filter((clip) => clip.startBar < end && startBar < clip.startBar + clip.bars)
    .map((clip) => blockIdOf(clip.src))
  const others = [...new Set(sameTime)].filter((id) => id !== null && !blocks.some((block) => block.id === id)) as string[]
  const loud = (id: string) => {
    const lufs = loudnessOf(id)
    return lufs === undefined || lufs === -Infinity ? '' : ` loudness="${lufs.toFixed(1)} LUFS"`
  }
  const fits = (codes: string[]) => codes.reduce((sum, code) => sum + code.length, 0) <= MAX_CODE
  const isShown = fits(blocks.map(({ code }) => code))
  const areOthersShown = fits(others.map(codeOf))
  // The ids and colors only matter to the program.
  const forReading = (key: string, value: unknown) => (key === 'id' || key === 'color' ? undefined : value)
  return [
    lastOutcome && `上一份草稿，用户${lastOutcome}。`,
    `<song.json>\n${JSON.stringify(toFile(song), forReading)}\n</song.json>`,
    audio.length > 0 && `<audio>${audio.join('、')}</audio>`,
    isSong && '<whole_song />',
    ...(areOthersShown ? others.map((id) => `<block id="${id}" note="同一时段"${loud(id)}>\n${codeOf(id)}\n</block>`) : [`<blocks note="同一时段，代码用 read_block 读">\n${others.map((id) => `<block id="${id}"${loud(id)} />`).join('\n')}\n</blocks>`]),
    !isShown && `<selected_blocks note="代码用 read_block 读">\n${blocks.map(({ id, bars, error }) => `<block id="${id}" bars="${bars}"${loud(id)}${error ? ` error="${error}"` : ''} />`).join('\n')}\n</selected_blocks>`,
    blocks.length === 0 && isTrack && `<selected_track name="${track}" />\n用户选中的是整条轨道。改它的效果用 change_track，需要新片段时才用 try_draft，放在下面这个位置。`,
    blocks.length === 0 && track !== undefined && `<new_clip track="${track ?? '新轨道'}" startBar="${startBar}" bars="${bars}" />`,
    ...blocks.flatMap(({ id, bars, code, lines, like, error }) => [
      isShown && `<selected_block id="${id}" bars="${bars}">\n${code}\n</selected_block>`,
      lines && `用户指着第 ${lines.from} 到 ${lines.to} 行：\n${code.split('\n').slice(lines.from - 1, lines.to).join('\n')}`,
      isShown && like && `这一块现在的声音：${report(like)}`,
      isShown && error && `这一块现在渲染报错：${error}`,
    ]),
    request !== undefined && `<request>\n${request}\n</request>`,
  ]
    .filter(Boolean)
    .join('\n\n')
}
