import { useEffect, useRef, useState } from 'react'
import { t } from '../shared/text'

/** Asks for the name of the song. Stays open with the reason if the name cannot be used. */
export function NameDialog({ title, name, action, onDone, onClose }: { title: string; name: string; action: string; onDone: (name: string) => Promise<void>; onClose: () => void }) {
  const box = useRef<HTMLDialogElement>(null)
  const [error, setError] = useState('')
  const [isBusy, setBusy] = useState(false)
  useEffect(() => {
    box.current!.showModal()
    box.current!.querySelector('input')!.select()
  }, [])
  return (
    <dialog ref={box} className="dialog name-dialog" aria-label={title} onClose={onClose}>
      <form
        onSubmit={(e) => {
          e.preventDefault()
          const wanted = String(new FormData(e.currentTarget).get('name')).trim()
          if (!wanted || isBusy) return
          if (wanted === name) return box.current!.close()
          setBusy(true)
          onDone(wanted).then(
            () => box.current!.close(),
            (e: Error) => {
              setBusy(false)
              setError(e.message)
            },
          )
        }}
      >
        <h2>{title}</h2>
        <input name="name" aria-label={t('歌曲名称')} defaultValue={name} maxLength={64} autoComplete="off" />
        {error && <p role="alert">{error}</p>}
        <div className="dialog-buttons">
          <button type="button" className="plain" onClick={() => box.current!.close()}>
            {t('取消')}
          </button>
          <button className="apply" disabled={isBusy}>
            {action}
          </button>
        </div>
      </form>
    </dialog>
  )
}
