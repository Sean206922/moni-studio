import { useEffect, useRef, type PointerEvent } from 'react'
import { blockIdOf, secondsPerBar, songBars, type Clip, type Song } from '../shared/song'
import type { Session, SessionState } from './session'
import { Waveform } from './Waveform'

const BAR = 56
const HEADS = 200

export function Timeline({ session, state }: { session: Session; state: SessionState }) {
  const { song } = state
  const bars = Math.max(32, Math.ceil(songBars(song)) + 8)
  const width = bars * BAR
  const playhead = useRef<HTMLDivElement>(null)

  useEffect(() => {
    let frame = requestAnimationFrame(function tick() {
      const at = (session.player.position / secondsPerBar(session.state.song.bpm)) * BAR
      playhead.current!.style.transform = `translateX(${at}px)`
      frame = requestAnimationFrame(tick)
    })
    return () => cancelAnimationFrame(frame)
  }, [session])

  const seek = (e: PointerEvent<HTMLElement>) => {
    const x = e.clientX - e.currentTarget.getBoundingClientRect().left
    session.seek((x / BAR) * secondsPerBar(song.bpm))
  }

  return (
    <main className="timeline" style={{ '--bar': `${BAR}px`, '--heads': `${HEADS}px` } as React.CSSProperties}>
      <div className="grid" style={{ width: HEADS + width }}>
        <div className="corner" />
        <div className="ruler" style={{ width }} onPointerDown={seek}>
          {Array.from({ length: bars }, (_, i) => (
            <span key={i} style={{ left: i * BAR }}>
              {i + 1}
            </span>
          ))}
        </div>
        {song.tracks.map((track, i) => (
          <div key={i} className={`track hue-${i % 6}`}>
            <TrackHead session={session} song={song} index={i} />
            <div className="lane" style={{ width }}>
              {track.clips.map((clip, j) => (
                <ClipView key={j} clip={clip} song={song} session={session} state={state} />
              ))}
            </div>
          </div>
        ))}
        <div className="playhead-area">
          <div ref={playhead} className="playhead" />
        </div>
      </div>
    </main>
  )
}

function ClipView(props: { clip: Clip; song: Song; session: Session; state: SessionState }) {
  const { clip, song, session, state } = props
  const id = blockIdOf(clip.src)!
  const block = state.blocks[id]!
  const label = { waiting: '等待渲染', rendering: '渲染中', failed: '有错误', ready: '' }[block.status]
  return (
    <button
      className={`clip ${block.status}`}
      aria-pressed={state.selected === id}
      style={{ left: (clip.startBar - 1) * BAR, width: clip.bars * BAR - 1 }}
      onClick={() => session.select(id)}
    >
      <span className="clip-name">
        {id}
        {label && <em>{label}</em>}
      </span>
      <Waveform
        sound={session.sounds.get(id)}
        repeats={clip.bars / song.blocks[id]!.bars}
        blockSeconds={song.blocks[id]!.bars * secondsPerBar(song.bpm)}
        width={clip.bars * BAR - 1}
      />
    </button>
  )
}

function TrackHead({ session, song, index }: { session: Session; song: Song; index: number }) {
  const track = song.tracks[index]!
  return (
    <div className="head">
      <span className="track-name">{track.name}</span>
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
