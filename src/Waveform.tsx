import { useEffect, useRef } from 'react'

interface Props {
  sound: AudioBuffer | undefined
  pixelsPerSecond: number
  /** Code blocks repeat after this many pixels. Outside audio does not. */
  loopPixels: number | undefined
  /** Cut off at the front. */
  skipPixels: number
  width: number
}

const HEIGHT = 40
const MAX_CANVAS = 16_000

/** Draws the sound where it will be heard, repeats and cuts included. */
export function Waveform({ sound, pixelsPerSecond, loopPixels, skipPixels, width }: Props) {
  const ref = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    const canvas = ref.current!
    const scale = Math.min(devicePixelRatio, MAX_CANVAS / width)
    canvas.width = Math.max(1, Math.round(width * scale))
    canvas.height = HEIGHT * scale
    if (!sound) return
    const pen = canvas.getContext('2d')!
    pen.fillStyle = getComputedStyle(canvas).color
    const channels = Array.from({ length: sound.numberOfChannels }, (_, c) => sound.getChannelData(c))
    const samplesPerPixel = sound.sampleRate / (pixelsPerSecond * scale)
    const peaks = new Map<number, number>()
    for (let x = 0; x < canvas.width; x++) {
      const at = x + skipPixels * scale
      const column = Math.floor(loopPixels === undefined ? at : at % (loopPixels * scale))
      let peak = peaks.get(column)
      if (peak === undefined) peaks.set(column, (peak = peakBetween(channels, column * samplesPerPixel, samplesPerPixel)))
      if (peak < 0) continue
      const h = Math.max(scale, Math.min(1, peak) * canvas.height)
      pen.fillRect(x, (canvas.height - h) / 2, 1, h)
    }
  }, [sound, pixelsPerSecond, loopPixels, skipPixels, width])
  return <canvas ref={ref} style={{ width, height: HEIGHT }} aria-hidden="true" />
}

/** -1 past the end of the sound. */
function peakBetween(channels: Float32Array[], from: number, count: number): number {
  let peak = -1
  for (const data of channels) {
    const end = Math.min(data.length, from + count)
    for (let i = Math.floor(from); i < end; i++) peak = Math.max(peak, Math.abs(data[i]!))
  }
  return peak
}
