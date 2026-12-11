import { app, BrowserWindow, dialog, ipcMain, Notification, shell } from 'electron'
import { appendFileSync, copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { startServer } from './server'
import { startLanServer } from './uploadServer'
import { defaultExportDir, isDev, migrateLegacyLayout, portableDataDir } from './paths'
import { getStore } from './store'
import { createAppTray, destroyAppTray, type TrayCommand } from './tray'

const DEV_PORT = 4599

// ---------- 便携模式：userData（曲库 / 缓存 / 配置 / 日志）整体指到 exe 旁边 ----------
// 必须在任何 getPath('userData') 之前执行，否则缓存已经把 C 盘那个角落写出来了
const portableDir = portableDataDir()
if (portableDir) {
  app.setPath('userData', portableDir)
  migrateLegacyLayout(portableDir)
  migrateLibrary(portableDir)
}

/** 首次在便携目录运行时，把旧的 AppData 曲库复制过来，免得用户以为歌单丢了 */
function migrateLibrary(root: string): void {
  try {
    const targetDir = join(root, 'data')
    const target = join(targetDir, 'library.json')
    if (existsSync(target)) return
    const candidates = [app.getName(), 'music-player']
    for (const name of candidates) {
      const old = join(app.getPath('appData'), name, 'data', 'library.json')
      if (!existsSync(old)) continue
      mkdirSync(targetDir, { recursive: true })
      copyFileSync(old, target)
      log('已把旧曲库复制到便携目录', old, '→', target)
      return
    }
  } catch (e) {
    log('旧曲库迁移失败（不影响启动）', String(e))
  }
}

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
// 默认走硬件加速（首帧快、波形滚动顺）。
// 只有两种情况降级到安全模式：
//   1) 上一次启动没能把窗口显示出来（boot-state.json 里 shown=false）——说明 GPU 合成把首次绘制卡死了
//   2) 手动排障：MP_SAFE_MODE=1
// 想无视上次的失败记录、强制正常模式：MP_NORMAL_MODE=1 或 MP_ENABLE_GPU=1
const forceSafe = process.env.MP_SAFE_MODE === '1'
const forceNormal = process.env.MP_NORMAL_MODE === '1' || process.env.MP_ENABLE_GPU === '1'
const lastBootFailed = prevBoot !== null && prevBoot.shown === false
const safeMode = forceNormal ? false : forceSafe || lastBootFailed

if (safeMode) {
  // 显卡驱动异常 / 远程桌面 / 受限环境里的兜底：放弃 GPU 合成，连沙箱一起关掉，
  // 绕开 GPU 辅助进程被系统拒绝导致窗口画不出来的情况
  app.disableHardwareAcceleration()
  app.commandLine.appendSwitch('disable-gpu')
  app.commandLine.appendSwitch('disable-gpu-compositing')
  app.commandLine.appendSwitch('no-sandbox')
}

writeBootState({ shown: false, safeMode, at: Date.now() })

// 托盘通知 / 任务栏归类需要一个固定的 AppUserModelID，打包配置里的 appId 与此保持一致
if (process.platform === 'win32') app.setAppUserModelId('com.local.musicplayer')

log('---- 启动 ----')
log('version', app.getVersion(), 'packaged', app.isPackaged)
log('便携模式', portableDir ? portableDir : '关闭（数据在 AppData）', 'userData', app.getPath('userData'))
log('safeMode', safeMode, 'lastBootFailed', lastBootFailed, 'prevBoot', prevBoot ? JSON.stringify(prevBoot) : 'none')

let mainWindow: BrowserWindow | null = null
let apiBase = ''
// 是否处于真正的退出流程中。点右上角叉只会隐藏窗口，只有托盘菜单「退出」才把它置为 true
let isQuitting = false

function currentPort(): number {
  return Number(apiBase.split(':').pop()) || DEV_PORT
}

/** 把窗口叫回前台；窗口已被销毁（比如渲染进程崩了）就重建一个 */
function showMainWindow(reason = 'show'): void {
  if (!mainWindow || mainWindow.isDestroyed()) {
    log('showMainWindow(' + reason + '): 窗口不存在，重建')
    createWindow(currentPort())
    return
  }
  if (mainWindow.isMinimized()) mainWindow.restore()
  revealWindow(reason)
}

function sendTrayCommand(cmd: TrayCommand): void {
  if (!mainWindow || mainWindow.isDestroyed()) return
  mainWindow.webContents.send('mp:tray-command', cmd)
}

// ---------- 首次隐藏到托盘时给个提示，避免用户以为程序被关掉了 ----------
function trayHintFile(): string {
  return join(app.getPath('userData'), 'tray-hint.json')
}

let trayHintState: boolean | null = null
function readTrayHintShown(): boolean {
  try {
    return JSON.parse(readFileSync(trayHintFile(), 'utf-8')).shown === true
  } catch {
    return false
  }
}

function notifyFirstHide(): void {
  if (trayHintState === null) trayHintState = readTrayHintShown()
  if (trayHintState) return
  trayHintState = true
  try {
    writeFileSync(trayHintFile(), JSON.stringify({ shown: true }), 'utf-8')
  } catch {
    /* ignore */
  }
  if (!Notification.isSupported()) return
  try {
    new Notification({
      title: '本地音乐已收进托盘，音乐不会中断',
      body: '要彻底退出，请右键任务栏托盘里的小图标选「退出本地音乐」。若看不到图标，点任务栏的 ^ 展开隐藏图标。',
      silent: true
    }).show()
  } catch {
    /* 通知不可用就算了，不影响隐藏 */
  }
}

function quitApp(): void {
  log('quitApp: 从托盘退出')
  isQuitting = true
  destroyAppTray()
  app.quit()
}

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
  // 只有「窗口显示出来且页面确实加载完了」才算这次启动成功。
  // 如果只是被 2.5s 超时兜底强行 show()、页面还在转圈，就不写 shown=true，
  // 让下一次启动能降级到安全模式自愈（否则会一直卡在黑屏窗口上）。
  if (mainWindow.isVisible() && !mainWindow.webContents.isLoading()) {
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

  mainWindow.on('close', (e) => {
    if (isQuitting) {
      log('event close: 退出流程中，放行')
      return
    }
    // 点右上角叉：不结束进程，只藏进托盘，播放和手机传歌服务保持运行
    e.preventDefault()
    log('event close: 隐藏到托盘')
    mainWindow?.hide()
    notifyFirstHide()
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
    showMainWindow('second-instance')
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

    // 常驻托盘：右击小图标可以显示窗口、控制播放、真正退出
    const tray = createAppTray({
      onShow: () => showMainWindow('tray-click'),
      onQuit: () => quitApp(),
      onCommand: (cmd) => sendTrayCommand(cmd)
    })
    log('tray created', Boolean(tray))

    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) createWindow(currentPort())
      else showMainWindow('activate')
    })
  })

  // 有托盘常驻，窗口关掉也不退出进程（窗口通常只是 hide，不会走到这里）
  app.on('window-all-closed', () => {
    log('window-all-closed, isQuitting=' + isQuitting)
  })

  app.on('before-quit', () => {
    isQuitting = true
    log('before-quit')
    try {
      getStore().flush()
    } catch {
      /* ignore */
    }
    destroyAppTray()
  })

  process.on('uncaughtException', (e) => log('uncaughtException', String(e?.stack ?? e)))
  process.on('unhandledRejection', (e) => log('unhandledRejection', String(e)))
}
