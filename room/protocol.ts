/** Audio of the song that code can play by its name. */
export interface Sample {
  left: Float32Array<ArrayBuffer>
  right: Float32Array<ArrayBuffer>
  sampleRate: number
}

export interface RenderRequest {
  code: string
  bpm: number
  bars: number
  samples: Record<string, Sample>
  /** Only tells the notes and renders no sound. */
  onlyNotes?: boolean
}

/** One note of a block, in bars from its start. */
export interface RoomNote {
  start: number
  bars: number
  /** Null for sounds without a pitch. */
  midi: number | null
  sound: string
  /** 0 to 1. */
  velocity: number
}

export type RoomMessage =
  | { type: 'ready' }
  | { type: 'done'; left: Float32Array<ArrayBuffer>; right: Float32Array<ArrayBuffer>; sampleRate: number; events: number }
  | { type: 'notes'; notes: RoomNote[] }
  | { type: 'failed'; error: string }
