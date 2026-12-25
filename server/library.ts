import { createHash, randomBytes, createHmac } from 'node:crypto'
import { mkdir, readdir, readFile, stat, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { isBlockId } from '../shared/song'
import { Project } from './project'

export interface SongEntry {
  id: string
  name: string
  /** Where it is, if another song has the same name. */
  place?: string
  open: boolean
}

/** The songs this computer has, and which one is open. New songs go to one folder, like in other music software. */
export class Library {
  private constructor(
    readonly songsDir: string,
    private readonly settingsDir: string,
    private readonly secret: Buffer,
    private readonly extra: Set<string>,
    private readonly projects: Map<string, Project>,
    public current: Project,
  ) {}

  /** `folder` is what the user asked for. Without it, the song from last time opens, or else `fallback`. */
  static async open({ folder, fallback, songsDir, settingsDir }: { folder?: string; fallback: string; songsDir: string; settingsDir: string }) {
    const last = await readFile(path.join(settingsDir, 'last-song'), 'utf8').catch(() => '')
    const project =
      (!folder && last && (await Project.open(last).catch(() => null))) || (await Project.open(folder ?? fallback))
    const extra = new Set([path.resolve(fallback), project.dir])
    return new Library(songsDir, settingsDir, await secretIn(settingsDir), extra, new Map([[project.dir, project]]), project)
  }

  /**
   * What the page needs to change this one song. It is the same after a restart, so a page that
   * stayed open can go on saving, and it differs per song, so it never saves into another one.
   */
  tokenOf(project: Project) {
    return createHmac('sha256', this.secret).update(project.dir).digest('base64url')
  }

  byToken(isIt: (token: string) => boolean): Project | undefined {
    return [...this.projects.values()].find((project) => isIt(this.tokenOf(project)))
  }

  async list(): Promise<SongEntry[]> {
    const dirs = await this.dirs()
    const names = dirs.map((dir) => path.basename(dir))
    return dirs.map((dir, i) => ({
      id: idOf(dir),
      name: names[i]!,
      open: dir === this.current.dir,
      ...(names.indexOf(names[i]!) !== names.lastIndexOf(names[i]!) && { place: path.dirname(dir) }),
    }))
  }

  async select(id: string) {
    const dir = (await this.dirs()).find((d) => idOf(d) === id)
    if (!dir) throw new Error('找不到这首歌，它的文件夹可能被移走了')
    await this.use(dir)
  }

  async create(wanted: string) {
    const name = wanted.trim().replace(/\s+/g, ' ')
    // The same letters as in file names of blocks, plus spaces: safe on every system.
    if (!isBlockId(name.replaceAll(' ', '-'))) throw new Error('歌名只能用文字、数字、空格、- 和 _，最长 64 个字')
    const dir = path.join(this.songsDir, name)
    await mkdir(this.songsDir, { recursive: true })
    await mkdir(dir).catch((e: NodeJS.ErrnoException) => {
      throw e.code === 'EEXIST' ? new Error(`已经有一首叫“${name}”的歌，换个名字`) : e
    })
    await this.use(dir)
  }

  private async use(dir: string) {
    this.current = this.projects.get(dir) ?? (await Project.open(dir))
    this.projects.set(dir, this.current)
    await mkdir(this.settingsDir, { recursive: true, mode: 0o700 })
    await writeFile(path.join(this.settingsDir, 'last-song'), dir)
  }

  private async dirs() {
    const names = await readdir(this.songsDir).catch(() => [])
    const all = [...new Set([...this.extra, ...names.map((name) => path.join(this.songsDir, name))])]
    const isSong = await Promise.all(all.map((dir) => stat(path.join(dir, 'song.json')).then(() => true, () => false)))
    return all.filter((_, i) => isSong[i])
  }
}

const idOf = (dir: string) => createHash('sha256').update(dir).digest('hex').slice(0, 16)

async function secretIn(settingsDir: string) {
  const file = path.join(settingsDir, 'page-secret')
  const old = await readFile(file).catch(() => null)
  if (old?.length === 32) return old
  const secret = randomBytes(32)
  await mkdir(settingsDir, { recursive: true, mode: 0o700 })
  await writeFile(file, secret, { mode: 0o600 })
  return secret
}
