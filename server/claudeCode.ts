import { mkdir, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { CodingAgent, parse, type Address } from './codingAgent'
import { progressOf, type StreamEvent } from './progress'
import { nameOfClaude, type AgentReply, type AgentRequest, type AgentState, type Progress } from '../shared/ai'

/** The first is the default. With exact versions, so that everybody knows what answers. */
const MODELS = ['claude-opus-5-6', 'claude-sonnet-5-6', 'claude-haiku-5-5', 'claude-fable-5-2']
/** Without the settings of the user, which can hold another address and token. Everything has to look the same way, or a sign-in seems to be there that requests cannot use. */
const OWN_SETTINGS = ['--setting-sources', '']

export class ClaudeCode extends CodingAgent {
  readonly id = 'claude-code'
  readonly name = 'Claude Code'
  protected readonly places = { command: 'claude', npm: '@anthropic-ai/claude-code', folders: ['.local/bin'] }
  protected readonly signInWith = [...OWN_SETTINGS, 'auth', 'login', '--claudeai']
  protected readonly foreignKeys = /^ANTHROPIC_(API_KEY|AUTH_TOKEN)$/i

  async reply({ prompt, conversation, isCopy, model, effort }: AgentRequest, address: Address, signal: AbortSignal, report: (progress: Progress) => void = () => {}): Promise<AgentReply> {
    await mkdir(this.dir, { recursive: true, mode: 0o700 })
    const tools = path.join(this.dir, `mcp-${address.port}.json`)
    // A file, because everybody on the computer can read the arguments of a program.
    await writeFile(tools, JSON.stringify({ mcpServers: { 'music-ide': { type: 'http', url: `http://127.0.0.1:${address.port}/agent/mcp`, headers: { 'x-agent-token': address.token }, timeout: 120_000 } } }), { mode: 0o600 })
    const args = [
      '-p',
      ...['--output-format', 'stream-json', '--verbose', '--include-partial-messages'],
      ...['--model', model, '--effort', effort],
      ...['--system-prompt', this.system],
      // Songs only: no files, no commands, and nothing of what the user has set up for programming.
      ...['--tools', ''],
      ...['--mcp-config', tools, '--strict-mcp-config'],
      ...['--allowedTools', 'mcp__music-ide'],
      ...OWN_SETTINGS,
      '--disable-slash-commands',
      ...(conversation ? ['--resume', conversation, ...(isCopy ? ['--fork-session'] : [])] : []),
    ]
    let result: Result | undefined
    let hasTools = true
    const attempt = new AbortController()
    const { out, err } = await this.run(args, prompt, {
      signal: AbortSignal.any([signal, attempt.signal]),
      // All tools are in sight from the start. There are only a few.
      env: { ENABLE_TOOL_SEARCH: 'false' },
      onLine: (line) => {
        const message = parse<Message>(line)
        if (message?.type === 'result') result = message
        if (message?.type === 'system' && message.subtype === 'init') {
          report({ model: message.model })
          // Without them it would only talk, and use up the plan for it.
          hasTools = message.tools.includes('mcp__music-ide__draft_clip')
          if (!hasTools) attempt.abort()
          else if (message.session_id) report({ conversation: message.session_id })
        }
        if (message?.type === 'system' && message.subtype === 'api_retry') report({ now: 'retrying' })
        const progress = message?.type === 'stream_event' && progressOf(message.event)
        if (progress) report(progress)
      },
    }).catch((e) => {
      throw hasTools ? e : this.withoutTools()
    })
    if (!result) throw this.explain(err || out)
    if (result.is_error || typeof result.result !== 'string') throw this.explain([result.result, ...(result.errors ?? [])].filter(Boolean).join('\n') || err)
    return { text: result.result.trim(), conversation: result.session_id }
  }

  protected async look() {
    const { out } = await this.run([...OWN_SETTINGS, 'auth', 'status'], '')
    const state: AgentState = /"loggedIn":\s*true/.test(out) ? 'ready' : 'signed-out'
    return { state, models: MODELS.map((id) => ({ id, name: nameOfClaude(id) })) }
  }

  private explain(text: string) {
    const line = text.trim().split('\n')[0] ?? ''
    if (/log ?in|logged in|oauth|authenticat|api key/i.test(line)) return this.signedOut()
    if (/No conversation found/i.test(text)) return this.forgotten()
    return this.failed(text)
  }
}

interface Result {
  type: 'result'
  result?: string
  is_error: boolean
  errors?: string[]
  session_id: string
}

/** The messages that matter here. There are more. */
type Message = Result | { type: 'system'; subtype: 'init'; session_id?: string; model: string; tools: string[] } | { type: 'system'; subtype: 'api_retry' } | { type: 'stream_event'; event: StreamEvent }
