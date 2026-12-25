/** Finished stereo sound, on its way into a file. */
export interface Sound {
  left: Float32Array<ArrayBuffer>
  right: Float32Array<ArrayBuffer>
}

export const SAMPLE_RATE = 44100

export function peakOf({ left, right }: Sound): number {
  let peak = 0
  for (let i = 0; i < left.length; i++) peak = Math.max(peak, Math.abs(left[i]!), Math.abs(right[i]!))
  return peak
}

/** 24-bit PCM, which every music program opens. */
export function encode24({ left, right }: Sound, scale = 1): Uint8Array<ArrayBuffer> {
  const dataBytes = left.length * 6
  const bytes = new Uint8Array(44 + dataBytes)
  const view = new DataView(bytes.buffer)
  const tag = (at: number, s: string) => bytes.set(new TextEncoder().encode(s), at)
  tag(0, 'RIFF')
  view.setUint32(4, 36 + dataBytes, true)
  tag(8, 'WAVEfmt ')
  view.setUint32(16, 16, true)
  view.setUint16(20, 1, true)
  view.setUint16(22, 2, true)
  view.setUint32(24, SAMPLE_RATE, true)
  view.setUint32(28, SAMPLE_RATE * 6, true)
  view.setUint16(32, 6, true)
  view.setUint16(34, 24, true)
  tag(36, 'data')
  view.setUint32(40, dataBytes, true)
  let at = 44
  for (let i = 0; i < left.length; i++) {
    for (const sample of [left[i]!, right[i]!]) {
      const v = Math.round(Math.max(-1, Math.min(1, sample * scale)) * 0x7fffff)
      bytes[at++] = v
      bytes[at++] = v >> 8
      bytes[at++] = v >> 16
    }
  }
  return bytes
}
