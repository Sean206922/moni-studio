import { blockIdOf, type Clip, type Song } from '../shared/song'
import type { Measurement } from './loudness'

export type Outcome = '接受了' | '拒绝了'

/** Numbers that catch mistakes. They say nothing about whether it sounds good. */
export function report({ lufs, peakDb, silentBars }: Measurement) {
  const silence = silentBars.length > 0 ? `第 ${silentBars.join('、')} 小节没有声音` : '每个小节都有声音'
  return `响度 ${lufs.toFixed(1)} LUFS，峰值 ${peakDb.toFixed(1)} dBFS，${silence}。`
}

interface Situation {
  song: Song
  clip: Clip
  id: string
  code: string
  error: string | undefined
  codeOf: (id: string) => string
  wasLike: Measurement | undefined
  lastOutcome: Outcome | null
  request: string
}

/** Everything the AI gets to see with a request. */
export function brief({ song, clip, id, code, error, codeOf, wasLike, lastOutcome, request }: Situation): string {
  const end = clip.startBar + clip.bars
  const sameTime = song.tracks
    .flatMap((track) => track.clips)
    .filter((other) => other.startBar < end && clip.startBar < other.startBar + other.bars)
    .map((other) => blockIdOf(other.src))
  const others = [...new Set(sameTime)].filter((other) => other !== null && other !== id) as string[]
  return [
    lastOutcome && `上一份草稿，用户${lastOutcome}。`,
    `<song.json>\n${JSON.stringify(song)}\n</song.json>`,
    ...others.map((other) => `<block id="${other}" note="同一时段">\n${codeOf(other)}\n</block>`),
    `<selected_block id="${id}" bars="${song.blocks[id]!.bars}">\n${code}\n</selected_block>`,
    wasLike && `这一块现在的声音：${report(wasLike)}`,
    error && `这一块现在渲染报错：${error}`,
    `<request>\n${request}\n</request>`,
  ]
    .filter(Boolean)
    .join('\n\n')
}
