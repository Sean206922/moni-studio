import { useEffect, useRef, useState } from 'react'
import { Input } from './recorder'
import type { Session, SessionState } from './session'

const COUNT_INS = [
  [0, '关'],
  [1, '1 小节'],
  [2, '2 小节'],
] as const
/** The meter starts here. */
const LOWEST = -54

export function RecordDialog({ session, state, onClose }: { session: Session; state: SessionState; onClose: () => void }) {
  const box = useRef<HTMLDialogElement>(null)
  const level = useRef<HTMLElement>(null)
  const { device, countIn, monitor, offset } = state.input
  const [devices, setDevices] = useState<{ id: string; name: string }[]>([])
  const [found, setFound] = useState<{ latency: number } | { problem: string } | null>(null)
  useEffect(() => box.current!.showModal(), [])

  // The input is open as long as the dialog, to show its level.
  useEffect(() => {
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
        setDevices(await Input.devices())
      },
      async (e: Error) => {
        if (isOver) return
        setFound({ problem: e.message })
        setDevices(await Input.devices().catch(() => []))
      },
    )
    return () => {
      isOver = true
      cancelAnimationFrame(frame)
      input?.close()
    }
  }, [session, device])

  return (
    <dialog ref={box} className="dialog record-dialog" aria-label="录音设置" onClose={onClose}>
      <form method="dialog">
        <h2>录音设置</h2>
        <fieldset>
          <legend>输入</legend>
          <select aria-label="输入设备" value={device} onChange={(e) => session.setInput({ device: e.target.value })}>
            <option value="">系统默认</option>
            {devices.map(({ id, name }, i) => (
              <option key={id} value={id}>
                {name || `输入 ${i + 1}`}
              </option>
            ))}
          </select>
        </fieldset>
        <fieldset>
          <legend>电平</legend>
          <span className="input-level">
            <i ref={level} />
          </span>
        </fieldset>
        {found && 'problem' in found && <p role="alert">{found.problem}</p>}
        <fieldset>
          <legend>预备拍</legend>
          {COUNT_INS.map(([bars, name]) => (
            <label key={bars}>
              <input type="radio" name="count-in" checked={countIn === bars} onChange={() => session.setInput({ countIn: bars })} />
              {name}
            </label>
          ))}
        </fieldset>
        <fieldset>
          <legend>监听</legend>
          <label>
            <input type="checkbox" checked={monitor} onChange={(e) => session.setInput({ monitor: e.target.checked })} />
            录音时播放输入（需戴耳机）
          </label>
        </fieldset>
        <fieldset>
          <legend>录音延迟</legend>
          <span>{found && 'latency' in found ? `自动补偿 ${Math.round(found.latency * 1000)} 毫秒` : '自动补偿'}</span>
          <label>
            提前
            <input
              type="number"
              min={-500}
              max={500}
              value={offset}
              aria-label="额外补偿"
              onChange={(e) => session.setInput({ offset: Math.min(500, Math.max(-500, Math.round(Number(e.target.value)))) })}
            />
            毫秒
          </label>
        </fieldset>
        <div className="dialog-buttons">
          <button className="apply">完成</button>
        </div>
      </form>
    </dialog>
  )
}
