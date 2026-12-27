#!/usr/bin/env node
/* S5 联调（真实本地 Worker + D1，不用假桥）：
 *   两个 S3 客户端实例 ↔ 同一临时云服务；两个独立本机后端验证旧码不跨机；
 *   重启持久化、过期、限频、断网、超时、字段最小化。
 * 运行: node tests/cloud-share/worker-joint.test.mjs
 * 说明：传输层用测试注入把 S3 服务接到本地 http workerd；产品路径仍是固定 HTTPS。 */

import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..', '..');
const WORKER = path.join(ROOT, 'cloud', 'share-worker');
const WRANGLER = path.join(WORKER, 'node_modules', 'wrangler', 'bin', 'wrangler.js');

const F = require('./fixtures.cjs');
const { createCloudShareService } = require(path.join(ROOT, 'desktop', 'cloud-share', 'service.js'));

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
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

/* ---------- 进程工具 ---------- */

function killTree(pid) {
  if (!pid) return;
  if (process.platform === 'win32') spawnSync('taskkill', ['/pid', String(pid), '/T', '/F'], { stdio: 'ignore' });
  else { try { process.kill(pid, 'SIGKILL'); } catch { /* 已退出 */ } }
}

function freePort(start) {
  return new Promise(resolve => {
    const tryPort = port => {
      const server = net.createServer();
      server.once('error', () => tryPort(port + 1));
      server.once('listening', () => server.close(() => resolve(port)));
      server.listen(port, '127.0.0.1');
    };
    tryPort(start);
  });
}

function runWrangler(args, timeout = 120000) {
  return new Promise(resolve => {
    const child = spawn(process.execPath, [WRANGLER, ...args], {
      cwd: WORKER, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true
    });
    let out = '';
    child.stdout.on('data', chunk => { out += chunk; });
    child.stderr.on('data', chunk => { out += chunk; });
    const timer = setTimeout(() => killTree(child.pid), timeout);
    child.on('close', code => { clearTimeout(timer); resolve({ code, out }); });
  });
}

async function startWorker(persist, vars) {
  const port = await freePort(8811);
  const args = ['dev', '--ip', '127.0.0.1', '--port', String(port), '--persist-to', persist, '--log-level', 'warn'];
  for (const [key, value] of Object.entries(vars || {})) args.push('--var', key + ':' + value);
  const child = spawn(process.execPath, [WRANGLER, ...args], {
    cwd: WORKER, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true
  });
  const log = [];
  child.stdout.on('data', chunk => log.push(String(chunk)));
  child.stderr.on('data', chunk => log.push(String(chunk)));
  const base = 'http://127.0.0.1:' + port;

  for (let i = 0; i < 120; i += 1) {
    try { await fetch(base + '/v1/shares/AAAAAA'); break; } catch { await sleep(500); }
  }
  const dev = {
    base,
    stop: async () => {
      killTree(child.pid);
      await new Promise(resolve => {
        if (child.exitCode !== null) return resolve();
        child.once('close', resolve);
        setTimeout(resolve, 4000);
      });
    }
  };
  return dev;
}

// 测试传输：把固定 HTTPS 源的请求转发到本地 workerd，产品代码不感知
function localTransport(base, log) {
  return {
    async request(options) {
      const url = new URL(options.url);
      log.push({ method: options.method, path: url.pathname, headers: options.headers, body: options.body });
      const response = await fetch(base + url.pathname, {
        method: options.method,
        headers: options.headers,
        body: options.body || undefined
      });
      return {
        status: response.status,
        headers: Object.fromEntries(response.headers),
        body: Buffer.from(await response.arrayBuffer())
      };
    }
  };
}

function client(base, extra) {
  const log = [];
  const service = createCloudShareService(Object.assign({
    baseUrl: 'https://local.test',
    transport: localTransport(base, log)
  }, extra || {}));
  return { service, log };
}

async function startBackend(dataDir) {
  const port = await freePort(3801);
  const child = spawn(process.execPath, [path.join(ROOT, 'server', 'server.js')], {
    cwd: ROOT,
    env: Object.assign({}, process.env, { PORT: String(port), WW_AXIS_DATA_DIR: dataDir }),
    stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true
  });
  const ready = await new Promise(resolve => {
    let out = '';
    const timer = setTimeout(() => resolve(false), 20000);
    const onData = chunk => {
      out += String(chunk);
      if (out.includes('后端已启动')) { clearTimeout(timer); resolve(true); }
    };
    child.stdout.on('data', onData);
    child.stderr.on('data', onData);
    child.once('exit', () => { clearTimeout(timer); resolve(false); });
  });
  return {
    port,
    ready,
    stop: async () => {
      killTree(child.pid);
      await sleep(200);
    }
  };
}

const callJson = async (url, options) => {
  const response = await fetch(url, options);
  let json = null;
  try { json = await response.json(); } catch { /* 非 JSON */ }
  return { status: response.status, json };
};

/* ---------- 主流程 ---------- */

const persist = fs.mkdtempSync(path.join(os.tmpdir(), 'wwaxis-s5-worker-'));
const legacyA = fs.mkdtempSync(path.join(os.tmpdir(), 'wwaxis-s5-a-'));
const legacyB = fs.mkdtempSync(path.join(os.tmpdir(), 'wwaxis-s5-b-'));
let worker = null;
let backendA = null;
let backendB = null;

try {
  section('本地 D1 迁移与真实 Worker 启动');
  const migrate = await runWrangler(['d1', 'migrations', 'apply', 'wwaxis-share', '--local', '--persist-to', persist]);
  check('迁移成功', migrate.code === 0, migrate.out.slice(-300));
  worker = await startWorker(persist, { CREATE_LIMIT: '2', GET_LIMIT: '100' });
  const ping = await callJson(worker.base + '/v1/shares/AAAAAA');
  check('本地 Worker 响应（未知码 404）', ping.status === 404, String(ping.status));

  section('两个客户端 / 同一临时云服务');
  const A = client(worker.base);
  const B = client(worker.base);
  const basicPayload = F.loadPayload('payload-basic.txt');
  const createdA = await A.service.create(basicPayload);
  check('客户端 A 创建云端码', createdA.ok === true && /^[A-HJ-NP-Z2-9]{6}$/.test(createdA.code));
  const readB = await B.service.get(createdA.code);
  check('客户端 B 跨机读取成功', readB.ok === true && readB.payload === basicPayload);
  eq('A 端 POST 路径固定', A.log[0].path, '/v1/shares');
  eq('上传字段只有 schema/payload', Object.keys(JSON.parse(A.log[0].body)).sort(), ['payload', 'schema']);
  check('请求头不含 Cookie', !Object.keys(A.log[0].headers).some(key => /cookie/i.test(key)));

  const longPayload = F.loadPayload('payload-long-200.txt');
  const createdB = await B.service.create(longPayload);
  check('客户端 B 创建 200 步云端码', createdB.ok === true && createdB.code !== createdA.code);
  const readA = await A.service.get(createdB.code);
  const decodedLong = F.decode(readA.payload || '');
  check('客户端 A 读取 200 步且无截断', readA.ok === true && decodedLong &&
    decodedLong.loopSteps.length === 200 && decodedLong.loopSteps[199].hint.includes('第200步'));

  const limited = await A.service.create(basicPayload);
  check('第三个创建被限频（本地 D1 计数）', limited.ok === false && limited.error === 'RATE_LIMITED' &&
    limited.retryAfterSec >= 1 && limited.retryAfterSec <= 60, JSON.stringify(limited));

  section('重启与到期');
  await worker.stop();
  worker = await startWorker(persist, { CREATE_LIMIT: '2', GET_LIMIT: '100' });
  const afterRestart = await A.service.get(createdA.code);
  check('重启后云端码仍可读', afterRestart.ok === true && afterRestart.payload === basicPayload);
  await worker.stop();

  const rows = await runWrangler(['d1', 'execute', 'wwaxis-share', '--local', '--persist-to', persist,
    '--yes', '--command', "UPDATE shares SET expires_at = 1000 WHERE code = '" + createdA.code + "'"]);
  check('本地 D1 写入过期时间', rows.code === 0, rows.out.slice(-200));
  worker = await startWorker(persist, { CREATE_LIMIT: '2', GET_LIMIT: '100' });
  eq('过期码读时 404', (await A.service.get(createdA.code)).error, 'NOT_FOUND');
  check('另一条未过期码仍可读', (await B.service.get(createdB.code)).ok === true);

  section('两个独立本机后端：旧码不跨机');
  backendA = await startBackend(legacyA);
  backendB = await startBackend(legacyB);
  check('两个本机后端独立启动', backendA.ready && backendB.ready && backendA.port !== backendB.port);
  const axisBody = { name: 'S5 合成旧码', team: ['yinlin'], startupSteps: [], loopSteps: [{ type: 'skill', charId: 'yinlin', action: 'resonance' }] };
  const createdLegacy = await callJson(`http://127.0.0.1:${backendA.port}/api/shares`, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(axisBody)
  });
  check('客户端 A 生成本机旧码', createdLegacy.status === 200 && /^[A-Z2-9]{6}$/.test(createdLegacy.json.code));
  const sameA = await callJson(`http://127.0.0.1:${backendA.port}/api/shares/${createdLegacy.json.code}`);
  check('同机可读旧码', sameA.status === 200 && sameA.json.ok === true &&
    sameA.json.data && sameA.json.data.name === 'S5 合成旧码', JSON.stringify(sameA.json).slice(0, 200));
  const crossB = await callJson(`http://127.0.0.1:${backendB.port}/api/shares/${createdLegacy.json.code}`);
  check('另一台机器找不到旧码', crossB.status === 404, String(crossB.status));
  const cloudCrossB = await B.service.get(createdLegacy.json.code);
  check('旧码不能当云端码使用', cloudCrossB.ok === false, JSON.stringify(cloudCrossB));

  section('断网 / 超时');
  await worker.stop();
  worker = null;
  const offline = await A.service.get(createdB.code);
  check('服务关闭返回 NETWORK', offline.ok === false && offline.error === 'NETWORK', JSON.stringify(offline));
  const slow = createCloudShareService({
    baseUrl: 'https://local.test', limits: { timeoutMs: 80 },
    transport: { request: () => new Promise(resolve => setTimeout(() => resolve({ status: 200, headers: {}, body: Buffer.from('{}') }), 500)) }
  });
  eq('慢响应命中 TIMEOUT', (await slow.get('ABC234')).error, 'TIMEOUT');
} catch (err) {
  failures.push('异常中断: ' + err.message);
  console.log('  ✗ 异常中断: ' + err.message);
} finally {
  if (worker) await worker.stop();
  if (backendA) await backendA.stop();
  if (backendB) await backendB.stop();
}

console.log('\n' + '-'.repeat(48));
console.log('S5 Worker 联调: ' + (pass + failures.length) + ' 项 · 通过 ' + pass + ' · 失败 ' + failures.length);
console.log('临时目录: ' + persist);
if (failures.length) {
  console.log('失败: ' + failures.join(' | '));
  process.exit(1);
}
