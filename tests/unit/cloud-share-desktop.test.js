#!/usr/bin/env node
/* ============================================================
 * 纯逻辑单测 · 云端分享桌面网络桥（S3）
 *
 * 覆盖:
 *   1. 协议常量 / 固定源 / 分享码 / payload 校验
 *   2. 未配置零联网
 *   3. 合法 POST / GET 请求与成功响应
 *   4. 恶意参数与客户端预检（不发起请求）
 *   5. 异常响应（媒体类型 / schema / 码一致性 / 日期 / 超限）
 *   6. 跳转 / 超时 / 断网 / 429 / 状态分类
 *   7. IPC 来源校验与渲染层不可指定 URL / 请求头
 *   8. 默认 HTTPS 传输（无 Cookie / 不跟随跳转 / 超限销毁 / 超时释放）
 *
 * 全程使用注入式传输替身与假 https 模块，不发起真实网络请求。
 * 运行: node tests/unit/cloud-share-desktop.test.js
 * ============================================================ */

'use strict';

const fs = require('fs');
const path = require('path');
const Module = require('module');
const { EventEmitter } = require('node:events');

const ROOT = path.resolve(__dirname, '..', '..');
const Protocol = require(path.join(ROOT, 'desktop', 'cloud-share', 'protocol.js'));
const { createCloudShareService } = require(path.join(ROOT, 'desktop', 'cloud-share', 'service.js'));
const registerCloudShareIpc = require(path.join(ROOT, 'desktop', 'ipc', 'cloud-share-ipc.js'));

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
  const same = Object.is(actual, expected) ||
    JSON.stringify(actual) === JSON.stringify(expected);
  check(name, same, '期望 ' + JSON.stringify(expected) + '，实际 ' + JSON.stringify(actual));
}

function section(title) {
  console.log('\n' + title);
}

function assertThrows(name, fn) {
  try {
    fn();
    check(name, false, '未抛出异常');
  } catch (err) {
    check(name, /仅允许主窗口/.test(String(err && err.message)));
  }
}

const NOW = Date.UTC(2026, 11, 27, 10, 0, 0);       // 2026-12-27T10:00:00Z
const FUTURE = '2027-01-26T10:00:00Z';
const CODE = 'ABC234';

const SHARE_B64 = Buffer.from(JSON.stringify({
  v: 3,
  t: ['a', 'b', 'c'],
  u: [['S', 0], ['K', 0, 'E']],
  s: [['S', 1], ['K', 1, 'Q']],
  l: true
}), 'utf8').toString('base64');

const JSON_HEADERS = { 'content-type': 'application/json; charset=utf-8' };

function successBody(extra) {
  return Object.assign({ schema: 1, code: CODE, expiresAt: FUTURE }, extra || {});
}

function jsonResponse(status, obj, headers) {
  return {
    status,
    headers: Object.assign({}, JSON_HEADERS, headers || {}),
    body: Buffer.from(JSON.stringify(obj), 'utf8')
  };
}

function rawResponse(status, body, headers) {
  return {
    status,
    headers: Object.assign({}, JSON_HEADERS, headers || {}),
    body: Buffer.isBuffer(body) ? body : Buffer.from(String(body), 'utf8')
  };
}

function createFakeTransport(handler) {
  const calls = [];
  return {
    calls,
    request(options) {
      calls.push(options);
      return handler(options, calls.length);
    }
  };
}

function serviceWith(handler, overrides) {
  const transport = createFakeTransport(handler);
  const service = createCloudShareService(Object.assign({
    baseUrl: 'https://share.example.com',
    transport,
    now: () => NOW,
    limits: { timeoutMs: 200 }
  }, overrides || {}));
  return { service, transport };
}

async function expectFailure(name, promise, error) {
  const result = await promise;
  eq(name, result, { ok: false, error });
}

/* ---------- 假 https 模块（只用于传输层单测） ---------- */

function makeHttpsStub(onEnd) {
  const calls = [];
  return {
    calls,
    request(options, onResponse) {
      const req = new EventEmitter();
      req.destroyed = false;
      req.ended = false;
      req.written = [];
      req.write = chunk => { req.written.push(chunk); };
      req.destroy = () => { req.destroyed = true; };
      req.end = () => {
        req.ended = true;
        if (onEnd) onEnd({ req, options, onResponse, calls });
      };
      calls.push({ options, req });
      return req;
    }
  };
}

function loadTransportWithHttps(fakeHttps) {
  const transportPath = path.join(ROOT, 'desktop', 'cloud-share', 'transport.js');
  const originalLoad = Module._load;
  Module._load = function (request) {
    if (request === 'node:https' || request === 'https') return fakeHttps;
    return originalLoad.apply(this, arguments);
  };
  try {
    delete require.cache[require.resolve(transportPath)];
    return require(transportPath).createHttpsTransport;
  } finally {
    Module._load = originalLoad;
    delete require.cache[require.resolve(transportPath)];
  }
}

function emitResponse(onResponse, spec) {
  const res = new EventEmitter();
  res.statusCode = spec.status;
  res.headers = spec.headers || {};
  res.complete = spec.complete !== false;
  res.destroyed = false;
  res.destroy = () => { res.destroyed = true; };
  onResponse(res);
  (spec.chunks || []).forEach(chunk => {
    if (!res.destroyed) res.emit('data', Buffer.from(chunk));
  });
  if (!res.destroyed) {
    if (spec.error) res.emit('error', new Error(spec.error));
    else if (spec.aborted) res.emit('aborted');
    else res.emit('end');
  }
  return res;
}

async function main() {
  section('1. 协议常量与基础校验');
  eq('信封版本为 1', Protocol.SCHEMA, 1);
  eq('分享负载版本为 3', Protocol.SHARE_VERSION, 3);
  eq('源码默认离线，生产地址由构建注入', Protocol.PRODUCTION_BASE_URL, '');
  eq('拒绝未核准的 HTTPS 源', Protocol.approvedOrigin('https://example.invalid'), '');
  eq('拒绝路径和查询串', Protocol.approvedOrigin('https://example.invalid/v1?host=1'), '');
  const previous = process.env.WWAXIS_CLOUD_ORIGIN;
  try {
    process.env.WWAXIS_CLOUD_ORIGIN = 'https://example.invalid';
    let refused = false;
    try { require('../../tools/cloud-share-build.cjs')(); } catch (err) { refused = err.message.includes('WWAXIS_CLOUD_ORIGIN'); }
    check('错误的构建源阻止正式打包', refused);
  } finally {
    if (previous === undefined) delete process.env.WWAXIS_CLOUD_ORIGIN;
    else process.env.WWAXIS_CLOUD_ORIGIN = previous;
  }

  eq('接受 https 源并去掉末尾斜杠', Protocol.normalizeBaseUrl(' https://share.example.com/ '),
    'https://share.example.com');
  [
    ['拒绝 http', 'http://share.example.com'],
    ['拒绝带凭据的源', 'https://user:pass@share.example.com'],
    ['拒绝带路径的源', 'https://share.example.com/api'],
    ['拒绝带查询串的源', 'https://share.example.com?x=1'],
    ['拒绝带片段的源', 'https://share.example.com#x'],
    ['拒绝非字符串', 123],
    ['拒绝空值', '']
  ].forEach(item => eq(item[0], Protocol.normalizeBaseUrl(item[1]), ''));

  eq('分享码去空格并转大写', Protocol.normalizeCode(' abc234 '), CODE);
  ['ABC23', 'ABC2345', 'ABC23I', 'ABC 234', 'ABC-234', '', null, 123]
    .forEach(value => eq('拒绝非法分享码 ' + JSON.stringify(value), Protocol.normalizeCode(value), ''));

  check('合法 payload 通过校验', !!Protocol.validatePayload(SHARE_B64));
  [
    ['拒绝非 Base64', 'not base64!!'],
    ['拒绝填充长度异常的 Base64', 'AAAAA'],
    ['拒绝非 JSON', Buffer.from('hello', 'utf8').toString('base64')],
    ['拒绝分享 v2', Buffer.from(JSON.stringify({ v: 2, t: [], s: [] }), 'utf8').toString('base64')],
    ['拒绝缺少步骤数组', Buffer.from(JSON.stringify({ v: 3, t: [] }), 'utf8').toString('base64')],
    ['拒绝数组根节点', Buffer.from(JSON.stringify([]), 'utf8').toString('base64')]
  ].forEach(item => check(item[0], !Protocol.validatePayload(item[1])));

  eq('拒绝非 UTC 日期', Number.isFinite(Protocol.parseIsoUtc('2027-01-26T10:00:00+08:00')), false);
  eq('拒绝不存在的日期', Number.isFinite(Protocol.parseIsoUtc('2027-02-30T10:00:00Z')), false);
  eq('接受合法 UTC 日期', Number.isFinite(Protocol.parseIsoUtc(FUTURE)), true);

  section('2. 未配置零联网');
  const unconfiguredTransport = createFakeTransport(() => {
    throw new Error('未配置时不应联网');
  });
  const unconfigured = createCloudShareService({ transport: unconfiguredTransport });
  eq('默认服务状态为未配置', await unconfigured.getStatus(), { configured: false });
  await expectFailure('未配置时创建返回 NOT_CONFIGURED',
    unconfigured.create(SHARE_B64), 'NOT_CONFIGURED');
  await expectFailure('未配置时查询返回 NOT_CONFIGURED',
    unconfigured.get(CODE), 'NOT_CONFIGURED');
  eq('未配置时没有任何请求', unconfiguredTransport.calls.length, 0);

  const badSource = createCloudShareService({
    baseUrl: 'http://insecure.example.com',
    transport: unconfiguredTransport
  });
  eq('非法源视为未配置', await badSource.getStatus(), { configured: false });
  await expectFailure('非法源不降级为明文请求',
    badSource.create(SHARE_B64), 'NOT_CONFIGURED');
  eq('非法源没有任何请求', unconfiguredTransport.calls.length, 0);

  section('3. 合法请求与成功响应');
  const createCase = serviceWith(() => jsonResponse(201, successBody()));
  eq('创建成功返回码与到期时间', await createCase.service.create(SHARE_B64),
    { ok: true, code: CODE, expiresAt: FUTURE });
  eq('创建只发起一次请求', createCase.transport.calls.length, 1);
  const createCall = createCase.transport.calls[0];
  eq('创建使用固定源与固定路径', [createCall.method, createCall.url],
    ['POST', 'https://share.example.com/v1/shares']);
  eq('创建携带 JSON 媒体类型', createCall.headers['Content-Type'],
    'application/json; charset=utf-8');
  eq('创建只接受 JSON 响应', createCall.headers.Accept, 'application/json');
  eq('创建不携带 Cookie / Authorization', [
    Object.keys(createCall.headers).some(key => /^(cookie|authorization)$/i.test(key))
  ], [false]);
  eq('创建请求体为 schema 1 信封', JSON.parse(createCall.body),
    { schema: 1, payload: SHARE_B64 });
  eq('创建不自动重试', createCase.transport.calls.length, 1);

  const statusCase = serviceWith(() => jsonResponse(201, successBody()));
  eq('已配置状态只读本地配置', await statusCase.service.getStatus(), { configured: true });
  eq('读取状态不联网', statusCase.transport.calls.length, 0);

  const getCase = serviceWith(() => jsonResponse(200, successBody({ payload: SHARE_B64 })));
  const getResult = await getCase.service.get(' abc234 ');
  eq('查询成功返回分享码 / 到期时间 / payload',
    [getResult.ok, getResult.code, getResult.expiresAt, getResult.payload],
    [true, CODE, FUTURE, SHARE_B64]);
  eq('查询使用规范化后的码与固定路径',
    [getCase.transport.calls[0].method, getCase.transport.calls[0].url],
    ['GET', 'https://share.example.com/v1/shares/' + CODE]);
  eq('查询不发送请求体', getCase.transport.calls[0].body, '');
  eq('查询不声明 Content-Type',
    Object.keys(getCase.transport.calls[0].headers).some(key => /^content-type$/i.test(key)), false);

  section('4. 恶意参数与客户端预检（不发起请求）');
  const invalidCase = serviceWith(() => jsonResponse(201, successBody()));
  for (const payload of [null, 123, {}, [], 'not base64!!', 'AAAA']) {
    await expectFailure('非法 payload ' + JSON.stringify(payload) + ' 返回 INVALID',
      invalidCase.service.create(payload), 'INVALID');
  }
  const v2Payload = Buffer.from(JSON.stringify({ v: 2, t: [], s: [] }), 'utf8').toString('base64');
  await expectFailure('旧版分享负载返回 INVALID',
    invalidCase.service.create(v2Payload), 'INVALID');
  for (const code of ['../../etc/passwd', 'ABC23', 'ABC234=', 'ABC 234', '', null, 123]) {
    await expectFailure('非法分享码 ' + JSON.stringify(code) + ' 返回 INVALID',
      invalidCase.service.get(code), 'INVALID');
  }
  eq('客户端预检失败时零请求', invalidCase.transport.calls.length, 0);

  const hugePayload = Buffer.from(JSON.stringify({
    v: 3, t: [], s: [], pad: 'x'.repeat(110 * 1024)
  }), 'utf8').toString('base64');
  const hugeCase = serviceWith(() => jsonResponse(201, successBody()));
  await expectFailure('信封超过 128 KiB 返回 TOO_LARGE',
    hugeCase.service.create(hugePayload), 'TOO_LARGE');
  eq('超限上传不发起请求', hugeCase.transport.calls.length, 0);

  section('5. 异常响应校验');
  const badCreate = async (name, response, error) => {
    const item = serviceWith(() => response);
    await expectFailure(name, item.service.create(SHARE_B64), error);
  };
  const badGet = async (name, response, error) => {
    const item = serviceWith(() => response);
    await expectFailure(name, item.service.get(CODE), error);
  };

  await badCreate('创建返回 200 视为异常', jsonResponse(200, successBody()), 'BAD_RESPONSE');
  await badCreate('创建非 JSON 媒体类型',
    jsonResponse(201, successBody(), { 'content-type': 'text/plain' }), 'BAD_RESPONSE');
  await badCreate('创建 schema 不是 1',
    jsonResponse(201, successBody({ schema: 2 })), 'BAD_RESPONSE');
  await badCreate('创建返回非法分享码',
    jsonResponse(201, successBody({ code: 'ABC23I' })), 'BAD_RESPONSE');
  await badCreate('创建返回非法日期',
    jsonResponse(201, successBody({ expiresAt: '2026-02-30T10:00:00Z' })), 'BAD_RESPONSE');
  await badCreate('创建返回过期日期',
    jsonResponse(201, successBody({ expiresAt: '2026-12-01T10:00:00Z' })), 'BAD_RESPONSE');
  await badCreate('创建返回非 UTC 日期',
    jsonResponse(201, successBody({ expiresAt: '2027-01-26T10:00:00+08:00' })), 'BAD_RESPONSE');
  await badCreate('创建返回数字日期',
    jsonResponse(201, successBody({ expiresAt: 1770000000000 })), 'BAD_RESPONSE');
  await badCreate('创建返回非法 JSON', rawResponse(201, '{oops'), 'BAD_RESPONSE');
  await badCreate('创建返回空响应体', rawResponse(201, ''), 'BAD_RESPONSE');
  await badCreate('创建返回数组根节点', jsonResponse(201, []), 'BAD_RESPONSE');
  await badCreate('创建响应超过 132 KiB',
    rawResponse(201, Buffer.alloc(133 * 1024, 0x20)), 'BAD_RESPONSE');

  await badGet('查询返回 201 视为异常',
    jsonResponse(201, successBody({ payload: SHARE_B64 })), 'BAD_RESPONSE');
  await badGet('查询非 JSON 媒体类型',
    jsonResponse(200, successBody({ payload: SHARE_B64 }), { 'content-type': 'text/html' }),
    'BAD_RESPONSE');
  await badGet('查询返回的码与请求不一致',
    jsonResponse(200, successBody({ code: 'XYZ234', payload: SHARE_B64 })), 'BAD_RESPONSE');
  await badGet('查询缺少 payload',
    jsonResponse(200, successBody()), 'BAD_RESPONSE');
  await badGet('查询 payload 不是 Base64',
    jsonResponse(200, successBody({ payload: 'not base64!' })), 'BAD_RESPONSE');
  await badGet('查询 payload 为旧版分享',
    jsonResponse(200, successBody({ payload: v2Payload })), 'BAD_RESPONSE');
  await badGet('查询返回过期码',
    jsonResponse(200, successBody({ expiresAt: '2026-12-01T10:00:00Z', payload: SHARE_B64 })),
    'BAD_RESPONSE');
  await badGet('查询响应超过 132 KiB',
    rawResponse(200, Buffer.alloc(133 * 1024, 0x20)), 'BAD_RESPONSE');

  section('6. 跳转 / 超时 / 断网 / 限流 / 状态分类');
  const redirectTransport = createFakeTransport(() => ({
    status: 302,
    headers: { location: 'https://evil.example.com/v1/shares' },
    body: Buffer.alloc(0)
  }));
  const redirectCase = createCloudShareService({
    baseUrl: 'https://share.example.com',
    transport: redirectTransport,
    now: () => NOW
  });
  await expectFailure('拒绝 302 跳转', redirectCase.create(SHARE_B64), 'BAD_RESPONSE');
  eq('拒绝跳转后不发起第二次请求', redirectTransport.calls.length, 1);

  const redirectGet = serviceWith(() => ({
    status: 301,
    headers: { location: 'https://evil.example.com/' },
    body: Buffer.alloc(0)
  }));
  await expectFailure('拒绝查询跳转', redirectGet.service.get(CODE), 'BAD_RESPONSE');
  eq('查询跳转不发起第二次请求', redirectGet.transport.calls.length, 1);

  const statusCases = [
    [400, 'INVALID'],
    [404, 'NOT_FOUND'],
    [413, 'TOO_LARGE'],
    [503, 'UNAVAILABLE'],
    [500, 'BAD_RESPONSE'],
    [403, 'BAD_RESPONSE'],
    [204, 'BAD_RESPONSE']
  ];
  for (const item of statusCases) {
    const itemCase = serviceWith(() => rawResponse(item[0], ''));
    await expectFailure('状态 ' + item[0] + ' 分类为 ' + item[1],
      itemCase.service.create(SHARE_B64), item[1]);
  }

  const limited = serviceWith(() => rawResponse(429, '', { 'Retry-After': '17' }));
  eq('429 返回 RATE_LIMITED 与 Retry-After 秒数',
    await limited.service.create(SHARE_B64),
    { ok: false, error: 'RATE_LIMITED', retryAfterSec: 17 });

  const limitedMax = serviceWith(() => rawResponse(429, '', { 'retry-after': '999999' }));
  eq('Retry-After 上限为 3600',
    (await limitedMax.service.get(CODE)).retryAfterSec, 3600);

  for (const value of ['', 'abc', '-5', '1.5']) {
    const limitedBad = serviceWith(() => rawResponse(429, '', value ? { 'retry-after': value } : {}));
    const result = await limitedBad.service.get(CODE);
    eq('非法 Retry-After ' + JSON.stringify(value) + ' 不返回倒计时',
      [result.ok, result.error, Object.prototype.hasOwnProperty.call(result, 'retryAfterSec')],
      [false, 'RATE_LIMITED', false]);
  }

  const timeoutCase = serviceWith(() => {
    throw new Protocol.TransportError('TIMEOUT');
  });
  await expectFailure('传输超时返回 TIMEOUT', timeoutCase.service.create(SHARE_B64), 'TIMEOUT');

  const networkCase = serviceWith(() => {
    throw new Protocol.TransportError('NETWORK');
  });
  await expectFailure('传输断网返回 NETWORK', networkCase.service.get(CODE), 'NETWORK');

  const unknownCase = serviceWith(() => {
    throw new Error('内部异常细节不应外泄');
  });
  const unknownResult = await unknownCase.service.create(SHARE_B64);
  eq('未知异常只返回 NETWORK 枚举', unknownResult, { ok: false, error: 'NETWORK' });

  const undefinedCase = serviceWith(() => undefined);
  await expectFailure('传输返回空值视为 BAD_RESPONSE', undefinedCase.service.get(CODE), 'BAD_RESPONSE');

  const neverCase = serviceWith(() => new Promise(() => {}), { limits: { timeoutMs: 30 } });
  const startedAt = Date.now();
  await expectFailure('服务层总超时兜底', neverCase.service.get(CODE), 'TIMEOUT');
  check('超时在 30ms 后及时返回（实际 ' + (Date.now() - startedAt) + 'ms）',
    Date.now() - startedAt < 1000);

  section('7. IPC 来源校验与渲染层参数边界');

  function setupIpc(options) {
    const handlers = {};
    const ipc = {
      handle(channel, listener) {
        handlers[channel] = listener;
      }
    };
    const mainFrame = {};
    const contents = { mainFrame };
    let main = { isDestroyed: () => false, webContents: contents };
    const ctx = {
      ipcMain: ipc,
      Windows: { getMainWindow: () => main }
    };
    const api = registerCloudShareIpc(ctx, options);
    return {
      handlers,
      api,
      contents,
      mainFrame,
      trustedEvent: { sender: contents, senderFrame: mainFrame },
      setMain(value) { main = value; }
    };
  }

  const ipcTransport = createFakeTransport(options => options.method === 'POST'
    ? jsonResponse(201, successBody())
    : jsonResponse(200, successBody({ payload: SHARE_B64 })));
  const ipcCase = setupIpc({
    baseUrl: 'https://share.example.com',
    transport: ipcTransport,
    now: () => NOW
  });

  eq('只注册约定的三个通道', Object.keys(ipcCase.handlers).sort(),
    ['cloud-share:create', 'cloud-share:get', 'cloud-share:status']);
  eq('状态通道只读配置', await ipcCase.handlers['cloud-share:status'](ipcCase.trustedEvent),
    { configured: true });
  eq('状态通道不联网', ipcTransport.calls.length, 0);

  const ipcCreate = await ipcCase.handlers['cloud-share:create'](
    ipcCase.trustedEvent,
    SHARE_B64,
    'https://evil.example.com/v1/shares',
    { Cookie: 'sid=1', Authorization: 'Bearer x' }
  );
  eq('创建通道成功返回约定对象', ipcCreate,
    { ok: true, code: CODE, expiresAt: FUTURE });
  eq('渲染层无法覆盖请求地址与请求头',
    [ipcTransport.calls[0].url,
      Object.keys(ipcTransport.calls[0].headers).some(key => /^(cookie|authorization)$/i.test(key))],
    ['https://share.example.com/v1/shares', false]);

  const ipcGet = await ipcCase.handlers['cloud-share:get'](
    ipcCase.trustedEvent, ' abc234 ', 'https://evil.example.com/'
  );
  eq('查询通道使用规范化分享码', [
    ipcGet.ok,
    ipcTransport.calls[1].url
  ], [true, 'https://share.example.com/v1/shares/' + CODE]);

  assertThrows('拒绝其他 webContents 调用', () => {
    ipcCase.handlers['cloud-share:status']({ sender: {}, senderFrame: ipcCase.mainFrame });
  });
  assertThrows('拒绝子 frame 调用', () => {
    ipcCase.handlers['cloud-share:status']({ sender: ipcCase.contents, senderFrame: {} });
  });
  assertThrows('拒绝缺少调用来源的请求', () => {
    ipcCase.handlers['cloud-share:create'](undefined, SHARE_B64);
  });

  ipcCase.setMain(null);
  assertThrows('主窗口不存在时拒绝调用', () => {
    ipcCase.handlers['cloud-share:status'](ipcCase.trustedEvent);
  });
  ipcCase.setMain({ isDestroyed: () => true, webContents: ipcCase.contents });
  assertThrows('主窗口已销毁时拒绝调用', () => {
    ipcCase.handlers['cloud-share:status'](ipcCase.trustedEvent);
  });

  const unconfiguredIpcTransport = createFakeTransport(() => {
    throw new Error('未配置时不应联网');
  });
  const unconfiguredIpc = setupIpc({ transport: unconfiguredIpcTransport });
  eq('IPC 未配置状态', await unconfiguredIpc.handlers['cloud-share:status'](unconfiguredIpc.trustedEvent),
    { configured: false });
  eq('IPC 未配置创建返回 NOT_CONFIGURED',
    await unconfiguredIpc.handlers['cloud-share:create'](unconfiguredIpc.trustedEvent, SHARE_B64),
    { ok: false, error: 'NOT_CONFIGURED' });
  eq('IPC 未配置时零联网', unconfiguredIpcTransport.calls.length, 0);

  section('8. 默认 HTTPS 传输');
  eq('transport 不读取环境变量换源',
    /process\.env|WW_CLOUD|CLOUD_SHARE_URL/.test(
      fs.readFileSync(path.join(ROOT, 'desktop', 'cloud-share', 'protocol.js'), 'utf8')
    ), false);

  // 8.1 正常响应：无 Cookie、agent 关闭、原样返回状态与响应体
  let captured = null;
  let httpsStub = makeHttpsStub(({ req, options, onResponse }) => {
    captured = { req, options };
    emitResponse(onResponse, {
      status: 201,
      headers: { 'content-type': 'application/json' },
      chunks: ['{"ok":', '1}']
    });
  });
  let createHttpsTransport = loadTransportWithHttps(httpsStub);
  const transport = createHttpsTransport();
  const response = await transport.request({
    method: 'POST',
    url: 'https://share.example.com/v1/shares',
    headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
    body: '{"schema":1}',
    timeoutMs: 1000,
    maxResponseBytes: 1024
  });
  eq('传输返回原始状态与响应体', [
    response.status,
    response.headers['content-type'],
    response.body.toString('utf8')
  ], [201, 'application/json', '{"ok":1}']);
  eq('传输固定 https 且关闭连接池', [
    httpsStub.calls.length,
    captured.options.agent,
    captured.options.protocol,
    captured.options.hostname,
    captured.options.path,
    captured.options.method
  ], [1, false, 'https:', 'share.example.com', '/v1/shares', 'POST']);
  eq('传输不额外注入 Cookie', [
    Object.keys(captured.options.headers).some(key => /^cookie$/i.test(key))
  ], [false]);
  eq('POST 明确声明 Content-Length 而非分块编码',
    captured.options.headers['Content-Length'], Buffer.byteLength('{"schema":1}'));
  eq('传输写入请求体并结束请求', [captured.req.written, captured.req.ended],
    [['{"schema":1}'], true]);

  // 8.2 不跟随跳转：只调用一次 https.request，原样返回 302
  let redirectCaptured = null;
  httpsStub = makeHttpsStub(({ options, onResponse }) => {
    redirectCaptured = options;
    emitResponse(onResponse, {
      status: 302,
      headers: { location: 'https://evil.example.com/' },
      chunks: ['']
    });
  });
  createHttpsTransport = loadTransportWithHttps(httpsStub);
  const redirectResponse = await createHttpsTransport().request({
    method: 'GET',
    url: 'https://share.example.com/v1/shares/ABC234',
    headers: { Accept: 'application/json' },
    body: '',
    timeoutMs: 1000,
    maxResponseBytes: 1024
  });
  eq('传输不跟随跳转', [redirectResponse.status, httpsStub.calls.length],
    [302, 1]);
  eq('跳转响应未被二次请求', redirectCaptured.path, '/v1/shares/ABC234');
  eq('GET 不声明 Content-Length',
    Object.keys(redirectCaptured.headers).some(key => /^content-length$/i.test(key)), false);

  // 8.3 分块超限：立即销毁响应与请求
  let overLimit = null;
  httpsStub = makeHttpsStub(({ req, onResponse }) => {
    overLimit = emitResponse(onResponse, {
      status: 200,
      headers: { 'content-type': 'application/json' },
      chunks: ['x'.repeat(60), 'y'.repeat(60)]
    });
    overLimit.req = req;
  });
  createHttpsTransport = loadTransportWithHttps(httpsStub);
  let overLimitCode = '';
  try {
    await createHttpsTransport().request({
      method: 'GET',
      url: 'https://share.example.com/v1/shares/ABC234',
      headers: { Accept: 'application/json' },
      body: '',
      timeoutMs: 1000,
      maxResponseBytes: 100
    });
  } catch (err) {
    overLimitCode = err.code;
  }
  eq('分块超过响应上限返回 BAD_RESPONSE', overLimitCode, 'BAD_RESPONSE');
  eq('超限时销毁响应与请求', [overLimit.destroyed, overLimit.req.destroyed], [true, true]);

  // 8.4 总超时：销毁请求并返回 TIMEOUT
  let timeoutReq = null;
  httpsStub = makeHttpsStub(({ req }) => {
    timeoutReq = req;
  });
  createHttpsTransport = loadTransportWithHttps(httpsStub);
  let timeoutCode = '';
  try {
    await createHttpsTransport().request({
      method: 'GET',
      url: 'https://share.example.com/v1/shares/ABC234',
      headers: { Accept: 'application/json' },
      body: '',
      timeoutMs: 30,
      maxResponseBytes: 1024
    });
  } catch (err) {
    timeoutCode = err.code;
  }
  eq('传输总超时返回 TIMEOUT', timeoutCode, 'TIMEOUT');
  eq('超时后销毁请求', timeoutReq.destroyed, true);

  // 8.5 断网 / 响应中断
  httpsStub = makeHttpsStub(({ req }) => {
    req.emit('error', new Error('ECONNRESET'));
  });
  createHttpsTransport = loadTransportWithHttps(httpsStub);
  let socketCode = '';
  try {
    await createHttpsTransport().request({
      method: 'GET',
      url: 'https://share.example.com/v1/shares/ABC234',
      headers: { Accept: 'application/json' },
      body: '',
      timeoutMs: 1000,
      maxResponseBytes: 1024
    });
  } catch (err) {
    socketCode = err.code;
  }
  eq('连接错误返回 NETWORK', socketCode, 'NETWORK');

  httpsStub = makeHttpsStub(({ onResponse }) => {
    emitResponse(onResponse, {
      status: 200,
      headers: { 'content-type': 'application/json' },
      chunks: ['{"schema":'],
      aborted: true
    });
  });
  createHttpsTransport = loadTransportWithHttps(httpsStub);
  let abortedCode = '';
  try {
    await createHttpsTransport().request({
      method: 'GET',
      url: 'https://share.example.com/v1/shares/ABC234',
      headers: { Accept: 'application/json' },
      body: '',
      timeoutMs: 1000,
      maxResponseBytes: 1024
    });
  } catch (err) {
    abortedCode = err.code;
  }
  eq('响应中断返回 NETWORK', abortedCode, 'NETWORK');

  // 8.6 拒绝非 https 地址，不触碰 https 模块
  httpsStub = makeHttpsStub(() => {});
  createHttpsTransport = loadTransportWithHttps(httpsStub);
  let schemeCode = '';
  try {
    await createHttpsTransport().request({
      method: 'GET',
      url: 'http://share.example.com/v1/shares/ABC234',
      headers: {},
      body: '',
      timeoutMs: 1000,
      maxResponseBytes: 1024
    });
  } catch (err) {
    schemeCode = err.code;
  }
  eq('传输层拒绝非 https 地址', [schemeCode, httpsStub.calls.length], ['BAD_RESPONSE', 0]);

  console.log('\n' + '-'.repeat(56));
  console.log('云端分享桌面桥单测: ' + (pass + fail) + ' 项 · 通过 ' + pass + ' · 失败 ' + fail);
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
