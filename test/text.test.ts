import { readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { afterEach, expect, test } from 'vitest'
import { EN } from '../shared/en'
import { languageOf, listed, setLanguage, t } from '../shared/text'

afterEach(() => setLanguage('zh'))

test('words come in the language that was chosen, with the values in their places', () => {
  expect(t('{0}–{1} 小节', 1, 4)).toBe('1–4 小节')
  setLanguage('en')
  expect(t('{0}–{1} 小节', 1, 4)).toBe('Bars 1–4')
  expect([t('{0} 个片段', 1), t('{0} 个片段', 3)]).toEqual(['1 clip', '3 clips'])
  expect(t('没有叫“{0}”的轨道', '{0} $&')).toBe('No track called “{0} $&”')
  expect(listed(['a', 'b'])).toBe('a, b')
})

test('the language of the computer counts until the person chooses', () => {
  expect(['zh-CN', 'zh-Hant-TW', 'en-US', 'de'].map(languageOf)).toEqual(['zh', 'zh', 'en', 'en'])
})

test('every value of a Chinese sentence is in the English one, and no Chinese is left there', () => {
  const values = (text: string) => [...new Set(text.match(/\{\d/g))].sort()
  for (const [zh, en] of Object.entries(EN)) {
    expect(values(en), zh).toEqual(values(zh))
    if (zh !== '.sidechain() 里要写轨道的名字，例如 .sidechain("鼓")') expect(en, zh).not.toMatch(/[\u3400-\u9fff]|——|—/)
  }
})

test('no English is left over from words that are gone', () => {
  const folders = ['src', 'server', 'shared', 'desktop', 'room'].map((name) => path.join(import.meta.dirname, '..', name))
  const code = folders.flatMap((dir) => readdirSync(dir).filter((name) => /\.tsx?$/.test(name) && name !== 'en.ts').map((name) => readFileSync(path.join(dir, name), 'utf8'))).join('\n').replaceAll("\\'", "'")
  const written = (words: string) => words.replaceAll('\n', '\\n')
  expect(Object.keys(EN).filter((words) => !code.includes(`'${written(words)}'`) && !code.includes(JSON.stringify(words)))).toEqual([])
})
