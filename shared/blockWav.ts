/**
 * An audio block on disk: an ordinary stereo 32-bit float WAV, plus one extra
 * RIFF chunk ("sclp") that holds the recipe the sound was made from. Other
 * software skips chunks it does not know, so the file plays anywhere.
 */
export interface Recipe {
  v: 1
  code: string
  bpm: number
  bars: number
  engine: string
}

const CHUNK = 'sclp'
const BYTES_PER_FRAME = 8

/** Without a recipe it is just a WAV. */
export function encodeBlockWav(left: Float32Array, right: Float32Array, sampleRate: number, recipe: Recipe | null) {
  const json = new TextEncoder().encode(recipe ? JSON.stringify(recipe) : '')
  const jsonPadded = json.length + (json.length & 1)
  const dataBytes = left.length * BYTES_PER_FRAME
  const bytes = new Uint8Array(12 + (8 + 18) + (8 + 4) + (recipe ? 8 + jsonPadded : 0) + 8 + dataBytes)
  const view = new DataView(bytes.buffer)
  let at = 0
  const tag = (s: string) => {
    for (const c of s) view.setUint8(at++, c.charCodeAt(0))
  }
  const u16 = (v: number) => (view.setUint16(at, v, true), (at += 2))
  const u32 = (v: number) => (view.setUint32(at, v, true), (at += 4))

  tag('RIFF'), u32(bytes.length - 8), tag('WAVE')
  tag('fmt '), u32(18), u16(3), u16(2), u32(sampleRate), u32(sampleRate * BYTES_PER_FRAME), u16(BYTES_PER_FRAME), u16(32), u16(0)
  tag('fact'), u32(4), u32(left.length)
  if (recipe) {
    tag(CHUNK), u32(json.length)
    bytes.set(json, at)
    at += jsonPadded
  }
  tag('data'), u32(dataBytes)
  for (let i = 0; i < left.length; i++) {
    view.setFloat32(at, left[i]!, true)
    view.setFloat32(at + 4, right[i]!, true)
    at += BYTES_PER_FRAME
  }
  return bytes
}

/** Returns null for anything that is not a WAV carrying a readable recipe. */
export function readRecipe(bytes: Uint8Array): Recipe | null {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const tag = (at: number) => String.fromCharCode(...bytes.subarray(at, at + 4))
  if (bytes.length < 12 || tag(0) !== 'RIFF' || tag(8) !== 'WAVE') return null
  for (let at = 12; at + 8 <= bytes.length; ) {
    const size = view.getUint32(at + 4, true)
    if (tag(at) === CHUNK) {
      try {
        const r = JSON.parse(new TextDecoder().decode(bytes.subarray(at + 8, at + 8 + size)))
        const valid =
          r?.v === 1 && typeof r.code === 'string' && typeof r.bpm === 'number' && typeof r.bars === 'number'
        return valid ? r : null
      } catch {
        return null
      }
    }
    at += 8 + size + (size & 1)
  }
  return null
}

/**
 * A stored sound stays the final version until its code, tempo or length
 * changes. A newer engine alone does not count, so old songs never shift.
 */
export const isFresh = (recipe: Recipe | null, code: string, bpm: number, bars: number) =>
  recipe !== null && recipe.code === code && recipe.bpm === bpm && recipe.bars === bars
