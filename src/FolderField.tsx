import { useState } from 'react'
import { pickFolder } from './api'
import type { Session } from './session'
import { t } from '../shared/text'

/** A folder on this computer. Where the window of the system is out of reach, as in a browser, the address is typed. */
export function FolderField({ session, label, value, onChange }: { session: Session; label: string; value: string; onChange: (folder: string) => void }) {
  const [isOpen, setOpen] = useState(false)
  if (!session.state.settings.isClient) return <input key={value} aria-label={label} defaultValue={value} spellCheck={false} onBlur={({ target }) => {
    const folder = target.value.trim()
    if (folder && folder !== value) onChange(folder)
  }} />
  return (
    <>
      <PathText path={value} />
      <button
        type="button"
        className="plain"
        aria-label={t('更改{0}', label)}
        disabled={isOpen}
        onClick={() => {
          setOpen(true)
          void pickFolder(value)
            .then((folder) => folder && onChange(folder), (e: Error) => session.tell(e.message, true))
            .finally(() => setOpen(false))
        }}
      >
        {t('更改')}
      </button>
    </>
  )
}

/** The end of an address says the most, so what does not fit is cut off at the start. */
export const PathText = ({ path }: { path: string }) => (
  <span className="path" title={path}>
    <bdi>{path}</bdi>
  </span>
)

export const inside = (folder: string, name: string) => {
  const mark = folder.includes('\\') ? '\\' : '/'
  return folder.endsWith(mark) ? folder + name : `${folder}${mark}${name}`
}
