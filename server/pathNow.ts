import { execFile } from 'node:child_process'

const KEYS = ['HKCU\\Environment', 'HKLM\\SYSTEM\\CurrentControlSet\\Control\\Session Manager\\Environment']

/**
 * PATH as a terminal that is opened now would have it. A program that is running keeps the one from its start,
 * so it would not see what was installed since. On a Mac, a program that was started from the Dock never had it.
 * Empty on other systems.
 */
export async function pathNow(env: NodeJS.ProcessEnv): Promise<string[]> {
  if (process.platform === 'darwin') return fromShell(env)
  if (process.platform !== 'win32') return []
  const found = await Promise.all(KEYS.map(read))
  return found.flatMap((text) => foldersIn(text, env))
}

/** Asking takes a moment, and several agents ask at once. */
const FRESH = 10_000
let asked: { at: number; folders: Promise<string[]> } | null = null

function fromShell(env: NodeJS.ProcessEnv) {
  if (!asked || Date.now() - asked.at > FRESH) asked = { at: Date.now(), folders: shellPath(env) }
  return asked.folders
}

/** What the files of the shell set up, Homebrew and nvm among them. The mark keeps out what those files print. */
export const shellPath = (env: NodeJS.ProcessEnv) =>
  new Promise<string[]>((resolve) => {
    execFile(env.SHELL || '/bin/zsh', ['-ilc', `printf '\\n${MARK}%s\\n' "$PATH"`], { env, encoding: 'utf8', timeout: 5000 }, (_, out) => {
      const line = (out ?? '').split('\n').find((text) => text.startsWith(MARK))
      resolve(line ? line.slice(MARK.length).split(':').filter(Boolean) : [])
    }).stdin?.end()
  })
const MARK = 'PATH-FOR-MONI='

/** Without the code page, folders with Chinese names would come out wrong. */
const read = (key: string) =>
  new Promise<string>((resolve) => {
    execFile('cmd.exe', ['/d', '/s', '/c', `"chcp 65001 >nul & reg query "${key}" /v Path"`], { windowsHide: true, windowsVerbatimArguments: true, encoding: 'utf8' }, (_, out) => resolve(out ?? ''))
  })

/** From what `reg query` prints. */
export function foldersIn(printed: string, env: NodeJS.ProcessEnv): string[] {
  const value = /^\s+Path\s+REG_\w+\s+(.*?)\s*$/im.exec(printed)?.[1] ?? ''
  const byName = new Map(Object.entries(env).map(([name, value]) => [name.toLowerCase(), value]))
  return value
    .replace(/%([^%;]+)%/g, (whole, name: string) => byName.get(name.toLowerCase()) ?? whole)
    .split(';')
    .map((folder) => folder.trim().replace(/^"(.*)"$/, '$1'))
    .filter(Boolean)
}
