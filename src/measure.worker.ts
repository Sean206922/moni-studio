import { measure } from './loudness'

onmessage = ({ data: { id, channels, sampleRate, bars, secondsPerBar } }: MessageEvent<{ id: number; channels: Float32Array[]; sampleRate: number; bars: number; secondsPerBar: number }>) =>
  postMessage({ id, result: measure(channels, sampleRate, bars, secondsPerBar) })
