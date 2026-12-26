import { CodingAgent, parse, TOKEN, type Address } from './codingAgent'
import type { AgentReply, AgentRequest, AgentState, ModelInfo, Progress } from '../shared/ai'

/** What Codex can do besides our tools. All of it is for programming. Unknown names only cause a warning. */
const OFF = [
  ...['shell_tool', 'unified_exec', 'view_image', 'image_generation', 'apps', 'plugins', 'hooks', 'browser_use', 'computer_use', 'in_app_browser'],
  ...['goals', 'sleep_tool', 'tool_suggest', 'memories', 'multi_agent', 'multi_agent_v2'],
]
const MAX_MODELS = 6

/** A string in TOML is written like one in JSON. */
const quoted = (text: string) => JSON.stringify(text)

export class Codex extends CodingAgent {
  readonly id = 'codex'
  readonly name = 'Codex'
  protected readonly places = { command: 'codex', npm: '@openai/codex', folders: ['AppData/Local/Programs/OpenAI/Codex/bin', '.local/bin'] }
  protected readonly signInWith = ['login']
  protected readonly foreignKeys = /^(OPENAI|CODEX)_API_KEY$/i

  async reply({ prompt, conversation, isCopy, model, effort }: AgentRequest, address: Address, signal: AbortSignal, report: (progress: Progress) => void = () => {}): Promise<AgentReply> {
    const settings = [
      // It can still ask for changes of files. Nobody is there to say yes, and the sandbox refuses them.
      'approval_policy="never"',
      'sandbox_mode="read-only"',
      `mcp_servers.music-ide={url=${quoted(`http://127.0.0.1:${address.port}/agent/mcp`)},env_http_headers={"x-agent-token"=${quoted(TOKEN)}},default_tools_approval_mode="approve",required=true,tool_timeout_sec=120}`,
      'web_search="disabled"',
      `model_reasoning_effort=${quoted(effort)}`,
      `developer_instructions=${quoted(this.system)}`,
      'skills.include_instructions=false',
      'include_environment_context=false',
      'project_doc_max_bytes=0',
    ]
    const args = [
      'exec',
      ...(conversation ? [isCopy ? 'fork' : 'resume'] : []),
      ...['--json', '--skip-git-repo-check', '--ignore-user-config', '--ignore-rules'],
      ...['--model', model],
      ...settings.flatMap((setting) => ['-c', setting]),
      ...OFF.flatMap((name) => ['--disable', name]),
      ...(conversation ? [conversation] : []),
      '-',
    ]
    let id = conversation
    let text = ''
    let isDone = false
    let problem = ''
    const { err } = await this.run(args, prompt, {
      signal,
      env: { [TOKEN]: address.token },
      onLine: (line) => {
        const message = parse<Message>(line)
        if (message?.type === 'thread.started') {
          id = message.thread_id
          report({ model })
          report({ conversation: id })
        }
        if (message?.type === 'turn.started') report({ now: 'thinking' })
        if (message?.type === 'turn.completed') isDone = true
        if (message?.type === 'turn.failed') problem = message.error.message
        if (message?.type === 'error') {
          problem = message.message
          report({ now: 'retrying' })
        }
        if (message?.type === 'item.started' && message.item.type === 'mcp_tool_call') report({ now: 'calling', tool: message.item.tool })
        if (message?.type !== 'item.completed' || message.item.type !== 'agent_message') return
        // It also says what it is about to do. The last message is the answer.
        text = message.item.text
        report({ now: 'answering' })
        report({ text })
      },
    })
    if (isDone && id) return { text: text.trim(), conversation: id }
    const reason = problem || (/^Error: (.+)$/m.exec(err)?.[1] ?? '')
    if (/no rollout found|not found for thread/i.test(reason)) throw this.forgotten()
    if (/required MCP servers failed/i.test(reason)) throw this.withoutTools()
    if (/401|unauthorized|log ?in/i.test(reason) || (await this.info()).state === 'signed-out') throw this.signedOut()
    throw this.failed(reason)
  }

  protected async look() {
    const [{ out, err }, models] = await Promise.all([this.run(['login', 'status'], ''), this.models()])
    const state: AgentState = /^Logged in/im.test(out + err) ? 'ready' : 'signed-out'
    return { state, models }
  }

  /** From its own catalog, so that new ones are there with a new version. */
  private async models(): Promise<ModelInfo[]> {
    const { out } = await this.run(['debug', 'models'], '')
    const { models = [] } = parse<{ models?: { slug: string; display_name?: string; visibility?: string; priority?: number }[] }>(out) ?? {}
    return models
      .filter(({ visibility }) => visibility === 'list')
      .sort((a, b) => (a.priority ?? 0) - (b.priority ?? 0))
      .slice(0, MAX_MODELS)
      .map(({ slug, display_name }) => ({ id: slug, name: (display_name ?? slug).replace(/^(GPT-[\d.]+)-/, '$1 ') }))
  }
}

/** The messages that matter here. There are more. */
type Message =
  | { type: 'thread.started'; thread_id: string }
  | { type: 'turn.started' | 'turn.completed' }
  | { type: 'turn.failed'; error: { message: string } }
  | { type: 'error'; message: string }
  | { type: 'item.started' | 'item.completed'; item: { type: 'mcp_tool_call'; tool: string } | { type: 'agent_message'; text: string } }
