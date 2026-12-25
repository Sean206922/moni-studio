import { spawn } from 'node:child_process'
import { mkdir, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { Ai } from './ai'
import { AGENT_FILE } from './agentFile'
import { createApp } from './app'
import { ClaudeCode } from './claudeCode'
import { Library } from './library'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const args = process.argv.slice(2)
const firstPort = Number(process.env.PORT ?? 4600)

// Started from inside Claude Code, this would inherit the access of that session, which is not meant for it.
if (process.env.CLAUDECODE) for (const name of Object.keys(process.env)) if (/^ANTHROPIC_/i.test(name)) delete process.env[name]

/** The window that started this, in the desktop program. */
const client = (process as { parentPort?: { postMessage: (message: unknown) => void; on: (event: 'message', heard: () => void) => void } }).parentPort

try {
  const library = await Library.open({
    folder: args.find((a) => !a.startsWith('--')),
    sample: path.join(root, 'demo-song'),
    songsDir: process.env.MUSIC_IDE_SONGS ?? path.join(homedir(), 'Music', 'music-ide'),
    settingsDir: path.join(homedir(), '.music-ide'),
  })
  const { server, agentToken } = createApp(library, path.join(root, 'dist', 'web'), new Ai(), new ClaudeCode(), path.join(root, 'dist', 'server', 'mcp.js'))
  let port = firstPort
  server.on('error', (e: NodeJS.ErrnoException) => {
    if (e.code !== 'EADDRINUSE' || port >= firstPort + 20) throw e
    server.listen(++port, '127.0.0.1')
  })
  server.on('listening', () => {
    const url = `http://localhost:${port}/`
    void announce(port, agentToken).catch(() => console.error('外部 Agent 无法连接：没有写入 agent.json'))
    console.log(`工程：${library.current.dir}\n打开：${url}\n关掉这个窗口就会停止。`)
    if (!args.includes('--no-open')) openBrowser(url)
    client?.postMessage({ url })
  })
  server.listen(port, '127.0.0.1')
  // It only ever says that it is time to stop.
  client?.on('message', () => void library.settled().then(() => process.exit()))
} catch (e) {
  console.error((e as Error).message)
  process.exitCode = 1
}

/** Of several apps, the one that was started last is the one that agents reach. */
async function announce(port: number, token: string) {
  await mkdir(path.dirname(AGENT_FILE), { recursive: true, mode: 0o700 })
  await writeFile(AGENT_FILE, JSON.stringify({ port, token }), { mode: 0o600 })
}

function openBrowser(url: string) {
  const [command, ...rest] =
    process.platform === 'win32'
      ? ['cmd', '/c', 'start', '', url]
      : [process.platform === 'darwin' ? 'open' : 'xdg-open', url]
  spawn(command!, rest, { stdio: 'ignore', detached: true })
    .on('error', () => {})
    .unref()
}
