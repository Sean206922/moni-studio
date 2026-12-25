import { chmod, mkdir, mkdtemp, readFile, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'

/** Stands in for the program `claude`: put `dir` in front of PATH. It really connects to the tools it is given. */
export async function fakeClaudeCode({ signedIn = true } = {}) {
  const dir = await mkdtemp(path.join(tmpdir(), 'fake-claude-code-'))
  // The way npm installs it on Windows, where the app has to look behind claude.cmd.
  const root = path.join(dir, 'node_modules', '@anthropic-ai', 'claude-code')
  await mkdir(root, { recursive: true })
  await writeFile(path.join(root, 'package.json'), JSON.stringify({ bin: { claude: 'cli.mjs' } }))
  await writeFile(path.join(root, 'cli.mjs'), `#!/usr/bin/env node\nimport program from ${JSON.stringify(new URL('fake-claude-program.mjs', import.meta.url).href)}\nawait program(${JSON.stringify(dir)})\n`)
  await chmod(path.join(root, 'cli.mjs'), 0o755)
  if (process.platform === 'win32') await writeFile(path.join(dir, 'claude.cmd'), '')
  else await symlink(path.join(root, 'cli.mjs'), path.join(dir, 'claude'))
  const file = (name) => path.join(dir, name)
  await writeFile(file('signed-in'), String(signedIn))
  return {
    dir,
    /** What the next runs do: calls of tools as [name, input], thinking as milliseconds, pauses in an answer as negative ones, words of an answer, and at last the answer. */
    plan: (...runs) => writeFile(file('runs.json'), JSON.stringify(runs)),
    runs: async () => (await readFile(file('log'), 'utf8').catch(() => '')).split('\n').filter(Boolean).map((line) => JSON.parse(line)),
  }
}
