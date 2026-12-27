/* 固定窗口限频：按可信来源标识的哈希计数，不持久化原始 IP。
 * 计数落在 D1 单行 upsert 上，多实例共享同一计数器；窗口边界允许小突发。 */

const DEFAULT_SALT = 'wwaxis-local-dev';

// 只信任平台注入的来源头；本地/无头时归为同一 unknown 桶
async function sourceKey(env, request) {
  const raw = (request.headers.get('cf-connecting-ip') || '').trim().slice(0, 64) || 'unknown';
  const salt = typeof env.RATE_SALT === 'string' && env.RATE_SALT ? env.RATE_SALT : DEFAULT_SALT;
  const data = new TextEncoder().encode(salt + '|' + raw);
  const digest = await crypto.subtle.digest('SHA-256', data);
  const bytes = new Uint8Array(digest).subarray(0, 16);
  let hex = '';
  for (const b of bytes) hex += b.toString(16).padStart(2, '0');
  return hex;
}

const UPSERT = 'INSERT INTO rate_limits (key, window_start, count) VALUES (?, ?, 1) ' +
  'ON CONFLICT(key) DO UPDATE SET ' +
  'count = CASE WHEN window_start = excluded.window_start THEN count + 1 ELSE 1 END, ' +
  'window_start = excluded.window_start';

export async function takeToken(env, request, bucket, nowMs, cfg) {
  const limit = bucket === 'create' ? cfg.createLimit : cfg.getLimit;
  const nowSec = Math.floor(nowMs / 1000);
  const windowStart = Math.floor(nowSec / cfg.windowSec) * cfg.windowSec;
  const key = bucket + ':' + await sourceKey(env, request);

  const results = await env.DB.batch([
    env.DB.prepare(UPSERT).bind(key, windowStart),
    env.DB.prepare('SELECT count FROM rate_limits WHERE key = ?').bind(key)
  ]);
  const row = results && results[1] && results[1].results && results[1].results[0];
  const count = row ? Number(row.count) : 1;

  return {
    allowed: Number.isFinite(count) ? count <= limit : true,
    retryAfterSec: Math.max(1, windowStart + cfg.windowSec - nowSec)
  };
}
