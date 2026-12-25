const PAUSE = 200
const RETRY = 3000

/** `saved` when everything is on disk, otherwise what is going on. */
export type SaveState = 'saved' | 'saving' | { failed: string }

/**
 * Brings changes to disk in the order they were made: code first, then the song that uses it.
 * A change that cannot be saved stays here and is tried again until it works.
 */
export class Saver {
  private readonly pending = new Map<string, () => Promise<unknown>>()
  private running = false
  private stopped = false

  constructor(private readonly onChange: (state: SaveState) => void) {}

  /** A newer change to the same file takes the place of one that still waits. */
  put(file: string, save: () => Promise<unknown>) {
    if (this.stopped) return
    this.pending.delete(file)
    this.pending.set(file, save)
    if (!this.running) void this.run()
  }

  /** For a page that must not write any more. */
  stop() {
    this.stopped = true
    this.pending.clear()
  }

  private async run() {
    this.running = true
    this.onChange('saving')
    // Dragging a fader makes many changes. They are saved together.
    await wait(PAUSE)
    for (let next; (next = this.pending.entries().next().value); ) {
      const [file, save] = next
      try {
        await save()
        if (this.pending.get(file) === save) this.pending.delete(file)
      } catch (e) {
        if (this.stopped) break
        this.onChange({ failed: (e as Error).message })
        await wait(RETRY)
      }
    }
    this.running = false
    if (!this.stopped) this.onChange('saved')
  }
}

const wait = (ms: number) => new Promise((done) => setTimeout(done, ms))
