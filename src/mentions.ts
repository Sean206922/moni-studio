import { audioNameOf, blockIdOf } from '../shared/song'
import { clipHue, trackHue } from './hue'
import type { Session } from './session'
import { t } from '../shared/text'

/** More than this, and one tag stands for all of them. */
const MOST_TAGS = 5

export interface Tag {
  key: string
  label: string
  hue?: string
  /** Takes it out of the selection. */
  remove: () => void
}

/** The selection in words. There is nothing here that the timeline does not show as well. */
export function tagsOf(session: Session): Tag[] {
  const { song, picked, spot, effects, track: index } = session.state
  const clear = () => session.clearSelection()
  const track = song.tracks[index]
  if (picked.length === 0) {
    if (effects === 'track' && track) return [{ key: track.id, label: track.name, hue: trackHue(track, index), remove: clear }]
    if (!spot || !track) return []
    return [{ key: 'place', label: session.target.title, hue: trackHue(track, index), remove: clear }]
  }
  const without = (ids: string[]) => () => {
    const left = session.state.picked.filter((id) => !ids.includes(id))
    if (left.length > 0) session.pick(left)
    else session.clearSelection()
  }
  const tags: Tag[] = []
  const seen = new Set<string>()
  for (const [i, { id, name, clips, ...rest }] of song.tracks.entries()) {
    const mine = clips.filter((clip) => picked.includes(clip.id))
    if (mine.length === clips.length && new Set(mine.map(({ src }) => src)).size > 1) {
      tags.push({ key: id, label: name, hue: trackHue({ id, name, clips, ...rest }, i), remove: without(mine.map((clip) => clip.id)) })
      continue
    }
    for (const clip of mine) {
      if (seen.has(clip.src)) continue
      seen.add(clip.src)
      const same = session.pickedClips.filter(({ src }) => src === clip.src).map((c) => c.id)
      tags.push({ key: clip.src, label: blockIdOf(clip.src) ?? audioNameOf(clip.src)!, hue: clipHue(clip, song.tracks[i]!, i), remove: without(same) })
    }
  }
  return tags.length > MOST_TAGS ? [{ key: 'many', label: t('{0} 个片段', picked.length), remove: clear }] : tags
}

export interface Mentionable {
  key: string
  label: string
  kind: string
  hue: string
  /** Adds it to the selection. */
  add: () => void
}

/** What can stand behind an @: tracks first, then the code and the audio in them. */
export function mentionables(session: Session): Mentionable[] {
  const { song } = session.state
  const pick = (ids: string[]) => session.pick([...new Set([...session.state.picked, ...ids])])
  const tracks = song.tracks.map((track, i) => ({
    key: track.id,
    label: track.name,
    kind: t('轨道'),
    hue: trackHue(track, i),
    add: () => (track.clips.length > 0 ? pick(track.clips.map((clip) => clip.id)) : session.selectTrack(i)),
  }))
  const sources = new Map<string, Mentionable>()
  for (const [i, track] of song.tracks.entries())
    for (const clip of track.clips) {
      if (sources.has(clip.src)) continue
      const id = blockIdOf(clip.src)
      sources.set(clip.src, {
        key: clip.src,
        label: id ?? audioNameOf(clip.src)!,
        kind: id ? t('代码块') : t('音频'),
        hue: clipHue(clip, track, i),
        add: () => pick(session.state.song.tracks.flatMap((t) => t.clips.filter(({ src }) => src === clip.src).map((c) => c.id))),
      })
    }
  return [...tracks, ...sources.values()]
}
