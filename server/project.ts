import { mkdir, readdir, readFile, rename, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { readRecipe, type Recipe } from '../shared/blockWav'
import { isBlockId, parseSong, type Song } from '../shared/song'

export interface ProjectSnapshot {
  name: string
  song: Song
  blocks: Record<string, { code: string; recipe: Recipe | null }>
  /** Every name on disk, used by the song or not, so that new files never replace old ones. */
  names: { blocks: string[]; audio: string[] }
}

/** One song folder on disk. Nothing outside the folder is ever touched. */
export class Project {
  constructor(readonly dir: string) {}

  /** Opens a folder, or turns an empty one into a new song. */
  static async open(dir: string): Promise<Project> {
    const project = new Project(path.resolve(dir))
    const files = await readdir(project.dir).catch(() => {
      throw new Error(`打不开文件夹：${project.dir}`)
    })
    if (!files.includes('song.json')) {
      if (files.length > 0) throw new Error(`这个文件夹里没有 song.json，也不是空文件夹：${project.dir}`)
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
      throw new Error(`song.json 格式有误：${(e as Error).message}`)
    }
    const song = parseSong(data)
    const blocks: ProjectSnapshot['blocks'] = {}
    for (const id of Object.keys(song.blocks)) {
      const text = await readFile(this.codeFile(id), 'utf8').catch(() => {
        throw new Error(`找不到代码文件 blocks/${id}.js`)
      })
      const wav = await this.readRender(id)
      // Git on Windows turns every line ending into CRLF. The editor would take that for an edit.
      const code = text.replaceAll('\r\n', '\n')
      blocks[id] = { code, recipe: wav && readRecipe(wav) }
    }
    const names = { blocks: await this.namesIn('blocks', '.js'), audio: await this.namesIn('audio', '.wav') }
    return { name: path.basename(this.dir), song, blocks, names }
  }

  readRender(id: string) {
    return readOrNull(this.renderFile(id))
  }

  readAudio(name: string) {
    return readOrNull(this.audioFile(name))
  }

  writeSong(song: Song) {
    return this.write(this.file('song.json'), JSON.stringify(song, null, 2) + '\n')
  }

  writeCode(id: string, code: string) {
    return this.write(this.codeFile(id), code)
  }

  writeRender(id: string, wav: Uint8Array) {
    return this.write(this.renderFile(id), wav)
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

  private audioFile(name: string) {
    return this.file('audio', `${checked(name)}.wav`)
  }

  /** Writes beside the target and renames, so a crash never leaves half a file. */
  private async write(target: string, data: string | Uint8Array) {
    await mkdir(path.dirname(target), { recursive: true })
    const temp = `${target}.${process.pid}.${++writes}.tmp`
    await writeFile(temp, data)
    await rename(temp, target)
  }

  private async createStarter() {
    await this.writeCode('beat', 's("sbd*4").gain(.7)\n')
    await this.writeSong({
      version: 1,
      bpm: 120,
      blocks: { beat: { bars: 1 } },
      tracks: [
        { name: '鼓', volume: 1, pan: 0, mute: false, solo: false, clips: [{ src: 'blocks/beat.js', startBar: 1, bars: 4 }] },
      ],
    })
  }
}

let writes = 0

function readOrNull(file: string): Promise<Buffer | null> {
  return readFile(file).catch((e: NodeJS.ErrnoException) => {
    if (e.code === 'ENOENT') return null
    throw e
  })
}

function checked(id: string) {
  if (!isBlockId(id)) throw new Error(`块名不合法：${id}`)
  return id
}
