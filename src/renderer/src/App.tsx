import { useEffect, useState } from 'react'
import TitleBar from './components/TitleBar'
import Sidebar from './components/Sidebar'
import LibraryView from './components/LibraryView'
import EditorView from './components/EditorView'
import PlayerBar from './components/PlayerBar'
import ScanModal from './components/ScanModal'
import PhoneUpload from './components/PhoneUpload'
import BiliModal from './components/BiliModal'
import Toasts from './components/Toasts'
import { useLib } from './store'
import { usePlayer } from './player'
import { api } from './api'

export default function App() {
  const view = useLib((s) => s.view)
  const init = useLib((s) => s.init)
  const openEditor = useLib((s) => s.openEditor)
  const [scanOpen, setScanOpen] = useState(false)
  const [phoneOpen, setPhoneOpen] = useState(false)
  const [biliOpen, setBiliOpen] = useState(false)

  useEffect(() => {
    void init()
  }, [init])

  // 后端数据可能被外部改动（比如手机传歌、解密入库），轻量轮询，有变化就刷新
  useEffect(() => {
    let last: string | null = null
    const tick = async () => {
      try {
        const s = await api.stats()
        const key = `${s.tracks}:${s.playlists}:${s.items}`
        if (last !== null && key !== last) void useLib.getState().refresh()
        last = key
      } catch {
        /* 服务未就绪时忽略 */
      }
    }
    void tick()
    const timer = window.setInterval(tick, 4000)
    return () => window.clearInterval(timer)
  }, [])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement
      const typing =
        target?.tagName === 'INPUT' || target?.tagName === 'TEXTAREA' || target?.tagName === 'SELECT'
      if (e.code === 'Space' && !typing) {
        e.preventDefault()
        usePlayer.getState().toggle()
      }
      if (e.code === 'ArrowRight' && !typing && e.ctrlKey) {
        e.preventDefault()
        usePlayer.getState().next(false)
      }
      if (e.code === 'ArrowLeft' && !typing && e.ctrlKey) {
        e.preventDefault()
        usePlayer.getState().prev()
      }
      if (e.key === 'o' && e.ctrlKey) {
        e.preventDefault()
        setScanOpen(true)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  // 托盘右键菜单里的播放控制
  useEffect(() => {
    const off = window.mp?.onTrayCommand((cmd) => {
      const p = usePlayer.getState()
      if (cmd === 'toggle') p.toggle()
      else if (cmd === 'next') p.next(false)
      else if (cmd === 'prev') p.prev()
    })
    return () => off?.()
  }, [])

  return (
    <div className="app">
      <TitleBar
        onOpenScan={() => setScanOpen(true)}
        onOpenEditor={() => openEditor()}
        onOpenPhone={() => setPhoneOpen(true)}
        onOpenBili={() => setBiliOpen(true)}
      />
      <Sidebar onOpenScan={() => setScanOpen(true)} onOpenBili={() => setBiliOpen(true)} />
      <main className="main">{view.type === 'editor' ? <EditorView /> : <LibraryView onImport={() => setScanOpen(true)} />}</main>
      <PlayerBar />
      <Toasts />
      {scanOpen && <ScanModal onClose={() => setScanOpen(false)} />}
      {phoneOpen && <PhoneUpload onClose={() => setPhoneOpen(false)} />}
      {biliOpen && <BiliModal onClose={() => setBiliOpen(false)} />}
    </div>
  )
}
