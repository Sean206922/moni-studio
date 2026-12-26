import { randomUUID } from 'node:crypto'
import { appendFile, mkdir, open, readdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { setTimeout } from 'node:timers/promises'
import { readRecipe, type Recipe } from '../shared/blockWav'
import { readChat, type ChatInfo, type ChatLine } from '../shared/chat'
import { isBlockId, newId, parseSong, type Song } from '../shared/song'
import { t } from '../shared/text'

export interface ProjectSnapshot {
  name: string
  song: Song
  blocks: Record<string, { code: string; recipe: Recipe | null }>
  /** Not the sample, and not a folder that was only opened. */
  canRename?: boolean
  /** The folder of the song. */
  place?: string
  /** Every name on disk, used by the song or not, so that new files never replace old ones. */
  names: { blocks: string[]; audio: string[] }
  chats: ChatInfo[]
}

/** What the list needs of a conversation, as long as the file stays the same. */
const known = new Map<string, { mark: string; title: string }>()

/** One song folder on disk. Nothing outside the folder is ever touched. */
export class Project {
  /** The same as long as the service runs, whatever the song is called. */
  readonly key = randomUUID()
  private readonly writing = new Map<string, Promise<void>>()
  private moving: Promise<void> = Promise.resolve()

  constructor(public dir: string) {}

  /** Opens a folder, or turns an empty one into a new song. */
  static async open(dir: string): Promise<Project> {
    const project = new Project(path.resolve(dir))
    const files = await readdir(project.dir).catch(() => {
      throw new Error(t('打不开文件夹：{0}', project.dir))
    })
    if (!files.includes('song.json')) {
      if (files.length > 0) throw new Error(t('这个文件夹里没有 song.json，也不是空文件夹：{0}', project.dir))
      await project.createStarter()
    }
    await project.read()
    return project
  }

  async read(): Promise<ProjectSnapshot> {
    const text = await readFile(this.file('song.json'), 'utf8')
    let data: unknown
    try {
      data = JSON.parse(text)
    } catch (e) {
      throw new Error(t('song.json 格式有误：{0}', (e as Error).message))
    }
    const song = parseSong(data)
    const blocks: ProjectSnapshot['blocks'] = {}
    for (const id of Object.keys(song.blocks)) {
      const text = await readFile(this.codeFile(id), 'utf8').catch(() => {
        throw new Error(t('找不到代码文件 blocks/{0}.js', id))
      })
      const wav = await this.readRender(id)
      // Git on Windows turns every line ending into CRLF. The editor would take that for an edit.
      const code = text.replaceAll('\r\n', '\n')
      blocks[id] = { code, recipe: wav && readRecipe(wav) }
    }
    const names = { blocks: await this.namesIn('blocks', '.js'), audio: await this.namesIn('audio', '.wav') }
    return { name: path.basename(this.dir), song, blocks, names, chats: await this.chats() }
  }

  /** The conversations with the agent. The one that was used last comes first. */
  async chats(): Promise<ChatInfo[]> {
    const chats = await Promise.all(
      (await this.namesIn('chats', '.jsonl')).filter(isBlockId).map(async (id) => {
        const file = this.chatFile(id)
        const about = await stat(file).catch(() => null)
        if (!about) return []
        const mark = `${about.mtimeMs} ${about.size}`
        let last = known.get(file)
        if (last?.mark !== mark) known.set(file, (last = { mark, title: readChat(await readFile(file, 'utf8')).title }))
        return [{ id, title: last.title, changed: about.mtimeMs }]
      }),
    )
    return chats.flat().sort((a, b) => b.changed - a.changed)
  }

  async readChat(id: string) {
    return (await readOrNull(this.chatFile(id)))?.toString('utf8') ?? null
  }

  /** What is there already is never touched. */
  addToChat(id: string, lines: ChatLine[]) {
    const name = path.join('chats', `${checked(id)}.jsonl`)
    return this.inOrder(name, async () => {
      const file = this.file(name)
      await mkdir(path.dirname(file), { recursive: true })
      await appendFile(file, `${(await isCutOff(file)) ? '\n' : ''}${lines.map((line) => `${JSON.stringify(line)}\n`).join('')}`)
    })
  }

  removeChat(id: string) {
    return this.inOrder(path.join('chats', `${checked(id)}.jsonl`), () => rm(this.chatFile(id), { force: true }))
  }

  readRender(id: string) {
    return readOrNull(this.renderFile(id))
  }

  readAudio(name: string) {
    return readOrNull(this.audioFile(name))
  }

  writeSong(song: Song) {
    return this.write('song.json', JSON.stringify(song, null, 2) + '\n')
  }

  writeCode(id: string, code: string) {
    return this.write(path.join('blocks', `${checked(id)}.js`), code)
  }

  writeRender(id: string, wav: Uint8Array) {
    return this.write(path.join('renders', `${checked(id)}.wav`), wav)
  }

  /** Sounds from outside are never changed, so an existing name is refused. */
  async addAudio(name: string, wav: Uint8Array): Promise<boolean> {
    await mkdir(this.file('audio'), { recursive: true })
    try {
      await writeFile(this.audioFile(name), wav, { flag: 'wx' })
      return true
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === 'EEXIST') return false
      throw e
    }
  }

  private async namesIn(folder: string, extension: string) {
    const files = await readdir(this.file(folder)).catch(() => [])
    return files.filter((f) => f.toLowerCase().endsWith(extension)).map((f) => f.slice(0, -extension.length))
  }

  private file(...parts: string[]) {
    return path.join(this.dir, ...parts)
  }
  private codeFile(id: string) {
    return this.file('blocks', `${checked(id)}.js`)
  }
  private renderFile(id: string) {
    return this.file('renders', `${checked(id)}.wav`)
  }

  private chatFile(id: string) {
    return this.file('chats', `${checked(id)}.jsonl`)
  }

  private audioFile(name: string) {
    return this.file('audio', `${checked(name)}.wav`)
  }

  /** One write at a time for each file, so that the newest content always wins. */
  private write(name: string, data: string | Uint8Array): Promise<void> {
    return this.inOrder(name, () => replaceFile(this.file(name), data))
  }

  private inOrder(name: string, work: () => Promise<void>): Promise<void> {
    const before = Promise.allSettled([this.writing.get(name), this.moving])
    const write = before.then(work)
    this.writing.set(name, write)
    return write
  }

  /** Gives the folder another name. What is to be written meanwhile waits, and goes to the new one. */
  async moveTo(dir: string, move: (from: string, to: string) => Promise<void>) {
    const before = this.settled()
    const done = before.then(() => move(this.dir, dir)).then(() => void (this.dir = dir))
    this.moving = done.catch(() => {})
    return done
  }

  /** Whether nobody has done anything with it since it was made. */
  async isBlank(): Promise<boolean> {
    const { song, names, chats } = await this.read()
    // The first tracks are named in the language of that day.
    const plain = (s: Song) => JSON.stringify(s, (key, value) => (key === 'id' ? undefined : key === 'name' ? value.replace(/^(轨道|Track) (?=\d+$)/, '') : value))
    return names.blocks.length + names.audio.length + chats.length === 0 && plain(song) === plain(parseSong(starter()))
  }

  /** Until everything that is being written has arrived. */
  async settled() {
    await Promise.allSettled(this.writing.values())
  }

  private async createStarter() {
    await this.writeSong(starter())
  }
}

const starter = (): Song => ({
  version: 1,
  bpm: 120,
  blocks: {},
  tracks: Array.from({ length: 4 }, (_, i) => ({ id: newId(), name: t('轨道 {0}', i + 1), volume: 1, pan: 0, mute: false, solo: false, clips: [] })),
})

let writes = 0

/** Writes beside the target and renames, so a crash never leaves half a file. */
async function replaceFile(target: string, data: string | Uint8Array) {
  await mkdir(path.dirname(target), { recursive: true })
  const temp = `${target}.${process.pid}.${++writes}.tmp`
  await writeFile(temp, data)
  for (let wait = 20; ; wait *= 2) {
    try {
      return await rename(temp, target)
    } catch (e) {
      // Windows refuses while a virus scanner, a backup or a cloud drive reads the old file.
      const isInUse = ['EPERM', 'EACCES', 'EBUSY'].includes((e as NodeJS.ErrnoException).code ?? '')
      if (isInUse && wait < 3000) {
        await setTimeout(wait)
        continue
      }
      await rm(temp, { force: true })
      if (!isInUse) throw e
      throw new Error(t('没有保存 {0}：文件被其他程序占用。请勿关闭页面', path.basename(target)))
    }
  }
}

async function isCutOff(file: string): Promise<boolean> {
  const handle = await open(file, 'r').catch(() => null)
  if (!handle) return false
  try {
    const { size } = await handle.stat()
    if (size === 0) return false
    const { buffer } = await handle.read(Buffer.alloc(1), 0, 1, size - 1)
    return buffer[0] !== 10
  } finally {
    await handle.close()
  }
}

function readOrNull(file: string): Promise<Buffer | null> {
  return readFile(file).catch((e: NodeJS.ErrnoException) => {
    if (e.code === 'ENOENT') return null
    throw e
  })
}

function checked(id: string) {
  if (!isBlockId(id)) throw new Error(t('块名不合法：{0}', id))
  return id
}
