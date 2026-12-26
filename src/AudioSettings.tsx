import { useEffect, useRef, useState } from 'react'
import { t, type Words } from '../shared/text'
import { Input } from './recorder'
import type { Session, SessionState } from './session'

const COUNT_INS = [
  [0, t('关')],
  [1, t('1 小节')],
  [2, t('2 小节')],
] as const
/** The meter starts here. */
const LOWEST = -54

export function AudioSettings({ session, state }: { session: Session; state: SessionState }) {
  const level = useRef<HTMLElement>(null)
  const { device, output, countIn, monitor, offset } = state.input
  const [devices, setDevices] = useState<{ id: string; name: string }[]>([])
  const [outputs, setOutputs] = useState<{ id: string; name: string }[]>([])
  const [found, setFound] = useState<{ latency: number } | { problem: string } | null>(null)

  // The input is open as long as this page, to show its level.
  useEffect(() => {
    let input: Input | null = null
    let isOver = false
    let frame = 0
    setFound(null)
    // Their names only come with the permission to listen.
    const list = async () => {
      setDevices(await Input.devices())
      setOutputs(await Input.devices('audiooutput'))
    }
    Input.open(session.player.context, device).then(
      async (opened) => {
        if (isOver) return opened.close()
        input = opened
        setFound({ latency: opened.latency })
        frame = requestAnimationFrame(function tick() {
          const place = (20 * Math.log10(Math.max(1e-6, opened.peak())) - LOWEST) / -LOWEST
          const before = Number(level.current!.dataset.place ?? 0)
          const now = Math.min(1, Math.max(0, place, before - 0.01))
          level.current!.dataset.place = String(now)
          level.current!.style.clipPath = `inset(0 ${100 - now * 100}% 0 0)`
          frame = requestAnimationFrame(tick)
        })
        await list()
      },
      async (e: Error) => {
        if (isOver) return
        setFound({ problem: e.message })
        await list().catch(() => {})
      },
    )
    return () => {
      isOver = true
      cancelAnimationFrame(frame)
      input?.close()
    }
  }, [session, device])

  return (
    <>
      <fieldset>
        <legend>{t('输出')}</legend>
        <Devices label={t('输出设备')} unnamed="输出 {0}" devices={outputs} value={output} onChange={(id) => session.setInput({ output: id })} />
      </fieldset>
      <fieldset>
        <legend>{t('输入')}</legend>
        <Devices label={t('输入设备')} unnamed="输入 {0}" devices={devices} value={device} onChange={(id) => session.setInput({ device: id })} />
      </fieldset>
      <fieldset>
        <legend>{t('电平')}</legend>
        <span className="input-level">
          <i ref={level} />
        </span>
      </fieldset>
      {found && 'problem' in found && <p role="alert">{found.problem}</p>}
      <fieldset>
        <legend>{t('预备拍')}</legend>
        {COUNT_INS.map(([bars, name]) => (
          <label key={bars}>
            <input type="radio" name="count-in" checked={countIn === bars} onChange={() => session.setInput({ countIn: bars })} />
            {name}
          </label>
        ))}
      </fieldset>
      <fieldset>
        <legend>{t('监听')}</legend>
        <label>
          <input type="checkbox" checked={monitor} onChange={(e) => session.setInput({ monitor: e.target.checked })} />
          {t('录音时播放输入（需戴耳机）')}
        </label>
      </fieldset>
      <fieldset>
        <legend>{t('录音延迟')}</legend>
        <span>{found && 'latency' in found ? t('自动补偿 {0} 毫秒', Math.round(found.latency * 1000)) : t('自动补偿')}</span>
        <label>
          {t('提前')}
          <input
            type="number"
            min={-500}
            max={500}
            value={offset}
            aria-label={t('额外补偿')}
            onChange={(e) => session.setInput({ offset: Math.min(500, Math.max(-500, Math.round(Number(e.target.value)))) })}
          />
          {t('毫秒')}
        </label>
      </fieldset>
    </>
  )
}

function Devices({ label, unnamed, devices, value, onChange }: { label: string; unnamed: Words; devices: { id: string; name: string }[]; value: string; onChange: (id: string) => void }) {
  return (
    <select aria-label={label} value={value} onChange={(e) => onChange(e.target.value)}>
      <option value="">{t('系统默认')}</option>
      {devices.map(({ id, name }, i) => (
        <option key={id} value={id}>
          {name || t(unnamed, i + 1)}
        </option>
      ))}
    </select>
  )
}
