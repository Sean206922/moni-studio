import { spawn, type ChildProcess } from 'node:child_process'
import { mkdir, readFile, stat, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import path from 'node:path'
import { createInterface } from 'node:readline'
import { AiError } from './ai'
import { GUIDE } from './guide'
import { progressOf } from './progress'
import type { CodeReply, CodeRequest, CodeState, Progress } from '../shared/ai'
import { t } from '../shared/text'

const SYSTEM = `你是 music-ide 里的 Agent。用户在软件右边的面板里对你说话，你的回答显示在那里。

${GUIDE}

在这个面板里：
- 每次请求都带着最新的歌曲内容，和 get_song 的结果一样，不用再读一遍。不用调用 read_guide，它的内容就在上面。
- 用户的话有几种理解时，选最可能的一种直接做，不反问。
- 每一块最多试 4 次。还是不行就告诉用户卡在哪里。
- 最后用一句话说改了什么，用用户的语言，写法像版本说明，例如“低通降到 600 Hz，去掉了反拍的镲”。不寒暄，不解释过程，不贴代码，不用 Markdown，不用提醒试听。
- 用户只是提问时，直接回答，不要写草稿，也不要改速度。`

/** Without the settings of the user, which can hold another address and token. Everything has to look the same way, or a sign-in seems to be there that requests cannot use. */
const OWN_SETTINGS = ['--setting-sources', '']

/** What the page finds when the person has to do something first. */
const notThere = () => t('没有找到 Claude Code')
const signedOut = () => t('Claude Code 未登录')

/**
 * Runs the Claude Code that the user has installed and signed in to, as it is.
 * The sign-in stays between it and the user: nothing here reads or keeps it.
 */
export class ClaudeCode {
  private signIn: ChildProcess | null = null

  constructor(
    private readonly dir = path.join(homedir(), '.music-ide', 'agent'),
    private readonly env = process.env,
  ) {}

  /** `address` says how the tools reach this very app, even if another one was started later. */
  async reply(
    { prompt, conversation, isCopy, model, effort }: CodeRequest,
    address: { port: number; token: string },
    signal: AbortSignal,
    report: (progress: Progress) => void = () => {},
  ): Promise<CodeReply> {
    await mkdir(this.dir, { recursive: true, mode: 0o700 })
    const tools = path.join(this.dir, `mcp-${address.port}.json`)
    // A file, because everybody on the computer can read the arguments of a program.
    await writeFile(tools, JSON.stringify({ mcpServers: { 'music-ide': { type: 'http', url: `http://127.0.0.1:${address.port}/agent/mcp`, headers: { 'x-agent-token': address.token }, timeout: 120_000 } } }), { mode: 0o600 })
    const args = [
      '-p',
      ...['--output-format', 'stream-json', '--verbose', '--include-partial-messages'],
      ...['--model', model, '--effort', effort],
      ...['--system-prompt', SYSTEM],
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
    const { out, err } = await this.run(args, prompt, AbortSignal.any([signal, attempt.signal]), (line) => {
      const message = parse(line)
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
    }).catch((e) => {
      throw hasTools ? e : new AiError(t('Claude Code 没有连上软件，请重试'))
    })
    if (!result) throw explain(err || out)
    if (result.is_error || typeof result.result !== 'string') throw explain([result.result, ...(result.errors ?? [])].filter(Boolean).join('\n') || err)
    return { text: result.result.trim(), conversation: result.session_id }
  }

  /** Whether requests can work, as far as Claude Code knows. */
  async state(): Promise<CodeState> {
    if (!(await this.find())) return 'missing'
    const { out } = await this.run([...OWN_SETTINGS, 'auth', 'status'], '').catch(() => ({ out: '' }))
    return /"loggedIn":\s*true/.test(out) ? 'ready' : 'signed-out'
  }

  /** Starts the sign-in of Claude Code itself, which opens the browser. */
  async startSignIn() {
    const program = await this.find()
    if (!program) throw new AiError(notThere(), 'missing')
    this.signIn?.kill()
    const child = (this.signIn = spawn(program.file, [...program.args, ...OWN_SETTINGS, 'auth', 'login', '--claudeai'], { env: this.cleanEnv(), stdio: ['pipe', 'ignore', 'ignore'], windowsHide: true }))
    child.on('error', () => {})
    child.on('exit', () => this.signIn === child && (this.signIn = null))
  }

  private async run(args: string[], input: string, signal?: AbortSignal, onLine?: (line: string) => void) {
    const program = await this.find()
    if (!program) throw new AiError(notThere(), 'missing')
    await mkdir(this.dir, { recursive: true, mode: 0o700 })
    return new Promise<{ out: string; err: string }>((resolve, reject) => {
      const child = spawn(program.file, [...program.args, ...args], { cwd: this.dir, env: this.cleanEnv(), signal, windowsHide: true })
      let [out, err] = ['', '']
      // Without a reader for the lines, all of it is the answer.
      if (onLine) createInterface(child.stdout).on('line', (line) => (onLine(line), (out = line)))
      else child.stdout.setEncoding('utf8').on('data', (text) => (out += text))
      child.stderr.setEncoding('utf8').on('data', (text) => (err += text))
      child.on('error', reject)
      child.on('close', () => resolve({ out, err }))
      // It may be gone before it has read everything.
      child.stdin.on('error', () => {})
      child.stdin.end(input)
    })
  }

  /**
   * Its own sign-in counts, not a key that lies around for other programs. If this
   * app was started from inside Claude Code, what that session was told is not for us either.
   */
  private cleanEnv() {
    const isInside = this.env.CLAUDECODE !== undefined
    const env = Object.fromEntries(Object.entries(this.env).filter(([name]) => !/^ANTHROPIC_(API_KEY|AUTH_TOKEN)$/i.test(name) && !(isInside && /^(CLAUDE|ANTHROPIC_)/i.test(name))))
    return {
      ...env,
      // In the desktop program, what runs a script is not Node but Electron, which has to be told to act like it.
      ...(process.versions.electron && { ELECTRON_RUN_AS_NODE: '1' }),
      // All tools are in sight from the start. There are only a few.
      ENABLE_TOOL_SEARCH: 'false',
      // The way to this app must not lead through a proxy.
      NO_PROXY: [env.NO_PROXY ?? env.no_proxy, '127.0.0.1'].filter(Boolean).join(','),
    }
  }

  /** Windows starts .cmd files only through a shell, which would take the arguments apart. So this looks behind them. */
  private async find(): Promise<{ file: string; args: string[] } | null> {
    const isWindows = process.platform === 'win32'
    const home = this.env.USERPROFILE ?? this.env.HOME ?? homedir()
    const places = (this.env.PATH ?? this.env.Path ?? '').split(path.delimiter).filter(Boolean)
    for (const place of [...places, path.join(home, '.local', 'bin'), ...(this.env.APPDATA ? [path.join(this.env.APPDATA, 'npm')] : [])]) {
      const file = path.join(place, isWindows ? 'claude.exe' : 'claude')
      if (await isFile(file)) return { file, args: [] }
      if (!isWindows || !(await isFile(path.join(place, 'claude.cmd')))) continue
      const root = path.join(place, 'node_modules', '@anthropic-ai', 'claude-code')
      const { bin } = JSON.parse(await readFile(path.join(root, 'package.json'), 'utf8').catch(() => '{}')) as { bin?: string | Record<string, string> }
      const main = typeof bin === 'string' ? bin : bin?.claude
      if (!main || !(await isFile(path.join(root, main)))) continue
      return /\.[cm]?js$/.test(main) ? { file: process.execPath, args: [path.join(root, main)] } : { file: path.join(root, main), args: [] }
    }
    return null
  }
}

const isFile = (file: string) => stat(file).then((s) => s.isFile(), () => false)

interface Result {
  type: 'result'
  result?: string
  is_error: boolean
  errors?: string[]
  session_id: string
}

/** The messages that matter here. There are more. */
type Message = Result | { type: 'system'; subtype: 'init'; session_id?: string; model: string; tools: string[] } | { type: 'system'; subtype: 'api_retry' } | { type: 'stream_event'; event: Parameters<typeof progressOf>[0] }

function parse(line: string): Message | null {
  try {
    return JSON.parse(line)
  } catch {
    return null
  }
}

function explain(text: string): AiError {
  const line = text.trim().split('\n')[0] ?? ''
  if (/log ?in|logged in|oauth|authenticat|api key/i.test(line)) return new AiError(signedOut(), 'signed-out')
  if (/No conversation found/i.test(text)) return new AiError(t('这次对话已经找不到了'), 'forgotten')
  if (/limit/i.test(line)) return new AiError(t('Claude 套餐额度已用完：{0}', line))
  return new AiError(line ? t('Claude Code 出错：{0}', line) : t('Claude Code 没有回答，请重试'))
}
