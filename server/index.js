/**
 * MyCenter Gallery 相册后端
 * 功能：绑定本地目录（默认 ~/Pictures/vincent），提供目录浏览/文件列表 API
 * 端口：18910（避开 OpenMemo 18900）
 * 安全：所有路径必须解析到绑定目录内（防目录穿越）
 */
import express from 'express';
import cors from 'cors';
import fs from 'fs';
import path from 'path';
import os from 'os';
import { spawn } from 'child_process';
import { createHash } from 'crypto';
import sharp from 'sharp';
import ffmpegStatic from 'ffmpeg-static';

// ffmpeg 解析：优先 ffmpeg-static 自带二进制，否则用系统 PATH 的 ffmpeg（跨平台，含 Windows）
let ffmpegBin = 'ffmpeg';
try {
  if (ffmpegStatic && fs.existsSync(ffmpegStatic)) ffmpegBin = ffmpegStatic;
} catch (_) {}

const app = express();
app.use(cors());
app.use(express.json());

// ─── 绑定目录配置 ───
const BIND_DIR = process.env.GALLERY_DIR || path.join(os.homedir(), 'Pictures', 'vincent');
const PORT = process.env.GALLERY_PORT || 18910;
fs.mkdirSync(BIND_DIR, { recursive: true });  // 绑定目录不存在则自动创建（README 承诺的行为）

// 图片/视频扩展名
const IMAGE_EXTS = new Set(['.jpg', '.jpeg', '.png', '.gif', '.webp', '.heic', '.heif', '.bmp', '.tiff', '.tif', '.nef']);
const VIDEO_EXTS = new Set(['.mp4', '.mov', '.m4v', '.avi', '.mkv', '.webm']);
const AUDIO_EXTS = new Set(['.mp3', '.m4a', '.wav', '.aac', '.flac']);

// ─── 路径安全：解析并确认在绑定目录内 ───
function safeResolve(relPath = '') {
  // 去掉开头的 / 和 .. 危险段
  const cleaned = String(relPath).replace(/^\/+/, '').split('/').filter(seg => seg && seg !== '..').join('/');
  const abs = path.resolve(BIND_DIR, cleaned);
  if (!abs.startsWith(BIND_DIR + path.sep) && abs !== BIND_DIR) {
    return null;
  }
  return abs;
}

function relToAbs(rel) {
  const abs = safeResolve(rel);
  if (!abs) throw new Error('非法路径');
  return abs;
}

function fileType(ext) {
  if (IMAGE_EXTS.has(ext)) return 'image';
  if (VIDEO_EXTS.has(ext)) return 'video';
  if (AUDIO_EXTS.has(ext)) return 'audio';
  return 'other';
}

// ─── API：健康检查 ───
app.get('/api/health', (req, res) => {
  res.json({ status: 'ok', bindDir: BIND_DIR, port: PORT });
});

// ─── API：绑定目录信息 ───
app.get('/api/settings', (req, res) => {
  res.json({ bindDir: BIND_DIR });
});

// ─── API：目录树（懒加载：只返回一层子目录） ───
app.get('/api/dirs', (req, res) => {
  try {
    const abs = relToAbs(req.query.path || '');
    if (!fs.existsSync(abs) || !fs.statSync(abs).isDirectory()) {
      return res.status(404).json({ error: '目录不存在' });
    }
    const dirs = fs.readdirSync(abs, { withFileTypes: true })
      .filter(d => d.isDirectory() && !d.name.startsWith('.'))
      .map(d => {
        const full = path.join(abs, d.name);
        let fileCount = 0, imageCount = 0, videoCount = 0;
        try {
          const items = fs.readdirSync(full);
          fileCount = items.filter(i => !i.startsWith('.')).length;
          imageCount = items.filter(i => IMAGE_EXTS.has(path.extname(i).toLowerCase())).length;
          videoCount = items.filter(i => VIDEO_EXTS.has(path.extname(i).toLowerCase())).length;
        } catch (e) { /* 跳过无权限子目录 */ }
        return {
          name: d.name,
          rel: path.relative(BIND_DIR, full).split(path.sep).join('/'),
          fileCount, imageCount, videoCount,
        };
      })
      .sort((a, b) => a.name.localeCompare(b.name, 'zh'));
    res.json({ path: req.query.path || '', dirs });
  } catch (e) {
    res.status(400).json({ error: e.message });
  }
});

// ─── API：文件列表（分页） ───
app.get('/api/files', (req, res) => {
  try {
    const abs = relToAbs(req.query.path || '');
    if (!fs.existsSync(abs) || !fs.statSync(abs).isDirectory()) {
      return res.status(404).json({ error: '目录不存在' });
    }
    const page = parseInt(req.query.page || '1');
    const pageSize = parseInt(req.query.pageSize || '60');
    const typeFilter = req.query.type || 'all'; // all/image/video/audio

    const files = fs.readdirSync(abs, { withFileTypes: true })
      .filter(f => f.isFile() && !f.name.startsWith('.'))
      .map(f => {
        const full = path.join(abs, f.name);
        const ext = path.extname(f.name).toLowerCase();
        const stat = fs.statSync(full);
        return {
          name: f.name,
          rel: path.relative(BIND_DIR, full).split(path.sep).join('/'),
          ext,
          type: fileType(ext),
          size: stat.size,
          mtime: stat.mtimeMs,
        };
      })
      .filter(f => typeFilter === 'all' || f.type === typeFilter || (typeFilter === 'image' && f.type === 'other' && IMAGE_EXTS.has('.' + f.ext)))
      .sort((a, b) => a.name.localeCompare(b.name, 'zh'));

    const total = files.length;
    const start = (page - 1) * pageSize;
    const items = files.slice(start, start + pageSize);

    res.json({
      path: req.query.path || '',
      total,
      page,
      pageSize,
      hasMore: start + items.length < total,
      files: items,
    });
  } catch (e) {
    res.status(400).json({ error: e.message });
  }
});

// ─── 缩略图缓存目录 ───
const CACHE_DIR = path.join(os.homedir(), 'Pictures', '.gallery-cache');
// 缩略图生成锁：同一文件并发请求只生成一次
const genLock = {};

// 可靠执行外部命令（spawn detached + 进程组 kill，超时一定触发回调）
function runCmd(cmd, args, timeoutMs, cb) {
  let done = false;
  const cp = spawn(cmd, args, { detached: true });
  const timer = setTimeout(() => {
    if (!done) {
      // 杀整个进程组（qlmanage 会派生 QuickLook 子进程）
      try { process.kill(-cp.pid, 'SIGKILL'); } catch (_) {}
      try { cp.kill('SIGKILL'); } catch (_) {}
      done = true;
      cb(new Error('timeout'));
    }
  }, timeoutMs);
  cp.on('error', (err) => { if (!done) { clearTimeout(timer); done = true; cb(err); } });
  cp.on('exit', (code) => { if (!done) { clearTimeout(timer); done = true; cb(code === 0 ? null : new Error('exit ' + code)); } });
}
fs.mkdirSync(CACHE_DIR, { recursive: true });

// 缩略图尺寸
const THUMB_SIZE = 320;

// ─── API：缩略图（sips 生成，支持 HEIC/NEF → JPG，缓存到 ~/Pictures/.gallery-cache） ───
app.get('/api/thumb', (req, res) => {
  try {
    const rel = req.query.path || '';
    const abs = relToAbs(rel);
    if (!fs.existsSync(abs) || !fs.statSync(abs).isFile()) {
      return res.status(404).json({ error: '文件不存在' });
    }
    const ext = path.extname(abs).toLowerCase();
    const isImage = IMAGE_EXTS.has(ext);
    const isVideo = VIDEO_EXTS.has(ext);
    if (!isImage && !isVideo) {
      return res.status(404).json({ error: '不支持的类型' });
    }

    // size 参数（默认 THUMB_SIZE；放大预览用 1600）
    const size = Math.min(parseInt(req.query.size, 10) || THUMB_SIZE, 2000);

    // 缓存 key：路径 hash + mtime + size
    const stat = fs.statSync(abs);
    const hash = createHash('md5').update(rel + stat.mtimeMs + size).digest('hex').slice(0, 12);
    const cacheFile = path.join(CACHE_DIR, `${hash}.jpg`);

    if (fs.existsSync(cacheFile)) {
      return res.sendFile(cacheFile);
    }

    // 生成缩略图（异步：runCmd spawn 进程组 kill，禁止同步阻塞事件循环）
    const tmpOut = path.join(CACHE_DIR, `${hash}.tmp.jpg`);

    const finish = (ok) => {
      if (ok && fs.existsSync(tmpOut)) {
        try { fs.renameSync(tmpOut, cacheFile); } catch (_) {}
      }
      try { fs.rmSync(tmpOut, { force: true }); } catch (_) {}
      if (ok && fs.existsSync(cacheFile)) {
        res.sendFile(cacheFile);
      } else {
        // 生成失败/超时：返回 404（前端缩略图 onError 隐藏）
        res.status(404).json({ error: '缩略图生成失败' });
      }
    };

    const gen = () => {
      if (isImage) {
        const isRaw = /\.(nef|cr2|arw|dng|orf|rw2|pef|srw)$/i.test(abs);
        const isHeic = /\.(heic|heif)$/i.test(abs);
        // macOS：HEIC/HEIF/RAW 走 sips（实测可靠——sharp 内置 libheif 对 iPhone HEIC 解码失败 bad seek）
        // 非 macOS：HEIC 走 sharp 尝试（部分文件可能失败 → 404 前端隐藏）；RAW 无法解码 → 404
        if (process.platform === 'darwin' && (isRaw || isHeic)) {
          runCmd('sips', ['-Z', String(size), '-s', 'format', 'jpeg', '-s', 'formatOptions', '80', abs, '--out', tmpOut], 10000, (err) => finish(!err));
          return;
        }
        if (isRaw) { finish(false); return; }
        // sharp 跨平台：JPG/PNG/WebP/GIF/TIFF/HEIC(非macOS) → JPG（进程内异步，不阻塞事件循环）
        sharp(abs, { failOn: 'none', unlimited: true })
          .rotate() // 应用 EXIF 方向（同 sips 行为）
          .resize({ width: size, height: size, fit: 'inside', withoutEnlargement: true })
          .jpeg({ quality: 80 })
          .toFile(tmpOut)
          .then(() => finish(true))
          .catch(() => finish(false));
        return;
      }
      if (isVideo) {
        // ffmpeg 提取首帧作封面（跨平台；ffmpeg-static 或系统 ffmpeg，均不可用 → 404）
        runCmd(ffmpegBin, ['-y', '-ss', '0.1', '-i', abs, '-frames:v', '1', '-vf', `scale=${size}:-2`, tmpOut], 15000, (err) => finish(!err));
        return;
      }
      finish(false);
    };

    // 并发保护：同一文件同时多个请求 → 只生成一次
    if (!genLock[hash]) {
      genLock[hash] = true;
      gen();
      // 生成完成后释放锁
      const unlock = setInterval(() => {
        if (fs.existsSync(cacheFile) || !fs.existsSync(tmpOut)) {
          clearInterval(unlock);
          delete genLock[hash];
        }
      }, 1000);
    } else {
      // 正在生成中：短暂等待后重试（最多 12s）
      let tries = 0;
      const retry = setInterval(() => {
        tries++;
        if (fs.existsSync(cacheFile)) {
          clearInterval(retry);
          res.sendFile(cacheFile);
        } else if (tries > 12) {
          clearInterval(retry);
          res.status(404).json({ error: '缩略图生成中' });
        }
      }, 1000);
    }
  } catch (e) {
    res.status(400).json({ error: e.message });
  }
});

// ─── API：原始文件（图片/视频流式返回，支持 Range） ───
app.get('/api/file', (req, res) => {
  try {
    const abs = relToAbs(req.query.path || '');
    if (!fs.existsSync(abs) || !fs.statSync(abs).isFile()) {
      return res.status(404).json({ error: '文件不存在' });
    }
    const stat = fs.statSync(abs);
    const ext = path.extname(abs).toLowerCase();
    const mime = {
      '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png',
      '.gif': 'image/gif', '.webp': 'image/webp', '.heic': 'image/heic',
      '.bmp': 'image/bmp', '.tiff': 'image/tiff', '.nef': 'image/x-nikon-nef',
      '.mp4': 'video/mp4', '.mov': 'video/quicktime', '.m4v': 'video/x-m4v',
      '.webm': 'video/webm', '.mp3': 'audio/mpeg', '.m4a': 'audio/mp4',
      '.wav': 'audio/wav',
    }[ext] || 'application/octet-stream';

    // 支持 Range（视频拖进度条必需）
    const range = req.headers.range;
    if (range) {
      const parts = range.replace(/bytes=/, '').split('-');
      const start = parseInt(parts[0], 10);
      const end = parts[1] ? parseInt(parts[1], 10) : stat.size - 1;
      res.writeHead(206, {
        'Content-Range': `bytes ${start}-${end}/${stat.size}`,
        'Accept-Ranges': 'bytes',
        'Content-Length': end - start + 1,
        'Content-Type': mime,
      });
      fs.createReadStream(abs, { start, end }).pipe(res);
    } else {
      res.writeHead(200, {
        'Content-Length': stat.size,
        'Content-Type': mime,
        'Accept-Ranges': 'bytes',
      });
      fs.createReadStream(abs).pipe(res);
    }
  } catch (e) {
    res.status(400).json({ error: e.message });
  }
});

// ─── API：新建目录 ───
app.post('/api/mkdir', (req, res) => {
  try {
    const { path: rel, name } = req.body || {};
    if (!name || !/^[^/\\:*?"<>|]+$/.test(name)) {
      return res.status(400).json({ error: '目录名不合法' });
    }
    const abs = relToAbs(rel || '');
    if (!fs.existsSync(abs) || !fs.statSync(abs).isDirectory()) {
      return res.status(404).json({ error: '父目录不存在' });
    }
    const newDir = path.join(abs, name);
    if (fs.existsSync(newDir)) {
      return res.status(409).json({ error: '目录已存在' });
    }
    fs.mkdirSync(newDir, { recursive: true });
    res.json({ ok: true, rel: path.relative(BIND_DIR, newDir).split(path.sep).join('/') });
  } catch (e) {
    res.status(400).json({ error: e.message });
  }
});

// ─── API：移动（文件/目录） ───
app.post('/api/move', (req, res) => {
  try {
    const { from, to } = req.body || {};
    const absFrom = relToAbs(from);
    const absTo = relToAbs(to);
    if (!fs.existsSync(absFrom)) return res.status(404).json({ error: '源不存在' });
    if (absFrom === absTo) return res.status(400).json({ error: '源和目标相同' });
    // 目标必须是目录
    if (!fs.statSync(absTo).isDirectory()) return res.status(400).json({ error: '目标不是目录' });
    // 防把目录移进自己内部
    if (absTo.startsWith(absFrom + path.sep)) return res.status(400).json({ error: '不能移动到自身内部' });

    const dest = path.join(absTo, path.basename(absFrom));
    if (fs.existsSync(dest)) return res.status(409).json({ error: '目标已存在同名文件' });
    fs.renameSync(absFrom, dest);
    res.json({ ok: true, to: path.relative(BIND_DIR, dest).split(path.sep).join('/') });
  } catch (e) {
    res.status(400).json({ error: e.message });
  }
});

// ─── API：复制（文件） ───
app.post('/api/copy', (req, res) => {
  try {
    const { from, to } = req.body || {};
    const absFrom = relToAbs(from);
    const absTo = relToAbs(to);
    if (!fs.existsSync(absFrom)) return res.status(404).json({ error: '源不存在' });
    if (!fs.statSync(absTo).isDirectory()) return res.status(400).json({ error: '目标不是目录' });
    if (fs.statSync(absFrom).isDirectory()) return res.status(400).json({ error: '复制目录暂不支持，请用移动' });

    // 重名自动加 (1) 后缀
    let dest = path.join(absTo, path.basename(absFrom));
    let i = 1;
    while (fs.existsSync(dest)) {
      const ext = path.extname(dest);
      const stem = path.basename(dest, ext);
      dest = path.join(absTo, `${stem} (${i})${ext}`);
      i++;
    }
    fs.copyFileSync(absFrom, dest);
    res.json({ ok: true, to: path.relative(BIND_DIR, dest).split(path.sep).join('/') });
  } catch (e) {
    res.status(400).json({ error: e.message });
  }
});

// ─── API：删除（文件/目录，需确认） ───
app.post('/api/delete', (req, res) => {
  try {
    const { path: rel } = req.body || {};
    const abs = relToAbs(rel);
    if (!fs.existsSync(abs)) return res.status(404).json({ error: '不存在' });
    if (abs === BIND_DIR) return res.status(400).json({ error: '不能删除绑定根目录' });

    const stat = fs.statSync(abs);
    let removed = 0;
    if (stat.isDirectory()) {
      // 目录：递归统计 + 删除
      const walk = (d) => {
        for (const f of fs.readdirSync(d)) {
          const full = path.join(d, f);
          if (fs.statSync(full).isDirectory()) walk(full);
          else removed++;
        }
      };
      walk(abs);
      fs.rmSync(abs, { recursive: true, force: true });
    } else {
      removed = 1;
      fs.unlinkSync(abs);
    }
    res.json({ ok: true, removed });
  } catch (e) {
    res.status(400).json({ error: e.message });
  }
});

// ─── 索引构建与搜索 ───
const INDEX_FILE = path.join(os.homedir(), 'Pictures', '.gallery-index.json');
let indexCache = null;
let indexBuiltAt = 0;
const INDEX_TTL = 60 * 1000; // 60 秒内不重建

// 从文件名提取日期（IMG_YYYYMMDD_* / VID_YYYYMMDD* / DSC_2016-04-03 等）
// 只匹配"日期模式"（4位年+2位月+2位日 连写或横线），避免把随机数字当日期
function dateFromName(name) {
  // 模式1: IMG_20160403_123456.jpg / VID_20160409_162109.mp4 (下划线分隔, 8位连写)
  const m1 = name.match(/(?:IMG|VID|PANO|DSC)_(20\d{2})(\d{2})(\d{2})/i);
  if (m1) return `${m1[1]}-${m1[2]}-${m1[3]}`;
  // 模式2: 2016-04-03 或 2016_04_03 (横线/下划线分隔)
  const m2 = name.match(/(20\d{2})[-_](\d{2})[-_](\d{2})/);
  if (m2) return `${m2[1]}-${m2[2]}-${m2[3]}`;
  return null;
}

function buildIndex() {
  if (indexCache && Date.now() - indexBuiltAt < INDEX_TTL) return indexCache;
  const entries = [];
  const walk = (dir) => {
    let items;
    try { items = fs.readdirSync(dir, { withFileTypes: true }); } catch (e) { return; }
    for (const it of items) {
      if (it.name.startsWith('.')) continue;
      const full = path.join(dir, it.name);
      if (it.isDirectory()) {
        walk(full);  // 含待移除（搜索可搜到，方便找重复）
      } else if (it.isFile()) {
        const ext = path.extname(it.name).toLowerCase();
        if (!IMAGE_EXTS.has(ext) && !VIDEO_EXTS.has(ext) && !AUDIO_EXTS.has(ext)) continue;
        let stat;
        try { stat = fs.statSync(full); } catch (e) { continue; }
        entries.push({
          rel: path.relative(BIND_DIR, full).split(path.sep).join('/'),
          name: it.name,
          ext,
          type: fileType(ext),
          size: stat.size,
          mtime: stat.mtimeMs,
          date: dateFromName(it.name),  // 文件名日期（EXIF 时间可后续扩展）
        });
      }
    }
  };
  walk(BIND_DIR);
  indexCache = entries;
  indexBuiltAt = Date.now();
  try { fs.writeFileSync(INDEX_FILE, JSON.stringify(entries)); } catch (e) {}
  return entries;
}

// ─── API：搜索 ───
app.get('/api/search', async (req, res) => {
  try {
    const { q, from, to, type } = req.query;
    const entries = buildIndex();

    let results = entries;
    // 关键词：文件名模糊匹配
    if (q) {
        const ql = q.toLowerCase();
        results = results.filter(e => e.name.toLowerCase().includes(ql));
      }
      // 时间范围：只用文件名日期（mtime 是整理移动时间，不可信）
      if (from || to) {
        results = results.filter(e => {
          const d = e.date;
          if (!d) return false;  // 无文件名日期 = 无法确定拍摄时间，不参与时间搜索
          if (from && d < from) return false;
          if (to && d > to) return false;
          return true;
        });
      }
      // 类型过滤
      if (type && type !== 'all') {
        results = results.filter(e => e.type === type);
      }

    // 分页
    const page = parseInt(req.query.page || '1');
    const pageSize = parseInt(req.query.pageSize || '60');
    const total = results.length;
    const items = results.slice((page - 1) * pageSize, page * pageSize);

    res.json({ total, page, pageSize, hasMore: (page - 1) * pageSize + items.length < total, files: items });
  } catch (e) {
    res.status(400).json({ error: e.message });
  }
});

// ─── API：语义搜索（代理到 CLIP 服务 18912） ───
app.get('/api/semantic-search', async (req, res) => {
  try {
    const { q, k = '60', from, to } = req.query;
    if (!q) return res.status(400).json({ error: '缺少 q 参数' });
    const clipParams = new URLSearchParams({ q, k });
    if (from) clipParams.set('from', from);
    if (to) clipParams.set('to', to);
    const clipUrl = `http://127.0.0.1:${process.env.CLIP_PORT || 18912}/search?${clipParams}`;
    const r = await fetch(clipUrl, { signal: AbortSignal.timeout(30000) });
    const d = await r.json();
    if (d.error) return res.status(202).json({ building: true, message: d.error, files: [] });
    // 转成与 /api/files 一致的格式
    const files = (d.results || []).map(x => {
      const ext = x.rel.split('.').pop().toLowerCase();
      const stat = (() => { try { const s = fs.statSync(relToAbs(x.rel)); return s; } catch (e) { return { size: 0, mtimeMs: 0 }; } })();
      return {
        name: x.rel.split('/').pop(),
        rel: x.rel,
        ext: '.' + ext,
        type: fileType('.' + ext),
        size: stat.size,
        mtime: stat.mtimeMs,
        score: x.score,
      };
    });
    res.json({ total: files.length, semantic: true, files });
  } catch (e) {
    res.status(502).json({ error: `语义搜索服务不可用: ${e.message}` });
  }
});

// ─── 启动 ───
app.listen(PORT, () => {
  console.log(`📸 Gallery 相册服务: http://localhost:${PORT}`);
  console.log(`   绑定目录: ${BIND_DIR}`);
});
