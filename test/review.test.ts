import { expect, test } from 'vitest'
import type { Edit, Piece } from '../shared/chat'
import type { Song } from '../shared/song'
import { rowsOf, sectionsOf } from '../src/review'

const clip = (id: string, startBar: number, bars = 8) => ({ id: `${id}@${startBar}`, src: `blocks/${id}.js`, startBar, bars })
const track = (name: string, ...clips: ReturnType<typeof clip>[]) => ({ id: name, name, volume: 1, pan: 0, mute: false, solo: false, clips })
const song = (...tracks: ReturnType<typeof track>[]): Song => ({ version: 1, bpm: 120, blocks: {}, tracks })
const drafts = (...ids: string[]) => ({ drafts: ids.map((id) => ({ id, piece: {} as Piece })), edits: [] as Edit[] })

test('changes that follow each other make one section', () => {
  const s = song(track('鼓', clip('a', 1), clip('b', 9), clip('old', 17)), track('贝斯', clip('c', 5), clip('d', 65)))
  expect(sectionsOf(s, drafts('a', 'b', 'c', 'd'))).toEqual([
    { startBar: 1, bars: 16, title: '第 1–16 小节', ids: ['a', 'b', 'c'], tracks: 2 },
    { startBar: 65, bars: 8, title: '第 65–72 小节', ids: ['d'], tracks: 1 },
  ])
})

test('a long stretch is cut, but never into many parts', () => {
  const ids = Array.from({ length: 40 }, (_, i) => `x${i}`)
  const sections = sectionsOf(song(track('鼓', ...ids.map((id, i) => clip(id, 1 + i * 8)))), drafts(...ids))
  expect(sections.length).toBeLessThanOrEqual(8)
  expect(sections.flatMap((s) => s.ids).sort()).toEqual(ids.toSorted())
})

test('markers come first, and code that is used twice is in both sections', () => {
  const s = { ...song(track('鼓', clip('a', 1), clip('a', 9), clip('b', 9))), markers: [{ id: '1', bar: 1, name: '主歌' }, { id: '2', bar: 9, name: '副歌' }] }
  expect(sectionsOf(s, drafts('a', 'b')).map(({ title, ids }) => [title, ids])).toEqual([['主歌', ['a']], ['副歌', ['a', 'b']]])
})

test('the rows are tracks, and effects stand alone', () => {
  const s = song(track('鼓', clip('a', 1)), track('贝斯', clip('b', 1)))
  const changes = { ...drafts('a', 'b'), edits: [{ id: '鼓', kind: 'track', title: '鼓 · 轨道效果', before: '', after: '' } as Edit] }
  expect(rowsOf(s, changes, ['a', '鼓']).map(({ title, ids }) => [title, ids])).toEqual([['鼓', ['a']], ['鼓 · 轨道效果', ['鼓']]])
})
