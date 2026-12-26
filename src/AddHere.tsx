import { AudioLines, Circle, Code, Drum, MessageSquareText } from 'lucide-react'
import type { Session } from './session'
import { t } from '../shared/text'

/** The ways to fill the place that is selected. */
export const waysToAdd = (session: Session) => [
  { label: t('新建片段'), icon: Code, hint: t('新建代码片段　双击'), run: () => session.newBlock() },
  { label: t('新建鼓组'), icon: Drum, hint: t('新建鼓组，用步进编辑'), run: () => session.newBlock('drums') },
  { label: t('导入'), icon: AudioLines, hint: t('导入 WAV、MP3、M4A、FLAC、OGG 或 MIDI　可拖入时间线'), run: () => void session.importHere() },
  { label: t('录音'), icon: Circle, hint: t('从播放头开始录音　F9'), run: () => void session.record() },
  { label: t('用 Agent 编写'), icon: MessageSquareText, hint: t('用 Agent 编写新片段'), run: () => session.goToAgent() },
]

/** Stands below the selected place until one of them is chosen. */
export function AddHere({ session, style }: { session: Session; style: { left: number; top: number } }) {
  return (
    <div className="add-here" role="toolbar" aria-label={t('在这里添加')} style={style}>
      {waysToAdd(session).map(({ label, icon: Icon, hint, run }) => (
        <button
          key={label}
          data-hint={hint}
          onClick={() => {
            session.setOffering(false)
            run()
          }}
        >
          <Icon size={14} /> {label}
        </button>
      ))}
    </div>
  )
}
