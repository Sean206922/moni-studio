import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { titleFrom, type ChatLine, type Entry } from '../shared/chat'
import { newId } from '../shared/song'
import { Project } from './project'

/**
 * Brings a conversation from before 1.7 back into its song: those are only in the files of Claude Code.
 * That file is only read, and in the song only a new file is added.
 */

interface Row {
  type: string
  sessionId?: string
  timestamp?: string
  isSidechain?: boolean
  message?: { model?: string; content: string | { type: string; text?: string; name?: string; input?: Record<string, unknown> }[] }
}

export function fromClaudeCode(text: string): ChatLine[] {
  const rows = text.split('\n').flatMap((row): Row[] => {
    try {
      return row.trim() ? [JSON.parse(row)] : []
    } catch {
      return []
    }
  })
  const log: Entry[] = []
  let conversation = ''
  let asked: { at: number; last: number; did: string[]; model: string | null; text: string } | null = null
  const answered = () => {
    if (asked) log.push({ from: 'ai', text: asked.text.trim() || '已停止', run: { did: asked.did, seconds: Math.round((asked.last - asked.at) / 1000), model: asked.model } })
    asked = null
  }
  for (const { type, sessionId, timestamp, isSidechain, message } of rows) {
    if (isSidechain || !message) continue
    conversation = sessionId ?? conversation
    const parts = typeof message.content === 'string' ? [{ type: 'text', text: message.content }] : message.content
    const at = Date.parse(timestamp ?? '') || 0
    if (type === 'user') {
      const prompt = parts.map((part) => part.text ?? '').join('\n')
      // Older conversations carry the note of a mode that is gone.
      const request = /<request>\n([\s\S]*?)(?:\n（只回答，不要写草稿）)?\n<\/request>/.exec(prompt)?.[1]
      if (request === undefined) continue
      answered()
      const blocks = [...prompt.matchAll(/<selected_block id="([^"]+)"/g)].map(([, id]) => id!)
      const title = prompt.includes('<whole_song />') ? '整首歌' : blocks.length === 1 ? blocks[0] : blocks.length > 1 ? `${blocks.length} 个代码块` : undefined
      log.push({ from: 'user', text: request, title })
      asked = { at, last: at, did: [], model: null, text: '' }
    } else if (type === 'assistant' && asked) {
      asked.last = at || asked.last
      asked.model = message.model ?? asked.model
      for (const part of parts) {
        if (part.type === 'text') asked.text += `${part.text}\n`
        if (part.type !== 'tool_use') continue
        // What it says between two steps is not the answer.
        asked.text = ''
        const { block, name, track, id, bpm } = part.input ?? {}
        const about = String(block ?? name ?? track ?? id ?? bpm ?? '')
        const what = Object.entries({ draft_: '渲染', change_: '修改', read_block: '读取', set_tempo: '速度' }).find(([key]) => part.name?.includes(key))?.[1]
        if (what) asked.did.push(`${what} ${about}`)
      }
    }
  }
  answered()
  if (log.length === 0) throw new Error('这个文件里没有 music-ide 的对话')
  const lines: ChatLine[] = [
    { type: 'chat', version: 1, created: Date.parse(rows.find((row) => row.timestamp)?.timestamp ?? '') || Date.now() },
    { type: 'title', title: titleFrom(log) },
    ...log.map((entry) => ({ type: 'entry' as const, entry })),
    ...(conversation ? [{ type: 'claude' as const, conversation }] : []),
  ]
  return lines.map((line, i) => ({ n: i + 1, ...line }))
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [file, folder] = process.argv.slice(2)
  if (!file || !folder) throw new Error('用法：node dist/server/importChat.js <Claude Code 的对话文件> <歌曲文件夹>')
  const lines = fromClaudeCode(await readFile(file, 'utf8'))
  await (await readFile(path.join(folder, 'song.json')), new Project(path.resolve(folder))).addToChat(newId(), lines)
  console.log(`已导入 ${lines.filter((line) => line.type === 'entry' && line.entry.from === 'user').length} 次请求`)
}
