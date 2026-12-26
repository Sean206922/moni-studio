import { useCallback, useState, type MouseEvent } from 'react'
import { blockIdOf } from '../shared/song'
import { MOD } from './keys'
import { Menu, type MenuItem } from './Menu'
import type { Session, SessionState } from './session'
import { t } from '../shared/text'

export type DialogName = 'export' | 'record' | 'rename' | 'copy'

/** Everything the program can do, by kind, in one place. What is used all the time also has a button or a key. */
export function MenuBar({ session, state, onDialog, onNew }: { session: Session; state: SessionState; onDialog: (name: DialogName) => void; onNew: () => void }) {
  const [open, setOpen] = useState<{ at: number; x: number; y: number } | null>(null)
  const close = useCallback(() => setOpen(null), [])
  const menus = menusFor(session, state, onDialog, onNew)
  const show = (at: number, title: HTMLElement) => {
    const { left, bottom } = title.getBoundingClientRect()
    setOpen({ at, x: left, y: bottom + 2 })
  }
  const go = (by: number) => {
    const at = (open!.at + by + menus.length) % menus.length
    show(at, document.querySelectorAll<HTMLElement>('.menu-bar > button')[at]!)
  }
  return (
    <nav className="menu-bar" aria-label={t('菜单')}>
      {menus.map(([title], i) => (
        <button
          key={title}
          aria-haspopup="menu"
          aria-expanded={open?.at === i}
          onClick={(e: MouseEvent<HTMLElement>) => show(i, e.currentTarget)}
          // With one of them open, the others open as the mouse goes over them.
          onPointerEnter={(e) => open && open.at !== i && show(i, e.currentTarget)}
        >
          {title}
        </button>
      ))}
      {open && <Menu key={open.at} x={open.x} y={open.y} groups={menus[open.at]![1]} onClose={close} onSide={go} />}
    </nav>
  )
}

function menusFor(session: Session, state: SessionState, onDialog: (name: DialogName) => void, onNew: () => void): [string, MenuItem[][]][] {
  const { panels, picked, loop, recording } = state
  const none = picked.length === 0
  const [id] = session.pickedClips.flatMap(({ src }) => blockIdOf(src) ?? [])
  const { view } = session
  return [
    [
      t('文件'),
      [
        [
          { label: t('新建歌曲'), run: onNew },
          { label: t('重命名'), disabled: !state.canRename, run: () => onDialog('rename') },
          { label: t('另存为'), run: () => onDialog('copy') },
        ],
        [
          { label: t('导入'), run: () => void session.importHere() },
          { label: t('导出'), run: () => onDialog('export') },
        ],
        [
          { label: t('导出代码块'), disabled: !id || !session.canExport(id), run: () => session.exportBlock(id!) },
          { label: t('导出代码块 MIDI'), disabled: !id, run: () => void session.exportBlockMidi(id!) },
        ],
      ],
    ],
    [
      t('编辑'),
      [
        [
          { label: t('撤销'), keys: `${MOD} Z`, disabled: !session.canUndo, run: () => session.undo() },
          { label: t('重做'), keys: `${MOD} Y`, disabled: !session.canRedo, run: () => session.redo() },
        ],
        [
          { label: t('剪切'), keys: `${MOD} X`, disabled: none, run: () => session.cutSelected() },
          { label: t('复制'), keys: `${MOD} C`, disabled: none, run: () => session.copySelected() },
          { label: t('粘贴'), keys: `${MOD} V`, disabled: !session.canPaste, run: () => session.paste() },
          { label: t('重复'), keys: `${MOD} D`, disabled: none, run: () => session.repeatSelected() },
          { label: t('删除'), keys: 'Delete', disabled: none, run: () => session.removeSelected() },
        ],
        [
          { label: t('全选'), keys: `${MOD} A`, run: () => session.pickAll() },
          { label: t('取消选择'), keys: 'Esc', disabled: !session.hasSelection, run: () => session.clearSelection() },
        ],
        [
          { label: t('在播放头处分割'), keys: `${MOD} E`, disabled: none, run: () => session.splitSelected() },
          { label: t('合并为音频'), keys: `${MOD} J`, disabled: none, run: () => void session.bouncePicked() },
          { label: t('倒放'), keys: 'R', disabled: none, run: () => session.reversePicked() },
          { label: t('停用'), keys: '0', disabled: none, run: () => session.mutePicked() },
        ],
      ],
    ],
    [
      t('创建'),
      [
        [{ label: t('添加轨道'), run: () => session.addTrack() }],
        [
          { label: t('新建片段'), keys: t('双击'), run: () => session.newBlock() },
          { label: t('新建鼓组'), run: () => session.newBlock('drums') },
          { label: t('录音'), keys: 'F9', run: () => void session.record() },
          { label: t('用 Agent 编写'), keys: `${MOD} I`, run: () => session.goToAgent() },
        ],
        [{ label: t('添加标记'), run: () => session.addMarker(session.playhead) }],
      ],
    ],
    [
      t('视图'),
      [
        [
          { label: t('浏览器'), keys: `${MOD} B`, checked: panels.browser, run: () => session.showPanel('browser', !panels.browser) },
          { label: t('编辑器'), keys: 'E', checked: session.isEditorOpen, run: () => session.showPanel('editor', !session.isEditorOpen) },
          { label: t('旋钮'), keys: 'B', checked: panels.knobs, run: () => session.showPanel('knobs', !panels.knobs) },
          { label: 'Agent', keys: `${MOD} I`, checked: panels.agent, run: () => session.showPanel('agent', !panels.agent) },
        ],
        [
          { label: t('现场'), keys: 'L', checked: panels.stage, run: () => session.setPanels({ stage: !panels.stage }) },
          { label: t('现场用方格'), keys: 'V', checked: panels.stageView === 'tiles', run: () => session.setPanels({ stage: true, stageView: panels.stageView === 'tiles' ? 'rows' : 'tiles' }) },
          { label: t('自动化'), keys: 'A', checked: panels.automation, run: () => session.setPanels({ automation: !panels.automation }) },
          { label: t('自动滚屏'), checked: panels.follow, run: () => session.setPanels({ follow: !panels.follow }) },
        ],
        [
          { label: t('放大'), keys: '+', run: () => view?.zoomIn() },
          { label: t('缩小'), keys: '-', run: () => view?.zoomOut() },
          { label: t('显示整首歌'), keys: 'Z', run: () => view?.zoomToSong() },
        ],
      ],
    ],
    [
      t('走带'),
      [
        [
          { label: state.playing ? t('暂停') : t('播放'), keys: t('空格'), run: () => session.toggle() },
          { label: t('回到开头'), keys: 'Home', run: () => session.seekBar(1) },
        ],
        [
          { label: t('循环'), keys: 'C', checked: loop.on, run: () => session.setLoop({ on: !loop.on }) },
          { label: t('循环选中的片段'), keys: 'U', disabled: none, run: () => session.loopSelected() },
          { label: t('节拍器'), keys: `${MOD} M`, checked: panels.metronome, run: () => session.setMetronome(!panels.metronome) },
        ],
        [
          { label: t('上一个标记'), keys: ',', run: () => session.goToMarker(-1) },
          { label: t('下一个标记'), keys: '.', run: () => session.goToMarker(1) },
        ],
        [{ label: t('录音设置'), disabled: recording !== null, run: () => onDialog('record') }],
      ],
    ],
  ]
}
