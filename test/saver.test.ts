import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { Saver, type SaveState } from '../src/saver'

beforeEach(() => void vi.useFakeTimers())
afterEach(() => void vi.useRealTimers())

it('saves in order, and only the newest version of a file', async () => {
  const saved: string[] = []
  const states: SaveState[] = []
  const saver = new Saver((state) => states.push(state))
  const put = (file: string, text: string) => saver.put(file, async () => saved.push(text))
  put('song.json', 'song 1')
  put('a.js', 'code')
  put('song.json', 'song 2')
  await vi.advanceTimersByTimeAsync(300)
  expect(saved).toEqual(['code', 'song 2'])
  expect(states).toEqual(['saving', 'saved'])
})

it('tries again until it works, and then goes on with the rest', async () => {
  const saved: string[] = []
  let state: SaveState = 'saved'
  const saver = new Saver((s) => (state = s))
  let isDown = true
  saver.put('a.js', async () => {
    if (isDown) throw new Error('连不上')
    saved.push('code')
  })
  saver.put('song.json', async () => saved.push('song'))
  await vi.advanceTimersByTimeAsync(4000)
  expect([saved, state]).toEqual([[], { failed: '连不上' }])
  isDown = false
  await vi.advanceTimersByTimeAsync(4000)
  expect([saved, state]).toEqual([['code', 'song'], 'saved'])
})
