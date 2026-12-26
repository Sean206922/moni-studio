import { useEffect, useRef, useState } from 'react'
import { inDb } from './level'
import type { Session } from './session'
import { t } from '../shared/text'

/** The meter goes from here to +6 dB. */
const LOWEST = -54
const HIGHEST = 6
/** How fast it falls, in dB a second, as on most meters. */
const FALL = 26

const placeOf = (level: number) => Math.min(1, Math.max(0, (20 * Math.log10(Math.max(level, 1e-6)) - LOWEST) / (HIGHEST - LOWEST)))

/** Calls back on every frame, with the seconds since the last one. */
function useFrames(onFrame: (seconds: number) => void) {
  const latest = useRef(onFrame)
  latest.current = onFrame
  useEffect(() => {
    let last = performance.now()
    let frame = requestAnimationFrame(function tick(now) {
      latest.current(Math.max(0, now - last) / 1000)
      last = now
      frame = requestAnimationFrame(tick)
    })
    return () => cancelAnimationFrame(frame)
  }, [])
}

/** Both sides of a track, or of the master, behind the fader. */
export function Meter({ session, track }: { session: Session; track?: string }) {
  const sides = [useRef<HTMLElement>(null), useRef<HTMLElement>(null)]
  const shown = useRef([0, 0])
  useFrames((seconds) => {
    const peaks = session.player.mixer.peaks(track)
    for (const [i, side] of sides.entries()) {
      const before = shown.current[i]!
      const level = Math.max(peaks[i]!, before * 10 ** ((-FALL * seconds) / 20))
      const now = level < 1e-4 ? 0 : level
      if (now === before) continue
      shown.current[i] = now
      side.current!.style.clipPath = `inset(${100 - placeOf(now) * 100}% 0 0 0)`
    }
  })
  return (
    <div className="meter" aria-hidden>
      {sides.map((side, i) => (
        <span key={i}>
          <i ref={side} />
        </span>
      ))}
    </div>
  )
}

/** The highest level of the master since the last click. Red once it went over 0 dB, where the sound card clips. */
export function Peak({ session }: { session: Session }) {
  const [peak, setPeak] = useState(0)
  useFrames(() => {
    const now = Math.max(...session.player.mixer.peaks())
    if (now > peak * 1.005) setPeak(now)
  })
  return (
    <button
      className={peak > 1.00001 ? 'peak clipped' : 'peak'}
      aria-label={t('峰值 {0} dB', inDb(peak))}
      data-hint={t('峰值{0}　点击复位', peak > 1.00001 ? t('　已削波') : '')}
      onClick={() => setPeak(0)}
    >
      {inDb(peak)}
    </button>
  )
}

/** How much a compressor or a limiter takes away right now. */
export function Reduction({ session, track, kind }: { session: Session; track?: string; kind: 'compressor' | 'limiter' }) {
  const bar = useRef<HTMLElement>(null)
  const text = useRef<HTMLOutputElement>(null)
  useFrames(() => {
    const reduction = session.player.playing ? session.player.mixer.reduction(track)[kind] : 0
    bar.current!.style.width = `${Math.min(1, reduction / 24) * 100}%`
    text.current!.textContent = reduction < 0.05 ? '0.0' : `-${reduction.toFixed(1)}`
  })
  return (
    <div className="reduction" data-hint={t('增益衰减　dB')}>
      <span>
        <i ref={bar} />
      </span>
      <output ref={text} aria-label={t('增益衰减')} />
    </div>
  )
}
