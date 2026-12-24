/** The loudest a track can be set to: +6 dB. */
const TOP = 2

/** Where the fader stands, 0 to 1. Cubic, so that the useful range gets most of the way. */
export const faderOf = (gain: number) => Math.cbrt(gain / TOP)

/** Lands on tenths of a dB, so the number beside the fader is exact. */
export function gainAt(fader: number): number {
  const gain = TOP * fader ** 3
  if (gain < 0.001) return 0
  return Number((10 ** (Math.round(200 * Math.log10(gain)) / 200)).toFixed(4))
}

export function inDb(gain: number): string {
  if (gain < 0.001) return '-∞'
  const db = (20 * Math.log10(gain)).toFixed(1)
  return db === '-0.0' ? '0.0' : db
}

/** C in the middle, L100 and R100 at the ends. */
export function inSides(pan: number): string {
  const amount = Math.round(Math.abs(pan) * 100)
  return amount === 0 ? 'C' : `${pan < 0 ? 'L' : 'R'}${amount}`
}
