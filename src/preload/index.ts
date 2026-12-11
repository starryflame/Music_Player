import { contextBridge, ipcRenderer } from 'electron'

function readPort(): number {
  const arg = process.argv.find((a) => a.startsWith('--mp-port='))
  const value = arg ? Number(arg.split('=')[1]) : 4599
  return Number.isFinite(value) && value > 0 ? value : 4599
}

const api = {
  baseUrl: `http://127.0.0.1:${readPort()}`,
  pickFolder: (): Promise<string | null> => ipcRenderer.invoke('app:pick-folder'),
  reveal: (filePath: string): Promise<void> => ipcRenderer.invoke('app:reveal', filePath),
  openPath: (filePath: string): Promise<void> => ipcRenderer.invoke('app:open-path', filePath),
  openExportDir: (): Promise<string> => ipcRenderer.invoke('app:export-dir'),
  /** 托盘菜单里的播放控制（toggle / next / prev），返回取消订阅函数 */
  onTrayCommand: (cb: (cmd: 'toggle' | 'next' | 'prev') => void): (() => void) => {
    const listener = (_e: unknown, cmd: 'toggle' | 'next' | 'prev'): void => cb(cmd)
    ipcRenderer.on('mp:tray-command', listener)
    return () => {
      ipcRenderer.removeListener('mp:tray-command', listener)
    }
  }
}

contextBridge.exposeInMainWorld('mp', api)

export type MpApi = typeof api
