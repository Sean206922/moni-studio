import type { Measurement } from './loudness'
import MeasureWorker from './measure.worker.ts?worker'

/** Measures sounds beside the page, one after the other, and each of them only once. A finished sound never changes. */

const known = new WeakMap<AudioBuffer, Measurement>()
const running = new WeakMap<AudioBuffer, Promise<Measurement>>()
const waiting = new Map<number, (result: Measurement) => void>()
let worker: Worker | undefined
let last: Promise<unknown> = Promise.resolve()
let id = 0

export function measured(sound: AudioBuffer, bars: number, secondsPerBar: number): Promise<Measurement> {
  let result = running.get(sound)
  if (!result) {
    // The samples are copied for the worker, so they go one sound at a time.
    result = last.then(() => run(sound, bars, secondsPerBar))
    last = result
    running.set(sound, result)
    void result.then((r) => known.set(sound, r))
  }
  return result
}

/** The loudness, if the sound has been measured. */
export const lufsOf = (sound: AudioBuffer): number | undefined => known.get(sound)?.lufs

function run(sound: AudioBuffer, bars: number, secondsPerBar: number): Promise<Measurement> {
  if (!worker) {
    worker = new MeasureWorker()
    worker.onmessage = ({ data }: MessageEvent<{ id: number; result: Measurement }>) => {
      waiting.get(data.id)?.(data.result)
      waiting.delete(data.id)
    }
  }
  const channels = Array.from({ length: sound.numberOfChannels }, (_, c) => sound.getChannelData(c).slice())
  worker.postMessage({ id: ++id, channels, sampleRate: sound.sampleRate, bars, secondsPerBar }, channels.map((c) => c.buffer))
  return new Promise((done) => waiting.set(id, done))
}
