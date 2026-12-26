import type { Chunk } from './recorder.worklet'
import workletUrl from './recorder.worklet.ts?worker&url'
import type { Sound } from './sound'
import { t } from '../shared/text'

const loaded = new WeakMap<BaseAudioContext, Promise<void>>()

/** What the browser says about an input that cannot be opened. */
const PROBLEMS: Record<string, string> = {
  NotAllowedError: t('浏览器未允许使用麦克风。在地址栏的网站设置中允许'),
  NotFoundError: t('找不到音频输入设备'),
  OverconstrainedError: t('找不到所选的输入设备。在音频设置中重新选择'),
  NotReadableError: t('输入设备被其他软件占用'),
}

/** An open microphone or audio interface. It listens until it is closed, and keeps what it hears only while recording. */
export class Input {
  private chunks: Chunk[] | null = null
  private loudest = 0
  private monitor: AudioNode | null = null

  private constructor(
    private readonly context: AudioContext,
    private readonly stream: MediaStream,
    private readonly source: MediaStreamAudioSourceNode,
    private readonly node: AudioWorkletNode,
  ) {
    node.port.onmessage = ({ data }: MessageEvent<Chunk>) => {
      this.chunks?.push(data)
      for (const side of [data.left, data.right]) for (const sample of side) this.loudest = Math.max(this.loudest, Math.abs(sample))
    }
  }

  static async open(context: AudioContext, device: string): Promise<Input> {
    if (!loaded.has(context)) loaded.set(context, context.audioWorklet.addModule(workletUrl))
    await loaded.get(context)
    // The browser is made for calls: left alone, it would treat an instrument as noise.
    const audio = { echoCancellation: false, noiseSuppression: false, autoGainControl: false, ...(device && { deviceId: { exact: device } }) }
    const stream = await navigator.mediaDevices.getUserMedia({ audio }).catch((e: Error) => {
      throw new Error(PROBLEMS[e.name] ?? t('无法打开输入设备：{0}', e.message))
    })
    await context.resume()
    const source = new MediaStreamAudioSourceNode(context, { mediaStream: stream })
    const node = new AudioWorkletNode(context, 'recorder', { numberOfOutputs: 0 })
    source.connect(node)
    return new Input(context, stream, source, node)
  }

  /** The name and id of every input. Names are only there once the user has allowed one. */
  static async devices(kind: 'audioinput' | 'audiooutput' = 'audioinput'): Promise<{ id: string; name: string }[]> {
    const all = await navigator.mediaDevices.enumerateDevices()
    // Without an id, the browser only says that there is something.
    return all.filter((d) => d.kind === kind && d.deviceId && d.deviceId !== 'default' && d.deviceId !== 'communications').map((d) => ({ id: d.deviceId, name: d.label }))
  }

  /** Seconds from a sound leaving the page to its coming back in, as far as the browser knows. */
  get latency() {
    const { latency = 0 } = this.stream.getAudioTracks()[0]!.getSettings() as MediaTrackSettings & { latency?: number }
    return (this.context.outputLatency || this.context.baseLatency || 0) + latency
  }

  /** The highest level since the last question. */
  peak() {
    const peak = this.loudest
    this.loudest = 0
    return peak
  }

  /** Sends the input on to be heard. */
  listen(to: AudioNode) {
    this.monitor = to
    this.source.connect(to)
  }

  onUnplugged(call: () => void) {
    this.stream.getAudioTracks()[0]!.onended = call
  }

  record() {
    this.chunks = []
  }

  /** What came in between two times of the context. Waits until all of it is there. */
  async take(from: number, to: number): Promise<Sound> {
    const { sampleRate } = this.context
    while (this.context.state === 'running' && this.context.currentTime < to + 0.1) await new Promise((done) => setTimeout(done, 20))
    const start = Math.round(from * sampleRate)
    const length = Math.max(0, Math.round(to * sampleRate) - start)
    const sound = { left: new Float32Array(length), right: new Float32Array(length) }
    for (const { frame, left, right } of this.chunks ?? []) {
      const at = frame - start
      const skip = Math.max(0, -at)
      const end = Math.min(left.length, length - at)
      if (end <= skip) continue
      sound.left.set(left.subarray(skip, end), at + skip)
      sound.right.set(right.subarray(skip, end), at + skip)
    }
    this.chunks = null
    return sound
  }

  close() {
    if (this.monitor) this.source.disconnect(this.monitor)
    this.source.disconnect(this.node)
    this.node.port.onmessage = null
    for (const track of this.stream.getTracks()) {
      track.onended = null
      track.stop()
    }
  }
}
