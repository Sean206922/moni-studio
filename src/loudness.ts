/** Loudness as in ITU-R BS.1770-4, the scale streaming services use. */

export interface Measurement {
  lufs: number
  peakDb: number
  /** 1-based bars in which nothing can be heard. */
  silentBars: number[]
}

export function measure(channels: Float32Array[], sampleRate: number, bars: number, secondsPerBar: number): Measurement {
  const peaks = Array.from({ length: bars }, (_, bar) =>
    peakOf(channels, Math.round(bar * secondsPerBar * sampleRate), Math.round((bar + 1) * secondsPerBar * sampleRate)),
  )
  return {
    lufs: loudness(channels, sampleRate),
    peakDb: decibels(peakOf(channels, 0, Infinity)),
    silentBars: peaks.flatMap((peak, i) => (peak < 0.001 ? [i + 1] : [])),
  }
}

const decibels = (amplitude: number) => 20 * Math.log10(amplitude)

function peakOf(channels: Float32Array[], from: number, to: number) {
  let peak = 0
  for (const data of channels) {
    const end = Math.min(data.length, to)
    for (let i = from; i < end; i++) peak = Math.max(peak, Math.abs(data[i]!))
  }
  return peak
}

/** Integrated loudness in LUFS, -Infinity for silence. */
export function loudness(channels: Float32Array[], sampleRate: number): number {
  const step = Math.round(sampleRate / 10)
  const steps = Math.max(4, Math.floor(channels[0]!.length / step))
  const energy = new Float64Array(steps)
  for (const data of channels) {
    const filter = kWeighting(sampleRate)
    for (let i = 0; i < Math.min(data.length, steps * step); i++) energy[Math.floor(i / step)]! += filter(data[i]!) ** 2
  }
  // Blocks of 400 ms that start every 100 ms.
  const blocks: number[] = []
  for (let i = 0; i + 4 <= steps; i++) blocks.push((energy[i]! + energy[i + 1]! + energy[i + 2]! + energy[i + 3]!) / (4 * step))

  // Silence is left out first, then everything 10 LU below the rest.
  const audible = blocks.filter((power) => toLufs(power) > -70)
  const loud = audible.filter((power) => toLufs(power) > toLufs(mean(audible)) - 10)
  return loud.length > 0 ? toLufs(mean(loud)) : -Infinity
}

const mean = (values: number[]) => values.reduce((a, b) => a + b, 0) / values.length
const toLufs = (power: number) => -0.691 + 10 * Math.log10(power)

/**
 * The standard lists filter numbers for 48 kHz only. These are the analogue filters
 * behind them, turned into numbers for any sample rate.
 */
function kWeighting(sampleRate: number) {
  const shelf = (() => {
    const k = Math.tan((Math.PI * 1681.974450955533) / sampleRate)
    const q = 0.7071752369554196
    const high = 10 ** (3.999843853973347 / 20)
    const band = high ** 0.4996667741545416
    const a0 = 1 + k / q + k * k
    return biquad(
      [(high + (band * k) / q + k * k) / a0, (2 * (k * k - high)) / a0, (high - (band * k) / q + k * k) / a0],
      [(2 * (k * k - 1)) / a0, (1 - k / q + k * k) / a0],
    )
  })()
  const highPass = (() => {
    const k = Math.tan((Math.PI * 38.13547087602444) / sampleRate)
    const q = 0.5003270373238773
    const a0 = 1 + k / q + k * k
    return biquad([1, -2, 1], [(2 * (k * k - 1)) / a0, (1 - k / q + k * k) / a0])
  })()
  return (x: number) => highPass(shelf(x))
}

function biquad(b: [number, number, number], a: [number, number]) {
  let z1 = 0
  let z2 = 0
  return (x: number) => {
    const y = b[0] * x + z1
    z1 = b[1] * x - a[0] * y + z2
    z2 = b[2] * x - a[1] * y
    return y
  }
}
