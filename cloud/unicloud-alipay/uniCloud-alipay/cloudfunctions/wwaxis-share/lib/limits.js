/* WWAxis S7 · 固定窗口限频
 *
 * 来源使用平台注入的 context.CLIENTIP，加盐 SHA-256 后只落 32 位十六进制；
 * 不保存原始 IP。key 唯一索引保证并发下同一窗口只有一条计数记录，
 * 重复插入失败后用 inc 原子递增。
 * ============================================================ */

'use strict';

const crypto = require('crypto');
const { RATE_LIMITS } = require('./store');

// 部署环境优先。CLI 不提供远程变量管理时，从仅云端可读的配置行加载。
let cachedSalt;
async function resolveSalt(db, configured) {
  if (configured) return configured;
  if (cachedSalt) return cachedSalt;
  const result = await db.collection(RATE_LIMITS).where({ key: 'config:RATE_SALT' }).limit(1).get();
  const value = result.data[0]?.value;
  if (typeof value !== 'string' || !/^[a-f0-9]{64}$/.test(value)) throw Error('RATE_SALT unavailable');
  cachedSalt = value;
  return value;
}

function sourceHash(clientIp, salt) {
  if (!salt) throw Error('RATE_SALT unavailable');
  const raw = typeof clientIp === 'string' ? clientIp.trim().slice(0, 64) : '';
  const value = raw || 'unknown';
  return crypto.createHash('sha256')
    .update(salt + '|' + value)
    .digest('hex')
    .slice(0, 32);
}

function windowKey(bucket, source, windowStart) {
  return bucket + '_' + source + '_' + windowStart;
}

async function bump(db, key, windowStart) {
  try {
    await db.collection(RATE_LIMITS).add({ key, window_start: windowStart, count: 1 });
    return 1;
  } catch (err) {
    // 支付宝云唯一键冲突可能只返回 400 / FaasError；直接尝试原子递增。
    // 若记录不存在或更新失败，再把原始错误抛出，由入口统一返回 503。
    const res = await db.collection(RATE_LIMITS).where({ key }).update({ count: db.command.inc(1) });
    const updated = Number(res && res.updated) || 0;
    if (updated <= 0) throw err;
    const read = await db.collection(RATE_LIMITS).where({ key }).limit(1).get();
    const row = read && Array.isArray(read.data) ? read.data[0] : null;
    return row ? Number(row.count) || 1 : 1;
  }
}

async function takeToken(db, options) {
  const bucket = options.bucket === 'create' ? 'create' : 'get';
  const cfg = options.cfg;
  const nowSec = Math.floor(options.nowMs / 1000);
  const windowStart = Math.floor(nowSec / cfg.windowSec) * cfg.windowSec;
  const source = sourceHash(options.clientIp, await resolveSalt(db, cfg.rateSalt));
  const key = windowKey(bucket, source, windowStart);

  const count = await bump(db, key, windowStart);
  const limit = bucket === 'create' ? cfg.createLimit : cfg.getLimit;
  return {
    allowed: count <= limit,
    retryAfterSec: Math.max(1, windowStart + cfg.windowSec - nowSec)
  };
}

module.exports = { sourceHash, takeToken, resolveSalt };
