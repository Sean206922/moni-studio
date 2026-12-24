export interface RenderRequest {
  code: string
  bpm: number
  bars: number
}

export type RoomMessage =
  | { type: 'ready' }
  | { type: 'done'; left: Float32Array<ArrayBuffer>; right: Float32Array<ArrayBuffer>; sampleRate: number; events: number }
  | { type: 'failed'; error: string }
