import { encodeBlockWav, isFresh } from '../shared/blockWav'
import { songBars, secondsPerBar, type Song, type Track } from '../shared/song'
import * as api from './api'
import { Player } from './player'
import { Renderer } from './renderer'
import superdoughPackage from 'superdough/package.json'

const ENGINE = `superdough@${superdoughPackage.version}`

export interface BlockState {
  /** Saved code. The editor may hold a newer draft. */
  code: string
  draft: string
  status: 'waiting' | 'rendering' | 'ready' | 'failed'
  error?: string
  /** How many times this block was rendered since the page opened. */
  renders: number
  milliseconds?: number
}

export interface SessionState {
  name: string
  song: Song
  blocks: Record<string, BlockState>
  selected: string | null
  playing: boolean
  problem: string | null
}

/**
 * Everything the page knows about the open song, and the only place that
 * changes it. Views subscribe and send intents.
 */
export class Session {
  readonly sounds = new Map<string, AudioBuffer>()
  readonly player: Player
  private readonly renderer = new Renderer()
  private readonly listeners = new Set<() => void>()
  private readonly waiting = new Set<string>()
  private rendering: string | null = null
  private songTimer?: ReturnType<typeof setTimeout>

  private constructor(public state: SessionState) {
    this.player = new Player(state.song, this.sounds)
  }

  static async open(): Promise<Session> {
    const { name, song, blocks } = await api.loadProject()
    const session = new Session({
      name,
      song,
      blocks: Object.fromEntries(
        Object.entries(blocks).map(([id, { code }]) => [id, { code, draft: code, status: 'waiting', renders: 0 }]),
      ),
      selected: Object.keys(blocks)[0] ?? null,
      playing: false,
      problem: null,
    })
    for (const [id, { code, recipe }] of Object.entries(blocks)) {
      if (isFresh(recipe, code, song.bpm, song.blocks[id]!.bars)) session.useStoredSound(id)
      else session.queue(id)
    }
    return session
  }

  subscribe = (listener: () => void) => {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }
  getState = () => this.state

  select(block: string) {
    this.update({ selected: block })
  }

  edit(id: string, draft: string) {
    this.updateBlock(id, { draft })
  }

  /** Saves the draft and renders this block, and only this block. */
  apply(id: string) {
    const block = this.state.blocks[id]!
    if (block.draft === block.code && block.status !== 'failed') return
    const code = block.draft
    this.updateBlock(id, { code })
    void this.attempt(api.saveCode(id, code))
    this.queue(id)
  }

  changeTrack(index: number, change: Partial<Track>) {
    const tracks = this.state.song.tracks.map((t, i) => (i === index ? { ...t, ...change } : t))
    const song = { ...this.state.song, tracks }
    this.update({ song })
    this.player.setSong(song)
    clearTimeout(this.songTimer)
    this.songTimer = setTimeout(() => this.attempt(api.saveSong(this.state.song)), 300)
  }

  get length() {
    return songBars(this.state.song) * secondsPerBar(this.state.song.bpm)
  }

  toggle() {
    if (this.player.playing) this.player.pause()
    else {
      if (this.player.position >= this.length) this.player.seek(0)
      void this.player.play()
    }
    this.update({ playing: this.player.playing })
  }

  seek(seconds: number) {
    this.player.seek(Math.min(seconds, this.length))
  }

  /** Called on every frame while playing, so the song stops by itself at the end. */
  stopAtEnd() {
    if (!this.player.playing || this.player.position < this.length + 2) return
    this.player.pause()
    this.player.seek(0)
    this.update({ playing: false })
  }

  dismissProblem() {
    this.update({ problem: null })
  }

  private async useStoredSound(id: string) {
    try {
      await this.setSound(id, await api.loadRender(id))
      this.updateBlock(id, { status: 'ready' })
    } catch {
      this.queue(id)
    }
  }

  private async setSound(id: string, wav: Uint8Array<ArrayBuffer>) {
    this.sounds.set(id, await this.player.context.decodeAudioData(wav.buffer.slice(0)))
    this.player.replace(id)
  }

  private queue(id: string) {
    this.waiting.add(id)
    this.updateBlock(id, { status: 'waiting', error: undefined })
    if (this.rendering === id) this.renderer.cancel()
    void this.work()
  }

  private async work() {
    if (this.rendering !== null) return
    for (const id of this.waiting) {
      this.waiting.delete(id)
      this.rendering = id
      await this.renderBlock(id)
    }
    this.rendering = null
  }

  private async renderBlock(id: string) {
    const { bpm, blocks } = this.state.song
    const { code, renders } = this.state.blocks[id]!
    const { bars } = blocks[id]!
    const begun = performance.now()
    this.updateBlock(id, { status: 'rendering', error: undefined, renders: renders + 1 })
    try {
      const sound = await this.renderer.render({ code, bpm, bars })
      // The code moved on while this was rendering. A newer render is already waiting.
      if (this.waiting.has(id)) return
      const wav = encodeBlockWav(sound.left, sound.right, sound.sampleRate, { v: 1, code, bpm, bars, engine: ENGINE })
      await this.setSound(id, wav)
      this.updateBlock(id, { status: 'ready', milliseconds: Math.round(performance.now() - begun) })
      await this.attempt(api.saveRender(id, wav))
    } catch (e) {
      if (!this.waiting.has(id)) this.updateBlock(id, { status: 'failed', error: (e as Error).message })
    }
  }

  private async attempt(work: Promise<unknown>) {
    try {
      await work
    } catch (e) {
      this.update({ problem: (e as Error).message })
    }
  }

  private updateBlock(id: string, change: Partial<BlockState>) {
    this.update({ blocks: { ...this.state.blocks, [id]: { ...this.state.blocks[id]!, ...change } } })
  }

  private update(change: Partial<SessionState>) {
    this.state = { ...this.state, ...change }
    for (const listener of this.listeners) listener()
  }
}
