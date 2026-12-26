import { useEffect, useRef, useState } from 'react'
import { MAX_WISHES, SCALES, type Scale } from '../shared/settings'
import { languageNow, t, type Language } from '../shared/text'
import type { AgentId } from '../shared/ai'
import { AgentRows, Command } from './AgentSetup'
import { agentCommands } from './api'
import { AudioSettings } from './AudioSettings'
import { FolderField } from './FolderField'
import { FREE_KEY, COPY_KEY, MOD } from './keys'
import type { Session, SessionState, SettingsPage } from './session'

const PAGES: [SettingsPage, string][] = [
  ['general', t('通用')],
  ['agent', 'Agent'],
  ['audio', t('音频')],
  ['keys', t('快捷键')],
]

interface Props {
  session: Session
  state: SessionState
}

/** Where everybody who has the program finds its source, as its license asks. */
const SOURCE = 'https://github.com/Sean206922/moni-studio'

/** Every choice counts at once, as in other music software. */
export function SettingsDialog({ session, state, page, onClose }: Props & { page: SettingsPage; onClose: () => void }) {
  const box = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    box.current!.showModal()
    box.current!.querySelector<HTMLElement>('[aria-current]')!.focus()
  }, [])
  const Page = { general: General, agent: Agent, audio: AudioSettings, keys: Keys }[page]
  return (
    <dialog ref={box} className="dialog settings" aria-label={t('设置')} onClose={onClose}>
      <nav aria-label={t('设置')}>
        <h2>{t('设置')}</h2>
        {PAGES.map(([id, name]) => (
          <button key={id} aria-current={id === page || undefined} onClick={() => session.openDialog(`settings ${id}`)}>
            {name}
          </button>
        ))}
      </nav>
      <div className="settings-page" role="group" aria-label={PAGES.find(([id]) => id === page)![1]}>
        <Page session={session} state={state} />
      </div>
      <button className="apply" onClick={() => box.current!.close()}>
        {t('完成')}
      </button>
    </dialog>
  )
}

function General({ session, state }: Props) {
  const { folder, version, startWith, scale = 100, isClient } = state.settings
  return (
    <>
      <fieldset>
        <legend>{t('语言')}</legend>
        <LanguageChoice session={session} state={state} />
      </fieldset>
      {isClient && (
        <fieldset>
          <legend>{t('界面大小')}</legend>
          <select aria-label={t('界面大小')} value={scale} onChange={(e) => void session.choose({ scale: Number(e.target.value) as Scale })}>
            {SCALES.map((percent) => (
              <option key={percent} value={percent}>
                {percent}%
              </option>
            ))}
          </select>
        </fieldset>
      )}
      <fieldset>
        <legend>{t('启动时')}</legend>
        <select aria-label={t('启动时')} value={startWith ?? ''} onChange={(e) => void session.choose({ startWith: e.target.value === 'last' ? 'last' : null })}>
          <option value="">{t('新建空白歌曲')}</option>
          <option value="last">{t('打开上次修改的歌曲')}</option>
        </select>
      </fieldset>
      <fieldset>
        <legend>{t('新歌位置')}</legend>
        <FolderField session={session} label={t('新歌位置')} value={folder} onChange={(folder) => void session.choose({ folder })} />
      </fieldset>
      <fieldset>
        <legend>{t('版本')}</legend>
        <span>{version}</span>
        <a className="plain" href="/licenses.md" target="_blank">
          {t('开源许可')}
        </a>
        <a className="plain" href={SOURCE} target="_blank" rel="noreferrer">
          {t('源代码')}
        </a>
        <button className="plain" data-hint={t('版本、系统、Agent 状态和崩溃记录。不含歌曲和对话')} onClick={() => void session.copyReport()}>
          {t('复制诊断信息')}
        </button>
      </fieldset>
    </>
  )
}

/** In their own words, so that everybody finds the way back. */
export function LanguageChoice({ session, state }: Props) {
  const change = async (language: Language | null) => {
    const before = languageNow()
    await session.choose({ language })
    // The words are chosen while the page loads.
    if (language !== before) await session.reload()
  }
  return (
    <select aria-label={t('语言')} value={state.settings.language ?? ''} disabled={state.ai.step !== null} onChange={(e) => void change((e.target.value || null) as Language | null)}>
      <option value="">{t('跟随系统')}</option>
      <option value="zh">中文</option>
      <option value="en">English</option>
    </select>
  )
}

function Agent({ session, state }: Props) {
  const { wishes = '' } = state.settings
  return (
    <>
      <AgentRows session={session} state={state} canConnect />
      <section>
        <h3>{t('个人要求')}</h3>
        <textarea
          aria-label={t('个人要求')}
          rows={3}
          maxLength={MAX_WISHES}
          defaultValue={wishes}
          placeholder={t('每次请求都会附上')}
          onBlur={(e) => e.target.value.trim() !== wishes && void session.choose({ wishes: e.target.value })}
        />
      </section>
      <Outside session={session} />
    </>
  )
}

/** For people who would rather stay in the terminal. */
function Outside({ session }: { session: Session }) {
  const [commands, setCommands] = useState<Record<AgentId, string> | null>(null)
  const [id, setId] = useState<AgentId>('claude-code')
  useEffect(() => {
    agentCommands().then(setCommands, (e: Error) => session.tell(e.message, true))
  }, [session])
  return (
    <details>
      <summary>{t('从终端连接')}</summary>
      <div>
        <select aria-label={t('从终端连接')} value={id} onChange={(e) => setId(e.target.value as AgentId)}>
          <option value="claude-code">Claude Code</option>
          <option value="codex">Codex</option>
          <option value="grok">Grok Build</option>
        </select>
        <p>{t('在终端运行一次。草稿仍在软件里试听和接受')}</p>
      </div>
      <Command session={session} text={commands?.[id] ?? ''} />
    </details>
  )
}

const KEYS: [string, [string, string][]][] = [
  [
    t('走带'),
    [
      [t('播放 / 暂停'), t('空格')],
      [t('回到开头'), 'Home'],
      [t('录音'), 'F9'],
      [t('循环'), 'C'],
      [t('循环所选'), 'U'],
      [t('节拍器'), `${MOD} M`],
      [t('上一个 / 下一个标记'), ',  .'],
    ],
  ],
  [
    t('编辑'),
    [
      [t('撤销 / 重做'), `${MOD} Z  ${MOD} Y`],
      [t('分割'), `${MOD} E`],
      [t('重复'), `${MOD} D`],
      [t('合并为音频'), `${MOD} J`],
      [t('倒放'), 'R'],
      [t('停用 / 启用'), '0'],
      [t('拖动时复制'), COPY_KEY],
      [t('拖动时不吸附'), FREE_KEY],
    ],
  ],
  [
    t('轨道'),
    [
      [t('静音'), 'M'],
      [t('独奏'), 'S'],
      [t('自动化'), 'A'],
    ],
  ],
  [
    t('视图'),
    [
      [t('浏览器'), `${MOD} B`],
      [t('编辑器'), 'E'],
      [t('代码 / 音符'), 'N'],
      [t('旋钮'), 'B'],
      ['Agent', `${MOD} I`],
      [t('现场'), 'L'],
      [t('设置'), `${MOD} ,`],
    ],
  ],
  [
    'Agent',
    [
      [t('按住听原版'), 'O'],
      [t('接受草稿'), `${MOD} Enter`],
      [t('拒绝草稿'), `${MOD} Shift Backspace`],
    ],
  ],
]

function Keys() {
  return (
    <div className="keys">
      {KEYS.map(([title, rows]) => (
        <section key={title}>
          <h3>{title}</h3>
          <dl>
            {rows.map(([name, keys]) => (
              <div key={name}>
                <dt>{name}</dt>
                <dd>
                  <kbd>{keys}</kbd>
                </dd>
              </div>
            ))}
          </dl>
        </section>
      ))}
    </div>
  )
}
