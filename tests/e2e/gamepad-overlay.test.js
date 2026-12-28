/* ============================================================
 * Electron 集成测试 · 悬浮窗三布局手柄提示（CSP-6）
 *
 * 使用真实 overlay/overlay.html、overlay.css、skin.css、gamepad-glyphs.css、
 * js/gamepad-glyphs.js 与 overlay 脚本；通过临时 preload 注入 overlayAPI 快照
 * （不修改正式入口、不连接真实手柄、不启动 SDL 服务）。
 * 覆盖: Xbox / PS 完整、聚焦、极简；组合键与长按；连续同键；切人方向键与目标；
 *       跨角色、跨段、跨循环；缺图 / 无效 pad / 组件异常回退；F10 注释；
 *       图例与绑定刷新保留索引与滑动；断开暂停与重连恢复；透明 / 亮色底；
 *       980×200 / 562×115 与 125% / 150% 缩放；录制与编辑状态兼容。
 *
 * 运行: electron tests/e2e/gamepad-overlay.test.js
 * 可选 CSP6_SCREENSHOT_DIR=docs/1.1.0/gamepad/CSP-6-evidence 输出截图。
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
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'wwaxis-gamepad-overlay-e2e-'));
const SHOT_DIR = process.env.CSP6_SCREENSHOT_DIR ? path.resolve(process.env.CSP6_SCREENSHOT_DIR) : '';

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

/* ---------- 临时 preload: 注入 overlayAPI 快照 ---------- */

const PRELOAD_SOURCE = `
(() => {
  const handlers = {};
  const calls = [];
  const clone = value => value === undefined ? undefined : JSON.parse(JSON.stringify(value));
  const state = {
    overlay: {
      bgAlpha: 0.9, contentAlpha: 0.9, pointerAlpha: 1, pointerRatio: 0.3, scale: 1,
      animation: true, showCharName: true, layout: 'track', layoutsByWidth: {},
      sound: false, soundVolume: 0.5,
      appearance: { fontScale: 1, accent: '', hud: '', cardRadius: 0, cardHeight: 0 }
    },
    editing: false, compact: false, language: 'zh', iconStyle: 'game',
    runtime: null, record: { recording: false }, axis: null,
    follow: {
      requested: true, active: true, available: true, mode: 'input', running: true, backend: 'SDL3',
      gamepad: { source: 'gamepad', active: true, disconnected: false }
    }
  };
  function on(name, cb) { (handlers[name] || (handlers[name] = [])).push(cb); }
  function emit(name, payload) {
    (handlers[name] || []).slice().forEach(fn => {
      try { fn(clone(payload)); } catch (err) { console.error('[mock ' + name + ']', err); }
    });
  }
  function record(name, arg) {
    calls.push(arg === undefined ? [name] : [name, clone(arg)]);
  }
  window.overlayAPI = {
    getInit: () => Promise.resolve({
      settings: { overlay: clone(state.overlay) }, axis: state.axis, editing: state.editing,
      compact: state.compact, language: state.language, iconStyle: state.iconStyle,
      packs: [], follow: state.follow, runtime: state.runtime, record: state.record
    }),
    onAxis: cb => on('axis', cb),
    onEditing: cb => on('editing', cb),
    onSettings: cb => on('settings', cb),
    saveSettings: patch => {
      record('saveSettings', patch);
      Object.assign(state.overlay, patch || {});
      return Promise.resolve(clone(state.overlay));
    },
    setEditing: value => { record('setEditing', !!value); state.editing = !!value; return Promise.resolve(true); },
    setInteractive: value => { record('setInteractive', !!value); return Promise.resolve(true); },
    setCompact: value => { state.compact = !!value; emit('compact', !!value); return Promise.resolve(true); },
    onCompact: cb => on('compact', cb),
    setScale: value => { record('setScale', value); return Promise.resolve(true); },
    onScale: cb => on('scale', cb),
    closeOverlay: () => Promise.resolve(true),
    listAxes: () => Promise.resolve({ ok: true, files: [] }),
    switchAxis: () => Promise.resolve({ ok: false }),
    onHotkey: cb => on('hotkey', cb),
    getPlayHotkey: () => Promise.resolve({ action: 'play', hotkey: 'F7', label: 'F7' }),
    getHotkey: action => Promise.resolve({ action, hotkey: 'F7', label: 'F7' }),
    onHotkeyConfig: cb => on('hotkeyConfig', cb),
    getRuntime: () => Promise.resolve(clone(state.runtime)),
    control: (action, value) => { record('control', { action, value }); return Promise.resolve(clone(state.runtime)); },
    onState: cb => on('state', cb),
    onProgress: cb => on('progress', cb),
    onCountdown: cb => on('countdown', cb),
    onWarning: cb => on('warning', cb),
    onMonitor: cb => on('monitor', cb),
    onRecordState: cb => on('record', cb),
    recordStop: () => Promise.resolve(true),
    recordCancel: () => Promise.resolve(true),
    getRecordStatus: () => Promise.resolve(clone(state.record)),
    onLanguage: cb => on('language', cb),
    onIconStyle: cb => on('iconStyle', cb)
  };
  window.__ov = {
    emit: (name, payload) => { emit(name, payload); return true; },
    calls: () => clone(calls),
    resetCalls: () => { calls.length = 0; return true; },
    state: () => clone(state),
    setOverlay: patch => { Object.assign(state.overlay, patch || {}); return true; }
  };
})();
`;
const preloadPath = path.join(TMP, 'overlay-preload.js');
fs.writeFileSync(preloadPath, PRELOAD_SOURCE, 'utf8');

/* ---------- 轴与 pad 夹具 ---------- */

const TEAM = ['camellya', 'sanhua', 'shorekeeper'];
const ACT = { A: 'normal', E: 'resonance', Q: 'echo', H: 'heavy', R: 'ultimate' };
const DEFAULT_BINDINGS = {
  normal: 'west', heavy: 'west', resonance: 'north', ultimate: 'rt',
  echo: 'lb+west', dodge: 'rb', jump: 'south', switch: ['up', 'right', 'down']
};
const DURATION = { normal: 0.2, heavy: 0.3, dodge: 0.3, jump: 0.3, resonance: 1.6, echo: 0.1, assist: 1.2, ultimate: 2.8, switch: 0.5, note: 0.5 };

function withDuration(step) {
  const duration = step.type === 'switch' || step.type === 'note'
    ? DURATION[step.type] : (DURATION[step.action] || 0.5);
  return Object.assign({ duration }, step);
}

function buildLoop32() {
  const out = [];
  let cur = TEAM[0];
  for (const ch of '3AAEQHR 2AEHR 1EQAHAARAAH 2AEAHA 1AH'.split(' ').join('')) {
    if (/\d/.test(ch)) {
      cur = TEAM[Number(ch) - 1];
      out.push(withDuration({ type: 'switch', to: cur }));
    } else {
      out.push(withDuration({ type: 'skill', charId: cur, action: ACT[ch] }));
    }
  }
  return out;
}

const STARTUP4 = [
  withDuration({ type: 'skill', charId: 'shorekeeper', action: 'normal' }),
  withDuration({ type: 'skill', charId: 'shorekeeper', action: 'resonance' }),
  withDuration({ type: 'skill', charId: 'shorekeeper', action: 'echo' }),
  withDuration({ type: 'skill', charId: 'shorekeeper', action: 'ultimate' })
];

function baseAxis() {
  return {
    name: '原型 32 步循环',
    team: TEAM.slice(),
    startupSteps: STARTUP4.map(step => Object.assign({}, step)),
    loopSteps: buildLoop32(),
    loop: true
  };
}

function padOf(step, team, family, bindings) {
  if (!step || step.type === 'note' || step.action === 'assist') return null;
  if (step.type === 'switch') {
    const slot = team.indexOf(step.to) + 1;
    const binding = slot > 0 ? (bindings.switch || [])[slot - 1] : '';
    return binding ? { family, binding, hold: false } : null;
  }
  const binding = bindings[step.action];
  if (!binding) return null;
  return { family, binding, hold: step.action === 'heavy' };
}

function withPad(axis, family, overrides) {
  const bindings = Object.assign({}, DEFAULT_BINDINGS, overrides || {});
  const team = axis.team || [];
  const map = list => (list || []).map(step => {
    const pad = padOf(step, team, family, bindings);
    return pad ? Object.assign({}, step, { pad }) : Object.assign({}, step);
  });
  return Object.assign({}, axis, {
    startupSteps: map(axis.startupSteps),
    loopSteps: map(axis.loopSteps)
  });
}

const XBOX_AXIS = withPad(baseAxis(), 'xbox');
const PS_AXIS = withPad(baseAxis(), 'playstation');

/* ---------- 页面工具 ---------- */

let win = null;
const run = code => win.webContents.executeJavaScript(code);

async function waitFor(script, timeout = 6000) {
  const started = Date.now();
  let last = null;
  while (Date.now() - started < timeout) {
    try {
      last = await run(script);
      if (last) return last;
    } catch (err) {
      last = err.message;
    }
    await sleep(40);
  }
  return last;
}

async function resize(width, height) {
  win.setContentSize(width, height);
  const ok = await waitFor(`innerWidth === ${width} && innerHeight === ${height}`, 3000);
  if (!ok) throw new Error('窗口未调整到 ' + width + '×' + height);
  await waitFor(`Math.abs(parseFloat(getComputedStyle(document.getElementById('overlay-root')).getPropertyValue('--ui-scale')) - ${width / 980}) < 0.02`, 3000);
  await sleep(180);
}

async function setLayout(layout) {
  await setOverlay({ layout });
  await waitFor(`document.getElementById('overlay-root').dataset.layout === ${JSON.stringify(layout)}`, 2000);
  await sleep(120);
}

async function emit(name, payload) {
  await run(`window.__ov.emit(${JSON.stringify(name)}, ${JSON.stringify(payload)})`);
}

async function emitAxis(axis) {
  await emit('axis', axis);
  await sleep(280);
}

function loopState(index, extra) {
  return Object.assign({
    state: 'running', phase: 'loop', index, total: 32, loop: true, mode: 'input', step: null
  }, extra || {});
}

async function emitState(index, extra, wait) {
  await emit('state', loopState(index, extra));
  await sleep(wait == null ? 320 : wait);
}

async function setOverlay(patch) {
  await run(`(() => {
    window.__ov.setOverlay(${JSON.stringify(patch)});
    window.__ov.emit('settings', ${JSON.stringify(patch)});
    return true;
  })()`);
  await sleep(220);
}

async function setEditing(value) {
  await emit('editing', !!value);
  await sleep(180);
}

async function shot(name) {
  if (!SHOT_DIR) return;
  fs.mkdirSync(SHOT_DIR, { recursive: true });
  const image = await win.webContents.capturePage();
  fs.writeFileSync(path.join(SHOT_DIR, name), image.toPNG());
  const size = image.getSize();
  console.log('  [截图] ' + name + ' (' + size.width + '×' + size.height + ')');
}

/* ---------- 布局与几何审计 ---------- */

const AUDIT = `(() => {
  const root = document.getElementById('overlay-root');
  const viewport = document.getElementById('viewport');
  const track = document.getElementById('track');
  const vr = viewport.getBoundingClientRect();
  const rect = el => {
    const r = el.getBoundingClientRect();
    return { l: r.left, t: r.top, r: r.right, b: r.bottom, w: r.width, h: r.height, cx: r.left + r.width / 2, cy: r.top + r.height / 2 };
  };
  const inView = el => {
    if (getComputedStyle(el).display === 'none') return false;
    const r = el.getBoundingClientRect();
    return r.width > 0 && r.height > 0 && r.right > vr.left + 1 && r.left < vr.right - 1;
  };
  const visible = [...track.querySelectorAll('.step, .step-ghost')].filter(inView);
  const visibleSet = new Set(visible);
  const locked = track.querySelector('.step.locked, .step-ghost.arriving');
  const overflow = visible.filter(el => {
    const r = rect(el);
    const visibleW = Math.min(r.r, vr.right) - Math.max(r.l, vr.left);
    return visibleW > 8 && (r.l < vr.left - 1 || r.r > vr.right + 1);
  }).length;
  const overlap = [];
  for (let i = 0; i < visible.length - 1; i += 1) {
    const a = rect(visible[i]), b = rect(visible[i + 1]);
    if (a.r > b.l + 1) overlap.push([visible[i].dataset.index, visible[i + 1].dataset.index]);
  }
  const badGlyph = visible.reduce((count, card) => count + [...card.querySelectorAll('.gp-glyph')].filter(g => {
    const gr = g.getBoundingClientRect();
    const cr = card.getBoundingClientRect();
    return gr.width <= 0 || gr.height <= 0 || gr.left < cr.left - 1.5 || gr.right > cr.right + 1.5 ||
      gr.top < cr.top - 1.5 || gr.bottom > cr.bottom + 1.5;
  }).length, 0);
  const badHold = visible.reduce((count, card) => {
    const hold = card.querySelector('.step-hold');
    if (!hold) return count;
    const hr = hold.getBoundingClientRect();
    const cr = card.getBoundingClientRect();
    if (hr.width <= 0 || hr.height <= 0 || hr.left < cr.left - 0.5 || hr.right > cr.right + 0.5 ||
      hr.top < cr.top - 0.5 || hr.bottom > cr.bottom + 0.5) return count + 1;
    const glyph = card.querySelector('.gp-glyph');
    if (glyph) {
      const gr = glyph.getBoundingClientRect();
      if (hr.left < gr.right - 0.5 && hr.right > gr.left + 0.5 &&
        hr.top < gr.bottom - 0.5 && hr.bottom > gr.top + 0.5) return count + 1;
    }
    return count;
  }, 0);
  const lockedEl = locked ? locked.querySelector('.keycap') : null;
  const lockedGlyph = locked ? locked.querySelector('.gp-glyph') : null;
  return {
    layout: root.dataset.layout,
    density: root.dataset.density,
    totalSteps: track.querySelectorAll('.step').length,
    ghosts: track.querySelectorAll('.step-ghost').length,
    visible: visible.map(el => ({
      index: Number(el.dataset.index), gi: Number(el.dataset.gi), type: el.dataset.type || '',
      cls: el.className, ghost: el.dataset.ghost === '1', ahead: el.dataset.ahead || '',
      opacity: parseFloat(getComputedStyle(el).opacity)
    })),
    visibleCount: visible.length,
    locked: locked ? {
      index: Number(locked.dataset.index), gi: Number(locked.dataset.gi),
      type: locked.dataset.type || '', cls: locked.className,
      glyph: lockedGlyph ? {
        family: lockedGlyph.getAttribute('data-family'),
        binding: lockedGlyph.getAttribute('data-binding'),
        chord: lockedGlyph.classList.contains('gp-glyph--chord'),
        hold: lockedGlyph.classList.contains('gp-glyph--hold'),
        width: Math.round(lockedGlyph.getBoundingClientRect().width),
        height: Math.round(lockedGlyph.getBoundingClientRect().height),
        designWidth: Math.round(parseFloat(getComputedStyle(lockedGlyph).width) || 0),
        designHeight: Math.round(parseFloat(getComputedStyle(lockedGlyph).height) || 0),
        fill: getComputedStyle(lockedGlyph.querySelector('.gp-key')).fill
      } : null,
      keyLabel: lockedEl ? lockedEl.dataset.keyLabel || lockedEl.textContent.trim() : '',
      holdText: locked.querySelector('.step-hold') ? locked.querySelector('.step-hold').textContent.trim() : '',
      hasFace: !!locked.querySelector('.art-face'),
      faceSrc: locked.querySelector('.art-face') ? locked.querySelector('.art-face').getAttribute('src') || '' : ''
    } : null,
    overflow,
    overlap,
    badGlyph,
    badHold,
    links: [...track.querySelectorAll('[data-link]')].map(el => ({ cls: el.className, link: el.dataset.link })),
    chordSteps: [...track.querySelectorAll('.step')].filter(el => el.querySelector('.gp-glyph--chord')).map(el => ({
      index: Number(el.dataset.index), gi: Number(el.dataset.gi),
      glyphs: el.querySelectorAll('.gp-glyph').length,
      binding: el.querySelector('.gp-glyph').getAttribute('data-binding')
    })),
    status: {
      text: document.getElementById('play-status').textContent.trim(),
      tone: document.getElementById('play-status').dataset.tone || '',
      display: getComputedStyle(document.getElementById('play-status')).display,
      flash: document.getElementById('play-status').classList.contains('flash')
    },
    progress: document.getElementById('phase-progress').textContent.trim(),
    head: [
      document.getElementById('head-char').textContent.trim(),
      document.getElementById('head-action').textContent.trim(),
      document.getElementById('head-next').textContent.trim()
    ],
    trackTransform: track.style.transform,
    trackAnimated: track.classList.contains('animated'),
    uiScale: parseFloat(getComputedStyle(root).getPropertyValue('--ui-scale')) || 1
  };
})()`;

async function audit() {
  return run(AUDIT);
}

/* ---------- 截图与场景 ---------- */

/* ---------- 主流程 ---------- */

async function main() {
  win = new BrowserWindow({
    width: 980,
    height: 200,
    useContentSize: true,
    frame: false,
    transparent: true,
    backgroundColor: '#00000000',
    show: true,
    resizable: true,
    webPreferences: {
      preload: preloadPath,
      contextIsolation: false,
      sandbox: false,
      nodeIntegration: false,
      spellcheck: false,
      backgroundThrottling: false
    }
  });
  win.webContents.on('console-message', event => {
    const level = event && event.level;
    const message = event && event.message ? event.message : String(event);
    if ((level === 'error' || level === 3) &&
      !/Failed to load resource/.test(message) && !/frame-ancestors/.test(message)) pageErrors.push(message);
  });
  await require('./enable-test-motion')(win);
  await win.loadFile(path.join(ROOT, 'overlay', 'overlay.html'));
  const ready = await waitFor(`!!(window.__ov && window.overlayAPI && typeof OverlayCore !== 'undefined' && typeof OverlayRender !== 'undefined' && document.getElementById('track') && document.getElementById('overlay-root').dataset.layout === 'track')`, 10000);
  if (!ready) {
    const diag = await run(`({
      ov: !!window.__ov, api: !!window.overlayAPI,
      core: typeof OverlayCore !== 'undefined', render: typeof OverlayRender !== 'undefined',
      view: typeof OverlayView !== 'undefined', glyph: typeof GamepadGlyphs !== 'undefined',
      layout: document.getElementById('overlay-root') ? document.getElementById('overlay-root').dataset.layout : 'missing',
      ready: document.readyState, url: location.href
    })`).catch(err => ({ error: err.message }));
    throw new Error('悬浮窗测试页未就绪 ' + JSON.stringify(diag) + ' errors=' + pageErrors.join(' | '));
  }
  await sleep(220);

  /* ============ 一、真实入口与 Xbox 完整模式 ============ */
  console.log('\n一、真实入口与 Xbox 完整模式');
  await emitAxis(XBOX_AXIS);
  await emitState(11);
  let a = await audit();
  eq('真实 overlay 页面渲染启动 4 + 循环 32 共 36 步', a.totalSteps, 36);
  check('全部步骤渲染 GamepadGlyphs 手柄键帽', a.visible.length > 0 && a.badGlyph === 0, JSON.stringify({ visible: a.visible.length, badGlyph: a.badGlyph }));
  const allPad = await run(`(() => {
    const steps = [...document.querySelectorAll('#track .step')];
    return {
      padSteps: steps.filter(el => el.classList.contains('has-pad')).length,
      glyphs: document.querySelectorAll('#track .step .gp-glyph').length,
      keycaps: document.querySelectorAll('#track .step .keycap.keycap-pad').length,
      mouseOnHeavy: steps.filter(el => el.classList.contains('heavy')).some(el => el.querySelector('.mouse-symbol, .keycap-ico')),
      keyboardIcons: document.querySelectorAll('#track .step .keycap-ico').length
    };
  })()`);
  eq('所有步骤均使用手柄键帽且重击不混用鼠标图标', [allPad.padSteps, allPad.glyphs, allPad.keycaps, allPad.mouseOnHeavy, allPad.keyboardIcons], [36, 36, 36, false, 0]);
  check('当前步金色高亮、后续步降亮、三角连接保留',
    a.locked && a.locked.index === 11 && a.locked.glyph && a.locked.glyph.binding === 'rt' &&
    /255, 230, 185/.test(a.locked.glyph.fill) && a.links.some(l => l.link === 'next') &&
    a.visible.some(v => v.ahead && v.opacity < 0.99) && a.overflow === 0 && a.overlap.length === 0,
    JSON.stringify({ locked: a.locked, links: a.links.length, overflow: a.overflow, overlap: a.overlap }));
  check('完整模式 8 格且键帽 / 长按标记不越界',
    a.visibleCount >= 7 && a.visibleCount <= 9 && a.layout === 'track' && a.badHold === 0,
    JSON.stringify({ visible: a.visibleCount, density: a.density, badHold: a.badHold }));
  check('组合键 LB+X 作为同一张卡片内单个键帽',
    a.chordSteps.some(item => item.index === 14 && item.gi === 18 && item.glyphs === 1 && item.binding === 'lb+west'),
    JSON.stringify(a.chordSteps));
  check('重击长按同时显示长按文字与键帽内徽标',
    await run(`(() => {
      const heavy = document.querySelector('#track .step[data-phase="loop"][data-index="31"]');
      if (!heavy) return false;
      const glyph = heavy.querySelector('.gp-glyph');
      const hold = heavy.querySelector('.step-hold');
      return !!glyph && glyph.classList.contains('gp-glyph--hold') && !!glyph.querySelector('.gp-hold') &&
        !!hold && hold.textContent.trim() === '长按' && !heavy.querySelector('.mouse-symbol');
    })()`));
  check('切人步保留目标头像并显示十字键方向',
    await run(`(() => {
      const sw = document.querySelector('#track .step[data-phase="loop"][data-index="12"]');
      if (!sw) return false;
      const face = sw.querySelector('.art-face');
      const glyph = sw.querySelector('.gp-glyph');
      return sw.classList.contains('switch') && sw.classList.contains('has-pad') &&
        !!face && /camellya\\.png/.test(face.getAttribute('src') || '') &&
        !!glyph && glyph.getAttribute('data-binding') === 'up' &&
        sw.title.includes('椿') && sw.title.includes('十字键 ↑');
    })()`));
  check('循环末尾保留下一轮预告副本与方向键切人',
    await run(`(() => {
      const ghosts = [...document.querySelectorAll('#track .step-ghost')];
      const first = ghosts[0];
      const g = first ? first.querySelector('.gp-glyph') : null;
      return ghosts.length === 8 && !!first && first.classList.contains('has-pad') &&
        !!g && g.getAttribute('data-binding') === 'down' &&
        !!first.querySelector('.art-face') && /shorekeeper\\.png/.test(first.querySelector('.art-face').getAttribute('src') || '');
    })()`));

  /* ============ 二、Xbox 聚焦与极简 ============ */
  console.log('\n二、Xbox 聚焦与极简');
  await setLayout('focus');
  a = await audit();
  const focusInfo = await run(`(() => {
    const locked = document.querySelector('#track .step.locked');
    const preview = [...document.querySelectorAll('#track .step.focus-ahead')][0];
    const lg = locked ? locked.querySelector('.gp-glyph') : null;
    const pg = preview ? preview.querySelector('.gp-glyph') : null;
    return {
      visible: [...document.querySelectorAll('#track .step')].filter(el => getComputedStyle(el).display !== 'none').map(el => Number(el.dataset.index)),
      lockedH: lg ? lg.getBoundingClientRect().height : 0,
      previewH: pg ? pg.getBoundingClientRect().height : 0,
      face: !!locked && !!locked.querySelector('.art-face'),
      lockedPad: locked ? locked.classList.contains('has-pad') : false,
      previewPad: preview ? preview.classList.contains('has-pad') : false,
      links: document.querySelectorAll('#track [data-link]').length
    };
  })()`);
  check('聚焦模式当前大键帽 + 后三预告，无三角连接',
    JSON.stringify(focusInfo.visible) === JSON.stringify([11, 12, 13, 14]) &&
    focusInfo.lockedH > focusInfo.previewH + 8 && focusInfo.face && focusInfo.lockedPad &&
    focusInfo.previewPad && focusInfo.links === 0 && a.badGlyph === 0 && a.badHold === 0 && a.overflow === 0,
    JSON.stringify({ ...focusInfo, badGlyph: a.badGlyph, badHold: a.badHold, overflow: a.overflow }));
  check('聚焦模式当前步与下一步清晰展示', a.locked && a.locked.glyph && a.locked.glyph.height >= 34 &&
    a.visible.some(v => v.ahead === '1'), JSON.stringify(a.locked && a.locked.glyph));

  await setLayout('mini');
  a = await audit();
  check('极简模式常规宽度展示 10–16 个操作且无裁切/重叠',
    a.visibleCount >= 10 && a.visibleCount <= 16 && a.layout === 'mini' && a.badGlyph === 0 && a.badHold === 0 && a.overflow === 0 && a.overlap.length === 0 &&
    a.locked && a.locked.index === 11 && a.locked.glyph && a.locked.glyph.height >= 28,
    JSON.stringify({ visible: a.visibleCount, badGlyph: a.badGlyph, badHold: a.badHold, overflow: a.overflow, overlap: a.overlap, locked: a.locked && a.locked.glyph }));

  // 组合键作为单个步骤：切到循环第 15 步（index 14，Q 声骸 LB+X）
  await emitState(14);
  await setLayout('mini');
  a = await audit();
  check('极简组合键不拆分为两步：当前 pill 内单个 LB+X 键帽',
    a.locked && a.locked.index === 14 && a.locked.glyph && a.locked.glyph.chord &&
    a.locked.glyph.binding === 'lb+west' && a.locked.holdText === '' &&
    a.visible.every(v => v.gi !== undefined) && a.visibleCount >= 10 && a.visibleCount <= 16 &&
    a.badGlyph === 0 && a.overflow === 0,
    JSON.stringify({ locked: a.locked, visible: a.visibleCount, badGlyph: a.badGlyph, overflow: a.overflow }));

  /* ============ 三、PS 图例与图例独立刷新 ============ */
  console.log('\n三、PlayStation 图例与刷新');
  await emitAxis(PS_AXIS);
  await emitState(11);
  await setLayout('track');
  a = await audit();
  const psInfo = await run(`(() => {
    const locked = document.querySelector('#track .step.locked');
    const glyph = locked ? locked.querySelector('.gp-glyph') : null;
    const switchStep = document.querySelector('#track .step[data-phase="loop"][data-index="12"]');
    const echo = document.querySelector('#track .step[data-phase="loop"][data-index="14"]');
    const heavy = document.querySelector('#track .step[data-phase="loop"][data-index="31"]');
    return {
      family: glyph ? glyph.getAttribute('data-family') : '',
      binding: glyph ? glyph.getAttribute('data-binding') : '',
      label: locked ? locked.querySelector('.keycap').dataset.keyLabel || locked.querySelector('.keycap').textContent.trim() : '',
      switchBinding: switchStep ? switchStep.querySelector('.gp-glyph').getAttribute('data-binding') : '',
      echoChord: !!echo && !!echo.querySelector('.gp-glyph--chord') && echo.querySelector('.gp-glyph').getAttribute('data-binding') === 'lb+west',
      echoLabel: echo ? echo.querySelector('.keycap').dataset.keyLabel || '' : '',
      heavyHold: !!heavy && !!heavy.querySelector('.gp-glyph--hold') && !!heavy.querySelector('.step-hold')
    };
  })()`);
  check('PS 图例映射与组合键 / 长按 / 切人保持',
    psInfo.family === 'playstation' && psInfo.binding === 'rt' && psInfo.label === 'R2' &&
    psInfo.switchBinding === 'up' && psInfo.echoChord && psInfo.echoLabel === 'L1 + □' && psInfo.heavyHold &&
    a.locked && /255, 230, 185/.test(a.locked.glyph.fill) && a.badGlyph === 0,
    JSON.stringify(psInfo));

  // 仅 pad 变化刷新：保持当前索引、不重启播放、不打断滑动
  await emitAxis(XBOX_AXIS);
  await emitState(11);
  await setLayout('track');
  await run(`(() => {
    const cards = [...document.querySelectorAll('#track .step')];
    cards.forEach(el => { el.dataset.probe = 'kept'; });
    return true;
  })()`);
  await emit('progress', { from: 11, index: 12, phase: 'loop', matched: true, total: 32 });
  await emit('state', loopState(12));
  await sleep(35);
  const midBefore = await run(`({
    animated: document.getElementById('track').classList.contains('animated'),
    transform: document.getElementById('track').style.transform,
    pos: typeof OverlayRoleMotion !== 'undefined' ? OverlayRoleMotion.stats().pos : -1,
    runtimeIndex: OverlayCore.state.runtimeIndex,
    locked: document.querySelector('#track .step.locked')?.dataset.index,
    progress: document.getElementById('phase-progress').textContent.trim()
  })`);
  await emit('axis', PS_AXIS);
  await sleep(50);
  const midAfter = await run(`({
    animated: document.getElementById('track').classList.contains('animated'),
    transform: document.getElementById('track').style.transform,
    pos: typeof OverlayRoleMotion !== 'undefined' ? OverlayRoleMotion.stats().pos : -1,
    runtimeIndex: OverlayCore.state.runtimeIndex,
    locked: document.querySelector('#track .step.locked')?.dataset.index,
    progress: document.getElementById('phase-progress').textContent.trim(),
    family: document.querySelector('#track .step.locked .gp-glyph')?.getAttribute('data-family') || '',
    kept: [...document.querySelectorAll('#track .step')].filter(el => el.dataset.probe === 'kept').length,
    flash: document.getElementById('play-status').classList.contains('flash')
  })`);
  check('切换图例刷新可见步骤与预告并保留索引 / 滑动',
    midBefore.animated && midBefore.runtimeIndex === 12 && midAfter.runtimeIndex === 12 &&
    midAfter.locked === '12' && midAfter.progress === '13 / 32' &&
    midAfter.family === 'playstation' && midAfter.kept === 0 && !midAfter.flash &&
    midAfter.pos > midBefore.pos && midAfter.pos < 16,
    JSON.stringify({ midBefore, midAfter }));
  await sleep(320);
  const afterLegend = await audit();
  check('图例刷新后对齐与预告保持', afterLegend.locked && afterLegend.locked.index === 12 &&
    afterLegend.badGlyph === 0 && afterLegend.overflow === 0, JSON.stringify({ locked: afterLegend.locked, bad: afterLegend.badGlyph }));

  // 只改一个动作绑定时复用未变化卡片，并刷新底栏等待键
  await emitAxis(XBOX_AXIS);
  await emitState(1);
  await sleep(320);
  const statusBefore = await run(`document.getElementById('play-status').textContent.trim()`);
  await run(`(() => {
    [...document.querySelectorAll('#track .step')].forEach(el => { el.dataset.keepProbe = el.dataset.action === 'ultimate' ? '1' : '0'; });
    return true;
  })()`);
  const customAxis = withPad(baseAxis(), 'xbox', { normal: 'east' });
  await emit('axis', customAxis);
  await sleep(220);
  const bindRefresh = await run(`(() => {
    const locked = document.querySelector('#track .step.locked');
    const normal = [...document.querySelectorAll('#track .step')].find(el => el.dataset.action === 'normal');
    return {
      runtimeIndex: OverlayCore.state.runtimeIndex,
      status: document.getElementById('play-status').textContent.trim(),
      flash: document.getElementById('play-status').classList.contains('flash'),
      keptUltimate: [...document.querySelectorAll('#track .step')].filter(el => el.dataset.keepProbe === '1').length,
      normalBinding: normal ? normal.querySelector('.gp-glyph')?.getAttribute('data-binding') : '',
      lockedIndex: locked ? Number(locked.dataset.index) : -1
    };
  })()`);
  check('改绑定只重建受影响卡片、保留未变卡片与索引并更新等待键',
    bindRefresh.runtimeIndex === 1 && bindRefresh.lockedIndex === 1 &&
    bindRefresh.normalBinding === 'east' && bindRefresh.keptUltimate >= 1 &&
    bindRefresh.status !== statusBefore && bindRefresh.status.includes('B') && !bindRefresh.flash,
    JSON.stringify({ statusBefore, bindRefresh }));

  /* ============ 四、跨角色 / 跨段 / 跨循环 / 缺图 / 回退 ============ */
  console.log('\n四、跨角色、跨段、跨循环与回退');
  await emitAxis(XBOX_AXIS);
  await emitState(12);
  await setLayout('track');
  a = await audit();
  check('当前切人步显示目标角色 + 方向键', a.locked && a.locked.type === 'switch' && a.locked.hasFace &&
    /camellya\.png/.test(a.locked.faceSrc) && a.locked.glyph && a.locked.glyph.binding === 'up' &&
    a.locked.keyLabel.includes('十字键 ↑'),
    JSON.stringify(a.locked));

  await emit('state', { state: 'running', phase: 'startup', index: 3, total: 4, loop: true, mode: 'input', step: null });
  await sleep(320);
  const crossSeg = await run(`(() => {
    const locked = document.querySelector('#track .step.locked');
    const divider = document.querySelector('#track .segment-divider');
    const nextLoop = document.querySelector('#track .step[data-phase="loop"][data-index="0"]');
    return {
      lockedPhase: locked ? locked.dataset.phase : '', lockedIndex: locked ? locked.dataset.index : '',
      divider: !!divider, dividerLink: divider ? divider.dataset.link || '' : '',
      nextGlyph: nextLoop ? nextLoop.querySelector('.gp-glyph')?.getAttribute('data-binding') : ''
    };
  })()`);
  check('启动轴末步到循环轴首步跨段：分界与方向键切人预告保留',
    crossSeg.lockedPhase === 'startup' && crossSeg.lockedIndex === '3' &&
    crossSeg.divider && crossSeg.dividerLink === 'next' && crossSeg.nextGlyph === 'down',
    JSON.stringify(crossSeg));

  await emitState(31);
  await setLayout('track');
  a = await audit();
  check('循环末步重击与下一轮首步预告完整',
    a.locked && a.locked.index === 31 && a.locked.holdText === '长按' &&
    a.locked.glyph && a.locked.glyph.hold && a.ghosts === 8 && a.badGlyph === 0,
    JSON.stringify({ locked: a.locked, ghosts: a.ghosts }));

  // 连续相同按键：mini 中每步独立且不合并
  await emitState(17);
  await setLayout('mini');
  const consecutive = await run(`(() => {
    const vis = [...document.querySelectorAll('#track .step')].filter(el => getComputedStyle(el).display !== 'none');
    const normals = vis.filter(el => el.dataset.action === 'normal' && el.querySelector('.gp-glyph[data-binding="west"]'));
    return { visible: vis.map(el => Number(el.dataset.index)), normals: normals.map(el => Number(el.dataset.index)),
      total: document.querySelectorAll('#track .step').length };
  })()`);
  check('连续相同按键在极简模式保持独立步骤',
    consecutive.visible.includes(17) && consecutive.visible.includes(18) &&
    consecutive.normals.includes(17) && consecutive.normals.includes(18) && consecutive.total === 36,
    JSON.stringify(consecutive));

  // 缺图角色 + 手柄键帽
  const missingAxis = withPad({
    name: '缺图与注释',
    team: ['camellya', 'sanhua', 'ghost-char'],
    startupSteps: [
      { type: 'note', text: '等待变奏条充满后切换角色', advance: 'manual' },
      { type: 'skill', charId: 'ghost-char', action: 'resonance' },
      { type: 'switch', to: 'ghost-char' }
    ],
    loopSteps: []
  }, 'xbox');
  await emitAxis(missingAxis);
  await setLayout('track');
  const missingSnap = await run(`(() => {
    const steps = [...document.querySelectorAll('#track .step')];
    const note = steps.find(el => el.classList.contains('note'));
    const ghost = steps.find(el => el.dataset.type === 'skill');
    const sw = steps.find(el => el.classList.contains('switch'));
    const broken = [...document.querySelectorAll('#track .step img')]
      .filter(img => img.isConnected && getComputedStyle(img).display !== 'none' && img.complete && !img.naturalWidth);
    return {
      noteKey: note ? note.querySelector('.keycap').textContent.trim() : '',
      noteHasGlyph: !!note && !!note.querySelector('.gp-glyph'),
      ghostGlyph: ghost ? ghost.querySelector('.gp-glyph')?.getAttribute('data-binding') : '',
      ghostFallback: ghost ? ghost.querySelector('.art-fallback').textContent.trim() : '',
      ghostFallbackShown: ghost ? getComputedStyle(ghost.querySelector('.art-fallback')).display !== 'none' : false,
      switchBinding: sw ? sw.querySelector('.gp-glyph')?.getAttribute('data-binding') : '',
      switchFallback: sw ? sw.querySelector('.art-fallback').textContent.trim() : '',
      broken: broken.length
    };
  })()`);
  check('缺图角色保留手柄键帽与动作/首字占位，无破图',
    missingSnap.noteKey === 'F10' && !missingSnap.noteHasGlyph &&
    missingSnap.ghostGlyph === 'north' && missingSnap.ghostFallback === '技' && missingSnap.ghostFallbackShown &&
    missingSnap.switchBinding === 'down' && missingSnap.switchFallback === 'g' && missingSnap.broken === 0,
    JSON.stringify(missingSnap));

  // 无 pad / 无效 pad / 组件异常回退键鼠
  const keyboardAxis = baseAxis();
  await emitAxis(keyboardAxis);
  await emitState(11);
  await setLayout('track');
  const kbSnap = await run(`(() => {
    const locked = document.querySelector('#track .step.locked');
    const heavy = document.querySelector('#track .step[data-phase="loop"][data-index="31"]');
    return {
      glyphs: document.querySelectorAll('#track .gp-glyph').length,
      lockedText: locked ? locked.querySelector('.keycap').textContent.trim() : '',
      heavyMouse: !!heavy && !!heavy.querySelector('.mouse-symbol') && !!heavy.querySelector('.step-hold')
    };
  })()`);
  check('无 pad 完整回退原键鼠键帽（含重击鼠标长按）',
    kbSnap.glyphs === 0 && kbSnap.lockedText === 'R' && kbSnap.heavyMouse, JSON.stringify(kbSnap));

  const invalidAxis = withPad(baseAxis(), 'xbox');
  invalidAxis.loopSteps[11] = Object.assign({}, invalidAxis.loopSteps[11], { pad: { family: 'xbox', binding: 'lb+guide', hold: false } });
  invalidAxis.loopSteps[12] = Object.assign({}, invalidAxis.loopSteps[12], { pad: { family: 'unknown', binding: 'up', hold: false } });
  await emitAxis(invalidAxis);
  await emitState(11);
  const invalidSnap = await run(`(() => {
    const bad1 = document.querySelector('#track .step[data-phase="loop"][data-index="11"]');
    const bad2 = document.querySelector('#track .step[data-phase="loop"][data-index="12"]');
    return {
      bad1Glyph: !!bad1.querySelector('.gp-glyph'), bad1Key: bad1.querySelector('.keycap').textContent.trim(),
      bad2Glyph: !!bad2.querySelector('.gp-glyph'), bad2Key: bad2.querySelector('.keycap').textContent.trim(),
      goodGlyph: document.querySelector('#track .step[data-phase="loop"][data-index="13"] .gp-glyph')?.getAttribute('data-binding') || ''
    };
  })()`);
  check('无效绑定 / 未知图例回退键鼠，其余步骤仍显示手柄键帽',
    !invalidSnap.bad1Glyph && invalidSnap.bad1Key === 'R' &&
    !invalidSnap.bad2Glyph && invalidSnap.bad2Key === '1' && invalidSnap.goodGlyph === 'north',
    JSON.stringify(invalidSnap));

  // 组件异常（render 抛错 / 缺失）回退
  await emitAxis(XBOX_AXIS);
  await emitState(11);
  const fallbackThrown = await run(`(() => {
    const glyphs = window.GamepadGlyphs;
    const savedRender = glyphs.render, savedLabel = glyphs.label;
    let ok = false;
    try {
      glyphs.render = () => { throw new Error('boom'); };
      OverlayRender.renderAxis(OverlayCore.state.axis, { forceRebuild: true });
      ok = true;
    } finally {
      glyphs.render = savedRender;
      glyphs.label = savedLabel;
    }
    return ok;
  })()`);
  await sleep(220);
  const thrownSnap = await run(`(() => ({
    glyphs: document.querySelectorAll('#track .gp-glyph').length,
    lockedKey: document.querySelector('#track .step.locked .keycap')?.textContent.trim() || '',
    lockedLabel: document.querySelector('#track .step.locked .keycap')?.dataset.keyLabel || ''
  }))()`);
  check('GamepadGlyphs 抛错时完整回退键鼠且不抛页面错误',
    fallbackThrown && thrownSnap.glyphs === 0 && thrownSnap.lockedKey === 'R' && !thrownSnap.lockedLabel,
    JSON.stringify(thrownSnap));
  await emitAxis(XBOX_AXIS);
  await emitState(11);

  /* ============ 五、断开暂停 / 重连恢复 / 录制与语言 ============ */
  console.log('\n五、断开暂停、重连恢复、录制与语言');
  await setLayout('track');
  await emitState(11);
  await emit('state', loopState(11, { state: 'paused' }));
  await sleep(160);
  await emit('warning', { kind: 'gamepad', message: '手柄已断开，请重新连接后继续' });
  await sleep(120);
  let st = await run(`({
    text: document.getElementById('play-status').textContent.trim(),
    tone: document.getElementById('play-status').dataset.tone,
    display: getComputedStyle(document.getElementById('play-status')).display,
    index: OverlayCore.state.runtimeIndex,
    locked: document.querySelector('#track .step.locked')?.dataset.index,
    state: OverlayCore.state.runtimeState
  })`);
  check('断开暂停展示主进程原因与恢复指引且不推进步骤',
    st.text.includes('手柄已断开') && st.text.includes('重新连接') && st.tone === 'warn' &&
    st.display !== 'none' && st.index === 11 && st.locked === '11' && st.state === 'paused',
    JSON.stringify(st));
  await shot('disconnect-paused-980x200.png');
  await emit('state', loopState(11));
  await sleep(180);
  st = await run(`({
    text: document.getElementById('play-status').textContent.trim(),
    tone: document.getElementById('play-status').dataset.tone,
    index: OverlayCore.state.runtimeIndex,
    locked: document.querySelector('#track .step.locked')?.dataset.index,
    state: OverlayCore.state.runtimeState
  })`);
  check('重连恢复给出恢复提示且保持原步骤',
    /手柄已恢复/.test(st.text) && st.tone === 'phase' && st.index === 11 && st.locked === '11' && st.state === 'running',
    JSON.stringify(st));

  // 主进程直接发送恢复消息（兼容后续重连 warning）
  await emit('state', loopState(11, { state: 'paused' }));
  await sleep(100);
  await emit('warning', { kind: 'gamepad', message: '手柄已断开，请重新连接后继续' });
  await sleep(80);
  await emit('warning', { kind: 'gamepad', recovered: true, message: '手柄已重新连接，可以继续' });
  await sleep(100);
  st = await run(`({ text: document.getElementById('play-status').textContent.trim(), tone: document.getElementById('play-status').dataset.tone })`);
  check('支持主进程重连恢复消息', st.text.includes('手柄已重新连接') && st.tone === 'phase', JSON.stringify(st));
  await emit('state', loopState(11));
  await sleep(160);

  // 录制状态隐藏轨道，退出恢复
  await emit('record', {
    recording: true, startedAt: Date.now(), elapsedMs: 0, slot: 2, charId: 'sanhua',
    team: TEAM, count: 1, recent: [{ type: 'skill', charId: 'sanhua', action: 'resonance', duration: 1.2 }], hint: ''
  });
  await sleep(180);
  const rec = await run(`({
    recording: document.getElementById('overlay-root').classList.contains('recording'),
    viewport: getComputedStyle(document.getElementById('viewport')).display,
    panel: !document.getElementById('record-panel').hidden
  })`);
  check('录制状态正常显示并隐藏手柄轨道', rec.recording && rec.viewport === 'none' && rec.panel, JSON.stringify(rec));
  await emit('record', { recording: false, count: 0, team: TEAM, recent: [], hint: '' });
  await sleep(160);
  const recOff = await run(`({
    recording: document.getElementById('overlay-root').classList.contains('recording'),
    viewport: getComputedStyle(document.getElementById('viewport')).display
  })`);
  check('退出录制恢复手柄轨道', !recOff.recording && recOff.viewport !== 'none', JSON.stringify(recOff));

  // 编辑 / 滑杆 / 锁定状态
  await setEditing(true);
  const editSnap = await run(`({
    editing: document.getElementById('overlay-root').classList.contains('editing'),
    bar: getComputedStyle(document.getElementById('edit-bar')).display
  })`);
  check('编辑态编辑栏与滑杆入口正常', editSnap.editing && editSnap.bar === 'flex', JSON.stringify(editSnap));
  await run(`(() => { document.getElementById('btn-adjust').click(); return true; })()`);
  await sleep(120);
  const adjustSnap = await run(`({
    open: !document.getElementById('adjust-panel').hidden,
    sliders: document.querySelectorAll('#adjust-panel input[type="range"]').length
  })`);
  check('调整面板滑杆正常打开', adjustSnap.open && adjustSnap.sliders === 5, JSON.stringify(adjustSnap));
  await run(`(() => { document.getElementById('btn-adjust-close').click(); return true; })()`);
  await setEditing(false);
  const lockedSnap = await run(`({
    editing: document.getElementById('overlay-root').classList.contains('editing'),
    controls: getComputedStyle(document.getElementById('overlay-controls')).display
  })`);
  check('锁定态隐藏编辑控件', !lockedSnap.editing && lockedSnap.controls === 'none', JSON.stringify(lockedSnap));

  // 中英文切换：键帽标签与长按文字同步刷新且不重置索引
  await emitAxis(XBOX_AXIS);
  await emitState(11);
  await setLayout('track');
  await emit('language', 'en');
  await sleep(260);
  const enSnap = await run(`(() => {
    const locked = document.querySelector('#track .step.locked');
    const hold = document.querySelector('#track .step[data-phase="loop"][data-index="31"] .step-hold');
    const sw = document.querySelector('#track .step[data-phase="loop"][data-index="12"]');
    const glyph = locked ? locked.querySelector('.gp-glyph') : null;
    return {
      lang: document.documentElement.lang,
      lockedIndex: locked ? locked.dataset.index : '',
      label: locked ? locked.querySelector('.keycap').dataset.keyLabel : '',
      aria: glyph ? glyph.getAttribute('aria-label') : '',
      hold: hold ? hold.textContent.trim() : '',
      switchLabel: sw ? sw.querySelector('.keycap').dataset.keyLabel : '',
      status: document.getElementById('play-status').textContent.trim()
    };
  })()`);
  check('英文界面手柄键帽标签 / 长按 / 切人方向同步翻译且保留步骤',
    enSnap.lang === 'en' && enSnap.lockedIndex === '11' && enSnap.label === 'RT' &&
    enSnap.aria === 'RT' && enSnap.hold === 'Hold' && enSnap.switchLabel === 'D-pad ↑' &&
    /RT/.test(enSnap.status), JSON.stringify(enSnap));
  await shot('en-xbox-track-980x200.png');
  const statusText = () => run("document.getElementById('play-status').textContent.trim()");
  await emit('state', loopState(11, { state: 'paused' }));
  await emit('warning', { kind: 'gamepad', message: '手柄已断开，请重新连接后继续' });
  check('英文断开提示', (await statusText()).includes('Gamepad disconnected'));
  await emit('state', loopState(11, { monitor: { gamepad: { active: false } } }));
  check('改用键鼠继续时不误报重连', !(await statusText()).includes('reconnected'));
  await emit('state', loopState(11, { state: 'paused' }));
  await emit('warning', { kind: 'gamepad', message: '手柄不可用，请重新检测或切换到键鼠' });
  check('英文不可用提示', (await statusText()).includes('Gamepad unavailable'));
  await emit('state', loopState(11, { monitor: { gamepad: { active: true } } }));
  check('手柄恢复播放时显示英文提示', (await statusText()).includes('Gamepad reconnected · Resumed'));
  await emit('warning', { kind: 'gamepad', recovered: true, message: '手柄已重新连接，可以继续' });
  check('显式重连消息显示英文提示', (await statusText()).includes('Gamepad reconnected. You can continue.'));
  await emit('language', 'zh');
  await sleep(220);

  /* ============ 六、透明 / 亮色 / 缩放 / 截图 ============ */
  console.log('\n六、透明、亮色底、缩放与截图');
  await emitAxis(XBOX_AXIS);
  await emitState(11);
  await setLayout('track');
  await setOverlay({ bgAlpha: 0, contentAlpha: 0.9, pointerAlpha: 1, pointerRatio: 0.3 });
  await sleep(240);
  const clearSnap = await run(`(() => {
    const root = document.getElementById('overlay-root');
    const locked = document.querySelector('#track .step.locked');
    const glyph = locked ? locked.querySelector('.gp-glyph') : null;
    const key = glyph ? glyph.querySelector('.gp-key') : null;
    return {
      bgClear: root.classList.contains('bg-clear'),
      panelBg: getComputedStyle(document.getElementById('overlay-panel')).backgroundColor,
      fill: key ? getComputedStyle(key).fill : '',
      glyphs: document.querySelectorAll('#track .gp-glyph').length
    };
  })()`);
  check('全透明锁定背景下手柄键帽仍保持自包含深底 / 金色高亮',
    clearSnap.bgClear && /rgba\(13, 15, 26, 0\)/.test(clearSnap.panelBg) &&
    /255, 230, 185/.test(clearSnap.fill) && clearSnap.glyphs > 0, JSON.stringify(clearSnap));
  await shot('transparent-track-980x200.png');
  await setLayout('mini');
  await shot('transparent-mini-980x200.png');
  await setLayout('track');
  await run(`document.body.style.setProperty('background', 'linear-gradient(135deg, #e7dcc4, #a9c1d1 55%, #7d8fa5)', 'important'); true`);
  await sleep(160);
  const brightSnap = await run(`(() => {
    const glyph = document.querySelector('#track .step.locked .gp-glyph');
    const key = glyph ? glyph.querySelector('.gp-key') : null;
    return { fill: key ? getComputedStyle(key).fill : '', visible: !!glyph && glyph.getBoundingClientRect().width > 0 };
  })()`);
  check('亮色背景上手柄键帽保持可读', brightSnap.visible && /255, 230, 185/.test(brightSnap.fill), JSON.stringify(brightSnap));
  await shot('bright-track-980x200.png');
  await run(`document.body.style.removeProperty('background'); true`);
  await setOverlay({ bgAlpha: 0.9 });
  await sleep(180);

  // 125% / 150% 缩放
  await resize(1225, 250);
  await emitAxis(XBOX_AXIS);
  await emitState(11);
  await setLayout('track');
  const s125 = await audit();
  check('125% 缩放手柄键帽等比放大且不裁切 / 重叠',
    Math.abs(s125.uiScale - 1.25) < 0.03 && s125.badGlyph === 0 && s125.overflow === 0 && s125.overlap.length === 0,
    JSON.stringify({ scale: s125.uiScale, bad: s125.badGlyph, overflow: s125.overflow, overlap: s125.overlap }));
  await shot('xbox-track-125-1225x250.png');
  await resize(1470, 300);
  await emitState(11);
  const s150 = await audit();
  check('150% 缩放手柄键帽等比放大且不裁切 / 重叠',
    Math.abs(s150.uiScale - 1.5) < 0.03 && s150.badGlyph === 0 && s150.overflow === 0 && s150.overlap.length === 0,
    JSON.stringify({ scale: s150.uiScale, bad: s150.badGlyph, overflow: s150.overflow, overlap: s150.overlap }));
  await shot('xbox-track-150-1470x300.png');
  await setLayout('mini');
  const s150mini = await audit();
  check('150% 极简缩放不裁切组合键 / 长按',
    s150mini.badGlyph === 0 && s150mini.badHold === 0 && s150mini.overflow === 0 && s150mini.overlap.length === 0,
    JSON.stringify({ bad: s150mini.badGlyph, badHold: s150mini.badHold, overflow: s150mini.overflow, overlap: s150mini.overlap }));
  await shot('xbox-mini-150-1470x300.png');
  await setLayout('track');

  /* ---------- 截图场景 ---------- */
  console.log('\n七、截图场景');
  await resize(980, 200);
  await emitAxis(XBOX_AXIS);
  await emitState(11);
  await setOverlay({ bgAlpha: 0.9, layout: 'track' });
  await sleep(200);
  await setLayout('track');
  await shot('xbox-track-980x200.png');
  await setLayout('focus');
  await shot('xbox-focus-980x200.png');
  await setLayout('mini');
  await shot('xbox-mini-980x200.png');
  await setLayout('track');

  // 组合键 + 长按 + 连续同键
  await emitState(14);
  await setLayout('track');
  await shot('xbox-track-combo-hold-980x200.png');
  await setLayout('focus');
  await shot('xbox-focus-combo-980x200.png');
  await setLayout('mini');
  await shot('xbox-mini-combo-980x200.png');
  await emitState(17);
  await setLayout('mini');
  await shot('xbox-mini-consecutive-980x200.png');
  await setLayout('track');

  // 切人 / 跨段 / 跨循环
  await emitState(12);
  await shot('xbox-track-switch-980x200.png');
  await setLayout('focus');
  await shot('xbox-focus-switch-980x200.png');
  await setLayout('track');
  await emit('state', { state: 'running', phase: 'startup', index: 3, total: 4, loop: true, mode: 'input', step: null });
  await sleep(320);
  await shot('xbox-track-cross-segment-980x200.png');
  await emitState(31);
  await setLayout('track');
  await shot('xbox-track-loop-wrap-980x200.png');
  await setLayout('mini');
  await shot('xbox-mini-loop-wrap-980x200.png');

  // PS 三布局 + 窄窗三布局
  await emitAxis(PS_AXIS);
  await emitState(11);
  await setLayout('track');
  await shot('ps-track-980x200.png');
  await setLayout('focus');
  await shot('ps-focus-980x200.png');
  await setLayout('mini');
  await shot('ps-mini-980x200.png');
  await resize(562, 115);
  await emitAxis(XBOX_AXIS);
  await emitState(11);
  await setLayout('track');
  await shot('xbox-track-562x115.png');
  await setLayout('focus');
  await shot('xbox-focus-562x115.png');
  await setLayout('mini');
  await shot('xbox-mini-562x115.png');
  await emitAxis(PS_AXIS);
  await emitState(11);
  await setLayout('track');
  await shot('ps-track-562x115.png');
  await setLayout('focus');
  await shot('ps-focus-562x115.png');
  await setLayout('mini');
  await shot('ps-mini-562x115.png');

  // 窄窗极简组合键与长按
  await emitAxis(XBOX_AXIS);
  await emitState(14);
  await setLayout('mini');
  const narrowMini = await audit();
  check('562×115 窄窗极简展示 7–10 个操作且组合键完整可读',
    narrowMini.visibleCount >= 7 && narrowMini.visibleCount <= 10 && narrowMini.locked && narrowMini.locked.glyph &&
    narrowMini.locked.glyph.chord && narrowMini.locked.glyph.binding === 'lb+west' &&
    narrowMini.badGlyph === 0 && narrowMini.overflow === 0 && narrowMini.overlap.length === 0,
    JSON.stringify({ visible: narrowMini.visibleCount, locked: narrowMini.locked && narrowMini.locked.glyph, bad: narrowMini.badGlyph, overflow: narrowMini.overflow }));
  await shot('xbox-mini-combo-562x115.png');
  await emitState(31);
  await setLayout('mini');
  const narrowHold = await audit();
  check('562×115 窄窗极简长按与跨轮预告不裁切',
    narrowHold.badGlyph === 0 && narrowHold.badHold === 0 && narrowHold.overflow === 0 && narrowHold.overlap.length === 0 &&
    narrowHold.locked && narrowHold.locked.holdText === '长按',
    JSON.stringify({ bad: narrowHold.badGlyph, badHold: narrowHold.badHold, overflow: narrowHold.overflow, locked: narrowHold.locked && narrowHold.locked.holdText }));
  await shot('xbox-mini-loop-wrap-562x115.png');
  await resize(980, 200);

  // 缺图 / 回退 / 断开截图
  await emitAxis(missingAxis);
  await emitState(0);
  await setLayout('track');
  await shot('fallback-missing-image-980x200.png');
  await emitAxis(keyboardAxis);
  await emitState(11);
  await setLayout('track');
  await shot('fallback-keyboard-980x200.png');
  await emitAxis(invalidAxis);
  await emitState(11);
  await setLayout('track');
  await shot('fallback-invalid-pad-980x200.png');

  // 断开暂停截图
  await emitAxis(XBOX_AXIS);
  await emitState(11);
  await setLayout('track');
  await emit('state', loopState(11, { state: 'paused' }));
  await sleep(140);
  await emit('warning', { kind: 'gamepad', message: '手柄已断开，请重新连接后继续' });
  await sleep(140);
  await shot('disconnect-paused-980x200.png');

  // 收尾恢复
  await emitAxis(XBOX_AXIS);
  await emitState(11);
  await setLayout('track');
  await setOverlay({ bgAlpha: 0.9, layout: 'track' });

  /* ---------- 汇总 ---------- */
  check('页面运行期间无脚本错误', pageErrors.length === 0, pageErrors.join(' | '));
  console.log('\n' + '-'.repeat(56));
  console.log('手柄悬浮窗集成测试: ' + (pass + fail) + ' 项 · 通过 ' + pass + ' · 失败 ' + fail);
  if (fail) process.exitCode = 1;
  if (win && !win.isDestroyed()) win.destroy();
  await sleep(80);
  app.quit();
}

app.whenReady().then(() => {
  main().catch(err => {
    console.error('✗ 测试异常退出:', err && err.stack ? err.stack : err);
    process.exitCode = 1;
    try { if (win && !win.isDestroyed()) win.destroy(); } catch (err) { /* ignore */ }
    app.quit();
  });
});
