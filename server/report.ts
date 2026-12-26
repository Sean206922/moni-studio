import { readFile } from 'node:fs/promises'
import { release } from 'node:os'
import type { AgentInfo } from '../shared/ai'

const CRASHES = 5

/** For whoever has to find out what is wrong. Nothing about songs, names or places. */
export async function report(version: string, agents: AgentInfo[], crashFile = process.env.MUSIC_IDE_CRASHES): Promise<string> {
  const crashes = crashFile ? (await readFile(crashFile, 'utf8').catch(() => '')).trim().split('\n').filter(Boolean).slice(-CRASHES) : []
  return [
    `music-ide ${version}${process.versions.electron ? ` (Electron ${process.versions.electron})` : ''}`,
    `${process.platform} ${release()} ${process.arch}`,
    ...agents.map(({ id, state, models }) => `${id}: ${state}, ${models.length} models`),
    `crashes: ${crashes.length > 0 ? crashes.join(' | ') : 'none'}`,
  ].join('\n')
}
