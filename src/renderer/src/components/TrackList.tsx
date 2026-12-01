import { useState } from 'react'
import {
  DndContext,
  PointerSensor,
  closestCenter,
  useSensor,
  useSensors,
  type DragEndEvent
} from '@dnd-kit/core'
import { SortableContext, useSortable, verticalListSortingStrategy } from '@dnd-kit/sortable'
import { CSS } from '@dnd-kit/utilities'
import { api, fmtTime } from '../api'
import { useLib, pushToast } from '../store'
import { usePlayer } from '../player'
import type { Track } from '../types'
import { IconGrip, IconPlay, IconPlus, IconScissors, IconTrash } from '../icons'
import PlaylistPicker from './PlaylistPicker'
import ContextMenu, { type MenuItem } from './ContextMenu'

interface Props {
  tracks: Track[]
  sortable?: boolean
  onReorder?: (trackIds: string[]) => void
  emptyTitle?: string
  emptyText?: string
  currentContextName?: string
  onEditTrack?: (track: Track) => void
  onRemoveTrack?: (track: Track) => void
  removeLabel?: string
}

export default function TrackList({
  tracks,
  sortable = false,
  onReorder,
  emptyTitle,
  emptyText,
  currentContextName,
  onEditTrack,
  onRemoveTrack,
  removeLabel = '从列表移除'
}: Props) {
  const playQueue = usePlayer((s) => s.playQueue)
  const currentId = usePlayer((s) => s.queue[s.index]?.id)
  const playing = usePlayer((s) => s.playing)
  const playlists = useLib((s) => s.playlists)
  const [picker, setPicker] = useState<{ track: Track; x: number; y: number } | null>(null)
  const [menu, setMenu] = useState<{ track: Track; x: number; y: number } | null>(null)

  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 4 } }))

  const play = (index: number) => playQueue(tracks, index, currentContextName)
  const currentPlaylistId = useLib((s) => (s.view.type === 'playlist' ? s.view.id : undefined))

  const handleDragEnd = (event: DragEndEvent) => {
    const { active, over } = event
    if (!over || active.id === over.id) return
    const oldIndex = tracks.findIndex((t) => t.id === active.id)
    const newIndex = tracks.findIndex((t) => t.id === over.id)
    if (oldIndex < 0 || newIndex < 0) return
    const next = tracks.slice()
    const [moved] = next.splice(oldIndex, 1)
    next.splice(newIndex, 0, moved)
    onReorder?.(next.map((t) => t.id))
  }

  if (!tracks.length) {
    return (
      <div className="empty-state">
        <h3>{emptyTitle ?? '这里还没有歌'}</h3>
        <p>{emptyText ?? '点右上角「导入文件夹」，选择包含音乐的目录即可开始。'}</p>
      </div>
    )
  }

  const list = tracks.map((track, index) => (
    <TrackRow
      key={track.id}
      track={track}
      index={index}
      sortable={sortable}
      active={track.id === currentId}
      playing={playing && track.id === currentId}
      onPlay={() => play(index)}
      onAdd={(x, y) => setPicker({ track, x, y })}
      onEdit={onEditTrack ? () => onEditTrack(track) : undefined}
      onContextMenu={(x, y) => setMenu({ track, x, y })}
    />
  ))

  return (
    <>
      <div className="tracklist">
        <div className="tl-head">
          <span>#</span>
          <span>标题</span>
          <span>专辑</span>
          <span>格式</span>
          <span style={{ textAlign: 'right' }}>时长</span>
          <span />
        </div>
        {sortable ? (
          <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={handleDragEnd}>
            <SortableContext items={tracks.map((t) => t.id)} strategy={verticalListSortingStrategy}>
              {list}
            </SortableContext>
          </DndContext>
        ) : (
          list.map((node) => node)
        )}
      </div>

      {menu && (
        <ContextMenu
          x={menu.x}
          y={menu.y}
          onClose={() => setMenu(null)}
          items={[
            {
              label: '添加到歌单…',
              icon: <IconPlus size={13} />,
              onClick: () => setPicker({ track: menu.track, x: menu.x, y: menu.y })
            },
            ...(onEditTrack
              ? [
                  {
                    label: '在剪辑台打开',
                    icon: <IconScissors size={13} />,
                    onClick: () => onEditTrack(menu.track)
                  }
                ]
              : []),
            ...(window.mp
              ? [
                  {
                    label: '在文件夹中显示',
                    onClick: () => void window.mp?.reveal(menu.track.path)
                  }
                ]
              : []),
            ...(onRemoveTrack
              ? [
                  { label: '', onClick: () => {}, divider: true } as MenuItem,
                  {
                    label: removeLabel,
                    icon: <IconTrash size={13} />,
                    danger: true,
                    onClick: () => onRemoveTrack(menu.track)
                  } as MenuItem
                ]
              : [])
          ]}
        />
      )}

      {picker && (
        <PlaylistPicker
          x={picker.x}
          y={picker.y}
          trackId={picker.track.id}
          playlists={playlists}
          currentPlaylistId={currentPlaylistId}
          onClose={() => setPicker(null)}
          onCreate={async (name) => {
            const created = await useLib.getState().createPlaylist(name)
            if (!created) return
            await api.addTracks(created.id, [picker.track.id])
            pushToast(`已加入新歌单「${created.name}」`, 'success')
            void useLib.getState().refresh()
          }}
          onPick={async (playlistId) => {
            try {
              const res = await api.addTracks(playlistId, [picker.track.id])
              if (res.added) pushToast(`已添加到歌单`, 'success')
              else pushToast('这首歌已在该歌单中', 'info')
              void useLib.getState().refresh()
            } catch (e) {
              pushToast(e instanceof Error ? e.message : String(e), 'error')
            }
            setPicker(null)
          }}
        />
      )}
    </>
  )
}

interface RowProps {
  track: Track
  index: number
  sortable: boolean
  active: boolean
  playing: boolean
  onPlay: () => void
  onAdd: (x: number, y: number) => void
  onEdit?: () => void
  onContextMenu: (x: number, y: number) => void
}

function TrackRow({
  track,
  index,
  sortable,
  active,
  playing,
  onPlay,
  onAdd,
  onEdit,
  onContextMenu
}: RowProps) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id: track.id,
    disabled: !sortable
  })

  const style = {
    transform: CSS.Transform.toString(transform),
    transition,
    opacity: isDragging ? 0.85 : 1
  }

  return (
    <div
      ref={setNodeRef}
      style={style}
      className={'tl-row' + (active ? ' active' : '') + (isDragging ? ' dragging' : '')}
      onDoubleClick={onPlay}
      onContextMenu={(e) => {
        e.preventDefault()
        onContextMenu(e.clientX, e.clientY)
      }}
    >
      <div className="tl-index" {...(sortable ? { ...attributes, ...listeners } : {})}>
        {sortable ? (
          <span className="drag-handle">
            <IconGrip size={13} />
          </span>
        ) : (
          <>
            <span className="idx-num">{index + 1}</span>
            <button className="idx-play" onClick={onPlay} title="播放">
              {playing ? <span style={{ fontSize: 10 }}>▮▮</span> : <IconPlay size={11} />}
            </button>
          </>
        )}
      </div>

      <div className="tl-main">
        {track.hasCover ? (
          <img className="tl-thumb" src={api.coverUrl(track.id)} alt="" loading="lazy" />
        ) : (
          <div className="tl-thumb placeholder">♪</div>
        )}
        <div className="tl-text">
          <div className="tl-title">{track.title}</div>
          <div className="tl-sub">{track.artist}</div>
        </div>
      </div>

      <div className="tl-cell">{track.album || '—'}</div>
      <div className="tl-cell">{track.format?.toUpperCase() || '—'}</div>
      <div className="tl-dur">{fmtTime(track.duration)}</div>
      <div className="tl-act">
        {onEdit && (
          <button className="icon-btn" title="在剪辑台打开" onClick={onEdit}>
            <IconScissors size={13} />
          </button>
        )}
        <button
          className="icon-btn"
          title="添加到歌单"
          onClick={(e) => {
            const rect = (e.target as HTMLElement).getBoundingClientRect()
            onAdd(rect.left - 190, rect.bottom + 6)
          }}
        >
          <IconPlus size={14} />
        </button>
      </div>
    </div>
  )
}
