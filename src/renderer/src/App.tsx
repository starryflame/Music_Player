import { useEffect, useState } from 'react'
import TitleBar from './components/TitleBar'
import Sidebar from './components/Sidebar'
import LibraryView from './components/LibraryView'
import EditorView from './components/EditorView'
import PlayerBar from './components/PlayerBar'
import ScanModal from './components/ScanModal'
import Toasts from './components/Toasts'
import { useLib } from './store'
import { usePlayer } from './player'

export default function App() {
  const view = useLib((s) => s.view)
  const init = useLib((s) => s.init)
  const openEditor = useLib((s) => s.openEditor)
  const [scanOpen, setScanOpen] = useState(false)

  useEffect(() => {
    void init()
  }, [init])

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

  return (
    <div className="app">
      <TitleBar onOpenScan={() => setScanOpen(true)} onOpenEditor={() => openEditor()} />
      <Sidebar onOpenScan={() => setScanOpen(true)} />
      <main className="main">{view.type === 'editor' ? <EditorView /> : <LibraryView />}</main>
      <PlayerBar />
      <Toasts />
      {scanOpen && <ScanModal onClose={() => setScanOpen(false)} />}
    </div>
  )
}
