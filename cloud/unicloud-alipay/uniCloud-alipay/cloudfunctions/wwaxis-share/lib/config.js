/* WWAxis S7 · 运行配置
 * 全部有默认值；RATE_SALT 只在服务端环境变量中配置，代码不写死真实密钥。
 * ============================================================ */

'use strict';

function intVar(value, fallback, min, max) {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, Math.round(n)));
}

function readConfig(env) {
  const e = env || {};
  return {
    ttlDays: intVar(e.SHARE_TTL_DAYS, 30, 1, 365),
    retentionDays: intVar(e.RETENTION_DAYS, 90, 0, 365),
    windowSec: intVar(e.WINDOW_SEC, 60, 10, 3600),
    createLimit: intVar(e.CREATE_LIMIT, 5, 1, 1000),
    getLimit: intVar(e.GET_LIMIT, 30, 1, 10000),
    rateSalt: typeof e.RATE_SALT === 'string' && e.RATE_SALT ? e.RATE_SALT : ''
  };
}

module.exports = { readConfig };
