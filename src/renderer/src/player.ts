import { create } from 'zustand'
import { api } from './api'
import type { Track } from './types'

export const audio = new Audio()
audio.preload = 'auto'

export type PlaybackMode = 'sequence' | 'repeat-all' | 'repeat-one' | 'shuffle'

interface PlayerState {
  queue: Track[]
  index: number
  playing: boolean
  time: number
  duration: number
  volume: number
  muted: boolean
  mode: PlaybackMode
  contextName: string
  playQueue: (tracks: Track[], startIndex: number, contextName?: string) => void
  playSingle: (track: Track) => void
  toggle: () => void
  next: (auto?: boolean) => void
  prev: () => void
  seek: (t: number) => void
  setVolume: (v: number) => void
  toggleMute: () => void
  cycleMode: () => void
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
  mode: 'repeat-all',
  contextName: '',

  playQueue: (tracks, startIndex, contextName) => {
    if (!tracks.length) return
    const idx = Math.max(0, Math.min(startIndex, tracks.length - 1))
    const selected = tracks[idx]
    const queue = get().mode === 'shuffle'
      ? shuffleAfter(selected, tracks.filter((track) => track.id !== selected.id))
      : tracks
    const queueIndex = 0
    set({ queue, index: queueIndex, contextName: contextName ?? get().contextName })
    const track = queue[queueIndex]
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
    const { queue, index, mode } = get()
    if (!queue.length) return
    if (auto && mode === 'repeat-one') {
      audio.currentTime = 0
      void audio.play()
      return
    }
    let nextQueue = queue
    let nextIndex = index + 1
    if (nextIndex >= queue.length) {
      if (mode === 'sequence' && auto) {
        set({ playing: false })
        audio.pause()
        return
      }
      if (mode === 'shuffle') {
        const lastTrack = queue[index]
        nextQueue = shuffleCycle(queue, lastTrack)
        nextIndex = 0
      } else if (mode === 'repeat-all') {
        nextIndex = 0
      } else {
        set({ playing: false })
        audio.pause()
        return
      }
    }
    const track = nextQueue[nextIndex]
    set({ queue: nextQueue, index: nextIndex, time: 0, duration: track.duration || 0 })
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

  cycleMode: () =>
    set((s) => {
      const modes: PlaybackMode[] = ['sequence', 'repeat-all', 'repeat-one', 'shuffle']
      const mode = modes[(modes.indexOf(s.mode) + 1) % modes.length]
      if (mode === 'shuffle' && s.index >= 0 && s.queue.length > 1) {
        const current = s.queue[s.index]
        return {
          mode,
          queue: shuffleAfter(current, s.queue.filter((track) => track.id !== current.id)),
          index: 0
        }
      }
      return { mode }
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

function shuffleAfter(current: Track | undefined, remaining: Track[]): Track[] {
  const shuffled = [...remaining]
  for (let i = shuffled.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1))
    ;[shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]]
  }
  return current ? [current, ...shuffled] : shuffled
}

function shuffleCycle(queue: Track[], previous: Track): Track[] {
  const shuffled = shuffleAfter(undefined, [...queue])
  if (shuffled.length > 1 && shuffled[0].id === previous.id) {
    const swapIndex = 1 + Math.floor(Math.random() * (shuffled.length - 1))
    ;[shuffled[0], shuffled[swapIndex]] = [shuffled[swapIndex], shuffled[0]]
  }
  return shuffled
}
