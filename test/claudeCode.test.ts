import { chmod, mkdtemp, readFile, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { beforeEach, expect, test } from 'vitest'
import { ClaudeCode } from '../server/claudeCode'
// @ts-expect-error a plain script, shared with the browser tests
import { fakeClaudeCode } from './fake-claude-code.mjs'

const address = { port: 4999, token: 'secret' }
const signal = new AbortController().signal
let dir: string
let nowhere: Record<string, string>

beforeEach(async () => {
  dir = await mkdtemp(path.join(tmpdir(), 'claude-code-test-'))
  nowhere = { HOME: dir, USERPROFILE: dir, PATH: path.dirname(process.execPath) }
})

const withProgram = (program: string, env = {}) => new ClaudeCode(path.join(dir, 'agent'), { ...nowhere, PATH: program + path.delimiter + nowhere.PATH, ...env })

/** A program that only prints. */
async function printing(result: object) {
  await writeFile(path.join(dir, 'claude'), `#!/usr/bin/env node\nconsole.log(${JSON.stringify(JSON.stringify({ type: 'result', session_id: 's', ...result }))})`)
  await chmod(path.join(dir, 'claude'), 0o755)
  return withProgram(dir)
}

test('knows whether Claude Code is there and signed in', async () => {
  expect(await new ClaudeCode(path.join(dir, 'agent'), { ...nowhere, PATH: dir }).state()).toBe('missing')
  expect(await withProgram((await fakeClaudeCode({ signedIn: false })).dir).state()).toBe('signed-out')
  expect(await withProgram((await fakeClaudeCode()).dir).state()).toBe('ready')
})

test.skipIf(process.platform === 'win32')('says what is wrong in the terms of the app', async () => {
  const cases = [
    ['Not logged in · Please run /login', { message: 'Claude Code 未登录', needs: 'signed-out' }],
    ['No conversation found with session ID: x', { needs: 'forgotten' }],
    ["You've hit your session limit · resets 3pm", { message: "Claude 套餐额度已用完：You've hit your session limit · resets 3pm", needs: undefined }],
    ['Something else', { message: 'Claude Code 出错：Something else', needs: undefined }],
  ] as const
  for (const [result, error] of cases) {
    const claudeCode = await printing({ is_error: true, result })
    await expect(claudeCode.reply({ prompt: 'x', conversation: null, model: 'claude-opus-5-6', effort: 'medium' }, 'mcp.js', address, signal)).rejects.toMatchObject(error)
  }
})

test.skipIf(process.platform === 'win32')('the token goes into a file that only the user can read', async () => {
  const claudeCode = await printing({ is_error: false, result: ' 好 ' })
  expect(await claudeCode.reply({ prompt: 'x', conversation: null, model: 'claude-opus-5-6', effort: 'medium' }, 'mcp.js', address, signal)).toEqual({ text: '好', conversation: 's' })
  const file = path.join(dir, 'agent', 'mcp-4999.json')
  expect(await readFile(file, 'utf8')).toContain('secret')
  expect((await stat(file)).mode & 0o077).toBe(0)
})
