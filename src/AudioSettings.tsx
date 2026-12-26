import { useCallback, useEffect, useRef, useState } from 'react'
import { t, type Words } from '../shared/text'
import { Input } from './recorder'
import type { Session, SessionState } from './session'

const COUNT_INS = [
  [0, t('关')],
  [1, t('1 小节')],
  [2, t('2 小节')],
] as const
const BUFFERS = [
  ['interactive', t('低延迟')],
  ['balanced', t('标准')],
  ['playback', t('稳定')],
] as const
/** The meter starts here. */
const LOWEST = -54

export function AudioSettings({ session, state }: { session: Session; state: SessionState }) {
  const level = useRef<HTMLElement>(null)
  const { device, output, buffer, clicks, countIn, monitor, offset } = state.input
  // A new buffer loads the page again.
  const isBusy = state.ai.step !== null || state.recording !== null
  const [devices, setDevices] = useState<{ id: string; name: string }[]>([])
  const [outputs, setOutputs] = useState<{ id: string; name: string }[]>([])
  const [isTesting, setTesting] = useState(false)
  const [found, setFound] = useState<{ latency: number } | { problem: string } | null>(null)

  // Their names only come with the permission to listen.
  const list = useCallback(async () => {
    setDevices(await Input.devices())
    setOutputs(await Input.devices('audiooutput'))
  }, [])
  useEffect(() => void list().catch(() => {}), [list])

  // Only when asked for: an open input switches wireless headphones to the quality of a phone call.
  useEffect(() => {
    if (!isTesting) return
    let input: Input | null = null
    let isOver = false
    let frame = 0
    setFound(null)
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
  }, [session, device, isTesting, list])

  return (
    <>
      <h3>{t('回放')}</h3>
      <fieldset>
        <legend>{t('输出')}</legend>
        <Devices label={t('输出设备')} unnamed="输出 {0}" devices={outputs} value={output} onChange={(id) => session.setInput({ output: id })} />
        <button className="plain" aria-label={t('测试输出')} onClick={() => void session.player.test()}>
          {t('测试')}
        </button>
      </fieldset>
      <fieldset role="radiogroup" aria-label={t('缓冲')}>
        <legend>{t('缓冲')}</legend>
        {BUFFERS.map(([id, name]) => (
          <label key={id}>
            <input type="radio" name="buffer" checked={buffer === id} disabled={isBusy} onChange={() => session.setInput({ buffer: id })} />
            {name}
          </label>
        ))}
        <small>{t('有爆音时选“稳定”')}</small>
      </fieldset>
      <fieldset>
        <legend>{t('节拍器')}</legend>
        <input
          type="range"
          min={0}
          max={1}
          step={0.05}
          value={clicks}
          aria-label={t('节拍器音量')}
          onChange={(e) => session.setInput({ clicks: Number(e.target.value) })}
        />
        <span className="percent">{Math.round(clicks * 100)}%</span>
      </fieldset>
      <h3>{t('录制')}</h3>
      <fieldset>
        <legend>{t('输入')}</legend>
        <Devices label={t('输入设备')} unnamed="输入 {0}" devices={devices} value={device} onChange={(id) => session.setInput({ device: id })} />
      </fieldset>
      <fieldset>
        <legend>{t('电平')}</legend>
        <span className="input-level">{isTesting && <i ref={level} />}</span>
        <button className="plain" aria-label={isTesting ? t('停止测试输入') : t('测试输入')} onClick={() => setTesting(!isTesting)}>
          {isTesting ? t('停止') : t('测试')}
        </button>
      </fieldset>
      {isTesting && found && 'problem' in found && <p role="alert">{found.problem}</p>}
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
