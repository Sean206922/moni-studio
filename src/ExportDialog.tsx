import { useEffect, useRef, useState } from 'react'
import type { ExportOptions } from './exporter'
import type { Session, SessionState } from './session'
import { t } from '../shared/text'

const CONTENTS = [
  ['mix', t('混音')],
  ['stems', t('分轨')],
  ['raw', t('分轨，无效果')],
  ['midi', t('音符')],
] as const
const FORMATS = [
  ['wav', t('WAV 24 位')],
  ['mp3', 'MP3 320 kbps'],
] as const

export function ExportDialog({ session, state, onClose }: { session: Session; state: SessionState; onClose: () => void }) {
  const box = useRef<HTMLDialogElement>(null)
  const { loop, exporting } = state
  const [part, setPart] = useState<'song' | 'loop'>('song')
  const [content, setContent] = useState<(typeof CONTENTS)[number][0]>('mix')
  const [format, setFormat] = useState<ExportOptions['format']>('wav')
  useEffect(() => box.current!.showModal(), [])
  const number = (bar: number) => Number(bar.toFixed(2))
  return (
    <dialog ref={box} className="dialog" aria-label={t('导出')} onClose={onClose}>
      <form
        onSubmit={(e) => {
          e.preventDefault()
          const range = part === 'loop' ? loop : undefined
          const work = content === 'midi' ? session.exportMidi(range) : session.exportSong({ content, format, range })
          void work.then(() => box.current?.close())
        }}
      >
        <h2>{t('导出')}</h2>
        <Choice label={t('范围')} value={part} onChange={setPart} options={[['song', t('整首')], ['loop', t('循环区域　{0}–{1}', number(loop.startBar), number(loop.startBar + loop.bars))]]} />
        <Choice label={t('内容')} value={content} onChange={setContent} options={CONTENTS} />
        {content === 'midi' ? <Choice label={t('格式')} value="midi" onChange={() => {}} options={[['midi', 'MIDI']]} /> : <Choice label={t('格式')} value={format} onChange={setFormat} options={FORMATS} />}
        <div className="dialog-buttons">
          <button type="button" className="plain" onClick={() => box.current!.close()}>
            {t('取消')}
          </button>
          <button className="apply" disabled={exporting}>
            {exporting ? t('导出中') : t('导出')}
          </button>
        </div>
      </form>
    </dialog>
  )
}

function Choice<T extends string>({ label, value, options, onChange }: { label: string; value: T; options: readonly (readonly [T, string])[]; onChange: (value: T) => void }) {
  return (
    <fieldset>
      <legend>{label}</legend>
      {options.map(([option, name]) => (
        <label key={option}>
          <input type="radio" name={label} checked={option === value} onChange={() => onChange(option)} />
          {name}
        </label>
      ))}
    </fieldset>
  )
}
