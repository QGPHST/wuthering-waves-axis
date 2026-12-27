#!/usr/bin/env node
/* ============================================================
 * WWAxis S7 · uniCloud 支付宝云分享核心单测
 *
 * 全部为纯 Node + 假数据库，不连接云服务、不发起网络请求。
 * 覆盖: 分享码、负载校验、HTTP 边界、路径解析、创建/查询、
 *       过期、限频（含无效请求计数）、碰撞耗尽、清理任务。
 *
 * 运行: node cloud/unicloud-alipay/tests/core.test.cjs
 * ============================================================ */

'use strict';

const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..', '..', '..');
const FUNCTION_DIR = path.join(ROOT, 'cloud', 'unicloud-alipay', 'uniCloud-alipay', 'cloudfunctions', 'wwaxis-share');
const LIB = path.join(FUNCTION_DIR, 'lib');
const SAMPLES = path.join(ROOT, 'tests', 'cloud-share', 'samples');

const Http = require(path.join(LIB, 'http.js'));
const Codes = require(path.join(LIB, 'codes.js'));
const Config = require(path.join(LIB, 'config.js'));
const Router = require(path.join(LIB, 'router.js'));
const Validate = require(path.join(LIB, 'validate.js'));
const Store = require(path.join(LIB, 'store.js'));
const Limits = require(path.join(LIB, 'limits.js'));
const App = require(path.join(LIB, 'app.js'));

let pass = 0;
let fail = 0;
const failures = [];

function check(name, cond, detail) {
  if (cond) {
    pass += 1;
    console.log('  \u2713 ' + name);
  } else {
    fail += 1;
    failures.push(name);
    console.log('  \u2717 ' + name + (detail ? ' \u2192 ' + detail : ''));
  }
}

function eq(name, actual, expected) {
  const same = Object.is(actual, expected) || JSON.stringify(actual) === JSON.stringify(expected);
  check(name, same, '期望 ' + JSON.stringify(expected) + '，实际 ' + JSON.stringify(actual));
}

function section(title) {
  console.log('\n' + title);
}

function readSample(name) {
  return fs.readFileSync(path.join(SAMPLES, name), 'utf8').trim();
}

const NOW = Date.UTC(2026, 11, 27, 12, 0, 0);
const DAY_MS = 86400000;
const ENV = {
  SHARE_TTL_DAYS: '30',
  RETENTION_DAYS: '90',
  WINDOW_SEC: '60',
  CREATE_LIMIT: '100',
  GET_LIMIT: '100',
  RATE_SALT: 's7-test-salt'
};
const CTX = { CLIENTIP: '203.0.113.9' };
const PAYLOAD_BASIC = readSample('payload-basic.txt');
const PAYLOAD_LONG = readSample('payload-long-200.txt');
const PAYLOAD_BOUNDARY = readSample('payload-boundary-ok.txt');
const PAYLOAD_OVER = readSample('payload-over-201.txt');
const PAYLOAD_BOUNDARY_OVER = readSample('payload-boundary-over.txt');
const PAYLOAD_OLD_V1 = readSample('payload-old-v1.txt');
const PAYLOAD_OLD_V2 = readSample('payload-old-v2.txt');

function createFakeDb() {
  const state = { shares: [], rate_limits: [], shareAddAttempts: 0 };
  let seq = 0;

  const command = {
    inc: value => ({ __op: 'inc', value }),
    lte: value => ({ __op: 'lte', value }),
    lt: value => ({ __op: 'lt', value }),
    neq: value => ({ __op: 'neq', value })
  };

  function matches(row, query) {
    return Object.keys(query).every(key => {
      const expected = query[key];
      if (expected && typeof expected === 'object' && expected.__op) {
        if (expected.__op === 'lte') return Number(row[key]) <= expected.value;
        if (expected.__op === 'lt') return Number(row[key]) < expected.value;
        if (expected.__op === 'neq') return row[key] !== expected.value;
        return false;
      }
      return row[key] === expected;
    });
  }

  function applyPatch(row, patch) {
    Object.keys(patch).forEach(key => {
      const value = patch[key];
      if (value && typeof value === 'object' && value.__op === 'inc') {
        row[key] = (Number(row[key]) || 0) + value.value;
      } else {
        row[key] = value;
      }
    });
  }

  function duplicateError() {
    const err = new Error('E11000 duplicate key error');
    err.code = 'DUPLICATE_KEY';
    return err;
  }

  function collection(name) {
    const rows = state[name];
    return {
      async add(doc) {
        if (name === 'shares') state.shareAddAttempts += 1;
        if (name === 'shares' && rows.some(row => row.code === doc.code)) throw duplicateError();
        if (name === 'rate_limits' && rows.some(row => row.key === doc.key)) throw duplicateError();
        seq += 1;
        const row = Object.assign({ _id: name + '-' + seq }, doc);
        rows.push(row);
        return { id: row._id };
      },
      where(query) {
        const selected = () => rows.filter(row => matches(row, query));
        const api = {
          limit(count) {
            return {
              get: async () => ({ data: selected().slice(0, count) })
            };
          },
          get: async () => ({ data: selected() }),
          update: async patch => {
            const list = selected();
            list.forEach(row => applyPatch(row, patch));
            return { updated: list.length };
          },
          remove: async () => {
            const list = selected();
            list.forEach(row => {
              const index = rows.indexOf(row);
              if (index >= 0) rows.splice(index, 1);
            });
            return { deleted: list.length };
          },
          count: async () => ({ total: selected().length })
        };
        return api;
      }
    };
  }

  return {
    db: { collection, command },
    state
  };
}

function event(method, requestPath, body, extra) {
  const options = extra || {};
  return {
    path: requestPath,
    httpMethod: method,
    headers: Object.assign({ 'content-type': 'application/json' }, options.headers || {}),
    body: body || '',
    isBase64Encoded: !!options.isBase64Encoded
  };
}

function envelopeBody(payload) {
  return JSON.stringify({ schema: 1, payload });
}

function parse(res) {
  return JSON.parse(res.body);
}

function responseHeaders(res) {
  return Object.assign({}, res.headers);
}

async function main() {
  section('1. 分享码');
  const generated = new Set();
  for (let i = 0; i < 2000; i += 1) {
    const code = Codes.generateCode();
    check('生成码符合字母表（第 ' + (i + 1) + ' 次）', Codes.CODE_RE.test(code));
    generated.add(code);
  }
  check('2000 次生成至少有 1900 个不同码', generated.size >= 1900, '实际 ' + generated.size);
  eq('去空格并转大写', Codes.normalizeCode(' abc234 '), 'ABC234');
  ['ABC23', 'ABC2345', 'ABC23I', 'ABC 234', '', null, 123]
    .forEach(value => eq('拒绝非法码 ' + JSON.stringify(value), Codes.normalizeCode(value), ''));

  section('2. 负载校验');
  check('基础双段样本通过', !!Validate.validatePayload(PAYLOAD_BASIC));
  check('200 步长轴通过', !!Validate.validatePayload(PAYLOAD_LONG));
  check('128 KiB 边界内样本通过', !!Validate.validatePayload(PAYLOAD_BOUNDARY));
  [['v1 旧负载', PAYLOAD_OLD_V1], ['v2 旧负载', PAYLOAD_OLD_V2], ['201 步', PAYLOAD_OVER]]
    .forEach(item => check(item[0] + ' 被拒绝', (() => {
      try {
        Validate.validatePayload(item[1]);
        return false;
      } catch (err) {
        return err.code === 'INVALID';
      }
    })()));

  const envelope = JSON.parse(envelopeBody(PAYLOAD_BASIC));
  eq('合法信封返回 payload', Validate.readPayloadField(envelope), PAYLOAD_BASIC);
  const rejectEnvelope = (name, value) => check(name, (() => {
    try {
      Validate.readPayloadField(value);
      return false;
    } catch (err) {
      return err.code === 'INVALID';
    }
  })());
  rejectEnvelope('拒绝附带字段', Object.assign({}, envelope, { extra: 1 }));
  rejectEnvelope('拒绝 schema 2', { schema: 2, payload: PAYLOAD_BASIC });
  rejectEnvelope('拒绝非字符串 payload', { schema: 1, payload: 123 });
  rejectEnvelope('拒绝非 Base64 payload', { schema: 1, payload: 'not base64!' });

  const badUtf8 = Buffer.from([0x7b, 0xff, 0x7d]).toString('base64');
  rejectEnvelope('拒绝非法 UTF-8', { schema: 1, payload: badUtf8 });

  section('3. HTTP 边界与响应');
  eq('128 KiB 原始字节可读', Http.readBody({
    body: 'x'.repeat(Http.MAX_ENVELOPE_BYTES),
    isBase64Encoded: false
  }).length, Http.MAX_ENVELOPE_BYTES);
  check('128 KiB + 1 字节返回 TOO_LARGE', (() => {
    try {
      Http.readBody({ body: 'x'.repeat(Http.MAX_ENVELOPE_BYTES + 1), isBase64Encoded: false });
      return false;
    } catch (err) {
      return err.code === 'TOO_LARGE' && err.status === 413;
    }
  })());
  const base64Body = Buffer.from('{"a":1}', 'utf8').toString('base64');
  eq('Base64 信封按原始字节解析',
    Http.parseJsonBytes(Http.readBody({ body: base64Body, isBase64Encoded: true })), { a: 1 });
  check('application/json; charset=utf-8 可接受',
    Http.hasJsonContentType({ 'Content-Type': 'application/json; charset=utf-8' }));
  check('text/plain 被拒绝', !Http.hasJsonContentType({ 'content-type': 'text/plain' }));

  const success = Http.json({ ok: true }, 201);
  eq('集成响应标记与状态', [success.mpserverlessComposedResponse, success.statusCode, success.isBase64Encoded],
    [true, 201, false]);
  eq('no-store 与 JSON 媒体类型',
    [success.headers['cache-control'], success.headers['content-type']],
    ['no-store', 'application/json; charset=utf-8']);
  eq('错误体只含 error', parse(Http.error('NOT_FOUND', 404)), { error: 'NOT_FOUND' });

  section('4. 路径解析');
  eq('完整根路径', Router.parse({ path: '/v1/shares' }), { code: '' });
  eq('根路径尾斜杠', Router.parse({ path: '/v1/shares/' }), { code: '' });
  eq('完整子路径', Router.parse({ path: '/v1/shares/ABC234' }), { code: 'ABC234' });
  eq('相对子路径', Router.parse({ path: '/ABC234' }), { code: 'ABC234' });
  eq('无前导斜杠的相对路径', Router.parse({ path: 'ABC234' }), { code: 'ABC234' });
  eq('纯斜杠根路径', Router.parse({ path: '/' }), { code: '' });
  eq('查询串不影响根路径', Router.parse({ path: '/v1/shares?x=1' }), { code: '' });
  eq('多段子路径被拒绝', Router.parse({ path: '/v1/shares/ABC234/extra' }), null);
  eq('尾斜杠子路径被拒绝', Router.parse({ path: '/v1/shares/ABC234/' }), null);
  eq('前缀粘连被拒绝', Router.parse({ path: '/v1/sharesABC234' }), null);

  section('5. 创建与查询闭环');
  const first = createFakeDb();
  const createRes = await App.handleHttp(first.db,
    event('POST', '/v1/shares', envelopeBody(PAYLOAD_BASIC)), CTX,
    { env: ENV, now: NOW });
  eq('创建返回 HTTP 201', createRes.statusCode, 201);
  const created = parse(createRes);
  check('创建返回合法六位码', Codes.CODE_RE.test(created.code));
  eq('创建返回 schema 1', created.schema, 1);
  eq('到期时间为 30 天后', created.expiresAt, new Date(NOW + 30 * DAY_MS).toISOString());
  eq('创建响应 no-store', responseHeaders(createRes)['cache-control'], 'no-store');
  check('创建响应不含 payload', !('payload' in created));

  const getRes = await App.handleHttp(first.db,
    event('GET', '/v1/shares/' + created.code.toLowerCase()), CTX,
    { env: ENV, now: NOW });
  eq('查询返回 HTTP 200', getRes.statusCode, 200);
  const got = parse(getRes);
  eq('查询返回同一码', got.code, created.code);
  eq('查询返回原始 payload 文本', got.payload, PAYLOAD_BASIC);
  eq('查询返回同一到期时间', got.expiresAt, created.expiresAt);
  check('GET 响应小于 132 KiB', Buffer.byteLength(getRes.body, 'utf8') < 132 * 1024);

  const longCase = createFakeDb();
  const longCreate = await App.handleHttp(longCase.db,
    event('POST', '/v1/shares', envelopeBody(PAYLOAD_LONG)), CTX, { env: ENV, now: NOW });
  const longCode = parse(longCreate).code;
  const longGet = await App.handleHttp(longCase.db,
    event('GET', '/v1/shares/' + longCode), CTX, { env: ENV, now: NOW });
  eq('200 步长轴创建 201', longCreate.statusCode, 201);
  eq('200 步长轴读取 200 且字节一致', parse(longGet).payload, PAYLOAD_LONG);

  const boundaryCase = createFakeDb();
  const boundaryCreate = await App.handleHttp(boundaryCase.db,
    event('POST', '/v1/shares', envelopeBody(PAYLOAD_BOUNDARY)), CTX, { env: ENV, now: NOW });
  eq('128 KiB 边界内创建 201', boundaryCreate.statusCode, 201);
  const boundaryCode = parse(boundaryCreate).code;
  const boundaryGet = await App.handleHttp(boundaryCase.db,
    event('GET', '/v1/shares/' + boundaryCode), CTX, { env: ENV, now: NOW });
  eq('边界样本读取 200', boundaryGet.statusCode, 200);
  check('边界样本 GET 响应小于 132 KiB', Buffer.byteLength(boundaryGet.body, 'utf8') < 132 * 1024);

  section('6. 畸形输入与状态码');
  const bad = createFakeDb();
  const reject = async (name, req, status, code) => {
    const res = await App.handleHttp(bad.db, req, CTX, { env: ENV, now: NOW, nowMs: NOW });
    const body = parse(res);
    eq(name, [res.statusCode, body.error], [status, code]);
  };

  await reject('非 JSON Content-Type',
    event('POST', '/v1/shares', envelopeBody(PAYLOAD_BASIC), { headers: { 'content-type': 'text/plain' } }),
    400, 'INVALID');
  await reject('非法 JSON', event('POST', '/v1/shares', '{oops'), 400, 'INVALID');
  await reject('空请求体', event('POST', '/v1/shares', ''), 400, 'INVALID');
  await reject('信封 schema 2',
    event('POST', '/v1/shares', JSON.stringify({ schema: 2, payload: PAYLOAD_BASIC })), 400, 'INVALID');
  await reject('信封附带字段',
    event('POST', '/v1/shares', JSON.stringify({ schema: 1, payload: PAYLOAD_BASIC, x: 1 })), 400, 'INVALID');
  await reject('v1 旧负载',
    event('POST', '/v1/shares', envelopeBody(PAYLOAD_OLD_V1)), 400, 'INVALID');
  await reject('v2 旧负载',
    event('POST', '/v1/shares', envelopeBody(PAYLOAD_OLD_V2)), 400, 'INVALID');
  await reject('201 步超限',
    event('POST', '/v1/shares', envelopeBody(PAYLOAD_OVER)), 400, 'INVALID');
  await reject('超过 128 KiB 信封',
    event('POST', '/v1/shares', envelopeBody(PAYLOAD_BOUNDARY_OVER)), 413, 'TOO_LARGE');
  await reject('非法 UTF-8 负载',
    event('POST', '/v1/shares', envelopeBody(badUtf8)), 400, 'INVALID');
  await reject('GET 根路径', event('GET', '/v1/shares', ''), 404, 'NOT_FOUND');
  await reject('POST 子路径', event('POST', '/v1/shares/ABC234', envelopeBody(PAYLOAD_BASIC)), 404, 'NOT_FOUND');
  await reject('PUT 根路径', event('PUT', '/v1/shares', envelopeBody(PAYLOAD_BASIC)), 404, 'NOT_FOUND');
  await reject('未知路径', event('POST', '/v1/other', envelopeBody(PAYLOAD_BASIC)), 404, 'NOT_FOUND');
  await reject('未知分享码', event('GET', '/v1/shares/ZZZZZZ'), 404, 'NOT_FOUND');
  await reject('非法分享码', event('GET', '/v1/shares/ABC23I'), 404, 'NOT_FOUND');

  section('7. 过期边界');
  const expiry = createFakeDb();
  const baseRow = { payload: PAYLOAD_BASIC, created_at: NOW - DAY_MS };
  expiry.state.shares.push(Object.assign({ _id: 's1', code: 'AAAAAA', expires_at: NOW }, baseRow));
  expiry.state.shares.push(Object.assign({ _id: 's2', code: 'BBBBBB', expires_at: NOW + 1 }, baseRow));
  const expiredRes = await App.handleHttp(expiry.db,
    event('GET', '/v1/shares/AAAAAA'), CTX, { env: ENV, now: NOW });
  const aliveRes = await App.handleHttp(expiry.db,
    event('GET', '/v1/shares/BBBBBB'), CTX, { env: ENV, now: NOW });
  eq('到期时刻立即 404', [expiredRes.statusCode, parse(expiredRes).error], [404, 'NOT_FOUND']);
  eq('到期前 1ms 仍可读', [aliveRes.statusCode, parse(aliveRes).payload], [200, PAYLOAD_BASIC]);

  section('8. 限频与无效请求计数');
  const limitedDb = createFakeDb();
  const limitEnv = Object.assign({}, ENV, { CREATE_LIMIT: '2', GET_LIMIT: '2' });
  const limitResults = [];
  for (let i = 0; i < 3; i += 1) {
    limitResults.push(await App.handleHttp(limitedDb.db,
      event('POST', '/v1/shares', envelopeBody(PAYLOAD_BASIC)), CTX,
      { env: limitEnv, now: NOW }));
  }
  eq('创建前 2 次 201，第 3 次 429',
    limitResults.map(res => res.statusCode), [201, 201, 429]);
  eq('429 返回 RATE_LIMITED', parse(limitResults[2]).error, 'RATE_LIMITED');
  check('429 带 Retry-After 秒数', /^\d+$/.test(limitResults[2].headers['retry-after']),
    String(limitResults[2].headers['retry-after']));
  eq('429 也返回 no-store', limitResults[2].headers['cache-control'], 'no-store');

  const invalidCounted = createFakeDb();
  const strictEnv = Object.assign({}, ENV, { CREATE_LIMIT: '2' });
  const invalidResults = [];
  invalidResults.push(await App.handleHttp(invalidCounted.db,
    event('POST', '/v1/shares', '{oops'), CTX, { env: strictEnv, now: NOW }));
  invalidResults.push(await App.handleHttp(invalidCounted.db,
    event('POST', '/v1/shares', '{oops2'), CTX, { env: strictEnv, now: NOW }));
  invalidResults.push(await App.handleHttp(invalidCounted.db,
    event('POST', '/v1/shares', envelopeBody(PAYLOAD_BASIC)), CTX, { env: strictEnv, now: NOW }));
  eq('无效请求也计数，第 3 次被限频',
    invalidResults.map(res => res.statusCode), [400, 400, 429]);

  const getLimited = createFakeDb();
  const getStrict = Object.assign({}, ENV, { GET_LIMIT: '2' });
  const getCodes = [];
  for (let i = 0; i < 3; i += 1) {
    const res = await App.handleHttp(getLimited.db,
      event('GET', '/v1/shares/ZZZZZZ'), CTX, { env: getStrict, now: NOW });
    getCodes.push(res.statusCode);
  }
  eq('无效查询计数：404、404、429', getCodes, [404, 404, 429]);

  const nextWindow = createFakeDb();
  const windowEnv = Object.assign({}, ENV, { CREATE_LIMIT: '1' });
  const firstWindow = await App.handleHttp(nextWindow.db,
    event('POST', '/v1/shares', envelopeBody(PAYLOAD_BASIC)), CTX,
    { env: windowEnv, now: NOW });
  const sameWindow = await App.handleHttp(nextWindow.db,
    event('POST', '/v1/shares', envelopeBody(PAYLOAD_BASIC)), CTX,
    { env: windowEnv, now: NOW + 1000 });
  const nextWindowRes = await App.handleHttp(nextWindow.db,
    event('POST', '/v1/shares', envelopeBody(PAYLOAD_BASIC)), CTX,
    { env: windowEnv, now: NOW + 60000 });
  eq('同一窗口第 2 次 429', sameWindow.statusCode, 429);
  eq('进入下一窗口恢复 201', nextWindowRes.statusCode, 201);
  check('首次请求为 201', firstWindow.statusCode === 201);

  section('9. 限频散列与隐私');
  const fake = createFakeDb();
  await App.handleHttp(fake.db, event('POST', '/v1/shares', envelopeBody(PAYLOAD_BASIC)), CTX,
    { env: ENV, now: NOW });
  const stored = JSON.stringify(fake.state);
  check('数据库不保存原始 IP', stored.indexOf('203.0.113.9') === -1);
  check('数据库只保存 32 位十六进制来源哈希', /[a-f0-9]{32}/.test(stored));
  const hashA = Limits.sourceHash('203.0.113.9', 'salt-a');
  const hashB = Limits.sourceHash('203.0.113.9', 'salt-b');
  check('不同盐产生不同哈希', hashA !== hashB);
  check('哈希不含原始 IP', hashA.indexOf('203.0.113.9') === -1);

  section('10. 碰撞与唯一键');
  const collide = createFakeDb();
  collide.state.shares.push({
    _id: 'pre', code: 'DDDDDD', payload: 'OLD', created_at: NOW - 1000, expires_at: NOW + DAY_MS
  });
  const originalGenerate = Codes.generateCode;
  const originalConsoleError = console.error;
  Codes.generateCode = () => 'DDDDDD';
  console.error = () => {};
  const collideRes = await App.handleHttp(collide.db,
    event('POST', '/v1/shares', envelopeBody(PAYLOAD_BASIC)), CTX,
    { env: ENV, now: NOW });
  Codes.generateCode = originalGenerate;
  console.error = originalConsoleError;
  eq('连续 8 次碰撞返回 503', [collideRes.statusCode, parse(collideRes).error], [503, 'UNAVAILABLE']);
  eq('碰撞不覆盖既有记录', collide.state.shares.filter(row => row.code === 'DDDDDD')[0].payload, 'OLD');
  eq('碰撞尝试 8 次', collide.state.shareAddAttempts, 8);

  const duplicate = createFakeDb();
  eq('首次唯一键插入成功', await Store.insertShare(duplicate.db, 'EEEEEE', 'P1', NOW, NOW + DAY_MS), true);
  eq('重复码插入返回 false', await Store.insertShare(duplicate.db, 'EEEEEE', 'P2', NOW, NOW + DAY_MS), false);
  eq('既有记录未被覆盖',
    (await Store.findShare(duplicate.db, 'EEEEEE')).payload, 'P1');

  section('11. 过期清理任务');
  const cleanup = createFakeDb();
  cleanup.state.shares.push(
    { _id: 'a', code: 'AAAAAA', payload: 'OLD', created_at: NOW - 2 * DAY_MS, expires_at: NOW - 1 },
    { _id: 'b', code: 'BBBBBB', payload: '', created_at: NOW - 92 * DAY_MS, expires_at: NOW - 91 * DAY_MS },
    { _id: 'c', code: 'CCCCCC', payload: '', created_at: NOW - 90 * DAY_MS, expires_at: NOW - 89 * DAY_MS },
    { _id: 'd', code: 'DDDDDD', payload: 'LIVE', created_at: NOW, expires_at: NOW + DAY_MS }
  );
  cleanup.state.rate_limits.push(
    { _id: 'r1', key: 'old', window_start: Math.floor(NOW / 1000) - 10000, count: 3 },
    { _id: 'r2', key: 'new', window_start: Math.floor(NOW / 1000), count: 1 }
  );
  const cleanupResult = await App.runTimer(cleanup.db, { env: ENV, now: NOW });
  eq('清理任务返回 ok', cleanupResult.ok, true);
  eq('到期正文被清空',
    cleanup.state.shares.find(row => row.code === 'AAAAAA').payload, '');
  check('过期 91 天的空码被删除', !cleanup.state.shares.some(row => row.code === 'BBBBBB'));
  check('过期 89 天的空码仍保留', cleanup.state.shares.some(row => row.code === 'CCCCCC'));
  eq('未过期记录不受影响',
    cleanup.state.shares.find(row => row.code === 'DDDDDD').payload, 'LIVE');
  eq('过期限频记录被删除', cleanup.state.rate_limits.length, 1);
  eq('清理统计', [cleanupResult.cleared, cleanupResult.removed, cleanupResult.limitsRemoved], [1, 1, 1]);

  section('12. 配置与定时事件');
  const mockSalt = value => ({ collection: () => ({ where: () => ({ limit: () => ({
    get: async () => ({ data: [{ value }] })
  }) }) }) });
  let refused = false;
  try { await Limits.resolveSalt(mockSalt(''), ''); } catch { refused = true; }
  check('未设置随机盐时拒绝使用开发默认值', refused);
  eq('受保护配置可提供随机盐', await Limits.resolveSalt(mockSalt('a'.repeat(64)), ''), 'a'.repeat(64));
  eq('服务端环境变量优先', await Limits.resolveSalt(null, 'env-salt'), 'env-salt');
  eq('默认配置',
    Config.readConfig({}),
    {
      ttlDays: 30,
      retentionDays: 90,
      windowSec: 60,
      createLimit: 5,
      getLimit: 30,
      rateSalt: ''
    });
  eq('环境变量越界会被收敛',
    Config.readConfig({ SHARE_TTL_DAYS: '999', CREATE_LIMIT: '0', WINDOW_SEC: '1' }).ttlDays, 365);
  eq('创建上限最小为 1',
    Config.readConfig({ CREATE_LIMIT: '0' }).createLimit, 1);
  eq('窗口最小 10 秒',
    Config.readConfig({ WINDOW_SEC: '1' }).windowSec, 10);
  check('识别定时事件', App.isTimerEvent({ Type: 'Timer', TriggerName: 'shareCleanup' }));
  check('HTTP 事件不误判为定时事件', !App.isTimerEvent(event('POST', '/v1/shares', '')));

  console.log('\n' + '-'.repeat(56));
  console.log('S7 uniCloud 核心单测: ' + (pass + fail) + ' 项 · 通过 ' + pass + ' · 失败 ' + fail);
  if (fail) {
    console.log('失败项:');
    failures.forEach(name => console.log('  - ' + name));
    console.log('-'.repeat(56));
    process.exitCode = 1;
  } else {
    console.log('全部通过');
    console.log('-'.repeat(56));
  }
}

main().catch(err => {
  console.error('\n✗ 测试异常中止:', err);
  process.exit(1);
});
