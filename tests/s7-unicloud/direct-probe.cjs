#!/usr/bin/env node
/* WWAxis S7 · 支付宝云默认域名直连探针
 *
 * 直接 HTTPS 请求（不经过 S3 服务），核对 201/200、错误码、响应头与 429。
 * 只使用仓库合成样本；不打印分享码与完整地址。
 *
 * 运行:
 *   S7_BASE_URL=https://<default-domain> node tests/s7-unicloud/direct-probe.cjs
 * ============================================================ */

'use strict';

const fs = require('fs');
const path = require('path');
const https = require('https');
const crypto = require('crypto');

const ROOT = path.resolve(__dirname, '..', '..');
const SAMPLES = path.join(ROOT, 'tests', 'cloud-share', 'samples');
const { Share } = require(path.join(ROOT, 'tests', 'cloud-share', 'fixtures.cjs'));

const BASE_URL = process.env.S7_BASE_URL || '';
const DAY_MS = 86400000;

function readSample(name) {
  return fs.readFileSync(path.join(SAMPLES, name), 'utf8').trim();
}

function envelope(payload) {
  return JSON.stringify({ schema: 1, payload });
}

function sha256(text) {
  return crypto.createHash('sha256').update(text, 'utf8').digest('hex');
}

function header(headers, name) {
  const value = headers[String(name).toLowerCase()];
  return Array.isArray(value) ? value[0] : value;
}

function request(method, pathname, body) {
  return new Promise((resolve, reject) => {
    let url;
    try {
      url = new URL(BASE_URL);
    } catch (err) {
      reject(new Error('S7_BASE_URL 不是合法 URL'));
      return;
    }
    const payload = body || '';
    const startedAt = Date.now();
    const req = https.request({
      protocol: 'https:',
      hostname: url.hostname,
      port: url.port ? Number(url.port) : 443,
      path: pathname,
      method,
      headers: Object.assign(
        { Accept: 'application/json', 'User-Agent': 'WWAxis-S7-Probe' },
        payload ? {
          'Content-Type': 'application/json; charset=utf-8',
          'Content-Length': Buffer.byteLength(payload)
        } : {}
      ),
      timeout: 10000,
      agent: false
    }, res => {
      const chunks = [];
      let size = 0;
      res.on('data', chunk => {
        size += chunk.length;
        if (size > 256 * 1024) {
          res.destroy();
          reject(new Error('响应超过探针上限'));
          return;
        }
        chunks.push(chunk);
      });
      res.on('end', () => {
        resolve({
          status: res.statusCode || 0,
          headers: res.headers || {},
          body: Buffer.concat(chunks).toString('utf8'),
          elapsedMs: Date.now() - startedAt
        });
      });
    });
    req.on('timeout', () => req.destroy(new Error('TIMEOUT')));
    req.on('error', reject);
    if (payload) req.write(payload);
    req.end();
  });
}

function summarize(name, res) {
  let parsed = null;
  try {
    parsed = JSON.parse(res.body);
  } catch (err) {
    parsed = null;
  }
  return {
    name,
    status: res.status,
    error: parsed && typeof parsed.error === 'string' ? parsed.error : null,
    gateway: parsed && (parsed.errCode || parsed.errMsg) ? {
      errCode: parsed.errCode || null,
      errMsg: typeof parsed.errMsg === 'string' ? parsed.errMsg.slice(0, 120) : null
    } : null,
    contentType: header(res.headers, 'content-type') || null,
    cacheControl: header(res.headers, 'cache-control') || null,
    nosniff: header(res.headers, 'x-content-type-options') || null,
    referrerPolicy: header(res.headers, 'referrer-policy') || null,
    retryAfter: header(res.headers, 'retry-after') || null,
    elapsedMs: res.elapsedMs
  };
}

function sleepToNextWindow() {
  const now = Date.now();
  const wait = 60000 - (now % 60000) + 1500;
  return new Promise(resolve => setTimeout(resolve, wait));
}

async function main() {
  if (!BASE_URL) {
    console.error('缺少 S7_BASE_URL');
    process.exit(1);
    return;
  }

  const basic = readSample('payload-basic.txt');
  const long = readSample('payload-long-200.txt');
  const boundaryOver = readSample('payload-boundary-over.txt');
  const modes = JSON.parse(fs.readFileSync(path.join(SAMPLES, 'modes.json'), 'utf8'));
  const aemeathEntry = modes.find(item => item.charId === 'aemeath');
  if (!aemeathEntry || !aemeathEntry.payload) throw new Error('缺少爱弥斯模态样本');
  const aemeath = aemeathEntry.payload;

  const samples = [
    { name: 'basic', payload: basic, startup: 2, loop: 5 },
    { name: 'long-200', payload: long, startup: 2, loop: 200 },
    { name: 'aemeath-mode', payload: aemeath, startup: 0, loop: 1 }
  ];

  const results = [];
  const creates = [];

  // 先等一个新窗口，避免之前的探针占用创建限频
  await sleepToNextWindow();

  for (const sample of samples) {
    const decoded = Share.decodeAxis(sample.payload);
    const create = await request('POST', '/v1/shares', envelope(sample.payload));
    const createSummary = summarize('create-' + sample.name, create);
    const created = JSON.parse(create.body || '{}');
    results.push(Object.assign(createSummary, {
      payloadBytes: Buffer.byteLength(sample.payload, 'utf8'),
      envelopeBytes: Buffer.byteLength(envelope(sample.payload), 'utf8'),
      payloadSha256: sha256(sample.payload),
      codeMasked: typeof created.code === 'string' ? created.code.slice(0, 2) + '****' : null,
      expiresAt: created.expiresAt || null,
      expectedExpiresInDays: created.expiresAt
        ? Math.round((Date.parse(created.expiresAt) - Date.now()) / DAY_MS * 10) / 10
        : null,
      team: decoded ? decoded.team : null,
      startupSteps: decoded ? decoded.startupSteps.length : null,
      loopSteps: decoded ? decoded.loopSteps.length : null,
      aemeathMode: decoded && decoded.settings && decoded.settings.characterModes
        ? decoded.settings.characterModes.aemeath || null
        : null
    }));
    if (create.status !== 201 || typeof created.code !== 'string') {
      throw new Error('创建失败: ' + sample.name + ' status=' + create.status);
    }
    creates.push({ sample: sample.name, code: created.code, payload: sample.payload });

    const get = await request('GET', '/v1/shares/' + created.code);
    const got = JSON.parse(get.body || '{}');
    results.push(Object.assign(summarize('get-' + sample.name, get), {
      codeMatched: got.code === created.code,
      payloadSame: got.payload === sample.payload,
      payloadSha256: typeof got.payload === 'string' ? sha256(got.payload) : null,
      expiresSame: got.expiresAt === created.expiresAt
    }));
  }

  // 第二窗口：畸形输入、超限、404 与业务 429
  await sleepToNextWindow();

  results.push(Object.assign(summarize('invalid-payload',
    await request('POST', '/v1/shares', envelope('not-base64'))), { expected: 'INVALID' }));
  results.push(Object.assign(summarize('invalid-json',
    await request('POST', '/v1/shares', '{oops')), { expected: 'INVALID' }));
  results.push(Object.assign(summarize('too-large',
    await request('POST', '/v1/shares', envelope(boundaryOver))), {
    expected: 'TOO_LARGE',
    envelopeBytes: Buffer.byteLength(envelope(boundaryOver), 'utf8')
  }));
  results.push(Object.assign(summarize('unknown-code',
    await request('GET', '/v1/shares/ZZZZZZ')), { expected: 'NOT_FOUND' }));
  results.push(Object.assign(summarize('malformed-code',
    await request('GET', '/v1/shares/ABC23I')), { expected: 'NOT_FOUND' }));

  // 创建桶已用若干次；持续发送直到出现业务 429（最多 8 次）
  const rateStatuses = [];
  for (let i = 0; i < 8; i += 1) {
    const res = await request('POST', '/v1/shares', envelope('not-base64'));
    const summary = summarize('rate-limit-' + (i + 1), res);
    results.push(Object.assign(summary, { expected: 'INVALID or RATE_LIMITED' }));
    rateStatuses.push(res.status);
    if (res.status === 429) break;
  }

  // 汇总关键响应头（取自第一个 201）
  const firstCreate = results.find(item => item.name === 'create-basic');
  const evidence = {
    checkedAt: new Date().toISOString(),
    baseUrlHostMasked: '<default-domain>',
    samples: samples.map(item => ({
      name: item.name,
      payloadBytes: Buffer.byteLength(item.payload, 'utf8'),
      envelopeBytes: Buffer.byteLength(envelope(item.payload), 'utf8')
    })),
    creates: creates.map(item => ({
      sample: item.sample,
      codeMasked: item.code.slice(0, 2) + '****'
    })),
    rateLimitStatuses: rateStatuses,
    headers: firstCreate ? {
      contentType: firstCreate.contentType,
      cacheControl: firstCreate.cacheControl,
      nosniff: firstCreate.nosniff,
      referrerPolicy: firstCreate.referrerPolicy
    } : null,
    results
  };
  console.log(JSON.stringify(evidence, null, 2));

  const expected = [
    results.find(item => item.name === 'create-basic'),
    results.find(item => item.name === 'create-long-200'),
    results.find(item => item.name === 'create-aemeath-mode'),
    results.find(item => item.name === 'get-basic'),
    results.find(item => item.name === 'get-long-200'),
    results.find(item => item.name === 'get-aemeath-mode'),
    results.find(item => item.name === 'invalid-payload'),
    results.find(item => item.name === 'invalid-json'),
    results.find(item => item.name === 'too-large'),
    results.find(item => item.name === 'unknown-code'),
    results.find(item => item.name === 'malformed-code')
  ];
  const ok = expected.every(Boolean) &&
    results.find(item => item.name === 'create-basic').status === 201 &&
    results.find(item => item.name === 'create-long-200').status === 201 &&
    results.find(item => item.name === 'create-aemeath-mode').status === 201 &&
    results.find(item => item.name === 'get-basic').payloadSame === true &&
    results.find(item => item.name === 'get-long-200').payloadSame === true &&
    results.find(item => item.name === 'get-aemeath-mode').payloadSame === true &&
    results.find(item => item.name === 'invalid-payload').error === 'INVALID' &&
    results.find(item => item.name === 'invalid-json').error === 'INVALID' &&
    results.find(item => item.name === 'too-large').error === 'TOO_LARGE' &&
    results.find(item => item.name === 'unknown-code').error === 'NOT_FOUND' &&
    results.find(item => item.name === 'malformed-code').error === 'NOT_FOUND' &&
    rateStatuses.indexOf(429) >= 0 &&
    rateStatuses.slice(0, rateStatuses.indexOf(429)).every(status => status === 400);
  if (!ok) process.exitCode = 1;
}

main().catch(err => {
  console.error(JSON.stringify({ ok: false, message: err && err.message }));
  process.exit(1);
});
