import { useMemo } from 'react'
import { api, fmtTime } from '../api'
import { pushToast, useLib, useUi } from '../store'
import { usePlayer } from '../player'
import type { SortDir, SortMode } from '../types'
import TrackList from './TrackList'
import { IconFolder, IconMusic, IconPlay } from '../icons'

const SORT_LABELS: { value: SortMode; label: string }[] = [
  { value: 'manual', label: '手动顺序' },
  { value: 'title', label: '按标题' },
  { value: 'artist', label: '按艺术家' },
  { value: 'album', label: '按专辑' },
  { value: 'added', label: '按添加时间' },
  { value: 'duration', label: '按时长' },
  { value: 'random', label: '随机顺序' }
]

export default function LibraryView({ onImport }: { onImport: () => void }) {
  const view = useLib((s) => s.view)
  const tracks = useLib((s) => s.currentTracks)
  const playlist = useLib((s) => s.currentPlaylist)
  const setPlaylistTracks = useLib((s) => s.setPlaylistTracks)
  const openPlaylist = useLib((s) => s.openPlaylist)
  const renamePlaylist = useLib((s) => s.renamePlaylist)
  const openEditor = useLib((s) => s.openEditor)
  const search = useUi((s) => s.search)
  const playQueue = usePlayer((s) => s.playQueue)

  const isPlaylist = view.type === 'playlist'
  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase()
    if (!q) return tracks
    return tracks.filter(
      (t) =>
        t.title.toLowerCase().includes(q) ||
        t.artist.toLowerCase().includes(q) ||
        t.album.toLowerCase().includes(q) ||
        t.filename.toLowerCase().includes(q)
    )
  }, [tracks, search])

  const totalDuration = filtered.reduce((sum, t) => sum + (t.duration || 0), 0)
  const title = isPlaylist ? playlist?.name ?? '歌单' : '全部歌曲'

  const changeSort = async (mode: SortMode, dir?: SortDir) => {
    if (!playlist) return
    try {
      await api.patchPlaylist(playlist.id, { sortMode: mode, sortDir: dir ?? playlist.sortDir })
      await openPlaylist(playlist.id)
    } catch (e) {
      pushToast(e instanceof Error ? e.message : String(e), 'error')
    }
  }

  const handleReorder = async (ids: string[]) => {
    if (!playlist) return
    const map = new Map(tracks.map((t) => [t.id, t]))
    const next = ids.map((id) => map.get(id)).filter(Boolean) as typeof tracks
    setPlaylistTracks(playlist.id, next)
    try {
      await api.reorder(playlist.id, ids)
    } catch (e) {
      pushToast(e instanceof Error ? e.message : String(e), 'error')
    }
  }

  const handleRemove = async (track: (typeof tracks)[number]) => {
    try {
      if (isPlaylist && playlist) {
        const res = await api.removeTrack(playlist.id, track.id)
        setPlaylistTracks(playlist.id, res.tracks)
        pushToast(`已从「${playlist.name}」移除，文件仍在原处`, 'success')
        return
      }
      const ok = confirm(
        `从曲库移除「${track.title}」？\n\n只从列表移除，磁盘上的音频文件不会被删除。\n（想加回来，重新导入该文件夹即可）`
      )
      if (!ok) return
      await api.removeFromLibrary(track.id)
      await useLib.getState().refresh()
      pushToast('已从曲库移除，文件未删除', 'success')
    } catch (e) {
      pushToast(e instanceof Error ? e.message : String(e), 'error')
    }
  }

  return (
    <>
      <div className="view-head">
        <div className="view-cover">
          {isPlaylist ? (
            playlist?.source === 'folder' ? (
              <IconFolder size={34} />
            ) : (
              <IconMusic size={34} />
            )
          ) : (
            <IconMusic size={34} />
          )}
        </div>
        <div className="view-titles">
          <div className="view-kicker">
            {isPlaylist ? (playlist?.source === 'folder' ? '文件夹歌单' : '我的歌单') : '曲库'}
          </div>
          <div
            className="view-title"
            title={isPlaylist ? '双击重命名' : undefined}
            onDoubleClick={async () => {
              if (!playlist || playlist.source === 'folder') return
              const name = prompt('重命名歌单', playlist.name)
              if (name && name.trim() && name !== playlist.name) await renamePlaylist(playlist.id, name.trim())
            }}
          >
            {title}
          </div>
          <div className="view-meta">
            <span>{filtered.length} 首</span>
            <span>·</span>
            <span>共 {fmtTime(totalDuration)}</span>
            {playlist?.folderPath && <span className="chip">{playlist.folderPath}</span>}
            {playlist?.sortMode && playlist.sortMode !== 'manual' && (
              <span className="chip">
                {SORT_LABELS.find((s) => s.value === playlist.sortMode)?.label}
                {playlist.sortDir === 'desc' ? ' ↓' : ' ↑'}
              </span>
            )}
          </div>
        </div>
      </div>
      <div className="content-pad">
        <div className="toolbar">
          <span>{search.trim() ? `找到 ${filtered.length} 首歌曲` : '歌曲列表'}</span>
          <div className="view-actions">
            {isPlaylist && (
              <>
                <select
                  className="sort-select"
                  value={playlist?.sortMode ?? 'manual'}
                  onChange={(e) => changeSort(e.target.value as SortMode)}
                  title="排序方式"
                >
                  {SORT_LABELS.map((s) => (
                    <option key={s.value} value={s.value}>
                      {s.label}
                    </option>
                  ))}
                </select>
                <button
                  className="btn"
                  title="切换升降序"
                  onClick={() => changeSort(playlist?.sortMode ?? 'manual', playlist?.sortDir === 'asc' ? 'desc' : 'asc')}
                >
                  {playlist?.sortDir === 'desc' ? '↓' : '↑'}
                </button>
              </>
            )}
            <button
              className="btn primary"
              disabled={!filtered.length}
              onClick={() => playQueue(filtered, 0, title)}
            >
              <IconPlay size={12} /> 播放全部
            </button>
          </div>
        </div>
        {!isPlaylist && !tracks.length && !search.trim() ? (
          <div className="empty-state welcome">
            <h3>把喜欢的音乐带进来</h3>
            <p>选择音乐文件夹，自动整理歌曲和歌单。</p>
            <button className="btn primary" onClick={onImport}>导入文件夹</button>
          </div>
        ) : (
          <TrackList
            tracks={filtered}
            sortable={Boolean(isPlaylist && playlist?.sortMode === 'manual')}
            onReorder={handleReorder}
            currentContextName={title}
            onEditTrack={(track) => openEditor(track.id)}
            onRemoveTrack={handleRemove}
            removeLabel={isPlaylist ? '从歌单移除' : '从曲库移除（不删文件）'}
            emptyTitle={search.trim() ? '没有找到匹配的歌曲' : '这个歌单还是空的'}
            emptyText={search.trim() ? '试试其他歌名、歌手或专辑。' : '在「全部歌曲」里点歌曲右侧的 + 号，就能把它加进这个歌单。'}
          />
        )}
      </div>
    </>
  )
}
