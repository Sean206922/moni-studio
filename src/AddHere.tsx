import { AudioLines, Circle, Code, Drum, MessageSquareText } from 'lucide-react'
import type { Session } from './session'

/** The ways to fill an empty place. `target` in the session says where that is. */
export const waysToAdd = (session: Session) => [
  { label: '新建片段', icon: Code, hint: '新建代码片段', run: () => session.newBlock() },
  { label: '新建鼓组', icon: Drum, hint: '新建鼓组，用步进编辑', run: () => session.newBlock('drums') },
  { label: '导入', icon: AudioLines, hint: '导入 WAV、MP3、M4A、FLAC、OGG 或 MIDI　可拖入时间线', run: () => void session.importHere() },
  { label: '用 Agent 编写', icon: MessageSquareText, hint: '用 Agent 编写新片段', run: () => session.goToAgent() },
]

/** `before` marks the place first, where a click does not do so by itself. */
export function AddHere({ session, before }: { session: Session; before?: () => void }) {
  const ways = waysToAdd(session)
  ways.splice(3, 0, { label: '录音', icon: Circle, hint: '从播放头开始录音　F9', run: () => void session.record() })
  return (
    <div className="add-here" role="group" aria-label="在这里添加">
      {ways.map(({ label, icon: Icon, hint, run }) => (
        <button
          key={label}
          className="plain"
          data-hint={hint}
          onClick={() => {
            before?.()
            run()
          }}
        >
          <Icon size={14} /> {label}
        </button>
      ))}
    </div>
  )
}
