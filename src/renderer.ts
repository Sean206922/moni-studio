import type { RenderRequest, RoomEvent, RoomMessage, RoomNote } from '../room/protocol'
import { t } from '../shared/text'

const TIME_LIMIT = 60_000

/** Starts anywhere, so that a stuck room from before a reload is not met again. */
let sites = Math.floor(Math.random() * 1e9)

interface Room {
  frame: HTMLIFrameElement
  ready: Promise<void>
}

export type Rendered = Extract<RoomMessage, { type: 'done' }>

/** Renders one block at a time. Each render gets a fresh room; the next one is warmed up in advance. */
export class Renderer {
  private spare: Room | null = null
  /**
   * Rooms with the same host name can share a process. An endless loop keeps its process busy
   * even after the room is gone, so the rooms after it move to a new name.
   */
  private site = ++sites
  private stop: (reason: Error) => void = () => {}

  async render(request: RenderRequest): Promise<Rendered> {
    const message = await this.ask(request)
    if (message.type !== 'done' || !isAudio(message)) throw new Error(t('渲染失败，请重试'))
    return message
  }

  /** The notes that code plays, whatever it is made of. */
  async notes(request: Omit<RenderRequest, 'samples'>): Promise<RoomNote[]> {
    const message = await this.ask({ ...request, samples: {}, onlyNotes: true })
    if (message.type !== 'notes') throw new Error(t('无法读取音符'))
    return message.notes
  }

  private async ask(request: RenderRequest): Promise<RoomMessage> {
    const room = this.spare ?? openRoom(this.site)
    this.spare = null
    let answered = false
    try {
      const message = await this.withTimeLimit(
        room.ready.then(() => {
          const answer = nextMessage(room.frame)
          room.frame.contentWindow!.postMessage(request, '*')
          return answer
        }),
      )
      answered = true
      if (message.type === 'failed') throw new Error(message.error)
      return message
    } finally {
      room.frame.remove()
      if (!answered) this.site = ++sites
      this.spare = openRoom(this.site)
    }
  }

  /** Gives up on the current render, for example because its code is already out of date. */
  cancel() {
    this.stop(new Error(t('已取消')))
  }

  private withTimeLimit<T>(work: Promise<T>): Promise<T> {
    return new Promise((resolve, reject) => {
      this.stop = reject
      const timer = setTimeout(
        () => reject(new Error(t('渲染超过 {0} 秒，已停止。可能有死循环，或同时发声的音过多', TIME_LIMIT / 1000))),
        TIME_LIMIT,
      )
      work.then(resolve, reject).finally(() => clearTimeout(timer))
    })
  }
}

/** Code that takes longer than this to work out its notes is not played live. */
const EVENTS_LIMIT = 4000

/** Works out what code plays, again and again in the same room, because opening a room would take longer than the work itself. */
export class EventReader {
  private room: Room | null = null
  private last: Promise<unknown> = Promise.resolve()

  /** One after the other. */
  read(request: Omit<RenderRequest, 'samples'>): Promise<RoomEvent[]> {
    const work = this.last.then(() => this.ask(request))
    this.last = work.catch(() => {})
    return work
  }

  /** So that the first question is answered as fast as the others. */
  warmUp() {
    this.room ??= openRoom(++sites)
  }

  private async ask(request: Omit<RenderRequest, 'samples'>): Promise<RoomEvent[]> {
    this.warmUp()
    const { frame, ready } = this.room!
    let timer
    try {
      const message = await Promise.race([
        ready.then(() => {
          const answer = nextMessage(frame)
          frame.contentWindow!.postMessage({ ...request, samples: {}, onlyEvents: true }, '*')
          return answer
        }),
        new Promise<never>((_, reject) => (timer = setTimeout(reject, EVENTS_LIMIT, new Error(t('太慢'))))),
      ])
      if (message.type === 'events') return message.events
      throw new Error(message.type === 'failed' ? message.error : t('无法读取音符'))
    } catch (e) {
      frame.remove()
      this.room = null
      throw e
    } finally {
      clearTimeout(timer)
    }
  }
}

function openRoom(site: number): Room {
  const frame = document.createElement('iframe')
  frame.sandbox.add('allow-scripts')
  frame.className = 'room'
  frame.tabIndex = -1
  frame.ariaHidden = 'true'
  frame.src = `http://room-${site}.localhost:${location.port}/room.html`
  document.body.append(frame)
  return { frame, ready: nextMessage(frame).then(() => {}) }
}

function nextMessage(frame: HTMLIFrameElement): Promise<RoomMessage> {
  return new Promise((resolve) => {
    const listen = (event: MessageEvent<RoomMessage>) => {
      if (event.source !== frame.contentWindow) return
      removeEventListener('message', listen)
      resolve(event.data)
    }
    addEventListener('message', listen)
  })
}

const isAudio = (m: Rendered) =>
  m.left instanceof Float32Array && m.right instanceof Float32Array && m.left.length === m.right.length && m.left.length > 0
