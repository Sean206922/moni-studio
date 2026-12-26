import { EN } from './en'

/** The words of the program are written in Chinese where they are used. `en.ts` has the English for each of them. */
export type Words = keyof typeof EN
export type Language = 'zh' | 'en'

/** A page is served in its language, and changes it by loading again. */
let language: Language = typeof document !== 'undefined' && document.documentElement.lang.startsWith('en') ? 'en' : 'zh'

export const languageNow = () => language
export const setLanguage = (wanted: Language) => void (language = wanted)
/** Chinese for everybody whose computer is in Chinese, English for everybody else. */
export const languageOf = (locale: string): Language => (/^zh\b/i.test(locale) ? 'zh' : 'en')

/** Fills `{0}` with the first value and so on. `{0:clip|clips}` picks the word that goes with the number. */
export function t(words: Words, ...values: unknown[]): string {
  const text: string = language === 'zh' ? words : EN[words]
  return text.replace(/\{(\d)(?::([^|}]*)\|([^}]*))?\}/g, (_, i, one, many) => (one === undefined ? String(values[i]) : Number(values[i]) === 1 ? one : many))
}

/** A list as it is written in a sentence. */
export const listed = (items: string[]) => items.join(language === 'zh' ? '、' : ', ')
