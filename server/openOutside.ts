import { spawn } from 'node:child_process'
import { homedir } from 'node:os'
import path from 'node:path'
import { pathNow } from './windowsPath'

/** Shows a folder or a web page with the program that the system has for it. */
export function openOutside(target: string) {
  const [command, ...args] = process.platform === 'win32' ? (/^https?:/.test(target) ? ['cmd', '/c', 'start', '', target] : ['explorer.exe', target]) : [process.platform === 'darwin' ? 'open' : 'xdg-open', target]
  spawn(command!, args, { stdio: 'ignore', detached: true })
    .on('error', () => {})
    .unref()
}

/** Shows a new command prompt, only on Windows. It knows the programs that were installed since this app started. */
export async function openTerminal() {
  const { ELECTRON_RUN_AS_NODE: _, PATH, Path, ...env } = process.env
  const folders = [...new Set([...(await pathNow(process.env)), ...(PATH ?? Path ?? '').split(path.delimiter)])]
  spawn('cmd.exe', ['/d', '/c', 'start', 'cmd.exe'], { cwd: homedir(), env: { ...env, Path: folders.join(path.delimiter) }, stdio: 'ignore', windowsHide: true, detached: true })
    .on('error', () => {})
    .unref()
}
