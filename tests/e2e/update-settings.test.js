/* ============================================================
 * Electron 集成测试 · 关于页「应用更新」（U2）
 *
 * 使用临时 userData、模拟 wwDesktop 与合成发布说明，覆盖:
 *   - 应用更新分区结构 / 旧地址输入与旧按钮清理 / 默认不联网
 *   - 启动检查开关重复设置 / 监听只注册一次 / 重开关于页先读快照
 *   - 检查、可更新、下载进度（已知与未知）、取消重试、下载失败恢复
 *   - 发布说明纯文本与超长说明滚动、不挤压按钮
 *   - 待重启、稍后、确认弹窗取消 / Esc / 双击、备份成功与失败提示
 *   - 保存失败 / 录制中 / 安装失败提示；便携版官方入口；开发 / 未知 / 浏览器 / 组件缺失
 *   - 迟到快照读取不覆盖新事件；中英文切换；键盘焦点与 aria
 *
 * 运行: electron tests/e2e/update-settings.test.js
 * 可选 UPDATE_UI_SCREENSHOT_DIR=docs/1.1.0/updates/ui 输出代表截图。
 * ============================================================ */

'use strict';

const electronModule = require('electron');
if (typeof electronModule === 'string' || !electronModule.app) {
  console.error('✗ 这个测试必须在 Electron 主进程里跑');
  process.exit(1);
}

const { app, BrowserWindow } = electronModule;
const path = require('path');
const fs = require('fs');
const os = require('os');

const ROOT = path.resolve(__dirname, '..', '..');
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'wwaxis-update-ui-e2e-'));
const SHOT_DIR = process.env.UPDATE_UI_SCREENSHOT_DIR
  ? path.resolve(process.env.UPDATE_UI_SCREENSHOT_DIR) : '';

app.commandLine.appendSwitch('force-device-scale-factor', '1');
app.commandLine.appendSwitch('disable-backgrounding-occluded-windows');
app.commandLine.appendSwitch('disable-renderer-backgrounding');
app.setPath('userData', path.join(TMP, 'userData'));
process.env.WW_AXIS_DATA_DIR = path.join(TMP, 'data');

let pass = 0;
let fail = 0;
const pageErrors = [];

function check(name, cond, detail) {
  if (cond) {
    pass += 1;
    console.log('  \u2713 ' + name);
  } else {
    fail += 1;
    console.log('  \u2717 ' + name + (detail ? ' \u2192 ' + detail : ''));
  }
}

function eq(name, actual, expected) {
  const same = Object.is(actual, expected) || JSON.stringify(actual) === JSON.stringify(expected);
  check(name, same, '期望 ' + JSON.stringify(expected) + '，实际 ' + JSON.stringify(actual));
}

const sleep = ms => new Promise(r => setTimeout(r, ms));

/* ---------- 模拟桌面桥 ---------- */

const PRELOAD_SOURCE = `
(() => {
  const clone = v => v === undefined ? undefined : JSON.parse(JSON.stringify(v));
  localStorage.clear();
  localStorage.setItem('wwaxis-first-run-v1', '1');
  localStorage.setItem('wwaxis_lang', 'zh');
  localStorage.setItem('wwaxis_editor_layout', 'studio');
  const defaultKeymap = {
    normal: 'Mouse0', heavy: 'Mouse0', resonance: 'KeyE', echo: 'KeyQ',
    ultimate: 'KeyR', assist: '', switch: ['Digit1', 'Digit2', 'Digit3'], note: 'F10'
  };
  const defaultPlay = {
    heavyHoldMs: 300, timeoutSec: 0, ignoreMismatch: false,
    advanceOnMismatch: false, loopCountdown: false
  };
  const defaultOverlay = {
    bgAlpha: 0, contentAlpha: 0.9, pointerAlpha: 1, pointerRatio: 0.3, scale: 1,
    animation: true, showCharName: true, layout: 'track', sound: false,
    soundVolume: 0.5, fullscreenHint: true
  };
  const baseSnapshot = {
    available: true, enabled: false, packaged: true, version: '1.1.0', mode: 'installed',
    state: 'idle', lastCheckAt: 0, info: null, progress: null,
    error: null, errorCode: null, canInstall: false
  };
  const state = {
    snapshot: clone(baseSnapshot), calls: [], listeners: [], results: {},
    nextSnapshots: {}, deferredRead: null, readDelay: 0, actionDelay: 0
  };
  function record(name, arg) {
    state.calls.push(arg === undefined ? [name] : [name, clone(arg)]);
  }
  function emit(snapshot) {
    state.snapshot = clone(snapshot);
    state.listeners.slice().forEach(fn => {
      try { fn(clone(snapshot)); } catch (err) { /* ignore */ }
    });
  }
  function action(name, arg, autoFn) {
    record(name, arg);
    const wait = state.actionDelay > 0
      ? new Promise(resolve => setTimeout(resolve, state.actionDelay))
      : Promise.resolve();
    return wait.then(() => {
      const configured = state.results[name];
      const result = configured !== undefined
        ? (typeof configured === 'function' ? configured(arg) : configured)
        : (autoFn ? autoFn(arg) : { ok: true });
      const next = state.nextSnapshots[name];
      if (next) { delete state.nextSnapshots[name]; emit(next); }
      return clone(result);
    });
  }
  const desktopBridge = {
    getAutoUpdate() {
      record('getAutoUpdate');
      if (state.deferredRead) return state.deferredRead.promise;
      if (state.readDelay > 0) {
        return new Promise(resolve => setTimeout(() => resolve(clone(state.snapshot)), state.readDelay));
      }
      return Promise.resolve(clone(state.snapshot));
    },
    onAutoUpdateStatus(cb) {
      record('onAutoUpdateStatus');
      state.listeners.push(cb);
    },
    setAutoUpdate(patch) {
      return action('setAutoUpdate', patch, p => {
        const next = Object.assign({}, state.snapshot, { enabled: !!(p && p.autoEnabled) });
        emit(next);
        return Object.assign({ ok: true }, clone(next));
      });
    },
    checkAutoUpdate() { return action('checkAutoUpdate'); },
    downloadAutoUpdate() { return action('downloadAutoUpdate'); },
    cancelAutoUpdate() { return action('cancelAutoUpdate'); },
    installAutoUpdate() { return action('installAutoUpdate'); },
    openOfficialRelease(kind) { return action('openOfficialRelease', kind); },
    updateAxis() { return Promise.resolve(true); },
    showOverlay() { return Promise.resolve(true); },
    hideOverlay() { return Promise.resolve(true); },
    editOverlay() { return Promise.resolve(true); },
    minimizeWindow() {}, toggleMaximizeWindow() {}, closeWindow() {},
    onWindowState() {}, onCloseRequested() {}, onTrayOpenOverlay() {},
    onOverlayStatus() {}, onAxisSwitched() {}, onOverlayScale() {}, onRecordDone() {},
    isWindowMaximized() { return Promise.resolve({ maximized: false }); },
    getOverlayStatus() { return Promise.resolve({ visible: false, editing: false }); },
    getRecordStatus() { return Promise.resolve({ recording: false }); },
    getLanguage() { return Promise.resolve({ language: 'zh' }); },
    setLanguage(lang) { record('setLanguage', lang); return Promise.resolve({ ok: true, language: lang }); },
    getIconStyle() { return Promise.resolve({ ok: true, iconStyle: 'game' }); },
    setIconStyle() { return Promise.resolve({ ok: true, iconStyle: 'game' }); },
    getGpuMode() { return Promise.resolve({ ok: true, mode: 'auto', restartRequired: true }); },
    setGpuMode() { return Promise.resolve({ ok: true, mode: 'auto' }); },
    getKeymap() { return Promise.resolve(clone(defaultKeymap)); },
    setKeymap(patch) { return Promise.resolve(Object.assign({}, defaultKeymap, patch || {})); },
    getPlayOptions() { return Promise.resolve(clone(defaultPlay)); },
    setPlayOptions(patch) { return Promise.resolve(Object.assign({}, defaultPlay, patch || {})); },
    getOverlayHotkeys() {
      const item = (action, hotkey) => ({
        action, hotkey, active: hotkey, visible: true, label: hotkey, defaultHotkey: hotkey
      });
      return Promise.resolve({
        ok: true, visible: true,
        defaults: { play: 'F7', lock: 'F6', peek: 'F5' },
        actions: { play: item('play', 'F7'), lock: item('lock', 'F6'), peek: item('peek', 'F5') }
      });
    },
    setOverlayHotkey(action, value) {
      record('setOverlayHotkey', { action, value });
      return Promise.resolve({
        ok: true, action, hotkey: value, active: value, label: value, defaultHotkey: 'F7'
      });
    },
    getOverlaySettings() { return Promise.resolve(clone(defaultOverlay)); },
    saveOverlaySettings() { return Promise.resolve({ ok: true }); },
    resetOverlayPosition() { return Promise.resolve({ ok: true }); },
    setOverlayEditing() { return Promise.resolve(true); },
    setOverlayScale() { return Promise.resolve(true); },
    getInputFollow() {
      return Promise.resolve({
        requested: true, active: false, available: true, mode: 'timed',
        mouseSwitch: { enabled: false }
      });
    },
    setInputFollow(enabled) {
      return Promise.resolve({
        requested: !!enabled, active: false, available: true, mode: 'timed',
        mouseSwitch: { enabled: false }
      });
    },
    setMouseSwitch(patch) {
      return Promise.resolve({ ok: true, mouseSwitch: Object.assign({ enabled: false }, patch || {}) });
    },
    testMouseSwitch() { return Promise.resolve({ slot: null, x: 0, y: 0 }); },
    packs: {
      list() { return Promise.resolve({ ok: true, packs: [], dir: '' }); },
      getAll() { return Promise.resolve({ ok: true, packs: [] }); },
      import() { return Promise.resolve({ ok: false, canceled: true }); },
      openFolder() { return Promise.resolve({ ok: false }); }
    }
  };
  window.wwDesktop = desktopBridge;
  window.__updateMock = {
    snapshot: () => clone(state.snapshot),
    setSnapshot(snapshot) { state.snapshot = clone(snapshot); },
    push(snapshot) { emit(snapshot); },
    calls() { return clone(state.calls); },
    resetCalls() { state.calls.length = 0; },
    listenerCount() { return state.listeners.length; },
    setResult(name, result) { state.results[name] = result; },
    clearResult(name) { delete state.results[name]; },
    nextSnapshot(name, snapshot) { state.nextSnapshots[name] = snapshot; },
    deferRead() {
      let resolveFn;
      const promise = new Promise(resolve => { resolveFn = resolve; });
      state.deferredRead = {
        promise,
        resolve: snapshot => { state.deferredRead = null; resolveFn(clone(snapshot)); }
      };
      return true;
    },
    resolveRead(snapshot) { if (state.deferredRead) state.deferredRead.resolve(snapshot); },
    setReadDelay(ms) { state.readDelay = ms; },
    setActionDelay(ms) { state.actionDelay = ms; },
    setDesktopEnabled(enabled) { window.wwDesktop = enabled ? desktopBridge : undefined; }
  };
})()
`;
const preloadPath = path.join(TMP, 'update-preload.js');
fs.writeFileSync(preloadPath, PRELOAD_SOURCE, 'utf8');

/* ---------- 页面工具 ---------- */

let win = null;
const run = code => win.webContents.executeJavaScript(code);

async function waitFor(script, timeout = 15000) {
  const started = Date.now();
  let last = null;
  while (Date.now() - started < timeout) {
    try {
      last = await run(script);
      if (last) return last;
    } catch (err) {
      last = err.message;
    }
    await sleep(80);
  }
  return last;
}

async function waitUntil(fn, label, timeout = 5000) {
  const started = Date.now();
  let last = null;
  while (Date.now() - started < timeout) {
    try {
      last = await fn();
      if (last) return last;
    } catch (err) {
      last = null;
    }
    await sleep(40);
  }
  throw new Error('等待超时: ' + label + (last ? ' → ' + JSON.stringify(last) : ''));
}

async function resize(width, height) {
  win.setContentSize(width, height);
  const ok = await waitFor(`innerWidth === ${width} && innerHeight === ${height}`, 3000);
  if (!ok) throw new Error(`窗口未调整到 ${width}×${height}`);
  await sleep(160);
}

async function openAbout() {
  await run(`(async () => {
    AppShell.showPage('about');
    await new Promise(r => setTimeout(r, 260));
    const sec = document.getElementById('update-section');
    if (sec) sec.scrollIntoView({ block: 'start' });
    await new Promise(r => setTimeout(r, 80));
    return true;
  })()`);
}

const BASE = {
  available: true, enabled: false, packaged: true, version: '1.1.0', mode: 'installed',
  state: 'idle', lastCheckAt: 0, info: null, progress: null,
  error: null, errorCode: null, canInstall: false
};
const snap = overrides => Object.assign({}, BASE, overrides || {});
const infoOf = overrides => Object.assign({
  version: '1.1.1',
  releaseDate: '2026-12-26T00:00:00.000Z',
  notes: '修复若干问题\n优化性能',
  size: 123456789
}, overrides || {});

async function push(snapshot) {
  await run(`window.__updateMock.push(${JSON.stringify(snapshot)})`);
  await sleep(60);
}

async function ui() {
  return run(`(() => {
    const q = id => document.getElementById(id);
    const visible = el => !!el && !el.hidden && getComputedStyle(el).display !== 'none';
    const btn = id => {
      const el = q(id);
      return el ? { visible: visible(el), disabled: !!el.disabled, text: (el.textContent || '').trim() } : null;
    };
    const section = q('update-section');
    const page = document.querySelector('.page-about .page-scroll');
    return {
      sectionText: section ? section.innerText : '',
      currentVersion: q('update-current-version') ? q('update-current-version').textContent.trim() : '',
      lastCheck: q('update-last-check') ? q('update-last-check').textContent.trim() : '',
      status: q('update-status') ? q('update-status').textContent.trim() : '',
      statusTone: q('update-status') ? q('update-status').dataset.tone || '' : '',
      statusRole: q('update-status') ? q('update-status').getAttribute('role') : '',
      statusLive: q('update-status') ? q('update-status').getAttribute('aria-live') : '',
      note: q('update-check-note') ? q('update-check-note').textContent.trim() : '',
      checkLabel: q('update-check-label') ? q('update-check-label').textContent.trim() : '',
      check: btn('update-check'),
      toggle: q('set-auto-update') ? {
        checked: q('set-auto-update').checked,
        disabled: q('set-auto-update').disabled
      } : null,
      openRelease: btn('update-open-release'),
      card: visible(q('update-card')),
      targetVersion: q('update-target-version') ? q('update-target-version').textContent.trim() : '',
      targetSize: q('update-target-size') ? q('update-target-size').textContent.trim() : '',
      targetMeta: q('update-target-meta') ? q('update-target-meta').textContent.trim() : '',
      notes: q('update-notes') ? q('update-notes').textContent : '',
      notesChildren: q('update-notes') ? q('update-notes').children.length : -1,
      notesTabIndex: q('update-notes') ? q('update-notes').tabIndex : -1,
      notesAria: q('update-notes') ? q('update-notes').getAttribute('aria-label') : '',
      progress: visible(q('update-progress-wrap')),
      progressRole: q('update-progress') ? q('update-progress').getAttribute('role') : '',
      progressNow: q('update-progress') ? q('update-progress').getAttribute('aria-valuenow') : null,
      progressText: q('update-progress') ? q('update-progress').getAttribute('aria-valuetext') : null,
      progressIndeterminate: q('update-progress') ? q('update-progress').classList.contains('is-indeterminate') : false,
      progressWidth: q('update-progress-fill') ? q('update-progress-fill').style.width : '',
      progressPercent: q('update-progress-percent') ? q('update-progress-percent').textContent.trim() : '',
      progressBytes: q('update-progress-bytes') ? q('update-progress-bytes').textContent.trim() : '',
      progressSpeed: q('update-progress-speed') ? q('update-progress-speed').textContent.trim() : '',
      error: visible(q('update-error')),
      errorMessage: q('update-error-message') ? q('update-error-message').textContent.trim() : '',
      errorDetail: q('update-error-detail') ? q('update-error-detail').textContent.trim() : '',
      actions: visible(q('update-actions')),
      buttons: {
        download: btn('update-download'), cancel: btn('update-cancel'),
        install: btn('update-install'), portable: btn('update-open-portable'), later: btn('update-later')
      },
      calls: window.__updateMock.calls(),
      listenerCount: window.__updateMock.listenerCount(),
      oldNodes: ['update-url', 'update-open', 'update-auto-download', 'update-auto-install', 'update-auto-status']
        .filter(id => !!document.getElementById(id)),
      urlInputs: section ? section.querySelectorAll('input[type="text"], input[type="url"]').length : -1,
      overflow: page ? { x: page.scrollWidth - page.clientWidth, sectionX: section.scrollWidth - section.clientWidth } : null,
      innerWidth, innerHeight
    };
  })()`);
}

function callCount(state, name) {
  return state.calls.filter(item => item[0] === name).length;
}

function callArgs(state, name) {
  return state.calls.filter(item => item[0] === name).map(item => item[1]);
}

async function captureScenario(name, cfg) {
  if (!SHOT_DIR) return;
  await resize(cfg.width, cfg.height);
  await run(`(() => {
    AppLanguage.setLang(${JSON.stringify(cfg.lang)});
    Theme.apply({ preset: ${JSON.stringify(cfg.theme)} });
    return true;
  })()`);
  await push(cfg.snapshot);
  await run(`(() => {
    if (document.activeElement && typeof document.activeElement.blur === 'function') {
      document.activeElement.blur();
    }
    const sec = document.getElementById('update-section');
    const page = sec.closest('.page-scroll');
    if (page) page.scrollTop = 0;
    return true;
  })()`);
  await sleep(220);
  fs.mkdirSync(SHOT_DIR, { recursive: true });
  const png = (await win.webContents.capturePage()).toPNG();
  fs.writeFileSync(path.join(SHOT_DIR, name), png);
  console.log('  [截图] ' + name + ' (' + cfg.width + '×' + cfg.height + ', ' + cfg.lang + ', ' + cfg.theme + ')');
}

async function main() {
  if (SHOT_DIR) fs.mkdirSync(SHOT_DIR, { recursive: true });
  win = new BrowserWindow({
    width: 1180,
    height: 760,
    useContentSize: true,
    frame: false,
    show: true,
    backgroundColor: '#f2f5fb',
    webPreferences: {
      contextIsolation: false,
      sandbox: false,
      spellcheck: false,
      backgroundThrottling: false,
      preload: preloadPath
    }
  });
  win.webContents.on('console-message', event => {
    const level = event && event.level;
    const message = event && event.message ? event.message : String(event);
    if ((level === 'error' || level === 3) &&
      !/frame-ancestors|Failed to load resource|__g1_missing__/.test(message)) {
      pageErrors.push(message);
    }
  });
  await win.loadFile(path.join(ROOT, 'index.html'));
  const ready = await waitFor(`(() => {
    if (typeof AppUpdate === 'undefined' || !window.__updateMock) return false;
    return document.querySelectorAll('.char-item').length > 0 && !!document.getElementById('update-section');
  })()`, 20000);
  if (!ready) throw new Error('主界面未就绪');
  await sleep(200);
  await run(`window.__updateMock.resetCalls()`);
  await openAbout();
  await waitUntil(async () => (await ui()).currentVersion === 'v1.1.0', '首次读取版本号');

  console.log('\n一、分区结构、旧引用清理与默认不联网');
  const initial = await ui();
  check('更新卡片只在关于页顶部出现', await run(`document.querySelector('.page-about .page-title + #update-section #update-check') !== null && !document.querySelector('.page-settings #update-section')`));
  check('应用更新分区存在且标题正确',
    initial.sectionText.includes('应用更新') && initial.sectionText.includes('当前版本') &&
    initial.sectionText.includes('正式版 · GitHub Releases') && initial.sectionText.includes('上次成功检查'),
    initial.sectionText.slice(0, 80));
  eq('当前版本 / 上次检查 / 默认关闭', [
    initial.currentVersion, initial.lastCheck, initial.toggle.checked, initial.toggle.disabled
  ], ['v1.1.0', '尚未检查', false, false]);
  check('旧地址输入与旧按钮全部移除',
    initial.oldNodes.length === 0 && initial.urlInputs === 0, JSON.stringify(initial.oldNodes));
  eq('打开时只注册一次监听且未触发检查 / 下载 / 安装',
    [initial.listenerCount, callCount(initial, 'checkAutoUpdate'),
      callCount(initial, 'downloadAutoUpdate'), callCount(initial, 'installAutoUpdate'),
      callCount(initial, 'openOfficialRelease')],
    [1, 0, 0, 0, 0]);
  eq('可访问性：状态 live region / 更新说明可聚焦',
    [initial.statusRole, initial.statusLive, initial.notesTabIndex],
    ['status', 'polite', 0]);

  await run(`AppShell.showPage('editor'); true`);
  await sleep(120);
  await openAbout();
  await sleep(120);
  await openAbout();
  const reopened = await ui();
  eq('重开关于页读取快照但监听仍只注册一次',
    [reopened.listenerCount, callCount(reopened, 'getAutoUpdate') >= 3, callCount(reopened, 'checkAutoUpdate')],
    [1, true, 0]);

  console.log('\n二、启动检查开关重复设置');
  await run(`window.__updateMock.resetCalls()`);
  for (const want of [true, false, true]) {
    await run(`(() => {
      const el = document.getElementById('set-auto-update');
      el.checked = ${want};
      el.dispatchEvent(new Event('change', { bubbles: true }));
      return true;
    })()`);
    await waitUntil(async () => {
      const s = await ui();
      return s.toggle.checked === want && callCount(s, 'setAutoUpdate') >= 1;
    }, '切换启动检查 ' + want);
  }
  const toggled = await ui();
  eq('重复开关逐次写入且保持同步',
    callArgs(toggled, 'setAutoUpdate'), [{ autoEnabled: true }, { autoEnabled: false }, { autoEnabled: true }]);
  eq('重复开关不重复注册监听', toggled.listenerCount, 1);

  console.log('\n三、手动检查 / 最新 / 网络与清单失败');
  await run(`window.__updateMock.resetCalls()`);
  await run(`window.__updateMock.setResult('checkAutoUpdate', { ok: true });
    window.__updateMock.nextSnapshot('checkAutoUpdate', ${JSON.stringify(snap({ state: 'checking' }))}); true`);
  await run(`document.getElementById('update-check').click(); true`);
  await waitUntil(async () => (await ui()).status.includes('正在检查'), '检查中状态');
  const checking = await ui();
  eq('检查中按钮禁用并显示进行时',
    [checking.check.disabled, checking.checkLabel, callCount(checking, 'checkAutoUpdate')],
    [true, '正在检查…', 1]);
  await push(snap({ state: 'none', lastCheckAt: 1766700000000 }));
  const none = await ui();
  check('已是最新正式版并更新检查时间',
    none.status.includes('最新正式版') && none.lastCheck !== '尚未检查' && !none.check.disabled &&
    none.checkLabel === '检查更新' && !none.card, JSON.stringify({ status: none.status, last: none.lastCheck }));

  await run(`window.__updateMock.resetCalls();
    window.__updateMock.nextSnapshot('checkAutoUpdate', ${JSON.stringify(snap({ state: 'checking' }))}); true`);
  await run(`document.getElementById('update-check').click(); true`);
  await waitUntil(async () => (await ui()).status.includes('正在检查'), '再次检查中');
  await push(snap({ state: 'error', errorCode: 'network', error: 'connect ECONNREFUSED', lastCheckAt: 1766700000000 }));
  const net = await ui();
  check('断网失败显示可执行提示与详情',
    net.error && net.errorMessage.includes('网络异常') && net.errorDetail.includes('ECONNREFUSED') &&
    net.statusTone === 'error' && net.checkLabel === '重试检查' && !net.check.disabled &&
    net.openRelease.visible, JSON.stringify({ msg: net.errorMessage, detail: net.errorDetail }));
  await run(`window.__updateMock.setResult('openOfficialRelease', { ok: true });
    document.getElementById('update-open-release').click(); true`);
  await waitUntil(async () => callCount(await ui(), 'openOfficialRelease') === 1, '打开官方发布页');
  eq('网络异常保留官方发布页入口', callArgs(await ui(), 'openOfficialRelease'), ['release']);

  await push(snap({ state: 'error', errorCode: 'manifest', error: 'Cannot find latest.yml' }));
  const manifest = await ui();
  check('清单失败提示重新检查或手动下载',
    manifest.error && manifest.errorMessage.includes('更新信息校验失败') &&
    manifest.openRelease.visible && manifest.buttons.download.visible === false);

  await push(snap({ state: 'error', errorCode: 'integrity', error: 'sha512 mismatch' }));
  const integrity = await ui();
  check('完整性失败禁止直接下载并要求重新检查',
    integrity.error && integrity.errorMessage.includes('完整性校验失败') &&
    !integrity.card && !integrity.buttons.download.visible &&
    integrity.checkLabel === '重试检查' && !integrity.check.disabled);

  console.log('\n四、发现新版 / 假 HTML / 超长说明 / 稍后');
  await push(snap({ state: 'available', info: infoOf() }));
  const available = await ui();
  check('发现新版显示版本、大小、说明与操作',
    available.card && available.targetVersion === 'v1.1.1' && available.targetSize === '118 MB' &&
    available.notes === '修复若干问题\n优化性能' &&
    available.buttons.download.visible && available.buttons.download.text === '下载更新' &&
    available.buttons.later.visible && !available.buttons.install.visible &&
    !available.buttons.cancel.visible && !available.buttons.portable.visible &&
    callCount(available, 'downloadAutoUpdate') === 0 && callCount(available, 'installAutoUpdate') === 0);

  const evilNotes = '<img src=x onerror="window.__xss=1"><script>window.__xss=2</script>更新 <b>说明</b> & <a href="javascript:alert(1)">链接</a>';
  await push(snap({ state: 'available', info: infoOf({ notes: evilNotes }) }));
  const evil = await run(`(() => {
    const notes = document.getElementById('update-notes');
    return {
      children: notes.children.length,
      text: notes.textContent,
      xss: window.__xss === undefined ? 'none' : String(window.__xss),
      imgs: notes.querySelectorAll('img,script,a,b').length
    };
  })()`);
  eq('发布说明按纯文本渲染且不执行 HTML / 脚本',
    [evil.children, evil.text, evil.xss, evil.imgs], [0, evilNotes, 'none', 0]);

  const longNotes = ('长版本说明：修复问题、优化性能与界面体验。\n'.repeat(260)) +
    'https://example.com/' + 'a'.repeat(420);
  await push(snap({ state: 'available', info: infoOf({ notes: longNotes }) }));
  await resize(820, 560);
  await run(`(() => {
    const sec = document.getElementById('update-section');
    const page = sec.closest('.page-scroll');
    page.scrollTop = sec.offsetTop - 12;
    return true;
  })()`);
  await sleep(160);
  const longUi = await run(`(() => {
    const notes = document.getElementById('update-notes');
    const sec = document.getElementById('update-section');
    const page = sec.closest('.page-scroll');
    const dl = document.getElementById('update-download');
    const later = document.getElementById('update-later');
    return {
      notesScrollable: notes.scrollHeight > notes.clientHeight,
      notesMax: notes.clientHeight,
      notesX: notes.scrollWidth - notes.clientWidth,
      sectionX: sec.scrollWidth - sec.clientWidth,
      pageX: page.scrollWidth - page.clientWidth,
      notesBottom: notes.getBoundingClientRect().bottom,
      actionsTop: document.getElementById('update-actions').getBoundingClientRect().top,
      buttonsInCard: dl.closest('#update-card') === later.closest('#update-card'),
      textHasNaN: /NaN/.test(sec.innerText)
    };
  })()`);
  check('820 窄窗超长说明在固定高度内滚动且不横向溢出',
    longUi.notesScrollable && longUi.notesMax <= 160 && longUi.notesX <= 1 &&
    longUi.sectionX <= 1 && longUi.pageX <= 1 && !longUi.textHasNaN, JSON.stringify(longUi));
  await run(`document.getElementById('update-actions').scrollIntoView({ block: 'center' }); true`);
  await sleep(120);
  const longButtons = await run(`(() => {
    const dl = document.getElementById('update-download');
    const later = document.getElementById('update-later');
    const hit = el => {
      const r = el.getBoundingClientRect();
      const cx = Math.max(0, Math.min(innerWidth - 1, r.left + r.width / 2));
      const cy = Math.max(0, Math.min(innerHeight - 1, r.top + r.height / 2));
      const top = document.elementFromPoint(cx, cy);
      return r.width > 0 && r.height > 0 && r.left >= -1 && r.right <= innerWidth + 1 &&
        r.top >= -1 && r.bottom <= innerHeight + 1 &&
        !!top && (top === el || el.contains(top) || top.contains(el));
    };
    return {
      downloadHit: hit(dl),
      laterHit: hit(later),
      actionsBelowNotes: document.getElementById('update-actions').getBoundingClientRect().top >=
        document.getElementById('update-notes').getBoundingClientRect().bottom - 1
    };
  })()`);
  check('长说明不挤压按钮，滚动到操作区后下载 / 稍后仍可点击',
    longButtons.downloadHit && longButtons.laterHit && longButtons.actionsBelowNotes &&
    longUi.buttonsInCard, JSON.stringify({ longButtons, longUi }));

  await resize(1180, 760);
  await run(`document.getElementById('update-later').click(); true`);
  await sleep(80);
  const later = await ui();
  check('稍后隐藏候选卡片且不触发下载或安装',
    !later.card && !later.actions && later.status.includes('稍后') &&
    callCount(later, 'installAutoUpdate') === 0 && callCount(later, 'downloadAutoUpdate') === 0);
  await run(`AppShell.showPage('editor'); true`);
  await sleep(100);
  await openAbout();
  await waitUntil(async () => (await ui()).card === true, '重开关于页重新显示候选');

  console.log('\n五、下载进度（已知 / 未知）、取消与重试');
  await run(`window.__updateMock.resetCalls();
    window.__updateMock.setResult('downloadAutoUpdate', { ok: true }); true`);
  await run(`document.getElementById('update-download').click(); true`);
  await waitUntil(async () => callCount(await ui(), 'downloadAutoUpdate') === 1, '触发下载');
  await push(snap({
    state: 'progress', info: infoOf(),
    progress: { percent: 42.4, transferred: 1048576, total: 10485760, bytesPerSecond: 524288 }
  }));
  const progress = await ui();
  check('下载中显示进度条、百分比、字节与速度',
    progress.progress && progress.progressRole === 'progressbar' &&
    progress.progressNow === '42' && progress.progressWidth === '42%' &&
    progress.progressPercent === '42%' && progress.progressBytes.includes('/') &&
    progress.progressSpeed.includes('/s') &&
    progress.buttons.cancel.visible && !progress.buttons.download.visible &&
    !progress.buttons.later.visible && !progress.buttons.install.visible,
    JSON.stringify({ p: progress.progressPercent, b: progress.progressBytes, s: progress.progressSpeed }));

  await push(snap({
    state: 'progress', info: infoOf({ size: null }),
    progress: { percent: null, transferred: null, total: null, bytesPerSecond: null }
  }));
  const unknownProgress = await ui();
  check('未知进度不伪造百分比、不出现 NaN',
    unknownProgress.progress && unknownProgress.progressIndeterminate &&
    unknownProgress.progressNow === null &&
    unknownProgress.progressPercent.includes('百分比未知') &&
    unknownProgress.progressBytes.includes('未知') &&
    !/\d+%/.test(unknownProgress.progressPercent) &&
    !/NaN/.test(unknownProgress.sectionText) &&
    unknownProgress.progressSpeed === '', JSON.stringify({
      now: unknownProgress.progressNow, p: unknownProgress.progressPercent,
      b: unknownProgress.progressBytes, s: unknownProgress.progressSpeed
    }));

  await run(`window.__updateMock.setResult('cancelAutoUpdate', { ok: true });
    document.getElementById('update-cancel').click(); true`);
  await waitUntil(async () => callCount(await ui(), 'cancelAutoUpdate') === 1, '取消下载');
  await push(snap({ state: 'cancelled', info: infoOf() }));
  const cancelled = await ui();
  check('取消后可重新下载且不触发安装',
    cancelled.status.includes('下载已取消') &&
    cancelled.buttons.download.visible && cancelled.buttons.download.text === '重试下载' &&
    !cancelled.buttons.cancel.visible && callCount(cancelled, 'installAutoUpdate') === 0);

  await run(`document.getElementById('update-download').click(); true`);
  await waitUntil(async () => callCount(await ui(), 'downloadAutoUpdate') === 2, '重试下载');
  await push(snap({
    state: 'error', errorCode: 'network', error: 'read ECONNRESET', info: infoOf()
  }));
  const downloadError = await ui();
  check('下载断网保留候选并显示重试下载',
    downloadError.error && downloadError.errorMessage.includes('网络异常') &&
    downloadError.errorDetail.includes('ECONNRESET') &&
    downloadError.card && downloadError.buttons.download.visible &&
    downloadError.buttons.download.text === '重试下载' && downloadError.buttons.later.visible &&
    callCount(downloadError, 'installAutoUpdate') === 0, JSON.stringify({
      msg: downloadError.errorMessage, label: downloadError.buttons.download.text
    }));

  await run(`document.getElementById('update-download').click(); true`);
  await waitUntil(async () => callCount(await ui(), 'downloadAutoUpdate') === 3, '再次重试下载');
  await push(snap({ state: 'downloaded', info: infoOf(), canInstall: true }));
  const downloaded = await ui();
  check('下载完成后提供重启并更新与稍后，并说明会先保存备份',
    downloaded.status.includes('备份') && !downloaded.status.includes('已备份') &&
    downloaded.buttons.install.visible && downloaded.buttons.install.text === '重启并更新' &&
    downloaded.buttons.later.visible && !downloaded.buttons.download.visible &&
    !downloaded.buttons.cancel.visible && callCount(downloaded, 'installAutoUpdate') === 0);

  await run(`document.getElementById('update-later').click(); true`);
  await sleep(60);
  const laterDownloaded = await ui();
  check('待重启选择稍后只隐藏提示，不触发安装',
    !laterDownloaded.card && callCount(laterDownloaded, 'installAutoUpdate') === 0);
  await run(`AppShell.showPage('editor'); true`);
  await sleep(100);
  await openAbout();
  await waitUntil(async () => (await ui()).buttons.install.visible === true, '重开关于页恢复待重启操作');

  console.log('\n六、重启确认弹窗、取消 / Esc / 双击与备份失败');
  await run(`window.__updateMock.resetCalls();
    window.__updateMock.setResult('installAutoUpdate', { ok: true }); true`);
  await run(`document.getElementById('update-install').click(); true`);
  await waitUntil(async () => run(`document.getElementById('modal-ui-dialog').classList.contains('on')`), '确认弹窗');
  await waitUntil(async () => run(`document.activeElement === document.getElementById('ui-dialog-ok')`), '确认弹窗焦点');
  const dialogInfo = await run(`(() => {
    const box = document.getElementById('modal-ui-dialog');
    return {
      open: box.classList.contains('on'),
      title: document.getElementById('ui-dialog-title').textContent.trim(),
      message: document.getElementById('ui-dialog-message').textContent,
      okText: document.getElementById('ui-dialog-ok').textContent.trim(),
      focusOk: document.activeElement === document.getElementById('ui-dialog-ok')
    };
  })()`);
  check('确认弹窗说明保存备份与录制中需先结束',
    dialogInfo.open && dialogInfo.title.includes('重启并更新') &&
    dialogInfo.message.includes('保存') && dialogInfo.message.includes('备份') &&
    dialogInfo.message.includes('录制') && dialogInfo.okText.includes('重启并更新') &&
    dialogInfo.focusOk, JSON.stringify(dialogInfo));
  eq('确认前不调用安装', callCount(await ui(), 'installAutoUpdate'), 0);
  await run(`document.getElementById('ui-dialog-cancel').click(); true`);
  await sleep(80);
  eq('取消确认不调用安装', [
    callCount(await ui(), 'installAutoUpdate'),
    await run(`document.getElementById('modal-ui-dialog').classList.contains('on')`)
  ], [0, false]);

  await run(`document.getElementById('update-install').click(); true`);
  await waitUntil(async () => run(`document.getElementById('modal-ui-dialog').classList.contains('on')`), '再次确认弹窗');
  await run(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); true`);
  await sleep(100);
  eq('Esc 关闭确认弹窗不调用安装', [
    callCount(await ui(), 'installAutoUpdate'),
    await run(`document.getElementById('modal-ui-dialog').classList.contains('on')`)
  ], [0, false]);

  await run(`(() => {
    const btn = document.getElementById('update-install');
    btn.click();
    btn.click();
    return true;
  })()`);
  await waitUntil(async () => run(`document.getElementById('modal-ui-dialog').classList.contains('on')`), '双击确认弹窗');
  await run(`window.__updateMock.setActionDelay(160); document.getElementById('ui-dialog-ok').click(); true`);
  await waitUntil(async () => callCount(await ui(), 'installAutoUpdate') === 1, '确认后调用安装一次');
  await push(snap({ state: 'preparing', info: infoOf() }));
  const preparing = await ui();
  check('准备中显示保存与备份提示且不声称已备份',
    preparing.status.includes('保存') && preparing.status.includes('备份') &&
    !preparing.status.includes('已备份') && !preparing.actions &&
    preparing.check.disabled && preparing.toggle.disabled && preparing.openRelease.disabled,
    preparing.status);
  await push(snap({ state: 'installing', info: infoOf() }));
  const installingPending = await ui();
  check('安装器启动前不提前声称已备份',
    installingPending.status.includes('正在准备并启动安装') &&
    !installingPending.status.includes('已备份') && !installingPending.actions,
    installingPending.status);
  await waitUntil(async () => (await ui()).status.includes('已保存并备份'), '安装成功结果后显示已备份');
  const installing = await ui();
  check('仅在安装结果成功后才显示已保存并备份',
    installing.status.includes('已保存并备份') && !installing.actions &&
    callCount(installing, 'installAutoUpdate') === 1, installing.status);
  await run(`window.__updateMock.setActionDelay(0); true`);

  await push(snap({ state: 'downloaded', info: infoOf(), canInstall: true }));
  await run(`window.__updateMock.setResult('installAutoUpdate', { ok: false, errorCode: 'backup', error: '备份失败' });
    window.__updateMock.nextSnapshot('installAutoUpdate', ${JSON.stringify(snap({
      state: 'downloaded', info: infoOf(), canInstall: true, errorCode: 'backup', error: '备份失败'
    }))}); true`);
  await run(`document.getElementById('update-install').click(); true`);
  await waitUntil(async () => run(`document.getElementById('modal-ui-dialog').classList.contains('on')`), '失败场景确认弹窗');
  await run(`document.getElementById('ui-dialog-ok').click(); true`);
  await waitUntil(async () => (await ui()).error === true, '备份失败错误提示');
  const backupFail = await ui();
  check('备份失败给出可执行提示、不显示已备份且可重试',
    backupFail.errorMessage.includes('备份校验失败') &&
    backupFail.errorMessage.includes('磁盘空间') &&
    backupFail.errorDetail.includes('备份失败') &&
    !backupFail.sectionText.includes('已备份') &&
    backupFail.buttons.install.visible && backupFail.buttons.later.visible &&
    backupFail.status.includes('未进行安装'), JSON.stringify({
      msg: backupFail.errorMessage, status: backupFail.status
    }));

  await push(snap({
    state: 'downloaded', info: infoOf(), canInstall: true,
    errorCode: 'save', error: '保存失败'
  }));
  const saveFail = await ui();
  check('保存失败给出可执行提示',
    saveFail.errorMessage.includes('保存当前草稿') && saveFail.errorMessage.includes('磁盘可写') &&
    saveFail.buttons.install.visible);

  await push(snap({
    state: 'downloaded', info: infoOf(), canInstall: true,
    errorCode: 'install', error: 'spawn failed'
  }));
  const installFail = await ui();
  check('安装失败给出重试 / 官方下载提示',
    installFail.errorMessage.includes('安装器启动失败') &&
    installFail.errorMessage.includes('GitHub Releases') && installFail.buttons.install.visible);

  await push(snap({
    state: 'downloaded', info: infoOf(), canInstall: true,
    errorCode: 'busy', error: '录制中，请先停止录制'
  }));
  const recordingFail = await ui();
  check('录制中提示先结束录制',
    recordingFail.errorMessage.includes('录制') && recordingFail.errorMessage.includes('结束录制') &&
    recordingFail.buttons.install.visible);

  console.log('\n七、便携版 / 不支持环境 / 浏览器');
  await run(`window.__updateMock.resetCalls(); true`);
  await push(snap({ mode: 'portable', state: 'available', info: infoOf() }));
  const portable = await ui();
  check('便携版仅提供便携下载入口与官方发布页',
    !portable.buttons.download.visible && !portable.buttons.install.visible &&
    !portable.buttons.cancel.visible && portable.buttons.portable.visible &&
    portable.buttons.portable.text === '下载便携版' && portable.buttons.later.visible &&
    portable.openRelease.visible && portable.status.includes('便携'), JSON.stringify(portable.buttons));
  await run(`window.__updateMock.setResult('openOfficialRelease', { ok: true });
    document.getElementById('update-open-portable').click(); true`);
  await waitUntil(async () => callCount(await ui(), 'openOfficialRelease') === 1, '便携版入口');
  eq('便携版使用 openOfficialRelease(portable) 且不触发安装',
    [callArgs(await ui(), 'openOfficialRelease'), callCount(await ui(), 'installAutoUpdate'),
      callCount(await ui(), 'downloadAutoUpdate')], [['portable'], 0, 0]);

  await push(snap({ mode: 'unsupported', packaged: false, state: 'unavailable' }));
  const dev = await ui();
  check('开发模式给出说明并禁用检查与开关',
    dev.status.includes('开发模式') && dev.check.disabled && dev.toggle.disabled &&
    dev.openRelease.visible && !dev.buttons.download.visible && !dev.buttons.install.visible);

  await push(snap({ mode: 'unsupported', packaged: true, state: 'unavailable' }));
  const unknown = await ui();
  check('未知安装身份给出说明并禁用检查',
    unknown.status.includes('安装身份') && unknown.check.disabled && unknown.toggle.disabled &&
    unknown.openRelease.visible);

  await push({
    available: false, enabled: false, packaged: true, version: '1.1.0', mode: 'unsupported',
    state: 'unavailable', lastCheckAt: 0, info: null, progress: null,
    error: '更新组件不可用', errorCode: 'unsupported', canInstall: false
  });
  const missing = await ui();
  check('组件缺失给出说明并保留官方发布页',
    missing.status.includes('更新组件') && missing.check.disabled && missing.toggle.disabled &&
    missing.openRelease.visible && !missing.buttons.download.visible && !missing.buttons.install.visible);

  await run(`window.__updateMock.setDesktopEnabled(false); AppUpdate.loadIntoForm(); true`);
  await sleep(120);
  const browserUi = await ui();
  check('浏览器模式给出说明并隐藏不可用操作',
    browserUi.status.includes('浏览器模式') && browserUi.check.disabled &&
    browserUi.toggle.disabled && !browserUi.openRelease.visible &&
    !browserUi.buttons.download.visible && !browserUi.buttons.install.visible);
  await run(`window.__updateMock.setDesktopEnabled(true); true`);

  console.log('\n八、迟到读取不覆盖新事件');
  await push(snap({ state: 'available', info: infoOf({ version: '1.1.1', notes: '旧版本说明' }) }));
  await run(`window.__updateMock.deferRead(); AppShell.showPage('editor'); true`);
  await sleep(80);
  await run(`AppShell.showPage('about'); true`);
  await sleep(120);
  await push(snap({ state: 'available', info: infoOf({ version: '1.1.2', notes: '新事件说明' }) }));
  await run(`window.__updateMock.resolveRead(${JSON.stringify(snap({
    state: 'none', lastCheckAt: 1766700000000
  }))}); true`);
  await sleep(160);
  const race = await ui();
  check('迟到的旧快照读取不覆盖较新的推送事件',
    race.card && race.targetVersion === 'v1.1.2' && race.notes === '新事件说明' &&
    race.status.includes('v1.1.2'), JSON.stringify({
      card: race.card, version: race.targetVersion, status: race.status
    }));

  console.log('\n九、中英文切换与键盘焦点');
  await push(snap({ state: 'available', info: infoOf({ version: '1.1.2', notes: 'Bug fixes and performance improvements.' }) }));
  await run(`AppLanguage.setLang('en'); true`);
  await sleep(200);
  const enUi = await ui();
  check('英文模式静态与动态文案切换且无中文残留',
    enUi.sectionText.includes('App updates') && enUi.sectionText.includes('Current version') &&
    enUi.status.includes('New version v1.1.2 is available') &&
    enUi.checkLabel === 'Check for updates' && enUi.buttons.download.text === 'Download update' &&
    enUi.buttons.later.text === 'Later' && enUi.notesAria === 'Release notes' &&
    !/[\u4e00-\u9fff]/.test(enUi.sectionText), enUi.sectionText.slice(0, 160));
  await push(snap({ state: 'error', errorCode: 'network', error: 'fetch failed' }));
  const enError = await ui();
  check('英文错误文案与静态说明完整',
    enError.errorMessage.includes('Network error') &&
    !/[\u4e00-\u9fff]/.test(enError.errorMessage) &&
    !/[\u4e00-\u9fff]/.test(enError.sectionText));
  await run(`AppLanguage.setLang('zh'); true`);
  await sleep(180);
  await push(snap({ state: 'available', info: infoOf({ version: '1.1.2' }) }));
  const zhBack = await ui();
  check('切回中文后静态与动态文案恢复',
    zhBack.sectionText.includes('应用更新') && zhBack.checkLabel === '检查更新' &&
    zhBack.buttons.download.text === '下载更新');

  const focus = await run(`(async () => {
    const checkBtn = document.getElementById('update-check');
    checkBtn.focus();
    const focusedCheck = document.activeElement === checkBtn;
    const notes = document.getElementById('update-notes');
    notes.focus();
    const focusedNotes = document.activeElement === notes;
    return { focusedCheck, focusedNotes };
  })()`);
  check('键盘可聚焦检查按钮与更新说明', focus.focusedCheck && focus.focusedNotes, JSON.stringify(focus));

  console.log('\n十、代表截图');
  const baseAvailable = snap({ state: 'available', info: infoOf() });
  const enAvailable = snap({
    state: 'available',
    info: infoOf({ notes: 'Bug fixes and performance improvements.\nUpdated update flow and UI.' })
  });
  const progressSnapshot = snap({
    state: 'progress', info: infoOf(),
    progress: { percent: 42, transferred: 51840000, total: 123456789, bytesPerSecond: 5242880 }
  });
  const enProgress = snap({
    state: 'progress',
    info: infoOf({ notes: 'Bug fixes and performance improvements.' }),
    progress: { percent: 68, transferred: 83886080, total: 123456789, bytesPerSecond: 3145728 }
  });
  const downloadedSnapshot = snap({ state: 'downloaded', info: infoOf(), canInstall: true });
  const enDownloaded = snap({
    state: 'downloaded',
    info: infoOf({ notes: 'Bug fixes and performance improvements.' }),
    canInstall: true
  });
  const errorSnapshot = snap({
    state: 'error', errorCode: 'network', error: 'connect ECONNREFUSED 140.82.112.3:443', info: infoOf()
  });
  const enErrorSnapshot = snap({
    state: 'error', errorCode: 'network', error: 'connect ECONNREFUSED 140.82.112.3:443',
    info: infoOf({ notes: 'Bug fixes and performance improvements.' })
  });
  const backupErrorSnapshot = snap({
    state: 'downloaded', info: infoOf(), canInstall: true,
    errorCode: 'backup', error: '备份校验失败：磁盘空间不足'
  });
  const portableSnapshot = snap({ mode: 'portable', state: 'available', info: infoOf() });
  const longShot = snap({
    state: 'available',
    info: infoOf({ notes: longNotes })
  });

  await captureScenario('update-1180x760-zh-light-available.png', {
    width: 1180, height: 760, lang: 'zh', theme: 'mist', snapshot: baseAvailable
  });
  await captureScenario('update-1180x760-en-dark-available.png', {
    width: 1180, height: 760, lang: 'en', theme: 'midnight', snapshot: enAvailable
  });
  await captureScenario('update-820x560-zh-light-available.png', {
    width: 820, height: 560, lang: 'zh', theme: 'mist', snapshot: baseAvailable
  });
  await captureScenario('update-820x560-en-dark-available.png', {
    width: 820, height: 560, lang: 'en', theme: 'midnight', snapshot: enAvailable
  });
  await captureScenario('update-1180x760-zh-light-progress.png', {
    width: 1180, height: 760, lang: 'zh', theme: 'mist', snapshot: progressSnapshot
  });
  await captureScenario('update-820x560-en-light-progress.png', {
    width: 820, height: 560, lang: 'en', theme: 'mist', snapshot: enProgress
  });
  await captureScenario('update-1180x760-zh-light-downloaded.png', {
    width: 1180, height: 760, lang: 'zh', theme: 'mist', snapshot: downloadedSnapshot
  });
  await captureScenario('update-1180x760-en-dark-downloaded.png', {
    width: 1180, height: 760, lang: 'en', theme: 'midnight', snapshot: enDownloaded
  });
  await captureScenario('update-1180x760-zh-light-error.png', {
    width: 1180, height: 760, lang: 'zh', theme: 'mist', snapshot: errorSnapshot
  });
  await captureScenario('update-820x560-en-light-error.png', {
    width: 820, height: 560, lang: 'en', theme: 'mist', snapshot: enErrorSnapshot
  });
  await captureScenario('update-1180x760-zh-dark-backup-failure.png', {
    width: 1180, height: 760, lang: 'zh', theme: 'midnight', snapshot: backupErrorSnapshot
  });
  await captureScenario('update-1180x760-zh-light-portable.png', {
    width: 1180, height: 760, lang: 'zh', theme: 'mist', snapshot: portableSnapshot
  });
  await captureScenario('update-820x560-zh-light-long-notes.png', {
    width: 820, height: 560, lang: 'zh', theme: 'mist', snapshot: longShot
  });

  await run(`AppLanguage.setLang('zh'); Theme.apply({ preset: 'mist' }); true`);
  await resize(1180, 760);

  check('运行期间无未处理的页面脚本错误', pageErrors.length === 0, pageErrors.join(' | '));

  console.log('\n' + '-'.repeat(56));
  console.log(`关于页应用更新集成测试: ${pass + fail} 项 · 通过 ${pass} · 失败 ${fail}`);
  console.log('临时目录: ' + TMP);
  console.log('-'.repeat(56));
}

const watchdog = setTimeout(() => {
  console.error('\n✗ 测试超时（240s）');
  app.exit(1);
}, 240000);

app.whenReady()
  .then(main)
  .catch(err => {
    fail += 1;
    console.error('  ✗ 测试异常: ' + (err && err.stack ? err.stack : err));
    if (pageErrors.length) console.error('  页面错误: ' + pageErrors.join(' | '));
  })
  .then(() => {
    clearTimeout(watchdog);
    app.exit(fail ? 1 : 0);
  });
