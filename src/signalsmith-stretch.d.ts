declare module 'signalsmith-stretch' {
  interface StretchNode extends AudioWorkletNode {
    addBuffers(channels: Float32Array[]): Promise<number>
    schedule(change: { active?: boolean; input?: number; output?: number; rate?: number; semitones?: number; formantCompensation?: boolean }): Promise<unknown>
  }
  const create: {
    (context: BaseAudioContext, options?: AudioWorkletNodeOptions): Promise<StretchNode>
    /** Where the audio thread loads its part from. */
    moduleUrl?: string
  }
  export default create
}
