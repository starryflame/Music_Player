import { readdir, stat } from 'node:fs/promises'
import { basename, dirname, extname, join, parse } from 'node:path'
import * as mm from 'music-metadata'
import type { Track } from './store'
import { AUDIO_EXT, getStore, KGM_EXT, VIDEO_EXT } from './store'
import { decryptKgmBatch, type KgmProgress } from './kgm'

const SKIP_DIRS = new Set(['.kgm-backup', 'node_modules', '$RECYCLE.BIN', 'System Volume Information'])

export interface ScanProgress {
  phase: 'walking' | 'decrypting' | 'reading' | 'indexing' | 'done'
  current: number
  total: number
  message: string
  kgm?: KgmProgress
}

export interface ScanSummary {
  added: number
  updated: number
  unchanged: number
  playlists: number
  decrypted: number
  failed: { file: string; reason: string }[]
  skippedKgm: { file: string; reason: string }[]
  elapsedMs: number
}

interface WalkResult {
  audio: string[]
  kgm: string[]
  video: string[]
}

async function walk(root: string): Promise<WalkResult> {
  const result: WalkResult = { audio: [], kgm: [], video: [] }
  const stack = [root]

  while (stack.length) {
    const dir = stack.pop()!
    let entries
    try {
      entries = await readdir(dir, { withFileTypes: true })
    } catch {
      continue
    }
    for (const entry of entries) {
      const full = join(dir, entry.name)
      if (entry.isDirectory()) {
        if (entry.name.startsWith('.') || SKIP_DIRS.has(entry.name)) continue
        stack.push(full)
        continue
      }
      if (!entry.isFile()) {
        const ext = extname(entry.name).toLowerCase()
        if (KGM_EXT.has(ext)) result.kgm.push(full)
        continue
      }
      const ext = extname(entry.name).toLowerCase()
      if (AUDIO_EXT.has(ext)) result.audio.push(full)
      else if (KGM_EXT.has(ext)) result.kgm.push(full)
      else if (VIDEO_EXT.has(ext)) result.video.push(full)
    }
  }

  return result
}

function cleanTitle(filename: string): string {
  const base = parse(filename).name
  return base.replace(/^\d{1,3}[.\-_、\s]+/, '').trim() || base
}

async function readTrackInfo(file: string): Promise<Track> {
  const store = getStore()
  const info = await stat(file)
  let title = cleanTitle(basename(file))
  let artist = '未知艺术家'
  let album = ''
  let duration = 0
  let bitrate = 0
  let sampleRate = 0
  let hasCover = false
  const format = extname(file).slice(1).toUpperCase()

  try {
    const meta = await mm.parseFile(file, { duration: true })
    if (meta.common.title) title = meta.common.title.trim()
    if (meta.common.artist) artist = meta.common.artist.trim()
    if (meta.common.album) album = meta.common.album.trim()
    if (meta.format.duration) duration = meta.format.duration
    if (meta.format.bitrate) bitrate = meta.format.bitrate
    if (meta.format.sampleRate) sampleRate = meta.format.sampleRate
    hasCover = Boolean(meta.common.picture && meta.common.picture.length)
  } catch {
    // 标签读取失败时退化为文件名信息，仍然入库
  }

  return store.upsertTrack({
    path: file,
    dir: dirname(file),
    filename: basename(file),
    title,
    artist,
    album,
    duration,
    format,
    bitrate,
    sampleRate,
    size: info.size,
    mtimeMs: info.mtimeMs,
    hasCover
  })
}

export async function scanFolder(
  root: string,
  options: { decryptKgm?: boolean; includeVideo?: boolean; onProgress?: (p: ScanProgress) => void } = {}
): Promise<ScanSummary> {
  const started = Date.now()
  const store = getStore()
  const summary: ScanSummary = {
    added: 0,
    updated: 0,
    unchanged: 0,
    playlists: 0,
    decrypted: 0,
    failed: [],
    skippedKgm: [],
    elapsedMs: 0
  }

  options.onProgress?.({ phase: 'walking', current: 0, total: 0, message: '正在遍历目录…' })
  const walked = await walk(root)
  const audioFiles = new Set(walked.audio)
  if (options.includeVideo) walked.video.forEach((f) => audioFiles.add(f))

  if (walked.kgm.length) {
    if (options.decryptKgm === false) {
      summary.skippedKgm = walked.kgm.map((f) => ({ file: f, reason: '未开启自动解密' }))
    } else {
      options.onProgress?.({
        phase: 'decrypting',
        current: 0,
        total: walked.kgm.length,
        message: `发现 ${walked.kgm.length} 个加密文件，开始解密`
      })
      const result = await decryptKgmBatch(walked.kgm, (kgm) => {
        options.onProgress?.({
          phase: 'decrypting',
          current: 0,
          total: walked.kgm.length,
          message: kgm.message,
          kgm
        })
      })
      summary.decrypted = result.decrypted.length
      summary.failed.push(...result.failed)
      summary.skippedKgm.push(...result.skipped)
      result.decrypted.forEach((d) => audioFiles.add(d.to))
    }
  }

  const list = [...audioFiles]
  const byDir = new Map<string, string[]>()
  for (const file of list) {
    const dir = dirname(file)
    if (!byDir.has(dir)) byDir.set(dir, [])
    byDir.get(dir)!.push(file)
  }

  let index = 0
  for (const file of list) {
    index++
    options.onProgress?.({
      phase: 'reading',
      current: index,
      total: list.length,
      message: `读取标签 ${index}/${list.length}`
    })
    const existing = store.getTrackByPath(file)
    try {
      const info = await stat(file)
      if (existing && Math.abs(existing.size - info.size) < 1 && Math.abs(existing.mtimeMs - info.mtimeMs) < 1000) {
        summary.unchanged++
        continue
      }
      await readTrackInfo(file)
      if (existing) summary.updated++
      else summary.added++
    } catch (e) {
      summary.failed.push({ file, reason: String(e) })
    }
  }

  options.onProgress?.({ phase: 'indexing', current: 0, total: byDir.size, message: '整理文件夹歌单…' })
  for (const [dir, files] of byDir) {
    const playlist = store.ensureFolderPlaylist(dir)
    const trackIds = files
      .slice()
      .sort((a, b) => basename(a).localeCompare(basename(b), 'zh-CN', { numeric: true }))
      .map((f) => store.getTrackByPath(f)?.id)
      .filter((id): id is string => Boolean(id))
    store.syncFolderPlaylist(playlist.id, trackIds)
    summary.playlists++
  }

  store.flush()
  summary.elapsedMs = Date.now() - started
  options.onProgress?.({
    phase: 'done',
    current: list.length,
    total: list.length,
    message: `完成：新增 ${summary.added}，更新 ${summary.updated}，跳过 ${summary.unchanged}`
  })
  return summary
}
