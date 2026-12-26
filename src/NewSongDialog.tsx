import { useEffect, useRef, useState } from 'react'
import { FolderField, inside, PathText } from './FolderField'
import type { Session, SessionState } from './session'
import { t } from '../shared/text'

/** Asks what the song is called and where its folder goes. Stays open with the reason if that does not work. */
export function NewSongDialog({ session, state, onClose }: { session: Session; state: SessionState; onClose: () => void }) {
  const box = useRef<HTMLDialogElement>(null)
  const [name, setName] = useState('')
  const [folder, setFolder] = useState(state.settings.folder)
  const [error, setError] = useState('')
  const [isBusy, setBusy] = useState(false)
  useEffect(() => {
    box.current!.showModal()
    box.current!.querySelector('input')!.focus()
  }, [])
  const wanted = name.trim().replace(/\s+/g, ' ')
  return (
    <dialog ref={box} className="dialog form-dialog" aria-label={t('新建歌曲')} onClose={onClose}>
      <form
        onSubmit={(e) => {
          e.preventDefault()
          if (!wanted || isBusy) return
          setBusy(true)
          setError('')
          session.startSong({ name: wanted, folder }).catch((e: Error) => {
            setBusy(false)
            setError(e.message)
          })
        }}
      >
        <h2>{t('新建歌曲')}</h2>
        <fieldset>
          <legend>{t('名称')}</legend>
          <input aria-label={t('歌曲名称')} value={name} maxLength={64} autoComplete="off" onChange={(e) => setName(e.target.value)} />
        </fieldset>
        <fieldset>
          <legend>{t('文件夹')}</legend>
          <FolderField session={session} label={t('文件夹')} value={folder} onChange={setFolder} />
        </fieldset>
        <p className="outcome">{wanted && <PathText path={inside(folder, wanted)} />}</p>
        {error && <p role="alert">{error}</p>}
        <div className="dialog-buttons">
          <button type="button" className="plain" onClick={() => box.current!.close()}>
            {t('取消')}
          </button>
          <button className="apply" disabled={isBusy || !wanted}>
            {t('新建')}
          </button>
        </div>
      </form>
    </dialog>
  )
}
