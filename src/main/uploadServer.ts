import Fastify, { type FastifyInstance } from 'fastify'
import { createWriteStream, existsSync } from 'node:fs'
import { mkdir, open, readdir, rename, rm, stat } from 'node:fs/promises'
import { basename, dirname, extname, join, parse } from 'node:path'
import { pipeline } from 'node:stream/promises'
import { createHash, randomBytes } from 'node:crypto'
import { networkInterfaces } from 'node:os'
import { AUDIO_EXT, getStore, KGM_EXT, VIDEO_EXT } from './store'
import { decryptKgmBatch, sniffEncrypted } from './kgm'
import { validateMedia } from './ffmpeg'
import { scanFolder } from './scanner'
import { inboxDir } from './paths'
import { setLanInfo } from './lan'

const LAN_PORT = 4610

function lanAddress(): string | null {
  const nets = networkInterfaces()
  const candidates: string[] = []
  for (const list of Object.values(nets)) {
    for (const net of list ?? []) {
      if (net.family !== 'IPv4' || net.internal) continue
      if (net.address.startsWith('169.254.')) continue
      candidates.push(net.address)
    }
  }
  // 优先常见家用网段
  candidates.sort((a, b) => {
    const score = (ip: string) =>
      ip.startsWith('192.168.') ? 0 : ip.startsWith('10.') ? 1 : ip.startsWith('172.') ? 2 : 3
    return score(a) - score(b)
  })
  return candidates[0] ?? null
}

function safeName(raw: string): string {
  const base = basename(raw).replace(/[\\/:*?"<>|]/g, '_').trim()
  return base || 'upload.bin'
}

function uniquePath(target: string): string {
  if (!existsSync(target)) return target
  const dir = dirname(target)
  const { name, ext } = parse(target)
  let i = 2
  let candidate = join(dir, `${name} (${i})${ext}`)
  while (existsSync(candidate)) {
    i++
    candidate = join(dir, `${name} (${i})${ext}`)
  }
  return candidate
}

function fmtSize(bytes: number): string {
  if (bytes > 1024 * 1024) return (bytes / 1024 / 1024).toFixed(1) + ' MB'
  return Math.max(1, Math.round(bytes / 1024)) + ' KB'
}

const STRIP_EXT = new Set<string>([...AUDIO_EXT, ...VIDEO_EXT, '.kgm', '.vpr'])

/** 去掉所有尾部扩展名，再抹掉重名时加的 " (2)" 后缀，用来判断「是不是同一首歌」 */
function baseKey(filename: string): string {
  let base = filename
  for (;;) {
    const ext = extname(base).toLowerCase()
    if (!STRIP_EXT.has(ext)) break
    base = base.slice(0, -ext.length)
  }
  return base.replace(/\s*\(\d+\)$/, '').trim().toLowerCase()
}

/** 只读头尾各 128KB 算指纹：够区分不同文件，又不用把 30MB 全读一遍 */
async function quickHash(file: string): Promise<string> {
  const info = await stat(file)
  const chunk = 128 * 1024
  const fh = await open(file, 'r')
  try {
    const headLen = Math.min(chunk, info.size)
    const head = Buffer.alloc(headLen)
    if (headLen) await fh.read(head, 0, headLen, 0)
    const tailLen = Math.min(chunk, Math.max(0, info.size - headLen))
    const tail = Buffer.alloc(tailLen)
    if (tailLen) await fh.read(tail, 0, tailLen, info.size - tailLen)
    return createHash('sha1').update(String(info.size)).update(head).update(tail).digest('hex')
  } finally {
    await fh.close()
  }
}

/** 目录里是否已经有内容相同的文件（改名、重复传都能认出来） */
async function findDuplicate(inbox: string, file: string): Promise<string | null> {
  const self = basename(file)
  const key = baseKey(self)
  let names: string[]
  try {
    names = await readdir(inbox)
  } catch {
    return null
  }
  const mine = await quickHash(file)
  for (const name of names) {
    if (name === self || !STRIP_EXT.has(extname(name).toLowerCase())) continue
    if (baseKey(name) !== key) continue
    try {
      if ((await quickHash(join(inbox, name))) === mine) return name
    } catch {
      /* 读不了就跳过 */
    }
  }
  return null
}

function page(token: string): string {
  return `<!doctype html>
<html lang="zh-CN"><head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta name="theme-color" content="#0e0e13">
<title>手机传歌</title>
<style>
*{box-sizing:border-box;-webkit-tap-highlight-color:transparent}
body{margin:0;background:#0e0e13;color:#e8e8f0;font:15px/1.6 -apple-system,BlinkMacSystemFont,"PingFang SC","Microsoft YaHei",sans-serif;padding:20px 16px 40px}
h1{font-size:19px;margin:0 0 6px;font-weight:600}
.sub{color:#8b8b9d;font-size:13px;margin-bottom:22px;line-height:1.7}
.card{background:#15151c;border:1px solid #262632;border-radius:14px;padding:16px;margin-bottom:14px}
.pick{display:block;text-align:center;padding:26px 12px;border:1.5px dashed #36364a;border-radius:12px;color:#a9a9bd;font-size:14px;cursor:pointer}
.pick:active{background:#1c1c26}
.pick strong{display:block;color:#7c8cff;font-size:15px;margin-bottom:4px}
.pick .fmt{display:block;font-size:12px;color:#5f5f70;margin-top:6px;letter-spacing:.3px}
input[type=file]{display:none}
select{width:100%;height:42px;background:#1a1a23;color:#e8e8f0;border:1px solid #262632;border-radius:10px;padding:0 12px;font-size:15px;outline:none;margin-top:10px}
label.t{display:block;font-size:12px;color:#8b8b9d;margin:14px 0 0}
.btn{width:100%;height:46px;border:none;border-radius:12px;background:#7c8cff;color:#0e0e18;font-size:15px;font-weight:600;margin-top:16px}
.btn:disabled{opacity:.45}
.btn.ghost{background:#1a1a23;color:#e8e8f0;border:1px solid #262632;font-weight:400;margin-top:10px}
.list{margin-top:14px}
.row{display:flex;align-items:center;gap:10px;padding:10px 0;border-top:1px solid #23232e;font-size:13px}
.row:first-child{border-top:none}
.nm{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.st{font-size:12px;color:#8b8b9d;flex-shrink:0}
.st.ok{color:#4ade80}.st.err{color:#ff6b6b}
.bar{height:4px;background:#262632;border-radius:2px;overflow:hidden;margin-top:4px}
.bar>i{display:block;height:100%;width:0;background:#7c8cff;transition:width .2s}
.tip{font-size:12px;color:#5f5f70;margin-top:10px;line-height:1.7}
</style></head>
<body>
<h1>手机传歌</h1>
<div class="sub">选好的文件会传到电脑上的「音乐 / 手机传歌」目录。<br>加密的 .kgm 会自动解密，然后进曲库。</div>

<div class="card">
  <label class="pick" for="f"><strong>选择文件</strong>可以多选<span class="fmt">kgm · mp3 · flac · wav · 视频</span></label>
  <input id="f" type="file" multiple accept=".kgm,.vpr,audio/*,video/*">
  <label class="t">解密后加入歌单（可选）</label>
  <select id="pl"><option value="">不加，只进曲库</option></select>
  <button class="btn" id="go" disabled>开始上传</button>
  <button class="btn ghost" id="clr">清空列表</button>
  <div class="list" id="list"></div>
</div>
<div class="tip">电脑和手机要连同一个 WiFi。传完回电脑上看「手机传歌」歌单。<br>网络波动会自动重试 3 次，传一半断掉的文件会被丢弃，不会留下坏文件。</div>

<script>
const TOKEN = ${JSON.stringify(token)};
const f = document.getElementById('f'), list = document.getElementById('list');
const go = document.getElementById('go'), pl = document.getElementById('pl');
let files = [];

fetch('/u/' + TOKEN + '/info').then(r => r.json()).then(d => {
  (d.playlists || []).forEach(p => {
    const o = document.createElement('option');
    o.value = p.id; o.textContent = p.name + '（' + p.trackCount + ' 首）';
    pl.appendChild(o);
  });
}).catch(() => {});

function render() {
  list.innerHTML = '';
  files.forEach((it, i) => {
    const row = document.createElement('div');
    row.className = 'row';
    const nm = document.createElement('div');
    nm.className = 'nm';
    nm.textContent = it.file.name;
    const st = document.createElement('div');
    st.className = 'st';
    st.textContent = it.state === 'wait' ? Math.max(1, Math.round(it.file.size/1024)) + ' KB'
      : it.state === 'up' ? (it.attempt > 1 ? '重试 ' + it.attempt + '/' + MAX_TRIES + ' · ' : '') + Math.round(it.pct) + '%'
      : it.state === 'ok' ? '✓ ' + it.msg
      : it.state === 'err' ? '✕ ' + it.msg : '';
    if (it.state === 'ok') st.classList.add('ok');
    if (it.state === 'err') st.classList.add('err');
    row.appendChild(nm); row.appendChild(st);
    list.appendChild(row);
  });
  refreshBtn();
}

// 按钮文案跟着状态走：有失败的就变成「重试」
function refreshBtn() {
  const failed = files.filter(x => x.state === 'err').length;
  const pending = files.filter(x => x.state !== 'ok').length;
  const busy = files.some(x => x.state === 'up');
  if (!files.length) { go.textContent = '开始上传'; go.disabled = true; return; }
  if (busy) { go.disabled = true; return; }
  if (!pending) { go.textContent = '全部完成'; go.disabled = true; return; }
  go.disabled = false;
  go.textContent = failed ? '重试失败的 ' + failed + ' 个' : '开始上传 ' + pending + ' 个';
}

f.addEventListener('change', () => {
  files = [...f.files].map(file => ({ file, state: 'wait', pct: 0, msg: '', attempt: 0 }));
  render();
});

document.getElementById('clr').onclick = () => { files = []; f.value = ''; render(); };

const MAX_TRIES = 3;
const STALL_MS = 15000; // 超过这么久没有进度，就判定为断网

function sleep(ms) { return new Promise(r => setTimeout(r, ms)); }

// 单次上传：返回 true 表示成功；失败时用 it.retryable 区分「该重试」还是「重试也没用」
function uploadOnce(it) {
  return new Promise(resolve => {
    const xhr = new XMLHttpRequest();
    const url = '/u/' + TOKEN + '/upload?name=' + encodeURIComponent(it.file.name) +
      (pl.value ? '&playlist=' + encodeURIComponent(pl.value) : '');
    xhr.open('POST', url);
    xhr.setRequestHeader('Content-Type', 'application/octet-stream');
    it.state = 'up'; it.retryable = false; render();

    let lastTick = Date.now();
    let stalled = false;
    const watchdog = setInterval(() => {
      if (Date.now() - lastTick > STALL_MS) { stalled = true; clearInterval(watchdog); xhr.abort(); }
    }, 3000);

    xhr.upload.onprogress = e => {
      lastTick = Date.now();
      if (e.lengthComputable) { it.pct = e.loaded / e.total * 100; render(); }
    };

    xhr.onload = () => {
      clearInterval(watchdog);
      let d = {};
      try { d = JSON.parse(xhr.responseText); } catch (e) {}
      if (xhr.status === 200 && d.ok) {
        it.state = 'ok';
        it.msg = d.duplicate ? '已在曲库，跳过' : (d.decrypted ? '已解密' : '已入库');
        render(); resolve(true); return;
      }
      // 5xx 多半是服务端临时问题，值得重试；4xx 是文件本身不行，重试无意义
      it.state = 'err';
      it.retryable = xhr.status >= 500;
      it.msg = d.error || ('HTTP ' + xhr.status);
      render(); resolve(false);
    };

    xhr.onerror = () => {
      clearInterval(watchdog);
      it.state = 'err'; it.retryable = true;
      it.msg = stalled ? '传输卡住' : '网络中断';
      render(); resolve(false);
    };
    xhr.onabort = () => {
      clearInterval(watchdog);
      it.state = 'err'; it.retryable = true;
      it.msg = '传输中断';
      render(); resolve(false);
    };

    xhr.send(it.file);
  });
}

async function uploadWithRetry(it) {
  for (let attempt = 1; attempt <= MAX_TRIES; attempt++) {
    it.attempt = attempt;
    if (attempt > 1) render();
    if (await uploadOnce(it)) { it.attempt = 0; return true; }
    if (!it.retryable) { it.attempt = 0; return false; }
    if (attempt < MAX_TRIES) {
      it.msg = '连接中断，' + (attempt + 1) + '/' + MAX_TRIES + ' 次尝试中';
      it.state = 'up';
      render();
      await sleep(1200 * attempt); // 退避 1.2s → 2.4s
    } else {
      it.state = 'err';
      it.msg = '重试 ' + MAX_TRIES + ' 次仍未成功';
      it.attempt = 0;
      render();
    }
  }
  return false;
}

go.onclick = async () => {
  const pending = files.filter(x => x.state !== 'ok');
  go.disabled = true;
  refreshBtn();
  for (const it of pending) {
    await uploadWithRetry(it);
  }
  render();
};
</script>
</body></html>`
}

export async function startLanServer(): Promise<{ port: number; url: string }> {
  const token = randomBytes(8).toString('hex')
  const inbox = inboxDir()
  await mkdir(inbox, { recursive: true })

  const app: FastifyInstance = Fastify({ logger: false, bodyLimit: 512 * 1024 * 1024 })

  // 二进制直接流式落盘，不整块进内存
  app.addContentTypeParser('application/octet-stream', (_req, payload, done) => {
    done(null, payload)
  })

  app.addHook('onRequest', async (req, reply) => {
    reply.header('Access-Control-Allow-Origin', '*')
    reply.header('Access-Control-Allow-Headers', 'Content-Type')
    if (req.method === 'OPTIONS') {
      reply.code(204).send()
      return reply
    }
  })

  const checkToken = (t: string): boolean => t === token

  app.get('/', async (_req, reply) => {
    reply.type('text/html; charset=utf-8')
    return '<h1>手机传歌</h1><p>请扫描电脑上「手机传歌」窗口里的二维码。</p>'
  })

  app.get('/u/:token', async (req, reply) => {
    const { token: t } = req.params as { token: string }
    if (!checkToken(t)) {
      reply.code(403).type('text/plain; charset=utf-8')
      return '链接已失效，请在电脑上重新打开「手机传歌」获取新二维码。'
    }
    reply.type('text/html; charset=utf-8')
    return page(token)
  })

  app.get('/u/:token/info', async (req, reply) => {
    const { token: t } = req.params as { token: string }
    if (!checkToken(t)) {
      reply.code(403).send({ error: '链接已失效' })
      return
    }
    const store = getStore()
    const playlists = store.playlists
      .filter((p) => p.source === 'manual')
      .map((p) => ({ id: p.id, name: p.name, trackCount: store.getItems(p.id).length }))
    return { playlists, inbox }
  })

  app.post('/u/:token/upload', async (req, reply) => {
    const { token: t } = req.params as { token: string }
    if (!checkToken(t)) {
      reply.code(403).send({ error: '链接已失效' })
      return
    }
    const q = req.query as { name?: string; playlist?: string }
    const body = req.body as unknown
    if (!body || typeof (body as any).pipe !== 'function') {
      reply.code(400).send({ error: '没有收到文件内容' })
      return
    }

    const name = safeName(q.name ?? 'upload.bin')
    const ext = extname(name).toLowerCase()

    // 先看扩展名，不合规的直接拒绝，不往磁盘写垃圾
    if (!KGM_EXT.has(ext) && !AUDIO_EXT.has(ext) && !VIDEO_EXT.has(ext)) {
      ;(body as any).resume?.()
      reply.code(400)
      return { ok: false, name, size: 0, error: '不是音频或加密文件' }
    }

    const target = uniquePath(join(inbox, name))
    // 先写临时文件，传完再原子改名：网络中断不会在曲库目录里留下半截文件
    const part = `${target}.${randomBytes(4).toString('hex')}.part`
    try {
      await pipeline(body as NodeJS.ReadableStream, createWriteStream(part))
      await rename(part, target)
    } catch (e) {
      await rm(part, { force: true })
      reply.code(500)
      return { ok: false, name, size: 0, error: '传输中断，已丢弃不完整文件' }
    }

    const info = await stat(target)

    let decrypted = false
    let finalPath = target

    // 名字以 .flac/.mp3 结尾不代表内容没加密，按文件头判断
    const sniffed = await sniffEncrypted(target)
    if (sniffed || KGM_EXT.has(ext)) {
      const result = await decryptKgmBatch([target])
      if (!result.decrypted.length) {
        const reason =
          result.failed[0]?.reason ?? result.skipped[0]?.reason ?? '解密失败，可能不是有效的 kgm/vpr'
        // 手机端还留着原件，电脑这边不必留个解不开的残件
        await rm(target, { force: true })
        return { ok: false, name, size: info.size, error: reason }
      }
      finalPath = result.decrypted[0].to
      decrypted = true
    } else {
      // 没加密就当普通音频，但必须确认真的能解码：ffprobe 对垃圾数据也会报告"有音频流"，
      // 所以还要看时长，时长为 0 的一律当坏文件
      // 没加密就当普通音频，但必须确认真的能解码：垃圾数据也可能被嗅探成"有音频流"，
      // 所以还要求有可读时长
      const check = await validateMedia(target)
      if (!check.ok) {
        console.error('[lan] 拒收', target, check.why ?? '')
        await rm(target, { force: true })
        return { ok: false, name, size: info.size, error: '无法解码，可能不是有效音频文件' }
      }
    }

    // 同名且内容一样 → 曲库里已经有了，不再存第二份
    const dup = await findDuplicate(inbox, finalPath)
    if (dup) {
      await rm(finalPath, { force: true })
      const existing = getStore().getTrackByPath(join(inbox, dup))
      return {
        ok: true,
        duplicate: true,
        name,
        size: info.size,
        title: existing?.title ?? parse(dup).name,
        trackId: existing?.id ?? null
      }
    }

    try {
      await scanFolder(inbox, { decryptKgm: false })
    } catch (e) {
      console.error('[lan] 入库失败', e)
    }

    const store = getStore()
    const track = store.getTrackByPath(finalPath)
    if (track && q.playlist) store.addToPlaylist(q.playlist, [track.id])

    return {
      ok: true,
      name,
      size: info.size,
      decrypted,
      title: track?.title ?? parse(finalPath).name,
      trackId: track?.id ?? null,
      sizeText: fmtSize(info.size)
    }
  })

  const ip = lanAddress()
  if (!ip) {
    setLanInfo({ enabled: false, url: '', port: 0, inbox, error: '没有找到局域网 IP，请检查网络连接' })
    throw new Error('没有找到局域网 IP')
  }

  let port = LAN_PORT
  try {
    await app.listen({ host: '0.0.0.0', port })
  } catch {
    // 端口被占用就换随机端口
    await app.listen({ host: '0.0.0.0', port: 0 })
    const addr = app.server.address()
    port = typeof addr === 'object' && addr ? addr.port : LAN_PORT
  }

  const url = `http://${ip}:${port}/u/${token}`
  setLanInfo({ enabled: true, url, port, inbox })
  console.log('[lan] 手机传歌已启动', url)
  return { port, url }
}
