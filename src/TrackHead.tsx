import type { Song } from '../shared/song'
import type { Session } from './session'

export function TrackHead({ session, song, index }: { session: Session; song: Song; index: number }) {
  const track = song.tracks[index]!
  return (
    <div className="head">
      <div className="head-top">
        <input
          className="track-name"
          aria-label="轨道名字"
          value={track.name}
          onChange={(e) => session.changeTrack(index, { name: e.target.value })}
          onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
        />
        {track.clips.length === 0 && (
          <button className="toggle" title="删除空轨道" aria-label={`删除轨道 ${track.name}`} onClick={() => session.removeTrack(index)}>
            ✕
          </button>
        )}
        <button
          className="toggle mute"
          aria-pressed={track.mute}
          title="静音"
          aria-label={`${track.name}：静音`}
          onClick={() => session.changeTrack(index, { mute: !track.mute })}
        >
          M
        </button>
        <button
          className="toggle solo"
          aria-pressed={track.solo}
          title="独奏"
          aria-label={`${track.name}：独奏`}
          onClick={() => session.changeTrack(index, { solo: !track.solo })}
        >
          S
        </button>
      </div>
      <label>
        音量
        <input
          type="range"
          min={0}
          max={1.5}
          step={0.01}
          value={track.volume}
          onChange={(e) => session.changeTrack(index, { volume: Number(e.target.value) })}
        />
      </label>
      <label>
        左右
        <input
          type="range"
          min={-1}
          max={1}
          step={0.05}
          value={track.pan}
          onChange={(e) => session.changeTrack(index, { pan: Number(e.target.value) })}
        />
      </label>
    </div>
  )
}
