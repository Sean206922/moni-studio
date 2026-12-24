import { randomBytes, timingSafeEqual } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import path from 'node:path'
import { readRecipe } from '../shared/blockWav'
import { isBlockId, parseSong } from '../shared/song'
import { AiError, type Ai } from './ai'
import type { Project } from './project'

const MAX_BODY = 200 * 1024 * 1024
const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
}

const APP_POLICY =
  "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; connect-src 'self'; frame-src 'self'; frame-ancestors 'none'"
/** The room runs code written by people and AI: it may compute, but not reach any network. */
const ROOM_POLICY =
  "default-src 'none'; script-src 'self' 'unsafe-eval' data: blob:; connect-src 'none'; frame-ancestors 'self'"

class HttpError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message)
  }
}

/**
 * The local service. Only the app page may use /api: it carries a token that
 * is new on every start and that no other page, the render room included, can read.
 */
export function createApp(project: Project, webDir: string, ai: Ai) {
  const token = randomBytes(24).toString('base64url')

  const server = createServer((req, res) => {
    handle(req, res).catch((e: unknown) => {
      const status = e instanceof HttpError ? e.status : e instanceof AiError ? 502 : 500
      if (status === 500) console.error(e)
      if (res.headersSent) return res.destroy()
      send(res, status, 'application/json', JSON.stringify({ error: (e as Error).message, needsKey: e instanceof AiError && e.needsKey }))
    })
  })

  async function handle(req: IncomingMessage, res: ServerResponse) {
    // A page on another site can point its own domain at 127.0.0.1. Its Host header gives it away.
    const port = (server.address() as { port: number }).port
    if (req.headers.host !== `127.0.0.1:${port}` && req.headers.host !== `localhost:${port}`)
      throw new HttpError(403, 'forbidden')
    const { pathname } = new URL(req.url ?? '/', 'http://localhost')
    if (pathname.startsWith('/api/')) {
      if (!hasToken(req)) throw new HttpError(403, 'forbidden')
      return api(req, res, decodeURIComponent(pathname.slice(5)))
    }
    return page(req, res, pathname)
  }

  function hasToken(req: IncomingMessage) {
    const given = Buffer.from(String(req.headers['x-session-token'] ?? ''))
    const wanted = Buffer.from(token)
    return given.length === wanted.length && timingSafeEqual(given, wanted)
  }

  async function api(req: IncomingMessage, res: ServerResponse, route: string) {
    const [kind, id] = route.split('/')
    const json = (value: unknown) => send(res, 200, 'application/json', JSON.stringify(value))

    if (req.method === 'GET' && route === 'project') return json(await project.read())
    if (req.method === 'PUT' && route === 'song') {
      const song = badRequest(await body(req), (b) => parseSong(JSON.parse(b.toString('utf8'))))
      await project.writeSong(song)
      return json({})
    }
    if (req.method === 'PUT' && route === 'ai-key') {
      await ai.setKey((await body(req)).toString('utf8'))
      return json({})
    }
    if (req.method === 'POST' && route === 'ai') {
      const messages = badRequest(await body(req), (b) => JSON.parse(b.toString('utf8')))
      const cancelled = new AbortController()
      res.on('close', () => cancelled.abort())
      return json(await ai.reply(messages, cancelled.signal))
    }
    if (id === undefined || !isBlockId(id) || route.split('/').length !== 2) throw new HttpError(404, 'not found')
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
      if (!readRecipe(wav)) throw new HttpError(400, '不是带代码的 WAV')
      await project.writeRender(id, wav)
      return json({})
    }
    if (req.method === 'PUT' && kind === 'audio') {
      const wav = await body(req)
      if (wav.toString('latin1', 0, 4) !== 'RIFF' || wav.toString('latin1', 8, 12) !== 'WAVE')
        throw new HttpError(400, '不是 WAV 文件')
      if (!(await project.addAudio(id, wav))) throw new HttpError(409, '已经有同名的音频')
      return json({})
    }
    throw new HttpError(404, 'not found')
  }

  async function page(req: IncomingMessage, res: ServerResponse, pathname: string) {
    if (req.method !== 'GET') throw new HttpError(405, 'method not allowed')
    const name = pathname === '/' ? 'index.html' : pathname.slice(1)
    const file = path.join(webDir, name)
    const type = TYPES[path.extname(file)]
    if (!type || !file.startsWith(webDir + path.sep)) throw new HttpError(404, 'not found')
    const content = await readFile(file).catch(() => {
      throw new HttpError(404, 'not found')
    })
    if (name === 'index.html') {
      res.setHeader('content-security-policy', APP_POLICY)
      return send(res, 200, type, content.toString('utf8').replace('__SESSION_TOKEN__', token))
    }
    if (name === 'room.html') res.setHeader('content-security-policy', ROOM_POLICY)
    // The sandboxed room has no origin of its own, so its scripts need this. index.html must never have it.
    else res.setHeader('access-control-allow-origin', '*')
    return send(res, 200, type, content)
  }

  return { server, token }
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
    if (size > MAX_BODY) throw new HttpError(413, '文件太大')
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
