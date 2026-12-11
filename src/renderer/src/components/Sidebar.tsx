import { useState } from 'react'
import { useLib } from '../store'
import type { Playlist } from '../types'
import { IconBili, IconFolder, IconImport, IconList, IconMusic, IconPlus, IconScissors, IconTrash } from '../icons'

interface Props {
  onOpenScan: () => void
  onOpenBili: () => void
}

export default function Sidebar({ onOpenScan, onOpenBili }: Props) {
  const { playlists, view, tracks, openLibrary, openPlaylist, openEditor, createPlaylist, deletePlaylist } =
    useLib()
  const [creating, setCreating] = useState(false)
  const [name, setName] = useState('')

  const folderPlaylists = playlists.filter((p) => p.source === 'folder')
  const manualPlaylists = playlists.filter((p) => p.source === 'manual')

  const submit = async () => {
    const trimmed = name.trim()
    if (!trimmed) {
      setCreating(false)
      return
    }
    await createPlaylist(trimmed)
    setName('')
    setCreating(false)
  }

  const renderItem = (p: Playlist) => {
    const active = view.type === 'playlist' && view.id === p.id
    return (
      <button
        key={p.id}
        className={'side-item' + (active ? ' active' : '')}
        onClick={() => openPlaylist(p.id)}
        title={p.folderPath ?? p.name}
      >
        <span className="side-icon">
          {p.source === 'folder' ? <IconFolder size={14} /> : <IconList size={14} />}
        </span>
        <span className="side-label">{p.name}</span>
        <span className="side-count">{p.trackCount ?? 0}</span>
        {p.source === 'manual' && (
          <span
            className="icon-btn side-del"
            role="button"
            title="删除歌单"
            onClick={(e) => {
              e.stopPropagation()
              if (confirm(`删除歌单「${p.name}」？歌曲文件不会被删除。`)) void deletePlaylist(p.id)
            }}
          >
            <IconTrash size={12} />
          </span>
        )}
      </button>
    )
  }

  return (
    <aside className="sidebar">
      <div className="side-scroll">
        <div className="side-group">
          <button
            className={'side-item' + (view.type === 'library' ? ' active' : '')}
            onClick={openLibrary}
          >
            <span className="side-icon">
              <IconMusic size={14} />
            </span>
            <span className="side-label">全部歌曲</span>
            <span className="side-count">{tracks.length}</span>
          </button>
        </div>

        <div className="side-group">
          <div className="side-title">
            <span>文件夹歌单</span>
            <span>{folderPlaylists.length}</span>
          </div>
          {folderPlaylists.length === 0 ? (
            <div className="side-empty">导入文件夹后，会自动生成同名歌单。</div>
          ) : (
            folderPlaylists.map(renderItem)
          )}
        </div>

        <div className="side-group">
          <div className="side-title">
            <span>我的歌单</span>
            <button className="icon-btn" title="新建歌单" onClick={() => setCreating(true)}>
              <IconPlus size={13} />
            </button>
          </div>
          {creating && (
            <div style={{ padding: '0 6px 8px' }}>
              <input
                className="input"
                autoFocus
                value={name}
                placeholder="歌单名称"
                onChange={(e) => setName(e.target.value)}
                onBlur={submit}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') void submit()
                  if (e.key === 'Escape') {
                    setCreating(false)
                    setName('')
                  }
                }}
              />
            </div>
          )}
          {manualPlaylists.length === 0 && !creating ? (
            <div className="side-empty">还没有手动歌单，点右上角 + 新建。</div>
          ) : (
            manualPlaylists.map(renderItem)
          )}
        </div>
      </div>

      <div className="side-footer">
        <button className="side-item" onClick={onOpenBili} title="粘贴 B 站视频链接，抓取音频入库">
          <span className="side-icon">
            <IconBili size={14} />
          </span>
          <span className="side-label">B站下载</span>
        </button>
        <button className="side-item" onClick={onOpenScan}>
          <span className="side-icon">
            <IconImport size={14} />
          </span>
          <span className="side-label">导入文件夹</span>
        </button>
        <button
          className={'side-item' + (view.type === 'editor' ? ' active' : '')}
          onClick={() => openEditor()}
        >
          <span className="side-icon">
            <IconScissors size={14} />
          </span>
          <span className="side-label">音频剪辑台</span>
        </button>
      </div>
    </aside>
  )
}
