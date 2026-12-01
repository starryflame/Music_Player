import { useEffect, useRef, useState } from 'react'
import { api } from '../api'
import { pushToast, useLib } from '../store'
import type { Job } from '../types'
import { IconFolder } from '../icons'

interface Props {
  onClose: () => void
}

export default function ScanModal({ onClose }: Props) {
  const [root, setRoot] = useState('')
  const [decryptKgm, setDecryptKgm] = useState(true)
  const [includeVideo, setIncludeVideo] = useState(false)
  const [job, setJob] = useState<Job | null>(null)
  const timer = useRef<number | null>(null)
  const refresh = useLib((s) => s.refresh)

  useEffect(() => {
    return () => {
      if (timer.current) window.clearInterval(timer.current)
    }
  }, [])

  const pick = async () => {
    if (!window.mp?.pickFolder) {
      pushToast('请使用桌面版选择文件夹', 'error')
      return
    }
    const dir = await window.mp.pickFolder()
    if (dir) setRoot(dir)
  }

  const start = async () => {
    if (!root.trim()) {
      pushToast('请先选择或输入文件夹路径', 'error')
      return
    }
    try {
      const { jobId } = await api.scan(root.trim(), { decryptKgm, includeVideo })
      const poll = async () => {
        try {
          const current = await api.job(jobId)
          setJob(current)
          if (current.status !== 'running') {
            if (timer.current) window.clearInterval(timer.current)
            timer.current = null
            if (current.status === 'done') {
              await refresh()
              pushToast(current.message || '扫描完成', 'success')
            } else {
              pushToast(current.error || '扫描失败', 'error')
            }
          }
        } catch {
          /* ignore single poll error */
        }
      }
      void poll()
      timer.current = window.setInterval(poll, 600)
    } catch (e) {
      pushToast(e instanceof Error ? e.message : String(e), 'error')
    }
  }

  const running = job?.status === 'running'
  const result = job?.status === 'done' ? job.result : null

  return (
    <div className="modal-mask" onMouseDown={(e) => e.target === e.currentTarget && !running && onClose()}>
      <div className="modal">
        <h2>导入音乐文件夹</h2>
        <p className="modal-sub">
          递归读取目录下所有音频文件，并自动为每个含歌的文件夹生成同名歌单。
          已入库且未改动的文件会被跳过。
        </p>

        <div className="field">
          <label>文件夹路径</label>
          <div className="path-row">
            <input
              className="input"
              value={root}
              onChange={(e) => setRoot(e.target.value)}
              placeholder="例如 D:\Music\我的收藏"
              spellCheck={false}
              disabled={running}
            />
            <button className="btn" onClick={pick} disabled={running}>
              <IconFolder size={13} /> 选择
            </button>
          </div>
        </div>

        <label className="checkline">
          <input
            type="checkbox"
            checked={decryptKgm}
            onChange={(e) => setDecryptKgm(e.target.checked)}
            disabled={running}
          />
          <span>自动解密 .kgm / .vpr（原文件移入 .kgm-backup 备份）</span>
        </label>
        <label className="checkline">
          <input
            type="checkbox"
            checked={includeVideo}
            onChange={(e) => setIncludeVideo(e.target.checked)}
            disabled={running}
          />
          <span>同时收录视频文件（可在剪辑台提取音轨）</span>
        </label>

        {(running || result || job?.status === 'error') && (
          <>
            <div className="progress-bar">
              <div
                className="progress-fill"
                style={{
                  width: (job?.status === 'done' ? 100 : job?.progress ?? 0) + '%',
                  background: job?.status === 'error' ? 'var(--danger)' : undefined
                }}
              />
            </div>
            <div className="progress-text">
              {running && <span>{job?.message}</span>}
              {job?.status === 'error' && <span style={{ color: 'var(--danger)' }}>{job.error}</span>}
              {result && (
                <span>
                  新增 {result.added} 首 · 更新 {result.updated} · 跳过 {result.unchanged} · 歌单{' '}
                  {result.playlists}
                  {result.decrypted > 0 && ` · 解密 ${result.decrypted} 个`}
                  {result.failed?.length > 0 && ` · 失败 ${result.failed.length} 个`}
                </span>
              )}
            </div>
            {result?.failed?.length > 0 && (
              <div className="hint" style={{ marginTop: 8, maxHeight: 90, overflowY: 'auto' }}>
                {result.failed.slice(0, 8).map((f: any, i: number) => (
                  <div key={i} style={{ color: 'var(--danger)' }}>
                    {f.file.split(/[\\/]/).pop()} — {f.reason}
                  </div>
                ))}
                {result.failed.length > 8 && <div>… 另有 {result.failed.length - 8} 个失败</div>}
              </div>
            )}
            {result?.skippedKgm?.length > 0 && (
              <div className="hint" style={{ marginTop: 6, maxHeight: 70, overflowY: 'auto' }}>
                {result.skippedKgm.slice(0, 5).map((f: any, i: number) => (
                  <div key={i}>
                    {f.file.split(/[\\/]/).pop()} — {f.reason}
                  </div>
                ))}
              </div>
            )}
          </>
        )}

        <div className="modal-actions">
          {result ? (
            <>
              <button className="btn" onClick={onClose}>
                关闭
              </button>
              <button
                className="btn primary"
                onClick={() => {
                  setJob(null)
                  setRoot('')
                }}
              >
                再导入一个
              </button>
            </>
          ) : (
            <>
              <button className="btn" onClick={onClose} disabled={running}>
                {running ? '扫描中…' : '取消'}
              </button>
              <button className="btn primary" onClick={start} disabled={running}>
                {running ? '正在处理' : '开始导入'}
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  )
}
