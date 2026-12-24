import { useEffect, useRef } from 'react'

interface Props {
  sound: AudioBuffer | undefined
  repeats: number
  blockSeconds: number
  width: number
}

const HEIGHT = 40

/** Draws the block once per repeat, exactly where each repeat starts. */
export function Waveform({ sound, repeats, blockSeconds, width }: Props) {
  const ref = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    const canvas = ref.current!
    const scale = devicePixelRatio
    canvas.width = Math.round(width * scale)
    canvas.height = HEIGHT * scale
    if (!sound) return
    const pen = canvas.getContext('2d')!
    pen.fillStyle = getComputedStyle(canvas).color
    const blockPixels = canvas.width / repeats
    const peaks = peaksOf(sound, blockSeconds, Math.max(1, Math.round(blockPixels)))
    const middle = canvas.height / 2
    for (let x = 0; x < canvas.width; x++) {
      const peak = peaks[Math.floor(x % blockPixels)] ?? 0
      const h = Math.max(scale, Math.min(1, peak) * canvas.height)
      pen.fillRect(x, middle - h / 2, 1, h)
    }
  }, [sound, repeats, blockSeconds, width])
  return <canvas ref={ref} style={{ width, height: HEIGHT }} aria-hidden="true" />
}

function peaksOf(sound: AudioBuffer, seconds: number, columns: number): Float32Array {
  const peaks = new Float32Array(columns)
  const step = (seconds * sound.sampleRate) / columns
  for (let c = 0; c < sound.numberOfChannels; c++) {
    const data = sound.getChannelData(c)
    for (let x = 0; x < columns; x++) {
      const end = Math.min(data.length, (x + 1) * step)
      for (let i = Math.floor(x * step); i < end; i++) {
        const v = Math.abs(data[i]!)
        if (v > peaks[x]!) peaks[x] = v
      }
    }
  }
  return peaks
}
