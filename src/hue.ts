import { HUES, type Clip, type Track } from '../shared/song'

export const trackHue = (track: Track | undefined, index: number) => `hue-${track?.color ?? index % HUES}`

/** A clip has the color of its track until it gets one of its own. */
export const clipHue = (clip: Clip, track: Track, index: number) => (clip.color === undefined ? trackHue(track, index) : `hue-${clip.color}`)
