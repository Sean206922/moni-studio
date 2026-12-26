import type { Language } from './text'

export const SCALES = [80, 90, 100, 110, 125, 150] as const
export type Scale = (typeof SCALES)[number]
export const isScale = (value: unknown): value is Scale => SCALES.includes(value as Scale)

/** What the person chose for the whole program. In one file on this computer, `settings.json`. */
export interface Settings {
  /** Without it, the language of the computer. */
  language?: Language
  /** Whether the first start is over. */
  isWelcomed?: boolean
  /** Where the last new song went, if that was not the usual folder. */
  folder?: string
  /** Songs outside of the usual folder. Nothing else says where they are. */
  songs?: string[]
  /** What the program starts with: a blank song, unless it is the one that was changed last. */
  startWith?: 'last'
  /** The size of everything in the window, in percent. The browser has its own zoom. */
  scale?: Scale
  /** What every request to the agent should keep to, in the words of the person. */
  wishes?: string
}

/** The part that the page can change. */
export type Choices = Pick<Settings, 'language' | 'isWelcomed' | 'wishes' | 'folder' | 'startWith' | 'scale'>

/** The settings as the page needs them. */
export interface PageSettings extends Choices {
  /** Where a new song goes unless the person says otherwise. */
  folder: string
  version: string
  /** Whether this is the desktop program, which has a window of its own. */
  isClient: boolean
}

export const MAX_WISHES = 2000
