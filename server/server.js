/* ============================================================
 * 鸣潮可视化排轴器 · 本地后端服务
 *
 * 设计:
 *   - 零第三方依赖, Node 原生 http/fs/path
 *   - 仅监听 127.0.0.1, 不对外网开放 (ACE 安全: 不接触游戏进程)
 *   - 静态托管前端 + REST API (轴库 / 分享码 / 健康检查)
 *   - 数据落盘到 server/data/store.json (原子写入)
 *
 * 单独运行:
 *   node server/server.js          → http://127.0.0.1:3789
 *   PORT=4000 node server/server.js
 *
 * Electron 内嵌:
 *   const { createAppServer } = require('./server/server');
 *   const { port } = await createAppServer();
 * ============================================================ */

const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const AxisV4 = require('../js/axis-v4');
const CharacterModes = require('../data/mechanics');
const PKG_VERSION = require('../package.json').version;

const ROOT = path.join(__dirname, '..');            // 项目根 (静态资源)
// 数据目录按调用时环境变量解析: 打包版 Electron 在 app ready 后才设置 WW_AXIS_DATA_DIR
function dataDir() {
  return process.env.WW_AXIS_DATA_DIR || path.join(__dirname, 'data');
}
function storeFile() {
  return path.join(dataDir(), 'store.json');
}

const DEFAULT_PORT = Number(process.env.PORT) || 3789;
const MAX_BODY = 1024 * 1024;                        // 1MB

// 仅允许本机来源访问: 防止同机恶意页面 / DNS rebinding 调用本地 API
const LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost', '::1', '[::1]']);
const CSP = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "font-src 'self' data:",
  "media-src 'self' data: blob:",
  "connect-src 'self'",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'none'",
  "frame-ancestors 'none'"
].join('; ');

/* ---------- 持久化 ---------- */

let store = { axes: [], shares: {} };
let persistTimer = null;
let dirty = false;
let writesFrozen = false;

function loadStore() {
  try {
    const file = storeFile();
    if (fs.existsSync(file)) {
      const raw = fs.readFileSync(file, 'utf8');
      const parsed = JSON.parse(raw);
      if (parsed && Array.isArray(parsed.axes) && parsed.shares) {
        store = parsed;
      }
    }
  } catch (e) {
    console.warn('[server] 读取数据失败,使用空库:', e.message);
  }
}

function persistStore() {
  dirty = true;
  clearTimeout(persistTimer);
  persistTimer = setTimeout(() => {
    persistTimer = null;
    writeStoreNow();
  }, 150);
}

function writeStoreNow(next = store) {
  try {
    const dir = dataDir();
    const file = storeFile();
    fs.mkdirSync(dir, { recursive: true });
    const tmp = file + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(next, null, 2), { encoding: 'utf8', flush: true });
    fs.renameSync(tmp, file);   // 原子替换
    dirty = false;
    return true;
  } catch (e) {
    console.warn('[server] 写入数据失败:', e.message);
    return false;
  }
}

// 退出前立即落盘，避免 150ms 防抖内的最后一次修改丢失
function flushStore() {
  if (!dirty) return false;
  clearTimeout(persistTimer);
  persistTimer = null;
  return writeStoreNow();
}

/* ---------- 工具 ---------- */

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js':   'text/javascript; charset=utf-8',
  '.css':  'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png':  'image/png',
  '.jpg':  'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.svg':  'image/svg+xml',
  '.ico':  'image/x-icon',
  '.txt':  'text/plain; charset=utf-8',
  '.md':   'text/plain; charset=utf-8'
};

/* ---------- 来源校验 / 安全响应头 ---------- */

function applySecurityHeaders(res) {
  res.setHeader('Content-Security-Policy', CSP);
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
}

// Host 必须是本机回环地址, 且端口与实际监听端口一致（阻止 DNS rebinding）
function allowedHost(req) {
  const raw = String(req.headers.host || '').trim().toLowerCase();
  const match = raw.match(/^(\[[0-9a-f:]+\]|[^:]+):(\d+)$/i);
  if (!match) return false;

  const localPort = req.socket && req.socket.localPort;
  if (!localPort || Number(match[2]) !== localPort) return false;
  return LOOPBACK_HOSTS.has(match[1]);
}

// 允许无 Origin（同源 GET / 本机工具）以及同端口回环来源
function allowedOrigin(origin, req) {
  if (!origin) return true;
  if (origin === 'null') return false;

  try {
    const url = new URL(origin);
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return false;
    if (!LOOPBACK_HOSTS.has(url.hostname.toLowerCase())) return false;
    const localPort = req.socket && req.socket.localPort;
    return !!localPort && Number(url.port || (url.protocol === 'https:' ? 443 : 80)) === localPort;
  } catch (err) {
    return false;
  }
}

function applyCors(req, res) {
  const origin = req.headers.origin;
  if (!origin) return true;
  if (!allowedOrigin(origin, req)) return false;

  res.setHeader('Access-Control-Allow-Origin', origin);
  res.setHeader('Vary', 'Origin');
  res.setHeader('Access-Control-Allow-Methods', 'GET,POST,DELETE,OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  res.setHeader('Access-Control-Max-Age', '600');
  return true;
}

function sendJson(res, code, data) {
  const body = JSON.stringify(data);
  res.writeHead(code, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    'Cache-Control': 'no-store'
  });
  res.end(body);
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    let settled = false;
    const chunks = [];
    req.on('data', chunk => {
      if (settled) return;
      size += chunk.length;
      if (size > MAX_BODY) {
        settled = true;
        reject(new Error('body too large'));
        req.resume();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (settled) return;
      settled = true;
      try {
        const raw = Buffer.concat(chunks).toString('utf8');
        resolve(raw ? JSON.parse(raw) : {});
      } catch (e) {
        reject(new Error('invalid json'));
      }
    });
    req.on('error', err => { if (!settled) { settled = true; reject(err); } });
  });
}

function uid(prefix) {
  return prefix + Date.now().toString(36) + crypto.randomBytes(4).toString('hex');
}

function newShareCode() {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let code;
  do {
    code = '';
    const bytes = crypto.randomBytes(6);
    for (let i = 0; i < 6; i++) code += chars[bytes[i] % chars.length];
  } while (store.shares[code]);
  return code;
}

// 轴数据基础校验: 只接受纯数据, 防止奇怪结构入库
// v3: startupSteps（启动轴）/ loopSteps（循环轴）; 旧 steps 视为循环轴
function normalizeAxisPayload(body) {
  const name = String(body.name || '未命名').slice(0, 60);
  const team = Array.isArray(body.team) ? body.team.filter(x => typeof x === 'string').slice(0, 3) : [];

  const clean = list => {
    if (!Array.isArray(list)) return [];
    try {
      return JSON.parse(JSON.stringify(list)).slice(0, 200);
    } catch {
      return [];
    }
  };

  const hasSplit = body.startupSteps !== undefined || body.loopSteps !== undefined;
  const startupSteps = hasSplit ? clean(body.startupSteps) : [];
  const loopSteps = hasSplit ? clean(body.loopSteps) : clean(body.steps);

  // 轴级播放 / 外观设置: 只保留白名单字段, 避免任意结构入库
  const rawSettings = body.settings && typeof body.settings === 'object' && !Array.isArray(body.settings)
    ? body.settings
    : {};
  const settings = {};
  if (rawSettings.characterModes) {
    const modes = CharacterModes.normalize(rawSettings.characterModes);
    if (Object.keys(modes).length) settings.characterModes = modes;
  }
  if (Number.isFinite(rawSettings.timeoutSec)) {
    settings.timeoutSec = Math.min(Math.max(rawSettings.timeoutSec, 0), 60);
  }
  if (typeof rawSettings.ignoreMismatch === 'boolean') settings.ignoreMismatch = rawSettings.ignoreMismatch;
  if (typeof rawSettings.advanceOnMismatch === 'boolean') settings.advanceOnMismatch = rawSettings.advanceOnMismatch;
  if (Number.isFinite(rawSettings.pointerRatio)) {
    settings.pointerRatio = Math.min(Math.max(rawSettings.pointerRatio, 0.2), 0.4);
  }
  if (Number.isFinite(rawSettings.scale)) {
    settings.scale = Math.min(Math.max(rawSettings.scale, 0.5), 1.5);
  }

  return {
    name,
    team,
    startupSteps,
    loopSteps,
    loop: body.loop !== false,
    // 分享链接展示口径: 图标风格随分享保存，导入方按同一套图标渲染
    iconStyle: body.iconStyle === 'action' ? 'action' : body.iconStyle === 'game' ? 'game' : '',
    variables: AxisV4.normalizeVariables(body.variables),
    conditions: AxisV4.normalizeConditions(body.conditions),
    loopCount: AxisV4.normalizeLoopCount(body.loopCount),
    targetLength: Number.isFinite(body.targetLength)
      ? Math.min(Math.max(Number(body.targetLength), 0), 120)
      : 0,
    settings
  };
}

/* ---------- 静态文件 ---------- */

// 静态托管只暴露前端运行所需目录；根目录文档 / server / tests / .git 等一律不可访问
const STATIC_FILES = new Set(['/index.html', '/favicon.ico']);
const STATIC_PREFIXES = ['/js/', '/css/', '/assets/', '/data/', '/overlay/', '/guide/'];

function isStaticPath(urlPath) {
  if (STATIC_FILES.has(urlPath)) return true;
  if (!STATIC_PREFIXES.some(prefix => urlPath.startsWith(prefix))) return false;
  return !urlPath.split('/').some(segment => segment.startsWith('.'));
}

function serveStatic(req, res, urlPath) {
  let rel;
  try {
    rel = decodeURIComponent(urlPath.split('?')[0]);
  } catch (err) {
    res.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Bad Request');
    return;
  }
  if (rel === '/' || rel === '') rel = '/index.html';
  // 拒绝反斜杠: Windows 上 path.join 会把 %5c 解码出的 \ 当分隔符，绕过 '/' 分段白名单
  if (rel.includes('\0') || rel.includes('\\') || !isStaticPath(rel)) {
    res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Forbidden');
    return;
  }

  const filePath = path.normalize(path.join(ROOT, rel));

  // 防目录穿越
  if (!filePath.startsWith(ROOT + path.sep) && filePath !== ROOT) {
    res.writeHead(403);
    res.end('Forbidden');
    return;
  }

  fs.stat(filePath, (err, stat) => {
    if (err || !stat.isFile()) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('404 Not Found');
      return;
    }
    const ext = path.extname(filePath).toLowerCase();
    res.writeHead(200, {
      'Content-Type': MIME[ext] || 'application/octet-stream',
      'Content-Length': stat.size,
      'Cache-Control': 'no-cache'
    });
    const stream = fs.createReadStream(filePath);
    stream.on('error', () => {
      if (!res.headersSent) res.writeHead(500);
      res.end();
    });
    stream.pipe(res);
  });
}

/* ---------- 路由 ---------- */

async function handleApi(req, res, pathname) {
  if (writesFrozen && req.method !== 'GET') return sendJson(res, 503, { error: 'Update in progress' });
  // 健康检查
  if (pathname === '/api/health' && req.method === 'GET') {
    return sendJson(res, 200, {
      ok: true,
      version: PKG_VERSION,
      time: Date.now(),
      axes: store.axes.length
    });
  }

  // 轴库列表
  if (pathname === '/api/axes' && req.method === 'GET') {
    return sendJson(res, 200, { axes: store.axes });
  }

  // 保存轴
  if (pathname === '/api/axes' && req.method === 'POST') {
    let body;
    try {
      body = await readBody(req);
      if (writesFrozen) return sendJson(res, 503, { error: 'Update in progress' });
    } catch (e) {
      return sendJson(res, 400, { error: e.message });
    }
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      return sendJson(res, 400, { error: '请求体必须是 JSON 对象' });
    }
    const axis = normalizeAxisPayload(body);
    axis.id = uid('axis_');
    axis.created = Date.now();
    // 新轴与已有待写修改一次提交。失败保留旧库、待写标记和原计时器。
    const next = { ...store, axes: [axis, ...store.axes.slice(0, 499)] };
    if (!writeStoreNow(next)) return sendJson(res, 507, { error: '轴库写入失败' });
    clearTimeout(persistTimer);
    persistTimer = null;
    store = next;
    return sendJson(res, 200, { ok: true, axis });
  }

  // 删除轴
  const delMatch = pathname.match(/^\/api\/axes\/([A-Za-z0-9_]+)$/);
  if (delMatch && req.method === 'DELETE') {
    const idx = store.axes.findIndex(a => a.id === delMatch[1]);
    if (idx < 0) return sendJson(res, 404, { error: 'not found' });
    store.axes.splice(idx, 1);
    persistStore();
    return sendJson(res, 200, { ok: true });
  }

  // 创建分享码
  if (pathname === '/api/shares' && req.method === 'POST') {
    let body;
    try {
      body = await readBody(req);
      if (writesFrozen) return sendJson(res, 503, { error: 'Update in progress' });
    } catch (e) {
      return sendJson(res, 400, { error: e.message });
    }
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      return sendJson(res, 400, { error: '请求体必须是 JSON 对象' });
    }
    const data = normalizeAxisPayload(body);
    const code = newShareCode();
    store.shares[code] = {
      team: data.team,
      startupSteps: data.startupSteps,
      loopSteps: data.loopSteps,
      loop: data.loop,
      iconStyle: data.iconStyle,
      variables: data.variables,
      conditions: data.conditions,
      loopCount: data.loopCount,
      targetLength: data.targetLength,
      settings: data.settings,
      name: data.name,
      created: Date.now()
    };
    persistStore();
    return sendJson(res, 200, { ok: true, code });
  }

  // 读取分享码
  const shareMatch = pathname.match(/^\/api\/shares\/([A-Za-z0-9]+)$/);
  if (shareMatch && req.method === 'GET') {
    const data = store.shares[shareMatch[1].toUpperCase()];
    if (!data) return sendJson(res, 404, { error: '分享码不存在或已失效' });
    return sendJson(res, 200, { ok: true, data });
  }

  return sendJson(res, 404, { error: 'api not found' });
}

function handle(req, res) {
  applySecurityHeaders(res);

  // 本机回环 Host + 白名单 Origin 才放行; 其余请求直接 403
  let hostOk = false;
  try { hostOk = allowedHost(req); } catch (e) { hostOk = false; }
  if (!hostOk || !applyCors(req, res)) {
    res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Forbidden');
    return;
  }

  const urlPath = req.url || '/';
  const pathname = urlPath.split('?')[0];

  if (req.method === 'OPTIONS') {
    res.writeHead(204);
    res.end();
    return;
  }

  if (pathname.startsWith('/api/')) {
    handleApi(req, res, pathname).catch(err => {
      console.error('[server] API 错误:', err);
      if (!res.headersSent) sendJson(res, 500, { error: 'internal error' });
      else res.end();
    });
    return;
  }

  try {
    serveStatic(req, res, pathname);
  } catch (err) {
    console.error('[server] 静态资源错误:', err);
    if (!res.headersSent) {
      res.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Bad Request');
    } else {
      res.end();
    }
  }
}

/* ---------- 启动 ---------- */

function createAppServer(opts = {}) {
  loadStore();

  return new Promise((resolve, reject) => {
    const server = http.createServer(handle);
    server.once('error', reject);
    server.listen(opts.port != null ? opts.port : DEFAULT_PORT, '127.0.0.1', () => {
      const port = server.address().port;
      console.log(`[server] 鸣潮排轴器后端已启动: http://127.0.0.1:${port}`);
      const close = () => {
        flushStore();
        return new Promise(done => server.close(done));
      };
      resolve({
        server, port, flush: flushStore, close, storeDir: dataDir(),
        freezeWrites: value => { writesFrozen = value; },
        flushChecked: () => !dirty || flushStore()
      });
    });
  });
}

if (require.main === module) {
  createAppServer().catch(err => {
    console.error('[server] 启动失败:', err.message);
    process.exit(1);
  });
}

module.exports = { createAppServer };
