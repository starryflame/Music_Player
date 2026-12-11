import { useCallback, useEffect, useRef, useState } from 'react'
import { api, fmtTime } from '../api'
import { pushToast, useLib } from '../store'
import type { BiliQrPoll, BiliStatus, BiliVideo, Job } from '../types'
import { IconBili, IconDownload, IconFolder } from '../icons'

interface Props {
  onClose: () => void
}

function errText(e: unknown): string {
  return e instanceof Error ? e.message : String(e)
}

export default function BiliModal({ onClose }: Props) {
  const refresh = useLib((s) => s.refresh)
  const [status, setStatus] = useState<BiliStatus | null>(null)
  const [qr, setQr] = useState<{ key: string; svg: string } | null>(null)
  const [qrState, setQrState] = useState<BiliQrPoll | null>(null)
  const [qrLoading, setQrLoading] = useState(false)
  const [url, setUrl] = useState('')
  const [parsing, setParsing] = useState(false)
  const [video, setVideo] = useState<BiliVideo | null>(null)
  const [cid, setCid] = useState(0)
  const [job, setJob] = useState<Job | null>(null)
  const jobTimer = useRef<number | null>(null)

  const loadStatus = useCallback(async () => {
    try {
      setStatus(await api.biliStatus())
    } catch {
      /* 本地服务未就绪时静默 */
    }
  }, [])

  const makeQr = useCallback(async () => {
    setQrLoading(true)
    setQrState(null)
    try {
      setQr(await api.biliQr())
    } catch (e) {
      pushToast(errText(e), 'error')
    } finally {
      setQrLoading(false)
    }
  }, [])

  useEffect(() => {
    void loadStatus()
  }, [loadStatus])

  // 已确认未登录且还没有二维码时，自动拉一张，省得用户先点一下
  useEffect(() => {
    if (status && !status.loggedIn && !qr && !qrLoading) void makeQr()
  }, [status, qr, qrLoading, makeQr])

  // 二维码状态：每 2 秒问一次，成功 / 过期 / 出错就停
  useEffect(() => {
    if (!qr) return
    let stopped = false
    let timer = 0
    const stop = (): void => {
      stopped = true
      window.clearInterval(timer)
    }
    const tick = async (): Promise<void> => {
      if (stopped) return
      try {
        const r = await api.biliPoll(qr.key)
        if (stopped) return
        setQrState(r)
        if (r.state === 'confirmed') {
          stop()
          setQr(null)
          await loadStatus()
          pushToast(r.message || 'B 站登录成功', 'success')
        } else if (r.state === 'expired' || r.state === 'error') {
          stop()
        }
      } catch {
        /* 单次轮询失败不算致命 */
      }
    }
    timer = window.setInterval(() => void tick(), 2000)
    void tick()
    return stop
  }, [qr, loadStatus])

  useEffect(() => {
    return () => {
      if (jobTimer.current) window.clearInterval(jobTimer.current)
    }
  }, [])

  const parse = async (): Promise<void> => {
    const text = url.trim()
    if (!text) {
      pushToast('请先粘贴视频链接或 BV 号', 'error')
      return
    }
    setParsing(true)
    setVideo(null)
    setJob(null)
    try {
      const v = await api.biliParse(text)
      setVideo(v)
      setCid(v.pages.find((p) => p.page === v.page)?.cid ?? v.pages[0]?.cid ?? 0)
      if (v.pages.length > 1) pushToast(`这是 ${v.pages.length} 个分P的视频，可下拉选择要下载哪一集`, 'info')
    } catch (e) {
      pushToast(errText(e), 'error')
    } finally {
      setParsing(false)
    }
  }

  const startDownload = async (): Promise<void> => {
    if (!video) return
    const page = video.pages.find((p) => p.cid === cid) ?? video.pages[0]
    if (!page) {
      pushToast('没有可下载的分P', 'error')
      return
    }
    try {
      const { jobId } = await api.biliDownload({
        bvid: video.bvid,
        cid: page.cid,
        title: video.title,
        part: video.pages.length > 1 ? page.part : undefined,
        author: video.author,
        cover: video.cover,
        url: video.url
      })
      setJob({ id: jobId, type: 'bili', status: 'running', progress: 0, message: '准备下载…' })
      if (jobTimer.current) window.clearInterval(jobTimer.current)
      const poll = async (): Promise<void> => {
        try {
          const cur = await api.job(jobId)
          setJob(cur)
          if (cur.status === 'running') return
          if (jobTimer.current) window.clearInterval(jobTimer.current)
          jobTimer.current = null
          if (cur.status === 'done') {
            await refresh()
            pushToast(cur.message || '已保存到曲库', 'success')
          } else {
            pushToast(cur.error || '下载失败', 'error')
          }
        } catch {
          /* 单次轮询失败忽略 */
        }
      }
      void poll()
      jobTimer.current = window.setInterval(() => void poll(), 700)
    } catch (e) {
      pushToast(errText(e), 'error')
    }
  }

  const logout = async (): Promise<void> => {
    try {
      await api.biliLogout()
      setStatus(await api.biliStatus())
      setQr(null)
      setQrState(null)
      await makeQr()
      pushToast('已退出 B 站账号', 'info')
    } catch (e) {
      pushToast(errText(e), 'error')
    }
  }

  const running = job?.status === 'running'
  const done = job?.status === 'done'
  const selectedPage = video?.pages.find((p) => p.cid === cid) ?? video?.pages[0]

  return (
    <div
      className="modal-mask"
      onMouseDown={(e) => e.target === e.currentTarget && !running && onClose()}
    >
      <div className="modal" style={{ width: 580 }}>
        <h2>
          <span className="bili-title-icon">
            <IconBili size={15} />
          </span>
          从 B 站下载音频
        </h2>
        <p className="modal-sub">
          粘贴视频链接（支持 b23.tv 短链、BV 号、多P 分集），抓取最高码率音轨转成 m4a，
          标题 / UP 主 / 封面一并写入标签，自动收进「B站音频」歌单。
          请只下载你有权保存的内容，用于个人离线收听。
        </p>

        {status?.loggedIn ? (
          <div className="bili-account">
            {status.profile?.avatar ? (
              <img
                className="bili-avatar"
                src={status.profile.avatar.replace(/^http:/, 'https:')}
                alt=""
                onError={(e) => {
                  ;(e.target as HTMLImageElement).style.visibility = 'hidden'
                }}
              />
            ) : (
              <div className="bili-avatar" />
            )}
            <div className="bili-account-info">
              <div className="bili-account-name">
                {status.profile?.name}
                {status.profile?.vip && <span className="badge">大会员</span>}
              </div>
              <div className="hint">已登录，可下载需要登录 / 会员权限的内容</div>
            </div>
            <button className="btn ghost" onClick={() => void logout()}>
              退出登录
            </button>
          </div>
        ) : (
          <div className="bili-login">
            <div className="bili-qr">
              {qr ? (
                <div dangerouslySetInnerHTML={{ __html: qr.svg }} />
              ) : (
                <div className="bili-qr-placeholder">{qrLoading ? '生成中…' : '点下面刷新二维码'}</div>
              )}
            </div>
            <div className="bili-login-text">
              <div className="bili-login-state">
                {qrState?.state === 'scanned' ? '已扫码，请在手机上确认' : (qrState?.message ?? '用 B 站手机客户端扫码登录')}
              </div>
              <div className="hint">
                不登录也能下载大部分视频（音轨码率可能略低）；登录后可下载需要账号权限的内容。
              </div>
              <button className="btn ghost" onClick={() => void makeQr()} disabled={qrLoading}>
                刷新二维码
              </button>
            </div>
          </div>
        )}

        <div className="field">
          <label>视频链接</label>
          <div className="path-row">
            <input
              className="input"
              value={url}
              onChange={(e) => setUrl(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') void parse()
              }}
              placeholder="https://www.bilibili.com/video/BV... 或 b23.tv/xxxx"
              spellCheck={false}
              disabled={running}
            />
            <button className="btn" onClick={() => void parse()} disabled={parsing || running}>
              {parsing ? '解析中…' : '解析'}
            </button>
          </div>
        </div>

        {video && (
          <div className="bili-video">
            <img
              className="bili-cover"
              src={video.cover}
              alt=""
              referrerPolicy="no-referrer"
              onError={(e) => {
                ;(e.target as HTMLImageElement).style.visibility = 'hidden'
              }}
            />
            <div className="bili-video-info">
              <div className="bili-video-title">{video.title}</div>
              <div className="bili-meta">
                {video.author} · {fmtTime(video.duration)} · {video.bvid}
                {video.pages.length > 1 && ` · ${video.pages.length}P`}
              </div>
              {video.pages.length > 1 && (
                <select
                  className="input bili-part"
                  value={cid}
                  onChange={(e) => setCid(Number(e.target.value))}
                  disabled={running}
                >
                  {video.pages.map((p) => (
                    <option key={p.cid} value={p.cid}>
                      P{p.page} {p.part}（{fmtTime(p.duration)}）
                    </option>
                  ))}
                </select>
              )}
            </div>
          </div>
        )}

        {(running || done || job?.status === 'error') && (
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
            <div className="progress-text">
              {running && (
                <span>
                  {job?.message}
                  {selectedPage && job?.progress === 0 ? ` · ${selectedPage.part}` : ''}
                </span>
              )}
              {done && <span>{job?.message}</span>}
              {job?.status === 'error' && (
                <span style={{ color: 'var(--danger)' }}>{job.error}</span>
              )}
            </div>
          </>
        )}

        <div className="modal-actions">
          <button
            className="btn ghost"
            onClick={() => void window.mp?.openPath(status?.dir ?? '')}
            title={status?.dir}
          >
            <IconFolder size={13} /> 打开下载目录
          </button>
          <div style={{ flex: 1 }} />
          <button className="btn" onClick={onClose} disabled={running}>
            {running ? '下载中…' : '关闭'}
          </button>
          <button className="btn primary" onClick={() => void startDownload()} disabled={!video || running}>
            <IconDownload size={13} /> {done ? '再下一次' : '下载音频'}
          </button>
        </div>
      </div>
    </div>
  )
}
