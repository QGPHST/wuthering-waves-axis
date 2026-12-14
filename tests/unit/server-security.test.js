#!/usr/bin/env node
/* ============================================================
 * 后端安全边界单测 · server/server.js
 *
 * 覆盖:
 *   - 只允许本机回环 Host（阻止 DNS rebinding）
 *   - 只允许同机 Origin / file:// 的 null Origin
 *   - CSP / nosniff / frame-ancestors 等安全响应头
 * 运行: node tests/unit/server-security.test.js
 * ============================================================ */

'use strict';

const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');

const ROOT = path.resolve(__dirname, '..', '..');
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'wwaxis-server-security-'));

process.env.WW_AXIS_DATA_DIR = path.join(TMP, 'data');

const { createAppServer } = require(path.join(ROOT, 'server', 'server.js'));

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

function request(port, opts = {}) {
  return new Promise((resolve, reject) => {
    const headers = Object.assign({}, opts.headers || {});
    if (opts.host) headers.Host = opts.host;
    if (opts.origin) headers.Origin = opts.origin;

    const req = http.request({
      host: '127.0.0.1',
      port,
      path: opts.path || '/',
      method: opts.method || 'GET',
      headers
    }, res => {
      let body = '';
      res.setEncoding('utf8');
      res.on('data', chunk => { body += chunk; });
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body }));
    });
    req.on('error', reject);
    if (opts.body) req.write(opts.body);
    req.end();
  });
}

async function main() {
  const backend = await createAppServer({ port: 0 });
  const port = backend.port;

  try {
    console.log('\nHost 校验');

    const health = await request(port, { path: '/api/health' });
    check('本机 Host 可访问健康检查', health.status === 200, 'status=' + health.status);

    const badHost = await request(port, {
      path: '/api/health',
      host: 'evil.example:' + port
    });
    check('非回环 Host 被拒绝', badHost.status === 403, 'status=' + badHost.status);

    const wrongPort = await request(port, {
      path: '/api/health',
      host: '127.0.0.1:' + (port + 1)
    });
    check('Host 端口不匹配被拒绝', wrongPort.status === 403, 'status=' + wrongPort.status);

    console.log('\nOrigin 校验');

    const badOrigin = await request(port, {
      path: '/api/health',
      origin: 'https://evil.example'
    });
    check('跨站 Origin 被拒绝', badOrigin.status === 403, 'status=' + badOrigin.status);

    const localOrigin = await request(port, {
      path: '/api/health',
      origin: 'http://localhost:5173'
    });
    check('本机其它端口 Origin 放行', localOrigin.status === 200, 'status=' + localOrigin.status);
    check('放行时回显 ACAO',
      localOrigin.headers['access-control-allow-origin'] === 'http://localhost:5173',
      String(localOrigin.headers['access-control-allow-origin']));

    const nullOrigin = await request(port, {
      path: '/api/health',
      origin: 'null'
    });
    check('file:// 的 null Origin 放行', nullOrigin.status === 200, 'status=' + nullOrigin.status);

    const preflight = await request(port, {
      path: '/api/axes',
      method: 'OPTIONS',
      origin: 'http://127.0.0.1:5173'
    });
    check('允许的预检返回 204', preflight.status === 204, 'status=' + preflight.status);
    check('预检带 ACAO',
      preflight.headers['access-control-allow-origin'] === 'http://127.0.0.1:5173',
      String(preflight.headers['access-control-allow-origin']));

    const badPreflight = await request(port, {
      path: '/api/axes',
      method: 'OPTIONS',
      origin: 'https://evil.example'
    });
    check('跨站预检被拒绝', badPreflight.status === 403, 'status=' + badPreflight.status);

    console.log('\n安全响应头');

    const page = await request(port, { path: '/' });
    check('首页可访问', page.status === 200, 'status=' + page.status);
    check('CSP 禁止内联脚本',
      /script-src 'self'/.test(page.headers['content-security-policy'] || ''),
      page.headers['content-security-policy']);
    check('CSP 禁止被嵌入',
      /frame-ancestors 'none'/.test(page.headers['content-security-policy'] || ''),
      page.headers['content-security-policy']);
    check('nosniff 已启用',
      page.headers['x-content-type-options'] === 'nosniff',
      page.headers['x-content-type-options']);
    check('X-Frame-Options DENY',
      page.headers['x-frame-options'] === 'DENY',
      page.headers['x-frame-options']);
  } finally {
    try { backend.server.close(); } catch {}
    try { fs.rmSync(TMP, { recursive: true, force: true }); } catch {}
  }

  console.log('\n' + '-'.repeat(56));
  console.log(`后端安全单测: ${pass + fail} 项 · 通过 ${pass} · 失败 ${fail}`);
  console.log('-'.repeat(56));
  process.exit(fail ? 1 : 0);
}

main().catch(err => {
  console.error('测试异常:', err);
  process.exit(1);
});
