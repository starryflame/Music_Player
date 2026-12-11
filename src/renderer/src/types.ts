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
  trackCount?: number
}

export interface Job {
  id: string
  type: string
  status: 'running' | 'done' | 'error'
  progress: number
  message: string
  result?: any
  error?: string
}

export interface Segment {
  id: string
  start: number
  end: number
}

declare global {
  interface Window {
    mp?: {
      baseUrl: string
      pickFolder: () => Promise<string | null>
      reveal: (p: string) => Promise<void>
      openPath: (p: string) => Promise<void>
      openExportDir: () => Promise<string>
      onTrayCommand: (cb: (cmd: 'toggle' | 'next' | 'prev') => void) => () => void
    }
  }
}
