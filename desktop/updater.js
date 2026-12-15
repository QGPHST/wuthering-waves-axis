/* ============================================================
 * 版本检查 / 更新提示
 *
 * 清单格式 (update.json):
 *   {
 *     "version": "1.0.1",
 *     "url": "https://example.com/WWAxis-1.0.1-setup.exe",
 *     "notes": "本次更新内容"
 *   }
 *
 * 只做「检查 + 提示 + 打开下载页」, 不自动下载 / 不自动安装。
 * ============================================================ */

const http = require('http');
const https = require('https');
const { URL } = require('url');

const MAX_BYTES = 256 * 1024;
const TIMEOUT_MS = 6000;
// 每段 1–6 位数字、最多 4 段：挡住 "999999999999999" 这类会溢出比较的版本号
const VERSION_RE = /^\d{1,6}(?:\.\d{1,6}){0,3}$/;
const MAX_VERSION_LENGTH = 32;

function normalizeVersion(value) {
  return String(value == null ? '' : value)
    .trim()
    .slice(0, MAX_VERSION_LENGTH)
    .replace(/^v/i, '')
    .split(/[+-]/)[0];
}

function parseVersion(value) {
  const v = normalizeVersion(value);
  if (!VERSION_RE.test(v)) return null;
  return v.split('.').map(Number);
}

// 返回 1 = a 更新, -1 = b 更新, 0 = 相同 / 无法比较
function compareVersions(a, b) {
  const pa = parseVersion(a);
  const pb = parseVersion(b);
  if (!pa || !pb) return 0;

  const length = Math.max(pa.length, pb.length);
  for (let i = 0; i < length; i += 1) {
    const x = pa[i] || 0;
    const y = pb[i] || 0;
    if (x !== y) return x > y ? 1 : -1;
  }
  return 0;
}

function sanitizeUrl(value) {
  const raw = String(value == null ? '' : value).trim();
  if (!raw) return '';
  try {
    const url = new URL(raw);
    if (url.username || url.password) return '';
    if (url.protocol === 'http:') {
      // 仅本机回环地址允许 http（开发 / 本地测试）
      const host = url.hostname.toLowerCase();
      if (host !== '127.0.0.1' && host !== 'localhost' && host !== '::1' && host !== '[::1]') return '';
    } else if (url.protocol !== 'https:') {
      return '';
    }
    return url.toString();
  } catch {
    return '';
  }
}

function fetchJson(url, redirects = 3) {
  return new Promise((resolve, reject) => {
    const target = sanitizeUrl(url);
    if (!target) {
      reject(new Error('更新地址必须是 https（本机回环地址可用 http）'));
      return;
    }

    const mod = target.startsWith('https:') ? https : http;
    const req = mod.get(target, {
      timeout: TIMEOUT_MS,
      headers: {
        Accept: 'application/json',
        'User-Agent': 'WWAxis-Updater'
      }
    }, res => {
      const status = res.statusCode || 0;
      if ([301, 302, 303, 307, 308].includes(status) && res.headers.location && redirects > 0) {
        res.resume();
        try {
          const next = new URL(res.headers.location, target).toString();
          const checked = sanitizeUrl(next);
          if (!checked) {
            reject(new Error('更新地址重定向到了不安全的链接'));
            return;
          }
          fetchJson(checked, redirects - 1).then(resolve, reject);
        } catch (err) {
          reject(err);
        }
        return;
      }

      if (status !== 200) {
        res.resume();
        reject(new Error('HTTP ' + status));
        return;
      }

      let size = 0;
      const chunks = [];
      res.on('data', chunk => {
        size += chunk.length;
        if (size > MAX_BYTES) {
          req.destroy(new Error('更新清单超过 256KB'));
          return;
        }
        chunks.push(chunk);
      });
      res.on('end', () => {
        try {
          resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')));
        } catch {
          reject(new Error('更新清单不是合法 JSON'));
        }
      });
    });

    req.on('timeout', () => req.destroy(new Error('更新检查超时')));
    req.on('error', reject);
  });
}

async function checkForUpdate({ manifestUrl, currentVersion }) {
  const url = sanitizeUrl(manifestUrl);
  if (!url) return { ok: false, error: '未配置更新清单地址' };

  try {
    const data = await fetchJson(url);
    const latest = normalizeVersion(data && data.version);
    if (!parseVersion(latest)) {
      return {
        ok: false,
        error: '更新清单的 version 不是合法版本号（应为 1.0.1 这样的 1–4 段数字）'
      };
    }

    const downloadUrl = sanitizeUrl(data.url);
    const notes = typeof data.notes === 'string' ? data.notes.slice(0, 500) : '';

    return {
      ok: true,
      current: normalizeVersion(currentVersion),
      latest,
      hasUpdate: compareVersions(latest, currentVersion) > 0,
      url: downloadUrl,
      notes,
      manifestUrl: url
    };
  } catch (err) {
    return { ok: false, error: err.message || '检查更新失败' };
  }
}

module.exports = {
  normalizeVersion,
  parseVersion,
  compareVersions,
  sanitizeUrl,
  checkForUpdate
};
