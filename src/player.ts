import type { Song } from '../shared/song'
import { planCues, trackGains, type Cue } from './plan'
import { createStrip, FADE, startVoice, type Strip, type Voice } from './voices'

const LOOK_AHEAD = 0.06

/** Heard in place of the sound the song has for `src`, to compare versions. */
interface StandIn {
  src: string
  sound: AudioBuffer
}

/** Plays finished WAVs on a timeline. It never runs block code. */
export class Player {
  readonly context = new AudioContext({ sampleRate: 44100 })
  private strips: Strip[] = []
  private voices = new Set<Voice>()
  private startedAt = 0
  private from = 0
  private standIn: StandIn | null = null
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

  /** Follows an edit. A running song keeps going, and tracks that did not change are not touched. */
  setSong(song: Song) {
    const old = this.song
    if (song.bpm !== old.bpm) {
      this.pause()
      this.from *= old.bpm / song.bpm
    }
    this.song = song
    while (this.strips.length < song.tracks.length) this.strips.push(createStrip(this.context))
    const now = this.context.currentTime
    for (const [i, level] of trackGains(song).entries()) {
      this.strips[i]!.gain.gain.setTargetAtTime(level, now, 0.01)
      this.strips[i]!.pan.pan.setTargetAtTime(song.tracks[i]!.pan, now, 0.01)
    }
    const changed = (track: number) => song.tracks[track]?.clips !== old.tracks[track]?.clips
    if (song !== old) this.recue(({ track }) => changed(track))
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

  /** Swaps in a new sound. If the song is running, it continues from the same spot. */
  replace(src: string) {
    this.recue((x) => x.src === src)
  }

  setStandIn(standIn: StandIn | null) {
    const src = standIn?.src ?? this.standIn?.src
    this.standIn = standIn
    if (src) this.replace(src)
  }

  /** What `src` sounds like right now. */
  heard = (src: string) => (this.standIn?.src === src ? this.standIn.sound : this.sounds.get(src))

  private recue(which: (x: { track: number; src: string }) => boolean) {
    if (!this.playing) return
    const at = this.context.currentTime + LOOK_AHEAD
    this.silence(which, at)
    this.cue(planCues(this.song, this.length, this.from + at - this.startedAt).filter(which), at)
  }

  private startAt(position: number) {
    this.startedAt = this.context.currentTime + LOOK_AHEAD
    this.cue(planCues(this.song, this.length, position), this.startedAt)
  }

  private length = (src: string) => this.heard(src)?.duration

  private cue(cues: Cue[], base: number) {
    for (const cue of cues) {
      const voice = startVoice(this.context, cue, this.heard(cue.src)!, this.strips[cue.track]!, base)
      this.voices.add(voice)
      voice.source.onended = () => {
        voice.gain.disconnect()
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
