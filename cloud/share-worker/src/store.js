/* D1 存取：分享记录与过期清理。码为主键，重复插入不覆盖既有记录。 */

const INSERT_SQL = 'INSERT INTO shares (code, payload, created_at, expires_at) VALUES (?, ?, ?, ?) ' +
  'ON CONFLICT(code) DO NOTHING';

const SELECT_SQL = 'SELECT payload, expires_at FROM shares WHERE code = ?';

const DELETE_BATCH_SQL = 'DELETE FROM shares WHERE code IN ' +
  '(SELECT code FROM shares WHERE expires_at <= ? LIMIT 500)';

const DELETE_LIMITS_SQL = 'DELETE FROM rate_limits WHERE window_start < ?';

export async function insertShare(env, code, payload, createdAt, expiresAt) {
  const result = await env.DB.prepare(INSERT_SQL).bind(code, payload, createdAt, expiresAt).run();
  return Number(result && result.meta && result.meta.changes) > 0;
}

export async function findShare(env, code) {
  return await env.DB.prepare(SELECT_SQL).bind(code).first();
}

const CLEAR_SQL = "UPDATE shares SET payload = '' WHERE code IN " +
  "(SELECT code FROM shares WHERE expires_at <= ? AND payload <> '' LIMIT 500)";

// 仅空码保留到「过期后再过 RETENTION_DAYS 天」才删除，作为占位避免码被短期复用
export async function cleanupExpired(env, nowMs, retentionDays) {
  const cutoff = nowMs - retentionDays * 86400000;
  let removed = 0;
  for (let round = 0; round < 5; round += 1) {
    const result = await env.DB.prepare(DELETE_BATCH_SQL).bind(cutoff).run();
    const changes = Number(result && result.meta && result.meta.changes) || 0;
    removed += changes;
    if (changes < 500) break;
  }
  for (let round = 0; round < 5; round += 1) {
    const result = await env.DB.prepare(CLEAR_SQL).bind(nowMs).run();
    if (Number(result && result.meta && result.meta.changes) < 500) break;
  }
  const staleWindow = Math.floor(nowMs / 1000) - 7200;
  await env.DB.prepare(DELETE_LIMITS_SQL).bind(staleWindow).run();
  return removed;
}
