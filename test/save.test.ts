import * as fs from 'node:fs/promises'
import { mkdtemp, readdir, readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { beforeEach, expect, it, vi } from 'vitest'
import { Project } from '../server/project'

vi.mock('node:fs/promises', async (original) => {
  const real = await original<typeof fs>()
  return { ...real, rename: vi.fn(real.rename) }
})
const rename = vi.mocked(fs.rename)
/** What Windows answers while another program has the file open. */
const inUse = async () => {
  throw Object.assign(new Error('EPERM: operation not permitted'), { code: 'EPERM' })
}

let project: Project
let blocks: string
beforeEach(async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'music-ide-save-'))
  blocks = path.join(dir, 'blocks')
  project = await Project.open(dir)
  await project.writeCode('beat', 'first')
})

it('waits for a file that another program is reading, and keeps the order of the writes', async () => {
  rename.mockImplementationOnce(inUse).mockImplementationOnce(inUse)
  await Promise.all([project.writeCode('beat', 'old'), project.writeCode('beat', 'new')])
  expect(await readFile(path.join(blocks, 'beat.js'), 'utf8')).toBe('new')
  expect(await readdir(blocks)).toEqual(['beat.js'])
})

it('says so when the file stays in use, leaves nothing behind, and can save again', async () => {
  const before = await readFile(path.join(blocks, 'beat.js'), 'utf8')
  const real = rename.getMockImplementation()!
  rename.mockImplementation(inUse)
  await expect(project.writeCode('beat', 'lost')).rejects.toThrow('没有保存 beat.js：文件一直被别的程序占用')
  rename.mockImplementation(real)
  expect(await readFile(path.join(blocks, 'beat.js'), 'utf8')).toBe(before)
  expect(await readdir(blocks)).toEqual(['beat.js'])
  await project.writeCode('beat', 'later')
  expect(await readFile(path.join(blocks, 'beat.js'), 'utf8')).toBe('later')
}, 10_000)
