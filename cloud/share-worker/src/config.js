/* 环境变量解析：全部有默认值，便于本地测试与线上调整。 */

function intVar(value, fallback, min, max) {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, Math.round(n)));
}

export function readConfig(env) {
  return {
    ttlDays: intVar(env.SHARE_TTL_DAYS, 30, 1, 365),
    retentionDays: intVar(env.RETENTION_DAYS, 90, 0, 365),
    windowSec: intVar(env.WINDOW_SEC, 60, 10, 3600),
    createLimit: intVar(env.CREATE_LIMIT, 5, 1, 1000),
    getLimit: intVar(env.GET_LIMIT, 30, 1, 10000)
  };
}
