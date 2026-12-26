import { createMcpHandler } from '@modelcontextprotocol/server'
import { timingSafeEqual } from 'node:crypto'
import { statSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import path from 'node:path'
import { readRecipe } from '../shared/blockWav'
import type { ChatLine } from '../shared/chat'
import { isBlockId, parseSong } from '../shared/song'
import { isAgent, isEffort, isModel, type AgentId, type AgentRequest, type Progress } from '../shared/ai'
import { OWN_AGENT } from '../shared/agent'
import { agentTools } from './agentTools'
import { AiError, type Ai } from './ai'
import { Bridge } from './bridge'
import type { CodingAgent } from './codingAgent'
import type { Library } from './library'
import type { Project } from './project'
import { openOutside } from './openOutside'
import { MAX_WISHES, type Choices, type PageSettings } from '../shared/settings'
import { languageNow, t } from '../shared/text'

const MAX_BODY = 200 * 1024 * 1024
const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.md': 'text/plain; charset=utf-8',
}

/** Render rooms get host names of their own, see src/renderer.ts. */
const ROOM_HOST = /^room-\d+\.localhost:(\d+)$/

const appPolicy = (port: number) =>
  `default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; connect-src 'self' blob:; frame-src http://*.localhost:${port}; frame-ancestors 'none'`
/** The room runs code written by people and AI: it may compute, but not reach any network. */
const roomPolicy = (port: number) =>
  `default-src 'none'; script-src 'self' 'unsafe-eval' data: blob:; connect-src 'none'; frame-ancestors http://localhost:${port} http://127.0.0.1:${port}`

class HttpError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message)
  }
}

/**
 * The local service. Only the app page may use /api: it carries a token for its
 * song that no other page, the render room included, can read.
 */
export function createApp(library: Library, webDir: string, ai: Ai, agents: CodingAgent[], { mcpFile = '', version = '', pickFolder }: { mcpFile?: string; version?: string; /** Shows the window of the system. Null if the person closed it. */ pickFolder?: (from: string) => Promise<string | null> } = {}) {
  const bridge = new Bridge()
  // For the agent of the panel. Another program would have to start first, and Claude Code does not always wait for that.
  const ownTools = createMcpHandler(() => agentTools((tool, input) => bridge.ask(library.current.key, { tool, input, client: OWN_AGENT })))
  const server = createServer((req, res) => {
    handle(req, res).catch((e: unknown) => {
      const status = e instanceof HttpError ? e.status : e instanceof AiError ? 502 : 500
      if (status === 500) console.error(e)
      if (res.headersSent) return res.destroy()
      send(res, status, 'application/json', JSON.stringify({ error: (e as Error).message, needs: e instanceof AiError ? e.needs : undefined }))
    })
  })

  async function handle(req: IncomingMessage, res: ServerResponse) {
    // A page on another site can point its own domain at 127.0.0.1. Its Host header gives it away.
    const port = (server.address() as { port: number }).port
    const host = req.headers.host ?? ''
    const { pathname } = new URL(req.url ?? '/', 'http://localhost')
    const isRoom = ROOM_HOST.exec(host)?.[1] === String(port)
    if (isRoom ? !/^\/(room\.html|assets\/.+)$/.test(pathname) : host !== `127.0.0.1:${port}` && host !== `localhost:${port}`)
      throw new HttpError(403, 'forbidden')
    if (pathname === '/agent' || pathname === '/agent/mcp') {
      // Programs send no Origin. Pages always do, and none of them has any business here.
      if (req.method !== 'POST' || req.headers.origin !== undefined || !isSame(req.headers['x-agent-token'], bridge.token)) throw new HttpError(403, 'forbidden')
      if (pathname === '/agent/mcp') {
        const headers = Object.entries(req.headers).filter((entry): entry is [string, string] => typeof entry[1] === 'string')
        const answer = await ownTools.fetch(new Request(`http://${host}${pathname}`, { method: 'POST', headers, body: new Uint8Array(await body(req)) }))
        res.writeHead(answer.status, Object.fromEntries(answer.headers))
        if (answer.body) for await (const part of answer.body) res.write(part)
        return void res.end()
      }
      const call = badRequest(await body(req), (b) => JSON.parse(b.toString('utf8')))
      return send(res, 200, 'application/json', JSON.stringify(await bridge.ask(library.current.key, call)))
    }
    if (pathname.startsWith('/api/')) {
      const project = projectOf(req)
      if (!project) throw new HttpError(403, 'forbidden')
      return api(project, req, res, decodeURIComponent(pathname.slice(5)))
    }
    return page(req, res, pathname, port)
  }

  function agentCalled(id: string) {
    const agent = agents.find((one) => one.id === id)
    if (!agent) throw new HttpError(404, 'not found')
    return agent
  }

  function projectOf(req: IncomingMessage) {
    return library.byToken((token) => isSame(req.headers['x-session-token'], token))
  }

  async function api(project: Project, req: IncomingMessage, res: ServerResponse, route: string) {
    const [kind, id] = route.split('/')
    const json = (value: unknown) => send(res, 200, 'application/json', JSON.stringify(value))

    if (req.method === 'GET' && route === 'project') return json({ ...(await project.read()), canRename: library.canRename(project), place: project.dir })
    if (req.method === 'PUT' && route === 'song') {
      const song = badRequest(await body(req), (b) => parseSong(JSON.parse(b.toString('utf8'))))
      await project.writeSong(song)
      return json({})
    }
    if (req.method === 'GET' && route === 'songs') return json(await library.list())
    if (req.method === 'POST' && ['new-song', 'open-song', 'rename-song', 'copy-song'].includes(route)) {
      const wanted = (await body(req)).toString('utf8')
      const work = {
        'new-song': () => library.create(wanted ? JSON.parse(wanted) : undefined),
        'open-song': () => library.select(wanted),
        'rename-song': () => library.rename(project, wanted),
        'copy-song': () => library.saveAs(project, wanted),
      }[route]!
      await work().catch((e: Error) => {
        throw new HttpError(400, e.message)
      })
      if (route === 'copy-song') bridge.release(project.key)
      const { current } = library
      return json({ token: library.tokenOf(current), name: path.basename(current.dir), canRename: library.canRename(current), place: current.dir })
    }
    if (req.method === 'POST' && route === 'forget-song') {
      library.forget((await body(req)).toString('utf8'))
      return json({})
    }
    if (route === 'settings') {
      if (req.method === 'PUT') {
        library.settings.change(badRequest(await body(req), (b) => choicesIn(JSON.parse(b.toString('utf8')))))
        library.settings.speak()
      }
      const { language, isWelcomed, wishes } = library.settings.now
      return json({ language, isWelcomed, wishes, folder: library.folder, version, canPick: pickFolder !== undefined } satisfies PageSettings)
    }
    if (req.method === 'POST' && route === 'pick-folder') return json({ folder: (await pickFolder?.((await body(req)).toString('utf8'))) ?? null })
    if (req.method === 'POST' && route === 'show-folder') {
      openOutside(project.dir)
      return json({})
    }
    if (req.method === 'GET' && route === 'ai-key') return json({ ready: await ai.hasKey() })
    if (req.method === 'GET' && route === 'agents') return json(await Promise.all(agents.map((agent) => agent.info())))
    if (req.method === 'POST' && route === 'agent') {
      const request = badRequest(await body(req), (b) => agentRequest(JSON.parse(b.toString('utf8'))))
      const address = { port: (server.address() as { port: number }).port, token: bridge.token }
      return live(res, (signal, report) => agentCalled(request.agent).reply(request, address, signal, report))
    }
    if ((kind === 'agent' || kind === 'agent-sign-in') && id !== undefined) {
      const agent = agentCalled(id)
      if (req.method === 'GET' && kind === 'agent') return json(await agent.info())
      if (req.method !== 'POST' || kind !== 'agent-sign-in') throw new HttpError(405, 'method not allowed')
      await agent.startSignIn()
      return json({})
    }
    if (req.method === 'PUT' && route === 'ai-key') {
      await ai.setKey((await body(req)).toString('utf8'))
      return json({})
    }
    if (req.method === 'POST' && route === 'ai') {
      const request = badRequest(await body(req), (b) => withModel(JSON.parse(b.toString('utf8'))))
      return live(res, (signal, report) => ai.reply(request, signal, report))
    }
    if (req.method === 'GET' && route === 'agent-commands') return json(commandsFor(mcpFile))
    if (req.method === 'GET' && route === 'agent-call') {
      const gone = new AbortController()
      res.on('close', () => gone.abort())
      return json(await bridge.next(project.key, gone.signal))
    }
    if (req.method === 'POST' && route === 'agent-answer') {
      const { id, ...answer } = badRequest(await body(req), (b) => JSON.parse(b.toString('utf8')))
      bridge.answer(id, answer)
      return json({})
    }
    if (id === undefined || !isBlockId(id) || route.split('/').length !== 2) throw new HttpError(404, 'not found')
    if (kind === 'chat') {
      if (req.method === 'GET') {
        const text = await project.readChat(id)
        if (text === null) throw new HttpError(404, t('找不到这个对话'))
        return json({ text })
      }
      if (req.method === 'POST') await project.addToChat(id, badRequest(await body(req), (b) => JSON.parse(b.toString('utf8')) as ChatLine[]))
      else if (req.method === 'DELETE') await project.removeChat(id)
      else throw new HttpError(405, 'method not allowed')
      return json({})
    }
    if (req.method === 'PUT' && kind === 'code') {
      await project.writeCode(id, (await body(req)).toString('utf8'))
      return json({})
    }
    if (req.method === 'GET' && (kind === 'render' || kind === 'audio')) {
      const wav = await (kind === 'render' ? project.readRender(id) : project.readAudio(id))
      if (!wav) throw new HttpError(404, 'not found')
      return send(res, 200, 'audio/wav', wav)
    }
    if (req.method === 'PUT' && kind === 'render') {
      const wav = await body(req)
      if (!readRecipe(wav)) throw new HttpError(400, t('渲染结果没有保存：文件里没有代码'))
      await project.writeRender(id, wav)
      return json({})
    }
    if (req.method === 'PUT' && kind === 'audio') {
      const wav = await body(req)
      if (wav.toString('latin1', 0, 4) !== 'RIFF' || wav.toString('latin1', 8, 12) !== 'WAVE')
        throw new HttpError(400, t('没有导入：不是 WAV 文件'))
      if (!(await project.addAudio(id, wav))) throw new HttpError(409, t('没有导入：工程里已经有同名的音频'))
      return json({})
    }
    throw new HttpError(404, 'not found')
  }

  async function page(req: IncomingMessage, res: ServerResponse, pathname: string, port: number) {
    if (req.method !== 'GET') throw new HttpError(405, 'method not allowed')
    const name = pathname === '/' ? 'index.html' : pathname.slice(1)
    const file = path.join(webDir, name)
    const type = TYPES[path.extname(file)]
    if (!type || !file.startsWith(webDir + path.sep)) throw new HttpError(404, 'not found')
    const content = await readFile(file).catch(() => {
      throw new HttpError(404, 'not found')
    })
    // The language has to be there before the first script runs.
    const inLanguage = () => content.toString('utf8').replace('<html lang="zh-CN">', `<html lang="${languageNow() === 'en' ? 'en' : 'zh-CN'}">`)
    if (name === 'index.html') {
      res.setHeader('content-security-policy', appPolicy(port))
      return send(res, 200, type, inLanguage().replace('__SESSION_TOKEN__', library.tokenOf(library.current)))
    }
    if (name === 'room.html') res.setHeader('content-security-policy', roomPolicy(port))
    // The sandboxed room has no origin of its own, so its scripts need this. index.html must never have it.
    else res.setHeader('access-control-allow-origin', '*')
    return send(res, 200, type, name === 'room.html' ? inLanguage() : content)
  }

  return { server, agentToken: bridge.token }
}

function isSame(given: unknown, wanted: string) {
  const [a, b] = [Buffer.from(String(given ?? '')), Buffer.from(wanted)]
  return a.length === b.length && timingSafeEqual(a, b)
}

function send(res: ServerResponse, status: number, type: string, content: string | Uint8Array) {
  res.writeHead(status, {
    'content-type': type,
    'cache-control': 'no-store',
    'x-content-type-options': 'nosniff',
    'referrer-policy': 'no-referrer',
  })
  res.end(content)
}

async function body(req: IncomingMessage) {
  const chunks: Buffer[] = []
  let size = 0
  for await (const chunk of req as AsyncIterable<Buffer>) {
    size += chunk.length
    if (size > MAX_BODY) throw new HttpError(413, t('文件超过 200 MB，没有保存'))
    chunks.push(chunk)
  }
  return Buffer.concat(chunks)
}

function badRequest<T>(data: Buffer, parse: (data: Buffer) => T): T {
  try {
    return parse(data)
  } catch (e) {
    throw new HttpError(400, (e as Error).message)
  }
}

/** Only what the page may change, and only if it makes sense. */
function choicesIn({ language, isWelcomed, wishes, folder }: Record<string, unknown>): Choices {
  return {
    ...((language === 'zh' || language === 'en') && { language }),
    ...(language === null && { language: undefined }),
    ...(isWelcomed === true && { isWelcomed }),
    ...(typeof folder === 'string' && { folder: folderIn(folder) }),
    ...(typeof wishes === 'string' && { wishes: wishes.trim().slice(0, MAX_WISHES) }),
  }
}

function folderIn(folder: string) {
  if (!path.isAbsolute(folder) || !statSync(folder, { throwIfNoEntry: false })?.isDirectory()) throw new Error(t('找不到这个文件夹'))
  return path.resolve(folder)
}

/**
 * How each agent adds the tools for good. Nobody needs Node.js for it: the desktop program can act like it.
 */
function commandsFor(mcpFile: string): Record<AgentId, string> {
  const isDesktop = process.versions.electron !== undefined
  const env = isDesktop ? 'ELECTRON_RUN_AS_NODE=1' : ''
  const server = `-- ${isDesktop ? `"${process.execPath}"` : 'node'} "${mcpFile}"`
  const line = (...parts: string[]) => parts.filter(Boolean).join(' ')
  return {
    'claude-code': line('claude mcp add', env && `--env ${env}`, '--scope user music-ide', server),
    codex: line('codex mcp add music-ide', env && `--env ${env}`, server),
    grok: line('grok mcp add', env && `--env ${env}`, 'music-ide', server),
  }
}

/** The name of a model goes on a command line, so it must not look like an option. */
function agentRequest(request: AgentRequest): AgentRequest {
  const { agent, prompt, model, effort, conversation, isCopy } = request
  const isName = (name: unknown) => typeof name === 'string' && /^\w[\w.:/-]{0,99}$/.test(name)
  if (!isAgent(agent) || typeof prompt !== 'string' || !isName(model) || !isEffort(effort) || (conversation !== null && !isName(conversation))) throw new Error('bad request')
  return { agent, prompt, model, effort, conversation, isCopy }
}

function withModel<T extends { model: unknown; effort: unknown }>(request: T) {
  const { model, effort } = request
  if (!isModel(model) || !isEffort(effort)) throw new Error('unknown model')
  return { ...request, model, effort }
}

/** Tells the page line by line how the answer comes along. The last line is the answer, or what went wrong. */
async function live(res: ServerResponse, work: (signal: AbortSignal, report: (progress: Progress) => void) => Promise<object>) {
  const cancelled = new AbortController()
  res.on('close', () => cancelled.abort())
  res.writeHead(200, { 'content-type': 'application/x-ndjson', 'cache-control': 'no-store' })
  res.flushHeaders()
  const send = (line: object) => res.write(`${JSON.stringify(line)}\n`)
  // Words come in many small pieces. A few times a second is enough for the eye.
  let words = ''
  const flush = () => {
    if (words) send({ text: words })
    words = ''
  }
  const often = setInterval(flush, 100)
  // Connections that say nothing for minutes get closed.
  const alive = setInterval(() => send({ now: null }), 15_000)
  const last = await work(cancelled.signal, (progress) => {
    if ('text' in progress) return void (words += progress.text)
    flush()
    send(progress)
  }).then(
    (done) => ({ done }),
    (e: Error) => {
      if (!(e instanceof AiError) && !cancelled.signal.aborted) console.error(e)
      return { error: e.message, needs: e instanceof AiError ? e.needs : undefined }
    },
  )
  clearInterval(often)
  clearInterval(alive)
  flush()
  res.end(JSON.stringify(last))
}
