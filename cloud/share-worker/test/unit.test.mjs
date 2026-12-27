#!/usr/bin/env node
/* S2 单测：码生成 / 负载校验 / 信封 / 路由与错误 / 限频 / 碰撞重试 / 清理。
 * 真实负载来自仓库 js/share.js 的 Share.encodeAxis 输出。
 * 运行: node test/unit.test.mjs */

import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

import worker from '../src/index.js';
import { generateCode, normalizeCode, ALPHABET } from '../src/codes.js';
import { readPayloadField, validatePayload } from '../src/validate.js';
import { readConfig } from '../src/config.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..', '..', '..');

let pass = 0;
const failures = [];
function check(name, cond, detail) {
  if (cond) { pass += 1; console.log('  ✓ ' + name); }
  else { failures.push(name); console.log('  ✗ ' + name + (detail ? ' → ' + detail : '')); }
}
function eq(name, actual, expected) {
  check(name, JSON.stringify(actual) === JSON.stringify(expected),
    '期望 ' + JSON.stringify(expected) + '，实际 ' + JSON.stringify(actual));
}
function section(title) { console.log('\n' + title); }

/* ---------- 真实分享负载 ---------- */

const sandbox = { console: { log() {}, warn() {} }, btoa, atob, TextEncoder, TextDecoder };
vm.createContext(sandbox);
vm.runInContext(fs.readFileSync(path.join(ROOT, 'js', 'share.js'), 'utf8') +
  '\n;globalThis.__Share = Share;', sandbox, { filename: 'js/share.js' });
const Share = sandbox.__Share;

const axis = {
  team: ['yinlin', 'changli', 'jiyan'],
  startupSteps: [
    { type: 'skill', charId: 'yinlin', action: 'resonance', hint: '开场叠层' },
    { type: 'switch', to: 'changli' }
  ],
  loopSteps: [
    { type: 'skill', charId: 'yinlin', action: 'heavy', holdMs: 450, hint: '需先叠层', variant: 'aemeath-fusion' },
    { type: 'switch', to: 'changli', hint: '等变奏' },
    { type: 'note', text: '等冷却', advance: 'auto', hint: '看 CD' },
    { type: 'skill', charId: 'jiyan', action: 'echo', duration: 1.2, condition: 'ready', anchor: '循环起点' }
  ],
  settings: { timeoutSec: 5, ignoreMismatch: true, advanceOnMismatch: false, scale: 1.1, pointerRatio: 0.3 },
  iconStyle: 'game',
  variables: { ready: true, stacks: 3 },
  conditions: [{ name: 'ready', var: 'stacks', op: 'gte', value: 3 }],
  loopCount: 4,
  loop: true
};
const payload = Share.encodeAxis(axis);
const decodedJson = JSON.parse(decodeURIComponent(escape(atob(payload))));

function envelope(data, overrides = {}) {
  return JSON.stringify({ schema: 1, payload: data, ...overrides });
}
// btoa 只接受 latin1；含中文的测试负载用 UTF-8 + Buffer 编码
const b64json = value => Buffer.from(JSON.stringify(value), 'utf8').toString('base64');
const b64text = value => Buffer.from(value, 'utf8').toString('base64');

/* ---------- 1. 码生成 ---------- */

section('六位码');
const codeSamples = Array.from({ length: 400 }, () => generateCode());
check('长度固定 6', codeSamples.every(code => code.length === 6));
check('只含字母表字符', codeSamples.every(code => /^[A-HJ-NP-Z2-9]{6}$/.test(code)));
check('字母表 32 位', ALPHABET.length === 32);
check('样本有足够多样性', new Set(codeSamples).size > 380);
eq('去空格转大写', normalizeCode('  abC234 '), 'ABC234');
eq('拒绝长度不足', normalizeCode('ABC23'), '');
eq('拒绝易混淆字符 O', normalizeCode('ABCO23'), '');
eq('拒绝小写之外的符号', normalizeCode('ABC-23'), '');
eq('非字符串返回空', normalizeCode(123456), '');

/* ---------- 2. 真实负载校验 ---------- */

section('分享负载校验（真实 Share.encodeAxis）');
eq('真实负载版本', decodedJson.v, 3);
check('当前编码输出通过校验', validatePayload(payload).version === 3);
for (const v of [1, 2]) {
  let refused = false;
  const old = { v, t: ['yinlin'], s: [['K', 0, 'E']] };
  if (v === 2) old.u = [];
  try { validatePayload(b64json(old)); } catch { refused = true; }
  check('云端拒绝旧格式 v' + v, refused);
}
check('v2 夹带图标风格被拒绝', (() => {
  try { validatePayload(b64json({ v: 2, t: ['yinlin'], u: [], s: [], i: 'game' })); return false; } catch { return true; }
})());

const tamper = (mutate, name) => {
  const copy = JSON.parse(JSON.stringify(decodedJson));
  mutate(copy);
  return [name, b64json(copy)];
};
const badCases = [
  tamper(obj => { obj.v = 4; }, '版本 4'),
  tamper(obj => { obj.extra = 1; }, '未知顶层键'),
  tamper(obj => { obj.V = { a: 1 }; obj.v = 2; }, 'v2 带 v4 字段'),
  tamper(obj => { obj.t = ['a', 'b', 'c', 'd']; }, '队伍超过 3 人'),
  tamper(obj => { obj.t = ['bad id!']; }, '角色 ID 非法'),
  tamper(obj => { obj.s = Array.from({ length: 201 }, () => ['K', 0, 'n']); }, '循环轴 201 步'),
  tamper(obj => { obj.s[0] = ['K', 9, 'E']; }, '技能角色下标越界'),
  tamper(obj => { obj.s[0] = ['S', 3]; }, '切人下标越界'),
  tamper(obj => { obj.s[0] = ['K', 0, 'Z']; }, '未知动作代码'),
  tamper(obj => { obj.s[0] = ['X', 0]; }, '未知步骤类型'),
  tamper(obj => { obj.s[0] = ['N', 'x'.repeat(201)]; }, '注释超过 200 字'),
  tamper(obj => { obj.x[0] = { h: 'x'.repeat(61) }; }, '批注超过 60 字'),
  tamper(obj => { obj.x[0] = { z: 1 }; }, '附加字段未知键'),
  tamper(obj => { obj.x[0] = { d: 61 }; }, '耗时超过 60 秒'),
  tamper(obj => { obj.x[0] = { k: 'Fusion' }; }, '形态键含大写'),
  tamper(obj => { obj.g.sc = 2; }, '缩放超出范围'),
  tamper(obj => { obj.g.pr = 0.1; }, '指针比例超出范围'),
  tamper(obj => { obj.g.cm = { a: 1, b: 2, c: 3, d: 4 }; }, '模态超过 3 条'),
  tamper(obj => { obj.i = 'png'; }, '图标风格非法'),
  tamper(obj => { obj.V = { '1bad': 1 }; }, '变量名非法'),
  tamper(obj => { obj.V = Object.fromEntries(Array.from({ length: 33 }, (_, i) => ['v' + i, i])); }, '变量超过 32 个'),
  tamper(obj => { obj.C = [{ name: 'x', var: 'y', op: 'between' }]; }, '条件操作符非法'),
  tamper(obj => { obj.C = [{ name: 'x', var: 'y', op: 'eq' }, { name: 'x', var: 'z', op: 'eq' }]; }, '条件名重复'),
  tamper(obj => { obj.L = 100; }, '循环轮数超过 99'),
  tamper(obj => { obj.l = 'yes'; }, '循环开关非布尔')
];
for (const [name, b64] of badCases) {
  let rejected = false;
  try { validatePayload(b64); } catch (err) { rejected = err.code === 'INVALID'; }
  check('拒绝：' + name, rejected);
}

// 队外角色：下标 null 时必须由附加字段 c 携带 ID
const outside = JSON.parse(JSON.stringify(decodedJson));
const loopIndex = outside.x.findIndex(item => item && item.h === '需先叠层');
outside.s[loopIndex] = ['K', null, 'h'];
check('队外角色缺少附加 ID 被拒绝', (() => {
  try { validatePayload(b64json(outside)); return false; } catch { return true; }
})());
outside.x[loopIndex] = { ...outside.x[loopIndex], c: 'custom_char' };
check('队外角色携带合法 ID 通过', (() => {
  try { validatePayload(b64json(outside)); return true; } catch { return false; }
})());

// 无自定义键但带形态：JSON 空位为 null
const holey = { v: 3, t: ['yinlin'], u: [], s: [['K', 0, 'n', null, 'aemeath-fusion']], l: true };
check('形态键空位为 null 时通过', (() => {
  try { validatePayload(b64json(holey)); return true; } catch { return false; }
})());

// 畸形 JSON / Base64 / UTF-8
const rawChecks = [
  ['拒绝空串', ''],
  ['拒绝非 Base64', '!!!!'],
  ['拒绝长度非 4 倍数', 'abcde'],
  ['拒绝非法 UTF-8', btoa(String.fromCharCode(0xff, 0xfe, 0xfd))],
  ['拒绝非 JSON', b64text('not json')],
  ['拒绝 JSON 数组', b64text('[1,2,3]')]
];
for (const [name, value] of rawChecks) {
  let rejected = false;
  try { validatePayload(value); } catch (err) { rejected = err.code === 'INVALID'; }
  check(name, rejected);
}

// 深度上限：嵌套 9 层
let deep = { value: 1 };
for (let i = 0; i < 9; i += 1) deep = { nested: deep };
check('拒绝超过 8 层嵌套', (() => {
  try { validatePayload(b64json({ v: 3, t: [], u: [], s: [], l: true, V: { deep } })); return false; } catch { return true; }
})());

/* ---------- 3. 信封 ---------- */

section('传输信封');
check('合法信封通过', readPayloadField({ schema: 1, payload }) === payload);
for (const [name, data] of [
  ['schema 非 1', { schema: 2, payload }],
  ['payload 非字符串', { schema: 1, payload: 123 }],
  ['payload 为空', { schema: 1, payload: '' }],
  ['缺 payload', { schema: 1 }],
  ['多余字段', { schema: 1, payload, url: 'https://evil' }]
]) {
  let rejected = false;
  try { readPayloadField(data); } catch (err) { rejected = err.code === 'INVALID'; }
  check('拒绝：' + name, rejected);
}

/* ---------- 4. 假 D1 ---------- */

class FakeStatement {
  constructor(db, sql, args = []) { this.db = db; this.sql = sql; this.args = args; }
  bind(...args) { return new FakeStatement(this.db, this.sql, args); }
  run() { return this.db.execute(this.sql, this.args); }
  first() { return this.db.select(this.sql, this.args).then(result => result.results[0] || null); }
}

class FakeDB {
  constructor(options = {}) {
    this.shares = new Map();
    this.limits = new Map();
    this.insertResults = options.insertResults || null;
    this.failOn = options.failOn || '';
    this.forceCount = options.forceCount || 0;
    this.insertAttempts = 0;
    this.deletedShares = 0;
  }
  prepare(sql) {
    if (this.failOn && sql.includes(this.failOn)) throw new Error('d1 unavailable');
    return new FakeStatement(this, sql);
  }
  async batch(statements) {
    if (this.failOn === 'batch') throw new Error('d1 unavailable');
    return Promise.all(statements.map(statement => (
      /^SELECT/.test(statement.sql.trim())
        ? this.select(statement.sql, statement.args)
        : this.execute(statement.sql, statement.args)
    )));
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
    if (/^UPDATE shares/.test(sql)) {
      let changes = 0;
      for (const row of this.shares.values()) {
        if (row.expires_at <= args[0] && row.payload) { row.payload = ''; changes++; }
      }
      return { meta: { changes } };
    }
    if (/^DELETE FROM shares/.test(sql)) {
      const cutoff = Number(args[0]);
      let removed = 0;
      for (const [code, row] of [...this.shares]) {
        if (row.expires_at <= cutoff) { this.shares.delete(code); removed += 1; }
      }
      this.deletedShares += removed;
      return { meta: { changes: removed } };
    }
    if (/^DELETE FROM rate_limits/.test(sql)) {
      const cutoff = Number(args[0]);
      for (const [key, row] of [...this.limits]) if (row.window_start < cutoff) this.limits.delete(key);
      return { meta: { changes: 1 } };
    }
    throw new Error('unexpected sql: ' + sql);
  }
  async select(sql, args) {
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
}

const env = (db, vars = {}) => ({ DB: db, ...vars });

function post(body, headers = {}) {
  return new Request('https://share.example/v1/shares', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'cf-connecting-ip': '203.0.113.9', ...headers },
    body
  });
}
function get(code, headers = {}) {
  return new Request('https://share.example/v1/shares/' + code, {
    headers: { 'cf-connecting-ip': '203.0.113.9', ...headers }
  });
}
async function call(request, db, vars) {
  const response = await worker.fetch(request, env(db, vars));
  const text = await response.text();
  let json = null;
  try { json = JSON.parse(text); } catch { /* 非 JSON */ }
  return { response, text, json };
}

/* ---------- 5. 路由与真实写读 ---------- */

section('路由 / 写入 / 读取');
const db = new FakeDB();
const created = await call(post(envelope(payload)), db);
check('创建返回 201', created.response.status === 201);
check('返回 schema=1 与六位码', created.json.schema === 1 && /^[A-HJ-NP-Z2-9]{6}$/.test(created.json.code));
check('no-store 与 JSON 头', created.response.headers.get('cache-control') === 'no-store' &&
  (created.response.headers.get('content-type') || '').includes('application/json'));
const ttlMs = Date.parse(created.json.expiresAt) - Date.now();
check('有效期 30 天（±2 分钟）', Math.abs(ttlMs - 30 * 86400000) < 120000, String(ttlMs));

const fetched = await call(get(created.json.code.toLowerCase()), db);
check('查询返回 200 且负载一致', fetched.response.status === 200 && fetched.json.payload === payload);
check('查询返回同一码（大写）', fetched.json.code === created.json.code);
check('查询响应 no-store', fetched.response.headers.get('cache-control') === 'no-store');

const missing = await call(get('ZZZZZZ'), db);
eq('未知码 404', [missing.response.status, missing.json.error], [404, 'NOT_FOUND']);
const lower = await call(get('abc234'), db);
eq('小写未知码同样 404', [lower.response.status, lower.json.error], [404, 'NOT_FOUND']);
const unknownPath = await call(new Request('https://share.example/v1/list'), new FakeDB());
eq('未知路径 404', unknownPath.response.status, 404);
const wrongMethod = await call(new Request('https://share.example/v1/shares', { method: 'GET' }), new FakeDB());
eq('POST 路径用 GET 404', wrongMethod.response.status, 404);
const putMethod = await call(new Request('https://share.example/v1/shares/ABC234', { method: 'PUT' }), new FakeDB());
eq('查询路径用 PUT 404', putMethod.response.status, 404);

/* ---------- 6. 请求校验 ---------- */

section('请求校验与错误');
const noType = await call(post(envelope(payload), { 'content-type': 'text/plain' }), new FakeDB());
eq('非 JSON 媒体类型 400', [noType.response.status, noType.json.error], [400, 'INVALID']);

const badJson = await call(post('{'), new FakeDB());
eq('坏 JSON 400', [badJson.response.status, badJson.json.error], [400, 'INVALID']);

const badSchema = await call(post(JSON.stringify({ schema: 1, payload, extra: 1 })), new FakeDB());
eq('信封多余字段 400', badSchema.response.status, 400);

const big = 'x'.repeat(129 * 1024);
const tooBig = await call(post(envelope(big)), new FakeDB());
eq('超过 128 KiB 413', [tooBig.response.status, tooBig.json.error], [413, 'TOO_LARGE']);

const utf8Bad = await call(post('{"schema":1,"payload":"' + btoa(String.fromCharCode(0xff)) + '"}'), new FakeDB());
eq('非法 UTF-8 负载 400', utf8Bad.response.status, 400);

/* ---------- 7. 存储故障 / 碰撞 ---------- */

section('存储故障与码碰撞');
const downPost = await call(post(envelope(payload)), new FakeDB({ failOn: 'INSERT INTO rate_limits' }));
eq('限频存储故障 503', [downPost.response.status, downPost.json.error], [503, 'UNAVAILABLE']);
const downGet = await call(get('ABC234'), new FakeDB({ failOn: 'FROM shares' }));
eq('查询存储故障 503', downGet.response.status, 503);

const collide = new FakeDB({ insertResults: [false, false, true] });
const collideRes = await call(post(envelope(payload)), collide);
check('两次碰撞后写入成功', collideRes.response.status === 201 && collide.insertAttempts === 3,
  '尝试 ' + collide.insertAttempts);
const exhausted = new FakeDB({ insertResults: Array(8).fill(false) });
const exhaustedRes = await call(post(envelope(payload)), exhausted);
eq('连续 8 次碰撞 503', [exhaustedRes.response.status, exhaustedRes.json.error], [503, 'UNAVAILABLE']);
check('碰撞从不覆盖既有记录', exhausted.shares.size === 0);

/* ---------- 8. 限频 ---------- */

section('限频');
const limitedDb = new FakeDB();
limitedDb.forceCount = 6;
const limited = await call(post(envelope(payload)), limitedDb, { CREATE_LIMIT: '5' });
const retryAfter = Number(limited.response.headers.get('retry-after'));
eq('创建超限 429', [limited.response.status, limited.json.error], [429, 'RATE_LIMITED']);
check('带 Retry-After（1–60 秒）', retryAfter >= 1 && retryAfter <= 60, String(retryAfter));

const getLimited = await call(get('ABC234'), new FakeDB({ forceCount: 31 }), { GET_LIMIT: '30' });
eq('查询超限 429', getLimited.response.status, 429);

const counted = new FakeDB();
await call(get('ABC234'), counted);
const keys = [...counted.limits.keys()];
check('计数键只含哈希（不含原始 IP）', keys.length === 1 && !keys[0].includes('203.0.113.9') &&
  /^get:[0-9a-f]{32}$/.test(keys[0]), keys[0]);
await call(get('ABC234'), counted);
check('同一来源复用同一计数键', counted.limits.size === 1 && [...counted.limits.values()][0].count === 2);

/* ---------- 9. 到期与清理 ---------- */

section('到期 / 占位保留 / 定时清理');
const expiryDb = new FakeDB();
const expiring = await call(post(envelope(payload)), expiryDb);
const row = expiryDb.shares.get(expiring.json.code);
row.expires_at = Date.now() - 1000;
const expired = await call(get(expiring.json.code), expiryDb);
eq('过期码 404（记录仍保留）', [expired.response.status, expiryDb.shares.size], [404, 1]);

const now = Date.now();
const oldDb = new FakeDB();
oldDb.shares.set('AAAAAA', { payload, created_at: now - 130 * 86400000, expires_at: now - 100 * 86400000 });
oldDb.shares.set('BBBBBB', { payload, created_at: now - 40 * 86400000, expires_at: now - 10 * 86400000 });
oldDb.limits.set('create:old', { window_start: Math.floor(now / 1000) - 86400, count: 3 });
const waits = [];
await worker.scheduled({ cron: '*/15 * * * *' }, env(oldDb), { waitUntil: promise => waits.push(promise) });
await Promise.all(waits);
check('超过保留期的过期记录被删除', !oldDb.shares.has('AAAAAA'));
check('保留期内的过期记录仍作占位', oldDb.shares.has('BBBBBB'));
check('过期占位不保留轴内容', oldDb.shares.get('BBBBBB').payload === '');
check('旧限频计数被清理', oldDb.limits.size === 0);
check('清理按过期时间分批', oldDb.deletedShares >= 1);

/* ---------- 10. 配置与体积 ---------- */

section('配置与响应体积');
eq('默认配置', readConfig({}), { ttlDays: 30, retentionDays: 90, windowSec: 60, createLimit: 5, getLimit: 30 });
eq('非法配置回退默认', readConfig({ SHARE_TTL_DAYS: 'abc', WINDOW_SEC: 'abc' }).windowSec, 60);
check('可调整有效期', readConfig({ SHARE_TTL_DAYS: '7' }).ttlDays === 7);
const sizeRes = await call(get(created.json.code), db);
check('查询响应小于 132 KiB', new TextEncoder().encode(sizeRes.text).length < 132 * 1024);

/* ---------- 汇总 ---------- */

console.log('\n' + '-'.repeat(48));
console.log('S2 单测: ' + (pass + failures.length) + ' 项 · 通过 ' + pass + ' · 失败 ' + failures.length);
if (failures.length) {
  console.log('失败: ' + failures.join(' | '));
  process.exit(1);
}
