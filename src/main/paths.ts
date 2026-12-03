import { app } from 'electron'
import { existsSync, mkdirSync } from 'node:fs'
import { join, resolve } from 'node:path'

export const isDev = !app.isPackaged

function vendorBase(): string {
  return isDev
    ? resolve(app.getAppPath(), 'vendor')
    : join(process.resourcesPath, 'vendor')
}

export function vendorPath(...segments: string[]): string {
  return join(vendorBase(), ...segments)
}

export function dataDir(): string {
  const dir = join(app.getPath('userData'), 'data')
  mkdirSync(dir, { recursive: true })
  return dir
}

export function tempDir(): string {
  const dir = join(app.getPath('userData'), 'tmp')
  mkdirSync(dir, { recursive: true })
  return dir
}

export function defaultExportDir(): string {
  const dir = join(app.getPath('music'), '剪辑输出')
  mkdirSync(dir, { recursive: true })
  return dir
}

/** 手机传来的文件落在这里，解密后也留在这里，自动成为「手机传歌」文件夹歌单 */
export function inboxDir(): string {
  const dir = join(app.getPath('music'), '手机传歌')
  mkdirSync(dir, { recursive: true })
  return dir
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
