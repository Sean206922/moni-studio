import { chmod, mkdtemp, readFile, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { beforeEach, expect, test } from 'vitest'
import { ClaudeCode } from '../server/claudeCode'
import { Codex } from '../server/codex'
import { Grok } from '../server/grok'
import type { Progress } from '../shared/ai'
// @ts-expect-error a plain script, shared with the browser tests
import { fakeClaudeCode } from './fake-claude-code.mjs'

const address = { port: 4999, token: 'secret' }
const signal = new AbortController().signal
const request = { prompt: 'x', conversation: null, effort: 'medium' } as const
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
  expect(await new ClaudeCode(path.join(dir, 'agent'), { ...nowhere, PATH: dir }).info()).toMatchObject({ name: 'Claude Code', state: 'missing', models: [] })
  expect(await withProgram((await fakeClaudeCode({ signedIn: false })).dir).info()).toMatchObject({ state: 'signed-out' })
  expect(await withProgram((await fakeClaudeCode()).dir).info()).toMatchObject({ state: 'ready', models: [{ id: 'claude-opus-5-6', name: 'Opus 5.6' }, {}, {}, {}] })
})

test.skipIf(process.platform === 'win32')('says what is wrong in the terms of the app', async () => {
  const cases = [
    ['Not logged in · Please run /login', { message: 'Claude Code 未登录', needs: 'signed-out' }],
    ['No conversation found with session ID: x', { needs: 'forgotten' }],
    ["You've hit your session limit · resets 3pm", { message: "Claude Code 额度已用完：You've hit your session limit · resets 3pm", needs: undefined }],
    ['Something else', { message: 'Claude Code 出错：Something else', needs: undefined }],
  ] as const
  for (const [result, error] of cases) {
    const claudeCode = await printing({ is_error: true, result })
    await expect(claudeCode.reply({ ...request, agent: 'claude-code', model: 'claude-opus-5-6' }, address, signal)).rejects.toMatchObject(error)
  }
})

test.skipIf(process.platform === 'win32')('the token goes into a file that only the user can read', async () => {
  const claudeCode = await printing({ is_error: false, result: ' 好 ' })
  expect(await claudeCode.reply({ ...request, agent: 'claude-code', model: 'claude-opus-5-6' }, address, signal)).toEqual({ text: '好', conversation: 's' })
  const file = path.join(dir, 'agent', 'mcp-4999.json')
  expect(await readFile(file, 'utf8')).toContain('secret')
  expect((await stat(file)).mode & 0o077).toBe(0)
})

/** Prints what is planned for the first argument that has a plan, and writes down how it was started. */
async function program(name: string, plans: Record<string, object[] | string>) {
  const file = path.join(dir, name)
  await writeFile(
    file,
    `#!/usr/bin/env node
const { appendFileSync, readFileSync } = require('node:fs')
const plans = ${JSON.stringify(plans)}
const args = process.argv.slice(2)
appendFileSync(${JSON.stringify(path.join(dir, 'log'))}, JSON.stringify({ args, token: process.env.MUSIC_IDE_TOKEN, keys: Object.keys(process.env).filter((key) => /API_KEY$/.test(key)), prompt: readFileSync(0, 'utf8') }) + '\\n')
const plan = plans[args.find((arg) => arg in plans)]
if (typeof plan === 'string') console.log(plan)
else for (const line of plan) console.log(JSON.stringify(line))
`,
  )
  await chmod(file, 0o755)
  const runs = async () => (await readFile(path.join(dir, 'log'), 'utf8')).split('\n').filter(Boolean).map((line) => JSON.parse(line) as { args: string[]; token?: string; keys: string[]; prompt: string })
  return { env: { ...nowhere, PATH: dir + path.delimiter + nowhere.PATH, OPENAI_API_KEY: 'lies around', XAI_API_KEY: 'lies around' }, runs }
}

const unix = test.skipIf(process.platform === 'win32')

const CODEX_MODELS = JSON.stringify({
  models: [
    { slug: 'gpt-6-luna', display_name: 'GPT-6-Luna', visibility: 'list', priority: 8 },
    { slug: 'gpt-6.3-astra', display_name: 'GPT-6.3-Astra', visibility: 'list', priority: 1 },
    { slug: 'hidden', visibility: 'hide', priority: 0 },
  ],
})

unix('Codex says who is signed in and which models there are', async () => {
  const { env } = await program('codex', { login: 'Logged in using ChatGPT', debug: CODEX_MODELS })
  expect(await new Codex(dir, env).info()).toEqual({
    id: 'codex',
    name: 'Codex',
    state: 'ready',
    models: [
      { id: 'gpt-6.3-astra', name: 'GPT-6.3 Astra' },
      { id: 'gpt-6-luna', name: 'GPT-6 Luna' },
    ],
  })
})

unix('Codex works with the tools of the app and nothing else', async () => {
  const { env, runs } = await program('codex', {
    exec: [
      { type: 'thread.started', thread_id: 't1' },
      { type: 'turn.started' },
      { type: 'item.completed', item: { type: 'agent_message', text: '先看鼓。' } },
      { type: 'item.started', item: { type: 'mcp_tool_call', tool: 'draft_clip' } },
      { type: 'item.completed', item: { type: 'agent_message', text: '加了底鼓 ' } },
      { type: 'turn.completed' },
    ],
  })
  const seen: Progress[] = []
  const codex = new Codex(dir, env, () => '不要改 "人声"')
  expect(await codex.reply({ ...request, agent: 'codex', model: 'gpt-6.3-astra' }, address, signal, (p) => seen.push(p))).toEqual({ text: '加了底鼓', conversation: 't1' })
  expect(seen).toContainEqual({ now: 'calling', tool: 'draft_clip' })
  const [run] = await runs()
  expect(run).toMatchObject({ prompt: 'x', token: 'secret', keys: ['XAI_API_KEY'] })
  expect(run!.args).toEqual(expect.arrayContaining(['--ignore-user-config', 'approval_policy="never"', 'sandbox_mode="read-only"', 'shell_tool', 'unified_exec']))
  expect(run!.args.join(' ')).not.toContain('secret')
  expect(run!.args.find((arg) => arg.startsWith('developer_instructions='))).toContain('不要改 \\"人声\\"')

  await codex.reply({ ...request, agent: 'codex', model: 'm', conversation: 't1', isCopy: true }, address, signal)
  expect((await runs()).at(-1)!.args).toEqual(expect.arrayContaining(['exec', 'fork', 't1', '-']))
})

unix('Codex tells apart what is wrong', async () => {
  const cases = [
    ['You\'ve hit your usage limit. Try again later', 'Logged in', { message: "Codex 额度已用完：You've hit your usage limit. Try again later" }],
    ['stream error', 'Not logged in', { needs: 'signed-out' }],
    ['Something else', 'Logged in', { message: 'Codex 出错：Something else' }],
  ] as const
  for (const [message, login, error] of cases) {
    const { env } = await program('codex', { exec: [{ type: 'thread.started', thread_id: 't' }, { type: 'turn.failed', error: { message } }], login, debug: CODEX_MODELS })
    await expect(new Codex(dir, env).reply({ ...request, agent: 'codex', model: 'm' }, address, signal)).rejects.toMatchObject(error)
  }
})

const grokRun = (tools: string[]) => [
  { type: 'system', subtype: 'init', session_id: 's1', model: 'grok-4.6', tools, mcp_servers: [{ name: 'music-ide', status: 'pending' }] },
  { type: 'assistant', message: { content: [{ type: 'tool_use', name: 'use_tool', input: { tool_name: 'music-ide__draft_clip' } }] } },
  { type: 'stream_event', event: { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: '加了' } } },
  { type: 'result', is_error: false, result: '加了底鼓', session_id: 's1' },
]

unix('Grok Build says who is signed in and which models there are', async () => {
  const list = 'Default model: grok-4.6\n\nAvailable models:\n  * grok-4.6 (default)\n  - grok-4.5'
  const models = [
    { id: 'grok-4.6', name: 'Grok 4.6' },
    { id: 'grok-4.5', name: 'Grok 4.5' },
  ]
  expect(await new Grok(dir, (await program('grok', { models: list })).env).info()).toMatchObject({ state: 'ready', models })
  expect(await new Grok(dir, (await program('grok', { models: `You are not authenticated.\n\n${list}` })).env).info()).toMatchObject({ state: 'signed-out' })
})

unix('Grok Build works with the tools of the app, and is stopped if it has others', async () => {
  const { env, runs } = await program('grok', { '-p': grokRun(['todo_write', 'search_tool', 'use_tool']) })
  const seen: Progress[] = []
  expect(await new Grok(dir, env).reply({ ...request, agent: 'grok', model: 'grok-4.6' }, address, signal, (p) => seen.push(p))).toEqual({ text: '加了底鼓', conversation: 's1' })
  expect(seen).toEqual([{ model: 'grok-4.6' }, { conversation: 's1' }, { now: 'calling', tool: 'draft_clip' }, { text: '加了' }])
  expect((await runs())[0]).toMatchObject({ prompt: 'x', token: 'secret', keys: ['OPENAI_API_KEY'] })
  expect(await readFile(path.join(dir, '.grok', 'config.toml'), 'utf8')).not.toContain('secret')

  const other = await program('grok', { '-p': grokRun(['todo_write', 'run_terminal_cmd']) })
  await expect(new Grok(dir, other.env).reply({ ...request, agent: 'grok', model: 'grok-4.6' }, address, signal)).rejects.toThrow('Grok Build 的这个版本还不能用')
})
