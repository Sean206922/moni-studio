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
  type Clip,
  type Song,
  type Track,
} from '../shared/song'
import { flushSync } from 'react-dom'
import * as api from './api'
import * as arrange from './arrange'
import type { ClipRef } from './arrange'
import { Coauthor, NO_AI, type AiState } from './coauthor'
import { encode24, mixdown } from './mixdown'
import { Player, type Range } from './player'
import { Renderer } from './renderer'
import { Saver, type SaveState } from './saver'

const ENGINE = `superdough@${superdoughPackage.version}`
const NEW_BLOCK = 'note("c3 e3 g3 b3").s("triangle").decay(.3).sustain(0)\n'
const UNDO_STEPS = 200
const ZOOM = { min: 4, max: 384, start: 56 }
const NEW_CLIP_BARS = 4
const PANELS_KEY = 'panels'

export interface BlockState {
  /** Saved code. The editor may hold a newer draft. */
  code: string
  draft: string
  status: 'waiting' | 'rendering' | 'ready' | 'failed'
  error?: string
}

export interface SessionState {
  name: string
  song: Song
  blocks: Record<string, BlockState>
  /** Outside sounds that could not be loaded, by src. */
  missing: Record<string, string>
  selected: ClipRef | null
  /** The track that keys and pasted clips go to. */
  track: number
  /** Where on that track the next new clip goes. */
  spot: Range
  /** Pixels per bar. The grid follows from it. */
  zoom: number
  loop: Range & { on: boolean }
  playing: boolean
  panels: Panels
  message: { text: string; bad: boolean } | null
  ai: AiState
  save: SaveState
}

/** What the editor and the agent work on: code that exists, or a place for new code. */
export type Target =
  | { kind: 'block'; id: string; clip: Clip; title: string }
  | { kind: 'place'; track: Track | null; startBar: number; bars: number; title: string }

export interface Panels {
  editor: boolean
  agent: boolean
  /** Height of both, in pixels. */
  height: number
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
  private readonly saver = new Saver((save) => this.update({ save }))
  private readonly renderer = new Renderer()
  private readonly listeners = new Set<() => void>()

  private readonly recipes = new Map<string, Recipe>()
  private readonly waiting = new Set<string>()
  private job: { id: string; code: string; bpm: number; bars: number; stale: boolean } | null = null

  private readonly names: { blocks: Set<string>; audio: Set<string> }
  private past: Song[] = []
  private future: Song[] = []
  private lastMerge?: { key: string; time: number }
  private messageTimer?: ReturnType<typeof setTimeout>
  private copied: { clip: Clip; blockBars?: number } | null = null

  private constructor(
    public state: SessionState,
    names: ProjectSnapshot['names'],
  ) {
    this.player = new Player(state.song, this.sounds)
    this.names = { blocks: new Set(names.blocks.map(folded)), audio: new Set(names.audio.map(folded)) }
  }

  static async open(): Promise<Session> {
    const [{ name, song, blocks, names }, hasKey] = await Promise.all([api.loadProject(), api.hasAiKey()])
    const firstTrack = song.tracks.findIndex((t) => t.clips.length > 0)
    const session = new Session(
      {
        name,
        song,
        blocks: Object.fromEntries(Object.entries(blocks).map(([id, { code }]) => [id, newBlock(code)])),
        missing: {},
        selected: firstTrack < 0 ? null : { track: firstTrack, clip: 0 },
        track: Math.max(0, firstTrack),
        spot: { startBar: 1, bars: NEW_CLIP_BARS },
        zoom: ZOOM.start,
        loop: { startBar: 1, bars: 4, on: false },
        playing: false,
        panels: { editor: true, agent: true, height: 300, ...JSON.parse(localStorage.getItem(PANELS_KEY) ?? '{}') },
        message: null,
        ai: NO_AI,
        save: 'saved',
      },
      names,
    )
    for (const [id, { code, recipe }] of Object.entries(blocks)) {
      if (recipe && isFresh(recipe, code, song.bpm, song.blocks[id]!.bars)) void session.useStoredSound(id, recipe)
      else session.queue(id)
    }
    if (!hasKey) session.ai.askForKey()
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
  commit(song: Song, { selected, merge }: { selected?: ClipRef | null; merge?: string } = {}) {
    const now = Date.now()
    const merged = merge !== undefined && this.lastMerge?.key === merge && now - this.lastMerge.time < 1000
    if (!merged) this.past = [...this.past, this.state.song].slice(-UNDO_STEPS)
    this.future = []
    this.lastMerge = merge === undefined ? undefined : { key: merge, time: now }
    this.adopt(song, selected, selected?.track)
  }

  undo() {
    const song = this.past.pop()
    if (!song) return
    this.future.push(this.state.song)
    this.adopt(song)
  }

  redo() {
    const song = this.future.pop()
    if (!song) return
    this.past.push(this.state.song)
    this.adopt(song)
  }

  /** Without a new selection, the old one stays on its clip and its track, wherever they are now. */
  private adopt(song: Song, selected?: ClipRef | null, track?: number) {
    const old = this.state
    const same = song.tracks.findIndex((t) => t.id === old.song.tracks[old.track]?.id)
    this.update({
      song,
      selected: selected === undefined ? arrange.findClip(song, this.selectedClip?.clip.id) : selected,
      track: track ?? (same >= 0 ? same : Math.max(0, Math.min(old.track, song.tracks.length - 1))),
    })
    this.followSong()
    this.update({ playing: this.player.playing })
    this.ai.songChanged()
    for (const id of Object.keys(song.blocks)) this.refresh(id)
    this.saver.put('song.json', () => api.saveSong(this.state.song))
  }

  /** The player gets the song, together with the draft that is being tried. */
  followSong() {
    const { song, ai } = this.state
    this.player.setSong(ai.proposal?.hearing === 'after' ? this.ai.withDraft(song) : song)
  }

  select(selected: ClipRef | null, track = selected?.track ?? this.state.track) {
    this.update({ selected, track })
  }

  /** Always something to go on with, so that neither the editor nor the agent is ever a dead end. */
  get target(): Target {
    const { song, spot, track: index } = this.state
    const { clip } = this.selectedClip ?? {}
    const id = clip && blockIdOf(clip.src)
    if (id) return { kind: 'block', id, clip, title: id }
    if (clip) {
      const startBar = Math.floor(clip.startBar + 1e-9)
      const bars = Math.min(MAX_BLOCK_BARS, Math.max(1, Math.ceil(clip.bars - 1e-9)))
      return { kind: 'place', track: null, startBar, bars, title: `新轨道，第 ${startBar} 小节起，配 ${audioNameOf(clip.src)}` }
    }
    const track = song.tracks[index] ?? null
    return { kind: 'place', track, ...spot, title: `${track?.name ?? '新轨道'}，第 ${spot.startBar} 小节起` }
  }

  /** Marks the place for the next clip. New clips begin on a bar and stop before the next clip. */
  setSpot(track: number, bar: number, bars = NEW_CLIP_BARS) {
    const startBar = Math.max(1, Math.floor(bar + 1e-9))
    const room = this.state.song.tracks[track] ? arrange.roomAt(this.state.song, track, startBar, bars) : bars
    this.update({ selected: null, track, spot: { startBar, bars: room } })
  }

  private get selectedClip() {
    const { song, selected } = this.state
    const clip = selected && arrange.clipAt(song, selected)
    return clip && { clip, ref: selected }
  }

  usesOf(src: string) {
    return this.state.song.tracks.flatMap((track) => track.clips).filter((clip) => clip.src === src).length
  }

  removeSelected() {
    if (this.selectedClip) this.removeClip(this.selectedClip.clip.id)
  }

  /** What replaces it would most likely go to the same place. */
  removeClip(id: string) {
    const ref = arrange.findClip(this.state.song, id)
    if (!ref) return
    const { startBar } = arrange.clipAt(this.state.song, ref)!
    this.commit(arrange.removeClip(this.state.song, ref), { selected: null })
    this.setSpot(ref.track, startBar)
  }

  repeatSelected() {
    if (this.selectedClip) this.place(arrange.repeatClip(this.state.song, this.selectedClip.ref))
  }

  copySelected() {
    if (!this.selectedClip) return
    const { clip } = this.selectedClip
    this.copied = { clip, blockBars: this.state.song.blocks[blockIdOf(clip.src) ?? '']?.bars }
  }

  cutSelected() {
    this.copySelected()
    this.removeSelected()
  }

  get canPaste() {
    return this.copied !== null
  }

  /** Lands on the current track, at the playhead unless a bar is given. */
  paste(startBar = this.bar) {
    const { song, track } = this.state
    if (!this.copied || !song.tracks[track]) return
    const { clip, blockBars } = this.copied
    const id = blockIdOf(clip.src)
    // An undo can have taken the block out of the song since it was copied.
    const ready = id ? arrange.withBlock(song, id, song.blocks[id]?.bars ?? blockBars!) : song
    this.place(arrange.addClip(ready, track, { ...clip, startBar }))
    // The next paste goes behind this one.
    if (!this.player.playing) this.seekBar(startBar + clip.bars)
  }

  splitSelected() {
    if (!this.selectedClip) return
    const parts = arrange.splitClip(this.state.song, this.selectedClip.ref, this.bar)
    if (parts) this.place(parts)
    else this.tell('播放头不在选中的片段里。先点标尺，把播放头放到要分割的位置')
  }

  /** `steps` are grid steps in time, `tracks` go down. */
  nudgeSelected(steps: number, tracks: number) {
    if (!this.selectedClip) return
    const { clip, ref } = this.selectedClip
    const to = { track: ref.track + tracks, startBar: clip.startBar + steps * this.grid }
    const next = arrange.moveClip(this.state.song, ref, to)
    this.commit(next.song, { selected: next.ref, merge: 'nudge' })
  }

  private place({ song, ref }: { song: Song; ref: ClipRef }) {
    this.commit(song, { selected: ref })
  }

  changeTrack(index: number, change: Partial<Track>) {
    const song = arrange.withTrack(this.state.song, index, (t) => ({ ...t, ...change }))
    this.commit(song, { merge: `track ${index} ${Object.keys(change)}` })
  }

  addTrack() {
    const { song, track } = arrange.addTrack(this.state.song, `轨道 ${this.state.song.tracks.length + 1}`)
    this.commit(song)
    this.setSpot(track, this.playhead)
  }

  removeTrack(index: number) {
    const { name, clips } = this.state.song.tracks[index]!
    this.commit(arrange.removeTrack(this.state.song, index))
    if (clips.length > 0) this.tell(`已删除轨道“${name}”和上面的 ${clips.length} 个片段。撤销可以恢复`)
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
    this.saveCode(id, code)
    this.queue(id)
  }

  /** Takes over an accepted draft: its code, its sound and its place. */
  take(block: FinishedBlock, { song, ref }: { song: Song; ref: ClipRef }) {
    const { id, recipe } = block
    this.update({ blocks: { ...this.state.blocks, [id]: { ...newBlock(recipe.code), status: 'ready' } } })
    this.saveCode(id, recipe.code)
    this.waiting.delete(id)
    if (this.job?.id === id) this.abandonJob()
    this.keep(block)
    if (song !== this.state.song) this.commit(song, { selected: ref })
  }

  private saveCode(id: string, code: string) {
    this.saver.put(`${id}.js`, () => api.saveCode(id, code))
  }

  private saveRender(id: string, wav: Uint8Array<ArrayBuffer>) {
    this.saver.put(`${id}.wav`, () => api.saveRender(id, wav))
  }

  /** A name that nothing else gets from now on. */
  reserveBlock(wantedName: string) {
    const id = freeId(wantedName, (name) => this.names.blocks.has(folded(name)))
    this.names.blocks.add(folded(id))
    return id
  }

  setBlockBars(id: string, bars: number) {
    this.updateBlock(id, { status: 'waiting' })
    this.commit(arrange.withBlock(this.state.song, id, bars))
  }

  /** Puts a new code clip where the target is. */
  newBlock() {
    const { target } = this
    if (target.kind !== 'place') return
    const { startBar, bars } = target
    const id = this.createBlock('block', NEW_BLOCK)
    const { song, track } = target.track
      ? { song: this.state.song, track: this.state.track }
      : arrange.addTrack(this.state.song, `轨道 ${this.state.song.tracks.length + 1}`)
    this.place(arrange.addClip(arrange.withBlock(song, id, bars), track, { src: blockSrc(id), startBar, bars }))
    this.showPanel('editor', true)
  }

  setTargetBars(bars: number) {
    this.update({ spot: { ...this.state.spot, bars } })
  }

  /** Gives the selected clip its own copy of the code, so editing it leaves the other clips alone. */
  separateSelected() {
    const { song, selected, blocks } = this.state
    const clip = selected && arrange.clipAt(song, selected)
    const from = clip && blockIdOf(clip.src)
    if (!from) return
    const { bars } = song.blocks[from]!
    const id = this.createBlock(from.replace(/-\d+$/, ''), blocks[from]!.draft)
    this.copySound(from, id)
    this.commit(arrange.replaceClip(arrange.withBlock(song, id, bars), selected, { ...clip, src: blockSrc(id) }))
  }

  /** A new block takes over everywhere. The old files stay, so that undo can go back to them. */
  renameBlock(id: string, name: string) {
    const { song, blocks } = this.state
    if (!name.trim() || name === id) return
    const { code, ...rest } = blocks[id]!
    const to = this.createBlock(name, code)
    this.copySound(id, to)
    this.updateBlock(to, rest)
    this.commit(arrange.renameBlock(song, id, to))
  }

  /** The same code sounds the same, so there is nothing to render. */
  private copySound(from: string, to: string) {
    const recipe = this.recipes.get(from)
    const sound = this.sounds.get(blockSrc(from))
    if (!sound || recipe?.code !== this.state.blocks[to]!.code) return
    this.recipes.set(to, recipe)
    this.sounds.set(blockSrc(to), sound)
    const wav = encodeBlockWav(sound.getChannelData(0), sound.getChannelData(1), sound.sampleRate, recipe)
    this.saveRender(to, wav)
  }

  private createBlock(wantedName: string, code: string): string {
    const id = this.reserveBlock(wantedName)
    this.update({ blocks: { ...this.state.blocks, [id]: newBlock(code) } })
    this.saveCode(id, code)
    return id
  }

  // Files in and out

  /** Opens the file dialog. What it brings goes to the target. */
  async importHere() {
    const { target } = this
    const files = await pickFiles()
    if (target.kind !== 'place') return
    const track = this.state.song.tracks.findIndex((t) => t.id === target.track?.id)
    await this.importFiles(files, track < 0 ? null : track, target.startBar)
  }

  /** Files land at the same bar: the first on `track`, the others on new tracks below. */
  async importFiles(files: File[], track: number | null, startBar: number) {
    for (const file of files) {
      await this.attempt(this.importFile(file, track, startBar))
      track = null
    }
  }

  private async importFile(file: File, track: number | null, startBar: number) {
    const title = file.name.replace(/\.\w+$/, '')
    const original = new Uint8Array(await file.arrayBuffer())
    const sound = await this.decode(original).catch(() => {
      throw new Error(`没有导入 ${file.name}：读不出声音。能用的有 WAV、MP3、M4A、FLAC 和 OGG`)
    })
    // A WAV is stored untouched. Everything else becomes one, so that any music program can open the folder.
    const isWav = /^RIFF....WAVE/s.test(String.fromCharCode(...original.subarray(0, 12)))
    const wav = isWav ? original : encode24(sound.getChannelData(0), sound.getChannelData(sound.numberOfChannels - 1), 1)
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
    this.place(arrange.addClip(song, track, { src, startBar, bars }))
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
      this.saveRender(id, wav)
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
      return this.tell('还在渲染，完成后再导出')
    await this.attempt(
      mixdown(song, this.sounds).then(({ wav, turnedDown }) => {
        download(`${name}.wav`, wav)
        const notes = [
          turnedDown > 0 && `已导出。峰值超过 0 dBFS，整体降低了 ${turnedDown.toFixed(1)} dB`,
          silent.length > 0 && `这些片段没有声音，不在导出的文件里：${silent.join('、')}`,
        ].filter((note) => note !== false)
        if (notes.length > 0) this.tell(notes.join('；'), silent.length > 0)
      }),
    )
  }

  canExport(id: string) {
    const { draft, code, status } = this.state.blocks[id]!
    return draft === code && status === 'ready'
  }

  exportBlock(id: string) {
    const recipe = this.recipes.get(id)!
    const sound = this.sounds.get(blockSrc(id))!
    download(`${id}.wav`, encodeBlockWav(sound.getChannelData(0), sound.getChannelData(1), sound.sampleRate, recipe))
  }

  // Transport

  get length() {
    return songBars(this.state.song) * secondsPerBar(this.state.song.bpm)
  }

  toggle() {
    const { loop } = this.state
    if (this.player.playing) this.player.pause()
    else {
      const bar = this.playhead
      if (loop.on && (bar < loop.startBar || bar >= loop.startBar + loop.bars)) this.seekBar(loop.startBar)
      else if (this.player.position >= this.length) this.player.seek(0)
      void this.player.play()
    }
    this.update({ playing: this.player.playing })
  }

  /** Where the playhead is, counted like `startBar`. */
  get playhead() {
    return 1 + this.player.position / secondsPerBar(this.state.song.bpm)
  }

  /** The bar an edit at the playhead goes to. A moving playhead cannot be placed exactly, so the grid helps. */
  private get bar() {
    return 1 + arrange.snap(this.playhead - 1, this.player.playing ? this.grid : arrange.FREE)
  }

  seekBar(bar: number) {
    this.player.seek((bar - 1) * secondsPerBar(this.state.song.bpm))
  }

  setLoop(change: Partial<SessionState['loop']>) {
    const loop = { ...this.state.loop, ...change }
    this.update({ loop })
    this.player.setLoop(loop.on ? loop : null)
  }

  loopSelected() {
    if (this.selectedClip) this.setLoop({ startBar: this.selectedClip.clip.startBar, bars: this.selectedClip.clip.bars, on: true })
  }

  /** Called on every frame while playing, so the song stops by itself at the end. */
  stopAtEnd() {
    if (!this.player.playing || this.player.looping || this.player.position < this.length + 2) return
    this.player.pause()
    this.player.seek(0)
    this.update({ playing: false })
  }

  // Leaving

  /** What would be lost if the page closed now. */
  get isUnsaved() {
    const { save, blocks, song, ai } = this.state
    return save !== 'saved' || ai.proposal !== null || Object.keys(song.blocks).some((id) => blocks[id]!.draft !== blocks[id]!.code)
  }

  /** The song was opened in a newer page. Two pages would overwrite each other's changes. */
  retire() {
    this.saver.stop()
    this.player.pause()
    this.update({ playing: false })
    this.tell('这首歌已经在另一个页面打开，这一页不再保存。请关掉这一页', true)
  }

  // View

  get grid() {
    return arrange.gridAt(this.state.zoom)
  }

  setZoom(pixelsPerBar: number) {
    this.update({ zoom: Math.round(Math.min(ZOOM.max, Math.max(ZOOM.min, pixelsPerBar))) })
  }

  showPanel(panel: 'editor' | 'agent', shown: boolean) {
    this.setPanels({ [panel]: shown })
  }

  setPanels(change: Partial<Panels>) {
    const panels = { ...this.state.panels, ...change }
    localStorage.setItem(PANELS_KEY, JSON.stringify(panels))
    this.update({ panels })
  }

  /** Goes to the field of the agent from anywhere. */
  goToAgent() {
    flushSync(() => this.showPanel('agent', true))
    document.querySelector<HTMLElement>('.ai textarea')!.focus()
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
      this.update({ missing: { ...this.state.missing, [src]: `找不到 ${src}。把文件放回工程文件夹，再刷新页面` } })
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
    this.updateBlock(id, { status: 'rendering', error: undefined })
    try {
      const block = await this.render(this.renderer, job)
      if (job.stale) return
      this.keep(block)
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
    this.updateBlock(id, { status: 'ready', error: undefined })
    this.saveRender(id, wav)
  }

  // Plumbing

  /** Bad news stays until it is closed. */
  tell(text: string, bad = false) {
    clearTimeout(this.messageTimer)
    this.update({ message: { text, bad } })
    if (!bad) this.messageTimer = setTimeout(() => this.dismissMessage(), 6000)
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

function pickFiles(): Promise<File[]> {
  const input = document.createElement('input')
  Object.assign(input, { type: 'file', multiple: true, accept: '.wav,.mp3,.m4a,.aac,.flac,.ogg,.opus' })
  return new Promise((done) => {
    input.onchange = () => done([...input.files!])
    input.oncancel = () => done([])
    input.click()
  })
}

function download(name: string, wav: Uint8Array<ArrayBuffer>) {
  const link = document.createElement('a')
  link.href = URL.createObjectURL(new Blob([wav], { type: 'audio/wav' }))
  link.download = name
  link.click()
  setTimeout(() => URL.revokeObjectURL(link.href), 60_000)
}
