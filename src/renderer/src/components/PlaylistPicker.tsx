import { useEffect, useState } from 'react'
import { api } from '../api'
import type { Playlist } from '../types'
import { IconList, IconPlus } from '../icons'

interface Props {
  x: number
  y: number
  trackId: string
  playlists: Playlist[]
  currentPlaylistId?: string
  onPick: (playlistId: string) => void
  onCreate: (name: string) => void
  onClose: () => void
}

export default function PlaylistPicker({
  x,
  y,
  trackId,
  playlists,
  currentPlaylistId,
  onPick,
  onCreate,
  onClose
}: Props) {
  const [creating, setCreating] = useState(false)
  const [name, setName] = useState('')
  const [memberIds, setMemberIds] = useState<Set<string> | null>(null)

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  // 查这首歌已经在哪些歌单里，避免重复添加还看不出来
  useEffect(() => {
    let alive = true
    api
      .memberships(trackId)
      .then((r) => {
        if (alive) setMemberIds(new Set(r.playlistIds))
      })
      .catch(() => {
        if (alive) setMemberIds(new Set())
      })
    return () => {
      alive = false
    }
  }, [trackId])

  // 文件夹歌单是导入目录时自动生成的，只作浏览用，不作为添加目标
  const sorted = playlists
    .filter((p) => p.source === 'manual')
    .sort((a, b) => a.name.localeCompare(b.name, 'zh-CN'))

  const style = {
    left: Math.max(12, Math.min(x, window.innerWidth - 250)),
    top: Math.max(12, Math.min(y, window.innerHeight - 340))
  }

  return (
    <>
      <div className="popover-mask" onClick={onClose} />
      <div className="popover" style={style}>
        <div className="popover-title">添加到歌单</div>
        {sorted.map((p) => {
          const isMember = memberIds?.has(p.id) ?? false
          const isCurrent = p.id === currentPlaylistId
          const blocked = isMember || isCurrent
          return (
            <button
              key={p.id}
              className="popover-item"
              disabled={blocked}
              title={blocked ? '这首歌已在此歌单中' : `添加到「${p.name}」`}
              style={blocked ? { opacity: 0.55, cursor: 'default' } : undefined}
              onClick={() => onPick(p.id)}
            >
              <IconList size={13} />
              <span
                style={{
                  overflow: 'hidden',
                  textOverflow: 'ellipsis',
                  whiteSpace: 'nowrap',
                  flex: 1
                }}
              >
                {p.name}
              </span>
              {isCurrent ? (
                <span className="dim">当前</span>
              ) : isMember ? (
                <span className="dim" style={{ color: 'var(--accent)' }}>
                  ✓ 已存在
                </span>
              ) : (
                <span className="dim">{p.trackCount ?? ''}</span>
              )}
            </button>
          )
        })}
        {!sorted.length && memberIds !== null && (
          <div className="hint" style={{ padding: '4px 10px 8px', lineHeight: 1.7 }}>
            还没有可添加的手动歌单，用下面的「新建歌单」建一个。
          </div>
        )}
        {memberIds === null && (
          <div className="hint" style={{ padding: '2px 10px 6px' }}>
            正在检查…
          </div>
        )}

        {creating ? (
          <div style={{ padding: 6 }}>
            <input
              className="mini-input"
              autoFocus
              value={name}
              placeholder="新歌单名称"
              onChange={(e) => setName(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && name.trim()) {
                  onCreate(name.trim())
                  onClose()
                }
                if (e.key === 'Escape') setCreating(false)
              }}
            />
          </div>
        ) : (
          <button className="popover-item" onClick={() => setCreating(true)}>
            <IconPlus size={13} />
            <span>新建歌单…</span>
          </button>
        )}
      </div>
    </>
  )
}
