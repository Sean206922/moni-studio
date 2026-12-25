import { blockSrc, newId, secondsPerBar, type Clip, type Song } from '../shared/song'
import { askAi, NeedsKey, saveAiKey } from './api'
import * as arrange from './arrange'
import type { ClipRef } from './arrange'
import { Assistant } from './assistant'
import { brief, report, type Lines, type Outcome } from './brief'
import { loudness, measure } from './loudness'
import type { StandIn } from './player'
import { Renderer } from './renderer'
import type { FinishedBlock, Session } from './session'
import { codeOf, nameOf, trackCalled, withEdits, type Edit } from './treatment'

/** Puts a finished draft into the song. Null when its place is gone. */
type Placing = (song: Song, id: string) => { song: Song; ref: ClipRef } | null

/** One block that a request can change, or the new clip it is for. */
interface Piece {
  /** The block whose code changes or is copied. Null for a new clip. */
  origin: string | null
  before: string | null
  /** The length of the block. */
  bars: number
}

/** What a request is about, fixed when it is sent. */
interface Task {
  /** In the words of the interface: which code, or where. */
  title: string
  /** More than one when a whole selection is worked on. */
  pieces: Piece[]
  /** Set when the draft becomes a block of its own. */
  isNew: boolean
  /** The part of the song that this is about. */
  startBar: number
  bars: number
  track?: string | null
  place: Placing
}

export interface Draft {
  id: string
  piece: Piece
  block: FinishedBlock
}

/** Finished drafts that wait for the user, with one decision about all of them. Nothing of it is in the project yet. */
export interface Proposal {
  task: Task
  drafts: Draft[]
  /** New code of tracks, the master and clips. */
  edits: Edit[]
  /** How much louder the drafts really are than the old versions, in LU. Listening is level-matched. */
  louder: number | null
  hearing: 'before' | 'after'
}

export interface AiState {
  log: Entry[]
  /** What the AI is doing right now, and to what. */
  step: { title: string; text: string } | null
  /** Why the user has to enter a key first, or null. */
  needsKey: string | null
  /** Whether a request waits for the key. */
  unsent: boolean
  /** Lines of the open code that go along with the next request. */
  lines: (Lines & { id: string }) | null
  proposal: Proposal | null
}

export const NO_AI: AiState = { log: [], step: null, needsKey: null, unsent: false, lines: null, proposal: null }

export interface Entry {
  from: 'user' | 'ai' | 'error'
  text: string
  /** On a request: what it was about. */
  title?: string
  /** Set once a draft was accepted, so that it can be taken back. */
  accepted?: { codes: { id: string; before: string | null; after: string }[]; edits: Edit[]; clip: string | null }
}

interface Request {
  text: string
  /** Changes the selected clip alone, although others use the same code. */
  onlyThis?: boolean
  /** For questions: no draft, whatever the answer. */
  onlyAnswer?: boolean
}

/** Turns requests into drafts, and drafts into decisions. The song only changes in `accept`. */
export class Coauthor {
  private assistant = new Assistant(askAi)
  private readonly renderer = new Renderer()
  private running: AbortController | null = null
  private matched: Record<Proposal['hearing'], StandIn[]> | null = null
  private lastOutcome: Outcome | null = null
  private unsent: Request | null = null

  constructor(
    private readonly session: Session,
    private readonly update: (change: Partial<AiState>) => void,
  ) {}

  private get state() {
    return this.session.state.ai
  }

  async ask(request: Request) {
    if (this.running) return
    const { song, blocks } = this.session.state
    const { proposal, lines } = this.state
    const task = proposal?.task ?? this.taskFor(request.onlyThis ?? false)
    const { pieces, bars, startBar, track, title } = task
    const { bpm } = song
    const given = pieces.map((piece) => {
      const draft = proposal?.drafts.find((d) => d.piece === piece)
      const sound = draft?.block.sound ?? (piece.origin ? this.session.sounds.get(blockSrc(piece.origin)) : undefined)
      return { id: draft?.id ?? piece.origin, code: draft?.block.recipe.code ?? piece.before, sound, piece }
    })
    const running = (this.running = new AbortController())
    running.signal.addEventListener('abort', () => this.renderer.cancel())
    this.say({ from: 'user', text: request.text, title })
    const step = (text: string) => this.update({ step: { title, text } })
    step('思考中')
    this.update({ needsKey: null, unsent: false, lines: null })

    const finished = new Map<Piece, FinishedBlock>()
    const edits = [...(proposal?.edits ?? [])]
    let isTreated = false
    let name = given[0]!.id
    let count = 0
    try {
      const reply = await this.assistant.ask(
        brief({
          song: withEdits(song, edits, this.lengthOf),
          audio: this.session.state.audio,
          startBar,
          bars,
          track,
          blocks: given.flatMap(({ id, code, sound, piece }) =>
            id === null || code === null
              ? []
              : {
                  id,
                  bars: piece.bars,
                  code,
                  error: proposal || !piece.origin ? undefined : blocks[piece.origin]!.error,
                  like: sound && measure(channelsOf(sound), sound.sampleRate, piece.bars, secondsPerBar(bpm)),
                  lines: lines?.id === id ? lines : undefined,
                },
          ),
          codeOf: (other) => blocks[other]!.code,
          loudnessOf: (other) => {
            const heard = this.session.sounds.get(blockSrc(other))
            return heard && loudnessOf(heard)
          },
          lastOutcome: proposal ? '没有接受，要求接着这份草稿改' : this.lastOutcome,
          request: request.onlyAnswer ? `${request.text}\n（只回答，不要写草稿）` : request.text,
        }),
        {
          readBlock: (other) => {
            const block = this.session.state.blocks[other]
            if (!block) throw new Error(`没有叫 ${other} 的块`)
            return block.code
          },
          treat: (code, trackName, startBar) => {
            if (request.onlyAnswer) throw new Error('用户选了 Ask，只想要回答，不要草稿')
            const now = this.session.state.song
            const edit = this.editOf(now, code, trackName, startBar)
            // Throws what is wrong with the code.
            const next = withEdits(now, [edit], this.lengthOf)
            const at = edits.findIndex(({ kind, id }) => kind === edit.kind && id === edit.id)
            const after = codeOf(next, edit)!
            if (at >= 0) edits[at] = { ...edits[at]!, after }
            else edits.push({ ...edit, after })
            isTreated = true
            return `已加入草稿：${after}`
          },
          tryDraft: async (text, { name: wantedName, block: which }) => {
            if (request.onlyAnswer) throw new Error('用户选了 Ask，只想要回答，不要草稿')
            const target = given.length === 1 ? given[0]! : given.find(({ id }) => id === which)
            if (!target) throw new Error(`用 block 说明这是哪一块的新代码：${given.map(({ id }) => id).join('、')}`)
            const { piece } = target
            step(given.length === 1 ? `渲染草稿 ${++count}` : `渲染 ${target.id}（${finished.size}/${given.length}）`)
            try {
              const block = await this.session.render(this.renderer, { id: '', code: text, bpm, bars: piece.bars })
              const result = measure(channelsOf(block.sound), block.sound.sampleRate, piece.bars, secondsPerBar(bpm))
              if (result.lufs === -Infinity) throw new Error('渲染成功，但是整块都没有声音')
              finished.set(piece, block)
              name ??= wantedName ?? null
              return `渲染成功。${report(result)}`
            } finally {
              step('思考中')
            }
          },
        },
        running.signal,
        pieces.length,
      )
      this.lastOutcome = null
      if (reply) this.say({ from: 'ai', text: reply })
      if (finished.size > 0 || isTreated) this.propose(task, finished, edits.filter(({ before, after }) => before !== after), name)
    } catch (e) {
      if (e instanceof NeedsKey) {
        this.unsent = request
        this.update({ needsKey: e.message, unsent: true, lines, log: this.state.log.slice(0, -1) })
      } else if (!running.signal.aborted) this.say({ from: 'error', text: (e as Error).message })
    } finally {
      if (this.running === running) {
        this.running = null
        this.update({ step: null })
      }
    }
  }

  private lengthOf = (clip: Clip) => this.session.barsOf(clip)

  /** Finds what the AI means by the name of a track and the bar of a clip. */
  private editOf(song: Song, code: string, trackName: string, startBar?: number): Edit {
    const edit = (kind: Edit['kind'], id: string, title: string): Edit => ({ kind, id, title, before: codeOf(song, { kind, id })!, after: code })
    if (startBar === undefined && trackName === 'master') return edit('master', 'master', '主输出 · 效果')
    const track = trackCalled(song.tracks, trackName)
    if (!track) throw new Error(`没有叫“${trackName}”的轨道。有 ${song.tracks.map((t) => nameOf(song.tracks, t.id)).join('、')}`)
    if (startBar === undefined) return edit('track', track.id, `${track.name} · 轨道效果`)
    const clip = track.clips.find((c) => Math.abs(c.startBar - startBar) < 0.01)
    if (!clip) throw new Error(`“${trackName}”在第 ${startBar} 小节没有片段。片段开始于第 ${track.clips.map((c) => c.startBar).join('、')} 小节`)
    return edit('clip', clip.id, `${track.name} · 第 ${Number(clip.startBar.toFixed(2))} 小节的片段`)
  }

  private taskFor(onlyThis: boolean): Task {
    const { target } = this.session
    if (target.kind === 'place') {
      const { track, startBar, bars, title } = target
      const [clip, newTrack] = [newId(), newId()]
      return {
        title,
        pieces: [{ origin: null, before: null, bars }],
        isNew: true,
        startBar,
        bars,
        track: track?.name ?? null,
        place: (song, id) => {
          let index = song.tracks.findIndex((t) => t.id === track?.id)
          if (track && index < 0) return null
          if (!track) {
            ;({ song, track: index } = arrange.addTrack(song, id))
            song = arrange.withTrack(song, index, (t) => ({ ...t, id: newTrack }))
          }
          return arrange.addClip(arrange.withBlock(song, id, bars), index, { id: clip, src: blockSrc(id), startBar, bars })
        },
      }
    }
    const { song, blocks } = this.session.state
    if (target.kind === 'blocks') {
      const { ids, title, startBar, bars } = target
      return {
        title,
        pieces: ids.map((id) => ({ origin: id, before: blocks[id]!.code, bars: song.blocks[id]!.bars })),
        isNew: false,
        startBar,
        bars,
        place: (now, id) => {
          const use = now.tracks.flatMap((t) => t.clips).find((c) => c.src === blockSrc(id))
          return use ? { song: now, ref: arrange.findClip(now, use.id)! } : null
        },
      }
    }
    const { id: origin, clip } = target
    const { bars } = song.blocks[origin]!
    const isNew = onlyThis && this.session.usesOf(clip.src) > 1
    return {
      title: isNew ? `${origin} · 第 ${Math.floor(clip.startBar)} 小节` : origin,
      pieces: [{ origin, before: blocks[origin]!.code, bars }],
      isNew,
      startBar: clip.startBar,
      bars,
      place: (now, id) => {
        const ref = arrange.findClip(now, clip.id)
        if (isNew) {
          const old = ref && arrange.clipAt(now, ref)!
          if (old?.src !== clip.src) return null
          return { song: arrange.replaceClip(arrange.withBlock(now, id, bars), ref!, { ...old, src: blockSrc(id) }), ref: ref! }
        }
        const uses = now.tracks.flatMap((t) => t.clips).find((c) => c.src === clip.src)
        return uses ? { song: now, ref: ref ?? arrange.findClip(now, uses.id)! } : null
      },
    }
  }

  cancel() {
    if (!this.running) return
    this.running.abort()
    this.say({ from: 'ai', text: '已停止' })
  }

  startOver() {
    this.running?.abort()
    this.reject()
    this.assistant = new Assistant(askAi)
    this.lastOutcome = null
    this.update({ log: [], step: null })
  }

  /** Told in advance, so that nobody writes a request first and then finds out. */
  askForKey() {
    this.update({ needsKey: '未设置 Claude API 密钥' })
  }

  /** Saves the key, then sends the request that was waiting for it. */
  async setKey(key: string) {
    try {
      await saveAiKey(key)
      this.update({ needsKey: null, unsent: false })
      const { unsent } = this
      this.unsent = null
      if (unsent) await this.ask(unsent)
    } catch (e) {
      this.say({ from: 'error', text: (e as Error).message })
    }
  }

  pointAt(lines: AiState['lines']) {
    this.update({ lines })
  }

  private propose(task: Task, finished: Map<Piece, FinishedBlock>, edits: Edit[], wantedName: string | null) {
    const { proposal } = this.state
    const old = proposal?.drafts ?? []
    const drafts = task.pieces.flatMap((piece): Draft[] => {
      const last = old.find((d) => d.piece === piece)
      const block = finished.get(piece)
      if (!block) return last ? [last] : []
      const id = last?.id ?? (task.isNew ? this.session.reserveBlock((wantedName ?? 'block').replace(/-\d+$/, '')) : piece.origin!)
      return [{ id, piece, block: { ...block, id } }]
    })
    if (drafts.length + edits.length === 0) return this.close(null)
    if (!this.fits(task, drafts, edits)) return this.say({ from: 'error', text: `草稿已失效：${task.title} 已被修改或删除` })
    this.show(task, drafts, edits, 'after')
    // The drafts are heard from now on, so the way to decide must be in sight.
    this.session.showPanel('editor', true)
  }

  /** Louder nearly always sounds better, so the louder side is turned down while comparing. All of it by the same amount. */
  private show(task: Task, drafts: Draft[], edits: Edit[], hearing: Proposal['hearing']) {
    const pairs = drafts.map(({ id, piece, block }) => ({
      id,
      origin: piece.origin,
      was: piece.origin ? this.session.sounds.get(blockSrc(piece.origin)) : undefined,
      is: block.sound,
    }))
    const steps = pairs.flatMap(({ was, is }) => {
      const level = was ? loudnessOf(was) : -Infinity
      return level === -Infinity ? [] : [loudnessOf(is) - level]
    })
    const louder = steps.length > 0 ? steps.reduce((a, b) => a + b) / steps.length : null
    this.matched = {
      before: pairs.flatMap(({ origin, was }) =>
        origin && was ? { src: blockSrc(origin), sound: louder !== null && louder < 0 ? turnedDown(was, louder) : was } : [],
      ),
      after: pairs.map(({ id, is }) => ({ src: blockSrc(id), sound: louder !== null && louder > 0 ? turnedDown(is, -louder) : is })),
    }
    this.update({ proposal: { task, drafts, edits, louder, hearing } })
    this.hear(hearing)
  }

  hear(hearing: Proposal['hearing']) {
    const { proposal } = this.state
    if (!proposal || !this.matched) return
    this.update({ proposal: { ...proposal, hearing } })
    this.session.player.setStandIns(this.matched[hearing])
    this.session.followSong()
  }

  /** Leaves one block, track or clip out of the decision. It stays as it was. */
  drop(id: string) {
    const { proposal, step } = this.state
    if (!proposal || step) return
    const drafts = proposal.drafts.filter((d) => d.id !== id)
    const edits = proposal.edits.filter((e) => e.id !== id)
    if (drafts.length + edits.length === 0) return this.reject()
    this.show(proposal.task, drafts, edits, proposal.hearing)
  }

  /** The song as it would be with the draft. */
  withDraft(song: Song): Song {
    const { proposal } = this.state
    if (!proposal) return song
    const { drafts, edits, task } = proposal
    return withEdits((drafts[0] && task.place(song, drafts[0].id)?.song) ?? song, edits, this.lengthOf)
  }

  accept() {
    const { proposal, step } = this.state
    if (!proposal || step) return
    const { drafts, edits, task } = proposal
    const { song } = this.session.state
    const placed = drafts[0] ? task.place(song, drafts[0].id) : { song, ref: null }
    if (!placed) return
    const left = drafts.length > 0 ? task.pieces.length - drafts.length : 0
    const next = withEdits(placed.song, edits, this.lengthOf)
    this.lastOutcome = '接受了'
    this.matched = null
    this.update({ proposal: null })
    if (placed.ref) this.session.take(drafts.map((d) => d.block), { song: next, ref: placed.ref })
    else this.session.commit(next)
    this.session.player.setStandIns([])
    const clip = placed.ref && arrange.clipAt(placed.song, placed.ref)!.id
    this.say({
      from: 'ai',
      text: `已接受 ${[...drafts.map((d) => d.id), ...edits.map((e) => e.title)].join('、')}${left > 0 ? `，${left} 个未改` : ''}`,
      accepted: { codes: drafts.map(({ id, piece, block }) => ({ id, before: piece.before, after: block.recipe.code })), edits, clip },
    })
  }

  reject() {
    if (!this.state.step) this.close('拒绝了')
  }

  takeBack({ codes, edits, clip }: NonNullable<Entry['accepted']>) {
    const old = codes.flatMap(({ id, before }) => (before === null ? [] : [[id, before] as const]))
    const { song } = this.session.state
    const before = withEdits(song, edits.filter((edit) => codeOf(song, edit) !== null).map((edit) => ({ ...edit, after: edit.before })), this.lengthOf)
    if (old.length > 0 || edits.length > 0) this.session.applyCodes(Object.fromEntries(old), before)
    if (codes.length > 0 && old.length === 0 && clip) this.session.removeClip(clip)
  }

  /** The tempo or the length can change while a draft waits. It would no longer fit into the song. */
  songChanged() {
    const { proposal } = this.state
    if (!proposal || this.fits(proposal.task, proposal.drafts, proposal.edits)) return
    this.running?.abort()
    this.close(null)
    this.say({ from: 'error', text: `草稿已失效：${proposal.task.title} 的速度、长度或内容已更改` })
  }

  private fits({ pieces, place }: Task, drafts: Draft[], edits: Edit[]) {
    const { song, blocks } = this.session.state
    return (
      drafts.every(({ id, block }) => song.bpm === block.recipe.bpm && place(song, id) !== null) &&
      edits.every((edit) => codeOf(song, edit) === edit.before) &&
      pieces.every(({ origin, before, bars }) => origin === null || (song.blocks[origin]?.bars === bars && blocks[origin]!.code === before))
    )
  }

  private close(outcome: Outcome | null) {
    const { proposal } = this.state
    if (!proposal) return
    this.lastOutcome = outcome
    this.matched = null
    this.update({ proposal: null })
    this.session.player.setStandIns([])
    this.session.followSong()
  }

  private say(entry: Entry) {
    this.update({ log: [...this.state.log, entry] })
  }
}

const channelsOf = (sound: AudioBuffer) =>
  Array.from({ length: sound.numberOfChannels }, (_, c) => sound.getChannelData(c))

const loudnessOf = (sound: AudioBuffer) => loudness(channelsOf(sound), sound.sampleRate)

/** `by` is in dB and negative. */
function turnedDown(sound: AudioBuffer, by: number): AudioBuffer {
  const { length, numberOfChannels, sampleRate } = sound
  const copy = new AudioBuffer({ length, numberOfChannels, sampleRate })
  const gain = 10 ** (by / 20)
  for (const [c, data] of channelsOf(sound).entries()) copy.copyToChannel(data.map((v) => v * gain), c)
  return copy
}
