import { spawn } from 'node:child_process'
import { statSync } from 'node:fs'
import { extname } from 'node:path'
import * as mm from 'music-metadata'
import { FFMPEG, FFPROBE } from './paths'

export interface ProbeResult {
  duration: number
  format: string
  bitrate: number
  sampleRate: number
  channels: number
  hasAudio: boolean
  hasVideo: boolean
}

interface RunOptions {
  onProgress?: (percent: number) => void
  totalSeconds?: number
  timeoutMs?: number
}

/** 运行 ffmpeg，自动附加 -progress，返回 stderr 全文 */
export function runFfmpeg(args: string[], opts: RunOptions = {}): Promise<string> {
  const full = ['-hide_banner', '-nostdin', '-y', '-progress', 'pipe:1', '-nostats', ...args]
  return new Promise((resolve, reject) => {
    const child = spawn(FFMPEG, full, { windowsHide: true })
    let stderr = ''
    let stdout = ''
    const timer = opts.timeoutMs
      ? setTimeout(() => {
          child.kill('SIGKILL')
          reject(new Error('处理超时，已中止'))
        }, opts.timeoutMs)
      : null

    child.stdout.on('data', (buf: Buffer) => {
      stdout += buf.toString()
      if (!opts.onProgress || !opts.totalSeconds) return
      const matches = stdout.match(/out_time_ms=(\d+)/g)
      if (matches && matches.length) {
        const last = matches[matches.length - 1]
        const micro = Number(last.split('=')[1])
        if (Number.isFinite(micro) && micro > 0) {
          const pct = Math.min(99, (micro / 1e6 / opts.totalSeconds) * 100)
          opts.onProgress(pct)
        }
      }
      if (stdout.length > 8192) stdout = stdout.slice(-2048)
    })
    child.stderr.on('data', (buf: Buffer) => {
      stderr += buf.toString()
      if (stderr.length > 20000) stderr = stderr.slice(-8000)
    })
    child.on('error', (err) => {
      if (timer) clearTimeout(timer)
      reject(err)
    })
    child.on('close', (code) => {
      if (timer) clearTimeout(timer)
      if (code === 0) {
        opts.onProgress?.(100)
        resolve(stderr)
      } else {
        const tail = stderr.split('\n').slice(-8).join('\n')
        reject(new Error(`ffmpeg 退出码 ${code}\n${tail}`))
      }
    })
  })
}

export function probe(file: string): Promise<ProbeResult> {
  return new Promise((resolve, reject) => {
    const child = spawn(
      FFPROBE,
      ['-v', 'error', '-print_format', 'json', '-show_format', '-show_streams', file],
      { windowsHide: true }
    )
    let out = ''
    let err = ''
    child.stdout.on('data', (b: Buffer) => (out += b.toString()))
    child.stderr.on('data', (b: Buffer) => (err += b.toString()))
    child.on('error', reject)
    child.on('close', (code) => {
      try {
        const json = JSON.parse(out)
        const streams: any[] = json.streams ?? []
        const audio = streams.find((s) => s.codec_type === 'audio')
        const video = streams.find((s) => s.codec_type === 'video')
        if (!audio) {
          resolve({
            duration: Number(json.format?.duration ?? 0),
            format: 'unknown',
            bitrate: 0,
            sampleRate: 0,
            channels: 0,
            hasAudio: false,
            hasVideo: Boolean(video)
          })
          return
        }
        resolve({
          duration: Number(audio.duration ?? json.format?.duration ?? 0),
          format: String(json.format?.format_name ?? '').split(',')[0],
          bitrate: Number(json.format?.bit_rate ?? 0),
          sampleRate: Number(audio.sample_rate ?? 0),
          channels: Number(audio.channels ?? 0),
          hasAudio: true,
          hasVideo: Boolean(video) && video.codec_name !== 'mjpeg'
        })
      } catch (e) {
        reject(
          new Error(
            `无法读取媒体信息: ${String(e)} | exit=${code} | 输出长度=${out.length} | ${err.slice(-300)}`
          )
        )
      }
    })
  })
}

/**
 * 判断文件是不是能放的声音。
 * 先用 music-metadata（纯 JS，不开子进程，最稳），认不出的容器再用 ffprobe 兜底。
 * 之前只用 ffprobe，一旦子进程被系统/安全软件挡掉就会误判成"坏文件"。
 */
export async function validateMedia(
  file: string
): Promise<{ ok: boolean; duration: number; format: string; why?: string }> {
  try {
    const meta = await mm.parseFile(file, { duration: true })
    const duration = Number(meta.format.duration ?? 0)
    const format = String(meta.format.container ?? meta.format.codec ?? '')
    if (duration >= 0.3) return { ok: true, duration, format }
    return { ok: false, duration, format, why: '读不出时长' }
  } catch (e) {
    const probed = await probe(file).catch(() => null)
    if (probed && probed.hasAudio && probed.duration >= 0.3) {
      return { ok: true, duration: probed.duration, format: probed.format }
    }
    return { ok: false, duration: 0, format: '', why: String(e).slice(0, 100) }
  }
}

/** 用 8kHz 单声道 PCM 解码整首歌，聚合成波形峰值 */export async function extractWaveform(file: string, buckets = 1400): Promise<number[]> {
  return new Promise((resolve, reject) => {
    const child = spawn(
      FFMPEG,
      ['-hide_banner', '-nostdin', '-v', 'quiet', '-i', file, '-vn', '-ac', '1', '-ar', '8000',
        '-f', 's16le', '-'],
      { windowsHide: true }
    )
    const chunks: Buffer[] = []
    let total = 0
    child.stdout.on('data', (b: Buffer) => {
      chunks.push(b)
      total += b.length
    })
    child.stderr.on('data', () => {
      /* ignore */
    })
    child.on('error', reject)
    child.on('close', (code) => {
      if (code !== 0 && total === 0) {
        reject(new Error('波形提取失败'))
        return
      }
      const buf = Buffer.concat(chunks)
      const samples = Math.floor(buf.length / 2)
      if (!samples) {
        resolve([])
        return
      }
      const per = Math.max(1, Math.floor(samples / buckets))
      const peaks: number[] = []
      for (let i = 0; i < samples; i += per) {
        let peak = 0
        const end = Math.min(samples, i + per)
        for (let j = i; j < end; j++) {
          const v = Math.abs(buf.readInt16LE(j * 2)) / 32768
          if (v > peak) peak = v
        }
        peaks.push(Number(peak.toFixed(4)))
      }
      resolve(peaks)
    })
  })
}

const ENCODERS: Record<string, { codec: string[]; mime: string }> = {
  '.mp3': { codec: ['-c:a', 'libmp3lame', '-q:a', '2'], mime: 'audio/mpeg' },
  '.flac': { codec: ['-c:a', 'flac', '-compression_level', '5'], mime: 'audio/flac' },
  '.wav': { codec: ['-c:a', 'pcm_s16le'], mime: 'audio/wav' },
  '.m4a': { codec: ['-c:a', 'aac', '-b:a', '256k'], mime: 'audio/mp4' },
  '.opus': { codec: ['-c:a', 'libopus', '-b:a', '128k'], mime: 'audio/ogg' }
}

export function encoderFor(ext: string): { codec: string[]; mime: string } {
  return ENCODERS[ext.toLowerCase()] ?? ENCODERS['.mp3']
}

export function mimeFor(file: string): string {
  const ext = extname(file).toLowerCase()
  return ENCODERS[ext]?.mime ?? 'application/octet-stream'
}

export interface Segment {
  start: number
  end: number
}

export interface RenderOptions {
  fadeIn?: number
  fadeOut?: number
  crossfade?: number
  onProgress?: (p: number) => void
}

/**
 * 保留多个片段并合成为一个音频文件。
 * 必须重编码：atrim 在样本级裁剪后拼接，无法用 -c copy 无损完成。
 */
export async function renderSegments(
  input: string,
  segments: Segment[],
  output: string,
  opts: RenderOptions = {}
): Promise<void> {
  const valid = segments
    .filter((s) => s.end - s.start > 0.01)
    .sort((a, b) => a.start - b.start)
  if (!valid.length) throw new Error('没有可用的片段')

  const totalSeconds = valid.reduce((sum, s) => sum + (s.end - s.start), 0)
  const parts: string[] = []
  const labels: string[] = []

  valid.forEach((seg, i) => {
    parts.push(
      `[0:a]atrim=start=${seg.start.toFixed(3)}:end=${seg.end.toFixed(3)},asetpts=N/SR/TB[a${i}]`
    )
    labels.push(`[a${i}]`)
  })

  let last = ''
  const crossfade = opts.crossfade ?? 0
  if (crossfade > 0 && valid.length > 1) {
    let current = labels[0]
    for (let i = 1; i < labels.length; i++) {
      const tag = i === labels.length - 1 ? 'out' : `x${i}`
      parts.push(
        `${current}${labels[i]}acrossfade=d=${Math.min(crossfade, 2).toFixed(2)}:c1=tri:c2=tri[${tag}]`
      )
      current = `[${tag}]`
    }
    last = `[out]`
  } else {
    parts.push(`${labels.join('')}concat=n=${labels.length}:v=0:a=1[out]`)
    last = '[out]'
  }

  const post: string[] = []
  if (opts.fadeIn && opts.fadeIn > 0) post.push(`afade=t=in:st=0:d=${opts.fadeIn.toFixed(2)}`)
  if (opts.fadeOut && opts.fadeOut > 0) {
    const st = Math.max(0, totalSeconds - opts.fadeOut)
    post.push(`afade=t=out:st=${st.toFixed(2)}:d=${opts.fadeOut.toFixed(2)}`)
  }
  if (post.length) {
    parts.push(`${last}${post.join(',')}[final]`)
    last = '[final]'
  }

  const { codec } = encoderFor(extname(output))
  await runFfmpeg(
    [
      '-i', input,
      '-filter_complex', parts.join(';'),
      '-map', last,
      '-vn',
      ...codec,
      output
    ],
    { onProgress: opts.onProgress, totalSeconds }
  )
}

/** 从视频中抽出音轨 */
export async function extractAudio(
  input: string,
  output: string,
  onProgress?: (p: number) => void
): Promise<void> {
  const info = await probe(input)
  const { codec } = encoderFor(extname(output))
  await runFfmpeg(['-i', input, '-vn', '-map', '0:a:0', ...codec, output], {
    onProgress,
    totalSeconds: info.duration
  })
}

/** 生成给波形编辑用的预览文件（视频或不兼容格式走这里） */
export async function makePreview(input: string, output: string): Promise<number> {
  const info = await probe(input)
  await runFfmpeg([
    '-i', input, '-vn', '-map', '0:a:0',
    '-c:a', 'libmp3lame', '-q:a', '4', '-ar', '44100', '-ac', '2',
    output
  ])
  return info.duration
}

export function fileSize(file: string): number {
  try {
    return statSync(file).size
  } catch {
    return 0
  }
}
