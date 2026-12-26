import superdoughPackage from 'superdough/package.json'
import type { ProjectSnapshot } from '../server/project'
import { encodeBlockWav, isFresh, readRecipe, type Recipe } from '../shared/blockWav'
import {
  audioNameOf,
  audioSrc,
  blockIdOf,
  blockSrc,
  freeId,
  newId,
  MAX_BLOCK_BARS,
  MAX_GAIN,
  NO_MASTER,
  secondsPerBar,
  songBars,
  type Clip,
  type Marker,
  type Master,
  type Point,
  type Song,
  type Track,
} from '../shared/song'
import { flushSync } from 'react-dom'
import type { RoomEvent, Sample } from '../room/protocol'
import { guessTempo, soundOf, speedOf, warpOf } from '../shared/warp'
import { DRUM_RATE, DRUMS } from '../shared/drums'
import * as api from './api'
import type { Choices, PageSettings } from '../shared/settings'
import * as arrange from './arrange'
import { withPoints, type Ride } from './automation'
import { Coauthor, NO_AI, type AiState } from './coauthor'
import { exportSong, type ExportOptions } from './exporter'
import { clearAll, turnAll, type KnobName, type Part } from './knobs'
import { clipNotes, isLoose, piecesOf, readMidi, toMidi, writeMidi, type MidiNote } from './midi'
import { measured } from './measuring'
import { mixdown } from './mixdown'
import { midiOf } from './notes'
import { Player, type Range } from './player'
import { Input } from './recorder'
import { EventReader, Renderer } from './renderer'
import { Saver, type SaveState } from './saver'
import { litSpans, placeOf, type Span } from './sounding'
import { encode24, peakOf, SAMPLE_RATE } from './sound'
import { delayOfMaster } from './mixer'
import { NO_EFFECTS, NO_MASTER_EFFECTS } from './effects'
import { withClipCode, withTrackCode } from './treatment'
import { warp } from './warp'
import { listed, t } from '../shared/text'

const ENGINE = `superdough@${superdoughPackage.version}`
const NEW_DRUMS = 's("bd ~ bd ~, ~ sd ~ sd, hh hh hh hh hh hh hh hh")\n'
const NEW_BLOCK = 'note("c3 e3 g3 b3").s("triangle").decay(.3).sustain(0)\n'
const UNDO_STEPS = 200
const ZOOM = { min: 4, max: 384, start: 56 }
const NEW_CLIP_BARS = 4
/** Longer than between two beats at the slowest tempo that anybody taps. */
const TAP_PAUSE = 2000
const PANELS_KEY = 'panels'
const INPUT_KEY = 'input'
/** The conversation that the next song opens with. */
const CHAT_KEY = 'chat'
/** The dialog that a page left open when it loaded again. */
const DIALOG_KEY = 'music-ide:dialog'
/** Instead of the id of a conversation: a new one. */
export const NO_CHAT = 'new'
/** A take that is shorter was stopped by mistake. In bars. */
const SHORTEST_TAKE = 1 / 16

export interface BlockState {
  /** Saved code. The editor may hold a newer draft. */
  code: string
  draft: string
  status: 'waiting' | 'rendering' | 'ready' | 'failed'
  error?: string
}

export interface SessionState {
  name: string
  canRename: boolean
  song: Song
  blocks: Record<string, BlockState>
  /** The audio files in the song folder, used or not, by name. */
  audio: string[]
  /** Outside sounds that could not be loaded, by src. */
  missing: Record<string, string>
  /** Changed versions of audio that could not be made, by name. */
  warpFailed: string[]
  /** Ids of the selected clips. The editor and the agent work on the first one. */
  picked: string[]
  /** Whose effects the editor shows instead of a clip. */
  effects: 'track' | 'master' | false
  /** Which automation the lanes show, by the id of the track, or `master`. Without an entry it is the volume. */
  rides: Record<string, Ride>
  /** The track that keys and pasted clips go to. */
  track: number
  /** The empty stretch of that track that is selected. Never together with clips. */
  spot: Range | null
  /** Whether the timeline shows what can be put there. */
  offering: boolean
  /** The editor keeps out of the way until there is something to edit. */
  editing: boolean
  /** Pixels per bar. The grid follows from it. */
  zoom: number
  loop: Range & { on: boolean }
  playing: boolean
  /** What is being recorded: on which track, and from which bar on. */
  recording: { track: string; startBar: number } | null
  input: InputSettings
  settings: PageSettings
  /** The folder of the song. */
  place: string
  dialog: DialogName | null
  /** The source that is being listened to in the browser. */
  audition: string | null
  /** The tempo of the taps so far, while they go on. */
  tapped: number | null
  exporting: boolean
  panels: Panels
  message: { text: string; bad: boolean } | null
  ai: AiState
  save: SaveState
}

/** What the editor and the agent work on: code that exists, or a place for new code. */
export type Target =
  | { kind: 'block'; id: string; clip: Clip; title: string }
  | { kind: 'blocks'; ids: string[]; startBar: number; bars: number; title: string }
  /** With `isTrack`, the track is selected, not a stretch of it: this is only where a new clip would go. */
  | { kind: 'place'; track: Track | null; startBar: number; bars: number; title: string; isTrack?: boolean }
  /** Nothing is selected. */
  | { kind: 'song'; title: string }

/** How the page is set up. Kept in this browser, for all songs. */
export interface Panels {
  browser: boolean
  editor: boolean
  agent: boolean
  /** What the editor shows of a clip. */
  tab: 'code' | 'notes' | 'clip'
  /** Whether the knobs stand beside the code. */
  knobs: boolean
  /** The groups of knobs that are folded up. */
  folded: string[]
  /** Height of the editor, in pixels. */
  height: number
  metronome: boolean
  /** Whether the timeline shows the automation over the clips. */
  /** The code of what is heard, instead of the timeline. */
  stage: boolean
  stageView: 'tiles' | 'rows'
  /** 0 to go by the number of tracks. */
  stageColumns: number
  /** Size of the letters, in pixels. */
  stageLetters: number
  automation: boolean
  /** Whether the timeline turns the page while the song plays. */
  follow: boolean
  /** Steps in bars, or chosen by the zoom. */
  grid: 'auto' | 'off' | number
  triplets: boolean
}

const PANELS: Panels = {
  browser: true,
  editor: true,
  agent: true,
  tab: 'code',
  knobs: true,
  folded: [],
  height: 320,
  metronome: false,
  automation: false,
  stage: false,
  stageView: 'tiles',
  stageColumns: 0,
  stageLetters: 14,
  follow: true,
  grid: 'auto',
  triplets: false,
}

/** How to record. It belongs to this computer, not to the song. */
export type SettingsPage = 'general' | 'agent' | 'audio' | 'keys'
export type DialogName = 'export' | 'new' | 'rename' | 'copy' | 'welcome' | 'connect' | `settings ${SettingsPage}`

export interface InputSettings {
  /** Empty for the one that the system uses. */
  device: string
  /** Where the sound goes. Empty for the system's choice as well. */
  output: string
  /** How much sound is worked out in advance. */
  buffer: AudioContextLatencyCategory
  /** Of the metronome, from 0 to 1. */
  clicks: number
  /** Bars of clicks before a recording begins. */
  countIn: 0 | 1 | 2
  /** Whether the input is heard while recording. */
  monitor: boolean
  /** Milliseconds to move recordings forward, on top of what the browser reports. */
  offset: number
}

const INPUT: InputSettings = { device: '', output: '', buffer: 'interactive', clicks: 0.5, countIn: 1, monitor: false, offset: 0 }

/** One step of undo: the arrangement and the code in it belong together. */
interface Moment {
  song: Song
  codes: Record<string, string>
}

interface Change {
  /** The clips that are selected afterwards. Without it, the selection stays. */
  picked?: string[]
  /** Changes with the same name make one step of undo, unless there is a pause between them. */
  merge?: string
  pause?: number
  /** New code of blocks. */
  codes?: Record<string, string>
}

/** The effects of a track are code as well. This is their name where blocks have an id. */
const TRACK = 'track:'
export const effectsOf = (track: Track) => TRACK + track.id
export const MASTER_EFFECTS = `${TRACK}master`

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
  /** Finished sounds by src, for code blocks and outside audio alike. Changed versions of audio stand under the name that `soundOf` gives them. */
  readonly sounds: Map<string, AudioBuffer>
  readonly ai = new Coauthor(this, (change) => this.update({ ai: { ...this.state.ai, ...change } }))
  private readonly saver = new Saver((save) => this.update({ save }))
  private readonly renderer = new Renderer()
  private readonly events = new EventReader()
  /** For looking at the code while it plays. It has a room of its own, so that knobs do not wait for it. */
  private readonly noteReader = new EventReader()
  private readonly noted = new Map<string, { of: string; events: RoomEvent[] | null }>()
  /** The newest code of blocks that are to be played live, while the one before it is worked out. */
  private readonly toPerform = new Map<string, string>()
  private isPreparing = false
  /** What the timeline can do for the menus, while it is there. */
  view?: { zoomIn(): void; zoomOut(): void; zoomToSong(): void }
  /** For the notes of a MIDI file, so that nothing has to wait for a render. */
  private reader?: Renderer
  private readonly listeners = new Set<() => void>()

  private readonly recipes = new Map<string, Recipe>()
  private readonly waiting = new Set<string>()
  private job: { id: string; code: string; bpm: number; bars: number; stale: boolean } | null = null

  private readonly names: { blocks: Set<string>; audio: Set<string> }
  private past: Moment[] = []
  private future: Moment[] = []
  private lastMerge?: { key: string; time: number }
  private messageTimer?: ReturnType<typeof setTimeout>
  private copied: { clip: Clip; blockBars?: number; row: number }[] = []
  /** While a knob is held: the code from before, and whose code was applied then. */
  private held: { codes: Record<string, string>; clean: string[]; name: string } | null = null
  private isWarping = false
  /** The recording that is going on, and when the song was where. */
  private tape: { input: Input; at: number; from: number } | null = null
  private isOpening = false
  private taps: number[] = []
  private tapTimer?: ReturnType<typeof setTimeout>

  private constructor(
    public state: SessionState,
    readonly player: Player,
    sounds: Map<string, AudioBuffer>,
    names: ProjectSnapshot['names'],
  ) {
    this.sounds = sounds
    player.setMetronome(state.panels.metronome)
    player.setClickVolume(state.input.clicks, false)
    this.names = { blocks: new Set(names.blocks.map(folded)), audio: new Set(names.audio.map(folded)) }
  }

  static async open(): Promise<Session> {
    const [{ name, canRename = false, place = '', song, blocks, names, chats }, settings] = await Promise.all([api.loadProject(), api.loadSettings()])
    const sounds = new Map<string, AudioBuffer>()
    const input: InputSettings = { ...INPUT, ...JSON.parse(localStorage.getItem(INPUT_KEY) ?? '{}') }
    const session = new Session(
      {
        name,
        canRename,
        place,
        settings,
        dialog: settings.isWelcomed ? (sessionStorage.getItem(DIALOG_KEY) as DialogName | null) : 'welcome',
        song,
        blocks: Object.fromEntries(Object.entries(blocks).map(([id, { code }]) => [id, newBlock(code)])),
        audio: names.audio,
        missing: {},
        warpFailed: [],
        picked: [],
        effects: false,
        rides: {},
        track: 0,
        spot: null,
        offering: false,
        editing: false,
        zoom: ZOOM.start,
        loop: { startBar: 1, bars: 4, on: false },
        playing: false,
        recording: null,
        input,
        audition: null,
        tapped: null,
        exporting: false,
        // Automation is a way of working on one song, not a setting.
        panels: { ...PANELS, ...JSON.parse(localStorage.getItem(PANELS_KEY) ?? '{}'), automation: false, stage: false },
        message: null,
        ai: { ...NO_AI, chats },
        save: 'saved',
      },
      await Player.create(song, sounds, input.buffer),
      sounds,
      names,
    )
    for (const [id, { code, recipe }] of Object.entries(blocks)) {
      if (recipe && isFresh(recipe, code, song.bpm, song.blocks[id]!.bars)) void session.useStoredSound(id, recipe)
      else session.queue(id)
    }
    if (session.state.input.output) void session.useOutput()
    session.player.onLost = () => {
      session.update({ playing: false })
      session.tell(t('声音设备出错，已暂停。请重新播放'), true)
    }
    session.ai.prepare()
    sessionStorage.removeItem(DIALOG_KEY)
    const wanted = sessionStorage.getItem(CHAT_KEY)
    sessionStorage.removeItem(CHAT_KEY)
    const chat = wanted ?? chats[0]?.id
    if (chat && chat !== NO_CHAT) void session.ai.openChat(chat)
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
  commit(song: Song, { picked, merge, pause = 1000, codes = {} }: Change = {}) {
    const now = Date.now()
    const merged = merge !== undefined && this.lastMerge?.key === merge && now - this.lastMerge.time < pause
    if (!merged) this.past = [...this.past, this.moment].slice(-UNDO_STEPS)
    this.future = []
    this.lastMerge = merge === undefined ? undefined : { key: merge, time: now }
    this.adopt({ song, codes }, picked)
  }

  get canUndo() {
    return this.past.length > 0
  }

  get canRedo() {
    return this.future.length > 0
  }

  undo() {
    if (this.isLocked) return
    const moment = this.past.pop()
    if (!moment) return
    this.future.push(this.moment)
    this.lastMerge = undefined
    this.adopt(moment)
  }

  redo() {
    if (this.isLocked) return
    const moment = this.future.pop()
    if (!moment) return
    this.past.push(this.moment)
    this.adopt(moment)
  }

  private get moment(): Moment {
    const { song, blocks } = this.state
    return { song, codes: Object.fromEntries(Object.entries(blocks).map(([id, { code }]) => [id, code])) }
  }

  /** Without a new selection, the old one stays on its clips and its track, wherever they are now. */
  private adopt({ song, codes }: Moment, picked?: string[]) {
    const old = this.state
    const same = song.tracks.findIndex((t) => t.id === old.song.tracks[old.track]?.id)
    const still = (picked ?? old.picked).filter((id) => arrange.findClip(song, id))
    const to = picked && arrange.findClip(song, still[0])?.track
    const track = to ?? (same >= 0 ? same : Math.max(0, Math.min(old.track, song.tracks.length - 1)))
    const { spot } = old
    const isFree = spot !== null && still.length === 0 && same === track && arrange.isEmpty(song, track, spot)
    this.update({
      song,
      blocks: this.withCodes(codes),
      picked: still,
      effects: picked === undefined && (old.effects === 'master' || same >= 0) && old.effects,
      track,
      spot: isFree ? spot : null,
      offering: isFree && old.offering,
    })
    this.followSong()
    this.update({ playing: this.player.playing })
    this.ai.songChanged()
    for (const id of Object.keys(song.blocks)) this.refresh(id)
    if (song !== old.song) this.saver.put('song.json', () => api.saveSong(this.state.song))
  }

  /** Text that was typed but not applied stays where it is. */
  private withCodes(codes: Record<string, string>) {
    const blocks = { ...this.state.blocks }
    for (const [id, code] of Object.entries(codes)) {
      const old = blocks[id]!
      if (old.code === code) continue
      blocks[id] = { code, draft: old.draft === old.code ? code : old.draft, status: 'waiting' }
      this.saveCode(id, code)
      this.performLive(id, code)
    }
    return blocks
  }

  /** The player gets the song, together with the draft that is being tried. */
  followSong() {
    const { song, ai } = this.state
    this.player.setSong(ai.proposal?.hearing === 'after' ? this.ai.withDraft(song) : song)
    void this.warpAll()
  }

  /** The editor and the agent go to the first of them. */
  pick(picked: string[]) {
    const track = arrange.findClip(this.state.song, picked[0])?.track ?? this.state.track
    this.update({ picked, track, effects: false, spot: null, offering: false })
  }

  /** Back to the whole song. */
  clearSelection() {
    this.update({ picked: [], effects: false, spot: null, offering: false })
  }

  get hasSelection() {
    const { picked, spot, effects } = this.state
    return picked.length > 0 || spot !== null || effects !== false
  }

  togglePick(id: string) {
    const { picked } = this.state
    this.pick(picked.includes(id) ? picked.filter((other) => other !== id) : [...picked, id])
  }

  /** All clips, or those on one track, or those with the same source. */
  pickAll({ track, src }: { track?: number; src?: string } = {}) {
    const clips = this.state.song.tracks.flatMap((t, i) => (track === undefined || track === i ? t.clips : []))
    this.pick(clips.filter((clip) => src === undefined || clip.src === src).map((clip) => clip.id))
  }

  goToTrack(track: number) {
    this.update({ track, effects: this.state.effects === 'track' && track === this.state.track && 'track' })
  }

  /** Selects the whole track: the editor shows its effects, and the agent works on everything in it. */
  selectTrack(track: number) {
    this.update({ track, picked: [], spot: null, offering: false, effects: 'track' })
  }

  showEffects(track: number, shown = true) {
    if (!shown) return this.clearSelection()
    this.selectTrack(track)
    this.showPanel('editor', true)
  }

  /** Goes from page to page in the editor. What is selected stays selected. */
  showTab(tab: Panels['tab'] | 'effects') {
    const { effects, picked, track } = this.state
    if (tab === 'effects') return this.update({ effects: effects || 'track' })
    this.setPanels({ tab })
    if (effects && picked.length === 0 && this.state.song.tracks[track]?.clips.length) this.pickAll({ track })
    else this.update({ effects: false })
  }

  showMasterEffects(shown = true) {
    this.update({ picked: [], spot: null, offering: false, effects: shown && 'master' })
    if (shown) this.showPanel('editor', true)
  }

  /** What is selected, or the whole song. The timeline, the editor and the agent all go by this. */
  get target(): Target {
    const { song, spot, track: index, effects } = this.state
    // Beside the effects of a track, the agent works on everything that the track plays.
    const isTrack = effects === 'track' && this.state.picked.length === 0
    const clips = isTrack ? (song.tracks[index]?.clips ?? []) : this.pickedClips
    const coded = clips.filter(({ src }) => blockIdOf(src))
    const ids = [...new Set(coded.map(({ src }) => blockIdOf(src)!))]
    if (ids.length > 1) {
      const startBar = Math.min(...coded.map((c) => c.startBar))
      const on = song.tracks.filter((t) => t.clips.some((c) => coded.includes(c)))
      return {
        kind: 'blocks',
        ids,
        startBar,
        bars: Math.max(...coded.map((c) => c.startBar + c.bars)) - startBar,
        title: t('{0}{1} 个代码块', on.length === 1 ? `${on[0]!.name} · ` : '', ids.length).trim(),
      }
    }
    const clip = isTrack || ids.length > 0 ? coded[0] : this.selectedClip?.clip
    const id = clip && blockIdOf(clip.src)
    if (id) return { kind: 'block', id, clip, title: id }
    if (clip) {
      const startBar = Math.floor(clip.startBar + 1e-9)
      const bars = Math.min(MAX_BLOCK_BARS, Math.max(1, Math.ceil(clip.bars - 1e-9)))
      return { kind: 'place', track: null, startBar, bars, title: t('新轨道 · {0}', barsLabel(startBar, bars)) }
    }
    const track = song.tracks[index] ?? null
    const place = isTrack && track ? { startBar: this.freeBar(index, 1), bars: NEW_CLIP_BARS } : spot
    if (!place || !track) return { kind: 'song', title: t('整首歌') }
    return { kind: 'place', track, ...place, isTrack, title: isTrack ? track.name : `${track.name} · ${barsLabel(place.startBar, place.bars)}` }
  }

  /** The first whole bar from `bar` on that no clip of the track covers. */
  private freeBar(track: number, bar: number): number {
    const clips = this.state.song.tracks[track]?.clips ?? []
    let free = Math.max(1, Math.floor(bar + 1e-9))
    for (let hit; (hit = clips.find((c) => c.startBar < free + 1 - 1e-9 && free < c.startBar + c.bars - 1e-9)); ) free = Math.ceil(hit.startBar + hit.bars - 1e-9)
    return free
  }

  /** Selects an empty stretch, in whole bars, and stops before the next clip. */
  setSpot(track: number, bar: number, bars = NEW_CLIP_BARS, offering = false) {
    const startBar = Math.max(1, Math.floor(bar + 1e-9))
    const room = this.state.song.tracks[track] ? arrange.roomAt(this.state.song, track, startBar, bars) : bars
    this.update({ picked: [], effects: false, track, spot: { startBar, bars: room }, offering })
  }

  /** The first of the selected clips. */
  get selectedClip() {
    const { song, picked } = this.state
    const ref = arrange.findClip(song, picked[0])
    return ref && { clip: arrange.clipAt(song, ref)!, ref }
  }

  get pickedClips(): Clip[] {
    const { song, picked } = this.state
    return song.tracks.flatMap((track) => track.clips).filter((clip) => picked.includes(clip.id))
  }

  usesOf(src: string) {
    return arrange.usesOf(this.state.song, src).length
  }

  renamePicked(name: string) {
    this.commit(arrange.renameClips(this.state.song, this.state.picked, name))
  }

  colorPicked(color: number | null) {
    this.commit(arrange.colorClips(this.state.song, this.state.picked, color))
  }

  /** Changes every selected clip. `name` makes one step of undo out of one movement. */
  changePicked(change: (clip: Clip) => Partial<Clip>, name?: string) {
    const { song, picked } = this.state
    if (picked.length > 0) this.commit(arrange.changeClips(song, picked, change), { merge: name && `${name} ${picked}` })
  }

  /** Off if any of them is on. */
  mutePicked() {
    const isOn = this.pickedClips.some((clip) => !clip.mute)
    this.changePicked(() => ({ mute: isOn || undefined }))
  }

  reversePicked() {
    const { song, picked } = this.state
    if (picked.length > 0) this.commit(arrange.reverseClips(song, picked, (clip) => this.barsOf(clip)))
  }

  /** How many bars the whole sound of a clip takes. 0 while it is not there yet. */
  barsOf(clip: Clip) {
    const { bpm } = this.state.song
    return (this.sounds.get(clip.src)?.duration ?? 0) / speedOf(clip, bpm) / secondsPerBar(bpm)
  }

  /** New code for the treatment of every selected clip. Throws what is wrong with it. */
  treatPicked(code: string) {
    const { song, picked } = this.state
    this.commit(withClipCode(song, picked, code, (clip) => this.barsOf(clip)))
  }

  /** New code for a track, or for the master: effects, sidechain and automation. */
  treatTrack(index: number | null, code: string) {
    const { song } = this.state
    const next = index === null ? { ...song, master: withTrackCode(song.master ?? NO_MASTER, code, null) } : arrange.withTrack(song, index, (t) => withTrackCode(t, code, song.tracks))
    this.commit(next, { merge: `treat ${index}` })
  }

  /** Audio stretches along with the tempo of the song, or runs at its own speed again. Without a tempo, a fitting one is taken. */
  followPicked(isOn: boolean, tempo?: number) {
    const { song, picked } = this.state
    if (tempo !== undefined && !(tempo >= 20 && tempo <= 400)) return
    const guess = (clip: Clip) => Math.min(400, Math.max(20, guessTempo(this.sounds.get(clip.src)?.duration ?? 0, song.bpm)))
    this.commit(arrange.followTempo(song, picked, (clip) => (isOn ? (tempo ?? clip.tempo ?? guess(clip)) : undefined)))
  }

  /** What replaces a single clip would most likely go to the same place. */
  removeSelected() {
    const { picked } = this.state
    if (picked.length === 1) this.removeClip(picked[0]!)
    else if (picked.length > 1) this.commit(arrange.removeClips(this.state.song, picked), { picked: [] })
  }

  removeClip(id: string) {
    const ref = arrange.findClip(this.state.song, id)
    if (!ref) return
    const { startBar } = arrange.clipAt(this.state.song, ref)!
    this.commit(arrange.removeClips(this.state.song, [id]), { picked: [] })
    this.setSpot(ref.track, startBar)
  }

  repeatSelected() {
    const { song, picked } = this.state
    if (picked.length === 0) return
    const next = arrange.repeatClips(song, picked)
    this.commit(next.song, { picked: next.ids })
  }

  copySelected() {
    const { song } = this.state
    if (this.pickedClips.length === 0) return
    this.copied = this.pickedClips.map((clip) => ({
      clip,
      blockBars: song.blocks[blockIdOf(clip.src) ?? '']?.bars,
      row: arrange.findClip(song, clip.id)!.track,
    }))
  }

  cutSelected() {
    this.copySelected()
    this.removeSelected()
  }

  get canPaste() {
    return this.copied.length > 0
  }

  /** Lands on the current track, at the playhead unless a bar is given. Several clips keep their distances. */
  paste(startBar = this.state.spot?.startBar ?? this.bar) {
    const { copied } = this
    let { song } = this.state
    if (copied.length === 0 || !song.tracks[this.state.track]) return
    const first = Math.min(...copied.map(({ clip }) => clip.startBar))
    const end = Math.max(...copied.map(({ clip }) => clip.startBar + clip.bars))
    const top = Math.min(...copied.map(({ row }) => row))
    const picked = copied.map(({ clip, blockBars, row }) => {
      const id = blockIdOf(clip.src)
      // An undo can have taken the block out of the song since it was copied.
      if (id) song = arrange.withBlock(song, id, song.blocks[id]?.bars ?? blockBars!)
      const track = Math.min(song.tracks.length - 1, this.state.track + row - top)
      const next = arrange.addClip(song, track, { ...clip, id: undefined, startBar: startBar + clip.startBar - first })
      song = next.song
      return arrange.clipAt(song, next.ref)!.id
    })
    this.commit(song, { picked })
    // The next paste goes behind this one.
    if (!this.player.playing) this.seekBar(startBar + end - first)
  }

  /** Cuts every selected clip that the playhead is in. */
  splitSelected() {
    let { song } = this.state
    const { picked } = this.state
    if (picked.length === 0) return
    const behind = picked.flatMap((id) => {
      const parts = arrange.splitClip(song, arrange.findClip(song, id)!, this.bar)
      if (!parts) return []
      song = parts.song
      return arrange.clipAt(song, parts.ref)!.id
    })
    if (behind.length > 0) this.commit(song, { picked: behind })
    else this.tell(t('播放头不在选中的片段内'))
  }

  /** `steps` are grid steps in time, `tracks` go down. */
  nudgeSelected(steps: number, tracks: number) {
    const { song, picked } = this.state
    if (picked.length === 0) return
    const next = arrange.moveClips(song, picked, { bars: steps * (this.state.panels.grid === 'off' ? 1 / 16 : this.grid), tracks })
    this.commit(next.song, { picked, merge: 'nudge' })
  }

  private place({ song, ref }: { song: Song; ref: arrange.ClipRef }) {
    this.commit(song, { picked: [arrange.clipAt(song, ref)!.id] })
  }

  changeTrack(index: number, change: Partial<Track>) {
    const song = arrange.withTrack(this.state.song, index, (t) => ({ ...t, ...change }))
    this.commit(song, { merge: `track ${index} ${Object.keys(change)}` })
  }

  addTrack() {
    const { song, track } = arrange.addTrack(this.state.song, t('轨道 {0}', this.state.song.tracks.length + 1))
    this.commit(song)
    this.update({ track, picked: [], effects: false, spot: null, offering: false })
  }

  changeMaster(change: Partial<Master>) {
    const { song } = this.state
    this.commit({ ...song, master: { ...(song.master ?? NO_MASTER), ...change } }, { merge: `master ${Object.keys(change)}` })
  }

  /** Without a track, of the master. */
  changePoints(index: number | null, ride: Ride, points: Point[]) {
    const { song } = this.state
    if (index === null) this.commit({ ...song, master: withPoints(song.master ?? NO_MASTER, ride, points) })
    else this.commit(arrange.withTrack(song, index, (track) => withPoints(track, ride, points)))
  }

  /** Shows a lane, for example from the menu of its knob. */
  showRide(id: string, ride: Ride) {
    this.update({ rides: { ...this.state.rides, [id]: ride } })
    this.setPanels({ automation: true })
  }

  /** This track alone, or all of them again. */
  soloOnly(index: number) {
    const { song } = this.state
    const isAlone = song.tracks.every((t, i) => t.solo === (i === index))
    this.commit({ ...song, tracks: song.tracks.map((t, i) => (t.solo === (!isAlone && i === index) ? t : { ...t, solo: !isAlone && i === index })) })
  }

  moveTrack(index: number, to: number) {
    if (to >= 0 && to < this.state.song.tracks.length && to !== index) this.commit(arrange.moveTrack(this.state.song, index, to))
  }

  duplicateTrack(index: number) {
    this.commit(arrange.duplicateTrack(this.state.song, index))
    this.goToTrack(index + 1)
  }

  // Time and markers

  insertTime() {
    this.commit(arrange.insertTime(this.state.song, this.state.loop))
  }

  deleteTime() {
    this.commit(arrange.deleteTime(this.state.song, this.state.loop))
  }

  duplicateTime() {
    this.commit(arrange.duplicateTime(this.state.song, this.state.loop))
  }

  addMarker(bar = this.bar) {
    const { song } = this.state
    this.commit(arrange.addMarker(song, bar, t('标记 {0}', (song.markers?.length ?? 0) + 1)))
  }

  changeMarker(id: string, change: Partial<Marker> | null, merge?: string) {
    this.commit(arrange.changeMarker(this.state.song, id, change), { merge })
  }

  loopSection(id: string) {
    const section = arrange.sectionAt(this.state.song, id)
    if (section) this.setLoop({ ...section, on: true })
  }

  /** To the next marker, or the one before. While playing, the one that has only just gone by does not count. */
  goToMarker(step: 1 | -1) {
    const slack = this.player.playing ? 0.25 : 1e-6
    const bars = [1, ...arrange.markersOf(this.state.song).map((m) => m.bar)]
    const to = step > 0 ? bars.find((bar) => bar > this.playhead + 1e-6) : bars.findLast((bar) => bar < this.playhead - slack)
    if (to !== undefined) this.seekBar(to)
  }

  removeTrack(index: number) {
    const { name, clips } = this.state.song.tracks[index]!
    this.commit(arrange.removeTrack(this.state.song, index))
    if (clips.length > 0) this.tell(t('已删除轨道“{0}”和 {1} 个片段', name, clips.length))
  }

  setTempo(bpm: number) {
    if (this.isLocked) return
    if (bpm >= 20 && bpm <= 400 && bpm !== this.state.song.bpm) this.commit(arrange.withTempo(this.state.song, bpm))
  }

  // Blocks

  /** Changes from the notes are heard at once, unless the code has changes that nobody has applied yet. */
  rewrite(id: string, code: string) {
    const { draft, code: applied } = this.state.blocks[id]!
    if (draft === applied) this.commit(this.state.song, { codes: { [id]: code } })
    else this.edit(id, code)
  }

  edit(id: string, draft: string) {
    this.updateBlock(id, { draft })
  }

  /** Saves the draft and renders this block, and only this block. */
  apply(id: string) {
    const { draft, code, status } = this.state.blocks[id]!
    if (draft !== code) this.commit(this.state.song, { codes: { [id]: draft } })
    else if (status === 'failed') this.queue(id)
  }

  /** Changes the code of blocks as one step, whatever is in the editor. */
  applyCodes(codes: Record<string, string>, song = this.state.song) {
    for (const id of Object.keys(codes)) this.edit(id, this.state.blocks[id]!.code)
    this.commit(song, { codes })
  }

  /** Takes over accepted drafts: their code, their sound and their place. */
  take(drafts: FinishedBlock[], { song, ref }: { song: Song; ref: arrange.ClipRef }) {
    for (const block of drafts) {
      const { id, recipe } = block
      if (!this.state.blocks[id]) {
        this.update({ blocks: { ...this.state.blocks, [id]: newBlock(recipe.code) } })
        this.saveCode(id, recipe.code)
      }
      this.updateBlock(id, { draft: this.state.blocks[id]!.code })
      // With its sound at hand, the new code does not have to be rendered again.
      this.keep(block)
    }
    const codes = Object.fromEntries(drafts.map(({ id, recipe }) => [id, recipe.code]))
    const isMany = drafts.length > 1
    this.commit(song, { codes, picked: isMany ? undefined : [arrange.clipAt(song, ref)!.id] })
  }

  // Knobs

  /** The code behind a knob: of a block, or the effects of a track. */
  codeAt(id: string) {
    if (!id.startsWith(TRACK)) return this.state.blocks[id]!.draft
    if (id === MASTER_EFFECTS) return this.state.song.master?.fx ?? NO_MASTER_EFFECTS
    return this.state.song.tracks.find((t) => effectsOf(t) === id)?.fx ?? NO_EFFECTS
  }

  holdKnob(parts: Part[]) {
    const codes = Object.fromEntries(parts.map(({ id }) => [id, this.codeAt(id)]))
    // Code with changes that are not applied yet stays that way: only its owner knows whether it is ready.
    const clean = Object.keys(codes).filter((id) => id.startsWith(TRACK) || this.state.blocks[id]!.code === codes[id])
    this.held = { codes, clean, name: `knob ${newId()}` }
    if (clean.some((id) => !id.startsWith(TRACK))) {
      this.events.warmUp()
      void this.player.live.start()
    }
  }

  /** `by` is counted from where the knob was when it was taken, in parts of its whole way. */
  turnKnob(parts: Part[], knob: KnobName, by: number) {
    if (this.held) this.write(turnAll(this.held.codes, parts, knob, by), false)
  }

  letGoOfKnob() {
    if (!this.held) return
    const { codes, clean } = this.held
    this.write(Object.fromEntries(Object.keys(codes).map((id) => [id, this.codeAt(id)])), true)
    this.held = null
    // Back where it was, there is nothing to render.
    for (const id of clean) if (this.state.blocks[id]?.status === 'ready') this.stopPerforming(id)
  }

  clearKnob(parts: Part[], knob: KnobName) {
    this.holdKnob(parts)
    this.write(clearAll(this.held!.codes, parts, knob), true)
    this.held = null
  }

  /** The code follows the knob at once, and so does the sound: it is played live. The render comes when the knob is let go. */
  private write(codes: Record<string, string>, isFinal: boolean) {
    const { clean, name } = this.held!
    const blocks = Object.keys(codes).filter((id) => !id.startsWith(TRACK))
    for (const id of blocks) if (codes[id] !== this.state.blocks[id]!.draft) this.edit(id, codes[id]!)
    for (const id of blocks) if (clean.includes(id)) this.performLive(id, codes[id]!)
    const ready = Object.fromEntries(blocks.filter((id) => clean.includes(id) && isFinal).map((id) => [id, codes[id]!]))
    let { song } = this.state
    const master = codes[MASTER_EFFECTS]
    if (master !== undefined && master !== this.codeAt(MASTER_EFFECTS)) song = { ...song, master: { ...(song.master ?? NO_MASTER), fx: master } }
    for (const [i, track] of song.tracks.entries()) {
      const fx = codes[effectsOf(track)]
      if (fx !== undefined && fx !== (track.fx ?? NO_EFFECTS)) song = arrange.withTrack(song, i, (t) => ({ ...t, fx }))
    }
    const isNew = song !== this.state.song || Object.keys(ready).some((id) => ready[id] !== this.state.blocks[id]!.code)
    if (isNew) this.commit(song, { codes: ready, merge: name, pause: Infinity })
  }

  /** Plays a block with this code right away, without waiting for a render. */
  private performLive(id: string, code: string) {
    // Nobody hears it now, and the render will be there first.
    if (!this.state.playing) return
    this.toPerform.set(id, code)
    void this.prepare()
  }

  private stopPerforming(id: string) {
    this.toPerform.delete(id)
    this.player.replace(blockSrc(id))
  }

  private async prepare() {
    if (this.isPreparing) return
    this.isPreparing = true
    for (const [id, code] of this.toPerform) {
      this.toPerform.delete(id)
      const { song, audio } = this.state
      const bars = song.blocks[id]?.bars
      if (bars === undefined) continue
      try {
        const [events] = await Promise.all([this.events.read({ code, bpm: song.bpm, bars }), this.player.live.start()])
        // Its worklet would have to evaluate text, which this page does not allow.
        if (events.some(({ value }) => value.s === 'bytebeat')) continue
        const named = audio.filter((name) => this.sounds.has(audioSrc(name)) && events.some(({ value }) => String(value.s).toLowerCase() === name.toLowerCase()))
        await this.player.live.provide(Object.fromEntries(named.map((name) => [name, this.sounds.get(audioSrc(name))!])))
        const isOver = this.recipes.get(id)?.code === code && !this.held
        if (!isOver) this.player.playLive(blockSrc(id), events)
      } catch {
        // The render tells what is wrong with the code.
      }
    }
    this.isPreparing = false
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

  /** For a draft from an earlier visit. */
  keepName(id: string) {
    this.names.blocks.add(folded(id))
  }

  setBlockBars(id: string, bars: number) {
    this.updateBlock(id, { status: 'waiting' })
    this.commit(arrange.withBlock(this.state.song, id, bars))
  }

  /** Puts a new code clip where the target is. */
  newBlock(kind: 'notes' | 'drums' = 'notes') {
    const { startBar, bars, track: on } = this.somewhere()
    const length = blockBarsFor(bars)
    const id = kind === 'drums' ? this.createBlock('drums', NEW_DRUMS) : this.createBlock(on?.name.replace(/\s+/g, '') || 'block', NEW_BLOCK)
    const { song, track } = on
      ? { song: this.state.song, track: this.state.track }
      : arrange.addTrack(this.state.song, t('轨道 {0}', this.state.song.tracks.length + 1))
    this.place(arrange.addClip(arrange.withBlock(song, id, length), track, { src: blockSrc(id), startBar, bars }))
    this.setPanels({ editor: true, tab: kind === 'drums' ? 'notes' : this.state.panels.tab === 'clip' ? 'code' : this.state.panels.tab })
  }

  /** The selected place, or else the next free one on the current track, from the playhead on. */
  private somewhere(): Extract<Target, { kind: 'place' }> {
    const { target } = this
    if (target.kind === 'place') return target
    const { track: index, song } = this.state
    const startBar = this.freeBar(index, this.playhead)
    const track = song.tracks[index] ?? null
    return { kind: 'place', track, startBar, bars: track ? arrange.roomAt(song, index, startBar, NEW_CLIP_BARS) : NEW_CLIP_BARS, title: '' }
  }

  setOffering(offering: boolean) {
    this.update({ offering })
  }

  /** Gives the selected clips a copy of the code that is theirs alone, so editing it leaves the other clips as they are. */
  separateSelected() {
    const { song, blocks } = this.state
    const src = this.selectedClip?.clip.src
    const from = src && blockIdOf(src)
    if (!from) return
    const id = this.createBlock(from.replace(/-\d+$/, ''), blocks[from]!.draft)
    this.copySound(from, id)
    const mine = this.pickedClips.filter((clip) => clip.src === src)
    const next = mine.reduce(
      (now, clip) => arrange.replaceClip(now, arrange.findClip(now, clip.id)!, { ...clip, src: blockSrc(id) }),
      arrange.withBlock(song, id, song.blocks[from]!.bars),
    )
    this.commit(next, { picked: mine.map((clip) => clip.id) })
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
    const target = this.somewhere()
    const files = await pickFiles()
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
    if (/\.midi?$/i.test(file.name)) return this.importMidi(file.name, title, original, track, startBar)
    const sound = await this.decode(original).catch(() => {
      throw new Error(t('无法导入 {0}。支持 WAV、MP3、M4A、FLAC、OGG 和 MIDI', file.name))
    })
    // A WAV is stored untouched. Everything else becomes one, so that any music program can open the folder.
    const isWav = /^RIFF....WAVE/s.test(String.fromCharCode(...original.subarray(0, 12)))
    const wav = isWav ? original : encode24({ left: sound.getChannelData(0), right: sound.getChannelData(sound.numberOfChannels - 1) })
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

  /** Every track of the file becomes a track with blocks of code. The file sets the tempo only if there is nothing yet that it could upset. */
  private importMidi(name: string, title: string, file: Uint8Array<ArrayBuffer>, track: number | null, startBar: number) {
    let read
    try {
      read = readMidi(file)
    } catch (e) {
      throw new Error(t('无法导入 {0}：{1}', name, e instanceof RangeError ? t('文件不完整') : (e as Error).message))
    }
    const parts = read.tracks.map((t) => ({ ...t, pieces: piecesOf(t, MAX_BLOCK_BARS) })).filter(({ pieces }) => pieces.length > 0)
    if (parts.length === 0) throw new Error(t('{0} 里没有音符', name))
    let { song } = this.state
    const bpm = read.bpm && Math.round(read.bpm * 100) / 100
    if (bpm && bpm >= 20 && bpm <= 400 && songBars(song) === 0) song = arrange.withTempo(song, bpm)
    const picked: string[] = []
    for (const { name: own, isDrums, pieces } of parts) {
      const label = own || (isDrums ? t('鼓') : title)
      let to = track
      track = null
      if (to === null || to >= song.tracks.length) ({ song, track: to } = arrange.addTrack(song, label))
      // What repeats shares its code.
      const known = new Map<string, string>()
      for (const { startBar: at, bars, code } of pieces) {
        const key = `${bars} ${code}`
        const id = known.get(key) ?? this.createBlock(label, code)
        known.set(key, id)
        const next = arrange.addClip(arrange.withBlock(song, id, bars), to, { src: blockSrc(id), startBar: startBar + at, bars })
        song = next.song
        picked.push(arrange.clipAt(song, next.ref)!.id)
      }
    }
    this.commit(song, { picked })
    const loose = parts.filter(isLoose).map((part) => part.name || title)
    if (loose.length > 0) this.tell(t('已量化到网格：{0}', listed(loose)))
  }

  /** The notes of one block as a MIDI file. */
  async exportBlockMidi(id: string) {
    await this.attempt(
      this.notesOf(id).then((notes) => {
        if (notes.length === 0) return this.tell(t('没有可以导出的音符'), true)
        this.downloadMidi(id, [{ name: id, notes }])
      }),
    )
  }

  /** All tracks with code. Audio has no notes. */
  async exportMidi(range?: Range) {
    const { song, name } = this.state
    this.update({ exporting: true })
    await this.attempt(
      (async () => {
        const notes = new Map<string, MidiNote[]>()
        for (const id of new Set(song.tracks.flatMap((t) => t.clips.flatMap((c) => blockIdOf(c.src) ?? [])))) notes.set(id, await this.notesOf(id))
        const tracks = song.tracks.map((t) => ({
          name: t.name,
          notes: t.clips.flatMap((clip) => clipNotes(clip, notes.get(blockIdOf(clip.src) ?? '') ?? [], song.blocks[blockIdOf(clip.src) ?? '']?.bars ?? 1, range)),
        }))
        const used = tracks.filter((t) => t.notes.length > 0)
        if (used.length === 0) return this.tell(t('没有可以导出的音符'), true)
        this.downloadMidi(name, used)
      })(),
    )
    this.update({ exporting: false })
  }

  private downloadMidi(name: string, tracks: { name: string; notes: MidiNote[] }[]) {
    download(`${name}.mid`, new Blob([writeMidi(this.state.song.bpm, tracks)], { type: 'audio/midi' }))
  }

  private async notesOf(id: string): Promise<MidiNote[]> {
    this.reader ??= new Renderer()
    const { song, blocks } = this.state
    const notes = await this.reader.notes({ code: blocks[id]!.code, bpm: song.bpm, bars: song.blocks[id]!.bars }).catch((e: Error) => {
      throw new Error(`${id}：${e.message}`)
    })
    return notes.flatMap((note) => toMidi(note) ?? [])
  }

  /** Puts code or audio that the song folder already has on the timeline. */
  async addClip(src: string, track: number | null, startBar: number) {
    if (!this.sounds.has(src) && audioNameOf(src)) await this.loadOutsideAudio(src)
    const id = blockIdOf(src)
    let { song } = this.state
    const sound = this.sounds.get(src)
    const bars = id ? song.blocks[id]?.bars : sound && sound.duration / secondsPerBar(song.bpm)
    if (bars === undefined) return this.tell(this.state.missing[src] ?? t('找不到 {0}', src), true)
    if (track === null || track >= song.tracks.length) ({ song, track } = arrange.addTrack(song, id ?? audioNameOf(src)!))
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
    this.update({ audio: [...this.state.audio, name] })
    this.sounds.set(audioSrc(name), sound)
    return { src: audioSrc(name), bars: sound.duration / secondsPerBar(this.state.song.bpm) }
  }

  /** Puts the selected clips together into one piece of audio on each track, gains and fades included. */
  async bouncePicked() {
    const { picked } = this.state
    if (this.isSilent(this.pickedClips)) return
    const bounced: string[] = []
    for (const { id: track } of this.state.song.tracks) {
      const { song } = this.state
      const clips = song.tracks.find((t) => t.id === track)?.clips.filter((c) => picked.includes(c.id)) ?? []
      if (clips.length === 0) continue
      const startBar = Math.min(...clips.map((c) => c.startBar))
      const alone = { ...song, tracks: song.tracks.map((t) => ({ ...t, mute: false, clips: t.id === track ? clips.map((c) => ({ ...c, startBar: c.startBar - startBar + 1 })) : [] })) }
      const sound = await mixdown(alone, this.sounds, { track, isRaw: true })
      if (!sound) continue
      const peak = peakOf(sound)
      const wav = encode24(sound, peak > 1 ? 1 / peak : 1)
      const [first] = clips.toSorted((a, b) => a.startBar - b.startBar)
      const { src, bars } = await this.addOutsideAudio(first!.name ?? blockIdOf(first!.src) ?? audioNameOf(first!.src)!, await this.decode(wav), wav)
      // Read the song only now: it may have changed in the meantime.
      const now = this.state.song.tracks.findIndex((t) => t.id === track)
      if (now < 0) continue
      const next = arrange.addClip(this.state.song, now, { src, startBar, bars, ...(peak > 1 && { gain: Math.min(MAX_GAIN, peak) }) })
      this.commit(arrange.removeClips(next.song, clips.map((c) => c.id)), { merge: 'bounce' })
      bounced.push(next.song.tracks[now]!.clips.at(-1)!.id)
    }
    if (bounced.length > 0) this.pick(bounced)
  }

  /** Says so if something is missing that will come soon. What is broken stays silent. */
  private isSilent(clips: Clip[]) {
    const { blocks, missing, warpFailed, song } = this.state
    const isWaiting = clips.some((clip) => {
      const { status } = blocks[blockIdOf(clip.src) ?? ''] ?? {}
      const name = soundOf(clip, song.bpm)
      if (clip.src in missing || status === 'failed' || warpFailed.includes(name)) return false
      return !this.sounds.has(name) || status === 'waiting' || status === 'rendering'
    })
    if (isWaiting) this.tell(t('渲染完成后再试'))
    return isWaiting
  }

  async exportSong(options: ExportOptions) {
    const { song, name } = this.state
    const clips = song.tracks.flatMap((t) => t.clips)
    if (this.isSilent(clips)) return
    this.update({ exporting: true })
    await this.attempt(
      exportSong(song, this.sounds, name, options).then((file) => {
        if (!file) return this.tell(t('这一段没有声音'), true)
        download(file.name, file.blob)
        const silent = [...new Set(clips.filter((clip) => !this.sounds.has(soundOf(clip, song.bpm))).map(({ src }) => src))]
        const notes = [
          file.turnedDown > 0 && t('已导出。为避免削波，电平降低了 {0} dB', file.turnedDown.toFixed(1)),
          silent.length > 0 && t('未导出的片段：{0}', listed(silent)),
        ].filter((note) => note !== false)
        if (notes.length > 0) this.tell(notes.join('；'), silent.length > 0)
      }),
    )
    this.update({ exporting: false })
  }

  canExport(id: string) {
    const { draft, code, status } = this.state.blocks[id]!
    return draft === code && status === 'ready'
  }

  exportBlock(id: string) {
    const recipe = this.recipes.get(id)!
    const sound = this.sounds.get(blockSrc(id))!
    download(`${id}.wav`, new Blob([encodeBlockWav(sound.getChannelData(0), sound.getChannelData(1), sound.sampleRate, recipe)], { type: 'audio/wav' }))
  }

  // Transport

  get length() {
    return songBars(this.state.song) * secondsPerBar(this.state.song.bpm)
  }

  toggle() {
    if (this.tape) return void this.stopRecording()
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

  // Recording

  setInput(change: Partial<InputSettings>) {
    const input = { ...this.state.input, ...change }
    localStorage.setItem(INPUT_KEY, JSON.stringify(input))
    this.update({ input })
    if (change.output !== undefined) void this.useOutput()
    if (change.clicks !== undefined) this.player.setClickVolume(change.clicks)
    // The buffer is part of the connection to the sound device, which is made while the page loads.
    if (change.buffer !== undefined) void this.reload()
  }

  /** The device may be gone since it was chosen. Then the sound goes where the system wants it. */
  private async useOutput() {
    await this.player.setOutput(this.state.input.output).catch(() => {
      this.tell(t('找不到所选的输出设备，已改用系统默认'), true)
      this.setInput({ output: '' })
    })
  }

  /** What helps to find out why something does not work on another computer. The person sends it, not the program. */
  async copyReport() {
    try {
      const { sampleRate, outputLatency, state } = this.player.context
      await navigator.clipboard.writeText(`${await api.loadReport()}\naudio: ${sampleRate} Hz, ${Math.round(outputLatency * 1000)} ms, ${this.state.input.buffer}, ${state}\nwindow: ${innerWidth} x ${innerHeight}, ${devicePixelRatio}`)
      this.tell(t('已复制'))
    } catch (e) {
      this.tell((e as Error).message, true)
    }
  }

  openDialog(dialog: DialogName | null) {
    this.update({ dialog })
  }

  /** The words of the page only change when it loads again. */
  async choose(choices: { [K in keyof Choices]: Choices[K] | null }) {
    try {
      this.update({ settings: await api.saveSettings(choices) })
    } catch (e) {
      this.tell((e as Error).message, true)
    }
  }

  /** Records onto the current track from the playhead on, or stops and keeps the take. A song that is playing goes on. */
  async record() {
    if (this.tape) return this.stopRecording()
    if (this.isOpening) return
    const { input: settings } = this.state
    this.isOpening = true
    let input: Input
    try {
      input = await Input.open(this.player.context, settings.device)
    } catch (e) {
      return this.tell((e as Error).message, true)
    } finally {
      this.isOpening = false
    }
    if (this.state.song.tracks.length === 0) this.addTrack()
    const { song, track: index } = this.state
    const track = song.tracks[index]!.id
    if (settings.monitor) input.listen(this.player.mixer.input(track))
    input.onUnplugged(() => void this.stopRecording())
    input.record()
    this.player.setLoop(null)
    const isRunning = this.player.playing
    if (!isRunning) void this.player.play(settings.countIn)
    const { at, from } = this.player.since
    const now = this.player.context.currentTime
    const start = isRunning ? { at: now, from: from + now - at } : { at, from }
    this.tape = { input, ...start }
    this.update({ playing: true, recording: { track, startBar: 1 + start.from / secondsPerBar(song.bpm) } })
  }

  private async stopRecording() {
    const { tape } = this
    const { recording, loop, input: settings } = this.state
    if (!tape || !recording) return
    this.tape = null
    const end = this.player.context.currentTime
    this.player.pause()
    this.player.setLoop(loop.on ? loop : null)
    this.update({ playing: false, recording: null })
    // What is played along with a sound reaches the computer later than the sound was started.
    const late = tape.input.latency + delayOfMaster(this.state.song) / SAMPLE_RATE + settings.offset / 1000
    const bar = secondsPerBar(this.state.song.bpm)
    if (end - tape.at < SHORTEST_TAKE * bar) return tape.input.close()
    await this.attempt(
      (async () => {
        const sound = await tape.input.take(tape.at + late, end + late)
        tape.input.close()
        const { name } = this.state.song.tracks.find((t) => t.id === recording.track) ?? { name: '' }
        const wav = encode24(sound)
        const { src } = await this.addOutsideAudio(t('{0} 录音', name).trim(), await this.decode(wav), wav)
        this.placeTake(src, recording)
      })(),
    )
  }

  /** Onto its track, or onto a new one below if something is there already. With its tempo, it follows the song from now on. */
  private placeTake(src: string, { track: id, startBar }: { track: string; startBar: number }) {
    let { song } = this.state
    const clip = { src, startBar, bars: 0, tempo: song.bpm }
    clip.bars = this.barsOf({ ...clip, id: '' })
    const end = startBar + clip.bars
    let track = song.tracks.findIndex((t) => t.id === id)
    const isTaken = track < 0 || song.tracks[track]!.clips.some((c) => c.startBar < end - 1e-6 && c.startBar + c.bars > startBar + 1e-6)
    if (isTaken) {
      const below = track + 1
      ;({ song, track } = arrange.addTrack(song, audioNameOf(src)!))
      if (below > 0) {
        song = arrange.moveTrack(song, track, below)
        track = below
      }
    }
    this.place(arrange.addClip(song, track, clip))
  }

  /** While recording, the song keeps its tempo and its place. */
  private get isLocked() {
    if (this.tape) this.tell(t('录音中'))
    return this.tape !== null
  }

  setMetronome(metronome: boolean) {
    this.setPanels({ metronome })
    this.player.setMetronome(metronome)
  }

  /** Sets the tempo from at least three taps, once they have stopped: a new tempo renders all code again. */
  tap() {
    const now = performance.now()
    this.taps = [...this.taps.filter((_, i, all) => now - all.at(-1)! < TAP_PAUSE && i >= all.length - 7), now]
    clearTimeout(this.tapTimer)
    const beats = this.taps.length - 1
    if (beats === 0) return
    const tapped = Math.min(400, Math.max(20, Math.round((60_000 * beats) / (now - this.taps[0]!))))
    this.update({ tapped })
    this.tapTimer = setTimeout(() => {
      this.update({ tapped: null })
      if (beats >= 2) this.setTempo(tapped)
    }, 1200)
  }

  /** Plays a source on its own, or stops it. */
  async listen(src: string) {
    if (this.state.audition === src) return this.player.stopAudition()
    if (!this.sounds.has(src) && audioNameOf(src)) await this.loadOutsideAudio(src)
    this.update({ audition: src })
    await this.player.listen(src, () => this.state.audition === src && this.update({ audition: null }))
  }

  /** One note, or one sound of a drum pattern: a drum, or audio of the song. */
  async hear(value: string) {
    const midi = midiOf(value)
    const [name, variant = 0] = value.split(':')
    const drum = DRUMS.find((d) => d.name === name)
    if (drum) {
      const data = drum.variants[Number(variant) % drum.variants.length]!()
      const buffer = new AudioBuffer({ length: data.length, sampleRate: DRUM_RATE })
      buffer.copyToChannel(data, 0)
      await this.player.listen(value, () => {}, buffer)
    } else if (this.state.audio.includes(name!)) {
      if (this.state.audition !== audioSrc(name!)) await this.listen(audioSrc(name!))
    } else if (midi !== null) await this.player.tone(midi)
  }

  /** Where the playhead is, counted like `startBar`. */
  get playhead() {
    return 1 + this.player.position / secondsPerBar(this.state.song.bpm)
  }

  /** Where a clip from the browser goes: the marked place, or else the playhead. */
  get nextBar() {
    return this.state.spot?.startBar ?? this.bar
  }

  /** The bar an edit at the playhead goes to. A moving playhead cannot be placed exactly, so the grid helps. */
  private get bar() {
    return 1 + arrange.snap(this.playhead - 1, this.player.playing ? this.grid : arrange.FREE)
  }

  seekBar(bar: number) {
    if (this.isLocked) return
    this.player.seek((bar - 1) * secondsPerBar(this.state.song.bpm))
  }

  setLoop(change: Partial<SessionState['loop']>) {
    const loop = { ...this.state.loop, ...change }
    this.update({ loop })
    // A recording goes straight on.
    if (!this.tape) this.player.setLoop(loop.on ? loop : null)
  }

  loopSelected() {
    const clips = this.pickedClips
    if (clips.length === 0) return
    const startBar = Math.min(...clips.map((c) => c.startBar))
    this.setLoop({ startBar, bars: Math.max(...clips.map((c) => c.startBar + c.bars)) - startBar, on: true })
  }

  /** Called on every frame while playing, so the song stops by itself at the end. */
  stopAtEnd() {
    if (!this.player.playing || this.tape || this.player.looping || this.player.position < this.length + 2) return
    this.player.pause()
    this.player.seek(0)
    this.update({ playing: false })
  }

  // Leaving

  /** Resolves when the files are up to date. */
  async whenSaved() {
    for (let i = 0; this.state.save !== 'saved'; i++) {
      if (i > 100) throw new Error(t('改动尚未保存，请稍后再试'))
      await new Promise((done) => setTimeout(done, 50))
    }
  }

  /** Until these blocks have been loaded or rendered. */
  async whenHeard(ids: string[]) {
    while (ids.some((id) => /waiting|rendering/.test(this.state.blocks[id]?.status ?? ''))) await new Promise((done) => setTimeout(done, 100))
  }

  /** Brings something else than the song to disk, after what waits already. */
  save(what: string, work: () => Promise<unknown>) {
    this.saver.put(what, work)
  }

  // The other songs

  async showFolder() {
    await api.showFolder().catch((e: Error) => this.tell(e.message, true))
  }

  async rename(name: string) {
    await this.whenSaved()
    this.update(await api.renameSong(name))
  }

  /** Goes on with a copy. */
  async saveAs(name: string) {
    await this.whenSaved()
    this.update(await api.copySong(name))
    this.ai.songCopied()
  }

  /** Leaves the song for a new one. Throws if that cannot be, and then nothing has changed. */
  async startSong(wanted: { name: string; folder: string }) {
    if (this.state.ai.step) throw new Error(t('Agent 正在工作，请先停止'))
    await this.whenSaved()
    await api.newSong(wanted)
    location.assign('/')
  }

  /** The same song and conversation in a new page. */
  async reload() {
    const { dialog, ai } = this.state
    if (dialog) sessionStorage.setItem(DIALOG_KEY, dialog)
    await this.goTo(async () => {}, ai.chat ?? NO_CHAT)
  }

  /** Leaves the song. `chat` is the conversation to open in the other one. */
  async goTo(work: () => Promise<unknown>, chat?: string) {
    if (this.state.ai.step) return this.tell(t('Agent 正在工作，请先停止'))
    try {
      await this.whenSaved()
      await work()
      if (chat) sessionStorage.setItem(CHAT_KEY, chat)
      location.assign('/')
    } catch (e) {
      this.tell((e as Error).message, true)
    }
  }

  /** What would be lost if the page closed now. */
  get isUnsaved() {
    const { save, blocks, song, ai } = this.state
    return save !== 'saved' || this.tape !== null || ai.step !== null || Object.keys(song.blocks).some((id) => blocks[id]!.draft !== blocks[id]!.code)
  }

  /** The song was opened in a newer page. Two pages would overwrite each other's changes. */
  retire() {
    this.saver.stop()
    this.tape?.input.close()
    this.tape = null
    this.player.pause()
    this.update({ playing: false, recording: null })
    this.tell(t('这首歌已在另一个页面打开，本页已停止保存'), true)
  }

  // View

  /** In bars. Off is not quite off, so that song.json gets clean numbers. */
  get grid() {
    const { grid, triplets } = this.state.panels
    if (grid === 'off') return arrange.FREE
    const step = grid === 'auto' ? arrange.gridAt(this.state.zoom) : grid
    return triplets && step < 1 ? (step * 2) / 3 : step
  }

  setZoom(pixelsPerBar: number) {
    this.update({ zoom: Math.round(Math.min(ZOOM.max, Math.max(ZOOM.min, pixelsPerBar))) })
  }

  showPanel(panel: 'browser' | 'editor' | 'agent' | 'knobs', shown: boolean) {
    if (panel === 'editor') this.update({ editing: true })
    this.setPanels({ [panel]: shown })
  }

  /** What a block plays, with the places in its code. Undefined until that is known, and if it cannot be. */
  notesIn(id: string): RoomEvent[] | undefined {
    const { song } = this.ai
    const code = this.ai.codeOf(id)
    const bars = song.blocks[id]?.bars
    if (code === null || bars === undefined) return
    const of = `${song.bpm} ${bars} ${code}`
    const known = this.noted.get(id)
    if (known?.of === of) return known.events ?? undefined
    const entry: { of: string; events: RoomEvent[] | null } = { of, events: null }
    this.noted.set(id, entry)
    void this.noteReader.read({ code, bpm: song.bpm, bars }).then(
      (events) => {
        entry.events = events
        this.update({})
      },
      // The render tells what is wrong with the code.
      () => {},
    )
  }

  /** The places in the code of a block that are heard right now. */
  litIn(id: string): Span[] {
    if (!this.player.playing) return []
    const events = this.notesIn(id)
    const at = events && placeOf(this.ai.song, blockSrc(id), this.playhead)
    return typeof at === 'number' ? litSpans(events!, at) : []
  }

  get isEditorOpen() {
    const { panels, editing, ai } = this.state
    return panels.editor && (editing || ai.proposal !== null)
  }

  /** Many drafts wait, and no code is shown. The editor needs little room then. */
  get isReviewing() {
    const { proposal } = this.state.ai
    return proposal !== null && proposal.drafts.length + proposal.edits.length > 1 && !this.shownChange
  }

  private get shownChange() {
    const { proposal } = this.state.ai
    return proposal !== null && [...proposal.drafts, ...proposal.edits].some(({ id }) => id === proposal.looking)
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
    const id = blockIdOf(src)
    // While a knob is turned, what it does is heard, and not a render from before.
    if (id && this.held?.clean.includes(id)) return
    if (id) this.toPerform.delete(id)
    // The agent asks for the loudness of the whole song later on.
    const { song } = this.state
    if (id && song.blocks[id]) void measured(sound, song.blocks[id].bars, secondsPerBar(song.bpm))
    this.player.replace(src)
  }

  private async loadOutsideAudio(src: string) {
    try {
      this.setSound(src, await this.decode(await api.loadAudio(audioNameOf(src)!)))
      this.update({})
      void this.warpAll()
    } catch {
      this.update({ missing: { ...this.state.missing, [src]: t('找不到 {0}。放回工程文件夹后刷新页面', src) } })
    }
  }

  /** The clips of the song, and those of the draft that is being tried. */
  private get clipsHeard() {
    const { song } = this.state
    return [...new Set([song, this.ai.withDraft(song)])].flatMap(({ tracks }) => tracks.flatMap((t) => t.clips))
  }

  /** Makes the versions of outside audio that the song needs, one after the other, and forgets those it no longer needs. */
  private async warpAll() {
    if (this.isWarping) return
    this.isWarping = true
    for (;;) {
      const { song, warpFailed } = this.state
      const clips = this.clipsHeard
      const clip = clips.find((c) => this.sounds.has(c.src) && !this.sounds.has(soundOf(c, song.bpm)) && !warpFailed.includes(soundOf(c, song.bpm)))
      if (!clip) break
      const name = soundOf(clip, song.bpm)
      try {
        this.setSound(name, await warp(this.sounds.get(clip.src)!, warpOf(clip, song.bpm)!))
        this.update({})
      } catch (e) {
        this.update({ warpFailed: [...warpFailed, name] })
        this.tell(t('变调或变速失败：{0}', (e as Error).message), true)
      }
    }
    const needed = new Set(this.clipsHeard.map((c) => soundOf(c, this.state.song.bpm)))
    for (const name of [...this.sounds.keys()]) if (name.includes('?') && !needed.has(name)) this.sounds.delete(name)
    this.isWarping = false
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
      if (job.stale) return
      this.stopPerforming(id)
      this.updateBlock(id, { status: 'failed', error: (e as Error).message })
    }
  }

  /** Makes the sound of a block and changes nothing else. */
  async render(renderer: Renderer, { id, code, bpm, bars }: { id: string; code: string; bpm: number; bars: number }): Promise<FinishedBlock> {
    const { left, right, sampleRate } = await renderer.render({ code, bpm, bars, samples: await this.samplesIn(code) })
    const recipe: Recipe = { v: 1, code, bpm, bars, engine: ENGINE }
    const wav = encodeBlockWav(left, right, sampleRate, recipe)
    return { id, recipe, wav, sound: await this.decode(wav) }
  }

  /** The audio of the song that code mentions by name. */
  private async samplesIn(code: string): Promise<Record<string, Sample>> {
    const samples: Record<string, Sample> = {}
    for (const name of this.state.audio) {
      if (!code.toLowerCase().includes(name.toLowerCase())) continue
      if (!this.sounds.has(audioSrc(name))) await this.loadOutsideAudio(audioSrc(name))
      const sound = this.sounds.get(audioSrc(name))
      if (sound) samples[name] = { left: sound.getChannelData(0), right: sound.getChannelData(sound.numberOfChannels - 1), sampleRate: sound.sampleRate }
    }
    return samples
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
    const hadSelection = this.hasSelection
    this.state = { ...this.state, ...change }
    if (this.state.picked.length > 0 || this.state.effects) this.state.editing = true
    else if (hadSelection && !this.hasSelection) this.state.editing = false
    for (const listener of this.listeners) listener()
  }
}

const barsLabel = (startBar: number, bars: number) => (bars === 1 ? t('第 {0} 小节', startBar) : t('{0}–{1} 小节', startBar, startBar + bars - 1))

/** A clip that is longer than a block can be repeats it, whole times if that is possible. */
export function blockBarsFor(bars: number): number {
  if (bars <= MAX_BLOCK_BARS) return bars
  return [8, 7, 6, 5, 4].find((length) => bars % length === 0) ?? MAX_BLOCK_BARS
}

const newBlock = (code: string): BlockState => ({ code, draft: code, status: 'waiting' })

/** Windows and macOS treat Bass.wav and bass.wav as one file. */
const folded = (name: string) => name.normalize('NFC').toLowerCase()

function pickFiles(): Promise<File[]> {
  const input = document.createElement('input')
  Object.assign(input, { type: 'file', multiple: true, accept: '.mid,.midi,.wav,.mp3,.m4a,.aac,.flac,.ogg,.opus' })
  return new Promise((done) => {
    input.onchange = () => done([...input.files!])
    input.oncancel = () => done([])
    input.click()
  })
}

function download(name: string, file: Blob) {
  const link = document.createElement('a')
  link.href = URL.createObjectURL(file)
  link.download = name
  link.click()
  setTimeout(() => URL.revokeObjectURL(link.href), 60_000)
}
