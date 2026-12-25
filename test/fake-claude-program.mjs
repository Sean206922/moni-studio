import { appendFile, readFile, writeFile } from 'node:fs/promises'

/** What the stand-in for `claude` does. `dir` holds its plan and its log. */
export default async function program(dir) {
  const args = process.argv.slice(2)
  const wait = (ms) => new Promise((r) => setTimeout(r, ms))
  const isSignedIn = (await readFile(`${dir}/signed-in`, 'utf8')) === 'true'
  const finish = (result) => {
    console.log(JSON.stringify({ type: 'result', is_error: false, session_id: 'session-1', ...result }))
    process.exit(result.is_error ? 1 : 0)
  }
  // With the settings of this user it takes another service for a sign-in.
  const isPlain = args[args.indexOf('--setting-sources') + 1] === ''
  if (args.includes('status')) return console.log(JSON.stringify({ loggedIn: isSignedIn || !isPlain }, null, 2))
  if (args.includes('login')) return wait(500).then(() => writeFile(`${dir}/signed-in`, 'true'))

  let prompt = ''
  for await (const chunk of process.stdin) prompt += chunk
  const names = Object.keys(process.env)
  const answers = []
  const log = () => appendFile(`${dir}/log`, JSON.stringify({ args, prompt, names, answers }) + '\n')
  if (!isSignedIn) return finish({ is_error: true, result: 'Not logged in · Please run /login' })
  const [steps, ...rest] = JSON.parse(await readFile(`${dir}/runs.json`, 'utf8'))
  await writeFile(`${dir}/runs.json`, JSON.stringify(rest))
  if (steps.error) return log().then(() => finish({ is_error: true, result: steps.error }))

  const { url, headers } = JSON.parse(await readFile(args[args.indexOf('--mcp-config') + 1], 'utf8')).mcpServers['music-ide']
  let id = 0
  const send = async (method, params) => {
    const res = await fetch(url, {
      method: 'POST',
      headers: { ...headers, 'content-type': 'application/json', accept: 'application/json, text/event-stream' },
      body: JSON.stringify({ jsonrpc: '2.0', id: ++id, method, params }),
    })
    const text = await res.text()
    return JSON.parse(/^data: (.+)$/m.exec(text)?.[1] ?? text).result
  }
  await send('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'claude-code', version: '1' } })
  const { tools } = steps.noTools ? { tools: [] } : await send('tools/list', {})
  const say = (message) => console.log(JSON.stringify(message))
  const event = (event) => say({ type: 'stream_event', event })
  say({ type: 'system', subtype: 'init', session_id: 'session-1', model: 'claude-sonnet-5-6', tools: tools.map(({ name }) => `mcp__music-ide__${name}`) })
  if (steps.noTools) return wait(10_000)
  const answer = steps.pop()
  let isAnswering = false
  for (const step of steps) {
    if (!isAnswering || Array.isArray(step) || step > 0)
      event({ type: 'content_block_start', index: 0, content_block: typeof step === 'string' ? { type: 'text', text: '' } : Array.isArray(step) ? { type: 'tool_use', id: 't', name: `mcp__music-ide__${step[0]}`, input: {} } : { type: 'thinking', thinking: '' } })
    isAnswering = typeof step === 'string' || step < 0
    if (typeof step === 'number') await wait(Math.abs(step))
    else if (typeof step === 'string') event({ type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: step } })
    else answers.push(await send('tools/call', { name: step[0], arguments: step[1] }))
  }
  await log()
  finish({ result: answer })
}
