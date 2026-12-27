/* S5 测试用最小 D1 替身：只实现 Worker 实际执行的 SQL 形态。 */

'use strict';

class FakeStatement {
  constructor(db, sql, args = []) { this.db = db; this.sql = sql; this.args = args; }
  bind(...args) { return new FakeStatement(this.db, this.sql, args); }
  run() { return this.db.execute(this.sql, this.args); }
  first() { return this.db.query(this.sql, this.args).then(result => result.results[0] || null); }
}

class FakeDB {
  constructor(options = {}) {
    this.shares = new Map();
    this.limits = new Map();
    this.insertResults = options.insertResults || null;
    this.failOn = options.failOn || '';
    this.forceCount = options.forceCount || 0;
    this.insertAttempts = 0;
  }
  prepare(sql) {
    if (this.failOn && sql.includes(this.failOn)) throw new Error('d1 unavailable');
    return new FakeStatement(this, sql);
  }
  async batch(statements) {
    if (this.failOn === 'batch') throw new Error('d1 unavailable');
    return Promise.all(statements.map(statement => (
      /^SELECT/.test(statement.sql.trim())
        ? this.query(statement.sql, statement.args)
        : this.execute(statement.sql, statement.args)
    )));
  }
  async query(sql, args) {
    if (/FROM shares/.test(sql)) {
      const row = this.shares.get(args[0]);
      return { results: row ? [{ payload: row.payload, expires_at: row.expires_at }] : [] };
    }
    if (/FROM rate_limits/.test(sql)) {
      if (this.forceCount) return { results: [{ count: this.forceCount }] };
      const row = this.limits.get(args[0]);
      return { results: row ? [{ count: row.count }] : [] };
    }
    return { results: [] };
  }
  async execute(sql, args) {
    if (/^INSERT INTO shares/.test(sql)) {
      this.insertAttempts += 1;
      if (this.insertResults) return { meta: { changes: this.insertResults.shift() ? 1 : 0 } };
      const [code, payload, createdAt, expiresAt] = args;
      if (this.shares.has(code)) return { meta: { changes: 0 } };
      this.shares.set(code, { payload, created_at: createdAt, expires_at: expiresAt });
      return { meta: { changes: 1 } };
    }
    if (/^INSERT INTO rate_limits/.test(sql)) {
      const [key, start] = args;
      const current = this.limits.get(key);
      if (!current || current.window_start !== start) this.limits.set(key, { window_start: start, count: 1 });
      else current.count += 1;
      return { meta: { changes: 1 } };
    }
    if (/^DELETE FROM shares/.test(sql)) {
      const cutoff = Number(args[0]);
      let removed = 0;
      for (const [code, row] of [...this.shares]) {
        if (row.expires_at <= cutoff) { this.shares.delete(code); removed += 1; }
      }
      return { meta: { changes: removed } };
    }
    if (/^DELETE FROM rate_limits/.test(sql)) {
      for (const [key, row] of [...this.limits]) if (row.window_start < Number(args[0])) this.limits.delete(key);
      return { meta: { changes: 1 } };
    }
    throw new Error('unexpected sql: ' + sql);
  }
}

module.exports = FakeDB;
