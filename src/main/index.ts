import { app, BrowserWindow, dialog, ipcMain, shell } from 'electron'
import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { startServer } from './server'
import { startLanServer } from './uploadServer'
import { defaultExportDir, isDev } from './paths'
import { getStore } from './store'

const DEV_PORT = 4599

// ---------- 启动日志：打包后没有控制台，出问题只能靠文件排查 ----------
let logPath = ''
function log(...args: unknown[]): void {
  const line = `[${new Date().toLocaleString('zh-CN', { hour12: false })}] ${args
    .map((a) => (typeof a === 'string' ? a : JSON.stringify(a)))
    .join(' ')}`
  try {
    if (!logPath) {
      const dir = join(app.getPath('userData'), 'logs')
      mkdirSync(dir, { recursive: true })
      logPath = join(dir, 'main.log')
    }
    appendFileSync(logPath, line + '\n')
  } catch {
    /* 日志失败不影响启动 */
  }
  if (isDev) console.log(line)
}

// ---------- 启动状态：上一次没成功显示窗口，这次就自动降级到安全模式 ----------
interface BootState {
  shown: boolean
  safeMode: boolean
  at: number
}

function bootStateFile(): string {
  return join(app.getPath('userData'), 'boot-state.json')
}

function readBootState(): BootState | null {
  try {
    return JSON.parse(readFileSync(bootStateFile(), 'utf-8')) as BootState
  } catch {
    return null
  }
}

function writeBootState(state: BootState): void {
  try {
    writeFileSync(bootStateFile(), JSON.stringify(state), 'utf-8')
  } catch {
    /* ignore */
  }
}

const prevBoot = readBootState()
// 默认就走安全模式：这台机器上带 Chromium 沙箱 + GPU 合成时，窗口会卡在首次绘制不出来。
// 本程序只加载本地页面和 127.0.0.1 接口，关掉沙箱换取「一定能打开」是值得的。
// 想回到正常模式：设环境变量 MP_NORMAL_MODE=1
const normalMode = process.env.MP_NORMAL_MODE === '1' || process.env.MP_ENABLE_GPU === '1'
const safeMode = !normalMode

if (!normalMode) {
  // 显卡驱动异常 / 远程桌面 / 受限环境里，GPU 合成经常会拖死首次绘制
  app.disableHardwareAcceleration()
  app.commandLine.appendSwitch('disable-gpu')
  app.commandLine.appendSwitch('disable-gpu-compositing')
}
if (safeMode) {
  // 安全模式：连 Chromium 沙箱一起关掉，绕开 GPU 辅助进程被系统拒绝的情况
  app.commandLine.appendSwitch('no-sandbox')
}

writeBootState({ shown: false, safeMode, at: Date.now() })

log('---- 启动 ----')
log('version', app.getVersion(), 'packaged', app.isPackaged)
log('safeMode', safeMode, 'normalMode', normalMode, 'prevBoot', prevBoot ? JSON.stringify(prevBoot) : 'none')

let mainWindow: BrowserWindow | null = null
let apiBase = ''

function revealWindow(reason: string): void {
  if (!mainWindow || mainWindow.isDestroyed()) {
    log('reveal skipped (' + reason + '): no window')
    return
  }
  const state = `visible=${mainWindow.isVisible()} loading=${mainWindow.webContents.isLoading()}`
  if (mainWindow.isVisible()) {
    log('reveal skipped (' + reason + '): already visible, ' + state)
    return
  }
  log('reveal (' + reason + '): before ' + state)
  mainWindow.show()
  mainWindow.focus()
  log('reveal (' + reason + '): after visible=' + mainWindow.isVisible())
  if (mainWindow.isVisible()) {
    writeBootState({ shown: true, safeMode, at: Date.now() })
  }
}

function createWindow(port: number): void {
  log('creating window, api port', port)
  mainWindow = new BrowserWindow({
    width: 1320,
    height: 860,
    minWidth: 1000,
    minHeight: 640,
    show: false,
    backgroundColor: '#0e0e13',
    autoHideMenuBar: true,
    titleBarStyle: 'hidden',
    titleBarOverlay: {
      color: '#0e0e13',
      symbolColor: '#9c9cab',
      height: 38
    },
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      additionalArguments: [`--mp-port=${port}`],
      contextIsolation: true,
      sandbox: false
    }
  })

  // 三条兜底：正常靠 ready-to-show，绘制不出来就靠加载完成或超时强制显示
  mainWindow.once('ready-to-show', () => {
    log('event ready-to-show')
    revealWindow('ready-to-show')
  })

  mainWindow.webContents.once('did-finish-load', () => {
    log('event did-finish-load')
    setTimeout(() => revealWindow('did-finish-load'), 120)
  })

  setTimeout(() => revealWindow('timeout-2.5s'), 2500)

  mainWindow.webContents.on('did-fail-load', (_e, code, desc, url) => {
    log('did-fail-load', code, desc, url)
    revealWindow('did-fail-load')
  })

  mainWindow.webContents.on('render-process-gone', (_e, details) => {
    log('render-process-gone', JSON.stringify(details))
    revealWindow('render-gone')
  })

  mainWindow.webContents.on('console-message', (_e, level, message) => {
    log('renderer-console', level, String(message).slice(0, 200).replace(/\n/g, ' '))
  })

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    void shell.openExternal(url)
    return { action: 'deny' }
  })

  const devUrl = process.env['ELECTRON_RENDERER_URL']
  if (isDev && devUrl) {
    log('loading dev url', devUrl)
    void mainWindow.loadURL(devUrl)
  } else {
    const file = join(__dirname, '../renderer/index.html')
    log('loading file', file)
    void mainWindow.loadFile(file).catch((e) => log('loadFile 失败', String(e)))
  }
}

function registerIpc(): void {
  ipcMain.handle('app:base-url', () => apiBase)

  ipcMain.handle('app:pick-folder', async () => {
    const result = await dialog.showOpenDialog(mainWindow!, {
      title: '选择音乐文件夹',
      properties: ['openDirectory']
    })
    if (result.canceled || !result.filePaths.length) return null
    const store = getStore()
    const root = result.filePaths[0]
    const last = store.playlists.find((p) => p.folderPath === root)
    if (last) store.flush()
    return root
  })

  ipcMain.handle('app:reveal', async (_e, filePath: string) => {
    if (filePath) shell.showItemInFolder(filePath)
  })

  ipcMain.handle('app:open-path', async (_e, filePath: string) => {
    if (filePath) await shell.openPath(filePath)
  })

  ipcMain.handle('app:export-dir', async () => {
    const dir = defaultExportDir()
    await shell.openPath(dir)
    return dir
  })
}

const gotLock = app.requestSingleInstanceLock()
log('single instance lock', gotLock)

if (!gotLock) {
  log('已有实例在运行，本次启动直接退出（旧实例会自己显示窗口）')
  app.quit()
} else {
  app.on('second-instance', () => {
    log('second-instance 事件')
    if (mainWindow && !mainWindow.isDestroyed()) {
      if (mainWindow.isMinimized()) mainWindow.restore()
      revealWindow('second-instance')
    }
  })

  app.whenReady().then(async () => {
    getStore()
    registerIpc()

    const desiredPort = isDev ? Number(process.env['MP_PORT'] ?? DEV_PORT) : 0
    try {
      const { port } = await startServer(desiredPort)
      apiBase = `http://127.0.0.1:${port}`
      log('api listening', apiBase)
    } catch (e) {
      log('内嵌服务启动失败', String(e))
      apiBase = `http://127.0.0.1:${desiredPort}`
    }

    const port = Number(apiBase.split(':').pop()) || desiredPort

    // 手机传歌：单独一个只做上传的局域网服务，不暴露主 API
    try {
      const lan = await startLanServer()
      log('lan ready', lan.url)
    } catch (e) {
      log('手机传歌服务启动失败', String(e))
    }

    createWindow(port)

    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) createWindow(Number(apiBase.split(':').pop()))
    })
  })

  app.on('window-all-closed', () => {
    log('window-all-closed')
    if (process.platform !== 'darwin') app.quit()
  })

  app.on('before-quit', () => {
    log('before-quit')
    try {
      getStore().flush()
    } catch {
      /* ignore */
    }
  })

  process.on('uncaughtException', (e) => log('uncaughtException', String(e?.stack ?? e)))
  process.on('unhandledRejection', (e) => log('unhandledRejection', String(e)))
}
