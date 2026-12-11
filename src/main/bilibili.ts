import { createHash } from 'node:crypto'
import { closeSync, createWriteStream, existsSync, openSync, readFileSync, readSync, unlinkSync, writeFileSync } from 'node:fs'
import { stat, unlink } from 'node:fs/promises'
import { once } from 'node:events'
import { finished } from 'node:stream/promises'
import { join } from 'node:path'
import { biliDir, dataDir, tempDir } from './paths'
import { runFfmpeg } from './ffmpeg'

/**
 * B 站音频下载：全部走公开 web 接口，不依赖任何外部 exe。
 *  - 扫码登录拿 SESSDATA（Cookie 存在 data/bilibili.json，只有登录态会被写盘）
 *  - x/web-interface/view 取标题 / 封面 / 分P
 *  - x/player/wbi/playurl 需要 WBI 签名（w_rid + wts），签不出来会 -403
 *  - dash 音轨是带 ftyp 的 fMP4，直接 ffmpeg -c:a copy 转封装成 m4a 并把封面写成 attached_pic
 */

const UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'
const API = 'https://api.bilibili.com'
const PASSPORT = 'https://passport.bilibili.com'
const REFERER = 'https://www.bilibili.com/'

const BASE_HEADERS: Record<string, string> = {
  'User-Agent': UA,
  Referer: REFERER,
  Origin: REFERER.slice(0, -1),
  'Accept-Language': 'zh-CN,zh;q=0.9'
}

export interface BiliProfile {
  mid: string
  name: string
  avatar: string
  vip: boolean
}

export interface BiliAuthState {
  loggedIn: boolean
  profile?: BiliProfile
  dir: string
}

export interface BiliPage {
  cid: number
  page: number
  part: string
  duration: number
}

export interface BiliVideo {
  bvid: string
  aid: number
  title: string
  cover: string
  duration: number
  author: string
  authorId: number
  url: string
  desc: string
  pages: BiliPage[]
  /** 链接里带了 ?p=N 时默认选中的分P */
  page: number
}

interface AuthFile {
  cookies: Record<string, string>
  profile?: BiliProfile
  at: number
}

// ---------------- Cookie 持久化 ----------------

let authCache: AuthFile | null | undefined

function authFile(): string {
  return join(dataDir(), 'bilibili.json')
}

function readAuth(): AuthFile | null {
  if (authCache !== undefined) return authCache
  try {
    const raw = JSON.parse(readFileSync(authFile(), 'utf-8')) as AuthFile
    authCache = raw && raw.cookies && raw.cookies.SESSDATA ? raw : null
  } catch {
    authCache = null
  }
  return authCache
}

function writeAuth(auth: AuthFile | null): void {
  authCache = auth
  try {
    if (!auth) {
      if (existsSync(authFile())) unlinkSync(authFile())
      return
    }
    writeFileSync(authFile(), JSON.stringify(auth), 'utf-8')
  } catch {
    /* 写盘失败不影响本次使用 */
  }
}

function cookieHeader(): string {
  const auth = readAuth()
  if (!auth) return ''
  return Object.entries(auth.cookies)
    .filter(([k, v]) => Boolean(k) && Boolean(v) && k !== 'expires')
    .map(([k, v]) => `${k}=${v}`)
    .join('; ')
}

// ---------------- 请求封装 ----------------

interface ApiResult<T> {
  code: number
  message: string
  data: T
}

async function biliFetch(url: string, opts: { withCookie?: boolean; timeoutMs?: number } = {}): Promise<Response> {
  const headers: Record<string, string> = { ...BASE_HEADERS }
  if (opts.withCookie !== false) {
    const cookie = cookieHeader()
    if (cookie) headers.Cookie = cookie
  }
  try {
    return await fetch(url, { headers, redirect: 'follow', signal: AbortSignal.timeout(opts.timeoutMs ?? 20000) })
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e)
    throw new Error('连接 B 站失败（网络或代理问题）：' + msg)
  }
}

async function apiJson<T>(path: string, opts: { withCookie?: boolean } = {}): Promise<ApiResult<T>> {
  const url = path.startsWith('http') ? path : API + path
  const res = await biliFetch(url, opts)
  const text = await res.text()
  try {
    return JSON.parse(text) as ApiResult<T>
  } catch {
    throw new Error(`B 站返回了非 JSON 内容（HTTP ${res.status}）`)
  }
}

function explainCode(code: number, message: string): string {
  switch (code) {
    case -101:
      return '需要登录：请先扫码登录 B 站账号'
    case -403:
      return '访问被拒绝：该视频可能需要登录 / 大会员，或接口风控（稍后重试）'
    case -404:
      return '视频不存在或已被删除'
    case -10403:
      return '该地区无法访问这个视频'
    case 62002:
      return '视频状态异常（可能已被锁定或审核中）'
    default:
      return message ? `${message}（${code}）` : `接口返回错误码 ${code}`
  }
}

// ---------------- WBI 签名 ----------------
// B 站把 img_key / sub_key 拼起来后按固定表重排取前 32 位作 mixinKey，
// 再对「按 key 排序的 query + mixinKey」做 md5 得到 w_rid。
const MIXIN_TAB = [
  46, 47, 18, 2, 53, 8, 23, 32, 15, 50, 10, 31, 58, 3, 45, 35, 27, 43, 5, 49, 33, 9, 42, 19, 29, 28,
  14, 39, 12, 38, 41, 13, 37, 48, 7, 16, 24, 55, 40, 61, 26, 17, 0, 1, 60, 51, 30, 4, 22, 25, 54, 21,
  56, 59, 6, 63, 57, 62, 11, 36, 20, 34, 44, 52
]

let wbiCache: { mixin: string; at: number } | null = null

async function wbiMixinKey(): Promise<string> {
  if (wbiCache && Date.now() - wbiCache.at < 10 * 60_000) return wbiCache.mixin
  const res = await apiJson<{ wbi_img?: { img_url: string; sub_url: string } }>('/x/web-interface/nav')
  const img = res.data?.wbi_img
  if (!img) throw new Error('获取 WBI 密钥失败')
  const pick = (u: string): string => u.split('/').pop()?.split('.')[0] ?? ''
  const raw = pick(img.img_url) + pick(img.sub_url)
  if (raw.length < 64) throw new Error('WBI 密钥格式异常')
  const mixin = MIXIN_TAB.map((i) => raw[i]).join('').slice(0, 32)
  wbiCache = { mixin, at: Date.now() }
  return mixin
}

async function signedQuery(params: Record<string, string | number>): Promise<string> {
  const mixin = await wbiMixinKey()
  const all: Record<string, string> = { ...params, wts: String(Math.round(Date.now() / 1000)) } as Record<
    string,
    string
  >
  for (const k of Object.keys(all)) all[k] = String(all[k])
  const query = Object.keys(all)
    .sort()
    .map((k) => `${encodeURIComponent(k)}=${encodeURIComponent(all[k].replace(/[!'()*]/g, ''))}`)
    .join('&')
  const rid = createHash('md5').update(query + mixin).digest('hex')
  return `${query}&w_rid=${rid}`
}

// ---------------- 登录 ----------------

export async function qrLoginStart(): Promise<{ key: string; url: string }> {
  const res = await apiJson<{ url: string; qrcode_key: string }>(
    `${PASSPORT}/x/passport-login/web/qrcode/generate?source=main-fe-header`,
    { withCookie: false }
  )
  if (res.code !== 0 || !res.data?.qrcode_key) {
    throw new Error('获取登录二维码失败：' + explainCode(res.code, res.message))
  }
  return { key: res.data.qrcode_key, url: res.data.url }
}

export type QrState = 'waiting' | 'scanned' | 'confirmed' | 'expired' | 'error'

export interface QrPollResult {
  state: QrState
  message: string
  profile?: BiliProfile
}

/** 从响应里收集 Set-Cookie；登录成功时 data.url 里也带着同样的凭据，双保险 */
function collectCookies(res: Response, fallbackUrl?: string): Record<string, string> {
  const jar: Record<string, string> = { ...(readAuth()?.cookies ?? {}) }
  let list: string[] = []
  const headers = res.headers as Headers & { getSetCookie?: () => string[] }
  try {
    if (typeof headers.getSetCookie === 'function') list = headers.getSetCookie()
  } catch {
    /* 老版本 undici 没有 getSetCookie */
  }
  if (!list.length) {
    const raw = res.headers.get('set-cookie')
    if (raw) list = raw.split(/,(?=[^;,]+=)/)
  }
  for (const line of list) {
    const pair = line.split(';')[0]
    const idx = pair.indexOf('=')
    if (idx <= 0) continue
    const key = pair.slice(0, idx).trim()
    const value = pair.slice(idx + 1).trim()
    if (key && value && !key.startsWith('.')) jar[key] = value
  }
  if (fallbackUrl) {
    try {
      const u = new URL(fallbackUrl)
      for (const k of ['SESSDATA', 'bili_jct', 'DedeUserID', 'DedeUserID__ckMd5', 'sid']) {
        const v = u.searchParams.get(k)
        if (v) jar[k] = v
      }
    } catch {
      /* ignore */
    }
  }
  for (const k of Object.keys(jar)) {
    if (!jar[k] || /^(expires|path|domain|max-age|samesite|secure|httponly)$/i.test(k)) delete jar[k]
  }
  return jar
}

export async function qrLoginPoll(key: string): Promise<QrPollResult> {
  const res = await biliFetch(
    `${PASSPORT}/x/passport-login/web/qrcode/poll?qrcode_key=${encodeURIComponent(key)}&source=main-fe-header`,
    { withCookie: false }
  )
  let body: ApiResult<{ code: number; message: string; url?: string }>
  try {
    body = (await res.json()) as ApiResult<{ code: number; message: string; url?: string }>
  } catch {
    return { state: 'error', message: '登录状态查询失败' }
  }
  const sub = body.data?.code
  if (sub === 86101) return { state: 'waiting', message: '等待手机扫码' }
  if (sub === 86090) return { state: 'scanned', message: '已扫码，请在手机上点「确认登录」' }
  if (sub === 86038) return { state: 'expired', message: '二维码已过期，点「刷新二维码」重来' }
  if (sub !== 0) return { state: 'error', message: body.data?.message || body.message || '登录失败' }

  const cookies = collectCookies(res, body.data?.url)
  if (!cookies.SESSDATA) return { state: 'error', message: '登录成功但没取到凭据，请重试' }
  writeAuth({ cookies, at: Date.now() })
  const profile = await fetchProfile()
  if (!profile) return { state: 'error', message: '登录凭据无效，请重试' }
  writeAuth({ cookies, profile, at: Date.now() })
  return { state: 'confirmed', message: `已登录：${profile.name}`, profile }
}

export async function fetchProfile(): Promise<BiliProfile | null> {
  try {
    const res = await apiJson<{
      isLogin: boolean
      mid?: number
      uname?: string
      face?: string
      vipStatus?: number
    }>('/x/web-interface/nav')
    if (res.code !== 0 || !res.data?.isLogin) return null
    return {
      mid: String(res.data.mid ?? ''),
      name: res.data.uname ?? 'B 站用户',
      avatar: res.data.face ?? '',
      vip: res.data.vipStatus === 1
    }
  } catch {
    return null
  }
}

export async function authState(): Promise<BiliAuthState> {
  const auth = readAuth()
  const dir = biliDir()
  if (!auth) return { loggedIn: false, dir }
  const profile = auth.profile ?? (await fetchProfile()) ?? undefined
  if (!profile) {
    // Cookie 失效（比如在别处退出登录）：清掉本地登录态，避免界面显示假登录
    writeAuth(null)
    return { loggedIn: false, dir }
  }
  return { loggedIn: true, profile, dir }
}

export function logout(): void {
  writeAuth(null)
}

// ---------------- 解析视频 ----------------

export function extractId(input: string): string | null {
  const text = input.trim()
  const bv = /BV([0-9A-Za-z]{10})/.exec(text)
  if (bv) return 'BV' + bv[1]
  const av = /\bav(\d+)/i.exec(text)
  if (av) return 'av' + av[1]
  if (/^BV[0-9A-Za-z]{10}$/.test(text)) return text
  return null
}

/** b23.tv / bili2233.cn 短链要跟一次跳转才能拿到 BV 号 */
async function expandShortLink(input: string): Promise<string> {
  if (!/b23\.tv|bili2233\.cn|bili22\.cn/i.test(input)) return input
  try {
    const res = await biliFetch(input, { withCookie: false, timeoutMs: 12000 })
    return res.url || input
  } catch {
    return input
  }
}

export async function resolveVideo(input: string): Promise<BiliVideo> {
  let text = await expandShortLink(input.trim())
  if (!text.startsWith('http') && !/^BV|^av/i.test(text)) {
    text = 'https://www.bilibili.com/video/' + text
  }
  const id = extractId(text)
  if (!id) throw new Error('没认出视频号：请粘贴 bilibili.com 的视频链接、b23.tv 短链或 BV 号')

  const query = id.startsWith('av') ? `aid=${id.slice(2)}` : `bvid=${id}`
  const res = await apiJson<{
    bvid: string
    aid: number
    title: string
    pic: string
    duration: number
    desc: string
    owner?: { mid: number; name: string }
    pages?: { cid: number; page: number; part: string; duration: number }[]
    cid?: number
  }>(`/x/web-interface/view?${query}`)
  if (res.code !== 0 || !res.data) throw new Error(explainCode(res.code, res.message))

  const d = res.data
  const pages: BiliPage[] = (d.pages ?? []).map((p) => ({
    cid: p.cid,
    page: p.page,
    part: p.part || `P${p.page}`,
    duration: p.duration
  }))
  if (!pages.length && d.cid) pages.push({ cid: d.cid, page: 1, part: d.title, duration: d.duration })

  const pParam = /[?&]p=(\d+)/.exec(text)
  const page = pParam ? Math.max(1, Math.min(pages.length, Number(pParam[1]))) : 1

  return {
    bvid: d.bvid,
    aid: d.aid,
    title: d.title,
    cover: (d.pic || '').replace(/^http:/, 'https:'),
    duration: d.duration,
    author: d.owner?.name ?? '未知 UP 主',
    authorId: d.owner?.mid ?? 0,
    url: `https://www.bilibili.com/video/${d.bvid}`,
    desc: (d.desc ?? '').slice(0, 200),
    pages,
    page
  }
}

// ---------------- 取音频流 ----------------

interface DashAudio {
  id: number
  bandwidth: number
  baseUrl: string
  backupUrl?: string[]
}

async function pickAudioStream(bvid: string, cid: number): Promise<DashAudio> {
  const query = await signedQuery({ bvid, cid, fnval: 4048, fnver: 0, fourk: 1 })
  const res = await apiJson<{
    dash?: { audio?: DashAudio[]; flac?: { audio?: DashAudio | null } }
    durl?: { url: string }[]
  }>(`/x/player/wbi/playurl?${query}`)
  if (res.code !== 0) throw new Error(explainCode(res.code, res.message))

  // 音视频是分离的：视频清晰度（480P / 1080P+ / 4K）不影响音频。
  // 音质只取决于这条音轨 id：30216=64k、30232=132k、30280=192k（AAC），
  // 更高的 30250(Dolby) / 30251(Hi-Res FLAC) 要大会员，且与 m4a 输出不兼容（暂不选）。
  const list = [...(res.data?.dash?.audio ?? [])]
  if (!list.length) {
    throw new Error(
      res.data?.dash?.flac?.audio
        ? '这个视频只有 Hi-Res 无损音轨（需要大会员容器），当前版本还没支持'
        : '这个视频没有可用的音频流（可能是互动视频或特殊稿件）'
    )
  }
  return list.sort((a, b) => b.bandwidth - a.bandwidth)[0]
}

async function downloadToFile(
  url: string,
  dest: string,
  onProgress?: (pct: number) => void
): Promise<void> {
  const res = await fetch(url, {
    headers: { ...BASE_HEADERS },
    redirect: 'follow',
    signal: AbortSignal.timeout(15 * 60_000)
  })
  if (!res.ok || !res.body) throw new Error(`音轨下载失败 HTTP ${res.status}`)
  const total = Number(res.headers.get('content-length') ?? 0)
  const out = createWriteStream(dest)
  const reader = res.body.getReader()
  let received = 0
  try {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      received += value.byteLength
      if (total > 0) onProgress?.(Math.min(100, (received / total) * 100))
      if (!out.write(Buffer.from(value))) await once(out, 'drain')
    }
  } finally {
    out.end()
    await finished(out).catch(() => undefined)
  }

  // CDN 有时会返回 200 却只给一段 XML 错误，用 ftyp 魔数兜一下（只读前 12 字节）
  const head = Buffer.alloc(12)
  const fd = openSync(dest, 'r')
  try {
    readSync(fd, head, 0, 12, 0)
  } finally {
    closeSync(fd)
  }
  if (head.subarray(4, 8).toString('latin1') !== 'ftyp') {
    throw new Error('音轨文件不完整（CDN 返回异常）')
  }
}

function sanitizeFileName(name: string): string {
  const cleaned = name
    .replace(/[\\/:*?"<>|\u0000-\u001f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/[. ]+$/, '')
  return (cleaned || '未命名音频').slice(0, 80)
}

function uniquePath(dir: string, base: string, ext: string): string {
  let path = join(dir, base + ext)
  let i = 2
  while (existsSync(path)) {
    path = join(dir, `${base} (${i})${ext}`)
    i++
  }
  return path
}

/**
 * B 站分P标题往往自带完整主标题（只有「英-」「P2」这类前后缀不同），
 * 直接 `${title} - ${part}` 会拼出一长串重复文字，这里做个包含判断。
 */
function composeName(title: string, part?: string): string {
  const main = title.trim()
  const sub = (part ?? '').trim()
  if (!sub || sub === main) return main
  if (sub.includes(main)) return sub
  if (main.includes(sub)) return main
  return `${main} - ${sub}`
}

export interface DownloadInput {
  bvid: string
  cid: number
  title: string
  part?: string
  author?: string
  cover?: string
  url?: string
  onProgress?: (pct: number, message: string) => void
}

export interface DownloadResult {
  path: string
  title: string
  size: number
}

/**
 * 下载某分P 的最高码率音轨并保存成 m4a。
 * 进度分配：0-70% 下载音轨，70-80% 下载封面，80-99% 转封装，100 完成。
 */
export async function downloadAudio(input: DownloadInput): Promise<DownloadResult> {
  const { bvid, cid, onProgress } = input
  const report = (pct: number, message: string): void => onProgress?.(pct, message)

  report(1, '解析音频地址…')
  const stream = await pickAudioStream(bvid, cid)

  const stamp = `${bvid}-${cid}-${Date.now()}`
  const audioTmp = join(tempDir(), `bili-${stamp}.m4s`)
  const coverTmp = join(tempDir(), `bili-${stamp}.jpg`)

  try {
    report(3, '开始下载音轨…')
    let lastPct = -1
    try {
      await downloadToFile(stream.baseUrl, audioTmp, (p) => {
        const mapped = Math.round(3 + (p / 100) * 67)
        if (mapped !== lastPct) {
          lastPct = mapped
          report(mapped, `下载音轨 ${Math.round(p)}%`)
        }
      })
    } catch (e) {
      const backup = stream.backupUrl?.[0]
      if (!backup) throw e
      report(3, '主线路失败，换备用线路重试…')
      await downloadToFile(backup, audioTmp, (p) => {
        const mapped = Math.round(3 + (p / 100) * 67)
        if (mapped !== lastPct) {
          lastPct = mapped
          report(mapped, `下载音轨 ${Math.round(p)}%`)
        }
      })
    }

    let hasCover = false
    if (input.cover) {
      report(72, '下载封面…')
      try {
        const res = await fetch(input.cover, { headers: { ...BASE_HEADERS }, signal: AbortSignal.timeout(15000) })
        if (res.ok) {
          const buf = Buffer.from(await res.arrayBuffer())
          // ffmpeg 按内容识别格式，扩展名无所谓，统一落一个临时文件
          if (buf.length > 1024) {
            writeFileSync(coverTmp, buf)
            hasCover = true
          }
        }
      } catch {
        /* 封面失败不影响出歌 */
      }
    }

    const base = sanitizeFileName(composeName(input.title, input.part))
    const name = composeName(input.title, input.part)
    const outPath = uniquePath(biliDir(), base, '.m4a')

    report(82, '转封装为 m4a…')
    const args = ['-i', audioTmp]
    if (hasCover) args.push('-i', coverTmp)
    args.push('-map', '0:a')
    if (hasCover) {
      args.push('-map', '1:v', '-c:v', 'mjpeg', '-pix_fmt', 'yuvj420p', '-disposition:v', 'attached_pic')
    }
    args.push(
      '-c:a',
      'copy',
      '-metadata',
      `title=${name}`,
      '-metadata',
      `artist=${input.author || 'B 站'}`,
      '-metadata',
      'album=B站音频',
      '-metadata',
      `comment=${input.url || `https://www.bilibili.com/video/${bvid}`}`
    )
    if (input.part && input.part !== input.title) args.push('-metadata', `album_artist=${input.part}`)
    args.push('-movflags', '+faststart', outPath)

    try {
      await runFfmpeg(args, { timeoutMs: 5 * 60_000 })
    } catch (e) {
      // 少数老音轨 copy 不进去，退化成重新编码
      report(90, '直接复制失败，改为重新编码…')
      await runFfmpeg(
        [
          '-i',
          audioTmp,
          ...(hasCover ? ['-i', coverTmp] : []),
          '-map',
          '0:a',
          ...(hasCover ? ['-map', '1:v', '-c:v', 'mjpeg', '-pix_fmt', 'yuvj420p', '-disposition:v', 'attached_pic'] : []),
          '-c:a',
          'aac',
          '-b:a',
          '192k',
          '-metadata',
          `title=${name}`,
          '-metadata',
          `artist=${input.author || 'B 站'}`,
          '-movflags',
          '+faststart',
          outPath
        ],
        { timeoutMs: 8 * 60_000 }
      )
      if (!existsSync(outPath)) throw e
    }

    report(100, '完成')
    const info = await stat(outPath)
    return { path: outPath, title: name, size: info.size }
  } finally {
    for (const f of [audioTmp, coverTmp]) {
      await unlink(f).catch(() => undefined)
    }
  }
}
