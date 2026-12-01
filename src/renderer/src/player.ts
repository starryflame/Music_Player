import { create } from 'zustand'
import { api } from './api'
import type { Track } from './types'

export const audio = new Audio()
audio.preload = 'auto'

export type RepeatMode = 'off' | 'all' | 'one'

interface PlayerState {
  queue: Track[]
  index: number
  playing: boolean
  time: number
  duration: number
  volume: number
  muted: boolean
  shuffle: boolean
  repeat: RepeatMode
  contextName: string
  playQueue: (tracks: Track[], startIndex: number, contextName?: string) => void
  playSingle: (track: Track) => void
  toggle: () => void
  next: (auto?: boolean) => void
  prev: () => void
  seek: (t: number) => void
  setVolume: (v: number) => void
  toggleMute: () => void
  toggleShuffle: () => void
  cycleRepeat: () => void
  removeFromQueue: (trackId: string) => void
  clearQueue: () => void
}

export const usePlayer = create<PlayerState>((set, get) => ({
  queue: [],
  index: -1,
  playing: false,
  time: 0,
  duration: 0,
  volume: Number(localStorage.getItem('mp.volume') ?? 0.8),
  muted: false,
  shuffle: false,
  repeat: 'off',
  contextName: '',

  playQueue: (tracks, startIndex, contextName) => {
    if (!tracks.length) return
    const idx = Math.max(0, Math.min(startIndex, tracks.length - 1))
    set({ queue: tracks, index: idx, contextName: contextName ?? get().contextName })
    const track = tracks[idx]
    audio.src = api.streamUrl(track.id)
    audio.currentTime = 0
    void audio.play().catch(() => set({ playing: false }))
    set({ playing: true, time: 0, duration: track.duration || 0 })
  },

  playSingle: (track) => {
    get().playQueue([track], 0, track.title)
  },

  toggle: () => {
    const { queue, index } = get()
    if (index < 0 || !queue.length) return
    if (audio.paused) {
      void audio.play().catch(() => set({ playing: false }))
      set({ playing: true })
    } else {
      audio.pause()
      set({ playing: false })
    }
  },

  next: (auto = false) => {
    const { queue, index, shuffle, repeat } = get()
    if (!queue.length) return
    if (auto && repeat === 'one') {
      audio.currentTime = 0
      void audio.play()
      return
    }
    let nextIndex: number
    if (shuffle && queue.length > 1) {
      do {
        nextIndex = Math.floor(Math.random() * queue.length)
      } while (nextIndex === index)
    } else {
      nextIndex = index + 1
    }
    if (nextIndex >= queue.length) {
      if (repeat === 'all' || !auto) nextIndex = 0
      else {
        set({ playing: false })
        audio.pause()
        return
      }
    }
    const track = queue[nextIndex]
    set({ index: nextIndex, time: 0, duration: track.duration || 0 })
    audio.src = api.streamUrl(track.id)
    void audio.play().catch(() => set({ playing: false }))
    set({ playing: true })
  },

  prev: () => {
    const { queue, index } = get()
    if (!queue.length) return
    if (audio.currentTime > 3) {
      audio.currentTime = 0
      return
    }
    const prevIndex = index - 1 < 0 ? queue.length - 1 : index - 1
    const track = queue[prevIndex]
    set({ index: prevIndex, time: 0, duration: track.duration || 0 })
    audio.src = api.streamUrl(track.id)
    void audio.play().catch(() => set({ playing: false }))
    set({ playing: true })
  },

  seek: (t) => {
    if (Number.isFinite(t)) {
      audio.currentTime = Math.max(0, t)
      set({ time: t })
    }
  },

  setVolume: (v) => {
    const vol = Math.max(0, Math.min(1, v))
    audio.volume = vol
    audio.muted = false
    localStorage.setItem('mp.volume', String(vol))
    set({ volume: vol, muted: false })
  },

  toggleMute: () => {
    const muted = !get().muted
    audio.muted = muted
    set({ muted })
  },

  // 随机与单曲循环语义冲突（随机管顺序、单曲循环管重复），互斥处理
  toggleShuffle: () =>
    set((s) => {
      const shuffle = !s.shuffle
      return { shuffle, repeat: shuffle && s.repeat === 'one' ? 'off' : s.repeat }
    }),

  cycleRepeat: () =>
    set((s) => {
      const repeat: RepeatMode = s.repeat === 'off' ? 'all' : s.repeat === 'all' ? 'one' : 'off'
      return { repeat, shuffle: repeat === 'one' ? false : s.shuffle }
    }),

  removeFromQueue: (trackId) => {
    const { queue, index } = get()
    const pos = queue.findIndex((t) => t.id === trackId)
    if (pos < 0) return
    const nextQueue = queue.filter((t) => t.id !== trackId)
    const nextIndex = pos < index ? index - 1 : pos === index ? Math.min(index, nextQueue.length - 1) : index
    set({ queue: nextQueue, index: nextIndex })
  },

  clearQueue: () => {
    audio.pause()
    audio.removeAttribute('src')
    set({ queue: [], index: -1, playing: false, time: 0, duration: 0 })
  }
}))

audio.volume = usePlayer.getState().volume
audio.muted = usePlayer.getState().muted

audio.addEventListener('timeupdate', () => {
  usePlayer.setState({ time: audio.currentTime })
})

audio.addEventListener('durationchange', () => {
  if (Number.isFinite(audio.duration) && audio.duration > 0) {
    usePlayer.setState({ duration: audio.duration })
  }
})

audio.addEventListener('play', () => usePlayer.setState({ playing: true }))
audio.addEventListener('pause', () => usePlayer.setState({ playing: false }))
audio.addEventListener('ended', () => usePlayer.getState().next(true))
audio.addEventListener('error', () => {
  const { queue, index } = usePlayer.getState()
  const track = queue[index]
  if (track) {
    console.warn('播放失败:', track.title, audio.error?.code)
  }
  usePlayer.setState({ playing: false })
})
