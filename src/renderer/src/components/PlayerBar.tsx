import { useRef } from 'react'
import { api, fmtTime } from '../api'
import { usePlayer } from '../player'
import {
  IconMute,
  IconNext,
  IconPause,
  IconPlay,
  IconPrev,
  IconRepeat,
  IconRepeatOne,
  IconShuffle,
  IconVolume
} from '../icons'

function SeekBar({
  value,
  max,
  onChange
}: {
  value: number
  max: number
  onChange: (v: number) => void
}) {
  const ref = useRef<HTMLDivElement>(null)
  const pct = max > 0 ? Math.min(100, (value / max) * 100) : 0

  const handle = (clientX: number) => {
    const el = ref.current
    if (!el || max <= 0) return
    const rect = el.getBoundingClientRect()
    const ratio = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width))
    onChange(ratio * max)
  }

  return (
    <div
      className="seek"
      ref={ref}
      onMouseDown={(e) => {
        handle(e.clientX)
        const move = (ev: MouseEvent) => handle(ev.clientX)
        const up = () => {
          window.removeEventListener('mousemove', move)
          window.removeEventListener('mouseup', up)
        }
        window.addEventListener('mousemove', move)
        window.addEventListener('mouseup', up)
      }}
    >
      <div className="seek-track">
        <div className="seek-fill" style={{ width: pct + '%' }} />
        <div className="seek-knob" style={{ left: pct + '%' }} />
      </div>
    </div>
  )
}

export default function PlayerBar() {
  const {
    queue,
    index,
    playing,
    time,
    duration,
    volume,
    muted,
    mode,
    toggle,
    next,
    prev,
    seek,
    setVolume,
    toggleMute,
    cycleMode
  } = usePlayer()

  const track = queue[index]
  const volRef = useRef<HTMLDivElement>(null)
  const displayVol = muted ? 0 : volume

  const changeVolume = (clientX: number) => {
    const el = volRef.current
    if (!el) return
    const rect = el.getBoundingClientRect()
    setVolume(Math.max(0, Math.min(1, (clientX - rect.left) / rect.width)))
  }

  return (
    <footer className="player">
      <div className="np">
        {track ? (
          <>
            {track.hasCover ? (
              <img className="np-cover" src={api.coverUrl(track.id)} alt="" />
            ) : (
              <div className="np-cover placeholder">♪</div>
            )}
            <div className="np-info">
              <div className="np-title">{track.title}</div>
              <div className="np-artist">{track.artist}</div>
            </div>
          </>
        ) : (
          <>
            <div className="np-cover placeholder">♪</div>
            <div className="np-info">
              <div className="np-title" style={{ color: 'var(--muted)' }}>
                未在播放
              </div>
              <div className="np-artist">双击歌曲开始</div>
            </div>
          </>
        )}
      </div>

      <div className="player-center">
        <div className="controls">
          <button className="ctrl" onClick={prev} title="上一首">
            <IconPrev size={16} />
          </button>
          <button className="ctrl ctrl-play" onClick={toggle} title={playing ? '暂停' : '播放'}>
            {playing ? <IconPause size={15} /> : <IconPlay size={15} />}
          </button>
          <button className="ctrl" onClick={() => next(false)} title="下一首">
            <IconNext size={16} />
          </button>
          <button
            className={'ctrl mode-button mode-' + mode}
            onClick={cycleMode}
            title={{
              sequence: '顺序播放，不循环',
              'repeat-all': '列表循环',
              'repeat-one': '单曲循环',
              shuffle: '随机播放，本轮不重复'
            }[mode]}
            aria-label={{
              sequence: '顺序播放，不循环',
              'repeat-all': '列表循环',
              'repeat-one': '单曲循环',
              shuffle: '随机播放'
            }[mode]}
          >
            {mode === 'repeat-one' ? (
              <IconRepeatOne size={17} />
            ) : mode === 'shuffle' ? (
              <IconShuffle size={17} />
            ) : (
              <IconRepeat size={17} />
            )}
          </button>
        </div>
        <div className="progress-row">
          <span className="tstamp">{fmtTime(time)}</span>
          <SeekBar value={time} max={duration} onChange={seek} />
          <span className="tstamp">{fmtTime(duration)}</span>
        </div>
      </div>

      <div className="player-right">
        <button className="ctrl" onClick={toggleMute} title={muted ? '取消静音' : '静音'}>
          {muted || volume === 0 ? <IconMute size={15} /> : <IconVolume size={15} />}
        </button>
        <div
          className="vol"
          ref={volRef}
          onMouseDown={(e) => {
            changeVolume(e.clientX)
            const move = (ev: MouseEvent) => changeVolume(ev.clientX)
            const up = () => {
              window.removeEventListener('mousemove', move)
              window.removeEventListener('mouseup', up)
            }
            window.addEventListener('mousemove', move)
            window.addEventListener('mouseup', up)
          }}
        >
          <div className="vol-track">
            <div className="vol-fill" style={{ width: displayVol * 100 + '%' }} />
          </div>
        </div>
      </div>
    </footer>
  )
}
