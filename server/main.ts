import { mkdir, readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { AGENT_FILE } from './agentFile'
import { createApp } from './app'
import { ClaudeCode } from './claudeCode'
import { Codex } from './codex'
import { Grok } from './grok'
import { Library } from './library'
import { openOutside } from './openOutside'
import { chosenHome, SETTINGS_DIR, songsIn } from './places'
import { SettingsFile } from './settings'
import { t } from '../shared/text'
import type { FromService, ToService } from '../shared/client'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const args = process.argv.slice(2)
const firstPort = Number(process.env.PORT ?? 4600)

// Started from inside Claude Code, this would inherit the access of that session, which is not meant for it.
if (process.env.CLAUDECODE) for (const name of Object.keys(process.env)) if (/^ANTHROPIC_/i.test(name)) delete process.env[name]

/** The window that started this, in the desktop program. */
const parent = (process as { parentPort?: { postMessage: (message: FromService) => void; on: (event: 'message', heard: (event: { data: ToService }) => void) => void } }).parentPort
/** Who waits for the folder that the person is choosing. */
let picked = (_folder: string | null) => {}
const pickFolder = (from: string) =>
  new Promise<string | null>((resolve) => {
    picked(null)
    picked = resolve
    parent!.postMessage({ pickFrom: from })
  })
const settings = new SettingsFile(SETTINGS_DIR)
settings.speak()

try {
  const library = await Library.open({
    folder: args.find((a) => !a.startsWith('--')),
    sample: path.join(root, 'demo-song'),
    songsDir: process.env.MUSIC_IDE_SONGS ?? songsIn(chosenHome()),
    settingsDir: SETTINGS_DIR,
    settings,
  })
  const { version } = JSON.parse(await readFile(path.join(root, 'package.json'), 'utf8')) as { version: string }
  const wishes = () => settings.now.wishes
  const agents = [ClaudeCode, Codex, Grok].map((Program) => new Program(undefined, undefined, wishes))
  const { server, agentToken } = createApp(library, path.join(root, 'dist', 'web'), agents, { mcpFile: path.join(root, 'dist', 'server', 'mcp.js'), version, ...(parent && { client: { pickFolder, setScale: (scale) => parent.postMessage({ scale }) } }) })
  let port = firstPort
  server.on('error', (e: NodeJS.ErrnoException) => {
    if (e.code !== 'EADDRINUSE' || port >= firstPort + 20) throw e
    server.listen(++port, '127.0.0.1')
  })
  server.on('listening', () => {
    const url = `http://localhost:${port}/`
    void announce(port, agentToken).catch(() => console.error(t('外部 Agent 无法连接：没有写入 agent.json')))
    console.log(t('工程：{0}\n打开：{1}\n关掉这个窗口就会停止。', library.current.dir, url))
    if (!args.includes('--no-open')) openOutside(url)
    parent?.postMessage({ url })
  })
  server.listen(port, '127.0.0.1')
  parent?.on('message', ({ data }) => (data === 'stop' ? void library.settled().then(() => process.exit()) : picked(data.folder)))
} catch (e) {
  console.error((e as Error).message)
  process.exitCode = 1
}

/** Of several apps, the one that was started last is the one that agents reach. */
async function announce(port: number, token: string) {
  await mkdir(path.dirname(AGENT_FILE), { recursive: true, mode: 0o700 })
  await writeFile(AGENT_FILE, JSON.stringify({ port, token }), { mode: 0o600 })
}
