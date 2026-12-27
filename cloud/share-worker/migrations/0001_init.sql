-- 0001: 分享记录与限频计数
-- 时间统一存 Unix 毫秒（服务端时间），过期只按 expires_at 判定。

CREATE TABLE IF NOT EXISTS shares (
  code       TEXT PRIMARY KEY,
  payload    TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
);

-- 定时清理按过期时间分批扫描
CREATE INDEX IF NOT EXISTS idx_shares_expires_at ON shares (expires_at);

CREATE INDEX IF NOT EXISTS idx_shares_live_expiry ON shares (expires_at) WHERE payload <> '';

CREATE TABLE IF NOT EXISTS rate_limits (
  key          TEXT PRIMARY KEY,
  window_start INTEGER NOT NULL,
  count        INTEGER NOT NULL
);

-- 清理旧窗口计数
CREATE INDEX IF NOT EXISTS idx_rate_limits_window ON rate_limits (window_start);
