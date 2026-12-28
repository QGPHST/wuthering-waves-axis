/* ============================================================
 * Electron 集成测试 · 设置页手柄绑定与测试面板（CSP-4）
 *
 * 使用临时测试页（不修改 index.html / 主进程 / preload）加载真实
 * css/style.css、css/settings-gamepad.css、js/i18n.js、js/theme.js、
 * js/gamepad-settings-model.js 与 js/app-settings-gamepad.js，
 * 注入可控制的模拟适配器，覆盖:
 *   挂载/卸载、旧配置兼容、输入源与图例独立、设备管理与同名设备
 *   捕获单键/组合键/取消/清除/恢复默认/冲突、保存增量与失败回滚
 *   无设备、断开重连、原生服务不可用、浏览器模式
 *   测试面板高亮/组合结果/扳机滞回/忙碌禁止/失焦切页/迟到异步
 *   30 轮开关与重复挂载；中英文、多主题、820×560 / 1180×760 截图
 *
 * 运行: electron tests/e2e/gamepad-settings.test.js
 * 可选 CSP4_SCREENSHOT_DIR=docs/1.1.0/gamepad/CSP-4-evidence 输出截图。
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
const { pathToFileURL } = require('url');

const ROOT = path.resolve(__dirname, '..', '..');
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'wwaxis-gamepad-settings-e2e-'));
const SHOT_DIR = process.env.CSP4_SCREENSHOT_DIR ? path.resolve(process.env.CSP4_SCREENSHOT_DIR) : '';

app.commandLine.appendSwitch('force-device-scale-factor', '1');
app.commandLine.appendSwitch('disable-backgrounding-occluded-windows');
app.commandLine.appendSwitch('disable-renderer-backgrounding');
app.setPath('userData', path.join(TMP, 'userData'));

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

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const toUrl = rel => pathToFileURL(path.join(ROOT, rel)).href;

/* ---------- 测试页与模拟适配器 ---------- */

const HARNESS_SCRIPT = `
(function () {
  'use strict';
  var clone = function (v) { return v === undefined ? undefined : JSON.parse(JSON.stringify(v)); };
  var DEFAULT_SETTINGS = {
    source: 'keyboard', legend: 'auto', device: 'auto', press: 0.3, release: 0.15, chordMs: 80,
    bindings: {
      normal: 'west', heavy: 'west', resonance: 'north', ultimate: 'rt', echo: 'lb+west',
      dodge: 'rb', jump: 'south', switch: ['up', 'right', 'down'], assist: '', note: ''
    }
  };
  var XBOX = { sessionId: 'x1', name: 'Xbox Controller', family: 'xbox' };
  var PS = { sessionId: 'p1', name: 'DualSense', family: 'playstation' };
  var state = {
    settings: clone(DEFAULT_SETTINGS), devices: [clone(XBOX), clone(PS)], selectedId: '',
    available: true, reason: '', testing: false, pressed: [], triggers: { lt: 0, rt: 0 },
    busy: false, playing: false, recording: false, browser: false, disconnected: false,
    calls: [], listeners: [], saveFail: false, failStart: false, failRescan: false, failSelect: false,
    deferStart: false, pendingStart: null, saveDelay: 0
  };
  function record(name, arg) { state.calls.push(arg === undefined ? [name] : [name, clone(arg)]); }
  function snapshot() {
    return clone({
      settings: state.settings, devices: state.devices, selectedId: state.selectedId,
      available: state.available, reason: state.reason, testing: state.testing,
      pressed: state.pressed, triggers: state.triggers, busy: state.busy,
      playing: state.playing, recording: state.recording, browser: state.browser, disconnected: state.disconnected
    });
  }
  function emit(patch) {
    state.listeners.slice().forEach(function (fn) {
      try { fn(clone(patch)); } catch (err) { /* ignore */ }
    });
  }
  var adapter = {
    getState: function () { record('getState'); return Promise.resolve(snapshot()); },
    save: function (patch) {
      record('save', patch);
      var run = function () {
        if (state.saveFail) return Promise.reject(new Error('disk full'));
        Object.keys(patch).forEach(function (key) {
          if (key === 'bindings') state.settings.bindings = clone(patch.bindings);
          else state.settings[key] = patch[key];
        });
        return Promise.resolve(snapshot());
      };
      if (state.saveDelay > 0) {
        return new Promise(function (resolve, reject) {
          setTimeout(function () { run().then(resolve, reject); }, state.saveDelay);
        });
      }
      return run();
    },
    selectDevice: function (id) {
      record('selectDevice', id);
      if (state.failSelect) return Promise.reject(new Error('select failed'));
      if (id && !state.devices.some(function (d) { return d.sessionId === id; })) return Promise.reject(new Error('missing device'));
      state.selectedId = id || '';
      return Promise.resolve(snapshot());
    },
    rescan: function () {
      record('rescan');
      if (state.failRescan) return Promise.reject(new Error('scan failed'));
      return Promise.resolve(snapshot());
    },
    startTest: function () {
      record('startTest');
      if (state.failStart) return Promise.reject(new Error('start failed'));
      if (state.deferStart) {
        return new Promise(function (resolve) { state.pendingStart = resolve; });
      }
      state.testing = true;
      return Promise.resolve(snapshot());
    },
    stopTest: function () { record('stopTest'); state.testing = false; return Promise.resolve({ ok: true }); },
    subscribe: function (fn) {
      record('subscribe');
      state.listeners.push(fn);
      return function () {
        record('unsubscribe');
        var index = state.listeners.indexOf(fn);
        if (index >= 0) state.listeners.splice(index, 1);
      };
    }
  };
  function resolveStart() {
    var fn = state.pendingStart;
    state.pendingStart = null;
    state.testing = true;
    if (fn) fn(snapshot());
    return true;
  }
  function reset(overrides) {
    var o = overrides || {};
    AppSettingsGamepad.unmount();
    state.settings = Object.assign(clone(DEFAULT_SETTINGS), clone(o.settings || {}));
    if (o.source) state.settings.source = o.source;
    state.devices = o.devices === undefined ? [clone(XBOX), clone(PS)] : clone(o.devices);
    state.selectedId = o.selectedId || '';
    state.available = o.available === undefined ? true : !!o.available;
    state.reason = o.reason || '';
    state.testing = false;
    state.pressed = [];
    state.triggers = { lt: 0, rt: 0 };
    state.busy = !!o.busy;
    state.playing = !!o.playing;
    state.recording = !!o.recording;
    state.browser = !!o.browser;
    state.disconnected = !!o.disconnected;
    state.saveFail = false;
    state.failStart = false;
    state.failRescan = false;
    state.failSelect = false;
    state.deferStart = false;
    state.pendingStart = null;
    state.saveDelay = 0;
    state.calls.length = 0;
    state.listeners.length = 0;
    var mounted = AppSettingsGamepad.mount(document.getElementById('gp-mount'), o.noAdapter ? null : adapter);
    return !!mounted;
  }
  function press(code) {
    if (state.pressed.indexOf(code) < 0) state.pressed.push(code);
    if (code === 'lt' || code === 'rt') state.triggers[code] = 1;
    emit({ pressed: clone(state.pressed), triggers: clone(state.triggers), events: [{ type: 'down', code: code }] });
    return true;
  }
  function release(code) {
    state.pressed = state.pressed.filter(function (c) { return c !== code; });
    if (code === 'lt' || code === 'rt') state.triggers[code] = 0;
    emit({ pressed: clone(state.pressed), triggers: clone(state.triggers), events: [{ type: 'up', code: code }] });
    return true;
  }
  function trigger(code, value) {
    state.triggers[code] = value;
    emit({ triggers: clone(state.triggers), events: [{ type: 'analog', code: code, value: value }] });
    return true;
  }
  var api = {
    state: state, adapter: adapter, defaults: DEFAULT_SETTINGS, xbox: XBOX, ps: PS,
    reset: reset, press: press, release: release, trigger: trigger, resolveStart: resolveStart,
    calls: function () { return clone(state.calls); },
    resetCalls: function () { state.calls.length = 0; return true; },
    listenerCount: function () { return state.listeners.length; },
    setDevices: function (devices) {
      state.devices = clone(devices);
      if (state.selectedId && !state.devices.some(function (d) { return d.sessionId === state.selectedId; })) state.selectedId = '';
      emit({ devices: state.devices, selectedId: state.selectedId });
      return true;
    },
    setAvailable: function (available, reason) {
      state.available = !!available; state.reason = reason || '';
      emit({ available: state.available, reason: state.reason }); return true;
    },
    setBusy: function (patch) { Object.assign(state, patch); emit(patch); return true; },
    setSaveFail: function (v) { state.saveFail = !!v; return true; },
    setFailStart: function (v) { state.failStart = !!v; return true; },
    setFailRescan: function (v) { state.failRescan = !!v; return true; },
    setFailSelect: function (v) { state.failSelect = !!v; return true; },
    setDeferStart: function (v) { state.deferStart = !!v; return true; },
    disconnect: function () {
      state.devices = []; state.selectedId = ''; state.testing = false;
      state.pressed = []; state.triggers = { lt: 0, rt: 0 }; state.disconnected = true;
      emit({ devices: [], selectedId: '', testing: false, pressed: [], triggers: { lt: 0, rt: 0 }, disconnected: true });
      return true;
    },
    reconnect: function (devices, selectedId) {
      state.devices = clone(devices); state.selectedId = selectedId || ''; state.disconnected = false;
      emit({ devices: state.devices, selectedId: state.selectedId, disconnected: false });
      return true;
    },
    mount: function () { return !!AppSettingsGamepad.mount(document.getElementById('gp-mount'), adapter); },
    unmount: function () { AppSettingsGamepad.unmount(); return true; },
    blur: function () { window.dispatchEvent(new Event('blur')); return true; },
    focus: function () { window.dispatchEvent(new Event('focus')); return true; },
    setLang: function (lang) { I18n.setLang(lang); return true; },
    setTheme: function (preset) {
      if (preset === 'midnight') Theme.apply({ preset: 'midnight' });
      else if (preset === 'dawn') Theme.apply({ preset: 'dawn' });
      else if (preset === 'custom') Theme.apply({ bg: '#10203a', accent: '#7c5cff' });
      else Theme.apply({ preset: 'mist' });
      return true;
    },
    setupShot: async function (cfg) {
      I18n.setLang(cfg.lang || 'zh');
      api.setTheme(cfg.theme || 'light');
      reset({
        source: cfg.source || 'keyboard', selectedId: cfg.selectedId || '',
        devices: cfg.noDevice ? [] : undefined, disconnected: !!cfg.disconnected,
        settings: cfg.settings || undefined
      });
      await new Promise(function (r) { setTimeout(r, 90); });
      var sc = document.querySelector('.page-scroll');
      if (sc) sc.scrollTop = cfg.scrollTop || 0;
      if (cfg.test) {
        document.querySelector('[data-gp="test-toggle"]').click();
        await new Promise(function (r) { setTimeout(r, 90); });
        press('lb'); press('west'); trigger('lt', 0.62); trigger('rt', 0.2);
        await new Promise(function (r) { setTimeout(r, 70); });
        var panel = document.querySelector('[data-gp="test-panel"]');
        if (sc && panel) {
          var top = panel.getBoundingClientRect().top - sc.getBoundingClientRect().top + sc.scrollTop;
          sc.scrollTop = Math.max(0, top - 96);
        }
      }
      return true;
    }
  };
  window.__gp = api;
  I18n.init();
  api.setTheme('light');
  reset({});
})();
`;

function harnessHtml(withGlyphs) {
  const glyphCss = withGlyphs ? `<link rel="stylesheet" href="${toUrl('css/gamepad-glyphs.css')}">\n` : '';
  const glyphJs = withGlyphs ? `<script src="${toUrl('js/gamepad-glyphs.js')}"></script>\n` : '';
  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<title>WWAxis CSP-4 Gamepad Settings Harness</title>
<link rel="stylesheet" href="${toUrl('css/style.css')}">
${glyphCss}<link rel="stylesheet" href="${toUrl('css/settings-gamepad.css')}">
</head>
<body>
<div class="page page-settings active" id="page">
  <div class="page-scroll settings-page">
    <h2 class="page-title">设置</h2>
    <section class="settings-section">
      <h3>播放与跟随</h3>
      <div id="gp-mount"></div>
    </section>
  </div>
</div>
<script src="${toUrl('js/i18n.js')}"></script>
<script src="${toUrl('js/theme.js')}"></script>
${glyphJs}<script src="${toUrl('js/gamepad-settings-model.js')}"></script>
<script src="${toUrl('js/app-settings-gamepad.js')}"></script>
<script>${HARNESS_SCRIPT}</script>
</body>
</html>`;
}

const harnessPath = path.join(TMP, 'gamepad-harness.html');
fs.writeFileSync(harnessPath, harnessHtml(true), 'utf8');
const fallbackPath = path.join(TMP, 'gamepad-fallback.html');
fs.writeFileSync(fallbackPath, harnessHtml(false), 'utf8');

/* ---------- 页面工具 ---------- */

let win = null;
const run = code => win.webContents.executeJavaScript(code);

async function waitFor(script, timeout = 8000) {
  const started = Date.now();
  let last = null;
  while (Date.now() - started < timeout) {
    try {
      last = await run(script);
      if (last) return last;
    } catch (err) {
      last = err.message;
    }
    await sleep(50);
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
  await sleep(140);
}

const UI_QUERY = `(() => {
  const root = document.querySelector('[data-gp="root"]');
  if (!root) return { missing: true };
  const q = sel => root.querySelector(sel);
  const txt = el => el ? (el.textContent || '').trim() : '';
  const hidden = el => !el || el.hidden || getComputedStyle(el).display === 'none';
  const btn = el => el ? { text: txt(el), disabled: !!el.disabled, active: el.classList.contains('is-active'),
    capturing: el.classList.contains('is-capturing'), conflict: el.classList.contains('is-conflict'),
    pressed: el.getAttribute('aria-pressed') } : null;
  const seg = group => Array.from(root.querySelectorAll('[data-gp="' + group + '"]')).map(el => ({
    value: el.dataset.value, text: txt(el), disabled: !!el.disabled,
    active: el.classList.contains('is-active'), pressed: el.getAttribute('aria-pressed')
  }));
  const binds = {};
  root.querySelectorAll('[data-bind-row]').forEach(row => {
    binds[row.dataset.bindRow] = {
      label: txt(row.querySelector('.gp-bind-name')),
      text: txt(row.querySelector('[data-gp="bind"]')),
      disabled: !!row.querySelector('[data-gp="bind"]').disabled,
      capturing: row.querySelector('[data-gp="bind"]').classList.contains('is-capturing'),
      conflict: row.querySelector('[data-gp="bind"]').classList.contains('is-conflict'),
      pressed: row.querySelector('[data-gp="bind"]').getAttribute('aria-pressed'),
      clearDisabled: !!row.querySelector('[data-gp="clear-bind"]').disabled,
      warnHidden: row.querySelector('[data-gp="bind-warn"]').hidden
    };
  });
  const keys = {};
  root.querySelectorAll('.gp-test-key').forEach(el => {
    keys[el.dataset.code] = { text: el.dataset.label || txt(el), down: el.classList.contains('is-down'),
      glyph: !!el.querySelector('.gp-glyph'), current: !!el.querySelector('.gp-glyph.is-current') };
  });
  const trig = code => {
    const box = root.querySelector('[data-gp="trigger-' + code + '"]');
    if (!box) return null;
    return {
      name: txt(box.querySelector('[data-gp="trigger-name"]')),
      val: txt(box.querySelector('[data-gp="trigger-val"]')),
      width: box.querySelector('[data-gp="trigger-fill"]').style.width,
      press: box.querySelector('[data-gp="trigger-press"]').style.left,
      release: box.querySelector('[data-gp="trigger-release"]').style.left,
      down: box.classList.contains('is-down')
    };
  };
  const select = q('[data-gp="device-select"]');
  return {
    missing: false,
    headTitle: txt(q('.gp-head-title')),
    pill: txt(q('[data-gp="status"]')),
    pillClass: q('[data-gp="status"]').className,
    statusDetail: txt(q('[data-gp="status-detail"]')),
    sourceBtns: seg('source'),
    legendBtns: seg('legend'),
    sourceNote: txt(q('[data-gp="source-note"]')),
    deviceSelect: {
      disabled: !!select.disabled, value: select.value,
      options: Array.from(select.options).map(o => ({ value: o.value, text: o.textContent.trim() }))
    },
    rescan: btn(q('[data-gp="rescan"]')),
    binds,
    bindNote: txt(q('[data-gp="bind-note"]')),
    conflictsHidden: q('[data-gp="conflicts"]').hidden,
    conflicts: txt(q('[data-gp="conflicts"]')),
    resetDisabled: !!q('[data-gp="reset-bindings"]').disabled,
    testToggle: btn(q('[data-gp="test-toggle"]')),
    testPanelHidden: q('[data-gp="test-panel"]').hidden,
    testNotice: txt(q('.gp-test-notice')),
    testNote: txt(q('[data-gp="test-note"]')),
    testPressed: txt(q('[data-gp="test-pressed"]')),
    testResult: txt(q('[data-gp="test-result"]')),
    keys, lt: trig('lt'), rt: trig('rt'),
    press: { value: q('[data-gp="press"]').value, disabled: !!q('[data-gp="press"]').disabled },
    release: { value: q('[data-gp="release"]').value, disabled: !!q('[data-gp="release"]').disabled },
    chordMs: { value: q('[data-gp="chordMs"]').value, disabled: !!q('[data-gp="chordMs"]').disabled },
    advErrorHidden: q('[data-gp="adv-error"]').hidden,
    advError: txt(q('[data-gp="adv-error"]')),
    msgHidden: q('[data-gp="status-msg"]').hidden,
    msg: txt(q('[data-gp="status-msg"]')),
    msgClass: q('[data-gp="status-msg"]').className,
    roots: document.querySelectorAll('[data-gp="root"]').length,
    lang: document.documentElement.lang
  };
})()`;

async function ui() {
  return run(UI_QUERY);
}

async function click(selector) {
  await run(`(() => { const el = document.querySelector(${JSON.stringify(selector)}); if (!el) return false; el.click(); return true; })()`);
  await sleep(70);
}

async function changeInput(gp, value) {
  await run(`(() => {
    const el = document.querySelector('[data-gp="${gp}"]');
    if (!el) return false;
    el.value = ${JSON.stringify(String(value))};
    el.dispatchEvent(new Event('change', { bubbles: true }));
    return true;
  })()`);
  await sleep(90);
}

function callsOf(list, name) {
  return list.filter(item => item[0] === name).map(item => item[1]);
}

/* ---------- 截图 ---------- */

async function captureScenario(name, cfg) {
  if (!SHOT_DIR) return;
  await resize(cfg.width, cfg.height);
  await run(`window.__gp.setupShot(${JSON.stringify(cfg)})`);
  await sleep(260);
  fs.mkdirSync(SHOT_DIR, { recursive: true });
  const png = (await win.webContents.capturePage()).toPNG();
  fs.writeFileSync(path.join(SHOT_DIR, name), png);
  console.log('  [截图] ' + name + ' (' + cfg.width + '×' + cfg.height + ', ' + cfg.lang + ', ' + cfg.theme + ')');
}

async function verifyTextFallback() {
  const fb = new BrowserWindow({
    width: 900, height: 700, show: false,
    webPreferences: { contextIsolation: false, sandbox: false, backgroundThrottling: false }
  });
  try {
    await fb.loadFile(fallbackPath);
    let ready = false;
    for (let i = 0; i < 100 && !ready; i += 1) {
      try { ready = await fb.webContents.executeJavaScript(`!!(window.__gp && document.querySelector('[data-gp="root"]'))`); } catch (err) { ready = false; }
      if (!ready) await sleep(50);
    }
    check('文字回退测试页就绪', ready === true);
    await fb.webContents.executeJavaScript(`(() => { window.__gp.reset({ selectedId: 'x1' }); return true; })()`);
    await sleep(140);
    await fb.webContents.executeJavaScript(`(() => { document.querySelector('[data-gp="test-toggle"]').click(); return true; })()`);
    await sleep(140);
    const info = await fb.webContents.executeJavaScript(`(() => {
      const root = document.querySelector('[data-gp="root"]');
      const keys = Array.from(root.querySelectorAll('.gp-test-key'));
      return { count: keys.length, glyphs: root.querySelectorAll('.gp-glyph').length,
        hasGlyphClass: keys.some(el => el.classList.contains('has-glyph')),
        text: keys.map(el => (el.textContent || '').trim()).join('|') };
    })()`);
    eq('未加载 GamepadGlyphs 时回退文字键帽', [info.count, info.glyphs, info.hasGlyphClass, info.text], [16, 0, false, 'A|B|X|Y|LB|RB|LT|RT|↑|←|↓|→|LS|RS|Back|Start']);
    await fb.webContents.executeJavaScript(`(() => { window.__gp.press('west'); return true; })()`);
    await sleep(80);
    const down = await fb.webContents.executeJavaScript(`document.querySelector('.gp-test-key[data-code="west"]').classList.contains('is-down')`);
    check('文字回退键帽按下仍高亮', down === true);
  } finally {
    if (!fb.isDestroyed()) fb.destroy();
  }
}

/* ---------- 主流程 ---------- */

async function main() {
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
      backgroundThrottling: false
    }
  });
  win.webContents.on('console-message', event => {
    const level = event && event.level;
    const message = event && event.message ? event.message : String(event);
    if ((level === 'error' || level === 3) && !/Failed to load resource/.test(message)) pageErrors.push(message);
  });
  await win.loadFile(harnessPath);
  const ready = await waitFor(`!!(window.__gp && document.querySelector('[data-gp="root"]'))`, 10000);
  if (!ready) throw new Error('测试页未就绪');
  await waitUntil(async () => (await ui()).pill === '已连接', '首次读取状态');
  await run('window.__gp.resetCalls()');

  /* ============ 一、挂载、旧配置与源/图例 ============ */
  console.log('\n一、挂载、旧配置兼容与输入源 / 图例');
  let s = await ui();
  eq('根节点挂载且仅一个实例', s.roots, 1);
  eq('标题与状态胶囊', [s.headTitle, s.pill], ['手柄', '已连接']);
  check('默认已连接摘要显示数量', s.statusDetail.includes('已连接：2 个手柄'), s.statusDetail);
  eq('四种输入设备模式', s.sourceBtns.map(b => [b.value, b.text, b.active]), [
    ['keyboard', '键盘与鼠标', true], ['gamepad', '手柄', false], ['auto', '自动识别', false], ['mixed', '键鼠与手柄混合', false]
  ]);
  check('旧用户默认键盘说明', s.sourceNote.includes('只读取键鼠'), s.sourceNote);
  eq('三种图例选项（默认自动）', s.legendBtns.map(b => [b.value, b.text, b.active]), [
    ['auto', '自动识别', true], ['xbox', 'Xbox', false], ['playstation', 'PlayStation', false]
  ]);
  eq('默认绑定标签（Xbox 回退）', {
    normal: s.binds.normal.text, heavy: s.binds.heavy.text, resonance: s.binds.resonance.text,
    ultimate: s.binds.ultimate.text, echo: s.binds.echo.text, dodge: s.binds.dodge.text,
    jump: s.binds.jump.text, switch1: s.binds.switch1.text, switch2: s.binds.switch2.text,
    switch3: s.binds.switch3.text, note: s.binds.note.text
  }, {
    normal: 'X', heavy: 'X', resonance: 'Y', ultimate: 'RT', echo: 'LB + X', dodge: 'RB',
    jump: 'A', switch1: '↑', switch2: '→', switch3: '↓', note: '未绑定'
  });
  eq('动作中文标签', [s.binds.normal.label, s.binds.echo.label, s.binds.note.label], ['普攻', '声骸', '手动确认（可选）']);
  eq('默认无冲突且说明可见', [s.conflictsHidden, s.binds.normal.conflict, s.binds.echo.conflict], [true, false, false]);
  check('绑定说明包含组合键共存规则', s.bindNote.includes('LB + X') && s.bindNote.includes('共用'), s.bindNote);
  eq('高级设置默认值', [s.press.value, s.release.value, s.chordMs.value], ['0.3', '0.15', '80']);
  eq('测试面板默认收起', [s.testPanelHidden, s.testToggle.text], [true, '打开测试']);
  eq('设备下拉含自动与两台设备', s.deviceSelect.options.map(o => o.value), ['', 'x1', 'p1']);
  await run('window.__gp.resetCalls()');
  await click('[data-gp="source"][data-value="mixed"]');
  s = await ui();
  let calls = await run('window.__gp.calls()');
  eq('切换输入源只保存 source 增量', callsOf(calls, 'save'), [{ source: 'mixed' }]);
  eq('切换输入源后高亮与说明更新', [s.sourceBtns.find(b => b.active).value, s.sourceNote.includes('同时读取')], ['mixed', true]);
  await run('window.__gp.resetCalls()');
  await click('[data-gp="legend"][data-value="playstation"]');
  s = await ui();
  calls = await run('window.__gp.calls()');
  eq('切换图例只保存 legend 增量且不改动作映射', [callsOf(calls, 'save'), s.binds.normal.text, s.binds.echo.text, s.binds.jump.text], [[{ legend: 'playstation' }], '□', 'L1 + □', '×']);
  await run('window.__gp.resetCalls()');
  await run(`(() => { const el = document.querySelector('[data-gp="legend"][data-value="auto"]'); el.click(); return true; })()`);
  await sleep(80);
  await run('window.__gp.resetCalls()');
  await run(`(() => { const sel = document.querySelector('[data-gp="device-select"]'); sel.value = 'p1'; sel.dispatchEvent(new Event('change', { bubbles: true })); return true; })()`);
  await sleep(120);
  s = await ui();
  calls = await run('window.__gp.calls()');
  eq('选择设备调用 selectDevice 并保存设备类别偏好', [callsOf(calls, 'selectDevice'), callsOf(calls, 'save')], [['p1'], [{ device: 'playstation' }]]);
  eq('选中 PS 设备后 auto 图例解析为 PS 标签', [s.statusDetail, s.binds.normal.text, s.binds.echo.text, s.deviceSelect.value], ['已连接：DualSense', '□', 'L1 + □', 'p1']);
  await run(`window.__gp.setDevices([{ sessionId: 'x1', name: 'Xbox Controller', family: 'xbox' }, { sessionId: 'x2', name: 'Xbox Controller', family: 'xbox' }]); window.__gp.state.selectedId = ''; true`);
  await sleep(90);
  s = await ui();
  eq('同名设备以下标区分', s.deviceSelect.options.map(o => o.text), ['自动选择手柄', 'Xbox Controller #1 · Xbox', 'Xbox Controller #2 · Xbox']);
  await run(`(() => { const sel = document.querySelector('[data-gp="device-select"]'); sel.value = 'x2'; sel.dispatchEvent(new Event('change', { bubbles: true })); return true; })()`);
  await sleep(120);
  calls = await run('window.__gp.calls()');
  eq('同名设备按 sessionId 精确选择', callsOf(calls, 'selectDevice').slice(-1), ['x2']);
  await run('window.__gp.resetCalls()');
  await click('[data-gp="rescan"]');
  await waitUntil(async () => (await ui()).msg.includes('已重新检测'), '重新检测提示');
  calls = await run('window.__gp.calls()');
  eq('重新检测调用 rescan 与 getState', [callsOf(calls, 'rescan').length, callsOf(calls, 'getState').length >= 1], [1, true]);
  await run('window.__gp.setFailRescan(true)');
  await run('window.__gp.resetCalls()');
  await click('[data-gp="rescan"]');
  await waitUntil(async () => (await ui()).msg.includes('重新检测失败'), '重新检测失败提示');
  s = await ui();
  check('重新检测失败显示错误且恢复按钮', s.msg.includes('scan failed') && !s.rescan.disabled, s.msg);

  /* ============ 二、键位捕获、清除、恢复默认与冲突 ============ */
  console.log('\n二、键位捕获、清除、恢复默认与冲突');
  await run('window.__gp.reset({ selectedId: "x1" })');
  await waitUntil(async () => (await ui()).pill === '已连接', '重置后状态');
  await run('window.__gp.resetCalls()');
  await click('[data-gp="bind"][data-action="normal"]');
  s = await ui();
  eq('进入捕获：按钮文案与提示', [s.binds.normal.capturing, s.binds.normal.text, s.binds.normal.pressed, s.bindNote.includes('正在捕获')], [true, '按下手柄按键…', 'true', true]);
  calls = await run('window.__gp.calls()');
  eq('捕获启动测试流并订阅', [callsOf(calls, 'startTest').length, await run('window.__gp.listenerCount()')], [1, 1]);
  await run('window.__gp.press("east")');
  await waitUntil(async () => (await ui()).binds.normal.text === 'B', '单键绑定完成');
  s = await ui();
  calls = await run('window.__gp.calls()');
  const normalPatch = callsOf(calls, 'save').pop();
  eq('单键绑定只提交 bindings 增量', [Object.keys(normalPatch), normalPatch.bindings.normal], [['bindings'], 'east']);
  eq('捕获完成后停止测试流并重订设备状态', [callsOf(calls, 'stopTest').length >= 1, callsOf(calls, 'unsubscribe').length >= 1, await run('window.__gp.listenerCount()')], [true, true, 1]);
  check('绑定成功提示', s.msg.includes('已绑定：B'), s.msg);
  await run('window.__gp.resetCalls()');
  await click('[data-gp="bind"][data-action="echo"]');
  await run('window.__gp.press("lb")');
  await sleep(60);
  s = await ui();
  eq('等待组合键时显示已按修饰键', [s.binds.echo.capturing, s.binds.echo.text], [true, 'LB + …']);
  await run('window.__gp.press("north")');
  await waitUntil(async () => !(await ui()).binds.echo.capturing, '组合键绑定完成');
  s = await ui();
  calls = await run('window.__gp.calls()');
  eq('组合键绑定保存 lb+north', [callsOf(calls, 'save').pop().bindings.echo, s.binds.echo.text], ['lb+north', 'LB + Y']);
  await run('window.__gp.release("north"); window.__gp.release("lb"); true');
  await run('window.__gp.resetCalls()');
  await click('[data-gp="bind"][data-action="dodge"]');
  await run('window.__gp.press("lt"); true');
  await sleep(40);
  await run('window.__gp.release("lt"); true');
  await waitUntil(async () => (await ui()).binds.dodge.text === 'LT', '修饰键单击绑定');
  calls = await run('window.__gp.calls()');
  eq('单独按下并松开修饰键得到单键绑定', callsOf(calls, 'save').pop().bindings.dodge, 'lt');
  await run('window.__gp.resetCalls()');
  await click('[data-gp="bind"][data-action="jump"]');
  await run('window.__gp.press("guide"); true');
  await sleep(70);
  s = await ui();
  check('guide 键被拒绝并提示', s.msg.includes('Guide') && s.binds.jump.capturing && s.binds.jump.text === '按下手柄按键…', s.msg);
  eq('guide 拒绝未保存', (await run('window.__gp.calls()')).filter(c => c[0] === 'save').length, 0);
  await run(`(() => { document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); return true; })()`);
  await sleep(90);
  s = await ui();
  calls = await run('window.__gp.calls()');
  eq('Esc 取消捕获并停止测试流', [s.binds.jump.capturing, s.binds.jump.text, s.msg, await run('window.__gp.listenerCount()'), callsOf(calls, 'stopTest').length >= 1, callsOf(calls, 'unsubscribe').length >= 1], [false, 'A', '已取消捕获', 1, true, true]);
  await click('[data-gp="bind"][data-action="jump"]');
  await click('.gp-head-title');
  s = await ui();
  eq('点击其他区域取消捕获并刷新按钮', [s.binds.jump.capturing, s.binds.jump.text, await run('window.__gp.listenerCount()')], [false, 'A', 1]);
  await click('[data-gp="bind"][data-action="jump"]');
  await run('window.__gp.blur()');
  await sleep(80);
  s = await ui();
  eq('窗口失焦取消捕获并解除订阅', [s.binds.jump.capturing, await run('window.__gp.listenerCount()')], [false, 0]);
  await run('window.__gp.focus()');
  await sleep(120);
  await run('window.__gp.resetCalls()');
  await click('[data-gp="clear-bind"][data-action="jump"]');
  s = await ui();
  calls = await run('window.__gp.calls()');
  eq('清除绑定保存空值并显示未绑定', [callsOf(calls, 'save').pop().bindings.jump, s.binds.jump.text, s.binds.jump.clearDisabled, s.msg], ['', '未绑定', true, '已清除绑定']);
  await run('window.__gp.resetCalls()');
  await click('[data-gp="bind"][data-action="jump"]');
  await run('window.__gp.press("west"); true');
  await waitUntil(async () => !(await ui()).binds.jump.capturing, '跳跃绑定 west');
  s = await ui();
  eq('与重击同键触发冲突提示', [s.binds.jump.conflict, s.binds.heavy.conflict, s.binds.normal.conflict, s.conflictsHidden, s.binds.jump.warnHidden, s.conflicts.includes('冲突')], [true, true, false, false, false, true]);
  check('冲突绑定提示含重复键位', s.msg.includes('存在重复键位'), s.msg);
  await run('window.__gp.resetCalls()');
  await click('[data-gp="reset-bindings"]');
  s = await ui();
  calls = await run('window.__gp.calls()');
  eq('恢复默认仅提交 bindings 且冲突清除', [Object.keys(callsOf(calls, 'save').pop()), s.binds.jump.text, s.binds.dodge.text, s.binds.normal.text, s.conflictsHidden, s.binds.jump.conflict], [['bindings'], 'A', 'RB', 'X', true, false]);
  await run('window.__gp.release("west"); true');

  /* ============ 三、设备状态与降级 ============ */
  console.log('\n三、设备状态、断开与降级');
  await run('window.__gp.reset({ selectedId: "x1" })');
  await waitUntil(async () => (await ui()).pill === '已连接', '重置已连接');
  await run('window.__gp.setAvailable(false, "sdl-missing"); true');
  await sleep(80);
  s = await ui();
  eq('原生服务不可用状态', [s.pill, s.pillClass.includes('gp-pill-error'), s.statusDetail.includes('sdl-missing')], ['不可用', true, true]);
  eq('不可用时仅键盘源可选', s.sourceBtns.map(b => [b.value, b.disabled]), [['keyboard', false], ['gamepad', true], ['auto', true], ['mixed', true]]);
  eq('不可用时禁用捕获/检测/测试（高级阈值仍可编辑）', [s.binds.normal.disabled, s.rescan.disabled, s.deviceSelect.disabled, s.press.disabled, s.testToggle.disabled], [true, true, true, false, true]);
  await run('window.__gp.setAvailable(true, ""); true');
  await sleep(80);
  await run('window.__gp.setDevices([]); true');
  await sleep(80);
  s = await ui();
  eq('无设备状态与提示', [s.pill, s.statusDetail.includes('未检测到手柄'), s.testNote.includes('未检测到手柄'), s.binds.normal.disabled, s.testToggle.disabled], ['未连接', true, true, true, true]);
  await run('window.__gp.setDevices([{ sessionId: "x1", name: "Xbox Controller", family: "xbox" }]); window.__gp.state.selectedId = "x1"; true');
  await sleep(90);
  await run('window.__gp.reset({ selectedId: "x1" })');
  await waitUntil(async () => (await ui()).pill === '已连接', '重连后已连接');
  await click('[data-gp="test-toggle"]');
  await waitUntil(async () => !(await ui()).testPanelHidden, '打开测试');
  await run('window.__gp.resetCalls()');
  await run('window.__gp.disconnect()');
  await sleep(120);
  s = await ui();
  calls = await run('window.__gp.calls()');
  eq('拔线后结束测试、重订设备状态并提示断开', [s.testPanelHidden, s.pill, s.statusDetail.includes('已断开'), s.msg.includes('手柄已断开'), callsOf(calls, 'stopTest').length >= 1, callsOf(calls, 'unsubscribe').length >= 1, await run('window.__gp.listenerCount()')], [true, '未连接', true, true, true, true, 1]);
  await run('window.__gp.reconnect([{ sessionId: "p1", name: "DualSense", family: "playstation" }], "p1")');
  await sleep(100);
  s = await ui();
  eq('重连后恢复已连接状态', [s.pill, s.statusDetail, s.binds.normal.text], ['已连接', '已连接：DualSense', '□']);
  await run('window.__gp.reset({ noAdapter: true })');
  await sleep(100);
  s = await ui();
  eq('无适配器（浏览器）仅保留键鼠设置', [s.pill, s.statusDetail.includes('浏览器'), s.sourceBtns.map(b => b.disabled), s.press.disabled, s.binds.normal.disabled], ['浏览器版', true, [false, true, true, true], true, true]);
  await run('window.__gp.reset({ settings: { source: "bogus", bindings: { normal: "guide", extraAction: "west" } } })');
  await sleep(100);
  s = await ui();
  eq('旧配置非法值安全回落且保留默认', [s.sourceBtns.find(b => b.active).value, s.binds.normal.text], ['keyboard', 'X']);

  /* ============ 四、测试面板 ============ */
  console.log('\n四、测试面板与只读保护');
  await run('window.__gp.reset({ selectedId: "x1" })');
  await waitUntil(async () => (await ui()).pill === '已连接', '测试前状态');
  await run('window.__gp.resetCalls()');
  await click('[data-gp="test-toggle"]');
  await waitUntil(async () => !(await ui()).testPanelHidden, '测试面板展开');
  s = await ui();
  calls = await run('window.__gp.calls()');
  eq('打开测试调用 startTest 并订阅', [callsOf(calls, 'startTest').length, await run('window.__gp.listenerCount()'), s.testToggle.text], [1, 1, '关闭测试']);
  check('测试提示声明不推进轴、不写入录制', s.testNotice.includes('不会推进当前轴') && s.testNotice.includes('不会写入录制'), s.testNotice);
  eq('测试键帽 16 键（GamepadGlyphs 图例与文案）', [Object.keys(s.keys).length, Object.values(s.keys).every(k => k.glyph), s.keys.south.text, s.keys.west.text, s.keys.lt.text, s.keys.rt.text, s.keys.up.text], [16, true, 'A', 'X', 'LT', 'RT', '↑']);
  eq('初始测试显示占位', [s.testPressed, s.testResult, s.lt.val, s.rt.val], ['—', '—', '0%', '0%']);
  await run('window.__gp.press("west")');
  await sleep(70);
  s = await ui();
  eq('按下 X：键帽高亮、当前按键与普攻/重击结果', [s.keys.west.down, s.keys.west.current, s.testPressed, s.testResult.includes('普攻 (X)'), s.testResult.includes('重击 (X)')], [true, true, 'X', true, true]);
  await run('window.__gp.release("west")');
  await sleep(70);
  s = await ui();
  eq('松开 X 恢复正常显示', [s.keys.west.down, s.keys.west.current, s.testPressed, s.testResult], [false, false, '—', '—']);
  await run('window.__gp.press("lb"); window.__gp.press("west"); true');
  await sleep(70);
  s = await ui();
  eq('LB+X 组合结果优先显示声骸且不误触普攻', [s.keys.lb.down, s.keys.west.down, s.testPressed, s.testResult], [true, true, 'LB + X', '声骸 (LB + X)']);
  await run('window.__gp.release("west"); window.__gp.release("lb"); true');
  await run('window.__gp.trigger("lt", 0.2)');
  await sleep(60);
  s = await ui();
  eq('扳机低于按下阈值不高亮', [s.lt.val, s.lt.down, s.keys.lt.down, s.lt.width], ['20%', false, false, '20%']);
  await run('window.__gp.trigger("lt", 0.35)');
  await sleep(60);
  s = await ui();
  eq('扳机达到按下阈值高亮并进入当前按键', [s.lt.val, s.lt.down, s.keys.lt.down, s.testPressed], ['35%', true, true, 'LT']);
  await run('window.__gp.trigger("lt", 0.2)');
  await sleep(60);
  s = await ui();
  eq('扳机滞回区保持按下', [s.lt.val, s.lt.down], ['20%', true]);
  await run('window.__gp.trigger("lt", 0.1)');
  await sleep(60);
  s = await ui();
  eq('扳机低于释放阈值恢复', [s.lt.val, s.lt.down, s.testPressed], ['10%', false, '—']);
  eq('扳机阈值标记位置', [s.lt.press, s.lt.release, s.lt.name], ['30%', '15%', 'LT']);
  await run('window.__gp.resetCalls()');
  await changeInput('press', '0.5');
  await sleep(90);
  await run('window.__gp.trigger("rt", 0.4)');
  await sleep(60);
  s = await ui();
  eq('调整按下阈值后滞回即时生效', [s.rt.val, s.rt.down, s.rt.press], ['40%', false, '50%']);
  await run('window.__gp.trigger("rt", 0.55)');
  await sleep(60);
  s = await ui();
  eq('新阈值下 RT 达到 55% 高亮', [s.rt.val, s.rt.down, s.testPressed], ['55%', true, 'RT']);
  await changeInput('press', '0.3');
  await run('window.__gp.trigger("rt", 0)');
  await sleep(60);
  await run(`(() => { document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); return true; })()`);
  await sleep(100);
  s = await ui();
  calls = await run('window.__gp.calls()');
  eq('Esc 关闭测试并重订设备状态', [s.testPanelHidden, s.testToggle.text, s.msg, callsOf(calls, 'stopTest').length >= 1, callsOf(calls, 'unsubscribe').length >= 1, await run('window.__gp.listenerCount()')], [true, '打开测试', '测试已结束', true, true, 1]);
  await run('window.__gp.setBusy({ playing: true }); true');
  await sleep(80);
  s = await ui();
  eq('播放中禁止打开测试与捕获', [s.testToggle.disabled, s.testNote.includes('正在播放'), s.binds.normal.disabled], [true, true, true]);
  await run('window.__gp.setBusy({ playing: false, recording: true }); true');
  await sleep(80);
  s = await ui();
  eq('录制中禁止打开测试并提示', [s.testToggle.disabled, s.testNote.includes('正在录制'), s.binds.normal.disabled], [true, true, true]);
  await run('window.__gp.setBusy({ recording: false }); true');
  await sleep(80);
  await run('window.__gp.setDeferStart(true); true');
  await run('window.__gp.resetCalls()');
  await click('[data-gp="test-toggle"]');
  await sleep(80);
  await click('[data-gp="test-toggle"]');
  await sleep(80);
  await run('window.__gp.resolveStart()');
  await sleep(100);
  s = await ui();
  calls = await run('window.__gp.calls()');
  eq('迟到的 startTest 结果不重新打开测试', [s.testPanelHidden, await run('window.__gp.listenerCount()'), callsOf(calls, 'startTest').length, callsOf(calls, 'unsubscribe').length >= 1], [true, 1, 1, true]);
  await run('window.__gp.setDeferStart(false); true');
  await run('window.__gp.reset({ selectedId: "x1" })');
  await waitUntil(async () => (await ui()).pill === '已连接', '重置后再测');
  await click('[data-gp="test-toggle"]');
  await waitUntil(async () => !(await ui()).testPanelHidden, '再次打开测试');
  await run('window.__gp.setSaveFail(true); true');
  await changeInput('press', '0.4');
  s = await ui();
  eq('测试中保存失败回滚且保持测试面板', [s.press.value, s.msg.includes('保存失败'), s.testPanelHidden], ['0.3', true, false]);
  await run('window.__gp.setSaveFail(false); true');
  await click('[data-gp="test-toggle"]');
  await sleep(80);
  const names = (await run('window.__gp.calls()')).map(c => c[0]);
  const allowed = ['getState', 'save', 'selectDevice', 'rescan', 'startTest', 'stopTest', 'subscribe', 'unsubscribe'];
  check('全程仅调用约定适配器方法（无轴/录制/系统输入）', names.every(n => allowed.includes(n)), [...new Set(names)].join(','));
  const adapterKeys = await run('Object.keys(window.__gp.adapter)');
  check('测试适配器无 advance/record 能力', adapterKeys.every(k => allowed.includes(k)), adapterKeys.join(','));

  /* ============ 五、高级设置校验与回滚 ============ */
  console.log('\n五、高级设置校验、保存失败回滚');
  await run('window.__gp.reset({ selectedId: "x1" })');
  await waitUntil(async () => (await ui()).pill === '已连接', '高级设置前状态');
  await run('window.__gp.resetCalls()');
  await changeInput('press', '0.45');
  s = await ui();
  calls = await run('window.__gp.calls()');
  eq('合法按下阈值只提交 press 增量', [callsOf(calls, 'save').pop(), s.press.value], [{ press: 0.45 }, '0.45']);
  await run('window.__gp.resetCalls()');
  await changeInput('release', '0.5');
  s = await ui();
  calls = await run('window.__gp.calls()');
  eq('释放阈值不小于按下阈值时拒绝保存并提示', [s.advErrorHidden, s.advError.includes('释放阈值必须小于按下阈值'), callsOf(calls, 'save').length], [false, true, 0]);
  await changeInput('release', '0.2');
  s = await ui();
  calls = await run('window.__gp.calls()');
  eq('修正后恢复保存', [s.advErrorHidden, callsOf(calls, 'save').pop(), s.release.value], [true, { release: 0.2 }, '0.2']);
  await changeInput('chordMs', '10');
  s = await ui();
  eq('组合键时间低于 20ms 报错', [s.advErrorHidden, s.advError.includes('20–300'), (await run('window.__gp.calls()')).filter(c => c[0] === 'save').length], [false, true, 1]);
  await changeInput('chordMs', '80.5');
  s = await ui();
  eq('组合键时间非整数报错', [s.advErrorHidden, s.advError.includes('整数')], [false, true]);
  await run('window.__gp.resetCalls()');
  await changeInput('chordMs', '120');
  s = await ui();
  calls = await run('window.__gp.calls()');
  eq('合法组合键时间保存成功', [callsOf(calls, 'save').pop(), s.chordMs.value, s.advErrorHidden], [{ chordMs: 120 }, '120', true]);
  await run('window.__gp.resetCalls()');
  await run('window.__gp.setSaveFail(true); true');
  await click('[data-gp="source"][data-value="auto"]');
  s = await ui();
  eq('输入源保存失败回滚并提示', [s.sourceBtns.find(b => b.active).value, s.msg.includes('保存失败，已恢复原设置'), s.msg.includes('disk full')], ['keyboard', true, true]);
  await run('window.__gp.setSaveFail(true); true');
  await click('[data-gp="clear-bind"][data-action="normal"]');
  s = await ui();
  eq('绑定保存失败回滚', [s.binds.normal.text, s.msg.includes('保存失败')], ['X', true]);
  await run('window.__gp.setSaveFail(false); true');
  await run('window.__gp.setFailSelect(true); true');
  await run('window.__gp.resetCalls()');
  await run(`(() => { const sel = document.querySelector('[data-gp="device-select"]'); sel.value = 'p1'; sel.dispatchEvent(new Event('change', { bubbles: true })); return true; })()`);
  await sleep(120);
  s = await ui();
  check('设备选择失败提示错误', s.msg.includes('select failed'), s.msg);

  /* ============ 六、重复挂载、连续开关与切页失焦 ============ */
  console.log('\n六、重复挂载、30 轮开关与失焦切页');
  await run('window.__gp.reset({ selectedId: "x1" })');
  await waitUntil(async () => (await ui()).pill === '已连接', '重置后');
  await run('window.__gp.resetCalls()');
  await click('[data-gp="test-toggle"]');
  await waitUntil(async () => !(await ui()).testPanelHidden, '打开测试用于卸载');
  await run('window.__gp.mount()');
  await sleep(120);
  s = await ui();
  eq('重复挂载自动卸载旧实例', [s.roots, await run('window.__gp.listenerCount()')], [1, 1]);
  await run('window.__gp.unmount(); window.__gp.reset({ selectedId: "x1" })');
  await waitUntil(async () => (await ui()).pill === '已连接', '再次重置');
  await click('[data-gp="test-toggle"]');
  await waitUntil(async () => !(await ui()).testPanelHidden, '再次打开测试');
  await run('window.__gp.resetCalls()');
  await run('window.__gp.unmount()');
  await sleep(80);
  s = await ui();
  calls = await run('window.__gp.calls()');
  eq('卸载时停止测试、解除订阅并移除 DOM', [s.missing, callsOf(calls, 'stopTest').length >= 1, await run('window.__gp.listenerCount()'), await run('document.querySelectorAll("[data-gp=root]").length')], [true, true, 0, 0]);
  await run('window.__gp.reset({ selectedId: "x1" })');
  await waitUntil(async () => (await ui()).pill === '已连接', '30 轮前');
  // 这里只测反复挂载。隔离桌面焦点变化，后续失焦和切页测试仍使用原窗口。
  await require('./with-page-focus.js')(win, async () => {
    await run('window.__gp.resetCalls()');
    for (let i = 0; i < 30; i += 1) {
      await run('window.__gp.unmount(); window.__gp.mount(); true');
      await sleep(12);
      if (await run('window.__gp.listenerCount()') !== 1) { check('30 轮开关订阅稳定', false, '第 ' + (i + 1) + ' 轮监听数异常'); break; }
    }
    const calls30 = await run('window.__gp.calls()');
    const subCount = callsOf(calls30, 'subscribe').length;
    const unsubCount = callsOf(calls30, 'unsubscribe').length;
    eq('30 轮开关后订阅/取消订阅配对且仅 1 个实例', [subCount, unsubCount, await run('window.__gp.listenerCount()'), (await ui()).roots], [30, 30, 1, 1]);
  });
  await run('window.__gp.reset({ selectedId: "x1" })');
  await waitUntil(async () => (await ui()).pill === '已连接', '切页前');
  await click('[data-gp="test-toggle"]');
  await waitUntil(async () => !(await ui()).testPanelHidden, '切页前打开测试');
  await run(`(() => { document.getElementById('page').style.display = 'none'; return true; })()`);
  await waitUntil(async () => (await run('window.__gp.listenerCount()')) === 0, '隐藏页面后解除订阅');
  await require('./with-page-focus.js')(win, async () => {
    await run(`document.getElementById('page').style.display = ''; window.__gp.reset({ selectedId: "x1" })`);
    await waitUntil(async () => (await ui()).pill === '已连接', '页面恢复显示');
    await click('[data-gp="test-toggle"]');
    await waitUntil(async () => !(await ui()).testPanelHidden, '再次打开测试');
    await run(`window.__gp.blur()`);
  });
  await sleep(100);
  s = await ui();
  eq('窗口失焦结束测试并解除订阅', [s.testPanelHidden, s.msg.includes('已暂停手柄测试'), await run('window.__gp.listenerCount()')], [true, true, 0]);
  await run('window.__gp.focus()');
  await sleep(120);

  await verifyTextFallback();

  /* ============ 七、截图（中英文、多主题、窄窗口、设备面板） ============ */
  console.log('\n七、截图场景');
  await captureScenario('zh-light-1180x760.png', { width: 1180, height: 760, lang: 'zh', theme: 'light', selectedId: 'x1' });
  await captureScenario('zh-dark-1180x760.png', { width: 1180, height: 760, lang: 'zh', theme: 'midnight', selectedId: 'p1', source: 'mixed' });
  await captureScenario('zh-light-820x560.png', { width: 820, height: 560, lang: 'zh', theme: 'light', selectedId: 'x1' });
  await captureScenario('en-light-1180x760.png', { width: 1180, height: 760, lang: 'en', theme: 'light', selectedId: 'x1' });
  await captureScenario('en-dark-820x560.png', { width: 820, height: 560, lang: 'en', theme: 'midnight', selectedId: 'p1', source: 'mixed' });
  await captureScenario('zh-custom-1180x760.png', { width: 1180, height: 760, lang: 'zh', theme: 'custom', selectedId: 'x1' });
  await captureScenario('zh-device-test-1180x760.png', { width: 1180, height: 760, lang: 'zh', theme: 'light', selectedId: 'x1', test: true });
  await captureScenario('en-device-test-820x560.png', { width: 820, height: 560, lang: 'en', theme: 'light', selectedId: 'p1', test: true });
  await captureScenario('zh-no-device-1180x760.png', { width: 1180, height: 760, lang: 'zh', theme: 'light', noDevice: true });
  await captureScenario('zh-disconnected-1180x760.png', { width: 1180, height: 760, lang: 'zh', theme: 'midnight', noDevice: true, disconnected: true });
  await resize(1180, 760);
  await run('window.__gp.reset({ selectedId: "x1" })');
  await waitUntil(async () => (await ui()).pill === '已连接', '截图后恢复');
  await resize(820, 560);
  await run('window.__gp.reset({ selectedId: "x1" })');
  await sleep(120);
  const narrow = await run(`(() => {
    const page = document.querySelector('.page-scroll');
    const root = document.querySelector('[data-gp="root"]');
    const rect = root.getBoundingClientRect();
    return {
      pageScrollW: page.scrollWidth, pageClientW: page.clientWidth,
      rootRight: Math.round(rect.right), innerWidth: window.innerWidth,
      overflow: document.documentElement.scrollWidth > window.innerWidth
    };
  })()`);
  check('820×560 无横向溢出且模块不超出视口', narrow.pageScrollW <= narrow.pageClientW + 1 && narrow.rootRight <= narrow.innerWidth + 1 && !narrow.overflow, JSON.stringify(narrow));
  await resize(1180, 760);
  await run('window.__gp.reset({ selectedId: "x1" })');
  await sleep(120);
  const wide = await run(`(() => {
    const root = document.querySelector('[data-gp="root"]');
    const list = document.querySelector('.gp-bind-list');
    const cols = getComputedStyle(list).gridTemplateColumns.split(' ').length;
    return { rootW: Math.round(root.getBoundingClientRect().width), cols };
  })()`);
  check('1180×760 绑定列表双列且宽度正常', wide.cols === 2 && wide.rootW > 600, JSON.stringify(wide));

  /* ============ 汇总 ============ */
  check('页面运行期间无脚本错误', pageErrors.length === 0, pageErrors.join(' | '));
  console.log('\n' + '-'.repeat(56));
  console.log(`手柄设置集成测试: ${pass + fail} 项 · 通过 ${pass} · 失败 ${fail}`);
  if (fail) return app.exit(1);
  if (win && !win.isDestroyed()) win.destroy();
  await sleep(80);
  app.quit();
}

app.whenReady().then(() => {
  main().catch(err => {
    console.error('✗ 测试异常退出:', err && err.stack ? err.stack : err);
    app.exit(1);
  });
});

app.on('window-all-closed', () => { /* 由 main 统一退出 */ });
