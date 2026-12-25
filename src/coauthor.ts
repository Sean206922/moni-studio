import { blockSrc, newId, secondsPerBar, type Song } from '../shared/song'
import { askAi, NeedsKey, saveAiKey } from './api'
import * as arrange from './arrange'
import type { ClipRef } from './arrange'
import { Assistant } from './assistant'
import { brief, report, type Lines, type Outcome } from './brief'
import { loudness, measure } from './loudness'
import { Renderer } from './renderer'
import type { FinishedBlock, Session } from './session'

/** Puts a finished draft into the song. Null when its place is gone. */
type Placing = (song: Song, id: string) => { song: Song; ref: ClipRef } | null

/** What a request is about, fixed when it is sent. */
interface Task {
  /** In the words of the interface: which code, or where. */
  title: string
  /** The block whose code changes or is copied. Null for a new clip. */
  origin: string | null
  /** Set when the draft becomes a block of its own. */
  isNew: boolean
  before: string | null
  startBar: number
  /** The length of the block. */
  bars: number
  track?: string | null
  place: Placing
}

/** A finished draft that waits for the user. Nothing of it is in the project yet. */
export interface Proposal {
  id: string
  task: Task
  block: FinishedBlock
  /** How much louder the draft really is than the old version, in LU. Listening is level-matched. */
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
  accepted?: { id: string; before: string | null; after: string; clip: string }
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
  private matched: { before?: AudioBuffer; after: AudioBuffer } | null = null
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
    const { origin, bars, startBar, track, title } = task
    const { bpm } = song
    const id = proposal?.id ?? origin
    const code = proposal?.block.recipe.code ?? task.before
    const sound = proposal?.block.sound ?? (origin ? this.session.sounds.get(blockSrc(origin)) : undefined)
    const running = (this.running = new AbortController())
    running.signal.addEventListener('abort', () => this.renderer.cancel())
    this.say({ from: 'user', text: request.text, title })
    const step = (text: string) => this.update({ step: { title, text } })
    step('正在思考')
    this.update({ needsKey: null, unsent: false, lines: null })

    let draft: FinishedBlock | null = null
    let name = id
    let drafts = 0
    try {
      const reply = await this.assistant.ask(
        brief({
          song,
          startBar,
          bars,
          track,
          block:
            id !== null && code !== null
              ? {
                  id,
                  bars,
                  code,
                  error: proposal || !origin ? undefined : blocks[origin]!.error,
                  like: sound && measure(channelsOf(sound), sound.sampleRate, bars, secondsPerBar(bpm)),
                  lines: lines?.id === id ? lines : undefined,
                }
              : undefined,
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
          tryDraft: async (text, wantedName) => {
            if (request.onlyAnswer) throw new Error('用户选了 Ask，只想要回答，不要草稿')
            step(`正在渲染第 ${++drafts} 稿`)
            try {
              const block = await this.session.render(this.renderer, { id: '', code: text, bpm, bars })
              const result = measure(channelsOf(block.sound), block.sound.sampleRate, bars, secondsPerBar(bpm))
              if (result.lufs === -Infinity) throw new Error('渲染成功，但是整块都没有声音')
              draft = block
              name ??= wantedName ?? null
              return `渲染成功。${report(result)}`
            } finally {
              step('正在思考')
            }
          },
        },
        running.signal,
      )
      this.lastOutcome = null
      if (reply) this.say({ from: 'ai', text: reply })
      if (draft) this.propose(task, draft, proposal ? proposal.id : name)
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

  private taskFor(onlyThis: boolean): Task {
    const { target } = this.session
    if (target.kind === 'place') {
      const { track, startBar, bars, title } = target
      const [clip, newTrack] = [newId(), newId()]
      return {
        title,
        origin: null,
        isNew: true,
        before: null,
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
    const { id: origin, clip } = target
    const { song, blocks } = this.session.state
    const { bars } = song.blocks[origin]!
    const isNew = onlyThis && this.session.usesOf(clip.src) > 1
    return {
      title: isNew ? `${origin}，只改第 ${Math.floor(clip.startBar)} 小节这一处` : origin,
      origin,
      isNew,
      before: blocks[origin]!.code,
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
    this.say({ from: 'ai', text: '已停止，工程没有变' })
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
    this.update({ needsKey: '还没有填 Claude 的密钥' })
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

  private propose(task: Task, block: FinishedBlock, wantedName: string | null) {
    const { proposal } = this.state
    const origin = task.origin
    const id = proposal?.id ?? (task.isNew ? this.session.reserveBlock((wantedName ?? 'block').replace(/-\d+$/, '')) : origin!)
    const draft: Proposal = { id, task, block: { ...block, id }, louder: null, hearing: 'after' }
    if (!this.fits(draft)) return this.say({ from: 'error', text: `草稿作废：${task.title} 在这期间被改过或者删掉了。工程没有变，可以再发一次` })
    const old = origin ? this.session.sounds.get(blockSrc(origin)) : undefined
    const [was, is] = [old && loudnessOf(old), loudnessOf(block.sound)]
    const louder = was === undefined || was === -Infinity ? null : is - was
    // Louder nearly always sounds better, so the louder one is turned down while comparing.
    this.matched = {
      before: old && (louder !== null && louder < 0 ? turnedDown(old, louder) : old),
      after: louder !== null && louder > 0 ? turnedDown(block.sound, -louder) : block.sound,
    }
    this.update({ proposal: { ...draft, louder } })
    // The draft is heard from now on, so the way to decide must be in sight.
    this.session.showPanel('editor', true)
    this.hear('after')
  }

  hear(hearing: Proposal['hearing']) {
    const { proposal } = this.state
    if (!proposal || !this.matched) return
    this.update({ proposal: { ...proposal, hearing } })
    const { origin } = proposal.task
    const sound = this.matched[hearing]
    const src = hearing === 'after' ? blockSrc(proposal.id) : origin && blockSrc(origin)
    this.session.player.setStandIn(src && sound ? { src, sound } : null)
    this.session.followSong()
  }

  /** The song as it would be with the draft. */
  withDraft(song: Song): Song {
    const { proposal } = this.state
    return (proposal && proposal.task.place(song, proposal.id)?.song) ?? song
  }

  accept() {
    const { proposal, step } = this.state
    const placed = proposal?.task.place(this.session.state.song, proposal.id)
    if (!proposal || !placed || step) return
    const { id, block, task } = proposal
    this.lastOutcome = '接受了'
    this.matched = null
    this.update({ proposal: null })
    this.session.take(block, placed)
    this.session.player.setStandIn(null)
    const clip = arrange.clipAt(placed.song, placed.ref)!.id
    this.say({ from: 'ai', text: `已写入 ${id}`, accepted: { id, before: task.before, after: block.recipe.code, clip } })
  }

  reject() {
    if (!this.state.step) this.close('拒绝了')
  }

  takeBack({ id, before, clip }: NonNullable<Entry['accepted']>) {
    if (before === null) return this.session.removeClip(clip)
    this.session.edit(id, before)
    this.session.apply(id)
  }

  /** The tempo or the length can change while a draft waits. It would no longer fit into the song. */
  songChanged() {
    const { proposal } = this.state
    if (!proposal || this.fits(proposal)) return
    this.running?.abort()
    this.close(null)
    this.say({ from: 'error', text: `草稿作废：速度或长度变了，或者 ${proposal.task.title} 已经不在了。可以再发一次` })
  }

  private fits({ id, task, block }: Proposal) {
    const { song, blocks } = this.session.state
    const { origin, before, bars, place } = task
    return (
      song.bpm === block.recipe.bpm &&
      (origin === null || (song.blocks[origin]?.bars === bars && blocks[origin]!.code === before)) &&
      place(song, id) !== null
    )
  }

  private close(outcome: Outcome | null) {
    const { proposal } = this.state
    if (!proposal) return
    this.lastOutcome = outcome
    this.matched = null
    this.update({ proposal: null })
    this.session.player.setStandIn(null)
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
