import { useEffect, useRef, useState } from 'react'
import { api } from '../api'
import { pushToast, useLib } from '../store'
import { IconFolder, IconPhone, IconX } from '../icons'

interface LanInfo {
  enabled: boolean
  url: string
  port: number
  inbox: string
  error?: string
}

interface Props {
  onClose: () => void
}

export default function PhoneUpload({ onClose }: Props) {
  const [info, setInfo] = useState<LanInfo | null>(null)
  const [total, setTotal] = useState<number | null>(null)
  const [session, setSession] = useState(0)
  const [qr, setQr] = useState('')
  const baseline = useRef<number | null>(null)
  const lastCount = useRef<number | null>(null)

  useEffect(() => {
    let alive = true
    api
      .lan()
      .then((d) => {
        if (!alive) return
        setInfo(d)
        if (d.enabled) setQr(api.lanQr())
      })
      .catch(() => setInfo({ enabled: false, url: '', port: 0, inbox: '', error: '无法连接本地服务' }))
    return () => {
      alive = false
    }
  }, [])

  // 轮询「手机传歌」歌单的数量，有新增就刷新曲库并提示
  useEffect(() => {
    if (!info?.enabled) return
    let alive = true
    const tick = async () => {
      try {
        const state = await api.state()
        // 优先按目录路径认（磁盘目录名是 phone-upload），旧数据按显示名兜底
        const target =
          state.playlists.find(
            (p) => p.source === 'folder' && (p.folderPath ?? '').toLowerCase().endsWith('phone-upload')
          ) ?? state.playlists.find((p) => p.name === '手机传歌' && p.source === 'folder')
        const n = target?.trackCount ?? 0
        if (!alive) return
        // 第一次拿到的数量当作基线，之后只显示「本次新增」多少
        if (baseline.current === null) baseline.current = n
        setTotal(n)
        setSession(Math.max(0, n - baseline.current))
        if (lastCount.current !== null && n > lastCount.current) {
          pushToast(`手机传来 ${n - lastCount.current} 首，已入库`, 'success')
          void useLib.getState().refresh()
        }
        lastCount.current = n
      } catch {
        /* ignore */
      }
    }
    void tick()
    const timer = window.setInterval(tick, 2500)
    return () => {
      alive = false
      window.clearInterval(timer)
    }
  }, [info?.enabled])

  const copy = async () => {
    if (!info?.url) return
    try {
      await navigator.clipboard.writeText(info.url)
      pushToast('链接已复制', 'success')
    } catch {
      pushToast('复制失败，请手动选中链接', 'error')
    }
  }

  return (
    <div className="modal-mask" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal" style={{ width: 460 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 4 }}>
          <IconPhone size={16} style={{ color: 'var(--accent)' }} />
          <h2 style={{ margin: 0 }}>手机传歌</h2>
          <div style={{ flex: 1 }} />
          <button className="icon-btn" onClick={onClose} title="关闭">
            <IconX size={14} />
          </button>
        </div>
        <p className="modal-sub" style={{ marginTop: 8 }}>
          手机扫下面的二维码，选好 .kgm 文件传过来。加密文件会自动解密，然后进曲库和「手机传歌」歌单。
        </p>

        {info === null && <div className="hint">正在获取地址…</div>}

        {info && !info.enabled && (
          <div className="hint" style={{ color: 'var(--danger)', lineHeight: 1.8 }}>
            手机传歌没能启动：{info.error || '未知原因'}
            <br />
            常见原因是没连网络，或端口被占用。可以先关掉程序重开一次。
          </div>
        )}

        {info?.enabled && (
          <>
            <div
              style={{
                display: 'flex',
                gap: 16,
                alignItems: 'center',
                background: 'var(--panel-2)',
                border: '1px solid var(--border)',
                borderRadius: 12,
                padding: 14
              }}
            >
              <div
                style={{
                  background: '#fff',
                  padding: 6,
                  borderRadius: 10,
                  width: 148,
                  height: 148,
                  flexShrink: 0,
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center'
                }}
              >
                {qr ? (
                  <img src={qr} alt="二维码" style={{ width: 136, height: 136, display: 'block' }} />
                ) : (
                  <span style={{ color: '#999', fontSize: 12 }}>生成中…</span>
                )}
              </div>
              <div style={{ minWidth: 0, flex: 1 }}>
                <div style={{ fontSize: 11.5, color: 'var(--muted)', marginBottom: 6 }}>
                  手机浏览器打开这个地址
                </div>
                <div
                  style={{
                    fontSize: 12,
                    wordBreak: 'break-all',
                    lineHeight: 1.6,
                    color: 'var(--text)',
                    background: 'var(--bg)',
                    border: '1px solid var(--border)',
                    borderRadius: 7,
                    padding: '6px 8px'
                  }}
                >
                  {info.url}
                </div>
                <div style={{ display: 'flex', gap: 8, marginTop: 10 }}>
                  <button className="btn" onClick={copy}>
                    复制链接
                  </button>
                  <button
                    className="btn"
                    onClick={() => void window.mp?.openPath(info.inbox)}
                    title={info.inbox}
                  >
                    <IconFolder size={12} /> 传入目录
                  </button>
                </div>
              </div>
            </div>

            <div className="hint" style={{ marginTop: 14, lineHeight: 1.9 }}>
              · 手机和电脑要连<b style={{ color: 'var(--text)' }}>同一个 WiFi</b>，不同网络连不上。
              <br />
              · 首次打开若电脑弹「防火墙」提示，要点<b style={{ color: 'var(--text)' }}>允许访问</b>，否则手机连不上。
              <br />
              · 文件存在 <span style={{ color: 'var(--muted)' }}>{info.inbox}</span>
              <br />· 本次已收到{' '}
              <b style={{ color: session > 0 ? 'var(--accent)' : 'var(--muted)' }}>{session}</b> 首
              {session === 0 && total !== null && (
                <span style={{ color: 'var(--muted)' }}>（目录里原有 {total} 首）</span>
              )}
              <br />· 传重复的文件会自动跳过，不会存两份
            </div>
          </>
        )}

        <div className="modal-actions">
          <button className="btn" onClick={onClose}>
            关闭
          </button>
        </div>
      </div>
    </div>
  )
}
