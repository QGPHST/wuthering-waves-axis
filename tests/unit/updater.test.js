#!/usr/bin/env node
/* ============================================================
 * 纯逻辑单测 · desktop/updater.js
 *
 * 覆盖: 版本号归一化 / 比较 / 下载地址过滤 /
 *       本地 HTTP 清单检查（有更新 / 无更新 / 404 / 非法 JSON / 重定向）
 * 运行: node tests/unit/updater.test.js
 * ============================================================ */

'use strict';

const http = require('http');
const path = require('path');

const Updater = require(path.resolve(__dirname, '..', '..', 'desktop', 'updater.js'));

/* ---------- 迷你断言 ---------- */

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

/* ---------- 1. 版本号归一化 ---------- */

section('1. normalizeVersion');

eq('去掉 v 前缀', Updater.normalizeVersion('v1.0.1'), '1.0.1');
eq('去掉 -beta 后缀', Updater.normalizeVersion('1.0.0-beta'), '1.0.0');
eq('去掉 +build 后缀', Updater.normalizeVersion('1.0.0+build.7'), '1.0.0');
eq('去空格', Updater.normalizeVersion('  1.2.3  '), '1.2.3');
eq('null → 空串', Updater.normalizeVersion(null), '');
eq('undefined → 空串', Updater.normalizeVersion(undefined), '');

section('2. parseVersion');

eq('三段版本', Updater.parseVersion('1.2.3'), [1, 2, 3]);
eq('单段版本', Updater.parseVersion('7'), [7]);
check('非数字返回 null', Updater.parseVersion('abc') === null);
check('空串返回 null', Updater.parseVersion('') === null);
check('带字母段返回 null', Updater.parseVersion('1.0.x') === null);

section('3. compareVersions');

eq('1.0.1 > 1.0.0', Updater.compareVersions('1.0.1', '1.0.0'), 1);
eq('1.0.0 < 1.0.1', Updater.compareVersions('1.0.0', '1.0.1'), -1);
eq('1.0 等于 1.0.0', Updater.compareVersions('1.0', '1.0.0'), 0);
eq('v 前缀忽略', Updater.compareVersions('v1.2.0', '1.2.0'), 0);
eq('2.0 > 1.9.9', Updater.compareVersions('2.0', '1.9.9'), 1);
eq('1.10 > 1.9（数字比较）', Updater.compareVersions('1.10', '1.9'), 1);
eq('非法版本视为相等', Updater.compareVersions('abc', '1.0.0'), 0);

/* ---------- 2. 下载地址过滤 ---------- */

section('4. sanitizeUrl');

eq('https 通过', Updater.sanitizeUrl('https://example.com/a.exe'),
  'https://example.com/a.exe');
eq('公网 http 被拒绝', Updater.sanitizeUrl('http://example.com/a.exe'), '');
eq('本机 http 回环放行', Updater.sanitizeUrl('http://127.0.0.1:8080/a.exe'),
  'http://127.0.0.1:8080/a.exe');
eq('localhost http 放行', Updater.sanitizeUrl('http://localhost:8080/a.exe'),
  'http://localhost:8080/a.exe');
eq('带凭据链接被拒绝', Updater.sanitizeUrl('https://user:pass@example.com/a.exe'), '');
eq('去掉首尾空格', Updater.sanitizeUrl('  https://example.com/x  '),
  'https://example.com/x');
eq('拒绝 ftp', Updater.sanitizeUrl('ftp://example.com/a.exe'), '');
eq('拒绝 javascript', Updater.sanitizeUrl('javascript:alert(1)'), '');
eq('拒绝 file', Updater.sanitizeUrl('file:///C:/a.exe'), '');
eq('空串', Updater.sanitizeUrl(''), '');
eq('null', Updater.sanitizeUrl(null), '');
eq('纯文本', Updater.sanitizeUrl('not a url'), '');

/* ---------- 3. 本地清单服务 ---------- */

function startServer() {
  const json = (res, body) => {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(body));
  };

  const server = http.createServer((req, res) => {
    switch (req.url) {
      case '/manifest-new.json':
        return json(res, {
          version: '1.0.1',
          url: 'https://example.com/WWAxis-1.0.1-setup.exe',
          notes: '修复若干问题'
        });
      case '/manifest-same.json':
        return json(res, { version: '1.0.0', url: 'https://example.com/same.exe' });
      case '/manifest-old.json':
        return json(res, { version: '0.9.9' });
      case '/manifest-v-prefix.json':
        return json(res, { version: 'v1.2.0' });
      case '/manifest-bad-version.json':
        return json(res, { version: 'not-a-version' });
      case '/manifest-no-version.json':
        return json(res, { url: 'https://example.com/a.exe' });
      case '/manifest-bad-url.json':
        return json(res, { version: '2.0.0', url: 'javascript:alert(1)' });
      case '/manifest-long-notes.json':
        return json(res, { version: '2.0.0', notes: 'x'.repeat(900) });
      case '/redirect.json':
        res.writeHead(302, { Location: '/manifest-new.json' });
        return res.end();
      case '/redirect-loop.json':
        res.writeHead(302, { Location: '/redirect-loop.json' });
        return res.end();
      case '/invalid.json':
        res.writeHead(200, { 'Content-Type': 'application/json' });
        return res.end('this is not json');
      default:
        res.writeHead(404, { 'Content-Type': 'text/plain' });
        return res.end('not found');
    }
  });

  return new Promise(resolve => {
    server.listen(0, '127.0.0.1', () => resolve(server));
  });
}

async function main() {
  const server = await startServer();
  const base = 'http://127.0.0.1:' + server.address().port;

  section('5. checkForUpdate · 正常场景');

  const newer = await Updater.checkForUpdate({
    manifestUrl: base + '/manifest-new.json',
    currentVersion: '1.0.0'
  });
  check('发现新版本 ok', newer.ok === true, JSON.stringify(newer));
  eq('current 归一化', newer.current, '1.0.0');
  eq('latest 归一化', newer.latest, '1.0.1');
  eq('hasUpdate = true', newer.hasUpdate, true);
  eq('下载地址保留', newer.url, 'https://example.com/WWAxis-1.0.1-setup.exe');
  eq('更新说明保留', newer.notes, '修复若干问题');
  eq('manifestUrl 回填', newer.manifestUrl, base + '/manifest-new.json');

  const same = await Updater.checkForUpdate({
    manifestUrl: base + '/manifest-same.json',
    currentVersion: '1.0.0'
  });
  eq('同版本 hasUpdate = false', same.hasUpdate, false);

  const older = await Updater.checkForUpdate({
    manifestUrl: base + '/manifest-old.json',
    currentVersion: '1.0.0'
  });
  eq('旧版本 hasUpdate = false', older.hasUpdate, false);
  eq('旧清单无 url 时为空串', older.url, '');

  const prefixed = await Updater.checkForUpdate({
    manifestUrl: base + '/manifest-v-prefix.json',
    currentVersion: '1.1.9'
  });
  eq('清单 version 带 v 前缀可识别', prefixed.latest, '1.2.0');
  eq('v 前缀版本可比较', prefixed.hasUpdate, true);

  section('6. checkForUpdate · 地址与格式防护');

  const badUrl = await Updater.checkForUpdate({
    manifestUrl: base + '/manifest-bad-url.json',
    currentVersion: '1.0.0'
  });
  eq('清单内非 http 下载地址被丢弃', badUrl.url, '');
  eq('丢弃下载地址仍提示新版本', badUrl.hasUpdate, true);

  const longNotes = await Updater.checkForUpdate({
    manifestUrl: base + '/manifest-long-notes.json',
    currentVersion: '1.0.0'
  });
  eq('更新说明截断到 500 字', longNotes.notes.length, 500);

  const noVersion = await Updater.checkForUpdate({
    manifestUrl: base + '/manifest-no-version.json',
    currentVersion: '1.0.0'
  });
  eq('缺少 version 时 ok = false', noVersion.ok, false);
  eq('缺少 version 的提示文案', noVersion.error,
    '更新清单的 version 不是合法版本号（应为 1.0.1 这样的 1–4 段数字）');

  const badVersion = await Updater.checkForUpdate({
    manifestUrl: base + '/manifest-bad-version.json',
    currentVersion: '1.0.0'
  });
  eq('非法 version 时 ok = false', badVersion.ok, false);

  // 版本号语义化校验（1.0.1 加固：限制段数与段长，避免超长数字影响比较）
  eq('每段最多 6 位，超长判非法', Updater.parseVersion('1.9999999'), null);
  eq('最多 4 段，第 5 段判非法', Updater.parseVersion('1.2.3.4.5'), null);
  eq('4 段版本可解析', Updater.parseVersion('1.2.3.4').length, 4);
  eq('v 前缀被忽略', Updater.parseVersion('v1.0.1').join('.'), '1.0.1');
  eq('+build 后缀只取主版本', Updater.parseVersion('1.0.1+build.5').join('.'), '1.0.1');
  eq('超长字符串截断后仍判非法', Updater.parseVersion('9'.repeat(64)), null);
  eq('空串判非法', Updater.parseVersion(''), null);
  eq('纯字母判非法', Updater.parseVersion('latest'), null);

  const emptyUrl = await Updater.checkForUpdate({
    manifestUrl: '',
    currentVersion: '1.0.0'
  });
  eq('未配置清单地址 ok = false', emptyUrl.ok, false);
  eq('未配置清单地址的提示文案', emptyUrl.error, '未配置更新清单地址');

  const ftp = await Updater.checkForUpdate({
    manifestUrl: 'ftp://example.com/update.json',
    currentVersion: '1.0.0'
  });
  eq('非 http 清单地址被拒绝', ftp.ok, false);

  section('7. checkForUpdate · 重定向与错误');

  const redirected = await Updater.checkForUpdate({
    manifestUrl: base + '/redirect.json',
    currentVersion: '1.0.0'
  });
  eq('跟随 302 重定向', redirected.ok, true);
  eq('重定向后读到新版本', redirected.latest, '1.0.1');

  const loop = await Updater.checkForUpdate({
    manifestUrl: base + '/redirect-loop.json',
    currentVersion: '1.0.0'
  });
  eq('重定向次数超限 ok = false', loop.ok, false);

  const notFound = await Updater.checkForUpdate({
    manifestUrl: base + '/missing.json',
    currentVersion: '1.0.0'
  });
  eq('404 时 ok = false', notFound.ok, false);
  eq('404 错误信息', notFound.error, 'HTTP 404');

  const invalid = await Updater.checkForUpdate({
    manifestUrl: base + '/invalid.json',
    currentVersion: '1.0.0'
  });
  eq('非法 JSON 时 ok = false', invalid.ok, false);
  eq('非法 JSON 错误信息', invalid.error, '更新清单不是合法 JSON');

  const offline = await Updater.checkForUpdate({
    manifestUrl: 'http://127.0.0.1:1/update.json',
    currentVersion: '1.0.0'
  });
  eq('连接失败时 ok = false', offline.ok, false);

  await new Promise(resolve => server.close(resolve));

  /* ---------- 汇总 ---------- */

  console.log('\n' + '-'.repeat(48));
  console.log('updater 单测: ' + pass + ' 通过 / ' + fail + ' 失败');
  if (fail) {
    console.log('失败项: ' + failures.join('、'));
    process.exit(1);
  }
}

main().catch(err => {
  console.error('\n✗ 测试异常中止:', err);
  process.exit(1);
});
