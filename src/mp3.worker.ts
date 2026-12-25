import { Mp3Encoder } from '@breezystack/lamejs'

/** 320 kbit/s, the most that MP3 allows. */
const BIT_RATE = 320
const FRAME = 1152

onmessage = ({ data: { left, right, scale, sampleRate } }: MessageEvent<{ left: Float32Array; right: Float32Array; scale: number; sampleRate: number }>) => {
  const encoder = new Mp3Encoder(2, sampleRate, BIT_RATE)
  const parts: Uint8Array[] = []
  const pcm = (side: Float32Array, at: number) =>
    Int16Array.from(side.subarray(at, at + FRAME), (v) => Math.round(Math.max(-1, Math.min(1, v * scale)) * 32767))
  for (let at = 0; at < left.length; at += FRAME) parts.push(new Uint8Array(encoder.encodeBuffer(pcm(left, at), pcm(right, at))))
  parts.push(new Uint8Array(encoder.flush()))
  const bytes = new Uint8Array(parts.reduce((sum, { length }) => sum + length, 0))
  let at = 0
  for (const part of parts) {
    bytes.set(part, at)
    at += part.length
  }
  postMessage(bytes, { transfer: [bytes.buffer] })
}
