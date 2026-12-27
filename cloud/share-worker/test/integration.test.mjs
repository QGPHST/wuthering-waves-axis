#!/usr/bin/env node
/* S2 集成测试：真实 workerd 本地运行时 + 本地 D1。
 * 覆盖迁移、真实写读、并发、重启持久化、到期边界、定时清理、限频与错误清单。
 * 不使用远程 D1、不部署。运行: node test/integration.test.mjs */

import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

import { makeSharePayload } from './share-fixture.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const WORKER = path.resolve(HERE, '..');
const WRANGLER = path.join(WORKER, 'node_modules', 'wrangler', 'bin', 'wrangler.js');

let pass = 0;
const failures = [];
function check(name, cond, detail) {
  if (cond) { pass += 1; console.log('  ✓ ' + name); }
  else { failures.push(name); console.log('  ✗ ' + name + (detail ? ' → ' + detail : '')); }
}
function section(title) { console.log('\n' + title); }
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

/* ---------- 子进程 ---------- */

function runWrangler(args, timeoutMs = 120000) {
  return new Promise(resolve => {
    const child = spawn(process.execPath, [WRANGLER, ...args], {
      cwd: WORKER, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true
    });
    let out = '';
    child.stdout.on('data', chunk => { out += chunk; });
    child.stderr.on('data', chunk => { out += chunk; });
    const timer = setTimeout(() => killTree(child.pid), timeoutMs);
    child.on('close', code => { clearTimeout(timer); resolve({ code, out }); });
  });
}

function killTree(pid) {
  if (!pid) return;
  if (process.platform === 'win32') {
    spawnSync('taskkill', ['/pid', String(pid), '/T', '/F'], { stdio: 'ignore' });
  } else {
    try { process.kill(pid, 'SIGKILL'); } catch { /* 已退出 */ }
  }
}

function freePort(start = 8801) {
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

async function startDev(persist, vars) {
  const port = await freePort();
  const args = ['dev', '--ip', '127.0.0.1', '--port', String(port), '--persist-to', persist,
    '--test-scheduled', '--log-level', 'warn'];
  for (const [key, value] of Object.entries(vars || {})) args.push('--var', key + ':' + value);

  const child = spawn(process.execPath, [WRANGLER, ...args], {
    cwd: WORKER, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true
  });
  const log = [];
  child.stdout.on('data', chunk => log.push(String(chunk)));
  child.stderr.on('data', chunk => log.push(String(chunk)));

  const dev = {
    base: 'http://127.0.0.1:' + port,
    log,
    stop: async () => {
      killTree(child.pid);
      await new Promise(resolve => {
        if (child.exitCode !== null) return resolve();
        child.once('close', resolve);
        setTimeout(resolve, 4000);
      });
    }
  };

  const ready = await waitReady(dev.base);
  if (!ready) {
    console.log(log.slice(-12).join(''));
    await dev.stop();
    throw new Error('wrangler dev 未就绪');
  }
  return dev;
}

async function waitReady(base) {
  for (let i = 0; i < 120; i += 1) {
    try {
      await fetch(base + '/v1/shares/AAAAAA', { method: 'GET' });
      return true;
    } catch { /* 未就绪 */ }
    await sleep(500);
  }
  return false;
}

/* ---------- HTTP 工具 ---------- */

async function call(base, method, pathname, options = {}) {
  const headers = { ...(options.headers || {}) };
  let body = options.body;
  if (body !== undefined && typeof body !== 'string') {
    body = JSON.stringify(body);
    headers['content-type'] = headers['content-type'] || 'application/json';
  }
  const response = await fetch(base + pathname, { method, headers, body });
  const text = await response.text();
  let json = null;
  try { json = JSON.parse(text); } catch { /* 非 JSON */ }
  return { status: response.status, json, text, headers: response.headers };
}

const ip = value => ({ 'cf-connecting-ip': value });

/* ---------- 主流程 ---------- */

const persist = fs.mkdtempSync(path.join(os.tmpdir(), 'wwaxis-share-'));
const payload = makeSharePayload();
let dev = null;

try {
  section('D1 迁移（本地）');
  const migrate = await runWrangler(['d1', 'migrations', 'apply', 'wwaxis-share', '--local', '--persist-to', persist]);
  check('迁移执行成功', migrate.code === 0, migrate.out.slice(-400));
  const again = await runWrangler(['d1', 'migrations', 'apply', 'wwaxis-share', '--local', '--persist-to', persist]);
  check('迁移可重复执行', again.code === 0);

  section('真实写读 / 信封 / 校验（本地 runtime）');
  dev = await startDev(persist, { CREATE_LIMIT: '1000', GET_LIMIT: '1000' });
  const created = await call(dev.base, 'POST', '/v1/shares', { body: { schema: 1, payload } });
  check('创建 201', created.status === 201, created.text.slice(0, 200));
  const createdCode = created.json && created.json.code;
  check('返回 schema 与六位码', created.json && created.json.schema === 1 &&
    /^[A-HJ-NP-Z2-9]{6}$/.test(createdCode || ''), created.text.slice(0, 200));
  check('no-store', created.headers.get('cache-control') === 'no-store');
  const ttl = Date.parse(created.json.expiresAt) - Date.now();
  check('有效期约 30 天', Math.abs(ttl - 30 * 86400000) < 300000, String(ttl));

  const fetched = await call(dev.base, 'GET', '/v1/shares/' + createdCode.toLowerCase());
  check('查询编码大小写不敏感', fetched.status === 200, fetched.text.slice(0, 120));
  check('负载逐字节一致', fetched.json.payload === payload);
  check('查询也 no-store', fetched.headers.get('cache-control') === 'no-store');

  const badCode = await call(dev.base, 'GET', '/v1/shares/ZZZZZZ');
  check('未知码 404 NOT_FOUND', badCode.status === 404 && badCode.json.error === 'NOT_FOUND');
  const badBody = await call(dev.base, 'POST', '/v1/shares', { body: { schema: 1, payload: 'not-base64!!' } });
  check('非法负载 400 INVALID', badBody.status === 400 && badBody.json.error === 'INVALID');
  const extraKey = await call(dev.base, 'POST', '/v1/shares',
    { body: { schema: 1, payload, target: 'x' } });
  check('信封夹带字段 400', extraKey.status === 400);
  const wrongType = await call(dev.base, 'POST', '/v1/shares',
    { body: JSON.stringify({ schema: 1, payload }), headers: { 'content-type': 'text/plain' } });
  check('非 JSON 媒体类型 400', wrongType.status === 400);
  const tooBig = await call(dev.base, 'POST', '/v1/shares',
    { body: 'x'.repeat(130 * 1024), headers: { 'content-type': 'application/json' } });
  check('超过 128 KiB 413 TOO_LARGE', tooBig.status === 413 && tooBig.json.error === 'TOO_LARGE',
    tooBig.status + ' ' + tooBig.text.slice(0, 80));

  // 分块上传且不声明 Content-Length，验证按实际读取字节截断
  const stream = new ReadableStream({
    start(controller) {
      controller.enqueue(new TextEncoder().encode('{"schema":1,"payload":"' + 'A'.repeat(130 * 1024)));
      controller.close();
    }
  });
  const streamed = await fetch(dev.base + '/v1/shares', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: stream,
    duplex: 'half'
  });
  check('流式请求同样按字节 413', streamed.status === 413, String(streamed.status));
  const unknownPath = await call(dev.base, 'GET', '/v1/list');
  check('未知路径 404', unknownPath.status === 404);
  const put = await call(dev.base, 'PUT', '/v1/shares/ABC234');
  check('不支持的方法 404', put.status === 404);

  section('并发创建');
  const burst = await Promise.all(Array.from({ length: 24 }, (_, i) => call(dev.base, 'POST', '/v1/shares',
    { body: { schema: 1, payload }, headers: ip('198.51.100.' + (i + 10)) })));
  const burstCodes = burst.map(item => item.json && item.json.code);
  check('并发 24 次全部 201', burst.every(item => item.status === 201),
    burst.map(item => item.status).join(','));
  check('并发返回码互不重复', new Set(burstCodes).size === 24);

  await dev.stop();
  dev = null;

  section('重启后仍可读');
  dev = await startDev(persist, { CREATE_LIMIT: '1000', GET_LIMIT: '1000' });
  const afterRestart = await call(dev.base, 'GET', '/v1/shares/' + createdCode);
  check('重启后同一码可读且内容一致', afterRestart.status === 200 && afterRestart.json.payload === payload);
  await dev.stop();
  dev = null;

  section('到期边界 / 占位保留 / 定时清理');
  const now = Date.now();
  const insertRows = [
    "INSERT INTO shares (code,payload,created_at,expires_at) VALUES ('ZZZZZ2','" + payload + "'," +
      (now - 130 * 86400000) + ',' + (now - 100 * 86400000) + ')',
    "INSERT INTO shares (code,payload,created_at,expires_at) VALUES ('ZZZZZ3','" + payload + "'," +
      (now - 40 * 86400000) + ',' + (now - 86400000) + ')'
  ];
  const seeded = await runWrangler(['d1', 'execute', 'wwaxis-share', '--local', '--persist-to', persist,
    '--yes', '--command', insertRows.join(';')]);
  check('写入过期样本', seeded.code === 0, seeded.out.slice(-300));

  dev = await startDev(persist, { CREATE_LIMIT: '1000', GET_LIMIT: '1000' });
  const expired = await call(dev.base, 'GET', '/v1/shares/ZZZZZ3');
  check('过期码读时立即 404', expired.status === 404);
  const scheduled = await fetch(dev.base + '/__scheduled?cron=' + encodeURIComponent('*/15 * * * *'));
  check('定时任务可触发', scheduled.status < 400, String(scheduled.status));
  await sleep(600);
  await dev.stop();
  dev = null;

  const rows = await runWrangler(['d1', 'execute', 'wwaxis-share', '--local', '--persist-to', persist,
    '--yes', '--json', '--command', 'SELECT code, length(payload) AS size FROM shares ORDER BY code']);
  const records = JSON.parse(rows.out.slice(rows.out.indexOf('[')))[0].results;
  const codes = records.map(row => row.code);
  check('过期占位清空正文，未过期正文保留', records.some(r => r.code === 'ZZZZZ3' && r.size === 0) && records.some(r => r.code === createdCode && r.size > 0));
  check('超过保留期（90 天）的旧码被删除', !codes.includes('ZZZZZ2'), JSON.stringify(codes));
  check('保留期内的过期码仍占位（防复用）', codes.includes('ZZZZZ3'), JSON.stringify(codes));
  check('常规创建记录仍在', codes.includes(createdCode));

  section('限频（可调整参数）');
  dev = await startDev(persist, { CREATE_LIMIT: '3', GET_LIMIT: '5', WINDOW_SEC: '60' });
  const limitIp = ip('192.0.2.55');
  const statuses = [];
  for (let i = 0; i < 4; i += 1) {
    const res = await call(dev.base, 'POST', '/v1/shares', { body: { schema: 1, payload }, headers: limitIp });
    statuses.push(res.status);
    if (res.status === 429) {
      const retry = Number(res.headers.get('retry-after'));
      check('429 带 Retry-After（1–60 秒）', retry >= 1 && retry <= 60, String(retry));
    }
  }
  check('创建第 4 次被限频', statuses.join(',') === '201,201,201,429', statuses.join(','));

  const other = await call(dev.base, 'POST', '/v1/shares', { body: { schema: 1, payload }, headers: ip('192.0.2.56') });
  check('其他来源不受影响', other.status === 201);

  const getStatuses = [];
  const getIp = ip('192.0.2.77');
  for (let i = 0; i < 6; i += 1) {
    const res = await call(dev.base, 'GET', '/v1/shares/ABCDEF', { headers: getIp });
    getStatuses.push(res.status);
  }
  check('连续无效查询在第 6 次被限速', getStatuses.join(',') === '404,404,404,404,404,429', getStatuses.join(','));

  await dev.stop();
  dev = null;

  const limitRows = await runWrangler(['d1', 'execute', 'wwaxis-share', '--local', '--persist-to', persist,
    '--yes', '--json', '--command', 'SELECT key FROM rate_limits']);
  let keys = [];
  try { keys = JSON.parse(limitRows.out.slice(limitRows.out.indexOf('[')))[0].results.map(row => row.key); } catch { /* 解析失败 */ }
  check('数据库里没有原始 IP', keys.every(key => !/\d+\.\d+\.\d+\.\d+/.test(key)), JSON.stringify(keys.slice(0, 3)));
  check('限频键为「桶:哈希」', keys.length > 0 && keys.every(key => /^(create|get):[0-9a-f]{32}$/.test(key)),
    JSON.stringify(keys.slice(0, 3)));
} catch (err) {
  failures.push('异常中断: ' + err.message);
  console.log('  ✗ 异常中断: ' + err.message);
} finally {
  if (dev) await dev.stop();
}

console.log('\n' + '-'.repeat(48));
console.log('S2 集成测试: ' + (pass + failures.length) + ' 项 · 通过 ' + pass + ' · 失败 ' + failures.length);
console.log('本地持久化目录: ' + persist);
if (failures.length) {
  console.log('失败: ' + failures.join(' | '));
  process.exit(1);
}
