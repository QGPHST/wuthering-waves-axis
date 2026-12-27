#!/usr/bin/env node
/* WWAxis S7 · 真实 createCloudShareService 跨进程往返
 *
 * 只注入测试 origin，使用默认 HTTPS 传输与 10 秒超时：
 *   S7_MODE=create 进程 A：创建并写临时状态后退出
 *   S7_MODE=get    进程 B：读取同一状态并比对原始 payload 与解码结果
 *
 * 分享码只写入隔离临时文件，不打印、不写仓库。
 * ============================================================ */

'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const ROOT = path.resolve(__dirname, '..', '..');
const { createCloudShareService } = require(path.join(ROOT, 'desktop', 'cloud-share', 'service.js'));
const { Share } = require(path.join(ROOT, 'tests', 'cloud-share', 'fixtures.cjs'));

function sha256(text) {
  return crypto.createHash('sha256').update(text, 'utf8').digest('hex');
}

function fail(message, extra) {
  console.log(JSON.stringify(Object.assign({ ok: false, error: message }, extra || {})));
  process.exitCode = 1;
}

async function main() {
  const baseUrl = process.env.S7_BASE_URL || '';
  const mode = process.env.S7_MODE || '';
  const stateFile = process.env.S7_STATE_FILE || '';
  if (!baseUrl || !stateFile || !['create', 'get'].includes(mode)) {
    fail('缺少 S7_BASE_URL / S7_STATE_FILE / S7_MODE');
    return;
  }

  const service = createCloudShareService({ baseUrl });

  if (mode === 'create') {
    const samplePath = process.env.S7_SAMPLE || '';
    if (!samplePath || !fs.existsSync(samplePath)) {
      fail('缺少 S7_SAMPLE');
      return;
    }
    const payload = fs.readFileSync(samplePath, 'utf8').trim();
    const decoded = Share.decodeAxis(payload);
    const startedAt = Date.now();
    const result = await service.create(payload);
    const elapsedMs = Date.now() - startedAt;
    if (!result.ok) {
      fail('create 失败', { elapsedMs, error: result.error, retryAfterSec: result.retryAfterSec });
      return;
    }
    fs.writeFileSync(stateFile, JSON.stringify({
      code: result.code,
      expiresAt: result.expiresAt,
      payload,
      payloadSha256: sha256(payload),
      payloadBytes: Buffer.byteLength(payload, 'utf8'),
      sample: path.basename(samplePath),
      createdAt: new Date().toISOString()
    }), { encoding: 'utf8', mode: 0o600 });
    console.log(JSON.stringify({
      ok: true,
      mode,
      sample: path.basename(samplePath),
      payloadBytes: Buffer.byteLength(payload, 'utf8'),
      payloadSha256: sha256(payload),
      elapsedMs,
      codeMasked: result.code.slice(0, 2) + '****',
      expiresAt: result.expiresAt,
      team: decoded ? decoded.team : null,
      startupSteps: decoded ? decoded.startupSteps.length : null,
      loopSteps: decoded ? decoded.loopSteps.length : null,
      iconStyle: decoded ? decoded.iconStyle : null,
      aemeathMode: decoded && decoded.settings && decoded.settings.characterModes
        ? decoded.settings.characterModes.aemeath || null
        : null
    }));
    return;
  }

  if (!fs.existsSync(stateFile)) {
    fail('找不到创建状态文件');
    return;
  }
  const state = JSON.parse(fs.readFileSync(stateFile, 'utf8'));
  const startedAt = Date.now();
  const result = await service.get(state.code);
  const elapsedMs = Date.now() - startedAt;
  if (!result.ok) {
    fail('get 失败', { elapsedMs, error: result.error, retryAfterSec: result.retryAfterSec });
    return;
  }

  const returnedSha = sha256(result.payload);
  const originalDecoded = Share.decodeAxis(state.payload);
  const returnedDecoded = Share.decodeAxis(result.payload);
  const sameBytes = returnedSha === state.payloadSha256 && result.payload === state.payload;
  const sameDecoded = !!originalDecoded && !!returnedDecoded &&
    JSON.stringify(originalDecoded) === JSON.stringify(returnedDecoded);

  console.log(JSON.stringify({
    ok: sameBytes && sameDecoded,
    mode,
    sample: state.sample,
    elapsedMs,
    payloadBytes: Buffer.byteLength(result.payload, 'utf8'),
    expectedSha256: state.payloadSha256,
    returnedSha256: returnedSha,
    sameBytes,
    sameDecoded,
    codeMasked: result.code.slice(0, 2) + '****',
    expiresAt: result.expiresAt,
    team: returnedDecoded ? returnedDecoded.team : null,
    startupSteps: returnedDecoded ? returnedDecoded.startupSteps.length : null,
    loopSteps: returnedDecoded ? returnedDecoded.loopSteps.length : null,
    iconStyle: returnedDecoded ? returnedDecoded.iconStyle : null,
    aemeathMode: returnedDecoded && returnedDecoded.settings && returnedDecoded.settings.characterModes
      ? returnedDecoded.settings.characterModes.aemeath || null
      : null
  }));
  if (!sameBytes || !sameDecoded) process.exitCode = 1;
}

main().catch(err => {
  fail('脚本异常', { message: err && err.message });
});
