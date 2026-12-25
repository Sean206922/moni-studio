import { AudioLines, Code, MessageSquareText } from 'lucide-react'
import type { Session } from './session'

/** The three ways to fill an empty place. `target` in the session says where that is. */
export const waysToAdd = (session: Session) => [
  { label: '让 Agent 写', icon: MessageSquareText, hint: '在 Agent 里说想要什么，先试听再决定', run: () => session.goToAgent() },
  { label: '写代码', icon: Code, hint: '新建一个代码片段，在编辑器里写', run: () => session.newBlock() },
  { label: '导入音频', icon: AudioLines, hint: '选择 WAV、MP3、M4A、FLAC 或 OGG 文件。也可以直接拖进来', run: () => void session.importHere() },
]

/** `before` marks the place first, where a click does not do so by itself. */
export function AddHere({ session, before }: { session: Session; before?: () => void }) {
  return (
    <div className="add-here" role="group" aria-label="在这里添加">
      {waysToAdd(session).map(({ label, icon: Icon, hint, run }) => (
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
