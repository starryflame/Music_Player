import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import WaveSurfer from 'wavesurfer.js'
import RegionsPlugin from 'wavesurfer.js/dist/plugins/regions.esm.js'
import { api, fmtTime, fmtTimeMs } from '../api'
import { pushToast, useLib } from '../store'
import type { Job, Segment, Track } from '../types'
import { IconPause, IconPlay, IconScissors, IconSearch, IconTrash, IconX } from '../icons'

interface Prepared {
  track: Track
  duration: number
  hasVideo: boolean
  transcoded: boolean
  url: string
}

function TimeInput({ value, onCommit }: { value: number; onCommit: (v: number) => void }) {
  const [text, setText] = useState(value.toFixed(2))
  useEffect(() => setText(value.toFixed(2)), [value])
  return (
    <input
      className="mini-input"
      value={text}
      onChange={(e) => setText(e.target.value)}
      onBlur={() => {
        const v = parseFloat(text)
        if (Number.isFinite(v) && v >= 0) onCommit(v)
        else setText(value.toFixed(2))
      }}
      onKeyDown={(e) => {
        if (e.key === 'Enter') (e.target as HTMLInputElement).blur()
      }}
      spellCheck={false}
    />
  )
}

export default function EditorView() {
  const tracks = useLib((s) => s.tracks)
  const view = useLib((s) => s.view)
  const initialTrackId = view.type === 'editor' ? view.trackId : undefined

  const [prepared, setPrepared] = useState<Prepared | null>(null)
  const [segments, setSegments] = useState<Segment[]>([])
  const [loading, setLoading] = useState(false)
  const [playing, setPlaying] = useState(false)
  const [previewIndex, setPreviewIndex] = useState(-1)
  const [picker, setPicker] = useState('')
  const [format, setFormat] = useState('mp3')
  const [fadeIn, setFadeIn] = useState(0)
  const [fadeOut, setFadeOut] = useState(0)
  const [crossfade, setCrossfade] = useState(0)
  const [outputName, setOutputName] = useState('')
  const [job, setJob] = useState<Job | null>(null)
  const [outputPath, setOutputPath] = useState('')

  const containerRef = useRef<HTMLDivElement>(null)
  const wsRef = useRef<WaveSurfer | null>(null)
  const regionsRef = useRef<RegionsPlugin | null>(null)
  const syncingRef = useRef(false)
  const pollRef = useRef<number | null>(null)
  const previewRef = useRef<{ list: Segment[]; index: number } | null>(null)

  const load = useCallback(
    async (trackId: string) => {
      setLoading(true)
      setSegments([])
      setOutputPath('')
      setJob(null)
      try {
        const info = await api.prepare(trackId)
        setPrepared(info)
        setOutputName(`${info.track.title} - 剪辑`)
      } catch (e) {
        pushToast(e instanceof Error ? e.message : String(e), 'error')
      } finally {
        setLoading(false)
      }
    },
    []
  )

  useEffect(() => {
    if (initialTrackId && !prepared) void load(initialTrackId)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialTrackId])

  // 创建 / 重建波形
  useEffect(() => {
    if (!prepared || !containerRef.current) return
    const colors = {
      waveColor: '#3a3a52',
      progressColor: '#7c8cff',
      cursorColor: '#e8e8f0'
    }
    const ws = WaveSurfer.create({
      container: containerRef.current,
      url: api.absolute(prepared.url),
      height: 132,
      barWidth: 2,
      barGap: 1,
      barRadius: 2,
      normalize: true,
      ...colors
    })
    const regions = ws.registerPlugin(RegionsPlugin.create())
    regions.enableDragSelection({ color: 'rgba(124,140,255,0.18)' })
    regions.on('region-created', (region) => {
      // 程序化 addRegion 也会触发该事件，避免与状态同步互相触发
      if (syncingRef.current) return
      const start = region.start
      const end = region.end
      region.remove()
      if (end - start < 0.05) return
      setSegments((prev) =>
        [...prev, { id: Math.random().toString(36).slice(2), start, end }].sort((a, b) => a.start - b.start)
      )
    })
    ws.on('play', () => setPlaying(true))
    ws.on('pause', () => setPlaying(false))
    ws.on('finish', () => setPlaying(false))
    ws.on('timeupdate', (t) => {
      const pv = previewRef.current
      if (!pv) return
      const seg = pv.list[pv.index]
      if (!seg) return
      if (t >= seg.end - 0.02) {
        const nextIdx = pv.index + 1
        if (nextIdx < pv.list.length) {
          pv.index = nextIdx
          setPreviewIndex(nextIdx)
          ws.setTime(pv.list[nextIdx].start)
        } else {
          previewRef.current = null
          setPreviewIndex(-1)
          ws.pause()
        }
      }
    })

    wsRef.current = ws
    regionsRef.current = regions
    return () => {
      previewRef.current = null
      ws.destroy()
      wsRef.current = null
      regionsRef.current = null
    }
  }, [prepared])

  // 片段变化时重绘区域
  useEffect(() => {
    const regions = regionsRef.current
    if (!regions) return
    syncingRef.current = true
    regions.clearRegions()
    segments.forEach((seg, i) => {
      regions.addRegion({
        id: seg.id,
        start: seg.start,
        end: seg.end,
        color: i === previewIndex ? 'rgba(124,140,255,0.34)' : 'rgba(124,140,255,0.2)',
        drag: false,
        resize: false
      })
    })
    syncingRef.current = false
  }, [segments, previewIndex])

  useEffect(() => {
    return () => {
      if (pollRef.current) window.clearInterval(pollRef.current)
    }
  }, [])

  const filteredTracks = useMemo(() => {
    const q = picker.trim().toLowerCase()
    if (!q) return tracks.slice(0, 200)
    return tracks
      .filter(
        (t) =>
          t.title.toLowerCase().includes(q) ||
          t.artist.toLowerCase().includes(q) ||
          t.filename.toLowerCase().includes(q)
      )
      .slice(0, 200)
  }, [tracks, picker])

  const totalLen = segments.reduce((s, seg) => s + Math.max(0, seg.end - seg.start), 0)
  const sourceDuration = prepared?.duration ?? 0

  const togglePlay = () => {
    const ws = wsRef.current
    if (!ws) return
    previewRef.current = null
    setPreviewIndex(-1)
    void ws.playPause()
  }

  const previewSegments = () => {
    const ws = wsRef.current
    if (!ws || !segments.length) return
    const list = segments.slice().sort((a, b) => a.start - b.start)
    previewRef.current = { list, index: 0 }
    setPreviewIndex(0)
    ws.setTime(list[0].start)
    void ws.play()
  }

  const stopAll = () => {
    const ws = wsRef.current
    if (!ws) return
    previewRef.current = null
    setPreviewIndex(-1)
    ws.pause()
  }

  const addSegmentAt = (start: number, end: number) => {
    setSegments((prev) =>
      [...prev, { id: Math.random().toString(36).slice(2), start, end }].sort((a, b) => a.start - b.start)
    )
  }

  const updateSegment = (id: string, patch: Partial<Segment>) => {
    setSegments((prev) =>
      prev
        .map((s) => {
          if (s.id !== id) return s
          const next = { ...s, ...patch }
          next.start = Math.max(0, Math.min(next.start, sourceDuration))
          next.end = Math.max(next.start + 0.02, Math.min(next.end, sourceDuration))
          return next
        })
        .sort((a, b) => a.start - b.start)
    )
  }

  const startExport = async (extractOnly = false) => {
    if (!prepared) return
    try {
      const payload = extractOnly
        ? api.extract({ trackId: prepared.track.id, format, outputName: outputName || `${prepared.track.title} - 音轨` })
        : api.render({
            trackId: prepared.track.id,
            segments: segments.map((s) => ({ start: s.start, end: s.end })),
            format,
            fadeIn,
            fadeOut,
            crossfade,
            outputName
          })
      if (!segments.length && !extractOnly) {
        pushToast('请先在波形上拖动选择要保留的片段', 'error')
        return
      }
      const { jobId, outputPath: path } = await payload
      setOutputPath(path)
      setJob({ id: jobId, type: 'render', status: 'running', progress: 0, message: '排队中…' })
      if (pollRef.current) window.clearInterval(pollRef.current)
      pollRef.current = window.setInterval(async () => {
        try {
          const current = await api.job(jobId)
          setJob(current)
          if (current.status !== 'running') {
            if (pollRef.current) window.clearInterval(pollRef.current)
            pollRef.current = null
            if (current.status === 'done') pushToast('导出完成', 'success')
            else pushToast(current.error || '导出失败', 'error')
          }
        } catch {
          /* ignore */
        }
      }, 500)
    } catch (e) {
      pushToast(e instanceof Error ? e.message : String(e), 'error')
    }
  }

  const exporting = job?.status === 'running'
  const done = job?.status === 'done'

  return (
    <div className="editor">
      <div className="editor-head">
        <IconScissors size={17} style={{ color: 'var(--accent)' }} />
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ fontSize: 14, fontWeight: 500 }}>
            {prepared ? prepared.track.title : '音频剪辑台'}
          </div>
          <div style={{ fontSize: 11.5, color: 'var(--muted)', marginTop: 3 }}>
            {prepared
              ? `${prepared.track.artist} · 时长 ${fmtTime(prepared.duration)}`
              : '在右侧选择一首歌或视频，然后在波形上拖选要保留的片段'}
          </div>
        </div>
        {prepared?.hasVideo && <span className="badge">视频 · 已抽取音轨</span>}
        {prepared?.transcoded && !prepared.hasVideo && <span className="badge">已转码预览</span>}
        {prepared && (
          <button className="btn" onClick={stopAll} disabled={!playing}>
            <IconX size={12} /> 停止
          </button>
        )}
      </div>

      <div className="editor-body">
        <div className="editor-left">
          <div className="wave-wrap">
            {prepared ? (
              <div ref={containerRef} />
            ) : (
              <div className="wave-empty">
                {loading ? (
                  <>
                    <div className="spinner" />
                    <div>正在准备音频…</div>
                  </>
                ) : (
                  <>
                    <div>还没有选择音源</div>
                    <div>从右侧列表挑一首歌，或从曲库点歌曲的剪辑按钮</div>
                  </>
                )}
              </div>
            )}
          </div>

          {prepared && (
            <>
              <div className="wave-timebar">
                <span>0:00</span>
                <span>{fmtTime(prepared.duration)}</span>
              </div>

              <div className="editor-toolbar">
                <button className="btn" onClick={togglePlay}>
                  {playing ? <IconPause size={12} /> : <IconPlay size={12} />}
                  {playing ? '暂停' : '播放'}
                </button>
                <button className="btn" onClick={previewSegments} disabled={!segments.length}>
                  试听选中片段
                </button>
                <button
                  className="btn"
                  onClick={() => addSegmentAt(0, Math.min(30, prepared.duration))}
                  title="添加一个从 0:00 开始的 30 秒片段"
                >
                  + 加片段
                </button>
                {segments.length > 0 && (
                  <button className="btn ghost" onClick={() => setSegments([])}>
                    <IconTrash size={12} /> 清空
                  </button>
                )}
                <span className="hint" style={{ marginLeft: 'auto' }}>
                  在波形上按住拖动即可框选
                </span>
              </div>

              <div className="seg-list">
                {segments.length === 0 && (
                  <div className="hint" style={{ padding: '10px 2px' }}>
                    还没有片段。在波形上拖动出一段，它就会出现在这里；可以添加多个片段，导出时会按时间顺序拼接。
                  </div>
                )}
                {segments.map((seg, i) => (
                  <div className="seg" key={seg.id}>
                    <span className="seg-no">{i + 1}</span>
                    <div className="seg-times">
                      <div className="row2">
                        <TimeInput value={seg.start} onCommit={(v) => updateSegment(seg.id, { start: v })} />
                        <TimeInput value={seg.end} onCommit={(v) => updateSegment(seg.id, { end: v })} />
                      </div>
                    </div>
                    <span className="seg-len">{(seg.end - seg.start).toFixed(2)}s</span>
                    <button
                      className="btn ghost"
                      onClick={() => {
                        const ws = wsRef.current
                        if (!ws) return
                        // 只播这一个片段：播到 end 就停，不会继续往下走
                        previewRef.current = { list: [seg], index: 0 }
                        setPreviewIndex(i)
                        ws.setTime(seg.start)
                        void ws.play()
                      }}
                      title="只播放该片段，到结束点自动停止"
                    >
                      播放
                    </button>
                    <button
                      className="icon-btn"
                      onClick={() => setSegments((prev) => prev.filter((s) => s.id !== seg.id))}
                      title="删除片段"
                    >
                      <IconTrash size={13} />
                    </button>
                  </div>
                ))}
              </div>

              {segments.length > 0 && (
                <div className="seg-summary">
                  <span>
                    {segments.length} 个片段，合成后时长 <strong>{fmtTime(totalLen)}</strong>
                  </span>
                  <span className="hint">源 {fmtTime(sourceDuration)}</span>
                </div>
              )}
            </>
          )}
        </div>

        <div className="editor-right">
          <div className="panel-block">
            <div className="panel-title">选择音源</div>
            <div className="search-box" style={{ maxWidth: 'none', marginBottom: 8 }}>
              <IconSearch size={13} />
              <input
                value={picker}
                onChange={(e) => setPicker(e.target.value)}
                placeholder="搜索歌曲…"
                spellCheck={false}
              />
            </div>
            <div className="source-pick">
              {filteredTracks.map((t) => (
                <button
                  key={t.id}
                  className={'source-item' + (prepared?.track.id === t.id ? ' active' : '')}
                  onClick={() => void load(t.id)}
                  title={t.path}
                >
                  <span>{t.title}</span>
                  <span style={{ color: 'var(--dim)', fontSize: 11, marginLeft: 'auto' }}>
                    {fmtTime(t.duration)}
                  </span>
                </button>
              ))}
              {!filteredTracks.length && <div className="hint">没有匹配的歌曲</div>}
            </div>
          </div>

          <div className="panel-block">
            <div className="panel-title">导出设置</div>

            <div className="field" style={{ marginBottom: 10 }}>
              <label>文件名</label>
              <input
                className="mini-input"
                value={outputName}
                onChange={(e) => setOutputName(e.target.value)}
                placeholder="输出文件名"
                spellCheck={false}
              />
            </div>

            <div className="field" style={{ marginBottom: 10 }}>
              <label>格式</label>
              <select className="sort-select" style={{ width: '100%' }} value={format} onChange={(e) => setFormat(e.target.value)}>
                <option value="mp3">MP3（通用）</option>
                <option value="flac">FLAC（无损）</option>
                <option value="wav">WAV（未压缩）</option>
                <option value="m4a">M4A / AAC</option>
              </select>
            </div>

            <div className="row2" style={{ marginBottom: 10 }}>
              <div>
                <label style={{ fontSize: 11, color: 'var(--muted)' }}>淡入 (秒)</label>
                <input
                  className="mini-input"
                  type="number"
                  min={0}
                  step={0.5}
                  value={fadeIn}
                  onChange={(e) => setFadeIn(Math.max(0, Number(e.target.value) || 0))}
                />
              </div>
              <div>
                <label style={{ fontSize: 11, color: 'var(--muted)' }}>淡出 (秒)</label>
                <input
                  className="mini-input"
                  type="number"
                  min={0}
                  step={0.5}
                  value={fadeOut}
                  onChange={(e) => setFadeOut(Math.max(0, Number(e.target.value) || 0))}
                />
              </div>
            </div>

            <div className="field" style={{ marginBottom: 12 }}>
              <label>片段间交叉淡化 (秒，0 为直接拼接)</label>
              <input
                className="mini-input"
                type="number"
                min={0}
                max={2}
                step={0.1}
                value={crossfade}
                onChange={(e) => setCrossfade(Math.max(0, Math.min(2, Number(e.target.value) || 0)))}
              />
            </div>

            <button
              className="btn primary"
              style={{ width: '100%', height: 32, justifyContent: 'center' }}
              disabled={!prepared || exporting || !segments.length}
              onClick={() => void startExport(false)}
            >
              {exporting ? '合成中…' : '合成并导出'}
            </button>

            {prepared?.hasVideo && (
              <button
                className="btn"
                style={{ width: '100%', height: 30, justifyContent: 'center', marginTop: 8 }}
                disabled={exporting}
                onClick={() => void startExport(true)}
              >
                只提取完整音轨
              </button>
            )}

            {(exporting || done || job?.status === 'error') && (
              <>
                <div className="progress-bar">
                  <div
                    className="progress-fill"
                    style={{
                      width: (done ? 100 : job?.progress ?? 0) + '%',
                      background: job?.status === 'error' ? 'var(--danger)' : undefined
                    }}
                  />
                </div>
                <div className="progress-text">{done ? '导出完成' : job?.status === 'error' ? job.error : job?.message}</div>
              </>
            )}

            {done && outputPath && (
              <div className="hint" style={{ marginTop: 8, wordBreak: 'break-all' }}>
                {outputPath}
                <div style={{ marginTop: 8, display: 'flex', gap: 8 }}>
                  <button className="btn" onClick={() => void window.mp?.reveal(outputPath)}>
                    打开所在文件夹
                  </button>
                  <button className="btn" onClick={() => void window.mp?.openPath(outputPath)}>
                    直接播放
                  </button>
                </div>
              </div>
            )}
          </div>

          <div className="panel-block">
            <div className="panel-title">说明</div>
            <div className="hint">
              · 片段在波形上拖选，时间可在左侧精确修改。
              <br />· 多片段导出会重新编码（无法无损），因此可能有极小的音质损失。
              <br />· 视频文件会自动抽取音轨做预览，剪辑同样只作用于音轨。
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}
