#!/usr/bin/env node
/* ============================================================
 * 纯逻辑单测 · js/api.js 后端健康检查
 *
 * 覆盖: file:// 直接离线 / 探测失败后可以重新恢复 /
 *       并发调用只发一次请求 / 请求结束后释放去重标记
 *
 * 运行: node tests/unit/api.test.js
 * ============================================================ */

'use strict';

const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.resolve(__dirname, '..', '..');
const SOURCE = fs.readFileSync(path.join(ROOT, 'js', 'api.js'), 'utf8');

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

/* ---------- 载入被测模块 ---------- */

class FakeAbortController {
  constructor() { this.signal = {}; }
  abort() {}
}

const sandbox = {
  console: { log() {}, warn() {} },
  location: { protocol: 'http:' },
  AbortController: FakeAbortController,
  fetch: () => Promise.reject(new Error('not ready')),
  setTimeout,
  clearTimeout
};
vm.createContext(sandbox);
vm.runInContext(SOURCE + '\n;globalThis.__Api = Api;', sandbox, {
  filename: 'js/api.js'
});
const Api = sandbox.__Api;

if (!Api) {
  console.error('无法载入 Api');
  process.exit(1);
}

/* ---------- 入口 ---------- */

(async function main() {

  section('file:// 打开');

  sandbox.location.protocol = 'file:';
  eq('file:// 直接判定离线', await Api.check(), false);
  eq('file:// 状态为离线', Api.getStatus(), 'offline');
  eq('file:// 不算在线', Api.isOnline(), false);
  sandbox.location.protocol = 'http:';

  section('失败后可以自动恢复');

  let calls = 0;
  sandbox.fetch = () => {
    calls += 1;
    if (calls === 1) return Promise.reject(new Error('down'));
    return Promise.resolve({ ok: true, json: () => Promise.resolve({ ok: true }) });
  };

  eq('后端未启动时探测失败', await Api.check(), false);
  eq('失败后状态为离线', Api.getStatus(), 'offline');
  eq('后端启动后再次探测成功', await Api.check(), true);
  eq('恢复后状态在线', Api.getStatus(), 'online');
  eq('失败结果不会被永久缓存', calls, 2);

  section('并发去重');

  let release = null;
  let inflight = 0;
  sandbox.fetch = () => {
    inflight += 1;
    return new Promise(resolve => {
      release = () => resolve({ ok: true, json: () => Promise.resolve({}) });
    });
  };

  const first = Api.check(true);
  const second = Api.check();
  check('并发调用共用同一个探测请求', first === second);
  release();
  await first;
  eq('并发只发一次请求', inflight, 1);

  const third = Api.check();
  check('上一次结束后再调用会重新探测', third !== first);
  release();
  await third;
  eq('请求结束后重新计数', inflight, 2);

  section('汇总');

  console.log('\n' + '-'.repeat(56));
  console.log('api 单测: ' + (pass + fail) + ' 项 · 通过 ' + pass + ' · 失败 ' + fail);
  if (fail) {
    console.log('失败项:');
    failures.forEach(name => console.log('  - ' + name));
    console.log('-'.repeat(56));
    process.exitCode = 1;
  } else {
    console.log('全部通过');
    console.log('-'.repeat(56));
  }
})();
