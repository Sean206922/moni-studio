import type { RoomEvent } from '../room/protocol'
import { blockIdOf, secondsPerBar, type Song } from '../shared/song'
import { closest } from '../shared/warp'
import { Metronome } from './metronome'
import { Mixer, prepare } from './mixer'
import { planCues } from './plan'
import { Live } from './live'
import { FADE, silence, startVoice, type Voice } from './voices'

const LOOK_AHEAD = 0.06
/** How far ahead the passes of a loop are lined up. A page in the background gets one timer a second. */
const PASSES_AHEAD = 2
/** How long a block that is played live may ring out, in seconds. */
const LIVE_TAIL = 8

/** The part of the song that repeats, in bars, counted like a clip. */
export interface Range {
  startBar: number
  bars: number
}

/** A stretch of the song on the audio clock: `from` is heard at `at`, and at `until` the next one takes over. */
export interface Pass {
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
  /** On top of the gain of the clip. */
  gain: number
}

type Which = (x: { track: string; src: string }) => boolean

/** Plays finished WAVs on a timeline. It never runs block code. */
export class Player {
  readonly mixer: Mixer
  readonly live: Live
  private readonly metronome: Metronome
  private voices = new Set<Voice>()
  private passes: Pass[] = []
  private paused = 0
  private loop: Range | null = null
  private timer?: ReturnType<typeof setInterval>
  private standIns = new Map<string, StandIn>()
  /** A sound from the browser that is being listened to on its own. */
  private audition: { src: string; source: AudioBufferSourceNode } | null = null
  playing = false

  private constructor(
    readonly context: AudioContext,
    private song: Song,
    private readonly sounds: ReadonlyMap<string, AudioBuffer>,
  ) {
    this.mixer = new Mixer(context, true)
    this.live = new Live(context)
    this.metronome = new Metronome(context)
    this.setSong(song)
    // The sound device was taken away or failed. Without this the page would show a song that runs and is not heard.
    context.addEventListener('error', () => {
      this.pause()
      this.onLost()
    })
  }

  /** Called when the sound device fails. The song is paused by then. */
  onLost = () => {}

  /** A larger buffer reacts later, and does not crackle on a busy computer. */
  static async create(song: Song, sounds: ReadonlyMap<string, AudioBuffer>, latencyHint: AudioContextLatencyCategory) {
    const context = new AudioContext({ sampleRate: 44100, latencyHint })
    await prepare(context)
    return new Player(context, song, sounds)
  }

  /** Empty for the one that the system uses. */
  async setOutput(id: string) {
    await (this.context as AudioContext & { setSinkId: (id: string) => Promise<void> }).setSinkId(id)
  }

  /** Seconds into the song. */
  get position() {
    return this.playing ? this.positionAt(this.context.currentTime) : this.paused
  }

  /** When the song began to run the way it does now, on the clock of the context, and from where. */
  get since(): { at: number; from: number } {
    const { at, from } = this.passes[0]!
    return { at, from }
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
    this.mixer.set(song)
    this.ride()
    const clipsOf = ({ tracks }: Song, id: string) => tracks.find((t) => t.id === id)?.clips
    if (song !== old) this.recue(({ track }) => clipsOf(song, track) !== clipsOf(old, track))
  }

  /** After as many bars of clicks as `countIn` says. */
  async play(countIn = 0) {
    if (this.playing) return
    this.stopAudition()
    this.playing = true
    const bar = secondsPerBar(this.song.bpm)
    const at = this.context.currentTime + LOOK_AHEAD + countIn * bar
    this.metronome.countIn(countIn * 4, bar / 4, at)
    this.startAt(this.paused, at)
    this.timer = setInterval(() => this.lineUp(), 250)
    await this.context.resume()
  }

  pause() {
    if (!this.playing) return
    this.paused = this.position
    this.playing = false
    clearInterval(this.timer)
    this.silence(() => true)
    this.mixer.letGo(this.context.currentTime + FADE)
    this.metronome.silence()
  }

  seek(seconds: number) {
    this.paused = Math.max(0, seconds)
    if (!this.playing) return
    this.silence(() => true)
    this.metronome.silence()
    this.startAt(this.paused)
  }

  /** A running song goes on from where it is. Past the end of the loop it plays on to the end of the song. */
  setLoop(loop: Range | null) {
    this.loop = loop
    if (!this.playing) return
    const at = this.context.currentTime + LOOK_AHEAD
    const from = this.positionAt(at)
    this.silence(() => true, at)
    this.metronome.silence(at)
    this.startAt(from, at)
  }

  setMetronome(isOn: boolean) {
    this.metronome.isOn = isOn
    this.metronome.silence()
    if (this.playing) this.lineUp()
  }

  /** One click lets the person hear how loud that is, unless the song has them already. */
  setClickVolume(volume: number, isHeard = true) {
    this.metronome.volume = volume
    if (!isHeard || (this.playing && this.metronome.isOn)) return
    this.metronome.silence()
    void this.context.resume()
    this.metronome.click(this.context.currentTime + LOOK_AHEAD, true)
  }

  /** A short tone on the left and one on the right, to find out whether and where anything is heard. */
  async test() {
    await this.context.resume()
    for (const [i, pan] of [-1, 1].entries()) {
      const at = this.context.currentTime + LOOK_AHEAD + i * 0.6
      const tone = new OscillatorNode(this.context, { frequency: 440 })
      const gain = new GainNode(this.context, { gain: 0 })
      gain.gain.setValueAtTime(0, at).linearRampToValueAtTime(0.2, at + 0.02).setValueAtTime(0.2, at + 0.4).linearRampToValueAtTime(0, at + 0.45)
      tone.connect(gain).connect(new StereoPannerNode(this.context, { pan })).connect(this.context.destination)
      tone.start(at)
      tone.stop(at + 0.5)
      tone.onended = () => gain.disconnect()
    }
  }

  /** Swaps in a new sound. If the song is running, it continues from the same spot. */
  replace(src: string) {
    this.live.drop(src)
    this.recue((x) => x.src === src)
  }

  /** From now on the block is played note by note, until its finished sound comes. */
  playLive(src: string, events: RoomEvent[]) {
    const isNew = !this.live.has(src)
    this.live.set(src, events)
    if (isNew) this.recue((x) => x.src === src)
  }

  private isLive = (src: string) => this.live.has(src) && !this.standIns.has(src)

  setStandIns(standIns: StandIn[]) {
    const srcs = new Set([...this.standIns.keys(), ...standIns.map(({ src }) => src)])
    this.standIns = new Map(standIns.map((standIn) => [standIn.src, standIn]))
    if (srcs.size > 0) this.recue(({ src }) => srcs.has(src))
  }

  /** What `src` sounds like right now. */
  heard = (src: string) => this.standIns.get(src)?.sound ?? this.sounds.get(src) ?? closest(this.sounds, src)

  /** A short tone, to hear which note it is. */
  async tone(midi: number) {
    const [at, end] = [this.context.currentTime, this.context.currentTime + 0.35]
    const source = new OscillatorNode(this.context, { type: 'triangle', frequency: 440 * 2 ** ((midi - 69) / 12) })
    const level = new GainNode(this.context, { gain: 0 })
    level.gain.setValueAtTime(0, at)
    level.gain.linearRampToValueAtTime(0.3, at + 0.005)
    level.gain.exponentialRampToValueAtTime(0.001, end)
    source.connect(level).connect(this.context.destination)
    source.onended = () => level.disconnect()
    source.start(at)
    source.stop(end)
    await this.context.resume()
  }

  /** Plays one sound past the mixer, beside the song or without it. Calls back when it is over. */
  async listen(src: string, onEnd: () => void, buffer = this.heard(src)) {
    this.stopAudition()
    if (!buffer) return onEnd()
    const source = new AudioBufferSourceNode(this.context, { buffer })
    source.connect(this.context.destination)
    source.onended = () => {
      source.disconnect()
      if (this.audition?.source === source) this.audition = null
      onEnd()
    }
    this.audition = { src, source }
    source.start()
    await this.context.resume()
  }

  stopAudition() {
    this.audition?.source.stop()
  }

  private positionAt(time: number) {
    const pass = this.passes.findLast(({ at }) => at <= time) ?? this.passes[0]!
    return pass.from + Math.max(0, time - pass.at)
  }

  private recue(which: Which) {
    if (!this.playing) return
    const at = this.context.currentTime + LOOK_AHEAD
    this.silence(which, at)
    for (const pass of this.passes) this.cue(pass, which, at)
  }

  /** The mixer has new settings: the automation goes on from where the song is. */
  private ride() {
    if (!this.playing) return
    const now = this.context.currentTime + LOOK_AHEAD
    for (const { at, from, until } of this.passes) {
      const late = Math.max(0, now - at)
      if (from + late < until) this.mixer.automate(this.song, { at: at + late, from: from + late, until })
    }
  }

  private startAt(position: number, at = this.context.currentTime + LOOK_AHEAD) {
    this.passes = []
    this.mixer.letGo(at)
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
    this.mixer.automate(this.song, pass)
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
    this.metronome.lineUp(this.passes, secondsPerBar(this.song.bpm) / 4, now + PASSES_AHEAD)
  }

  /** Starts what a pass has to play, from `time` on if that is in the middle of it. */
  private cue({ at, from, since, until }: Pass, which: Which = () => true, time = at) {
    const late = Math.max(0, time - at)
    if (from + late >= until) return
    for (const cue of planCues(this.song, this.length, from + late, { since, until })) {
      const track = this.song.tracks[cue.track]!.id
      if (!which({ track, src: cue.src })) continue
      const isLive = this.isLive(cue.src) && cue.reverse === undefined
      const sound = isLive ? silence(this.context, this.length(cue.src)!) : this.heard(cue.src)
      if (!sound) continue
      const gain = (cue.gain ?? 1) * (this.standIns.get(cue.src)?.gain ?? 1)
      const voice = startVoice(this.context, { ...cue, gain }, sound, track, this.mixer.input(track), at + late)
      this.voices.add(voice)
      if (isLive) this.live.perform(voice, cue.src, voice.startsAt - cue.offset, secondsPerBar(this.song.bpm))
      voice.source.onended = () => {
        if (isLive) this.live.end(voice)
        voice.end.disconnect()
        this.voices.delete(voice)
      }
    }
  }

  private length = (src: string) => {
    const id = blockIdOf(src)
    if (id === null || !this.isLive(src)) return this.heard(src)?.duration
    return this.song.blocks[id]!.bars * secondsPerBar(this.song.bpm) + LIVE_TAIL
  }

  private silence(which: Which, at = this.context.currentTime) {
    for (const voice of this.voices) {
      if (!which(voice) || voice.endsAt <= at) continue
      voice.gain.gain.cancelAndHoldAtTime(at)
      voice.gain.gain.linearRampToValueAtTime(0, at + FADE)
      voice.source.stop(at + FADE)
    }
  }
}
