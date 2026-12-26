import { existsSync, readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import path from 'node:path'
import { t } from '../shared/text'

/** Small things that belong to the user account: the key, how agents reach the app, and where the rest is. */
export const SETTINGS_DIR = path.join(homedir(), '.music-ide')

/** The folder for everything large, if the user wants it somewhere else than on the system drive, as `{ "home": "D:\\music-ide" }`. */
export function chosenHome(settingsDir = SETTINGS_DIR): string | undefined {
  let text
  try {
    text = readFileSync(path.join(settingsDir, 'places.json'), 'utf8')
  } catch {
    return
  }
  // Going on without it would open an empty list, as if the songs were gone.
  try {
    const { home } = JSON.parse(text.replace(/^\uFEFF/, '')) as { home: unknown }
    if (typeof home === 'string' && path.isAbsolute(home)) return home
  } catch {
    // Said below.
  }
  throw new Error(t('无法读取存放位置：{0}', path.join(settingsDir, 'places.json')))
}

/** Whoever has songs from before the program was called Moni keeps their folder. */
export function songsIn(home: string | undefined, music = path.join(homedir(), 'Music')) {
  if (home) return path.join(home, 'songs')
  const old = path.join(music, 'music-ide')
  return existsSync(old) ? old : path.join(music, 'Moni')
}
