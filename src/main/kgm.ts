import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { copyFile, mkdir, readdir, rename, rm, stat } from 'node:fs/promises'
import { basename, dirname, extname, join, parse } from 'node:path'
import { tempDir, UNLOCK_EXE, UNLOCK_MASK } from './paths'
import { probe } from './ffmpeg'

const SIZE_LIMIT = 78 * 1024 * 1024
const BATCH_SIZE = 10
const OUT_DIR = 'kgm-vpr-out'
const BACKUP_DIR = '.kgm-backup'

function extForFormat(format: string): string {
  const f = format.toLowerCase()
  if (f.includes('flac')) return '.flac'
  if (f.includes('mp3')) return '.mp3'
  if (f.includes('wav')) return '.wav'
  if (f.includes('ogg') || f.includes('opus')) return '.ogg'
  if (f.includes('mp4') || f.includes('m4a')) return '.m4a'
  if (f.includes('aac')) return '.aac'
  return '.mp3'
}

export interface KgmProgress {
  phase: 'preparing' | 'running' | 'collecting' | 'done'
  batch: number
  totalBatches: number
  current: number
  message: string
}

export interface KgmResult {
  decrypted: { from: string; to: string }[]
  skipped: { file: string; reason: string }[]
  failed: { file: string; reason: string }[]
}

let running = false

function fmtMb(bytes: number): string {
  return (bytes / 1024 / 1024).toFixed(1) + 'MB'
}

function runTool(cwd: string, timeoutMs = 180000): Promise<{ code: number; output: string }> {
  return new Promise((resolve, reject) => {
    // 工具不认命令行参数，只扫描 cwd；结尾会等回车，所以 stdin 必须直接关闭
    const child = spawn(UNLOCK_EXE, [], {
      cwd,
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe']
    })
    let output = ''
    const timer = setTimeout(() => {
      child.kill('SIGKILL')
      reject(new Error('解密超时'))
    }, timeoutMs)
    child.stdout.on('data', (b: Buffer) => (output += b.toString()))
    child.stderr.on('data', (b: Buffer) => (output += b.toString()))
    child.on('error', (e) => {
      clearTimeout(timer)
      reject(e)
    })
    child.on('close', (code) => {
      clearTimeout(timer)
      resolve({ code: code ?? 0, output })
    })
  })
}

function uniquePath(target: string): string {
  if (!existsSync(target)) return target
  const { name, ext } = parse(target)
  let i = 2
  let candidate = `${name} (${i})${ext}`
  while (existsSync(join(dirname(target), candidate))) {
    i++
    candidate = `${name} (${i})${ext}`
  }
  return join(dirname(target), candidate)
}

/**
 * 批量解密 .kgm / .vpr。
 * 工具的工作方式是「把文件放进程序所在目录，运行，结果出现在 kgm-vpr-out」，
 * 所以每批都建一个独立临时工作区，避免和其他文件互相干扰。
 */
export async function decryptKgmBatch(
  files: string[],
  onProgress?: (p: KgmProgress) => void
): Promise<KgmResult> {
  const result: KgmResult = { decrypted: [], skipped: [], failed: [] }
  if (!files.length) return result

  if (running) throw new Error('已有解密任务在进行中')
  if (!existsSync(UNLOCK_EXE) || !existsSync(UNLOCK_MASK)) {
    throw new Error('缺少解密工具或 kgm.mask，请检查 vendor/unlock-kugou 目录')
  }

  running = true
  const usable: string[] = []

  try {
    for (const file of files) {
      try {
        const info = await stat(file)
        if (info.size > SIZE_LIMIT) {
          result.skipped.push({
            file,
            reason: `文件 ${fmtMb(info.size)} 超过工具 78MB 上限`
          })
        } else if (info.size < 1024) {
          result.skipped.push({ file, reason: '文件过小，可能不是完整的加密音频' })
        } else {
          usable.push(file)
        }
      } catch {
        result.skipped.push({ file, reason: '文件无法读取' })
      }
    }

    if (!usable.length) return result

    const batches: string[][] = []
    for (let i = 0; i < usable.length; i += BATCH_SIZE) {
      batches.push(usable.slice(i, i + BATCH_SIZE))
    }

    const root = join(tempDir(), 'kgm-' + Date.now())
    await mkdir(root, { recursive: true })

    for (let b = 0; b < batches.length; b++) {
      const batch = batches[b]
      const work = join(root, `b${b + 1}`)
      await mkdir(work, { recursive: true })
      onProgress?.({
        phase: 'preparing',
        batch: b + 1,
        totalBatches: batches.length,
        current: 0,
        message: `准备第 ${b + 1}/${batches.length} 批（${batch.length} 个文件）`
      })

      await copyFile(UNLOCK_EXE, join(work, basename(UNLOCK_EXE)))
      await copyFile(UNLOCK_MASK, join(work, basename(UNLOCK_MASK)))

      const copied: { src: string; work: string; base: string }[] = []
      for (const file of batch) {
        const target = join(work, basename(file))
        try {
          await copyFile(file, target)
          copied.push({ src: file, work: target, base: parse(basename(file)).name })
        } catch (e) {
          result.failed.push({ file, reason: '复制到工作区失败: ' + String(e) })
        }
      }

      onProgress?.({
        phase: 'running',
        batch: b + 1,
        totalBatches: batches.length,
        current: 0,
        message: `正在解密第 ${b + 1}/${batches.length} 批`
      })

      try {
        await runTool(work)
      } catch (e) {
        result.failed.push(...copied.map((c) => ({ file: c.src, reason: String(e) })))
        await rm(work, { recursive: true, force: true })
        continue
      }

      onProgress?.({
        phase: 'collecting',
        batch: b + 1,
        totalBatches: batches.length,
        current: 0,
        message: `回收第 ${b + 1} 批解密结果`
      })

      const outDir = join(work, OUT_DIR)
      let produced: string[] = []
      if (existsSync(outDir)) {
        produced = await readdir(outDir)
      }

      for (const item of copied) {
        const hit = produced.find((f) => parse(f).name === item.base)
        if (!hit) {
          result.failed.push({
            file: item.src,
            reason: '工具未产出对应文件（可能不是有效的 kgm/vpr）'
          })
          continue
        }

        const hitPath = join(outDir, hit)
        // 工具对无效输入也会写出垃圾文件，必须验证产出确实是可解码的音频
        let info
        try {
          info = await probe(hitPath)
        } catch {
          info = null
        }
        if (!info || !info.hasAudio || info.duration < 0.3) {
          result.failed.push({
            file: item.src,
            reason: '解密产出不是有效音频（文件可能已损坏或不是真正的 kgm/vpr）'
          })
          await rm(hitPath, { force: true })
          continue
        }

        try {
          const ext = extname(hit) || extForFormat(info.format)
          const target = uniquePath(join(dirname(item.src), parse(hit).name + ext))
          await rename(hitPath, target)
          const backupDir = join(dirname(item.src), BACKUP_DIR)
          await mkdir(backupDir, { recursive: true })
          await rename(item.src, uniquePath(join(backupDir, basename(item.src))))
          result.decrypted.push({ from: item.src, to: target })
        } catch (e) {
          result.failed.push({ file: item.src, reason: '结果归位失败: ' + String(e) })
        }
      }

      await rm(work, { recursive: true, force: true })
    }

    await rm(root, { recursive: true, force: true })
    onProgress?.({
      phase: 'done',
      batch: batches.length,
      totalBatches: batches.length,
      current: 0,
      message: `解密完成：成功 ${result.decrypted.length} 个`
    })
    return result
  } finally {
    running = false
  }
}

export function isDecrypting(): boolean {
  return running
}

export function isKgmFile(file: string): boolean {
  const ext = extname(file).toLowerCase()
  return ext === '.kgm' || ext === '.vpr'
}
