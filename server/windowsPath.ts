import { execFile } from 'node:child_process'

const KEYS = ['HKCU\\Environment', 'HKLM\\SYSTEM\\CurrentControlSet\\Control\\Session Manager\\Environment']

/**
 * PATH as a terminal that is opened now would have it. A program that is running keeps the one from its start,
 * so it would not see what was installed since. Empty on other systems.
 */
export async function pathNow(env: NodeJS.ProcessEnv): Promise<string[]> {
  if (process.platform !== 'win32') return []
  const found = await Promise.all(KEYS.map(read))
  return found.flatMap((text) => foldersIn(text, env))
}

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
