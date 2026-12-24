import type { RenderRequest, RoomMessage } from '../room/protocol'

const TIME_LIMIT = 60_000

interface Room {
  frame: HTMLIFrameElement
  ready: Promise<void>
}

export type Rendered = Extract<RoomMessage, { type: 'done' }>

/** Renders one block at a time. Each render gets a fresh room; the next one is warmed up in advance. */
export class Renderer {
  private spare: Room | null = null
  private stop: (reason: Error) => void = () => {}

  async render(request: RenderRequest): Promise<Rendered> {
    const room = this.spare ?? openRoom()
    this.spare = null
    try {
      const message = await this.withTimeLimit(
        room.ready.then(() => {
          const answer = nextMessage(room.frame)
          room.frame.contentWindow!.postMessage(request, '*')
          return answer
        }),
      )
      if (message.type === 'failed') throw new Error(message.error)
      if (message.type !== 'done' || !isAudio(message)) throw new Error('渲染间返回了看不懂的内容')
      return message
    } finally {
      room.frame.remove()
      this.spare = openRoom()
    }
  }

  /** Gives up on the current render, for example because its code is already out of date. */
  cancel() {
    this.stop(new Error('已取消'))
  }

  private withTimeLimit<T>(work: Promise<T>): Promise<T> {
    return new Promise((resolve, reject) => {
      this.stop = reject
      const timer = setTimeout(
        () => reject(new Error(`渲染超过 ${TIME_LIMIT / 1000} 秒，已经停下。检查一下有没有死循环，或者声音太多`)),
        TIME_LIMIT,
      )
      work.then(resolve, reject).finally(() => clearTimeout(timer))
    })
  }
}

function openRoom(): Room {
  const frame = document.createElement('iframe')
  frame.sandbox.add('allow-scripts')
  frame.hidden = true
  frame.src = '/room.html'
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
