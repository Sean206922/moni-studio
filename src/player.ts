import { secondsPerBar, type Song } from '../shared/song'
import { planCues, trackGains } from './plan'
import { effectsIn } from './trackEffects'
import { createStrip, FADE, startVoice, type Strip, type Voice } from './voices'

const LOOK_AHEAD = 0.06
/** How far ahead the passes of a loop are lined up. A page in the background gets one timer a second. */
const PASSES_AHEAD = 2

/** The part of the song that repeats, in bars, counted like a clip. */
export interface Range {
  startBar: number
  bars: number
}

/** A stretch of the song on the audio clock: `from` is heard at `at`, and at `until` the next one takes over. */
interface Pass {
  at: number
  from: number
  until: number
  /** What was over before this point belongs to an earlier pass. */
  since: number
}

/** Heard in place of the sound the song has for `src`, to compare versions. */
export interface StandIn {
  src: string
  sound: AudioBuffer
}

/** Plays finished WAVs on a timeline. It never runs block code. */
export class Player {
  readonly context = new AudioContext({ sampleRate: 44100 })
  private strips: Strip[] = []
  private voices = new Set<Voice>()
  private passes: Pass[] = []
  private paused = 0
  private loop: Range | null = null
  private timer?: ReturnType<typeof setInterval>
  private standIns = new Map<string, AudioBuffer>()
  playing = false

  constructor(
    private song: Song,
    private readonly sounds: ReadonlyMap<string, AudioBuffer>,
  ) {
    this.setSong(song)
  }

  /** Seconds into the song. */
  get position() {
    return this.playing ? this.positionAt(this.context.currentTime) : this.paused
  }

  /** Whether playback is on its way back to the start of the loop. */
  get looping() {
    return this.playing && this.passes.at(-1)!.until < Infinity
  }

  /** Follows an edit. A running song keeps going, and tracks that did not change are not touched. */
  setSong(song: Song) {
    const old = this.song
    if (song.bpm !== old.bpm) {
      this.pause()
      this.paused *= old.bpm / song.bpm
    }
    this.song = song
    while (this.strips.length < song.tracks.length) this.strips.push(createStrip(this.context))
    const now = this.context.currentTime
    for (const [i, level] of trackGains(song).entries()) {
      this.strips[i]!.gain.gain.setTargetAtTime(level, now, 0.01)
      this.strips[i]!.pan.pan.setTargetAtTime(song.tracks[i]!.pan, now, 0.01)
      this.strips[i]!.effects.set(effectsIn(song.tracks[i]!.fx), song.bpm)
    }
    const changed = (track: number) => song.tracks[track]?.clips !== old.tracks[track]?.clips
    if (song !== old) this.recue(({ track }) => changed(track))
  }

  async play() {
    if (this.playing) return
    this.playing = true
    this.startAt(this.paused)
    this.timer = setInterval(() => this.lineUp(), 250)
    await this.context.resume()
  }

  pause() {
    if (!this.playing) return
    this.paused = this.position
    this.playing = false
    clearInterval(this.timer)
    this.silence(() => true)
  }

  seek(seconds: number) {
    this.paused = Math.max(0, seconds)
    if (!this.playing) return
    this.silence(() => true)
    this.startAt(this.paused)
  }

  /** A running song goes on from where it is. Past the end of the loop it plays on to the end of the song. */
  setLoop(loop: Range | null) {
    this.loop = loop
    if (!this.playing) return
    const at = this.context.currentTime + LOOK_AHEAD
    const from = this.positionAt(at)
    this.silence(() => true, at)
    this.startAt(from, at)
  }

  /** Swaps in a new sound. If the song is running, it continues from the same spot. */
  replace(src: string) {
    this.recue((x) => x.src === src)
  }

  setStandIns(standIns: StandIn[]) {
    const srcs = new Set([...this.standIns.keys(), ...standIns.map(({ src }) => src)])
    this.standIns = new Map(standIns.map(({ src, sound }) => [src, sound]))
    if (srcs.size > 0) this.recue(({ src }) => srcs.has(src))
  }

  /** What `src` sounds like right now. */
  heard = (src: string) => this.standIns.get(src) ?? this.sounds.get(src)

  private positionAt(time: number) {
    const pass = this.passes.findLast(({ at }) => at <= time) ?? this.passes[0]!
    return pass.from + Math.max(0, time - pass.at)
  }

  private recue(which: (x: { track: number; src: string }) => boolean) {
    if (!this.playing) return
    const at = this.context.currentTime + LOOK_AHEAD
    this.silence(which, at)
    for (const pass of this.passes) this.cue(pass, which, at)
  }

  private startAt(position: number, at = this.context.currentTime + LOOK_AHEAD) {
    this.passes = []
    this.addPass(at, position, 0)
    this.lineUp()
  }

  private get loopSeconds() {
    const bar = secondsPerBar(this.song.bpm)
    return this.loop && { start: (this.loop.startBar - 1) * bar, end: (this.loop.startBar - 1 + this.loop.bars) * bar }
  }

  private addPass(at: number, from: number, since: number) {
    const end = this.loopSeconds?.end ?? Infinity
    const pass = { at, from, since, until: from < end - 1e-3 ? end : Infinity }
    this.passes.push(pass)
    this.cue(pass)
  }

  private lineUp() {
    const now = this.context.currentTime
    for (;;) {
      const { at, from, until } = this.passes.at(-1)!
      const next = at + until - from
      if (next > now + PASSES_AHEAD) break
      const { start } = this.loopSeconds!
      this.addPass(next, start, start)
    }
    while (this.passes[1] && this.passes[1].at <= now) this.passes.shift()
  }

  /** Starts what a pass has to play, from `time` on if that is in the middle of it. */
  private cue({ at, from, since, until }: Pass, which: (x: { track: number; src: string }) => boolean = () => true, time = at) {
    const late = Math.max(0, time - at)
    if (from + late >= until) return
    for (const cue of planCues(this.song, this.length, from + late, { since, until }).filter(which)) {
      const voice = startVoice(this.context, cue, this.heard(cue.src)!, this.strips[cue.track]!, at + late)
      this.voices.add(voice)
      voice.source.onended = () => {
        voice.gain.disconnect()
        this.voices.delete(voice)
      }
    }
  }

  private length = (src: string) => this.heard(src)?.duration

  private silence(which: (voice: Voice) => boolean, at = this.context.currentTime) {
    for (const voice of this.voices) {
      if (!which(voice) || voice.endsAt <= at) continue
      voice.gain.gain.cancelAndHoldAtTime(at)
      voice.gain.gain.linearRampToValueAtTime(0, at + FADE)
      voice.source.stop(at + FADE)
    }
  }
}
