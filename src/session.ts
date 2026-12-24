import superdoughPackage from 'superdough/package.json'
import type { ProjectSnapshot } from '../server/project'
import { encodeBlockWav, isFresh, readRecipe, type Recipe } from '../shared/blockWav'
import {
  audioNameOf,
  audioSrc,
  blockIdOf,
  blockSrc,
  freeId,
  MAX_BLOCK_BARS,
  secondsPerBar,
  songBars,
  type Song,
  type Track,
} from '../shared/song'
import * as api from './api'
import * as arrange from './arrange'
import type { ClipRef } from './arrange'
import { Coauthor, type AiState } from './coauthor'
import { mixdown } from './mixdown'
import { Player } from './player'
import { Renderer } from './renderer'

const ENGINE = `superdough@${superdoughPackage.version}`
const NEW_BLOCK = { code: 'note("c3 e3 g3 b3").s("triangle").decay(.3).sustain(0)\n', bars: 4 }
const UNDO_STEPS = 200

export interface BlockState {
  /** Saved code. The editor may hold a newer draft. */
  code: string
  draft: string
  status: 'waiting' | 'rendering' | 'ready' | 'failed'
  error?: string
  milliseconds?: number
}

export interface SessionState {
  name: string
  song: Song
  blocks: Record<string, BlockState>
  /** Outside sounds that could not be loaded, by src. */
  missing: Record<string, string>
  selected: ClipRef | null
  playing: boolean
  message: { text: string; bad: boolean } | null
  ai: AiState
}

/** A block with its sound, whether it is part of the project or not. */
export interface FinishedBlock {
  id: string
  recipe: Recipe
  sound: AudioBuffer
  wav: Uint8Array<ArrayBuffer>
}

/**
 * Everything the page knows about the open song, and the only place that
 * changes it. Views subscribe and send intents.
 */
export class Session {
  /** Finished sounds by src, for code blocks and outside audio alike. */
  readonly sounds = new Map<string, AudioBuffer>()
  readonly player: Player
  readonly ai = new Coauthor(this, (change) => this.update({ ai: { ...this.state.ai, ...change } }))
  private readonly renderer = new Renderer()
  private readonly listeners = new Set<() => void>()

  private readonly recipes = new Map<string, Recipe>()
  private readonly waiting = new Set<string>()
  private job: { id: string; code: string; bpm: number; bars: number; stale: boolean } | null = null

  private readonly names: { blocks: Set<string>; audio: Set<string> }
  private past: Song[] = []
  private future: Song[] = []
  private lastMerge?: { key: string; time: number }
  private songTimer?: ReturnType<typeof setTimeout>

  private constructor(
    public state: SessionState,
    names: ProjectSnapshot['names'],
  ) {
    this.player = new Player(state.song, this.sounds)
    this.names = { blocks: new Set(names.blocks.map(folded)), audio: new Set(names.audio.map(folded)) }
  }

  static async open(): Promise<Session> {
    const { name, song, blocks, names } = await api.loadProject()
    const firstTrack = song.tracks.findIndex((t) => t.clips.length > 0)
    const session = new Session(
      {
        name,
        song,
        blocks: Object.fromEntries(Object.entries(blocks).map(([id, { code }]) => [id, newBlock(code)])),
        missing: {},
        selected: firstTrack < 0 ? null : { track: firstTrack, clip: 0 },
        playing: false,
        message: null,
        ai: { log: [], step: null, needsKey: null, proposal: null },
      },
      names,
    )
    for (const [id, { code, recipe }] of Object.entries(blocks)) {
      if (recipe && isFresh(recipe, code, song.bpm, song.blocks[id]!.bars)) void session.useStoredSound(id, recipe)
      else session.queue(id)
    }
    const sources = new Set(song.tracks.flatMap((t) => t.clips.map((c) => c.src)))
    for (const src of sources) if (audioNameOf(src)) void session.loadOutsideAudio(src)
    return session
  }

  subscribe = (listener: () => void) => {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }
  getState = () => this.state

  // Arrangement

  /** Every change to the song goes through here: undo, saving, playback and rendering follow. */
  commit(song: Song, { selected = this.state.selected, merge }: { selected?: ClipRef | null; merge?: string } = {}) {
    const now = Date.now()
    const merged = merge !== undefined && this.lastMerge?.key === merge && now - this.lastMerge.time < 1000
    if (!merged) this.past = [...this.past, this.state.song].slice(-UNDO_STEPS)
    this.future = []
    this.lastMerge = merge === undefined ? undefined : { key: merge, time: now }
    this.adopt(song, selected)
  }

  undo() {
    const song = this.past.pop()
    if (!song) return
    this.future.push(this.state.song)
    this.adopt(song, this.state.selected)
  }

  redo() {
    const song = this.future.pop()
    if (!song) return
    this.past.push(this.state.song)
    this.adopt(song, this.state.selected)
  }

  private adopt(song: Song, selected: ClipRef | null) {
    this.update({ song, selected: selected && arrange.clipAt(song, selected) ? selected : null })
    this.player.setSong(song)
    this.update({ playing: this.player.playing })
    this.ai.songChanged()
    for (const id of Object.keys(song.blocks)) this.refresh(id)
    clearTimeout(this.songTimer)
    this.songTimer = setTimeout(() => this.attempt(api.saveSong(this.state.song)), 200)
  }

  select(selected: ClipRef | null) {
    this.update({ selected })
  }

  removeSelected() {
    const { song, selected } = this.state
    if (selected) this.commit(arrange.removeClip(song, selected), { selected: null })
  }

  repeatSelected() {
    const { song, selected } = this.state
    if (!selected) return
    const next = arrange.repeatClip(song, selected)
    this.commit(next.song, { selected: next.ref })
  }

  changeTrack(index: number, change: Partial<Track>) {
    const song = arrange.withTrack(this.state.song, index, (t) => ({ ...t, ...change }))
    this.commit(song, { merge: `track ${index} ${Object.keys(change)}` })
  }

  addTrack() {
    this.commit(arrange.addTrack(this.state.song, `轨道 ${this.state.song.tracks.length + 1}`).song)
  }

  removeTrack(index: number) {
    this.commit(arrange.removeTrack(this.state.song, index), { selected: null })
  }

  setTempo(bpm: number) {
    if (bpm >= 20 && bpm <= 400 && bpm !== this.state.song.bpm) this.commit(arrange.withTempo(this.state.song, bpm))
  }

  // Blocks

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

  /** Takes over code and sound that were made outside the project, such as an accepted draft. */
  adoptBlock(block: FinishedBlock) {
    const { id, recipe } = block
    this.updateBlock(id, { code: recipe.code, draft: recipe.code })
    void this.attempt(api.saveCode(id, recipe.code))
    this.waiting.delete(id)
    if (this.job?.id === id) this.abandonJob()
    void this.attempt(this.keep(block))
  }

  setBlockBars(id: string, bars: number) {
    this.updateBlock(id, { status: 'waiting' })
    this.commit(arrange.withBlock(this.state.song, id, bars))
  }

  newBlockAt(track: number, startBar: number) {
    const { bars, code } = NEW_BLOCK
    const id = this.createBlock('block', code)
    const next = arrange.addClip(arrange.withBlock(this.state.song, id, bars), track, { src: blockSrc(id), startBar, bars })
    this.commit(next.song, { selected: next.ref })
  }

  /** Gives the selected clip its own copy of the code, so editing it leaves the other clips alone. */
  separateSelected() {
    const { song, selected, blocks } = this.state
    const clip = selected && arrange.clipAt(song, selected)
    const from = clip && blockIdOf(clip.src)
    if (!from) return
    const { bars } = song.blocks[from]!
    const id = this.createBlock(from.replace(/-\d+$/, ''), blocks[from]!.draft)
    this.commit(arrange.replaceClip(arrange.withBlock(song, id, bars), selected, { ...clip, src: blockSrc(id) }))
  }

  private createBlock(wantedName: string, code: string): string {
    const id = freeId(wantedName, (name) => this.names.blocks.has(folded(name)))
    this.names.blocks.add(folded(id))
    this.update({ blocks: { ...this.state.blocks, [id]: newBlock(code) } })
    void this.attempt(api.saveCode(id, code))
    return id
  }

  // Files in and out

  /** Files land at the same bar: the first on `track`, the others on new tracks below. */
  async importFiles(files: File[], track: number | null, startBar: number) {
    for (const file of files) {
      await this.attempt(this.importFile(file, track, startBar))
      track = null
    }
  }

  private async importFile(file: File, track: number | null, startBar: number) {
    if (!/\.wav$/i.test(file.name)) throw new Error(`${file.name}：现在只能拖入 WAV`)
    const title = file.name.replace(/\.wav$/i, '')
    const wav = new Uint8Array(await file.arrayBuffer())
    const sound = await this.decode(wav).catch(() => {
      throw new Error(`${file.name}：读不出声音，文件可能坏了`)
    })
    const recipe = readRecipe(wav)
    const isBlock = recipe !== null && Number.isInteger(recipe.bars) && recipe.bars >= 1 && recipe.bars <= MAX_BLOCK_BARS
    const { src, bars } = isBlock
      ? this.restoreBlock(title, recipe, sound, wav)
      : await this.addOutsideAudio(title, sound, wav)

    // Read the song only now: it may have changed while the file was loading.
    let song = this.state.song
    const id = blockIdOf(src)
    if (id) song = arrange.withBlock(song, id, bars)
    if (track === null || track >= song.tracks.length) ({ song, track } = arrange.addTrack(song, title))
    const next = arrange.addClip(song, track, { src, startBar, bars })
    this.commit(next.song, { selected: next.ref })
  }

  private restoreBlock(title: string, recipe: Recipe, sound: AudioBuffer, wav: Uint8Array<ArrayBuffer>) {
    const { bars, code } = recipe
    const same = Object.entries(this.state.song.blocks).find(
      ([id, block]) => block.bars === bars && this.state.blocks[id]!.code === code,
    )
    if (same) return { src: blockSrc(same[0]), bars }
    const id = this.createBlock(title, code)
    this.recipes.set(id, recipe)
    this.sounds.set(blockSrc(id), sound)
    if (recipe.bpm === this.state.song.bpm) {
      this.updateBlock(id, { status: 'ready' })
      void this.attempt(api.saveRender(id, wav))
    }
    return { src: blockSrc(id), bars }
  }

  private async addOutsideAudio(title: string, sound: AudioBuffer, wav: Uint8Array<ArrayBuffer>) {
    const name = freeId(title, (n) => this.names.audio.has(folded(n)))
    this.names.audio.add(folded(name))
    await api.addAudio(name, wav)
    this.sounds.set(audioSrc(name), sound)
    return { src: audioSrc(name), bars: sound.duration / secondsPerBar(this.state.song.bpm) }
  }

  async exportSong() {
    const { song, blocks, missing, name } = this.state
    const sources = [...new Set(song.tracks.flatMap((t) => t.clips.map((c) => c.src)))]
    const broken = (src: string) => src in missing || blocks[blockIdOf(src) ?? '']?.status === 'failed'
    const silent = sources.filter((src) => !this.sounds.has(src))
    if (this.waiting.size > 0 || this.job || !silent.every(broken))
      return this.tell('还有声音没准备好，等渲染完再导出', true)
    await this.attempt(
      mixdown(song, this.sounds).then(({ wav, turnedDown }) => {
        download(`${name}.wav`, wav)
        const notes = [
          turnedDown > 0 && `整首太响，导出时降低了 ${turnedDown.toFixed(1)} dB，避免破音`,
          silent.length > 0 && `没有声音，所以没导出：${silent.join('、')}`,
        ].filter((note) => note !== false)
        if (notes.length > 0) this.tell(notes.join('；'), silent.length > 0)
      }),
    )
  }

  async exportBlock(id: string) {
    await this.attempt(api.loadRender(id).then((wav) => download(`${id}.wav`, wav)))
  }

  // Transport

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

  dismissMessage() {
    this.update({ message: null })
  }

  // Sounds

  private decode(wav: Uint8Array<ArrayBuffer>) {
    return this.player.context.decodeAudioData(wav.buffer.slice(0))
  }

  private setSound(src: string, sound: AudioBuffer) {
    this.sounds.set(src, sound)
    this.player.replace(src)
  }

  private async loadOutsideAudio(src: string) {
    try {
      this.setSound(src, await this.decode(await api.loadAudio(audioNameOf(src)!)))
      this.update({})
    } catch {
      this.update({ missing: { ...this.state.missing, [src]: `打不开 ${src}` } })
    }
  }

  private async useStoredSound(id: string, recipe: Recipe) {
    this.recipes.set(id, recipe)
    try {
      this.setSound(blockSrc(id), await this.decode(await api.loadRender(id)))
      this.updateBlock(id, { status: 'ready' })
    } catch {
      this.queue(id)
    }
  }

  /** After any change to the song: renders a block whose sound no longer fits, and drops a render that is not needed any more. */
  private refresh(id: string) {
    const { song, blocks } = this.state
    const { code, status } = blocks[id]!
    if (!isFresh(this.recipes.get(id) ?? null, code, song.bpm, song.blocks[id]!.bars)) {
      if (status !== 'failed') this.queue(id)
      return
    }
    this.waiting.delete(id)
    if (this.job?.id === id) this.abandonJob()
    if (status !== 'ready' && this.sounds.has(blockSrc(id))) this.updateBlock(id, { status: 'ready', error: undefined })
  }

  private queue(id: string) {
    const { song, blocks } = this.state
    if (this.job?.id === id) {
      const { stale, code, bpm, bars } = this.job
      if (!stale && code === blocks[id]!.code && bpm === song.bpm && bars === song.blocks[id]?.bars) return
      this.abandonJob()
    }
    this.waiting.add(id)
    this.updateBlock(id, { status: 'waiting', error: undefined })
    void this.work()
  }

  private abandonJob() {
    this.job!.stale = true
    this.renderer.cancel()
  }

  private async work() {
    if (this.job) return
    for (const id of this.waiting) {
      this.waiting.delete(id)
      const bars = this.state.song.blocks[id]?.bars
      // An undo can take a block out of the song while it waits.
      if (bars === undefined) continue
      this.job = { id, code: this.state.blocks[id]!.code, bpm: this.state.song.bpm, bars, stale: false }
      await this.runJob(this.job)
    }
    this.job = null
  }

  private async runJob(job: NonNullable<Session['job']>) {
    const { id } = job
    const begun = performance.now()
    this.updateBlock(id, { status: 'rendering', error: undefined })
    try {
      const block = await this.render(this.renderer, job)
      if (job.stale) return
      const saved = this.keep(block)
      this.updateBlock(id, { milliseconds: Math.round(performance.now() - begun) })
      await this.attempt(saved)
    } catch (e) {
      if (!job.stale) this.updateBlock(id, { status: 'failed', error: (e as Error).message })
    }
  }

  /** Makes the sound of a block and changes nothing else. */
  async render(renderer: Renderer, { id, code, bpm, bars }: { id: string; code: string; bpm: number; bars: number }): Promise<FinishedBlock> {
    const { left, right, sampleRate } = await renderer.render({ code, bpm, bars })
    const recipe: Recipe = { v: 1, code, bpm, bars, engine: ENGINE }
    const wav = encodeBlockWav(left, right, sampleRate, recipe)
    return { id, recipe, wav, sound: await this.decode(wav) }
  }

  /** From here on, this is how the block sounds. */
  private keep({ id, recipe, sound, wav }: FinishedBlock) {
    this.recipes.set(id, recipe)
    this.setSound(blockSrc(id), sound)
    this.updateBlock(id, { status: 'ready', error: undefined, milliseconds: undefined })
    return api.saveRender(id, wav)
  }

  // Plumbing

  private tell(text: string, bad: boolean) {
    this.update({ message: { text, bad } })
  }

  private async attempt(work: Promise<unknown>) {
    try {
      await work
    } catch (e) {
      this.tell((e as Error).message, true)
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

const newBlock = (code: string): BlockState => ({ code, draft: code, status: 'waiting' })

/** Windows and macOS treat Bass.wav and bass.wav as one file. */
const folded = (name: string) => name.normalize('NFC').toLowerCase()

function download(name: string, wav: Uint8Array<ArrayBuffer>) {
  const link = document.createElement('a')
  link.href = URL.createObjectURL(new Blob([wav], { type: 'audio/wav' }))
  link.download = name
  link.click()
  setTimeout(() => URL.revokeObjectURL(link.href), 60_000)
}
