import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { copyFile, mkdir, open, readdir, rename, rm, stat } from 'node:fs/promises'
import { basename, dirname, extname, join, parse } from 'node:path'
import { tempDir, UNLOCK_EXE, UNLOCK_MASK } from './paths'
import { validateMedia } from './ffmpeg'
import { AUDIO_EXT, VIDEO_EXT } from './store'

const SIZE_LIMIT = 78 * 1024 * 1024
const BATCH_SIZE = 10
const OUT_DIR = 'kgm-vpr-out'
const BACKUP_DIR = '.kgm-backup'

// 酷狗加密文件的真实文件头（实测自真实 kgm 文件）
const KGM_MAGIC = Buffer.from([0x7c, 0xd5, 0x32, 0xeb, 0x86, 0x02])
const VPR_MAGIC = Buffer.from([0x05, 0x28, 0xbc, 0x96, 0xe9, 0xe4])

/**
 * 按文件头判断是不是加密文件。
 * 不能只看扩展名：常见 `xxx.kgm.flac` 这种，扩展名是 .flac 但内容仍是加密的。
 */
export async function sniffEncrypted(file: string): Promise<'kgm' | 'vpr' | null> {
  let fh: Awaited<ReturnType<typeof open>> | undefined
  try {
    fh = await open(file, 'r')
    const buf = Buffer.alloc(8)
    const { bytesRead } = await fh.read(buf, 0, 8, 0)
    if (bytesRead >= KGM_MAGIC.length && buf.subarray(0, KGM_MAGIC.length).equals(KGM_MAGIC)) return 'kgm'
    if (bytesRead >= VPR_MAGIC.length && buf.subarray(0, VPR_MAGIC.length).equals(VPR_MAGIC)) return 'vpr'
    return null
  } catch {
    return null
  } finally {
    await fh?.close()
  }
}

const STRIP_EXT = new Set<string>([...AUDIO_EXT, ...VIDEO_EXT, '.kgm', '.vpr'])

/** 层层剥掉尾部扩展名：`A - B_SQ.kgm.flac` → `A - B_SQ` */
function cleanBase(file: string): string {
  let base = basename(file)
  for (;;) {
    const ext = extname(base).toLowerCase()
    if (!STRIP_EXT.has(ext)) break
    base = base.slice(0, -ext.length)
  }
  return base.trim() || 'audio'
}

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

/** 清理临时目录，失败只记录不抛出 */
async function safeRemove(dir: string): Promise<void> {
  try {
    await rm(dir, { recursive: true, force: true })
  } catch (e) {
    console.warn('[kgm] 清理临时目录失败', dir, String(e))
  }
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
      // .kgg 是酷狗更新的加密格式，文件头和 kgm 一样但算法不同，现有工具解出来是垃圾
      if (/\.kgg(\.|$)/i.test(basename(file))) {
        result.skipped.push({
          file,
          reason: 'kgg 格式（酷狗新版加密），当前解密工具不支持'
        })
        continue
      }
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
        // 工具只认 .kgm/.vpr 结尾，所以统一改名后再交给它
        const base = cleanBase(file)
        const kind = (await sniffEncrypted(file)) ?? (extname(file).toLowerCase() === '.vpr' ? 'vpr' : 'kgm')
        const target = join(work, `${base}.${kind}`)
        try {
          await copyFile(file, target)
          copied.push({ src: file, work: target, base })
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
        await safeRemove(work)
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
        const check = await validateMedia(hitPath)
        if (!check.ok) {
          result.failed.push({
            file: item.src,
            reason: '解密产出不是有效音频（文件可能已损坏或不是真正的 kgm/vpr）'
          })
          await rm(hitPath, { force: true })
          continue
        }

        try {
          const ext = extname(hit) || extForFormat(check.format)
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

      // 清理失败不能影响结果：临时目录残留无害，删掉下一批还会继续
      await safeRemove(work)
    }

    await safeRemove(root)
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
