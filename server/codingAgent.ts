import { spawn, type ChildProcess } from 'node:child_process'
import { mkdir, readFile, stat } from 'node:fs/promises'
import { homedir } from 'node:os'
import path from 'node:path'
import { createInterface } from 'node:readline'
import { GUIDE, withWishes } from './guide'
import { pathNow } from './pathNow'
import { AGENT_NAMES, type AgentId, type AgentInfo, type AgentReply, type AgentRequest, type AgentState, type ModelInfo, type Needs, type Progress } from '../shared/ai'
import { t } from '../shared/text'

const SYSTEM = `你是 Moni 里的 Agent。用户在软件右边的面板里对你说话，你的回答显示在那里。

${GUIDE}

在这个面板里：
- 每次请求都带着最新的歌曲内容，和 get_song 的结果一样，不用再读一遍。不用调用 read_guide，它的内容就在上面。
- 你只能用 Moni 的工具。没有文件、命令行和网络，也不需要它们。
- 用户的话有几种理解时，选最可能的一种直接做，不反问。
- 每一块最多试 4 次。还是不行就告诉用户卡在哪里。
- 最后用一句话说改了什么，用用户的语言，写法像版本说明，例如“低通降到 600 Hz，去掉了反拍的镲”。不寒暄，不解释过程，不贴代码，不用 Markdown，不用提醒试听。
- 用户只是提问时，直接回答，不要写草稿，也不要改速度。`

export class AgentError extends Error {
  constructor(
    message: string,
    /** `forgotten`: the conversation is gone, a new one can begin. */
    readonly needs?: Needs | 'forgotten',
  ) {
    super(message)
  }
}

/** How the tools reach this very app, even if another one was started later. */
export interface Address {
  port: number
  token: string
}

/** Where a program can be. */
interface Places {
  /** What it is called, without .exe. */
  command: string
  /** As npm knows it. */
  npm: string
  /** Folders that its own installer uses, from the folder of the user on. They may be missing in PATH. */
  folders: string[]
}

interface Program {
  file: string
  args: string[]
}

/** The environment variable that carries the token of the tools. Arguments of a program can be read by everybody on the computer. */
export const TOKEN = 'MUSIC_IDE_TOKEN'

/**
 * A coding agent that the user has installed and signed in to, run as it is.
 * The sign-in stays between it and the user: nothing here reads or keeps it.
 * An agent only belongs here if it can be held to the tools of this app.
 */
export abstract class CodingAgent {
  abstract readonly id: AgentId
  protected abstract readonly places: Places
  /** The arguments that start the sign-in, which opens the browser. */
  protected abstract readonly signInWith: string[]
  /** Keys that lie around for other programs. The plan of the user counts, not these. */
  protected abstract readonly foreignKeys: RegExp
  private signIn: ChildProcess | null = null

  constructor(
    protected readonly dir = path.join(homedir(), '.music-ide', 'agent'),
    protected readonly env: NodeJS.ProcessEnv = process.env,
    private readonly wishes: () => string | undefined = () => undefined,
  ) {}

  protected get name() {
    return AGENT_NAMES[this.id]
  }

  abstract reply(request: AgentRequest, address: Address, signal: AbortSignal, report?: (progress: Progress) => void): Promise<AgentReply>
  /** Whether requests can work, as far as the program knows, and with which models. */
  protected abstract look(): Promise<{ state: AgentState; models: ModelInfo[] }>

  async info(): Promise<AgentInfo> {
    const { id } = this
    if (!(await this.find())) return { id, state: 'missing', models: [] }
    return { id, ...(await this.look().catch(() => ({ state: 'signed-out' as const, models: [] }))) }
  }

  async startSignIn() {
    const program = await this.find()
    if (!program) throw this.notThere()
    this.signIn?.kill()
    const child = (this.signIn = spawn(program.file, [...program.args, ...this.signInWith], { env: await this.cleanEnv(), stdio: ['pipe', 'ignore', 'ignore'], windowsHide: true }))
    child.on('error', () => {})
    child.on('exit', () => this.signIn === child && (this.signIn = null))
  }

  protected get system() {
    return withWishes(SYSTEM, this.wishes())
  }

  protected notThere = () => new AgentError(t('没有安装 {0} 命令行程序', this.name), 'missing')
  protected signedOut = () => new AgentError(t('{0} 未登录', this.name), 'signed-out')
  protected forgotten = () => new AgentError(t('这次对话已经找不到了'), 'forgotten')
  protected withoutTools = () => new AgentError(t('{0} 没有连上软件，请重试', this.name))
  protected failed(text: string) {
    const line = text.trim().split('\n')[0] ?? ''
    if (/usage limit|session limit|rate limit|quota|hit your .*limit/i.test(line)) return new AgentError(t('{0} 额度已用完：{1}', this.name, line))
    return new AgentError(line ? t('{0} 出错：{1}', this.name, line) : t('{0} 没有回答，请重试', this.name))
  }

  protected async run(args: string[], input: string, { signal, onLine, env }: { signal?: AbortSignal; onLine?: (line: string) => void; env?: Record<string, string> } = {}) {
    const program = await this.find()
    if (!program) throw this.notThere()
    await mkdir(this.dir, { recursive: true, mode: 0o700 })
    const clean = await this.cleanEnv()
    return new Promise<{ out: string; err: string }>((resolve, reject) => {
      const child = spawn(program.file, [...program.args, ...args], { cwd: this.dir, env: { ...clean, ...env }, signal, windowsHide: true })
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
   * If this app was started from inside Claude Code, what that session was told is not for us.
   */
  private async cleanEnv(): Promise<NodeJS.ProcessEnv> {
    const isInside = this.env.CLAUDECODE !== undefined
    const env = Object.fromEntries(Object.entries(this.env).filter(([name]) => !this.foreignKeys.test(name) && !(isInside && /^(CLAUDE|ANTHROPIC_)/i.test(name))))
    // What npm installed on a Mac needs Node itself, which a program from the Dock does not find either.
    const PATH = process.platform === 'darwin' ? [...new Set([...(env.PATH ?? '').split(':'), ...(await pathNow(this.env))])].filter(Boolean).join(':') : undefined
    return {
      ...env,
      ...(PATH && { PATH }),
      // In the desktop program, what runs a script is not Node but Electron, which has to be told to act like it.
      ...(process.versions.electron && { ELECTRON_RUN_AS_NODE: '1' }),
      // The way to this app must not lead through a proxy.
      NO_PROXY: [env.NO_PROXY ?? env.no_proxy, '127.0.0.1'].filter(Boolean).join(','),
    }
  }

  private async find(): Promise<Program | null> {
    const { folders } = this.places
    const home = this.env.USERPROFILE ?? this.env.HOME ?? homedir()
    const inPath = (this.env.PATH ?? this.env.Path ?? '').split(path.delimiter).filter(Boolean)
    const usual = [...folders.map((folder) => path.join(home, folder)), ...(this.env.APPDATA ? [path.join(this.env.APPDATA, 'npm')] : [])]
    return (await this.findIn([...inPath, ...usual])) ?? this.findIn(await pathNow(this.env))
  }

  /** Windows starts .cmd files only through a shell, which would take the arguments apart. So this looks behind them. */
  private async findIn(places: string[]): Promise<Program | null> {
    const { command, npm } = this.places
    const isWindows = process.platform === 'win32'
    for (const place of places) {
      const file = path.join(place, isWindows ? `${command}.exe` : command)
      if (await isFile(file)) return { file, args: [] }
      if (!isWindows || !(await isFile(path.join(place, `${command}.cmd`)))) continue
      const root = path.join(place, 'node_modules', ...npm.split('/'))
      const { bin } = JSON.parse(await readFile(path.join(root, 'package.json'), 'utf8').catch(() => '{}')) as { bin?: string | Record<string, string> }
      const main = typeof bin === 'string' ? bin : bin?.[command]
      if (!main || !(await isFile(path.join(root, main)))) continue
      return path.extname(main) === '.exe' ? { file: path.join(root, main), args: [] } : { file: process.execPath, args: [path.join(root, main)] }
    }
    return null
  }
}

const isFile = (file: string) => stat(file).then((s) => s.isFile(), () => false)

/** One line of what a program prints, if it is an object. */
export function parse<T>(line: string): T | null {
  try {
    return JSON.parse(line)
  } catch {
    return null
  }
}
