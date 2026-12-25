/** Passes on what comes in, with the time it came in at. */

declare const currentFrame: number
declare function registerProcessor(name: string, processor: unknown): void
declare class AudioWorkletProcessor {
  readonly port: MessagePort
}

const BLOCK = 128
/** Blocks in one message, so that the page is not woken up for every single one. */
const BLOCKS = 8

export interface Chunk {
  frame: number
  left: Float32Array<ArrayBuffer>
  right: Float32Array<ArrayBuffer>
}

class Recorder extends AudioWorkletProcessor {
  private chunk: Chunk | null = null
  private filled = 0

  process([input]: Float32Array[][]) {
    const [left, right = left] = input ?? []
    if (left && right) {
      this.chunk ??= { frame: currentFrame, left: new Float32Array(BLOCK * BLOCKS), right: new Float32Array(BLOCK * BLOCKS) }
      this.chunk.left.set(left, this.filled)
      this.chunk.right.set(right, this.filled)
      this.filled += BLOCK
    }
    if (this.chunk && (!left || this.filled === BLOCK * BLOCKS)) {
      this.port.postMessage(this.chunk, [this.chunk.left.buffer, this.chunk.right.buffer])
      this.chunk = null
      this.filled = 0
    }
    return true
  }
}

registerProcessor('recorder', Recorder)
