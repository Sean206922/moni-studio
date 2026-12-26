import { mkdtemp, readFile, appendFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { expect, test } from 'vitest'
import { Library } from '../server/library'
import { Project } from '../server/project'
import { readChat, type ChatLine, type SavedDraft } from '../shared/chat'

const user = (text: string): ChatLine => ({ type: 'entry', entry: { from: 'user', text } })
const draft = (id: string, code = 'x'): ChatLine => ({ type: 'draft', draft: { id, code, piece: { origin: id, before: '', bars: 1, isNew: false, spot: { kind: 'block' } } } satisfies SavedDraft })
const text = (...lines: ChatLine[]) => lines.map((line) => JSON.stringify(line)).join('\n')

test('reading the lines gives the state at the end', () => {
  const chat = readChat(text({ type: 'chat', version: 1, created: 1 }, user('写鼓'), draft('a'), draft('b'), draft('a', 'y'), { type: 'dropped', ids: ['b'], verdict: { accepted: ['b'], rejected: [] } }, { type: 'claude', conversation: 's' }))
  expect(chat).toMatchObject({ title: '写鼓', conversation: 's', drafts: [{ id: 'a', code: 'y' }], outcome: null })
  const later = readChat(text(user('写鼓'), draft('a'), { type: 'decided', outcome: '拒绝了' }, user('不要'), { type: 'unsaid' }))
  expect(later).toMatchObject({ drafts: [], outcome: '拒绝了', log: [{ text: '写鼓' }] })
})

test('a line that came twice counts once, and one that is cut off not at all', () => {
  expect(readChat(`${text({ n: 1, ...user('一') }, { n: 2, ...user('二') }, { n: 2, ...user('二') })}\n{"n":3,"type":"en`).log).toHaveLength(2)
})

async function songs() {
  const base = await mkdtemp(path.join(tmpdir(), 'chat-test-'))
  const library = await Library.open({ sample: base, songsDir: path.join(base, 'songs'), settingsDir: path.join(base, 'settings') })
  return { library, project: library.current }
}

test('after a cut-off line, the next one starts anew', async () => {
  const { project } = await songs()
  await project.addToChat('c', [user('一')])
  await appendFile(path.join(project.dir, 'chats/c.jsonl'), '{"type":')
  await project.addToChat('c', [user('二')])
  expect(readChat((await project.readChat('c'))!).log.map((e) => e.text)).toEqual(['一', '二'])
})

test('conversations go along when the song gets another name, and what is written meanwhile arrives', async () => {
  const { library, project } = await songs()
  await project.addToChat('c', [user('写鼓')])
  const token = library.tokenOf(project)
  const renamed = library.rename(project, '夜车')
  await Promise.all([renamed, renamed.then(() => project.addToChat('c', [user('再来')]))])
  expect(library.current).toBe(project)
  expect(await readFile(path.join(library.songsDir, '夜车/chats/c.jsonl'), 'utf8')).toMatch(/写鼓[\s\S]*再来/)
  expect(library.byToken((t) => t === token)).toBe(project)
  expect((await library.list()).map(({ name, chats }) => [name, chats.map((c) => c.title)])).toEqual([['夜车', ['写鼓']]])
})

test('a copy of the song goes on with a copy of the conversation', async () => {
  const { library, project } = await songs()
  await project.addToChat('c', [user('写鼓'), { type: 'claude', conversation: 's' }])
  await library.saveAs(project, '副本')
  expect(readChat((await library.current.readChat('c'))!)).toMatchObject({ conversation: 's', isCopy: true })
  expect(readChat((await project.readChat('c'))!).isCopy).toBe(false)
})

test('a song with a conversation is not blank', async () => {
  const { project } = await songs()
  expect(await project.isBlank()).toBe(true)
  await project.addToChat('c', [user('写鼓')])
  expect(await project.isBlank()).toBe(false)
  expect((await Project.open(project.dir)).dir).toBe(project.dir)
})
