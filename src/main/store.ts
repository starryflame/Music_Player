import { EventEmitter } from 'node:events'
import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import { dataDir } from './paths'

export const AUDIO_EXT = new Set([
  '.mp3', '.flac', '.wav', '.m4a', '.aac', '.ogg', '.opus',
  '.wma', '.ape', '.wv', '.aiff', '.aif', '.dsf', '.dff'
])

export const VIDEO_EXT = new Set([
  '.mp4', '.mkv', '.avi', '.mov', '.flv', '.webm', '.ts', '.m4v', '.wmv', '.mpg', '.mpeg'
])

export const KGM_EXT = new Set(['.kgm', '.vpr'])

/**
 * 磁盘目录名是英文（避免非 ASCII 路径问题），界面上一律显示中文。
 * 文件夹歌单的名字取自目录名，所以这里做一次映射。
 */
const FOLDER_DISPLAY: Record<string, string> = {
  'phone-upload': '手机传歌',
  exports: '剪辑输出',
  bilibili: 'B站音频'
}

export interface Track {
  id: string
  path: string
  dir: string
  filename: string
  title: string
  artist: string
  album: string
  duration: number
  format: string
  bitrate: number
  sampleRate: number
  size: number
  mtimeMs: number
  addedAt: number
  hasCover: boolean
}

export type SortMode = 'manual' | 'title' | 'artist' | 'album' | 'added' | 'duration' | 'random'
export type SortDir = 'asc' | 'desc'

export interface Playlist {
  id: string
  name: string
  source: 'folder' | 'manual'
  folderPath?: string
  sortMode: SortMode
  sortDir: SortDir
  randomSeed: number
  createdAt: number
}

export interface PlaylistItem {
  trackId: string
  position: number
  addedAt: number
}

interface Data {
  version: number
  tracks: Track[]
  playlists: Playlist[]
  items: Record<string, PlaylistItem[]>
}

const STEP = 1024
const EMPTY: Data = { version: 1, tracks: [], playlists: [], items: {} }

function mulberry32(seed: number) {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

export class Store extends EventEmitter {
  private file: string
  private data: Data
  private timer: NodeJS.Timeout | null = null

  constructor() {
    super()
    this.file = join(dataDir(), 'library.json')
    this.data = this.load()
  }

  private load(): Data {
    if (!existsSync(this.file)) return { ...EMPTY, tracks: [], playlists: [], items: {} }
    try {
      const raw = JSON.parse(readFileSync(this.file, 'utf-8'))
      return {
        version: raw.version ?? 1,
        tracks: Array.isArray(raw.tracks) ? raw.tracks : [],
        playlists: Array.isArray(raw.playlists) ? raw.playlists : [],
        items: raw.items ?? {}
      }
    } catch {
      const backup = this.file + '.broken-' + Date.now()
      try {
        renameSync(this.file, backup)
      } catch {
        /* ignore */
      }
      return { ...EMPTY, tracks: [], playlists: [], items: {} }
    }
  }

  save(): void {
    if (this.timer) clearTimeout(this.timer)
    this.timer = setTimeout(() => {
      this.timer = null
      this.flush()
    }, 400)
  }

  flush(): void {
    const tmp = this.file + '.tmp'
    writeFileSync(tmp, JSON.stringify(this.data), 'utf-8')
    renameSync(tmp, this.file)
  }

  // ---------- tracks ----------

  get tracks(): Track[] {
    return this.data.tracks
  }

  getTrack(id: string): Track | undefined {
    return this.data.tracks.find((t) => t.id === id)
  }

  getTrackByPath(path: string): Track | undefined {
    return this.data.tracks.find((t) => t.path === path)
  }

  upsertTrack(input: Omit<Track, 'id' | 'addedAt'> & { id?: string }): Track {
    const existing = this.getTrackByPath(input.path)
    if (existing) {
      Object.assign(existing, input, { id: existing.id, addedAt: existing.addedAt })
      this.save()
      return existing
    }
    const track: Track = { ...input, id: input.id ?? randomUUID(), addedAt: Date.now() }
    this.data.tracks.push(track)
    this.save()
    return track
  }

  removeTracks(ids: string[]): void {
    const set = new Set(ids)
    this.data.tracks = this.data.tracks.filter((t) => !set.has(t.id))
    for (const key of Object.keys(this.data.items)) {
      this.data.items[key] = this.data.items[key].filter((i) => !set.has(i.trackId))
    }
    this.save()
  }

  // ---------- playlists ----------

  get playlists(): Playlist[] {
    return this.data.playlists
  }

  getPlaylist(id: string): Playlist | undefined {
    return this.data.playlists.find((p) => p.id === id)
  }

  createPlaylist(name: string, source: 'folder' | 'manual' = 'manual', folderPath?: string): Playlist {
    const playlist: Playlist = {
      id: randomUUID(),
      name,
      source,
      folderPath,
      sortMode: 'manual',
      sortDir: 'asc',
      randomSeed: Math.floor(Math.random() * 1e9),
      createdAt: Date.now()
    }
    this.data.playlists.push(playlist)
    this.data.items[playlist.id] = []
    this.save()
    return playlist
  }

  renamePlaylist(id: string, name: string): void {
    const p = this.getPlaylist(id)
    if (p) {
      p.name = name
      this.save()
    }
  }

  deletePlaylist(id: string): void {
    this.data.playlists = this.data.playlists.filter((p) => p.id !== id)
    delete this.data.items[id]
    this.save()
  }

  ensureFolderPlaylist(folderPath: string): Playlist {
    const found = this.data.playlists.find(
      (p) => p.source === 'folder' && p.folderPath?.toLowerCase() === folderPath.toLowerCase()
    )
    if (found) return found
    const raw = folderPath.split(/[\\/]/).filter(Boolean).pop() ?? ''
    const name = FOLDER_DISPLAY[raw.toLowerCase()] ?? (raw || '未命名文件夹')
    return this.createPlaylist(name, 'folder', folderPath)
  }

  /** 轻量统计，供前端轮询判断是否有变化（不传全量曲库） */
  stats(): { tracks: number; playlists: number; items: number } {
    let items = 0
    for (const id of Object.keys(this.data.items)) items += this.data.items[id].length
    return { tracks: this.data.tracks.length, playlists: this.data.playlists.length, items }
  }

  getItems(playlistId: string): PlaylistItem[] {
    return this.data.items[playlistId] ?? []
  }

  /** 这首歌被哪些歌单收录 */
  playlistsContaining(trackId: string): string[] {
    return Object.keys(this.data.items).filter((playlistId) =>
      (this.data.items[playlistId] ?? []).some((i) => i.trackId === trackId)
    )
  }

  addToPlaylist(playlistId: string, trackIds: string[]): number {
    const items = (this.data.items[playlistId] ??= [])
    const existing = new Set(items.map((i) => i.trackId))
    let pos = items.reduce((m, i) => Math.max(m, i.position), 0)
    let added = 0
    for (const trackId of trackIds) {
      if (existing.has(trackId)) continue
      if (!this.getTrack(trackId)) continue
      pos += STEP
      items.push({ trackId, position: pos, addedAt: Date.now() })
      existing.add(trackId)
      added++
    }
    if (added) {
      const p = this.getPlaylist(playlistId)
      if (p && p.sortMode !== 'manual') p.sortMode = 'manual'
      this.save()
    }
    return added
  }

  removeFromPlaylist(playlistId: string, trackId: string): void {
    const items = this.data.items[playlistId]
    if (!items) return
    this.data.items[playlistId] = items.filter((i) => i.trackId !== trackId)
    this.save()
  }

  /** 用给定顺序重写 position，并切回手动排序 */
  reorder(playlistId: string, orderedTrackIds: string[]): void {
    const p = this.getPlaylist(playlistId)
    if (!p) return
    const now = Date.now()
    this.data.items[playlistId] = orderedTrackIds.map((trackId, idx) => ({
      trackId,
      position: (idx + 1) * STEP,
      addedAt: now
    }))
    p.sortMode = 'manual'
    this.save()
  }

  setSort(playlistId: string, mode: SortMode, dir: SortDir): void {
    const p = this.getPlaylist(playlistId)
    if (!p) return
    p.sortMode = mode
    p.sortDir = dir
    if (mode === 'random') p.randomSeed = Math.floor(Math.random() * 1e9)
    this.save()
  }

  /** 同步文件夹歌单：本目录的曲目按文件名重排，外来手动加入的曲目排在末尾 */
  syncFolderPlaylist(playlistId: string, folderTrackIds: string[]): void {
    const p = this.getPlaylist(playlistId)
    if (!p) return
    const inFolder = new Set(folderTrackIds)
    const previous = this.data.items[playlistId] ?? []
    const foreign = previous
      .filter((i) => !inFolder.has(i.trackId))
      .sort((a, b) => a.position - b.position)
      .map((i) => ({ trackId: i.trackId, addedAt: i.addedAt }))
    const now = Date.now()
    const all = [...folderTrackIds.map((trackId) => ({ trackId, addedAt: now })), ...foreign]
    this.data.items[playlistId] = all.map((item, idx) => ({
      trackId: item.trackId,
      position: (idx + 1) * STEP,
      addedAt: item.addedAt
    }))
    this.save()
  }

  /** 按歌单的排序模式返回曲目 */
  resolvePlaylist(playlistId: string): Track[] {
    const p = this.getPlaylist(playlistId)
    if (!p) return []
    const items = this.getItems(playlistId)
    const tracks = items
      .map((i) => this.getTrack(i.trackId))
      .filter((t): t is Track => Boolean(t))

    if (p.sortMode === 'manual') {
      const order = new Map(items.map((i) => [i.trackId, i.position]))
      return tracks.sort((a, b) => (order.get(a.id) ?? 0) - (order.get(b.id) ?? 0))
    }

    if (p.sortMode === 'random') {
      const rand = mulberry32(p.randomSeed)
      return tracks
        .map((t) => ({ t, k: rand() }))
        .sort((a, b) => a.k - b.k)
        .map((x) => x.t)
    }

    const dirMul = p.sortDir === 'desc' ? -1 : 1
    const keyOf = (t: Track): string | number => {
      switch (p.sortMode) {
        case 'title':
          return t.title
        case 'artist':
          return t.artist
        case 'album':
          return t.album
        case 'duration':
          return t.duration
        default:
          return t.addedAt
      }
    }
    return tracks.sort((a, b) => {
      const ka = keyOf(a)
      const kb = keyOf(b)
      if (typeof ka === 'number' && typeof kb === 'number') return (ka - kb) * dirMul
      return String(ka).localeCompare(String(kb), 'zh-CN') * dirMul
    })
  }
}

let instance: Store | null = null

export function getStore(): Store {
  if (!instance) instance = new Store()
  return instance
}
