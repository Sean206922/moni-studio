import type { Pass } from './player'

const CLICK_SECONDS = 0.04

/** Clicks on every beat, higher on the first one. They go past the mixer, so no export ever has them. */
export class Metronome {
  private clicks: { at: number; node: AudioScheduledSourceNode }[] = []
  /** Up to where the clicks are lined up already. */
  private until = 0
  isOn = false
  /** From 0 to 1. */
  volume = 0.5

  constructor(private readonly context: AudioContext) {}

  /** Lines up the clicks between now and `end`. */
  lineUp(passes: Pass[], secondsPerBeat: number, end: number) {
    if (!this.isOn) return
    const from = Math.max(this.until, this.context.currentTime)
    for (const pass of passes) {
      const last = Math.min(end, pass.at + pass.until - pass.from)
      for (let beat = Math.ceil((Math.max(from, pass.at) - pass.at + pass.from) / secondsPerBeat - 1e-6); ; beat++) {
        const at = pass.at + beat * secondsPerBeat - pass.from
        if (at >= last - 1e-6) break
        this.click(at, beat % 4 === 0)
      }
    }
    this.until = Math.max(this.until, end)
  }

  click(at: number, isFirst: boolean) {
    const node = new OscillatorNode(this.context, { frequency: isFirst ? 1760 : 1175 })
    const gain = new GainNode(this.context, { gain: 0 })
    // The ear hears steps of the square as even.
    gain.gain.setValueAtTime(Math.max(1e-4, 1.2 * this.volume ** 2), at).exponentialRampToValueAtTime(1e-4, at + CLICK_SECONDS)
    node.connect(gain).connect(this.context.destination)
    node.start(at)
    node.stop(at + CLICK_SECONDS)
    node.onended = () => gain.disconnect()
    this.clicks = [...this.clicks.filter((click) => click.at > this.context.currentTime), { at, node }]
  }

  /** Clicks for a number of beats before `end`, whether the metronome is on or not. */
  countIn(beats: number, secondsPerBeat: number, end: number) {
    for (let beat = 0; beat < beats; beat++) this.click(end - (beats - beat) * secondsPerBeat, beat % 4 === 0)
  }

  /** Takes back everything from `at` on. */
  silence(at = 0) {
    for (const click of this.clicks) if (click.at >= at) click.node.stop()
    this.clicks = this.clicks.filter((click) => click.at < at)
    this.until = Math.min(this.until, at)
  }
}
