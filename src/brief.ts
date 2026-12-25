import { blockIdOf, type Song } from '../shared/song'
import type { Measurement } from './loudness'

export type Outcome = '接受了' | '拒绝了' | '没有接受，要求接着这份草稿改'

/** Numbers that catch mistakes. They say nothing about whether it sounds good. */
export function report({ lufs, peakDb, silentBars }: Measurement) {
  const silence = silentBars.length > 0 ? `第 ${silentBars.join('、')} 小节没有声音` : '每个小节都有声音'
  return `响度 ${lufs.toFixed(1)} LUFS，峰值 ${peakDb.toFixed(1)} dBFS，${silence}。`
}

interface Situation {
  song: Song
  /** The bars that the request is about. */
  startBar: number
  bars: number
  /** The code to change. Without it, a new clip is wanted. */
  block?: { id: string; bars: number; code: string; error?: string; like?: Measurement; lines?: Lines }
  /** Set for a new clip: the name of its track, or null for a new track. */
  track?: string | null
  codeOf: (id: string) => string
  loudnessOf: (id: string) => number | undefined
  lastOutcome: Outcome | null
  request: string
}

/** Lines that the user points at, counted from 1. */
export interface Lines {
  from: number
  to: number
}

/** Everything the AI gets to see with a request. */
export function brief({ song, startBar, bars, block, track, codeOf, loudnessOf, lastOutcome, request }: Situation): string {
  const end = startBar + bars
  const sameTime = song.tracks
    .flatMap((t) => t.clips)
    .filter((clip) => clip.startBar < end && startBar < clip.startBar + clip.bars)
    .map((clip) => blockIdOf(clip.src))
  const others = [...new Set(sameTime)].filter((id) => id !== null && id !== block?.id) as string[]
  const loud = (id: string) => {
    const lufs = loudnessOf(id)
    return lufs === undefined || lufs === -Infinity ? '' : ` loudness="${lufs.toFixed(1)} LUFS"`
  }
  const lines = block?.lines
  return [
    lastOutcome && `上一份草稿，用户${lastOutcome}。`,
    // The ids only matter to the program.
    `<song.json>\n${JSON.stringify(song, (key, value) => (key === 'id' ? undefined : value))}\n</song.json>`,
    ...others.map((id) => `<block id="${id}" note="同一时段"${loud(id)}>\n${codeOf(id)}\n</block>`),
    block
      ? `<selected_block id="${block.id}" bars="${block.bars}">\n${block.code}\n</selected_block>`
      : `<new_clip track="${track ?? '新轨道'}" startBar="${startBar}" bars="${bars}" />`,
    lines && `用户指着第 ${lines.from} 到 ${lines.to} 行：\n${block.code.split('\n').slice(lines.from - 1, lines.to).join('\n')}`,
    block?.like && `这一块现在的声音：${report(block.like)}`,
    block?.error && `这一块现在渲染报错：${block.error}`,
    `<request>\n${request}\n</request>`,
  ]
    .filter(Boolean)
    .join('\n\n')
}
