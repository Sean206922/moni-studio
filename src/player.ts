import type { Song } from '../shared/song'
import { planCues, trackGains, type Cue } from './plan'

const FADE = 0.012
const LOOK_AHEAD = 0.06

interface Voice {
  block: string
  source: AudioBufferSourceNode
  gain: GainNode
  endsAt: number
}

/** Plays finished WAVs on a timeline. It never runs block code. */
export class Player {
  readonly context = new AudioContext({ sampleRate: 44100 })
  private strips: { gain: GainNode; pan: StereoPannerNode }[] = []
  private voices = new Set<Voice>()
  private startedAt = 0
  private from = 0
  playing = false

  constructor(
    private song: Song,
    private readonly sounds: ReadonlyMap<string, AudioBuffer>,
  ) {
    this.setSong(song)
  }

  /** Seconds into the song. */
  get position() {
    return this.playing ? Math.max(this.from, this.from + this.context.currentTime - this.startedAt) : this.from
  }

  setSong(song: Song) {
    this.song = song
    while (this.strips.length < song.tracks.length) {
      const gain = this.context.createGain()
      const pan = this.context.createStereoPanner()
      gain.connect(pan).connect(this.context.destination)
      this.strips.push({ gain, pan })
    }
    const now = this.context.currentTime
    for (const [i, level] of trackGains(song).entries()) {
      this.strips[i]!.gain.gain.setTargetAtTime(level, now, 0.01)
      this.strips[i]!.pan.pan.setTargetAtTime(song.tracks[i]!.pan, now, 0.01)
    }
  }

  async play() {
    if (this.playing) return
    this.playing = true
    await this.context.resume()
    if (this.playing) this.startAt(this.from)
  }

  pause() {
    if (!this.playing) return
    this.from = this.position
    this.playing = false
    this.silence(() => true)
  }

  seek(seconds: number) {
    this.from = Math.max(0, seconds)
    if (!this.playing) return
    this.silence(() => true)
    this.startAt(this.from)
  }

  /** Swaps in a block's new sound. If the song is running, it continues from the same spot. */
  replace(block: string) {
    if (!this.playing) return
    const at = this.context.currentTime + LOOK_AHEAD
    const position = this.from + at - this.startedAt
    this.silence((voice) => voice.block === block, at)
    this.cue(planCues(this.song, this.length, position).filter((c) => c.block === block), at)
  }

  private startAt(position: number) {
    this.startedAt = this.context.currentTime + LOOK_AHEAD
    this.cue(planCues(this.song, this.length, position), this.startedAt)
  }

  private length = (block: string) => this.sounds.get(block)?.duration

  private cue(cues: Cue[], base: number) {
    for (const { track, block, at, offset, length } of cues) {
      const source = new AudioBufferSourceNode(this.context, { buffer: this.sounds.get(block)! })
      const gain = this.context.createGain()
      const start = base + at
      const endsAt = start + (length ?? source.buffer!.duration - offset)
      // Starting mid-sound would click, and so would a hard cut.
      if (offset > 0) {
        gain.gain.setValueAtTime(0, start)
        gain.gain.linearRampToValueAtTime(1, start + FADE)
      }
      if (length !== undefined) {
        gain.gain.setValueAtTime(1, Math.max(start + (offset > 0 ? FADE : 0), endsAt - FADE))
        gain.gain.linearRampToValueAtTime(0, endsAt)
      }
      source.connect(gain).connect(this.strips[track]!.gain)
      source.start(start, offset)
      source.stop(endsAt)
      const voice = { block, source, gain, endsAt }
      this.voices.add(voice)
      source.onended = () => {
        gain.disconnect()
        this.voices.delete(voice)
      }
    }
  }

  private silence(which: (voice: Voice) => boolean, at = this.context.currentTime) {
    for (const voice of this.voices) {
      if (!which(voice) || voice.endsAt <= at) continue
      voice.gain.gain.cancelAndHoldAtTime(at)
      voice.gain.gain.linearRampToValueAtTime(0, at + FADE)
      voice.source.stop(at + FADE)
    }
  }
}
