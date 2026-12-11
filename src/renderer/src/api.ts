import type {
  BiliQrPoll,
  BiliStatus,
  BiliVideo,
  Job,
  Playlist,
  Segment,
  SortDir,
  SortMode,
  Track
} from './types'

const fallbackBase = (() => {
  const q = new URLSearchParams(location.search).get('api')
  return q || 'http://127.0.0.1:4599'
})()

export const BASE = window.mp?.baseUrl ?? fallbackBase

async function req<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(BASE + path, {
    ...init,
    headers: {
      'Content-Type': 'application/json',
      ...(init?.headers ?? {})
    }
  })
  if (!res.ok) {
    let msg = `请求失败 ${res.status}`
    try {
      const data = await res.json()
      if (data?.error) msg = data.error
    } catch {
      /* ignore */
    }
    throw new Error(msg)
  }
  return (await res.json()) as T
}

export const api = {
  state: () => req<{ tracks: Track[]; playlists: Playlist[] }>('/api/state'),
  playlist: (id: string) => req<{ playlist: Playlist; tracks: Track[] }>(`/api/playlists/${id}`),
  createPlaylist: (name: string) =>
    req<Playlist>('/api/playlists', { method: 'POST', body: JSON.stringify({ name }) }),
  patchPlaylist: (id: string, body: { name?: string; sortMode?: SortMode; sortDir?: SortDir }) =>
    req<{ playlist: Playlist; tracks: Track[] }>(`/api/playlists/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(body)
    }),
  deletePlaylist: (id: string) => req<{ ok: boolean }>(`/api/playlists/${id}`, { method: 'DELETE' }),
  addTracks: (id: string, trackIds: string[]) =>
    req<{ added: number; tracks: Track[] }>(`/api/playlists/${id}/tracks`, {
      method: 'POST',
      body: JSON.stringify({ trackIds })
    }),
  removeTrack: (id: string, trackId: string) =>
    req<{ tracks: Track[] }>(`/api/playlists/${id}/tracks/${trackId}`, { method: 'DELETE' }),
  removeFromLibrary: (trackId: string) =>
    req<{ ok: boolean }>(`/api/tracks/${trackId}`, { method: 'DELETE' }),
  memberships: (trackId: string) =>
    req<{ playlistIds: string[] }>(`/api/tracks/${trackId}/playlists`),
  reorder: (id: string, trackIds: string[]) =>
    req<{ tracks: Track[] }>(`/api/playlists/${id}/reorder`, {
      method: 'POST',
      body: JSON.stringify({ trackIds })
    }),
  scan: (root: string, opts: { decryptKgm: boolean; includeVideo: boolean }) =>
    req<{ jobId: string }>('/api/library/scan', {
      method: 'POST',
      body: JSON.stringify({ root, ...opts })
    }),
  job: (id: string) => req<Job>(`/api/jobs/${id}`),
  lan: () =>
    req<{ enabled: boolean; url: string; port: number; inbox: string; error?: string }>('/api/lan'),
  lanQr: () => `${BASE}/api/lan/qr?t=${Date.now()}`,
  stats: () => req<{ tracks: number; playlists: number; items: number }>('/api/stats'),
  prepare: (trackId: string) =>
    req<{ track: Track; duration: number; hasVideo: boolean; transcoded: boolean; url: string }>(
      '/api/editor/prepare',
      { method: 'POST', body: JSON.stringify({ trackId }) }
    ),
  waveform: (trackId: string, buckets = 1600) =>
    req<{ peaks: number[] }>(`/api/waveform/${trackId}?buckets=${buckets}`),
  render: (body: {
    trackId: string
    segments: { start: number; end: number }[]
    format: string
    fadeIn?: number
    fadeOut?: number
    crossfade?: number
    outputName?: string
  }) => req<{ jobId: string; outputPath: string }>('/api/editor/render', { method: 'POST', body: JSON.stringify(body) }),
  extract: (body: { trackId: string; format: string; outputName?: string }) =>
    req<{ jobId: string; outputPath: string }>('/api/editor/extract', {
      method: 'POST',
      body: JSON.stringify(body)
    }),
  // ---------- B 站 ----------
  biliStatus: () => req<BiliStatus>('/api/bili/status'),
  biliQr: () => req<{ key: string; svg: string }>('/api/bili/login/qr', { method: 'POST', body: '{}' }),
  biliPoll: (key: string) => req<BiliQrPoll>(`/api/bili/login/poll?key=${encodeURIComponent(key)}`),
  biliLogout: () => req<{ ok: boolean }>('/api/bili/logout', { method: 'POST', body: '{}' }),
  biliParse: (url: string) =>
    req<BiliVideo>('/api/bili/parse', { method: 'POST', body: JSON.stringify({ url }) }),
  biliDownload: (body: {
    bvid: string
    cid: number
    title: string
    part?: string
    author?: string
    cover?: string
    url?: string
  }) => req<{ jobId: string }>('/api/bili/download', { method: 'POST', body: JSON.stringify(body) }),
  streamUrl: (id: string) => `${BASE}/api/stream/${id}`,
  coverUrl: (id: string) => `${BASE}/api/cover/${id}`,
  absolute: (path: string) => (path.startsWith('http') ? path : BASE + path)
}

export function fmtTime(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return '--:--'
  const total = Math.floor(seconds)
  const h = Math.floor(total / 3600)
  const m = Math.floor((total % 3600) / 60)
  const s = total % 60
  if (h > 0) return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`
  return `${m}:${String(s).padStart(2, '0')}`
}

export function fmtTimeMs(seconds: number): string {
  if (!Number.isFinite(seconds)) return '0:00.000'
  const m = Math.floor(seconds / 60)
  const s = seconds % 60
  return `${m}:${s.toFixed(3).padStart(6, '0')}`
}
