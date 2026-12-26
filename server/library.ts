import { createHash, randomBytes, createHmac } from 'node:crypto'
import { cp, mkdir, readdir, readFile, rename, stat, utimes, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { setTimeout } from 'node:timers/promises'
import { isBlockId } from '../shared/song'
import type { ChatInfo } from '../shared/chat'
import { Project } from './project'
import { SettingsFile } from './settings'
import { t } from '../shared/text'

export interface SongEntry {
  id: string
  name: string
  /** Where it is, if another song has the same name. */
  place?: string
  open: boolean
  /** Its folder is gone, or on a disk that is not there now. */
  isMissing?: boolean
  /** When it was last changed, in milliseconds. */
  changed: number
  chats: ChatInfo[]
}

/** The songs this computer has, and which one is open. New songs go to one folder, like in other music software. */
export class Library {
  /** From before a song got another name. Pages can still send something with it. */
  private readonly former = new Map<string, Project>()

  private constructor(
    readonly songsDir: string,
    private readonly secret: Buffer,
    private readonly extra: Set<string>,
    private readonly projects: Set<Project>,
    public current: Project,
    readonly settings: SettingsFile,
  ) {}

  /** `folder` is what the user asked for. Without it, there is a blank song, and `sample` stays in the list. */
  static async open({ folder, sample, songsDir, settingsDir, settings = new SettingsFile(settingsDir) }: { folder?: string; sample: string; songsDir: string; settingsDir: string; settings?: SettingsFile }) {
    const project = folder ? await Project.open(folder) : await blankIn(songsDir).catch(async (e) => {
      // The desktop program has no sample. Opening it anyway would make a song inside the program's own folder.
      await stat(sample).catch(() => {
        throw e
      })
      return Project.open(sample)
    })
    const extra = new Set([path.resolve(sample), project.dir])
    const library = new Library(songsDir, await secretIn(settingsDir), extra, new Set([project]), project, settings)
    if (!folder && settings.now.startWith === 'last') await library.useLast(path.resolve(sample))
    return library
  }

  /**
   * What the page needs to change this one song. It is the same after a restart, so a page that
   * stayed open can go on saving, and it differs per song, so it never saves into another one.
   */
  tokenOf(project: Project) {
    return createHmac('sha256', this.secret).update(project.dir).digest('base64url')
  }

  byToken(isIt: (token: string) => boolean): Project | undefined {
    return [...this.projects].find((project) => isIt(this.tokenOf(project))) ?? [...this.former].find(([token]) => isIt(token))?.[1]
  }

  /** The one that was changed last comes first. */
  async list(): Promise<SongEntry[]> {
    const songs = await this.songs()
    songs.sort((a, b) => b.changed - a.changed)
    const dirs = songs.map(({ dir }) => dir)
    const names = dirs.map((dir) => path.basename(dir))
    const chats = await Promise.all(dirs.map((dir) => new Project(dir).chats()))
    return dirs.map((dir, i) => ({
      id: idOf(dir),
      name: names[i]!,
      open: dir === this.current.dir,
      changed: songs[i]!.changed,
      chats: chats[i]!,
      ...(songs[i]!.isMissing && { isMissing: true }),
      ...((songs[i]!.isMissing || names.indexOf(names[i]!) !== names.lastIndexOf(names[i]!)) && { place: path.dirname(dir) }),
    }))
  }

  /** The song that was changed last, if there is one with something in it. */
  private async useLast(sample: string) {
    const songs = (await this.songs()).filter(({ dir, isMissing }) => !isMissing && dir !== sample)
    for (const { dir } of songs.sort((a, b) => b.changed - a.changed)) {
      const project = await Project.open(dir).catch(() => null)
      if (project && !(await project.isBlank())) return this.use(project)
    }
  }

  async select(id: string) {
    const dir = (await this.songs()).find(({ dir }) => idOf(dir) === id)?.dir
    if (!dir) throw new Error(t('找不到这首歌的文件夹'))
    this.use(await Project.open(dir))
  }

  /** A blank one. The program starts with one that has no name yet, and the person can say where another one goes. */
  async create(wanted?: { name: string; folder: string }) {
    if (!wanted) return this.use(await blankIn(this.songsDir))
    const folder = path.resolve(wanted.folder)
    // The usual folder is made with the first song in it.
    if (folder === path.resolve(this.songsDir)) await mkdir(folder, { recursive: true })
    if (!path.isAbsolute(wanted.folder) || !(await stat(folder).catch(() => null))?.isDirectory()) throw new Error(t('找不到这个文件夹'))
    if (await stat(path.join(folder, 'song.json')).catch(() => null)) throw new Error(t('这个文件夹是一首歌，请选上一级'))
    const dir = await this.freeDir(wanted.name, folder)
    await mkdir(dir)
    this.use(await Project.open(dir))
    this.remember(dir)
    this.settings.change({ folder: this.isUsual(dir) ? undefined : folder })
  }

  /** Where the next new song goes. */
  get folder() {
    return this.settings.now.folder ?? path.resolve(this.songsDir)
  }

  /** Takes a song off the list whose folder is gone. */
  forget(id: string) {
    this.settings.change({ songs: this.elsewhere.filter((dir) => idOf(dir) !== id) })
  }

  /** Not the sample, and not a folder that was only opened. Other programs may count on their names. */
  canRename(project: Project) {
    return this.isUsual(project.dir) || this.elsewhere.includes(project.dir)
  }

  private isUsual(dir: string) {
    return path.dirname(dir) === path.resolve(this.songsDir)
  }

  private get elsewhere() {
    return this.settings.now.songs ?? []
  }

  /** The usual folder is looked through every time. Any other place has to be written down. */
  private remember(dir: string, former?: string) {
    if (this.isUsual(dir)) return
    this.settings.change({ songs: [...this.elsewhere.filter((other) => other !== former && other !== dir), dir] })
  }

  /** The song that is open gets another name. The page goes on with it. */
  async rename(project: Project, wanted: string) {
    if (!this.canRename(project)) throw new Error(t('这首歌不能改名，请用“另存为”'))
    const [before, dir] = [project.dir, await this.freeDir(wanted, path.dirname(project.dir))]
    this.former.set(this.tokenOf(project), project)
    this.extra.delete(project.dir)
    await project.moveTo(dir, (from, to) => patiently(() => rename(from, to))).finally(() => this.extra.add(project.dir))
    this.remember(project.dir, before)
  }

  /** Goes on with a copy. The old song stays as it is. */
  async saveAs(project: Project, wanted: string) {
    const dir = await this.freeDir(wanted, this.canRename(project) ? path.dirname(project.dir) : this.songsDir)
    await project.settled()
    await cp(project.dir, dir, { recursive: true, errorOnExist: true, force: false, filter: (file) => !file.endsWith('.tmp') })
    // On Windows a copy keeps the time of the original, but the list goes by the latest change.
    const now = new Date()
    await utimes(path.join(dir, 'song.json'), now, now)
    const copy = await Project.open(dir)
    // Two songs cannot go on with one conversation of Claude Code.
    for (const { id } of await copy.chats()) await copy.addToChat(id, [{ type: 'copied' }])
    this.use(copy)
    this.remember(dir)
  }

  /** When everything that pages have sent is on the disk. */
  async settled() {
    await Promise.all([...this.projects].map((project) => project.settled()))
  }

  private async freeDir(wanted: string, folder: string) {
    const name = wanted.trim().replace(/\s+/g, ' ')
    // The same letters as in file names of blocks, plus spaces: safe on every system.
    if (!isBlockId(name.replaceAll(' ', '-'))) throw new Error(t('歌名只能包含文字、数字、空格、- 和 _'))
    const dir = path.join(path.resolve(folder), name)
    await mkdir(folder, { recursive: true })
    if (await stat(dir).catch(() => null)) throw new Error(t('“{0}”已存在', name))
    return dir
  }

  private use(project: Project) {
    this.current = [...this.projects].find(({ dir }) => dir === project.dir) ?? project
    this.projects.add(this.current)
  }

  private async songs() {
    const names = await readdir(this.songsDir).catch(() => [])
    const all = [...new Set([...this.extra, ...this.elsewhere, ...names.map((name) => path.join(this.songsDir, name))])]
    const lost = (dir: string) => (this.elsewhere.includes(dir) ? [{ dir, changed: 0, isMissing: true }] : [])
    const found = await Promise.all(all.map((dir) => stat(path.join(dir, 'song.json')).then(({ mtimeMs }) => [{ dir, changed: mtimeMs, isMissing: false }], () => lost(dir))))
    return found.flat()
  }
}

/** One that is still blank from last time does, so that they do not pile up. */
async function blankIn(songsDir: string): Promise<Project> {
  for (let i = 1; ; i++) {
    const dir = path.join(path.resolve(songsDir), i === 1 ? t('未命名') : t('未命名 {0}', i))
    if (!(await stat(dir).catch(() => null))) {
      await mkdir(dir, { recursive: true })
      return Project.open(dir)
    }
    const old = await Project.open(dir).catch(() => null)
    if (await old?.isBlank()) return old!
  }
}

/** Windows refuses for a moment while another program looks into the folder. */
async function patiently(work: () => Promise<void>) {
  for (let wait = 50; ; wait *= 2) {
    try {
      return await work()
    } catch (e) {
      if (!['EPERM', 'EACCES', 'EBUSY'].includes((e as NodeJS.ErrnoException).code ?? '')) throw e
      if (wait > 2000) throw new Error(t('没有改名：文件夹被其他程序占用'))
      await setTimeout(wait)
    }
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
