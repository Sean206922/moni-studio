import type { Song } from '../shared/song'
import { mixdown, type Part } from './mixdown'
import Mp3Worker from './mp3.worker.ts?worker'
import type { Range } from './player'
import { encode24, peakOf, SAMPLE_RATE, type Sound } from './sound'
import { zip } from './zip'
import { t } from '../shared/text'

export interface ExportOptions {
  /** The whole song, or only this. */
  range?: Range
  /** One file, or one for each track: as it is heard, or without effects and faders. */
  content: 'mix' | 'stems' | 'raw'
  format: 'wav' | 'mp3'
}

export interface Exported {
  name: string
  blob: Blob
  /** How far everything had to be turned down to avoid distortion, in dB. 0 in most songs. */
  turnedDown: number
}

const HEADROOM = 0.97

/** Null if there is nothing to hear. */
export async function exportSong(song: Song, sounds: ReadonlyMap<string, AudioBuffer>, name: string, { range, content, format }: ExportOptions): Promise<Exported | null> {
  const files: { name: string; sound: Sound }[] = []
  const add = async (title: string, part: Part) => {
    const sound = await mixdown(song, sounds, { range, ...part })
    if (sound) files.push({ name: `${title}.${format}`, sound })
  }
  if (content === 'mix') await add(name, {})
  else for (const [i, track] of song.tracks.entries()) await add(`${String(i + 1).padStart(2, '0')} ${legal(track.name)}`, { track: track.id, isRaw: content === 'raw' })
  if (files.length === 0) return null

  // Stems stay in balance, so all of them are turned down by the same amount.
  const peak = Math.max(...files.map(({ sound }) => peakOf(sound)))
  const scale = peak > 1 ? HEADROOM / peak : 1
  const encoded = []
  for (const { name, sound } of files) encoded.push({ name, bytes: format === 'wav' ? encode24(sound, scale) : await encodeMp3(sound, scale) })
  return {
    ...(content === 'mix'
      ? { name: encoded[0]!.name, blob: new Blob([encoded[0]!.bytes], { type: format === 'wav' ? 'audio/wav' : 'audio/mpeg' }) }
      : { name: t('{0} 分轨.zip', name), blob: zip(encoded) }),
    turnedDown: scale < 1 ? -20 * Math.log10(scale) : 0,
  }
}

/** Windows does not take these in a file name. */
const legal = (name: string) => name.replace(/[\\/:*?"<>|]+/g, '-').trim() || t('轨道')

function encodeMp3({ left, right }: Sound, scale: number): Promise<Uint8Array<ArrayBuffer>> {
  const worker = new Mp3Worker()
  return new Promise<Uint8Array<ArrayBuffer>>((resolve, reject) => {
    worker.onmessage = (e: MessageEvent<Uint8Array<ArrayBuffer>>) => resolve(e.data)
    worker.onerror = () => reject(new Error(t('MP3 编码失败，请导出 WAV')))
    worker.postMessage({ left, right, scale, sampleRate: SAMPLE_RATE })
  }).finally(() => worker.terminate())
}
