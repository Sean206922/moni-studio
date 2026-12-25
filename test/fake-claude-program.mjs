import { spawn } from 'node:child_process'
import { appendFile, readFile, writeFile } from 'node:fs/promises'
import { createInterface } from 'node:readline'

/** What the stand-in for `claude` does. `dir` holds its plan and its log. */
export default async function program(dir) {
  const args = process.argv.slice(2)
  const wait = (ms) => new Promise((r) => setTimeout(r, ms))
  const isSignedIn = (await readFile(`${dir}/signed-in`, 'utf8')) === 'true'
  const finish = (result) => {
    console.log(JSON.stringify({ type: 'result', is_error: false, session_id: 'session-1', ...result }))
    process.exit(result.is_error ? 1 : 0)
  }
  if (args[0] === 'auth' && args[1] === 'status') return console.log(JSON.stringify({ loggedIn: isSignedIn }, null, 2))
  if (args[0] === 'auth') return wait(500).then(() => writeFile(`${dir}/signed-in`, 'true'))

  let prompt = ''
  for await (const chunk of process.stdin) prompt += chunk
  const names = Object.keys(process.env)
  const answers = []
  const log = () => appendFile(`${dir}/log`, JSON.stringify({ args, prompt, names, answers }) + '\n')
  if (!isSignedIn) return finish({ is_error: true, result: 'Not logged in · Please run /login' })
  const [steps, ...rest] = JSON.parse(await readFile(`${dir}/runs.json`, 'utf8'))
  await writeFile(`${dir}/runs.json`, JSON.stringify(rest))
  if (steps.error) return log().then(() => finish({ is_error: true, result: steps.error }))

  const { command, args: rest2, env } = JSON.parse(await readFile(args[args.indexOf('--mcp-config') + 1], 'utf8')).mcpServers['music-ide']
  const server = spawn(command, rest2, { env: { ...process.env, ...env }, stdio: ['pipe', 'pipe', 'inherit'] })
  const open = new Map()
  createInterface(server.stdout).on('line', (line) => {
    const message = JSON.parse(line)
    open.get(message.id)?.(message.result)
  })
  let id = 0
  const send = (method, params) =>
    new Promise((done) => {
      open.set(++id, done)
      server.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n')
    })
  await send('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'claude-code', version: '1' } })
  server.stdin.write('{"jsonrpc":"2.0","method":"notifications/initialized"}\n')
  const answer = steps.pop()
  for (const step of steps) {
    if (typeof step === 'number') await wait(step)
    else answers.push(await send('tools/call', { name: step[0], arguments: step[1] }))
  }
  await log()
  finish({ result: answer })
}
