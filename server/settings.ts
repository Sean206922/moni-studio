import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { languageOf, setLanguage } from '../shared/text'
import { isScale, type Settings } from '../shared/settings'

/** The file with the choices of the person. It is small and changes rarely, so it is read and written in one go. */
export class SettingsFile {
  now: Settings

  constructor(private readonly dir: string) {
    this.now = this.read()
  }

  change(patch: Partial<Settings>) {
    this.now = { ...this.now, ...patch }
    mkdirSync(this.dir, { recursive: true, mode: 0o700 })
    // Never half a file, even if the computer goes down now.
    writeFileSync(`${this.file}.tmp`, JSON.stringify(this.now, null, 2))
    renameSync(`${this.file}.tmp`, this.file)
  }

  /** The words from here on are in this language. `locale` is the one of the computer. */
  speak(locale = process.env.MUSIC_IDE_LOCALE ?? Intl.DateTimeFormat().resolvedOptions().locale) {
    setLanguage(this.now.language ?? languageOf(locale))
  }

  private get file() {
    return path.join(this.dir, 'settings.json')
  }

  /** People can edit the file. What does not fit counts as not chosen. */
  private read(): Settings {
    let data: Record<string, unknown>
    try {
      data = Object(JSON.parse(readFileSync(this.file, 'utf8')))
    } catch {
      return {}
    }
    const { language, isWelcomed, folder, songs, wishes, startWith, scale } = data
    return {
      ...((language === 'zh' || language === 'en') && { language }),
      ...(isWelcomed === true && { isWelcomed }),
      ...(typeof folder === 'string' && path.isAbsolute(folder) && { folder }),
      ...(Array.isArray(songs) && { songs: songs.filter((dir) => typeof dir === 'string' && path.isAbsolute(dir)) }),
      ...(typeof wishes === 'string' && { wishes }),
      ...(startWith === 'last' && { startWith }),
      ...(isScale(scale) && { scale }),
    }
  }
}
