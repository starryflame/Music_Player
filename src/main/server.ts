import { createReadStream, existsSync } from 'node:fs'
import { mkdir, stat } from 'node:fs/promises'
import { basename, extname, join } from 'node:path'
import Fastify, { type FastifyInstance } from 'fastify'
import * as mm from 'music-metadata'
import QRCode from 'qrcode'
import { getStore, type SortDir, type SortMode } from './store'
import { scanFolder, type ScanProgress } from './scanner'
import { createJob, failJob, finishJob, getJob, updateJob } from './jobs'
import { getLanInfo } from './lan'
import {
  extractAudio,
  extractWaveform,
  makePreview,
  mimeFor,
  probe,
  renderSegments,
  type Segment
} from './ffmpeg'
import { defaultExportDir, biliDir, tempDir } from './paths'
import {
  authState as biliAuthState,
  downloadAudio as biliDownloadAudio,
  logout as biliLogout,
  qrLoginPoll,
  qrLoginStart,
  resolveVideo
} from './bilibili'

const WEB_FRIENDLY = new Set(['.mp3', '.flac', '.wav', '.m4a', '.aac', '.ogg', '.opus'])
const coverCache = new Map<string, { mime: string; data: Buffer }>()
const waveCache = new Map<string, number[]>()
const previewJobs = new Map<string, Promise<string>>()

function sanitizeName(name: string): string {
  return name.replace(/[\\/:*?"<>|]/g, '_').trim() || '未命名'
}

async function ensurePreview(trackId: string, sourcePath: string, force: boolean): Promise<{ path: string } | null> {
  const ext = extname(sourcePath).toLowerCase()
  let info
  try {
    info = await probe(sourcePath)
  } catch {
    return null
  }
  const needsTranscode = force || info.hasVideo || !WEB_FRIENDLY.has(ext)
  if (!needsTranscode) return null

  const dir = join(tempDir(), 'previews')
  await mkdir(dir, { recursive: true })
  const out = join(dir, trackId + '.mp3')
  if (existsSync(out)) {
    const s = await stat(out)
    const src = await stat(sourcePath)
    if (s.mtimeMs >= src.mtimeMs && s.size > 1024) return { path: out }
  }
  let pending = previewJobs.get(trackId)
  if (!pending) {
    pending = makePreview(sourcePath, out).then(() => out)
    previewJobs.set(trackId, pending)
    pending.finally(() => previewJobs.delete(trackId))
  }
  const result = await pending
  return { path: result }
}

export async function startServer(port = 0): Promise<{ app: FastifyInstance; port: number }> {
  const app = Fastify({ logger: false, bodyLimit: 8 * 1024 * 1024 })
  const store = getStore()

  app.addHook('onRequest', async (req, reply) => {
    reply.header('Access-Control-Allow-Origin', '*')
    reply.header('Access-Control-Allow-Methods', 'GET,POST,PATCH,DELETE,OPTIONS')
    reply.header('Access-Control-Allow-Headers', 'Content-Type, Range')
    reply.header('Access-Control-Expose-Headers', 'Content-Range, Accept-Ranges, Content-Length')
    if (req.method === 'OPTIONS') {
      reply.code(204).send()
      return reply
    }
  })

  app.get('/api/health', async () => ({ ok: true }))

  app.get('/api/stats', async () => store.stats())

  app.get('/api/lan', async () => getLanInfo())

  app.get('/api/lan/qr', async (_req, reply) => {
    const info = getLanInfo()
    if (!info.enabled || !info.url) {
      reply.code(404).send({ error: info.error || '手机传歌未启用' })
      return
    }
    const svg = await QRCode.toString(info.url, {
      type: 'svg',
      margin: 1,
      width: 260,
      errorCorrectionLevel: 'M',
      // 标准黑白，手机相机兼容性最好
      color: { dark: '#000000', light: '#ffffff' }
    })
    reply.header('Content-Type', 'image/svg+xml').header('Cache-Control', 'no-store')
    return reply.send(svg)
  })

  app.get('/api/state', async () => {
    const playlists = store.playlists.map((p) => ({
      ...p,
      trackCount: store.getItems(p.id).length
    }))
    return { tracks: store.tracks, playlists }
  })

  app.get('/api/tracks', async () => store.tracks)

  // 只从索引里移除，不碰磁盘上的文件
  app.delete('/api/tracks/:id', async (req, reply) => {
    const { id } = req.params as { id: string }
    if (!store.getTrack(id)) {
      reply.code(404).send({ error: '曲目不存在' })
      return
    }
    store.removeTracks([id])
    store.flush()
    return { ok: true }
  })

  app.get('/api/tracks/:id/playlists', async (req, reply) => {
    const { id } = req.params as { id: string }
    if (!store.getTrack(id)) {
      reply.code(404).send({ error: '曲目不存在' })
      return
    }
    return { playlistIds: store.playlistsContaining(id) }
  })

  app.get('/api/playlists/:id', async (req, reply) => {
    const { id } = req.params as { id: string }
    const playlist = store.getPlaylist(id)
    if (!playlist) {
      reply.code(404).send({ error: '歌单不存在' })
      return
    }
    return { playlist, tracks: store.resolvePlaylist(id) }
  })

  app.post('/api/playlists', async (req) => {
    const { name } = (req.body ?? {}) as { name?: string }
    return store.createPlaylist(sanitizeName(name ?? '新建歌单'), 'manual')
  })

  app.patch('/api/playlists/:id', async (req, reply) => {
    const { id } = req.params as { id: string }
    const body = (req.body ?? {}) as { name?: string; sortMode?: SortMode; sortDir?: SortDir }
    if (!store.getPlaylist(id)) {
      reply.code(404).send({ error: '歌单不存在' })
      return
    }
    if (body.name) store.renamePlaylist(id, sanitizeName(body.name))
    if (body.sortMode) store.setSort(id, body.sortMode, body.sortDir ?? 'asc')
    else if (body.sortDir) {
      const p = store.getPlaylist(id)!
      store.setSort(id, p.sortMode, body.sortDir)
    }
    return { playlist: store.getPlaylist(id), tracks: store.resolvePlaylist(id) }
  })

  app.delete('/api/playlists/:id', async (req) => {
    const { id } = req.params as { id: string }
    store.deletePlaylist(id)
    return { ok: true }
  })

  app.post('/api/playlists/:id/tracks', async (req, reply) => {
    const { id } = req.params as { id: string }
    const { trackIds } = (req.body ?? {}) as { trackIds?: string[] }
    if (!store.getPlaylist(id)) {
      reply.code(404).send({ error: '歌单不存在' })
      return
    }
    const added = store.addToPlaylist(id, trackIds ?? [])
    return { added, tracks: store.resolvePlaylist(id) }
  })

  app.delete('/api/playlists/:id/tracks/:trackId', async (req) => {
    const { id, trackId } = req.params as { id: string; trackId: string }
    store.removeFromPlaylist(id, trackId)
    return { tracks: store.resolvePlaylist(id) }
  })

  app.post('/api/playlists/:id/reorder', async (req, reply) => {
    const { id } = req.params as { id: string }
    const { trackIds } = (req.body ?? {}) as { trackIds?: string[] }
    if (!store.getPlaylist(id)) {
      reply.code(404).send({ error: '歌单不存在' })
      return
    }
    store.reorder(id, trackIds ?? [])
    return { tracks: store.resolvePlaylist(id) }
  })

  app.post('/api/library/scan', async (req, reply) => {
    const body = (req.body ?? {}) as { root?: string; decryptKgm?: boolean; includeVideo?: boolean }
    if (!body.root || !existsSync(body.root)) {
      reply.code(400).send({ error: '目录不存在: ' + (body.root ?? '(空)') })
      return
    }
    const job = createJob('scan', '开始扫描…')
    void (async () => {
      try {
        const summary = await scanFolder(body.root!, {
          decryptKgm: body.decryptKgm !== false,
          includeVideo: Boolean(body.includeVideo),
          onProgress: (p: ScanProgress) => {
            const pct = p.total > 0 ? Math.round((p.current / p.total) * 100) : 0
            updateJob(job.id, { progress: pct, message: p.message })
          }
        })
        finishJob(job.id, summary, `完成：新增 ${summary.added} 首`)
      } catch (e) {
        failJob(job.id, e)
      }
    })()
    return { jobId: job.id }
  })

  app.get('/api/jobs/:id', async (req, reply) => {
    const { id } = req.params as { id: string }
    const job = getJob(id)
    if (!job) {
      reply.code(404).send({ error: '任务不存在' })
      return
    }
    return job
  })

  app.get('/api/stream/:trackId', async (req, reply) => {
    const { trackId } = req.params as { trackId: string }
    const track = store.getTrack(trackId)
    if (!track || !existsSync(track.path)) {
      reply.code(404).send({ error: '文件不存在' })
      return
    }
    return sendFile(req, reply, track.path)
  })

  app.get('/api/preview/:trackId', async (req, reply) => {
    const { trackId } = req.params as { trackId: string }
    const file = join(tempDir(), 'previews', trackId + '.mp3')
    if (!existsSync(file)) {
      reply.code(404).send({ error: '预览文件不存在' })
      return
    }
    return sendFile(req, reply, file)
  })

  app.get('/api/cover/:trackId', async (req, reply) => {
    const { trackId } = req.params as { trackId: string }
    const cached = coverCache.get(trackId)
    if (cached) {
      reply.header('Content-Type', cached.mime).header('Cache-Control', 'max-age=86400')
      return reply.send(cached.data)
    }
    const track = store.getTrack(trackId)
    if (!track) {
      reply.code(404).send({ error: '曲目不存在' })
      return
    }
    try {
      const meta = await mm.parseFile(track.path)
      const pic = meta.common.picture?.[0]
      if (!pic) {
        reply.code(404).send({ error: '无封面' })
        return
      }
      const entry = { mime: pic.format || 'image/jpeg', data: Buffer.from(pic.data) }
      if (coverCache.size > 200) coverCache.clear()
      coverCache.set(trackId, entry)
      reply.header('Content-Type', entry.mime).header('Cache-Control', 'max-age=86400')
      return reply.send(entry.data)
    } catch {
      reply.code(404).send({ error: '读取封面失败' })
    }
  })

  app.get('/api/waveform/:trackId', async (req, reply) => {
    const { trackId } = req.params as { trackId: string }
    const { buckets } = req.query as { buckets?: string }
    const num = Math.min(4000, Math.max(200, Number(buckets ?? 1400)))
    const cached = waveCache.get(trackId + ':' + num)
    if (cached) return { peaks: cached }

    const track = store.getTrack(trackId)
    if (!track) {
      reply.code(404).send({ error: '曲目不存在' })
      return
    }
    const preview = await ensurePreview(trackId, track.path, false)
    const file = preview?.path ?? track.path
    try {
      const peaks = await extractWaveform(file, num)
      if (waveCache.size > 40) waveCache.clear()
      waveCache.set(trackId + ':' + num, peaks)
      return { peaks }
    } catch (e) {
      reply.code(500).send({ error: '波形提取失败: ' + String(e) })
    }
  })

  app.post('/api/editor/prepare', async (req, reply) => {
    const { trackId } = (req.body ?? {}) as { trackId?: string }
    const track = trackId ? store.getTrack(trackId) : undefined
    if (!track) {
      reply.code(404).send({ error: '曲目不存在' })
      return
    }
    const info = await probe(track.path)
    const preview = await ensurePreview(track.id, track.path, false)
    return {
      track,
      duration: info.duration,
      hasVideo: info.hasVideo,
      transcoded: Boolean(preview),
      url: preview ? `/api/preview/${track.id}?t=${Date.now()}` : `/api/stream/${track.id}`
    }
  })

  app.post('/api/editor/render', async (req, reply) => {
    const body = (req.body ?? {}) as {
      trackId?: string
      segments?: Segment[]
      format?: string
      fadeIn?: number
      fadeOut?: number
      crossfade?: number
      outputName?: string
    }
    const track = body.trackId ? store.getTrack(body.trackId) : undefined
    if (!track) {
      reply.code(404).send({ error: '曲目不存在' })
      return
    }
    const segments = (body.segments ?? []).filter((s) => s && s.end > s.start)
    if (!segments.length) {
      reply.code(400).send({ error: '请至少选择一个片段' })
      return
    }
    const format = (body.format ?? 'mp3').replace('.', '')
    const name = sanitizeName(body.outputName || `${track.title} - 剪辑`)
    const outPath = join(defaultExportDir(), `${name}.${format}`)
    const job = createJob('render', '准备合成…')
    void (async () => {
      try {
        await renderSegments(track.path, segments, outPath, {
          fadeIn: body.fadeIn,
          fadeOut: body.fadeOut,
          crossfade: body.crossfade,
          onProgress: (p) => updateJob(job.id, { progress: Math.round(p), message: `合成中 ${Math.round(p)}%` })
        })
        const s = await stat(outPath)
        finishJob(job.id, { path: outPath, size: s.size }, '合成完成')
      } catch (e) {
        failJob(job.id, e)
      }
    })()
    return { jobId: job.id, outputPath: outPath }
  })

  app.post('/api/editor/extract', async (req, reply) => {
    const body = (req.body ?? {}) as { trackId?: string; format?: string; outputName?: string }
    const track = body.trackId ? store.getTrack(body.trackId) : undefined
    if (!track) {
      reply.code(404).send({ error: '曲目不存在' })
      return
    }
    const format = (body.format ?? 'mp3').replace('.', '')
    const name = sanitizeName(body.outputName || `${track.title} - 音轨`)
    const outPath = join(defaultExportDir(), `${name}.${format}`)
    const job = createJob('extract', '开始提取音轨…')
    void (async () => {
      try {
        await extractAudio(track.path, outPath, (p) => updateJob(job.id, { progress: Math.round(p) }))
        const s = await stat(outPath)
        finishJob(job.id, { path: outPath, size: s.size }, '提取完成')
      } catch (e) {
        failJob(job.id, e)
      }
    })()
    return { jobId: job.id, outputPath: outPath }
  })

  // ---------------- B 站：扫码登录 / 解析 / 抓音轨 ----------------

  app.get('/api/bili/status', async () => biliAuthState())

  app.post('/api/bili/login/qr', async () => {
    const { key, url } = await qrLoginStart()
    const svg = await QRCode.toString(url, {
      type: 'svg',
      margin: 1,
      width: 220,
      errorCorrectionLevel: 'M',
      color: { dark: '#000000', light: '#ffffff' }
    })
    return { key, svg }
  })

  app.get('/api/bili/login/poll', async (req, reply) => {
    const { key } = req.query as { key?: string }
    if (!key) {
      reply.code(400).send({ error: '缺少 qrcode_key' })
      return
    }
    return qrLoginPoll(key)
  })

  app.post('/api/bili/logout', async () => {
    biliLogout()
    return { ok: true }
  })

  app.post('/api/bili/parse', async (req, reply) => {
    const { url } = (req.body ?? {}) as { url?: string }
    if (!url || !url.trim()) {
      reply.code(400).send({ error: '请先粘贴视频链接' })
      return
    }
    try {
      return await resolveVideo(url)
    } catch (e) {
      reply.code(400).send({ error: e instanceof Error ? e.message : String(e) })
    }
  })

  app.post('/api/bili/download', async (req, reply) => {
    const body = (req.body ?? {}) as {
      bvid?: string
      cid?: number
      title?: string
      part?: string
      author?: string
      cover?: string
      url?: string
    }
    if (!/^BV[0-9A-Za-z]{10}$/.test(body.bvid ?? '')) {
      reply.code(400).send({ error: '视频号无效' })
      return
    }
    const cid = Number(body.cid)
    if (!Number.isFinite(cid) || cid <= 0) {
      reply.code(400).send({ error: 'cid 无效（请先解析视频）' })
      return
    }

    const job = createJob('bili', '准备下载…')
    void (async () => {
      try {
        const saved = await biliDownloadAudio({
          bvid: body.bvid!,
          cid,
          title: body.title || '未命名音频',
          part: body.part,
          author: body.author,
          cover: body.cover,
          url: body.url,
          onProgress: (pct, message) =>
            updateJob(job.id, { progress: Math.min(95, Math.round(pct * 0.92)), message })
        })
        updateJob(job.id, { progress: 97, message: '写入曲库…' })
        // 复用扫描逻辑：读标签、入库、生成 / 同步「B站音频」文件夹歌单
        await scanFolder(biliDir(), { decryptKgm: false })
        const track = store.getTrackByPath(saved.path)
        finishJob(
          job.id,
          { path: saved.path, title: saved.title, size: saved.size, trackId: track?.id },
          `已保存：${saved.title}`
        )
      } catch (e) {
        failJob(job.id, e)
      }
    })()
    return { jobId: job.id }
  })

  await app.listen({ host: '127.0.0.1', port })
  const address = app.server.address()
  const actualPort = typeof address === 'object' && address ? address.port : port
  return { app, port: actualPort }
}

async function sendFile(req: { headers: Record<string, unknown> }, reply: any, file: string) {
  const info = await stat(file)
  const total = info.size
  const mime = mimeFor(file)
  const range = req.headers.range as string | undefined

  reply.header('Accept-Ranges', 'bytes')
  reply.header('Content-Type', mime)

  if (!range) {
    reply.header('Content-Length', String(total))
    return reply.send(createReadStream(file))
  }

  const match = /bytes=(\d*)-(\d*)/.exec(range)
  if (!match) {
    reply.code(416).header('Content-Range', `bytes */${total}`).send()
    return
  }
  let start = match[1] ? parseInt(match[1], 10) : 0
  let end = match[2] ? parseInt(match[2], 10) : total - 1
  if (Number.isNaN(start)) start = 0
  if (Number.isNaN(end) || end >= total) end = total - 1
  if (start > end) {
    reply.code(416).header('Content-Range', `bytes */${total}`).send()
    return
  }
  reply.code(206)
  reply.header('Content-Range', `bytes ${start}-${end}/${total}`)
  reply.header('Content-Length', String(end - start + 1))
  return reply.send(createReadStream(file, { start, end }))
}

export function exportedFileName(path: string): string {
  return basename(path)
}
