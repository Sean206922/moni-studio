import { spawn } from 'node:child_process'

/** Shows a folder or a web page with the program that the system has for it. */
export function openOutside(target: string) {
  const [command, ...args] = process.platform === 'win32' ? (/^https?:/.test(target) ? ['cmd', '/c', 'start', '', target] : ['explorer.exe', target]) : [process.platform === 'darwin' ? 'open' : 'xdg-open', target]
  spawn(command!, args, { stdio: 'ignore', detached: true })
    .on('error', () => {})
    .unref()
}
