#!/usr/bin/env node
/* ============================================================
 * 纯逻辑单测 · 更新 IPC 接线与旧接口约束（U1 / U3）
 *
 * 用假 electron / Settings / AutoUpdate 验证:
 *   - 新通道注册、快照读取、操作参数不接收 URL
 *   - prepareInstall / onUpdateInstallError 注入
 *   - 旧 checkUpdate / openUpdateUrl 不能绕过官方源
 * 运行: node tests/unit/update-engine-ipc.test.js
 * ============================================================ */

'use strict';

const fs = require('fs');
const path = require('path');
const Module = require('module');

const ROOT = path.resolve(__dirname, '..', '..');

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

const opened = [];
const fakeElectron = {
  app: { getVersion: () => '1.1.0' },
  shell: {
    openExternal: async url => {
      opened.push(url);
      if (url.includes('fail-open')) throw new Error('shell failed');
    }
  }
};

const settingsData = {
  app: { language: 'zh', iconStyle: 'game', gpuMode: 'auto' },
  theme: {},
  overlay: {},
  keymap: {},
  play: {},
  update: {
    autoEnabled: false,
    lastCheckAt: 123,
    manifestUrl: 'https://legacy.example/update.json'
  }
};

const fakeSettings = {
  get() {
    return JSON.parse(JSON.stringify(settingsData));
  },
  patch(partial) {
    if (partial && partial.app) Object.assign(settingsData.app, partial.app);
    if (partial && partial.update) Object.assign(settingsData.update, partial.update);
    return JSON.parse(JSON.stringify(settingsData));
  }
};

const snapshotBase = {
  available: true,
  enabled: false,
  packaged: true,
  version: '1.1.0',
  mode: 'installed',
  state: 'idle',
  lastCheckAt: 123,
  info: null,
  progress: null,
  error: null,
  errorCode: null,
  canInstall: false
};

const auto = {
  snapshot: Object.assign({}, snapshotBase),
  calls: [],
  initOptions: null,
  checkResult: { ok: true },
  nextSnapshotAfterCheck: null,
  startupResult: { ok: true },
  downloadResult: { ok: true },
  cancelResult: { ok: true },
  installResult: { ok: true },
  openResult: { ok: true }
};

const fakeAutoUpdate = {
  init(options) {
    auto.calls.push(['init', options]);
    auto.initOptions = options;
  },
  getSnapshot() {
    return JSON.parse(JSON.stringify(auto.snapshot));
  },
  status() {
    return JSON.parse(JSON.stringify(auto.snapshot));
  },
  configure(patch) {
    auto.calls.push(['configure', patch]);
    if (patch && typeof patch.autoEnabled === 'boolean') {
      auto.snapshot.enabled = patch.autoEnabled;
      settingsData.update.autoEnabled = patch.autoEnabled;
    }
    return Object.assign({ ok: true }, JSON.parse(JSON.stringify(auto.snapshot)));
  },
  check() {
    auto.calls.push(['check']);
    if (auto.nextSnapshotAfterCheck) {
      auto.snapshot = Object.assign({}, auto.snapshot, auto.nextSnapshotAfterCheck);
      auto.nextSnapshotAfterCheck = null;
    }
    return Promise.resolve(auto.checkResult);
  },
  startupCheck() {
    auto.calls.push(['startupCheck']);
    return Promise.resolve(auto.startupResult);
  },
  download() {
    auto.calls.push(['download']);
    return Promise.resolve(auto.downloadResult);
  },
  cancel() {
    auto.calls.push(['cancel']);
    return auto.cancelResult;
  },
  install() {
    auto.calls.push(['install']);
    return Promise.resolve(auto.installResult);
  },
  openOfficial(kind) {
    auto.calls.push(['openOfficial', kind]);
    return Promise.resolve(auto.openResult);
  }
};

const originalLoad = Module._load;
Module._load = function (request, parent) {
  if (request === 'electron') return fakeElectron;
  const fromUpdateIpc = parent && typeof parent.filename === 'string' &&
    parent.filename.replace(/\\/g, '/').endsWith('desktop/ipc/update-ipc.js');
  if (fromUpdateIpc && request === '../settings') return fakeSettings;
  if (fromUpdateIpc && request === '../auto-update') return fakeAutoUpdate;
  return originalLoad.apply(this, arguments);
};

const registerUpdateIpc = require(path.join(ROOT, 'desktop', 'ipc', 'update-ipc.js'));
Module._load = originalLoad;

const handlers = {};
const ipcMain = {
  handle(channel, listener) {
    handlers[channel] = listener;
  }
};
let mainWindow = null;
const sent = [];
const prepareInstall = async payload => ({ ok: true, payload });
const onUpdateInstallError = () => {};
const ctx = {
  ipcMain: ipcMain,
  Windows: { getMainWindow: () => mainWindow },
  sendToOverlay: () => {},
  prepareInstall: prepareInstall,
  onUpdateInstallError: onUpdateInstallError,
  tray: { refreshMenu: () => {} }
};
const api = registerUpdateIpc(ctx);

const OFFICIAL = 'https://github.com/QGPHST/wuthering-waves-axis/releases';

async function main() {
  section('1. 通道注册与注入');

  ['update:get-config', 'update:set-config', 'update:check', 'update:open',
    'update:auto-get', 'update:auto-set', 'update:auto-check', 'update:auto-download',
    'update:auto-cancel', 'update:auto-install', 'update:open-official',
    'app:get-language', 'app:set-language', 'app:get-gpu-mode', 'app:set-gpu-mode', 'prefs:get'
  ].forEach(channel => {
    check('注册通道 ' + channel, typeof handlers[channel] === 'function');
  });
  check('返回 autoCheck / ensureAutoUpdate', typeof api.autoCheck === 'function' &&
    typeof api.ensureAutoUpdate === 'function');

  const preloadSrc = fs.readFileSync(path.join(ROOT, 'desktop', 'main-preload.js'), 'utf8');
  check('preload 暴露 cancelAutoUpdate',
    /cancelAutoUpdate:\s*\(\)\s*=>\s*ipcRenderer\.invoke\('update:auto-cancel'\)/.test(preloadSrc));
  check('preload 暴露 openOfficialRelease',
    /openOfficialRelease:\s*\(kind\)\s*=>\s*ipcRenderer\.invoke\('update:open-official',\s*kind\)/.test(preloadSrc));

  const firstSnapshot = handlers['update:auto-get']();
  eq('update:auto-get 返回完整快照', firstSnapshot, snapshotBase);
  eq('首次调用注入 send / prepareInstall / onInstallError', [
    typeof auto.initOptions.send,
    auto.initOptions.prepareInstall === prepareInstall,
    auto.initOptions.onInstallError === onUpdateInstallError
  ], ['function', true, true]);
  handlers['update:auto-get']();
  eq('初始化只执行一次', auto.calls.filter(item => item[0] === 'init').length, 1);

  mainWindow = {
    isDestroyed: () => false,
    webContents: {
      isLoading: () => false,
      send: (channel, payload) => sent.push([channel, payload])
    }
  };
  auto.initOptions.send(snapshotBase);
  eq('状态事件推送完整快照', sent[0], ['update:auto-status', snapshotBase]);
  mainWindow = null;

  section('2. 快照操作通道');

  const setResult = handlers['update:auto-set'](null, { autoEnabled: true });
  eq('update:auto-set 只设置启动开关', [
    setResult.ok,
    setResult.enabled,
    auto.calls.filter(item => item[0] === 'configure').length,
    settingsData.update.autoEnabled
  ], [true, true, 1, true]);
  handlers['update:auto-set'](null, { autoEnabled: 'yes', manifestUrl: 'https://evil.example' });
  eq('非法 autoEnabled 不修改设置', [
    settingsData.update.autoEnabled,
    auto.calls.filter(item => item[0] === 'configure').length
  ], [true, 2]);

  eq('update:auto-check 忽略 URL 参数', await handlers['update:auto-check'](null, 'https://evil.example/update.json'),
    { ok: true });
  eq('update:auto-check 调用官方检查一次', auto.calls.filter(item => item[0] === 'check').length, 1);
  eq('update:auto-download 返回结果', await handlers['update:auto-download'](null), { ok: true });
  eq('update:auto-cancel 返回结果', handlers['update:auto-cancel'](null), { ok: true });
  eq('update:auto-install 返回结果', await handlers['update:auto-install'](null), { ok: true });
  eq('update:open-official 透传 kind', await handlers['update:open-official'](null, 'portable'), { ok: true });
  const openCall = auto.calls.find(item => item[0] === 'openOfficial');
  eq('openOfficial 收到 portable', openCall, ['openOfficial', 'portable']);

  section('3. 旧配置与旧检查接口不能绕过官方源');

  const legacySet = handlers['update:set-config'](null, {
    manifestUrl: 'https://evil.example/update.json',
    autoEnabled: false
  });
  eq('旧 set-config 不写入自定义清单地址', settingsData.update.manifestUrl,
    'https://legacy.example/update.json');
  eq('旧 set-config 保留返回字段', [
    legacySet.ok,
    legacySet.version,
    legacySet.effectiveUrl,
    legacySet.lastCheckAt,
    typeof legacySet.auto
  ], [true, '1.1.0', OFFICIAL, 123, 'object']);
  eq('旧 set-config 可设置 autoEnabled', settingsData.update.autoEnabled, false);

  auto.snapshot = Object.assign({}, snapshotBase, {
    state: 'available',
    info: { version: '1.2.0', releaseDate: '2026-12-26', notes: '更新说明', size: 123 }
  });
  mainWindow = {
    isDestroyed: () => false,
    webContents: {
      isLoading: () => false,
      send: (channel, payload) => sent.push([channel, payload])
    }
  };
  const legacyCheck = await handlers['update:check'](null, 'https://evil.example/update.json');
  check('旧 check 发现新版时推送兼容事件',
    sent.some(item => item[0] === 'update:available' && item[1] && item[1].hasUpdate === true));
  mainWindow = null;
  eq('旧 check 走官方检查并忽略传入 URL', [
    legacyCheck.ok,
    legacyCheck.hasUpdate,
    legacyCheck.current,
    legacyCheck.latest,
    legacyCheck.url,
    legacyCheck.notes,
    legacyCheck.manifestUrl
  ], [true, true, '1.1.0', '1.2.0', OFFICIAL, '更新说明', OFFICIAL]);
  eq('旧 check 未触发自定义地址请求（仅调用官方 check）',
    auto.calls.filter(item => item[0] === 'check').length, 2);

  auto.checkResult = { ok: false, errorCode: 'network', error: '断网' };
  const failedCheck = await handlers['update:check'](null, 'https://evil.example/update.json');
  eq('旧 check 失败返回错误码', [failedCheck.ok, failedCheck.errorCode, failedCheck.error],
    [false, 'network', '断网']);

  const badOpen = await handlers['update:open'](null, 'https://evil.example/WWAxis-1.2.0-setup.exe');
  eq('旧 open 拒绝任意外部地址', [badOpen.ok, opened.length], [false, 0]);
  const httpOpen = await handlers['update:open'](null, 'http://github.com/QGPHST/wuthering-waves-axis/releases');
  eq('旧 open 拒绝非 https 官方地址', [httpOpen.ok, opened.length], [false, 0]);
  const goodOpen = await handlers['update:open'](null, OFFICIAL + '/tag/v1.2.0');
  eq('旧 open 允许官方 Releases 链接', [goodOpen.ok, opened[0]], [true, OFFICIAL + '/tag/v1.2.0']);

  section('4. 启动检查与配置读取');

  const startup = await api.autoCheck();
  eq('autoCheck 统一走官方启动检查', [startup.ok, auto.calls.filter(item => item[0] === 'startupCheck').length],
    [true, 1]);

  const config = handlers['update:get-config']();
  eq('get-config 返回兼容字段与快照', [
    config.version,
    config.manifestUrl,
    config.effectiveUrl,
    config.lastCheckAt,
    config.autoEnabled,
    config.auto && config.auto.state
  ], ['1.1.0', 'https://legacy.example/update.json', OFFICIAL, 123, false, 'available']);

  const prefs = handlers['prefs:get']();
  check('prefs:get 仍包含 update 配置', prefs && typeof prefs.update === 'object' &&
    prefs.update.version === '1.1.0');

  console.log('\n' + '-'.repeat(56));
  console.log('更新 IPC 接线单测: ' + (pass + fail) + ' 项 · 通过 ' + pass + ' · 失败 ' + fail);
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
