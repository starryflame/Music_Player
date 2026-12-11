import { app } from 'electron'
import { accessSync, constants, existsSync, mkdirSync, renameSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'

export const isDev = !app.isPackaged

/**
 * 磁盘上的目录名一律用 ASCII：路径会传给 ffmpeg / 解密工具，也会出现在命令行与打包脚本里，
 * 纯英文能避开代码页（GBK / UTF-8）不一致带来的问题。界面上的中文由 store 的显示名映射负责。
 */
const DATA_ROOT_NAME = 'music-data'
/** 旧版本（中文目录名）的根目录，只用于一次性改名迁移 */
const LEGACY_DATA_ROOT_NAME = '本地音乐数据'
/** 旧的中文媒体子目录 → 新的英文名 */
const LEGACY_MEDIA_DIRS: Array<[string, string]> = [
  ['剪辑输出', 'exports'],
  ['手机传歌', 'phone-upload']
]

/**
 * 便携模式的数据根目录：`<exe 所在目录>\music-data`。
 * - 单文件便携版由 electron-builder 注入 PORTABLE_EXECUTABLE_DIR
 * - 绿色文件夹版靠同目录的 portable.txt 或已存在的 data 目录识别
 * 开发模式或目录不可写（比如放在 Program Files）时返回 null，退回标准 AppData。
 */
let portableCache: string | null | undefined
export function portableDataDir(): string | null {
  if (portableCache !== undefined) return portableCache
  portableCache = null
  if (isDev) return portableCache

  const envDir = process.env['PORTABLE_EXECUTABLE_DIR']
  const exeDir = envDir || dirname(process.execPath)
  const newRoot = join(exeDir, DATA_ROOT_NAME)
  const legacyRoot = join(exeDir, LEGACY_DATA_ROOT_NAME)
  const portableOn =
    Boolean(envDir) ||
    existsSync(join(exeDir, 'portable.txt')) ||
    existsSync(newRoot) ||
    existsSync(legacyRoot)
  if (!portableOn) return portableCache

  // 旧版（中文目录）就地改名，数据跟着走：不复制、不删除
  let root = newRoot
  if (!existsSync(newRoot) && existsSync(legacyRoot)) {
    try {
      renameSync(legacyRoot, newRoot)
    } catch {
      root = legacyRoot // 改名失败（被占用等）就继续用旧目录，不影响启动
    }
  }

  try {
    mkdirSync(root, { recursive: true })
    accessSync(root, constants.W_OK)
    portableCache = root
  } catch {
    portableCache = null
  }
  return portableCache
}

/** 把便携目录里旧的中文子目录（剪辑输出 / 手机传歌）改名成英文，数据原地搬过去 */
export function migrateLegacyLayout(root: string): void {
  for (const [oldName, newName] of LEGACY_MEDIA_DIRS) {
    const from = join(root, oldName)
    const to = join(root, newName)
    if (!existsSync(from) || existsSync(to)) continue
    try {
      renameSync(from, to)
    } catch {
      /* 被占用就保持旧目录，下次启动再试 */
    }
  }
}

function vendorBase(): string {
  return isDev
    ? resolve(app.getAppPath(), 'vendor')
    : join(process.resourcesPath, 'vendor')
}

export function vendorPath(...segments: string[]): string {
  return join(vendorBase(), ...segments)
}

function ensureDir(dir: string): string {
  mkdirSync(dir, { recursive: true })
  return dir
}

/** 曲库索引、缓存、日志所在；便携模式下 index.ts 会把 userData 也指到同一个根目录 */
export function dataDir(): string {
  return ensureDir(join(app.getPath('userData'), 'data'))
}

export function tempDir(): string {
  return ensureDir(join(app.getPath('userData'), 'tmp'))
}

/** 用户看得见的媒体目录：便携模式跟着 exe 走，否则用系统「音乐」库 */
function mediaBase(): string {
  return portableDataDir() ?? app.getPath('music')
}

/** 剪辑导出（界面显示为「剪辑输出」） */
export function defaultExportDir(): string {
  return ensureDir(join(mediaBase(), 'exports'))
}

/** 手机上传的文件落这里（界面显示为「手机传歌」），解密后也留在这里 */
export function inboxDir(): string {
  return ensureDir(join(mediaBase(), 'phone-upload'))
}

/** B 站下载的音频落这里（界面显示为「B站音频」），自动生成同名文件夹歌单 */
export function biliDir(): string {
  return ensureDir(join(mediaBase(), 'bilibili'))
}

const EXE = process.platform === 'win32' ? '.exe' : ''

function resolveBin(name: string): string {
  const local = vendorPath('ffmpeg', name + EXE)
  if (existsSync(local)) return local
  return name
}

export const FFMPEG = resolveBin('ffmpeg')
export const FFPROBE = resolveBin('ffprobe')

export const UNLOCK_EXE = vendorPath('unlock-kugou', 'unlock-kugou-windows-amd64-alpha2.exe')
export const UNLOCK_MASK = vendorPath('unlock-kugou', 'kgm.mask')
