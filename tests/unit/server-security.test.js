#!/usr/bin/env node
/* ============================================================
 * 后端安全边界单测 · server/server.js
 *
 * 覆盖:
 *   - 只允许本机回环 Host（阻止 DNS rebinding）
 *   - 只允许同源（同 host + 同端口）Origin；null Origin 拒绝
 *   - 静态文件白名单 / 非法 URL 不崩溃 / v4 字段持久化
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
      origin: 'http://127.0.0.1:' + port
    });
    check('同源 Origin 放行', localOrigin.status === 200, 'status=' + localOrigin.status);
    check('放行时回显 ACAO',
      localOrigin.headers['access-control-allow-origin'] === 'http://127.0.0.1:' + port,
      String(localOrigin.headers['access-control-allow-origin']));

    const otherPortOrigin = await request(port, {
      path: '/api/health',
      origin: 'http://127.0.0.1:' + (port + 1)
    });
    check('本机其它端口 Origin 被拒绝', otherPortOrigin.status === 403, 'status=' + otherPortOrigin.status);

    const nullOrigin = await request(port, {
      path: '/api/health',
      origin: 'null'
    });
    check('null Origin 被拒绝', nullOrigin.status === 403, 'status=' + nullOrigin.status);

    const preflight = await request(port, {
      path: '/api/axes',
      method: 'OPTIONS',
      origin: 'http://127.0.0.1:' + port
    });
    check('允许的预检返回 204', preflight.status === 204, 'status=' + preflight.status);
    check('预检带 ACAO',
      preflight.headers['access-control-allow-origin'] === 'http://127.0.0.1:' + port,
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

    console.log('\n静态文件白名单与健壮性');

    const store = await request(port, { path: '/server/data/store.json' });
    check('store.json 不可访问', store.status === 403, 'status=' + store.status);
    const gitConfig = await request(port, { path: '/.git/config' });
    check('.git 不可访问', gitConfig.status === 403, 'status=' + gitConfig.status);
    const traversal = await request(port, { path: '/js/..%2fserver/server.js' });
    check('编码路径穿越被拒绝', traversal.status === 403 || traversal.status === 400, 'status=' + traversal.status);
    const jsFile = await request(port, { path: '/js/main.js' });
    check('白名单 js 可访问', jsFile.status === 200, 'status=' + jsFile.status);
    const malformed = await request(port, { path: '/%E0%A4%A' });
    check('非法 URL 返回 400', malformed.status === 400, 'status=' + malformed.status);

    for (const file of ['index.html', 'guide.css', 'guide.js']) {
      const page = await request(port, { path: '/guide/' + file });
      check('离线文档静态服务 ' + file, page.status === 200 && page.body.length > 100);
    }

    console.log('\n版本与 v4 分享字段');

    const pkgVersion = require(path.join(ROOT, 'package.json')).version;
    const healthBody = JSON.parse(health.body);
    check('health 版本与 package 一致', healthBody.version === pkgVersion,
      healthBody.version + ' != ' + pkgVersion);

    const postBody = JSON.stringify({
      iconStyle: 'action',
      name: 'v4-test',
      team: ['zani', 'sanhua', 'shorekeeper'],
      startupSteps: [],
      loopSteps: [{ type: 'skill', charId: 'zani', action: 'normal', variant: 'enhanced-normal1' }],
      settings: { timeoutSec: 5 },
      variables: { s: 3 },
      conditions: [{ name: 'c', var: 's', op: 'eq', value: 3 }],
      loopCount: 4
    });
    const shareRes = await request(port, {
      path: '/api/shares',
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: postBody
    });
    check('v4 分享创建成功', shareRes.status === 200, 'status=' + shareRes.status + ' body=' + shareRes.body);
    if (shareRes.status === 200) {
      const share = JSON.parse(shareRes.body);
      check('分享码为 6 位大写字母数字', /^[A-Z0-9]{6}$/.test(share.code || ''), String(share.code));
      const got = await request(port, { path: '/api/shares/' + share.code });
      const data = JSON.parse(got.body).data || {};
      check('六位分享码保留形态', data.loopSteps?.[0]?.variant === 'enhanced-normal1', got.body);
      check('六位分享码保留图标风格', data.iconStyle === 'action', got.body);
      check('分享保留 v4 字段',
        JSON.stringify(data.variables) === JSON.stringify({ s: 3 }) &&
        Array.isArray(data.conditions) && data.conditions.length === 1 &&
        data.loopCount === 4,
        got.body);
      check('分享保留 loop 标记', data.loop === true, String(data.loop));
    }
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
