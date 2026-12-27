#!/usr/bin/env node
/* S5 契约单测（假桥 + 假 D1）：
 *   真实 Share.encodeAxis 样本 ↔ S3 桌面服务 ↔ S2 Worker 处理函数
 *   离线链接 / .wwaxis / 旧协议回归、隐私最小化、错误映射、边界与限频
 * 运行: node tests/unit/cloud-share-contract.test.js
 * 说明：不经过 HTTP 与 wrangler；真实本地 Worker + D1 见 tests/cloud-share/worker-joint.test.mjs */

'use strict';

const path = require('node:path');
const F = require('../cloud-share/fixtures.cjs');
const FakeDB = require('../cloud-share/fake-d1.cjs');
const Protocol = require(path.join(__dirname, '..', '..', 'desktop', 'cloud-share', 'protocol.js'));
const { createCloudShareService } = require(path.join(__dirname, '..', '..', 'desktop', 'cloud-share', 'service.js'));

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

const BASE = 'https://cloud.test';

function makeEnv(vars) {
  return Object.assign({
    DB: new FakeDB(), SHARE_TTL_DAYS: '30', RETENTION_DAYS: '90',
    CREATE_LIMIT: '1000', GET_LIMIT: '1000', WINDOW_SEC: '60'
  }, vars || {});
}

// 把 S3 服务的传输层接到 S2 Worker 的 fetch 上：不发真实网络包
function workerTransport(worker, env, log) {
  return {
    async request(options) {
      log.push({ method: options.method, url: options.url, headers: options.headers, body: options.body });
      const url = new URL(options.url);
      const request = new Request(BASE + url.pathname, {
        method: options.method,
        headers: options.headers,
        body: options.body || undefined
      });
      const response = await worker.fetch(request, env);
      return {
        status: response.status,
        headers: Object.fromEntries(response.headers),
        body: Buffer.from(await response.arrayBuffer())
      };
    }
  };
}

function makeService(worker, env, options) {
  const log = [];
  const opts = Object.assign({
    baseUrl: BASE,
    transport: workerTransport(worker, env, log)
  }, options || {});
  return { service: createCloudShareService(opts), log, env };
}

function fixedTransport(response, calls, error) {
  return {
    request(options) {
      if (calls) calls.push(options);
      if (error) return Promise.reject(error);
      return Promise.resolve(response);
    }
  };
}

const jsonResponse = (status, body, headers) => ({
  status,
  headers: Object.assign({ 'content-type': 'application/json; charset=utf-8' }, headers || {}),
  body: Buffer.from(typeof body === 'string' ? body : JSON.stringify(body), 'utf8')
});

(async () => {
  const worker = (await import(require('node:url').pathToFileURL(
    path.join(__dirname, '..', '..', 'cloud', 'share-worker', 'src', 'index.js')).href)).default;
  const basic = F.basicAxis();
  const basicPayload = F.encode(basic);

  /* ---------- 1. 未配置与隐私 ---------- */

  section('未配置 / 零联网 / 上传字段最小化');
  const noCalls = [];
  const unconfigured = createCloudShareService({
    baseUrl: '', transport: fixedTransport(jsonResponse(201, {}), noCalls)
  });
  eq('未配置状态', await unconfigured.getStatus(), { configured: false });
  const notConfigured = await unconfigured.create(basicPayload);
  eq('未配置创建返回 NOT_CONFIGURED', [notConfigured.ok, notConfigured.error], [false, 'NOT_CONFIGURED']);
  eq('未配置查询返回 NOT_CONFIGURED', (await unconfigured.get('ABC234')).error, 'NOT_CONFIGURED');
  eq('未配置零网络请求', noCalls.length, 0);

  const env = makeEnv();
  const rig = makeService(worker, env);
  const created = await rig.service.create(basicPayload);
  check('创建成功', created.ok === true && Protocol.CODE_RE.test(created.code), JSON.stringify(created));
  const ticketExpiry = Date.parse(created.expiresAt) - Date.now();
  check('有效期约 30 天', Math.abs(ticketExpiry - 30 * 86400000) < 300000, String(ticketExpiry));
  eq('上传只发一次 POST', rig.log.length, 1);
  eq('固定路径', rig.log[0].url, BASE + '/v1/shares');
  eq('请求头仅三项', Object.keys(rig.log[0].headers).sort(),
    ['Accept', 'Content-Type', 'User-Agent']);
  check('请求头无 Cookie / Authorization',
    !Object.keys(rig.log[0].headers).some(key => /cookie|authorization/i.test(key)));
  const sent = JSON.parse(rig.log[0].body);
  eq('信封只有 schema 与 payload', Object.keys(sent).sort(), ['payload', 'schema']);
  eq('信封版本为 1', sent.schema, 1);
  check('payload 为单行 Base64', /^[A-Za-z0-9+/]+={0,2}$/.test(sent.payload));
  const sentJson = JSON.parse(Buffer.from(sent.payload, 'base64').toString('utf8'));
  const allowedKeys = new Set(['v', 't', 'u', 's', 'x', 'y', 'g', 'i', 'V', 'C', 'L', 'l']);
  check('负载键均在协议白名单内', Object.keys(sentJson).every(key => allowedKeys.has(key)),
    Object.keys(sentJson).join(','));
  check('本机独有字段不上传',
    !JSON.stringify(sentJson).includes('Local-Only-Name') &&
    !Object.hasOwn(sentJson, 'name') && !Object.hasOwn(sentJson, 'targetLength'));

  const localOnly = F.encode(Object.assign(F.basicAxis(), {
    name: 'Local-Only-Name', targetLength: 30, author: 'local-author', created: 123
  }));
  const localSent = JSON.parse(Buffer.from(localOnly, 'base64').toString('utf8'));
  check('轴名 / 作者 / 本机设置不进入云端', !JSON.stringify(localSent).includes('Local-Only-Name') &&
    !JSON.stringify(localSent).includes('local-author') && !Object.hasOwn(localSent, 'created'));

  /* ---------- 2. 双客户端与同码隔离 ---------- */

  section('两个客户端 / 同码不同内容');
  const clientA = makeService(worker, env);
  const clientB = makeService(worker, env);
  const codeA = (await clientA.service.create(basicPayload)).code;
  const readB = await clientB.service.get(codeA.toLowerCase());
  check('客户端 B 可读取 A 的云端码', readB.ok === true && readB.payload === basicPayload);
  check('查询编码大小写不敏感', readB.code === codeA);

  const otherPayload = F.encode(F.longAxis(3));
  const codeB = (await clientB.service.create(otherPayload)).code;
  check('不同内容得到不同码', codeB !== codeA);
  const readA = await clientA.service.get(codeB);
  check('客户端 A 可读取 B 的云端码', readA.ok === true && readA.payload === otherPayload);
  check('同码读到的永远是创建时内容', (await clientA.service.get(codeA)).payload === basicPayload);

  /* ---------- 3. 服务端契约与错误映射 ---------- */

  section('错误映射（假响应）');
  const cases = [
    ['400 → INVALID', jsonResponse(400, { error: 'INVALID' }), 'INVALID'],
    ['404 → NOT_FOUND', jsonResponse(404, { error: 'NOT_FOUND' }), 'NOT_FOUND'],
    ['413 → TOO_LARGE', jsonResponse(413, { error: 'TOO_LARGE' }), 'TOO_LARGE'],
    ['500 → BAD_RESPONSE', jsonResponse(500, { error: 'X' }), 'BAD_RESPONSE'],
    ['302 跳转不跟随', jsonResponse(302, {}, { location: 'https://evil.test' }), 'BAD_RESPONSE'],
    ['HTML 媒体类型', { status: 200, headers: { 'content-type': 'text/html' }, body: Buffer.from('{}') }, 'BAD_RESPONSE'],
    ['坏 JSON', jsonResponse(200, '{oops'), 'BAD_RESPONSE'],
    ['空响应体', { status: 200, headers: { 'content-type': 'application/json' }, body: Buffer.alloc(0) }, 'BAD_RESPONSE'],
    ['码不一致', jsonResponse(200, { schema: 1, code: 'ZZZZZZ', expiresAt: new Date(Date.now() + 86400000).toISOString() }), 'BAD_RESPONSE'],
    ['过期响应', jsonResponse(200, { schema: 1, code: 'ABC234', expiresAt: '2000-01-01T00:00:00Z' }), 'BAD_RESPONSE'],
    ['schema 不符', jsonResponse(200, { schema: 2, code: 'ABC234', expiresAt: new Date(Date.now() + 86400000).toISOString() }), 'BAD_RESPONSE'],
    ['超大响应', { status: 200, headers: { 'content-type': 'application/json' }, body: Buffer.alloc(133 * 1024, 0x7b) }, 'BAD_RESPONSE']
  ];
  for (const [name, response, expected] of cases) {
    const svc = createCloudShareService({ baseUrl: BASE, transport: fixedTransport(response) });
    const result = await svc.get('ABC234');
    check(name, result.ok === false && result.error === expected, JSON.stringify(result));
  }
  const rate = createCloudShareService({
    baseUrl: BASE, transport: fixedTransport(jsonResponse(429, { error: 'RATE_LIMITED' }, { 'retry-after': '12' }))
  });
  const rateResult = await rate.get('ABC234');
  check('429 带 retryAfterSec', rateResult.error === 'RATE_LIMITED' && rateResult.retryAfterSec === 12, JSON.stringify(rateResult));
  const badRetry = createCloudShareService({
    baseUrl: BASE, transport: fixedTransport(jsonResponse(429, { error: 'RATE_LIMITED' }, { 'retry-after': 'soon' }))
  });
  check('非法 Retry-After 归零', !badRetry.get ? false : (await badRetry.get('ABC234')).retryAfterSec === undefined);

  const netErr = createCloudShareService({
    baseUrl: BASE, transport: fixedTransport(null, null, new Protocol.TransportError('NETWORK'))
  });
  eq('传输 NETWORK 透传', (await netErr.get('ABC234')).error, 'NETWORK');
  const timeoutErr = createCloudShareService({
    baseUrl: BASE, transport: fixedTransport(null, null, new Protocol.TransportError('TIMEOUT'))
  });
  eq('传输 TIMEOUT 透传', (await timeoutErr.get('ABC234')).error, 'TIMEOUT');
  const slow = createCloudShareService({
    baseUrl: BASE, limits: { timeoutMs: 40 },
    transport: { request: () => new Promise(resolve => setTimeout(() => resolve(jsonResponse(200, {})), 400)) }
  });
  eq('服务层总超时', (await slow.get('ABC234')).error, 'TIMEOUT');

  /* ---------- 4. Worker 端校验与边界 ---------- */

  section('Worker 端：200 / 201 步 / 128 KiB / 过期 / 限频');
  const long200 = F.loadPayload('payload-long-200.txt');
  const longRead = await rig.service.create(long200);
  check('200 步云端上传成功', longRead.ok === true);
  const longBack = await rig.service.get(longRead.code);
  check('200 步回读一致', longBack.ok === true && longBack.payload === long200);

  const over201 = F.loadPayload('payload-over-201.txt');
  const overResult = await rig.service.create(over201);
  eq('201 步被 Worker 拒绝', [overResult.ok, overResult.error], [false, 'INVALID']);

  const boundaryOk = F.loadPayload('payload-boundary-ok.txt');
  const boundaryEnv = F.envelopeBytes(boundaryOk);
  check('边界样本信封 ≤128 KiB', boundaryEnv <= 128 * 1024, String(boundaryEnv));
  const boundaryCreated = await rig.service.create(boundaryOk);
  check('128 KiB 边界内可上传', boundaryCreated.ok === true, JSON.stringify(boundaryCreated));
  const boundaryRead = await rig.service.get(boundaryCreated.code);
  check('边界样本回读完整（无截断）', boundaryRead.ok === true && boundaryRead.payload === boundaryOk);

  const overPayload = F.loadPayload('payload-boundary-over.txt');
  const before = rig.log.length;
  const tooBig = await rig.service.create(overPayload);
  eq('超大负载在客户端预检被拦截', [tooBig.ok, tooBig.error], [false, 'TOO_LARGE']);
  eq('超限不上网', rig.log.length, before);

  // 信封超 128 KiB 但解码后仍在字节上限内：命中 TOO_LARGE 分支
  const paddedJson = Object.assign(
    JSON.parse(Buffer.from(basicPayload, 'base64').toString('utf8')),
    { pad: 'x'.repeat(100 * 1024) }
  );
  const padded = Buffer.from(JSON.stringify(paddedJson), 'utf8').toString('base64');
  const envelopeTooBig = await rig.service.create(padded);
  eq('信封超限返回 TOO_LARGE', [envelopeTooBig.ok, envelopeTooBig.error], [false, 'TOO_LARGE']);
  eq('信封超限同样不上网', rig.log.length, before);

  const directLarge = new Request(BASE + '/v1/shares', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ schema: 1, payload: overPayload })
  });
  const directRes = await worker.fetch(directLarge, env);
  eq('Worker 直接收到超限体仍 413', directRes.status, 413);

  const oldV1 = F.oldPayloads().v1;
  const oldViaService = await rig.service.create(oldV1);
  eq('旧协议不能走云端上传（客户端拦截）', [oldViaService.ok, oldViaService.error], [false, 'INVALID']);
  const oldDirect = await worker.fetch(new Request(BASE + '/v1/shares', {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ schema: 1, payload: oldV1 })
  }), env);
  eq('Worker 拒绝旧协议', [oldDirect.status, (await oldDirect.json()).error], [400, 'INVALID']);

  const expiredCode = (await rig.service.create(basicPayload)).code;
  env.DB.shares.get(expiredCode).expires_at = Date.now() - 1000;
  eq('过期码读时 404', (await rig.service.get(expiredCode)).error, 'NOT_FOUND');

  const limitedEnv = makeEnv({ CREATE_LIMIT: '1' });
  const limited = makeService(worker, limitedEnv);
  const first = await limited.service.create(basicPayload);
  const second = await limited.service.create(basicPayload);
  check('创建限频 429 且带 Retry-After', first.ok === true && second.error === 'RATE_LIMITED' &&
    second.retryAfterSec >= 1 && second.retryAfterSec <= 60, JSON.stringify(second));

  const brokenEnv = makeEnv();
  brokenEnv.DB.failOn = 'INSERT INTO shares';
  const broken = makeService(worker, brokenEnv);
  eq('数据库写入故障 → UNAVAILABLE', (await broken.service.create(basicPayload)).error, 'UNAVAILABLE');

  const callsBeforeBadCode = rig.log.length;
  const invalidCode = await rig.service.get('ABC');
  eq('格式非法码不发请求', [invalidCode.error, rig.log.length - callsBeforeBadCode], ['INVALID', 0]);
  const unknown = await rig.service.get('ZZZZZZ');
  eq('合法格式未知码 404', unknown.error, 'NOT_FOUND');

  /* ---------- 5. 离线 / 旧协议 / 文件回归 ---------- */

  section('离线链接 / 旧协议 / .wwaxis 回归');
  const roundtrip = [
    ['双段基础轴', F.basicAxis(), 2, 5],
    ['空轴', F.emptyAxis(), 0, 0],
    ['单步轴', F.oneStepAxis(), 0, 1],
    ['200 步长轴', F.longAxis(200), 2, 200],
    ['201 步长轴', F.longAxis(201), 2, 201]
  ];
  for (const [name, axis, startup, loop] of roundtrip) {
    const decoded = F.decode(F.encode(axis));
    check(name + ' 离线往返步数', decoded &&
      decoded.startupSteps.length === startup && decoded.loopSteps.length === loop,
      decoded ? decoded.startupSteps.length + '/' + decoded.loopSteps.length : 'null');
  }

  const basicDecoded = F.decode(basicPayload);
  eq('中文批注保留', basicDecoded.loopSteps[0].hint, '中文批注：叠层');
  eq('形态保留', basicDecoded.loopSteps[0].variant, 'enhanced-resonance1');
  eq('双键数组保留', basicDecoded.loopSteps[2].inputs, ['KeyE', 'KeyQ']);
  eq('循环轮数保留', basicDecoded.loopCount, 4);
  eq('变量保留', basicDecoded.variables, { ready: true, stacks: 3, note: '中文变量' });
  eq('条件保留', basicDecoded.conditions, [{ name: 'ready', var: 'stacks', op: 'gte', value: 3 }]);
  eq('图标风格保留', basicDecoded.iconStyle, 'game');

  const modes = require('../cloud-share/samples/modes.json');
  check('六名角色模态各自往返', modes.length === 6 && modes.every(item => {
    const decoded = F.decode(item.payload);
    return decoded && decoded.settings.characterModes &&
      decoded.settings.characterModes[item.charId] === item.mode;
  }), JSON.stringify(modes.map(item => item.charId)));

  const dual = F.decode(F.loadPayload('payload-dual-key.txt'));
  eq('Ctrl 组合键保留', dual.loopSteps[1].input, 'Ctrl+KeyR');
  eq('右键换图形态保留', dual.loopSteps[1].variant, 'enhanced-normal1');
  eq('鼠标键保留', dual.loopSteps[2].input, 'Mouse2');

  const missing = F.decode(F.loadPayload('payload-missing-pack.txt'));
  const missingId = missing.loopSteps[1].charId;
  eq('缺包角色 ID 保留', missingId, 'custom-pack-x');
  const fileCheck = F.AxisFile.validate(Object.assign({}, missing, {
    format: F.AxisFile.FORMAT, version: F.AxisFile.VERSION, name: '缺包'
  }), { allowMissing: true });
  check('文件校验报告缺包但不丢步骤', fileCheck.ok === true && fileCheck.missing.includes('custom-pack-x') &&
    fileCheck.axis.loopSteps.length === 2, JSON.stringify(fileCheck.errors || fileCheck.missing));

  const special = F.decode(F.loadPayload('payload-special-text.txt'));
  check('特殊字符原样保留', special.loopSteps[0].text.includes('表情🎮') &&
    special.loopSteps[0].text.includes('\n') &&
    special.loopSteps[1].text === '<img src=x onerror=alert(1)>');

  const old1 = F.decode(F.loadPayload('payload-old-v1.txt'));
  check('v1 旧链接仍可解码', old1 && old1.shareVersion === 1 && old1.startupSteps.length === 0 &&
    old1.loopSteps.length === 3);
  const old2 = F.decode(F.loadPayload('payload-old-v2.txt'));
  check('v2 旧链接保留双段与键位', old2 && old2.shareVersion === 2 &&
    old2.startupSteps.length === 1 && old2.loopSteps[0].input === 'Digit2');

  const basicFile = F.AxisFile.parse(require('node:fs').readFileSync(
    path.join(F.SAMPLES, 'basic.wwaxis'), 'utf8'));
  check('.wwaxis 样本解析并保留批注', basicFile.ok === true &&
    basicFile.axis.startupSteps[0].hint === '先手切长离' &&
    basicFile.axis.loopSteps[1].holdMs === 450);
  const longFile = F.AxisFile.parse(require('node:fs').readFileSync(
    path.join(F.SAMPLES, 'long-200.wwaxis'), 'utf8'));
  check('.wwaxis 200 步完整解析', longFile.ok === true && longFile.axis.loopSteps.length === 200);
  const overFile = F.AxisFile.validate({
    format: F.AxisFile.FORMAT, version: F.AxisFile.VERSION, name: '超限',
    team: F.TEAM, startupSteps: [], loopSteps: F.longAxis(201).loopSteps
  }, { allowMissing: true });
  check('.wwaxis 201 步被拒绝', overFile.ok === false &&
    overFile.errors.some(error => error.includes('200')), JSON.stringify(overFile.errors));

  /* ---------- 汇总 ---------- */

  console.log('\n' + '-'.repeat(48));
  console.log('S5 契约单测: ' + (pass + failures.length) + ' 项 · 通过 ' + pass + ' · 失败 ' + failures.length);
  if (failures.length) {
    console.log('失败: ' + failures.join(' | '));
    process.exit(1);
  }
})().catch(err => {
  console.error('S5 契约单测异常中断:', err);
  process.exit(1);
});
