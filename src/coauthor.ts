import { blockIdOf, secondsPerBar } from '../shared/song'
import { askAi, NeedsKey, saveAiKey } from './api'
import { clipAt } from './arrange'
import { Assistant } from './assistant'
import { brief, report, type Outcome } from './brief'
import { loudness, measure } from './loudness'
import { Renderer } from './renderer'
import type { FinishedBlock, Session } from './session'

/** A finished draft that waits for the user. Nothing of it is in the project yet. */
export interface Proposal {
  id: string
  before: string
  block: FinishedBlock
  /** How much louder the draft really is than the old version, in LU. Listening is level-matched. */
  louder: number | null
  hearing: 'before' | 'after'
}

export interface AiState {
  log: Entry[]
  /** What the AI is doing right now. */
  step: string | null
  /** Why the user has to enter a key first, or null. */
  needsKey: string | null
  proposal: Proposal | null
}

export interface Entry {
  from: 'user' | 'ai' | 'error'
  text: string
  /** Set once a draft was accepted, so that it can be taken back. */
  accepted?: { id: string; before: string; after: string }
}

/** Turns requests into drafts, and drafts into decisions. The song only changes in `accept`. */
export class Coauthor {
  private assistant = new Assistant(askAi)
  private readonly renderer = new Renderer()
  private running: AbortController | null = null
  private matched: { before?: AudioBuffer; after: AudioBuffer } | null = null
  private lastOutcome: Outcome | null = null
  private unsent: string | null = null

  constructor(
    private readonly session: Session,
    private readonly update: (change: Partial<AiState>) => void,
  ) {}

  private get state() {
    return this.session.state.ai
  }

  async ask(request: string) {
    const { song, selected, blocks } = this.session.state
    const clip = selected && clipAt(song, selected)
    const id = clip && blockIdOf(clip.src)
    if (!id || this.running || this.state.proposal) return
    const { code, error } = blocks[id]!
    const { bpm } = song
    const { bars } = song.blocks[id]!
    const old = this.session.sounds.get(clip.src)
    const wasLike = old && measure(channelsOf(old), old.sampleRate, bars, secondsPerBar(bpm))
    const running = (this.running = new AbortController())
    running.signal.addEventListener('abort', () => this.renderer.cancel())
    this.say({ from: 'user', text: request })
    this.update({ step: '正在思考', needsKey: null })

    let draft: FinishedBlock | null = null
    let drafts = 0
    try {
      const reply = await this.assistant.ask(
        brief({ song, clip, id, code, error, codeOf: (other) => blocks[other]!.code, wasLike, lastOutcome: this.lastOutcome, request }),
        {
          readBlock: (other) => {
            const block = this.session.state.blocks[other]
            if (!block) throw new Error(`没有叫 ${other} 的块`)
            return block.code
          },
          tryDraft: async (text) => {
            this.update({ step: `正在渲染第 ${++drafts} 稿` })
            try {
              const block = await this.session.render(this.renderer, { id, code: text, bpm, bars })
              const result = measure(channelsOf(block.sound), block.sound.sampleRate, bars, secondsPerBar(bpm))
              if (result.lufs === -Infinity) throw new Error('渲染成功，但是整块都没有声音')
              draft = block
              return `渲染成功。${report(result)}`
            } finally {
              this.update({ step: '正在思考' })
            }
          },
        },
        running.signal,
      )
      this.lastOutcome = null
      if (reply) this.say({ from: 'ai', text: reply })
      if (draft) this.propose(draft, code)
    } catch (e) {
      if (e instanceof NeedsKey) {
        this.unsent = request
        this.update({ needsKey: e.message, log: this.state.log.slice(0, -1) })
      } else if (!running.signal.aborted) this.say({ from: 'error', text: (e as Error).message })
    } finally {
      if (this.running === running) {
        this.running = null
        this.update({ step: null })
      }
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

  /** Saves the key, then sends the request that was waiting for it. */
  async setKey(key: string) {
    try {
      await saveAiKey(key)
      this.update({ needsKey: null })
      if (this.unsent) await this.ask(this.unsent)
    } catch (e) {
      this.say({ from: 'error', text: (e as Error).message })
    }
  }

  private propose(block: FinishedBlock, before: string) {
    const { id } = block
    if (!this.fits(block, before)) {
      return this.say({ from: 'error', text: `草稿作废：${id} 在这期间被改过。工程没有变，可以再发一次` })
    }
    const old = this.session.sounds.get(`blocks/${id}.js`)
    const [was, is] = [old && loudnessOf(old), loudnessOf(block.sound)]
    const louder = was === undefined || was === -Infinity ? null : is - was
    // Louder nearly always sounds better, so the louder one is turned down while comparing.
    this.matched = {
      before: old && (louder !== null && louder < 0 ? turnedDown(old, louder) : old),
      after: louder !== null && louder > 0 ? turnedDown(block.sound, -louder) : block.sound,
    }
    this.update({ proposal: { id, before, block, louder, hearing: 'after' } })
    // The draft is heard from now on, so the way to decide must be in sight.
    this.session.showPanel('ai', true)
    this.session.showPanel('code', true)
    this.hear('after')
  }

  hear(hearing: Proposal['hearing']) {
    const { proposal } = this.state
    const sound = this.matched?.[hearing]
    if (!proposal || !sound) return
    this.update({ proposal: { ...proposal, hearing } })
    this.session.player.setStandIn({ src: `blocks/${proposal.id}.js`, sound })
  }

  accept() {
    const { proposal } = this.state
    if (!proposal) return
    const { id, before, block } = proposal
    this.session.adoptBlock(block)
    this.close('接受了')
    this.say({ from: 'ai', text: `已写入 ${id}`, accepted: { id, before, after: block.recipe.code } })
  }

  reject() {
    this.close('拒绝了')
  }

  takeBack({ id, before }: NonNullable<Entry['accepted']>) {
    this.session.edit(id, before)
    this.session.apply(id)
  }

  /** The tempo or the length can change while a draft waits. It would no longer fit into the song. */
  songChanged() {
    const { proposal } = this.state
    if (!proposal || this.fits(proposal.block, proposal.before)) return
    this.close(null)
    this.say({ from: 'error', text: `草稿作废：速度或长度变了，${proposal.id} 要按新的来写。可以再发一次` })
  }

  private fits({ id, recipe }: FinishedBlock, before: string) {
    const { song, blocks } = this.session.state
    return song.bpm === recipe.bpm && song.blocks[id]?.bars === recipe.bars && blocks[id]!.code === before
  }

  private close(outcome: Outcome | null) {
    const { proposal } = this.state
    if (!proposal) return
    this.lastOutcome = outcome
    this.matched = null
    this.update({ proposal: null })
    this.session.player.setStandIn(null)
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
