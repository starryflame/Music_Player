import { create } from 'zustand'
import { api, BASE } from './api'
import type { Playlist, Track } from './types'

export type View = { type: 'library' } | { type: 'playlist'; id: string } | { type: 'editor'; trackId?: string }

interface LibState {
  tracks: Track[]
  playlists: Playlist[]
  view: View
  currentTracks: Track[]
  currentPlaylist: Playlist | null
  loading: boolean
  ready: boolean
  init: () => Promise<void>
  refresh: () => Promise<void>
  openLibrary: () => void
  openPlaylist: (id: string) => Promise<void>
  openEditor: (trackId?: string) => void
  createPlaylist: (name: string) => Promise<Playlist | null>
  deletePlaylist: (id: string) => Promise<void>
  renamePlaylist: (id: string, name: string) => Promise<void>
  setPlaylistTracks: (id: string, tracks: Track[]) => void
}

export const useLib = create<LibState>((set, get) => ({
  tracks: [],
  playlists: [],
  view: { type: 'library' },
  currentTracks: [],
  currentPlaylist: null,
  loading: false,
  ready: false,

  init: async () => {
    set({ loading: true })
    try {
      const state = await api.state()
      set({ tracks: state.tracks, playlists: state.playlists, currentTracks: state.tracks })
      const { view } = get()
      if (view.type === 'playlist') await get().openPlaylist(view.id)
      set({ ready: true })
    } catch (e) {
      pushToast('无法连接本地服务: ' + (e instanceof Error ? e.message : String(e)), 'error')
    } finally {
      set({ loading: false })
    }
  },

  refresh: async () => {
    const state = await api.state()
    set({ tracks: state.tracks, playlists: state.playlists })
    const { view } = get()
    if (view.type === 'playlist') await get().openPlaylist(view.id)
    else if (view.type === 'library') set({ currentTracks: state.tracks })
  },

  openLibrary: () => {
    set({ view: { type: 'library' }, currentTracks: get().tracks, currentPlaylist: null })
  },

  openPlaylist: async (id) => {
    try {
      const { playlist, tracks } = await api.playlist(id)
      set({ view: { type: 'playlist', id }, currentPlaylist: playlist, currentTracks: tracks })
    } catch (e) {
      pushToast(e instanceof Error ? e.message : String(e), 'error')
      get().openLibrary()
    }
  },

  openEditor: (trackId) => {
    set({ view: { type: 'editor', trackId } })
  },

  createPlaylist: async (name) => {
    try {
      const playlist = await api.createPlaylist(name)
      set({ playlists: [...get().playlists, { ...playlist, trackCount: 0 }] })
      await get().openPlaylist(playlist.id)
      return playlist
    } catch (e) {
      pushToast(e instanceof Error ? e.message : String(e), 'error')
      return null
    }
  },

  deletePlaylist: async (id) => {
    await api.deletePlaylist(id)
    set({ playlists: get().playlists.filter((p) => p.id !== id) })
    if (get().view.type === 'playlist' && (get().view as any).id === id) get().openLibrary()
  },

  renamePlaylist: async (id, name) => {
    await api.patchPlaylist(id, { name })
    set({
      playlists: get().playlists.map((p) => (p.id === id ? { ...p, name } : p)),
      currentPlaylist:
        get().currentPlaylist?.id === id ? { ...get().currentPlaylist!, name } : get().currentPlaylist
    })
  },

  setPlaylistTracks: (id, tracks) => {
    set({
      currentTracks: tracks,
      playlists: get().playlists.map((p) => (p.id === id ? { ...p, trackCount: tracks.length } : p))
    })
  }
}))

export interface Toast {
  id: number
  text: string
  kind: 'info' | 'error' | 'success'
}

interface UiState {
  toasts: Toast[]
  search: string
  addTarget: Track | null
  setSearch: (s: string) => void
  setAddTarget: (t: Track | null) => void
  dismiss: (id: number) => void
}

let toastId = 1

export const useUi = create<UiState>((set) => ({
  toasts: [],
  search: '',
  addTarget: null,
  setSearch: (search) => set({ search }),
  setAddTarget: (addTarget) => set({ addTarget }),
  dismiss: (id) => set({ toasts: useUi.getState().toasts.filter((t) => t.id !== id) })
}))

export function pushToast(text: string, kind: Toast['kind'] = 'info'): void {
  const id = toastId++
  useUi.setState({ toasts: [...useUi.getState().toasts, { id, text, kind }] })
  setTimeout(() => useUi.getState().dismiss(id), kind === 'error' ? 6000 : 3200)
}

export { BASE }
