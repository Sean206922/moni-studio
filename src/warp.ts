import SignalsmithStretch from 'signalsmith-stretch'
import workletUrl from 'signalsmith-stretch?url'
import type { Warp } from '../shared/warp'

/** Seconds of silence in front. Without them, the attack of a sound that begins at once gets lost. */
const RUN_UP = 0.2

/** Makes a sound longer, shorter, higher or lower. The original stays as it is. */
export async function warp(sound: AudioBuffer, { speed, pitch, formant }: Warp): Promise<AudioBuffer> {
  SignalsmithStretch.moduleUrl = workletUrl
  const channels = sound.numberOfChannels
  const early = Math.round(RUN_UP * sound.sampleRate)
  const length = Math.max(1, Math.round(sound.length / speed))
  const context = new OfflineAudioContext(channels, early + length, sound.sampleRate)
  const node = await SignalsmithStretch(context, { numberOfInputs: 0, numberOfOutputs: 1, outputChannelCount: [channels] })
  await node.addBuffers(Array.from({ length: channels }, (_, c) => sound.getChannelData(c).slice()))
  await node.schedule({ active: true, input: (-early / sound.sampleRate) * speed, output: 0, rate: speed, semitones: pitch, formantCompensation: formant })
  node.connect(context.destination)
  const whole = await context.startRendering()
  const result = new AudioBuffer({ length, numberOfChannels: channels, sampleRate: sound.sampleRate })
  for (let c = 0; c < channels; c++) result.copyToChannel(whole.getChannelData(c).subarray(early), c)
  return result
}

