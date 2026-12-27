#!/usr/bin/env node
/* WWAxis S7 · Electron 主进程直连默认域名
 *
 * 不创建窗口，直接在主进程用真实 createCloudShareService（默认 HTTPS 传输）
 * 创建并读取一条合成轴，确认默认域名可被 Electron 主进程访问。
 *
 * 运行:
 *   electron tests/s7-unicloud/electron-probe.cjs
 * ============================================================ */

'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const ROOT = path.resolve(__dirname, '..', '..');
const { app } = require('electron');
const { createCloudShareService } = require(path.join(ROOT, 'desktop', 'cloud-share', 'service.js'));
const { Share } = require(path.join(ROOT, 'tests', 'cloud-share', 'fixtures.cjs'));

app.disableHardwareAcceleration();

function sha256(text) {
  return crypto.createHash('sha256').update(text, 'utf8').digest('hex');
}

async function main() {
  const baseUrl = process.env.S7_BASE_URL || '';
  const samplePath = path.join(ROOT, 'tests', 'cloud-share', 'samples', 'payload-basic.txt');
  if (!baseUrl) {
    console.log(JSON.stringify({ ok: false, error: 'missing S7_BASE_URL' }));
    app.exit(1);
    return;
  }

  const payload = fs.readFileSync(samplePath, 'utf8').trim();
  const service = createCloudShareService({ baseUrl });

  const createStart = Date.now();
  const created = await service.create(payload);
  const createMs = Date.now() - createStart;
  if (!created.ok) {
    console.log(JSON.stringify({ ok: false, stage: 'create', error: created.error, createMs }));
    app.exit(1);
    return;
  }

  const getStart = Date.now();
  const got = await service.get(created.code);
  const getMs = Date.now() - getStart;
  if (!got.ok) {
    console.log(JSON.stringify({ ok: false, stage: 'get', error: got.error, createMs, getMs }));
    app.exit(1);
    return;
  }

  const decoded = Share.decodeAxis(got.payload);
  const same = got.payload === payload && sha256(got.payload) === sha256(payload);
  console.log(JSON.stringify({
    ok: same,
    electron: process.versions.electron,
    node: process.versions.node,
    createMs,
    getMs,
    payloadBytes: Buffer.byteLength(payload, 'utf8'),
    payloadSha256: sha256(payload),
    codeMasked: created.code.slice(0, 2) + '****',
    expiresAt: created.expiresAt,
    samePayload: same,
    team: decoded ? decoded.team : null,
    startupSteps: decoded ? decoded.startupSteps.length : null,
    loopSteps: decoded ? decoded.loopSteps.length : null,
    iconStyle: decoded ? decoded.iconStyle : null
  }));
  app.exit(same ? 0 : 1);
}

app.whenReady().then(main).catch(err => {
  console.log(JSON.stringify({ ok: false, error: err && err.message }));
  app.exit(1);
});
