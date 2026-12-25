declare module '@strudel/core' {
  export interface Hap {
    /** Where in the code it comes from, if the code was transpiled. */
    context?: { locations?: { start: number; end: number }[] }
    whole: { begin: { valueOf(): number }; end: { valueOf(): number } }
    duration: { valueOf(): number }
    value: Record<string, unknown>
    hasOnset(): boolean
    ensureObjectValue(): void
  }
  export class Pattern {
    queryArc(begin: number, end: number, controls?: object): Hap[]
    p(id: string | number): Pattern
  }
  export function stack(...patterns: Pattern[]): Pattern
  export function noteToMidi(note: string): number
  export function evalScope(...modules: unknown[]): Promise<unknown>
}
declare module '@strudel/mini' {
  import type { Pattern } from '@strudel/core'
  export function mini(text: string): Pattern
}
declare module '@strudel/tonal'
declare module '@strudel/transpiler' {
  export function evaluate(code: string): Promise<{ pattern: unknown }>
}
declare module 'superdough' {
  export function setAudioContext(context: BaseAudioContext): void
  export function initAudio(options: { maxPolyphony: number; disableWorklets?: boolean }): Promise<void>
  export function registerSynthSounds(): void
  export function registerWorklet(url: string): void
  export function registerZZFXSounds(): void
  export function samples(sounds: Record<string, string[]>, baseUrl: string): Promise<void>
  export function setLogger(log: (...args: unknown[]) => void): void
  export function getSound(name: string): unknown
  export function loadBuffer(url: string, context: BaseAudioContext, name: string, n: number): Promise<AudioBuffer>
  export function setSuperdoughAudioController(controller: object): void
  export function superdough(
    value: Record<string, unknown>,
    time: number,
    duration: number,
    cps: number,
    cycle: number,
  ): Promise<void>
  export function getSuperdoughAudioController(): {
    nodes: Record<string, { output: { gain: AudioParam } } | undefined>
  }
}
