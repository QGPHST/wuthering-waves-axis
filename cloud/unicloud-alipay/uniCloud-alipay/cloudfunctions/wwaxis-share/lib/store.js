/* WWAxis S7 · 云数据库存取
 *
 * shares:        code 唯一索引 + 六位码；插入不覆盖，重复由调用方换码重试。
 * rate_limits:   key 唯一索引 + 固定窗口计数；唯一键插入失败后原子 inc。
 * 清理:          到期先清空 payload；空码保留 retentionDays 后删除。
 * ============================================================ */

'use strict';

const SHARES = 'shares';
const RATE_LIMITS = 'rate_limits';
const DAY_MS = 86400000;
const BATCH = 500;

function errorText(err) {
  return [err && err.errCode, err && err.code, err && err.message, err && err.errMsg]
    .filter(value => value !== undefined && value !== null)
    .join(' ')
    .toLowerCase();
}

function isDuplicateKey(err) {
  const text = errorText(err);
  return text.indexOf('duplicate') >= 0 ||
    text.indexOf('e11000') >= 0 ||
    text.indexOf('unique') >= 0 ||
    text.indexOf('重复') >= 0;
}

async function insertShare(db, code, payload, createdAt, expiresAt) {
  try {
    const res = await db.collection(SHARES).add({
      code,
      payload,
      created_at: createdAt,
      expires_at: expiresAt
    });
    return !!(res && (res.id || res._id || (Array.isArray(res.ids) && res.ids.length)));
  } catch (err) {
    if (isDuplicateKey(err)) return false;
    // 支付宝云重复唯一键可能只返回 400 / FaasError，无 duplicate 文本；
    // 文档结构本身由本地校验保证，这里按“未插入”让调用方换码重试。
    const status = Number(err && (err.status || err.statusCode || err.errCode));
    if (err && (err.name === 'FaasError' || status === 400)) return false;
    throw err;
  }
}

async function findShare(db, code) {
  const res = await db.collection(SHARES).where({ code }).limit(1).get();
  const rows = res && Array.isArray(res.data) ? res.data : [];
  return rows.length ? rows[0] : null;
}

// 到期立即拒读后，正文按批清空；只保留空码占位
async function clearExpiredPayloads(db, nowMs) {
  const _ = db.command;
  let cleared = 0;
  for (let round = 0; round < 5; round += 1) {
    const res = await db.collection(SHARES)
      .where({ expires_at: _.lte(nowMs), payload: _.neq('') })
      .update({ payload: '' });
    const changed = Number(res && res.updated) || 0;
    cleared += changed;
    if (changed < BATCH) break;
  }
  return cleared;
}

// 空码从到期日再保留 retentionDays 天，避免短期复用
async function removeExpiredCodes(db, nowMs, retentionDays) {
  const _ = db.command;
  const cutoff = nowMs - retentionDays * DAY_MS;
  let removed = 0;
  for (let round = 0; round < 5; round += 1) {
    const res = await db.collection(SHARES)
      .where({ expires_at: _.lte(cutoff), payload: '' })
      .remove();
    const changed = Number(res && res.deleted) || 0;
    removed += changed;
    if (changed < BATCH) break;
  }
  return removed;
}

async function removeStaleRateLimits(db, nowMs) {
  const _ = db.command;
  const staleSec = Math.floor(nowMs / 1000) - 7200;
  const res = await db.collection(RATE_LIMITS).where({ window_start: _.lt(staleSec) }).remove();
  return Number(res && res.deleted) || 0;
}

async function cleanupExpired(db, nowMs, retentionDays) {
  const cleared = await clearExpiredPayloads(db, nowMs);
  const removed = await removeExpiredCodes(db, nowMs, retentionDays);
  const limitsRemoved = await removeStaleRateLimits(db, nowMs);
  return { cleared, removed, limitsRemoved };
}

module.exports = {
  SHARES,
  RATE_LIMITS,
  isDuplicateKey,
  insertShare,
  findShare,
  cleanupExpired
};
