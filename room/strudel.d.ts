declare module '@strudel/core' {
  export interface Hap {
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
  export function evalScope(...modules: unknown[]): Promise<unknown>
}
declare module '@strudel/mini'
declare module '@strudel/tonal'
declare module '@strudel/transpiler' {
  export function evaluate(code: string): Promise<{ pattern: unknown }>
}
declare module 'superdough' {
  export function setAudioContext(context: BaseAudioContext): void
  export function initAudio(options: { maxPolyphony: number }): Promise<void>
  export function registerSynthSounds(): void
  export function registerWorklet(url: string): void
  export function registerZZFXSounds(): void
  export function setLogger(log: (...args: unknown[]) => void): void
  export function getSound(name: string): unknown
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
