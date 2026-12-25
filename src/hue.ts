import { HUES, type Clip } from '../shared/song'

export const trackHue = (index: number) => `hue-${index % HUES}`

/** A clip has the color of its track until it gets one of its own. */
export const clipHue = (clip: Clip, track: number) => `hue-${clip.color ?? track % HUES}`
