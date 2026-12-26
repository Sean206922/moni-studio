import { mkdir, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { AiError } from './ai'
import { CodingAgent, parse, TOKEN, type Address } from './codingAgent'
import { progressOf } from './progress'
import type { AgentReply, AgentRequest, AgentState, Progress } from '../shared/ai'
import { t } from '../shared/text'

/** Its rules, skills, hooks and servers for programming, from the folders of other agents too. */
const COMPAT = ['CLAUDE', 'CURSOR'].flatMap((vendor) => ['MCPS', 'RULES', 'AGENTS', 'SKILLS', 'HOOKS'].map((part) => `GROK_${vendor}_${part}_ENABLED`))
/** These only lead to the tools of servers, or keep a list. The names differ between its two builds. */
const HARMLESS = /^(search_tool|use_tool|todo_write|TodoWrite|CallMcpTool|GetMcpTools|ListMcpResources|FetchMcpResource|music-ide__\w+)$/

/** Grok Build, which was the command line program of Cursor before. */
export class Grok extends CodingAgent {
  readonly id = 'grok'
  readonly name = 'Grok Build'
  protected readonly places = { command: 'grok', npm: '@xai-official/grok', folders: ['.grok/bin', '.local/bin'] }
  protected readonly signInWith = ['login']
  protected readonly foreignKeys = /^(XAI_API_KEY|GROK_CODE_XAI_API_KEY|CURSOR_API_KEY)$/i

  async reply({ prompt, conversation, isCopy, model, effort }: AgentRequest, address: Address, signal: AbortSignal, report: (progress: Progress) => void = () => {}): Promise<AgentReply> {
    // Servers can only be given in a file of the folder it works in. The token stays out of it.
    const folder = path.join(this.dir, '.grok')
    await mkdir(folder, { recursive: true, mode: 0o700 })
    await writeFile(
      path.join(folder, 'config.toml'),
      `[mcp_servers.music-ide]\nurl = "http://127.0.0.1:\${MUSIC_IDE_PORT}/agent/mcp"\nheaders = { "x-agent-token" = "\${${TOKEN}}" }\ntool_timeout_sec = 120\n`,
    )
    const args = [
      '-p',
      ...['--output-format', 'streaming-messages-json', '--include-partial-messages'],
      ...['--model', model, '--effort', effort],
      ...['--system-prompt', this.system],
      // An empty list would mean all of them, so one that cannot do anything stays.
      ...['--tools', 'todo_write'],
      ...['--permission-mode', 'dontAsk', '--allow', 'MCPTool(music-ide__*)'],
      ...['--no-subagents', '--no-memory', '--no-plan', '--disable-web-search', '--no-auto-update'],
      ...(conversation ? ['--resume', conversation, ...(isCopy ? ['--fork-session'] : [])] : []),
    ]
    let result: Result | undefined
    let problem: Error | null = null
    const attempt = new AbortController()
    const stop = (reason: Error) => {
      problem ??= reason
      attempt.abort()
    }
    const { err } = await this.run(args, prompt, {
      signal: AbortSignal.any([signal, attempt.signal]),
      env: {
        [TOKEN]: address.token,
        MUSIC_IDE_PORT: String(address.port),
        // The folder is ours, and holds nothing but the file above.
        GROK_FOLDER_TRUST: '0',
        GROK_WORKFLOWS: '0',
        ...Object.fromEntries(COMPAT.map((name) => [name, 'false'])),
      },
      onLine: (line) => {
        const message = parse<Message>(line)
        if (message?.type === 'result') result = message
        if (message?.type === 'system' && message.subtype === 'init' && message.session_id) {
          // A version that does not keep to the list above could change files.
          if (!message.tools.every((name) => HARMLESS.test(name))) return stop(new AiError(t('{0} 的这个版本还不能用，请更新后重试', this.name)))
          if (!message.mcp_servers.some(({ name }) => name === 'music-ide')) return stop(this.withoutTools())
          report({ model: message.model })
          report({ conversation: message.session_id })
        }
        if (message?.type === 'assistant')
          for (const { type, input } of message.message.content) if (type === 'tool_use' && input?.tool_name) report({ now: 'calling', tool: input.tool_name.replace(/^music-ide__/, '') })
        const progress = message?.type === 'stream_event' && progressOf(message.event)
        // Which tool it is comes with the whole message.
        if (progress && !('now' in progress && progress.now === 'calling')) report(progress)
      },
    }).catch((e) => {
      throw problem ?? e
    })
    if (result && !result.is_error && typeof result.result === 'string') return { text: result.result.trim(), conversation: result.session_id }
    const reason = [...(result?.errors ?? []), result?.result].filter(Boolean).join('\n') || err
    if (/No session found/i.test(reason)) throw this.forgotten()
    if (/not authenticated|grok login|log ?in|unauthorized|401/i.test(reason) || (await this.info()).state === 'signed-out') throw this.signedOut()
    throw this.failed(reason)
  }

  /** The list of models also says when nobody is signed in. */
  protected async look() {
    const { out, err } = await this.run(['models'], '')
    const state: AgentState = /not authenticated|not (signed|logged) in/i.test(out + err) ? 'signed-out' : 'ready'
    const models = [...out.matchAll(/^\s+[*-] (\S+)/gm)].map(([, id]) => ({ id: id!, name: id!.replace(/^grok-/, 'Grok ') }))
    return { state, models }
  }
}

interface Result {
  type: 'result'
  result?: string
  is_error: boolean
  errors?: string[]
  session_id: string
}

/** The messages that matter here. They look like those of Claude Code. */
type Message =
  | Result
  | { type: 'system'; subtype: 'init'; session_id: string; model: string; tools: string[]; mcp_servers: { name: string }[] }
  | { type: 'assistant'; message: { content: { type: string; input?: { tool_name?: string } }[] } }
  | { type: 'stream_event'; event: Parameters<typeof progressOf>[0] }
