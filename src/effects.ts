import { numbersOn, type KnobName } from './knobs'
import type { Words } from '../shared/text'

/**
 * Effects on a whole track, and on the master. They run while the song plays and work on everything there,
 * imported audio included. Written as code like everything else: `track.hpf(200).room(0.3)`.
 */
export const NO_EFFECTS = 'track'
export const NO_MASTER_EFFECTS = 'master'
const EQ: KnobName[] = ['lpf', 'lpq', 'hpf', 'low', 'mid', 'midf', 'high']
const COMPRESSOR: KnobName[] = ['compressor', 'compressorRatio', 'compressorAttack', 'compressorRelease', 'postgain']
export const TRACK_KNOBS: KnobName[] = [...EQ, 'distort', ...COMPRESSOR, 'room', 'roomsize', 'delay', 'delaysync', 'delayfeedback']
export const MASTER_KNOBS: KnobName[] = [...EQ, 'distort', ...COMPRESSOR, 'limit']
export const TRACK_GROUPS: Words[] = ['滤波', '均衡', '失真', '压缩', '混响', '延迟']
export const MASTER_GROUPS: Words[] = ['滤波', '均衡', '失真', '压缩', '限制']

export type Effects = Partial<Record<KnobName, number>>

/** Throws what is wrong with the code. */
export const readEffects = (code: string, root = NO_EFFECTS): Effects => numbersOn(code, root, root === NO_EFFECTS ? TRACK_KNOBS : MASTER_KNOBS)

/** For playing: code that cannot be read, such as a slip in song.json, does nothing. */
export function effectsIn(code: string | undefined, root = NO_EFFECTS): Effects {
  try {
    return readEffects(code ?? root, root)
  } catch {
    return {}
  }
}
