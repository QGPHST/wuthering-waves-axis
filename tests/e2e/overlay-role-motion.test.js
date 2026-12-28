/* ============================================================
 * Electron 集成测试 · 悬浮窗角色色框 / 金色交接 / 极简密度（O7）
 *
 * 使用真实 overlay/overlay.html、overlay.css、skin.css、role-segments.css、
 * js/gamepad-glyphs.js 与全部 overlay 脚本；通过临时 preload 注入 overlayAPI
 * 快照（不改正式入口、不连接真实手柄、不启动 SDL 服务）。
 *
 * 覆盖: 连续角色分组 / 同属性配色 / 左右边界收缩 / 金色交接中间帧 /
 *       自适应时长与中断 / 极简历史与预告 / 200 步长轴 / 手柄组合键 /
 *       暂停恢复 / 快速连续输入 / 三布局切换 / 透明锁定 / 关闭动画 / 录制回归。
 *
 * 运行: electron tests/e2e/overlay-role-motion.test.js
 * 截图: O7_SCREENSHOT_DIR=docs/1.1.0/overlay-role-motion
 * 动态: O7_CAPTURE_DEMO=1 时输出真实窗口连续帧到 <截图目录>/demo/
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
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'wwaxis-o7-e2e-'));
const SHOT_DIR = process.env.O7_SCREENSHOT_DIR ? path.resolve(process.env.O7_SCREENSHOT_DIR) : '';
const CAPTURE_DEMO = process.env.O7_CAPTURE_DEMO === '1';

app.commandLine.appendSwitch('force-device-scale-factor', '1');
app.commandLine.appendSwitch('disable-backgrounding-occluded-windows');
app.commandLine.appendSwitch('disable-renderer-backgrounding');
app.setPath('userData', path.join(TMP, 'userData'));

let pass = 0;
let fail = 0;
const failures = [];
const pageErrors = [];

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

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

/* ---------- 临时 preload ---------- */

const PRELOAD_SOURCE = `
(() => {
  const handlers = {};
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
    follow: { requested: true, active: true, available: true, mode: 'input', running: true, backend: 'SDL3' }
  };
  function on(name, cb) { (handlers[name] || (handlers[name] = [])).push(cb); }
  function emit(name, payload) {
    (handlers[name] || []).slice().forEach(fn => {
      try { fn(clone(payload)); } catch (err) { console.error('[mock ' + name + ']', err); }
    });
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
    saveSettings: patch => { Object.assign(state.overlay, patch || {}); return Promise.resolve(clone(state.overlay)); },
    setEditing: value => { state.editing = !!value; return Promise.resolve(true); },
    setInteractive: () => Promise.resolve(true),
    setCompact: value => { state.compact = !!value; emit('compact', !!value); return Promise.resolve(true); },
    onCompact: cb => on('compact', cb),
    setScale: () => Promise.resolve(true),
    onScale: cb => on('scale', cb),
    closeOverlay: () => Promise.resolve(true),
    listAxes: () => Promise.resolve({ ok: true, files: [] }),
    switchAxis: () => Promise.resolve({ ok: false }),
    onHotkey: cb => on('hotkey', cb),
    getPlayHotkey: () => Promise.resolve({ action: 'play', hotkey: 'F7', label: 'F7' }),
    getHotkey: action => Promise.resolve({ action, hotkey: 'F7', label: 'F7' }),
    onHotkeyConfig: cb => on('hotkeyConfig', cb),
    getRuntime: () => Promise.resolve(clone(state.runtime)),
    control: () => Promise.resolve(clone(state.runtime)),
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
    state: () => clone(state),
    setOverlay: patch => { Object.assign(state.overlay, patch || {}); return true; }
  };
})();
`;

const preloadPath = path.join(TMP, 'overlay-preload.js');
fs.writeFileSync(preloadPath, PRELOAD_SOURCE, 'utf8');

/* ---------- 轴夹具 ---------- */

const DURATION = {
  normal: 0.2, heavy: 0.3, dodge: 0.3, jump: 0.3, resonance: 1.6,
  echo: 0.1, assist: 1.2, ultimate: 2.8, switch: 0.5, note: 0.5
};

function withDuration(step) {
  const duration = step.type === 'switch' || step.type === 'note'
    ? DURATION[step.type] : (DURATION[step.action] || 0.5);
  return Object.assign({ duration }, step);
}

function skill(charId, action) {
  return withDuration({ type: 'skill', charId, action });
}

function sw(to) {
  return withDuration({ type: 'switch', to });
}

// 26 步：锁暝启动 3 步 / 心 5 步 / 莉莉 3 步 / 注释 / 锁暝 6 步 / 心 5 步 / 莉莉 3 步
const BASE_AXIS = {
  name: 'O7 角色分段',
  team: ['suoming', 'xin', 'lili'],
  startupSteps: [sw('suoming'), skill('suoming', 'resonance'), skill('suoming', 'normal')],
  loopSteps: [
    sw('xin'), skill('xin', 'normal'), skill('xin', 'normal'), skill('xin', 'dodge'), skill('xin', 'resonance'),
    sw('lili'), skill('lili', 'echo'), skill('lili', 'ultimate'),
    withDuration({ type: 'note', text: '等变奏条' }),
    sw('suoming'), skill('suoming', 'resonance'), skill('suoming', 'normal'),
    skill('suoming', 'normal'), skill('suoming', 'echo'), skill('suoming', 'normal'),
    sw('xin'), skill('xin', 'normal'), skill('xin', 'normal'), skill('xin', 'normal'), skill('xin', 'normal'),
    sw('lili'), skill('lili', 'normal'), skill('lili', 'ultimate')
  ],
  loop: true
};

const SAME_ELEMENT_AXIS = Object.assign({}, BASE_AXIS, {
  name: 'O7 同属性',
  team: ['xin', 'suoming', 'lili']
});

const THREE_SAME_AXIS = {
  name: 'O7 三同属性',
  team: ['xin', 'suoming', 'yinlin'],
  startupSteps: [sw('xin'), skill('xin', 'resonance')],
  loopSteps: [
    sw('suoming'), skill('suoming', 'resonance'),
    sw('yinlin'), skill('yinlin', 'resonance'),
    withDuration({ type: 'note', text: '等变奏条' }),
    sw('xin'), skill('xin', 'normal')
  ],
  loop: true
};

function padOf(step, team, family) {
  if (!step || step.type === 'note') return null;
  if (step.type === 'switch') {
    const slot = team.indexOf(step.to) + 1;
    const map = ['up', 'right', 'down'];
    return slot > 0 && map[slot - 1] ? { family, binding: map[slot - 1], hold: false } : null;
  }
  const map = { normal: 'west', heavy: 'west', resonance: 'north', ultimate: 'rt', echo: 'lb+west', dodge: 'rb', jump: 'south' };
  return map[step.action] ? { family, binding: map[step.action], hold: step.action === 'heavy' } : null;
}

function withPad(axis, family) {
  const team = axis.team || [];
  const map = list => (list || []).map(step => {
    const pad = padOf(step, team, family);
    return pad ? Object.assign({}, step, { pad }) : Object.assign({}, step);
  });
  return Object.assign({}, axis, { startupSteps: map(axis.startupSteps), loopSteps: map(axis.loopSteps) });
}

const XBOX_AXIS = withPad(BASE_AXIS, 'xbox');
const PS_AXIS = withPad(BASE_AXIS, 'playstation');

function longAxis() {
  const loop = [];
  for (let i = 0; i < 100; i += 1) {
    loop.push(sw(i % 2 ? 'xin' : 'suoming'));
    loop.push(skill(i % 2 ? 'xin' : 'suoming', i % 5 === 0 ? 'resonance' : 'normal'));
  }
  return {
    name: 'O7 200 步', team: ['suoming', 'xin', 'lili'],
    startupSteps: [sw('suoming'), skill('suoming', 'resonance')],
    loopSteps: loop, loop: true
  };
}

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
    await sleep(35);
  }
  return last;
}

async function resize(width, height) {
  win.setContentSize(width, height);
  let ok = await waitFor(
    `Math.abs(innerWidth - ${width}) <= 2 && Math.abs(innerHeight - ${height}) <= 2`, 3000);
  if (!ok) {
    // DPI / 窗口管理器偶发拒绝首次尺寸，重试一次
    win.setBounds({ x: win.getBounds().x, y: win.getBounds().y, width, height });
    ok = await waitFor(
      `Math.abs(innerWidth - ${width}) <= 2 && Math.abs(innerHeight - ${height}) <= 2`, 3000);
  }
  if (!ok) throw new Error('窗口未调整到 ' + width + '×' + height);
  await sleep(220);
}

async function emit(name, payload) {
  await run(`window.__ov.emit(${JSON.stringify(name)}, ${JSON.stringify(payload)})`);
}

async function emitAxis(axis) {
  await emit('axis', axis);
  await sleep(260);
}

async function emitState(index, extra, wait) {
  const payload = Object.assign({
    state: 'running', phase: 'loop', index, total: 23, loop: true, mode: 'input', step: null
  }, extra || {});
  await emit('state', payload);
  await sleep(wait == null ? 330 : wait);
}

async function emitProgress(index, extra) {
  await emit('progress', Object.assign({ from: index - 1, index, phase: 'loop', matched: true, total: 23 }, extra || {}));
}

async function setOverlay(patch) {
  await run(`(() => {
    window.__ov.setOverlay(${JSON.stringify(patch)});
    window.__ov.emit('settings', ${JSON.stringify(patch)});
    return true;
  })()`);
  await sleep(200);
}

async function setLayout(layout) {
  await setOverlay({ layout });
  await waitFor(`document.getElementById('overlay-root').dataset.layout === ${JSON.stringify(layout)}`, 2500);
  await sleep(160);
}

async function shot(name) {
  if (!SHOT_DIR) return;
  fs.mkdirSync(SHOT_DIR, { recursive: true });
  await sleep(40);
  const image = await win.webContents.capturePage();
  fs.writeFileSync(path.join(SHOT_DIR, name), image.toPNG());
  console.log('  [截图] ' + name + ' (' + image.getSize().width + '×' + image.getSize().height + ')');
}

/* ---------- 页面快照 ---------- */

const SNAPSHOT = `(() => {
  const root = document.getElementById('overlay-root');
  const viewport = document.getElementById('viewport');
  const track = document.getElementById('track');
  const layer = document.getElementById('role-frames');
  const vr = viewport.getBoundingClientRect();
  const frameInfo = el => {
    const r = el.getBoundingClientRect();
    return {
      key: el.dataset.key || '', role: el.dataset.role || '', kind: el.dataset.kind || '',
      color: el.dataset.color || '', startGi: Number(el.dataset.startGi), endGi: Number(el.dataset.endGi),
      hidden: el.hidden, left: r.left, right: r.right, top: r.top, bottom: r.bottom,
      width: r.width, height: r.height, opacity: parseFloat(getComputedStyle(el).opacity) || 0,
      current: el.classList.contains('is-current'), history: el.classList.contains('is-history')
    };
  };
  const frames = [...layer.querySelectorAll('.role-frame')].map(frameInfo);
  const visible = [...track.querySelectorAll('.step, .step-ghost')].filter(el => {
    if (getComputedStyle(el).display === 'none') return false;
    const r = el.getBoundingClientRect();
    return r.width > 0 && r.height > 0 && r.right > vr.left + 1 && r.left < vr.right - 1;
  }).map(el => {
    const r = el.getBoundingClientRect();
    return {
      gi: Number(el.dataset.gi), index: Number(el.dataset.index), type: el.dataset.type || '',
      cls: el.className, history: el.classList.contains('mini-history'),
      locked: el.classList.contains('locked'), next: el.classList.contains('next'),
      glyphs: el.querySelectorAll('.gp-glyph').length,
      left: r.left, right: r.right, width: r.width
    };
  });
  const stepInfo = el => {
    const r = el.getBoundingClientRect();
    return {
      index: Number(el.dataset.index), gi: Number(el.dataset.gi), type: el.dataset.type || '',
      cls: el.className, left: r.left, right: r.right, top: r.top, bottom: r.bottom,
      width: r.width, height: r.height,
      keycap: el.querySelector('.keycap') ? el.querySelector('.keycap').textContent.trim() : '',
      hot: parseFloat(el.style.getPropertyValue('--hot')) || 0,
      hotInk: el.classList.contains('hot-ink'),
      keyGold: el.querySelector('.keycap') ? getComputedStyle(el.querySelector('.keycap')).backgroundImage : '',
      keyColor: el.querySelector('.keycap') ? getComputedStyle(el.querySelector('.keycap')).color : ''
    };
  };
  const steps = [...track.querySelectorAll('.step')].map(stepInfo);
  const ghosts = [...track.querySelectorAll('.step-ghost')].map(stepInfo);
  const locked = track.querySelector('.step.locked, .step-ghost.arriving');
  const lockedKey = locked ? locked.querySelector('.keycap') : null;
  const pointer = document.getElementById('pointer').getBoundingClientRect();
  const stats = typeof OverlayRoleMotion !== 'undefined' ? OverlayRoleMotion.stats() : null;
  return {
    layout: root.dataset.layout,
    density: root.dataset.density,
    miniHistory: Number(root.dataset.miniHistory || 0),
    miniAhead: Number(root.dataset.miniAhead || 0),
    play: root.dataset.play,
    frames,
    visibleFrames: frames.filter(f => !f.hidden && f.width > 1),
    steps,
    ghosts,
    visible,
    visibleCount: visible.length,
    historyCount: visible.filter(item => item.history).length,
    locked: locked ? {
      index: Number(locked.dataset.index), gi: Number(locked.dataset.gi),
      keyColor: lockedKey ? getComputedStyle(lockedKey).color : '',
      keyBg: lockedKey ? getComputedStyle(lockedKey).backgroundImage : ''
    } : null,
    alignError: locked ? Math.abs((locked.getBoundingClientRect().left + locked.getBoundingClientRect().width / 2) - (pointer.left + pointer.width / 2)) : -1,
    viewport: { left: vr.left, right: vr.right, width: vr.width },
    trackTransform: track.style.transform,
    animated: track.classList.contains('animated'),
    handoff: root.classList.contains('gold-handoff'),
    layerHidden: layer.hidden,
    stats,
    overflow: visible.filter(item => {
      return Math.min(item.right, vr.right) - Math.max(item.left, vr.left) > 8 &&
        (item.left < vr.left - 1 || item.right > vr.right + 1);
    }).length
  };
})()`;

const snap = () => run(SNAPSHOT);

function findFrame(data, gi) {
  return data.frames.find(frame => frame.startGi <= gi && frame.endGi >= gi) || null;
}

function unionOf(data, startGi, endGi) {
  const nodes = data.steps.filter(step => step.gi >= startGi && step.gi <= endGi);
  if (!nodes.length) return null;
  return {
    left: Math.min.apply(null, nodes.map(node => node.left)),
    right: Math.max.apply(null, nodes.map(node => node.right)),
    top: Math.min.apply(null, nodes.map(node => node.top)),
    bottom: Math.max.apply(null, nodes.map(node => node.bottom))
  };
}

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
  await win.loadFile(path.join(ROOT, 'overlay', 'overlay.html'));
  await require('./enable-test-motion')(win);
  const ready = await waitFor(
    `!!(window.__ov && window.overlayAPI && typeof OverlayRoleMotion !== 'undefined' &&
      typeof OverlayRoleSegments !== 'undefined' && document.getElementById('role-frames'))`, 10000);
  if (!ready) {
    const diag = await run(`({
      ov: !!window.__ov, api: !!window.overlayAPI,
      motion: typeof OverlayRoleMotion, segments: typeof OverlayRoleSegments,
      colors: typeof OverlayRoleColors, ready: document.readyState
    })`).catch(err => ({ error: err.message }));
    throw new Error('悬浮窗测试页未就绪 ' + JSON.stringify(diag) + ' errors=' + pageErrors.join(' | '));
  }
  await sleep(240);

  /* ============ 一、角色分段色框 ============ */
  console.log('\n一、角色分段色框');
  await emitAxis(BASE_AXIS);
  await emitState(13);
  const groups = await snap();
  const startupFrame = findFrame(groups, 1);
  const xinFrame = findFrame(groups, 5);
  const liliFrame = findFrame(groups, 9);
  const noteFrame = findFrame(groups, 11);
  const suomingFrame = findFrame(groups, 14);
  check('真实窗口渲染角色色框（数量随分组收敛）',
    groups.layout === 'track' && groups.frames.length >= 4 && groups.frames.length <= 12 &&
    groups.visibleFrames.length >= 2,
    JSON.stringify({ frames: groups.frames.length, visible: groups.visibleFrames.length }));
  check('启动段锁暝 / 循环段心 / 莉莉各自使用属性色',
    !!startupFrame && startupFrame.color === '#4a9eff' &&
    !!xinFrame && xinFrame.color === '#8fe0dc' &&
    !!liliFrame && liliFrame.color === '#eed25e' &&
    !!suomingFrame && suomingFrame.color === '#4a9eff',
    JSON.stringify({ startup: startupFrame && startupFrame.color, xin: xinFrame && xinFrame.color,
      lili: liliFrame && liliFrame.color, suoming: suomingFrame && suomingFrame.color }));
  check('切人步骤归入目标角色（同角色连续操作共用一个框）',
    !!suomingFrame && suomingFrame.startGi === 12 && suomingFrame.endGi === 17,
    JSON.stringify(suomingFrame));
  check('注释独立中性虚线框，不并入其他角色',
    !!noteFrame && noteFrame.kind === 'note' && noteFrame.color === '#9090a0' &&
    noteFrame.startGi === 11 && noteFrame.endGi === 11,
    JSON.stringify(noteFrame));
  check('启动段与循环段、真实步骤与预告副本不跨段合并',
    groups.frames.every(frame => frame.key.indexOf('ghost:') === 0 || frame.key.indexOf('step:') === 0) &&
    groups.frames.filter(frame => frame.startGi <= 10).every(frame => frame.endGi <= 11),
    JSON.stringify(groups.frames.map(f => [f.key, f.startGi, f.endGi])));

  const currentFrame = findFrame(groups, 16);
  const currentUnion = unionOf(groups, currentFrame.startGi, currentFrame.endGi);
  const leftAligned = currentUnion.left < groups.viewport.left
    ? currentFrame.left <= groups.viewport.left + 3
    : Math.abs(currentFrame.left - (currentUnion.left - 9)) < 4;
  const rightAligned = currentFrame.right >= groups.viewport.right - 2 ||
    Math.abs(currentFrame.right - (currentUnion.right + 9)) < 4;
  check('当前角色框与可见步骤共用布局坐标（裁切后仍对齐）',
    !!currentFrame && currentFrame.current && !!currentUnion && leftAligned && rightAligned,
    JSON.stringify({ frame: currentFrame, union: currentUnion }));

  /* ============ 二、金色交接与自适应时长 ============ */
  console.log('\n二、金色交接与自适应时长');
  await emitState(12, null, 360);
  await emitState(13, null, 360);
  const before = await snap();
  check('推进前只有当前键为香槟金，角色框保持角色色',
    before.locked && before.locked.index === 13 && /linear-gradient/.test(before.locked.keyBg) &&
    /rgb\(26, 22, 16\)/.test(before.locked.keyColor) && !before.handoff,
    JSON.stringify({ locked: before.locked, handoff: before.handoff }));

  await emitProgress(14);
  await emit('state', { state: 'running', phase: 'loop', index: 14, total: 23, loop: true, mode: 'input', step: null });
  await sleep(55);
  const mid = await snap();
  const oldGi = before.locked.gi;
  const newGi = oldGi + 1;
  const oldStep = mid.steps.find(step => step.gi === oldGi);
  const newStep = mid.steps.find(step => step.gi === newGi);
  check('滑动中间帧: 旧键金色褪去、新键金色增强，且只有一张当前卡片',
    mid.handoff && mid.stats && mid.stats.animating &&
    !!oldStep && !!newStep && oldStep.hot > 0 && oldStep.hot < 1 && newStep.hot > 0 && newStep.hot < 1 &&
    mid.steps.filter(step => step.cls.indexOf('locked') >= 0).length === 1,
    JSON.stringify({ handoff: mid.handoff, stats: mid.stats, oldHot: oldStep && oldStep.hot, newHot: newStep && newStep.hot }));
  check('滑动中间帧角色色框不变金色，只做位置 / 宽度收缩',
    mid.visibleFrames.length > 0 && mid.frames.every(frame => frame.color !== '#ffda93'),
    JSON.stringify(mid.visibleFrames.map(f => f.color)));
  await shot('03-full-key-transition.png');
  await sleep(420);
  const after = await snap();
  check('滑动结束: 交接态清理，当前键回到香槟金',
    !after.handoff && after.stats && !after.stats.animating && after.stats.hotCount === 0 &&
    after.locked && after.locked.index === 14 && /linear-gradient/.test(after.locked.keyBg),
    JSON.stringify({ handoff: after.handoff, stats: after.stats, locked: after.locked }));

  const fastDurations = await run(`(() => {
    const out = [];
    [1000, 500, 300, 200, 150, 100, 80, 50].forEach(ms => {
      OverlayRoleMotion.noteAdvance('t' + ms + ':' + Date.now(), ms);
      out.push({ interval: ms, duration: OverlayRoleMotion.duration() });
    });
    return out;
  })()`);
  check('动画时长随按键间隔自适应（45–220ms）',
    JSON.stringify(fastDurations.map(item => item.duration)) ===
      JSON.stringify([220, 220, 135, 90, 68, 45, 45, 38]),
    JSON.stringify(fastDurations));

  /* ============ 三、左右边界收缩 ============ */
  console.log('\n三、左右边界收缩');
  let boundary = null;
  for (let index = 15; index <= 22; index += 1) {
    await emitState(index, null, 300);
    const data = await snap();
    const partial = data.visibleFrames.find(frame => {
      if (frame.current) return false;
      const union = unionOf(data, frame.startGi, frame.endGi);
      return union && union.left < data.viewport.left - 2 && union.right > data.viewport.left + 10;
    });
    if (partial) {
      const union = unionOf(data, partial.startGi, partial.endGi);
      boundary = { index, frame: partial, union, data };
      break;
    }
  }
  check('历史片段滑到最左侧时仍保留完整左圆角与边框',
    !!boundary && boundary.frame.left <= boundary.data.viewport.left + 3 &&
    boundary.frame.width > 6 && boundary.frame.current === false,
    boundary ? JSON.stringify({ frame: boundary.frame, union: boundary.union }) : '未找到部分离开视口的历史片段');
  if (boundary) {
    await shot('05-full-left-boundary.png');
    const radius = await run(`(() => {
      const el = document.querySelector('#role-frames .role-frame:not([hidden])');
      return el ? getComputedStyle(el).borderTopLeftRadius : '';
    })()`);
    check('色框圆角在左侧边界仍然生效', /^1[0-9](px|\.\d+px)$/.test(radius), radius);
  }
  const rightEntry = await snap();
  check('后续角色片段从右侧进入时边框自然展开、不压住其他步骤',
    rightEntry.visibleFrames.some(frame => frame.left > rightEntry.viewport.left &&
      frame.left < rightEntry.viewport.right && frame.right <= rightEntry.viewport.right + 1) &&
    rightEntry.overflow === 0,
    JSON.stringify({ frames: rightEntry.visibleFrames.length, overflow: rightEntry.overflow }));

  /* ============ 四、同属性配色 ============ */
  console.log('\n四、同属性配色');
  await emitAxis(SAME_ELEMENT_AXIS);
  await emitState(1, null, 380);
  const sameElement = await snap();
  const xinColor = findFrame(sameElement, 4);
  const suomingColor = findFrame(sameElement, 1);
  const liliColor = findFrame(sameElement, 9);
  check('两名导电角色颜色不同，且第一名保留属性色',
    !!xinColor && xinColor.color === '#4a9eff' &&
    !!suomingColor && suomingColor.color === '#ff8079' &&
    !!liliColor && liliColor.color === '#eed25e',
    JSON.stringify({ xin: xinColor && xinColor.color, suoming: suomingColor && suomingColor.color,
      lili: liliColor && liliColor.color }));
  await shot('07-same-element-team.png');

  await emitAxis(THREE_SAME_AXIS);
  await emitState(3, null, 380);
  const threeSame = await snap();
  const colors = [findFrame(threeSame, 1), findFrame(threeSame, 2), findFrame(threeSame, 4)]
    .filter(Boolean).map(frame => frame.color);
  check('三名同属性角色仍可区分',
    colors.length === 3 && new Set(colors.map(color => color.toLowerCase())).size === 3,
    JSON.stringify(colors));
  await shot('08-three-same-element.png');

  /* ============ 五、极简历史与更多预告 ============ */
  console.log('\n五、极简历史与更多预告');
  await emitAxis(BASE_AXIS);
  await emitState(13, null, 300);
  await setLayout('mini');
  await sleep(240);
  const miniWide = await snap();
  check('极简 980 保留左侧历史与 10+ 个后续操作',
    miniWide.layout === 'mini' && miniWide.visibleCount >= 10 && miniWide.visibleCount <= 16 &&
    miniWide.historyCount >= 1 && miniWide.miniHistory >= 1 && miniWide.overflow === 0,
    JSON.stringify({ visible: miniWide.visibleCount, history: miniWide.historyCount,
      plan: [miniWide.miniHistory, miniWide.miniAhead] }));
  check('极简底部角色色条随分组显示且高度 2–3px',
    miniWide.visibleFrames.length >= 1 &&
    miniWide.visibleFrames.every(frame => frame.height >= 2 && frame.height <= 4),
    JSON.stringify(miniWide.visibleFrames.map(f => [f.color, f.height])));
  await shot('09-minimal-history.png');
  await shot('10-minimal-wide.png');

  await resize(562, 115);
  await sleep(260);
  const miniNarrow = await snap();
  check('极简 562 窄窗保留 7–10 个操作且当前 / 下一步可读',
    miniNarrow.visibleCount >= 7 && miniNarrow.visibleCount <= 10 &&
    miniNarrow.visible.some(item => item.locked) &&
    miniNarrow.visible.some(item => item.next) && miniNarrow.overflow === 0,
    JSON.stringify({ visible: miniNarrow.visibleCount, overflow: miniNarrow.overflow }));
  await shot('11-minimal-narrow.png');
  await resize(980, 200);
  await sleep(240);

  /* ============ 六、聚焦模式 ============ */
  console.log('\n六、聚焦模式');
  await setLayout('focus');
  await sleep(220);
  const focus = await snap();
  check('聚焦模式隐藏分段色框 / 色条但保留当前卡片与金色键帽',
    focus.layout === 'focus' && focus.layerHidden === true && focus.locked &&
    /linear-gradient/.test(focus.locked.keyBg) && focus.stats && !focus.stats.animating,
    JSON.stringify({ hidden: focus.layerHidden, locked: focus.locked }));
  await shot('12-focus-mode.png');
  const focusHandoff = await run(`(async () => {
    window.__ov.emit('state', ${JSON.stringify({ state: 'running', phase: 'loop', index: 14, total: 23, loop: true, mode: 'input', step: null })});
    await new Promise(r => setTimeout(r, 45));
    return { handoff: document.getElementById('overlay-root').classList.contains('gold-handoff'),
      hot: [...document.querySelectorAll('#track .step')].filter(el => (parseFloat(el.style.getPropertyValue('--hot')) || 0) > 0.01).length };
  })()`);
  check('聚焦模式同样使用金色交接与自适应动画',
    focusHandoff.handoff && focusHandoff.hot >= 1, JSON.stringify(focusHandoff));
  await sleep(380);
  await setLayout('track');
  await sleep(220);
  await shot('01-full-role-groups.png');

  /* ============ 七、200 步长轴 ============ */
  console.log('\n七、200 步长轴');
  await emitAxis(longAxis());
  await emitState(100, null, 420);
  const long = await snap();
  check('200 步长轴仍窗口化: 挂载步骤 ≤ 49 + 8、色框数量有界',
    long.steps.length <= 49 && long.ghosts.length <= 8 && long.frames.length <= 30 &&
    long.overflow === 0,
    JSON.stringify({ steps: long.steps.length, ghosts: long.ghosts.length, frames: long.frames.length }));
  const longHopping = [];
  for (const index of [101, 102, 103, 102, 101, 104]) {
    await emitState(index, null, 45);
    const item = await snap();
    longHopping.push(item.locked ? item.locked.index : null);
  }
  await sleep(420);
  const longEnd = await snap();
  check('长轴快速连续推进 / 回退后视觉收敛到真实索引',
    longEnd.locked && longEnd.locked.index === 104 && !longEnd.handoff &&
    longEnd.alignError >= 0 && longEnd.alignError < 1,
    JSON.stringify({ hopping: longHopping, locked: longEnd.locked, align: longEnd.alignError }));

  /* ============ 八、手柄组合键 ============ */
  console.log('\n八、手柄组合键');
  await emitAxis(XBOX_AXIS);
  await emitState(14, null, 380);
  const xbox = await snap();
  const chordCheck = await run(`(() => {
    const step = document.querySelector('#track .step[data-gi="16"]');
    const cap = step ? step.querySelector('.keycap') : null;
    return { glyphs: step ? step.querySelectorAll('.gp-glyph').length : 0,
      binding: step && step.querySelector('.gp-glyph') ? step.querySelector('.gp-glyph').getAttribute('data-binding') : '' };
  })()`);
  check('Xbox 组合键 LB+X 作为单个键帽参与金色高亮',
    chordCheck.glyphs === 1 && chordCheck.binding === 'lb+west' && xbox.locked,
    JSON.stringify(chordCheck));
  await shot('13-xbox-full.png');
  await emitAxis(PS_AXIS);
  await emitState(14, null, 380);
  await shot('14-playstation-full.png');
  await setLayout('mini');
  await sleep(220);
  const psMini = await snap();
  check('极简手柄组合键不拆分、不截断',
    psMini.visible.every(item => item.glyphs <= 1) && psMini.overflow === 0,
    JSON.stringify({ visible: psMini.visibleCount, overflow: psMini.overflow }));
  await shot('15-gamepad-minimal.png');

  /* ============ 九、透明锁定 / 暂停恢复 / 关闭动画 ============ */
  console.log('\n九、透明锁定 / 暂停恢复 / 关闭动画');
  await setLayout('track');
  await emitAxis(BASE_AXIS);
  await emitState(13, null, 320);
  await setOverlay({ bgAlpha: 0 });
  const clear = await snap();
  check('全透明锁定仍显示角色色框与当前金色键帽',
    clear.visibleFrames.length >= 2 && clear.locked &&
    /linear-gradient/.test(clear.locked.keyBg),
    JSON.stringify({ frames: clear.visibleFrames.length, locked: clear.locked }));
  await shot('16-transparent-locked.png');

  await emit('state', { state: 'paused', phase: 'loop', index: 13, total: 23, loop: true, mode: 'input', step: null });
  await sleep(200);
  const paused = await snap();
  await emitProgress(14);
  await sleep(55);
  const resumeMid = await snap();
  await sleep(380);
  const resumed = await snap();
  check('暂停 / 继续后色框位置与配色稳定，继续时仍有金色交接',
    paused.frames.length === resumed.frames.length &&
    paused.visibleFrames.every(frame => resumed.frames.some(item =>
      item.color === frame.color && item.startGi === frame.startGi && item.endGi === frame.endGi)) &&
    resumeMid.handoff && resumed.locked && resumed.locked.index === 14,
    JSON.stringify({ paused: paused.visibleFrames.length, resumed: resumed.visibleFrames.length }));

  await setOverlay({ animation: false });
  await emitState(15);
  await sleep(40);
  const noAnim = await snap();
  check('关闭动画时立即完成到最终状态，色框与历史显示仍正常',
    !noAnim.handoff && noAnim.animated === false && noAnim.locked && noAnim.locked.index === 15 &&
    noAnim.alignError >= 0 && noAnim.alignError < 1 && noAnim.visibleFrames.length >= 2,
    JSON.stringify({ handoff: noAnim.handoff, animated: noAnim.animated, locked: noAnim.locked,
      align: noAnim.alignError }));
  await setOverlay({ animation: true });
  await sleep(220);

  /* ============ 十、快速输入与布局切换 ============ */
  console.log('\n十、快速输入与布局切换');
  await emitState(13, null, 260);
  for (const index of [14, 15, 16, 17, 18, 17, 16, 15, 14, 13]) {
    await emitState(index, null, 45);
  }
  await sleep(500);
  const rapid = await snap();
  check('连续快速推进 / 回退不排队，最终追上真实索引',
    rapid.locked && rapid.locked.index === 13 && !rapid.handoff &&
    rapid.alignError >= 0 && rapid.alignError < 1 &&
    rapid.steps.filter(step => step.cls.indexOf('locked') >= 0).length === 1,
    JSON.stringify({ locked: rapid.locked, handoff: rapid.handoff, align: rapid.alignError }));
  await shot('18-fast-input.png');

  for (const layout of ['focus', 'mini', 'track']) {
    await setLayout(layout);
    await sleep(180);
  }
  const switched = await snap();
  check('三种布局连续切换后色框 / 色条按布局重建',
    switched.layout === 'track' && switched.layerHidden === false &&
    switched.visibleFrames.length >= 2 && switched.overflow === 0,
    JSON.stringify({ layout: switched.layout, hidden: switched.layerHidden, frames: switched.visibleFrames.length }));

  /* ============ 十一、录制回归 ============ */
  console.log('\n十一、录制回归');
  await emit('record', { recording: true, steps: 2, phase: 'record', current: 'xin' });
  await sleep(180);
  const recording = await run(`({
    viewport: getComputedStyle(document.getElementById('viewport')).display,
    panel: getComputedStyle(document.getElementById('record-panel')).display
  })`);
  check('录制时轨道与角色色框隐藏，录制面板正常显示',
    recording.viewport === 'none' && recording.panel !== 'none', JSON.stringify(recording));
  await emit('record', { recording: false });
  await sleep(220);
  await emitState(13, null, 260);

  /* ============ 十二、循环衔接 ============ */
  console.log('\n十二、循环衔接');
  await emitState(22, null, 380);
  await emitProgress(0, { from: 22, loopRestart: true, phaseChanged: true });
  await sleep(60);
  const wrap = await snap();
  check('循环末步 → 首步保留金色交接与色框分组，不重复色框',
    wrap.handoff && wrap.stats && wrap.stats.animating &&
    new Set(wrap.frames.map(frame => frame.key)).size === wrap.frames.length,
    JSON.stringify({ handoff: wrap.handoff, stats: wrap.stats, frames: wrap.frames.length }));
  await shot('17-loop-transition.png');
  await sleep(420);

  /* ============ 交付截图（其余编号） ============ */
  if (SHOT_DIR) {
    console.log('\n交付截图');
    await resize(980, 200);
    await setLayout('track');
    await emitAxis(BASE_AXIS);
    await emitState(13, null, 380);
    await shot('01-full-role-groups.png');
    await emitState(12, null, 380);
    await shot('02-full-key-before.png');
    // 间隔接近 1 秒 → 渐变时长取上限 220ms；截图立即调用以保留真实中间帧
    await sleep(900);
    await emitProgress(13);
    await shot('03-full-key-transition.png');
    await sleep(420);
    await shot('04-full-key-after.png');
    await emitState(5, null, 380);
    await shot('06-full-role-switch.png');

    if (CAPTURE_DEMO) await captureDemos();
  }

  await emitAxis({ ...BASE_AXIS, targetLength: 3,
    startupSteps: [{ ...sw('suoming'), duration: 2 }],
    loopSteps: [2, 1, 0.5].map(duration => ({ ...skill('xin', 'normal'), duration })) });
  const status = () => run("document.querySelector('#play-status').textContent + '|' + document.querySelector('#play-status').dataset.tone");
  await emitState(0, { total: 3 });
  const first = await status();
  check('循环轴用时不累计启动轴', first.includes('2.0s / 3.0s|running'), first);
  await emitState(1, { total: 3 });
  const exact = await status();
  check('等于分段目标时不警告', exact.includes('3.0s / 3.0s|running'), exact);
  await emitState(2, { total: 3 });
  const over = await status();
  check('超出分段目标时保留原目标并警告', over.includes('3.5s / 3.0s|warn'), over);

  /* ============ 汇总 ============ */
  check('测试期间无页面脚本错误', pageErrors.length === 0, pageErrors.join(' | '));
}

/* ---------- 真实窗口连续帧（离线 HTML 回放素材） ---------- */

async function captureSequence(dir, ms, everyMs, advance) {
  fs.mkdirSync(dir, { recursive: true });
  let frames = 0;
  let stopped = false;
  const advanceLoop = (async () => {
    let index = 12;
    while (!stopped) {
      index = index >= 20 ? 13 : index + 1;
      await emitState(index, null, 0);
      await sleep(advance);
    }
  })();
  const started = Date.now();
  while (Date.now() - started < ms) {
    const image = await win.webContents.capturePage();
    fs.writeFileSync(path.join(dir, 'frame-' + String(frames).padStart(3, '0') + '.png'), image.toPNG());
    frames += 1;
    await sleep(everyMs);
  }
  stopped = true;
  await advanceLoop.catch(() => {});
  console.log('  [动态] ' + path.basename(dir) + ' ' + frames + ' 帧');
  return frames;
}

async function captureDemos() {
  console.log('\n动态演示连续帧（真实 Electron 窗口）');
  const root = path.join(SHOT_DIR, 'demo');
  await setLayout('track');
  await emitAxis(BASE_AXIS);
  await emitState(13, null, 300);
  await captureSequence(path.join(root, 'full'), 3000, 90, 900);
  await setLayout('mini');
  await sleep(220);
  await captureSequence(path.join(root, 'minimal'), 2600, 90, 700);
  await setLayout('track');
  await emitState(13, null, 300);
  await captureSequence(path.join(root, 'fast'), 1800, 55, 90);
}

/* ---------- 启动 ---------- */

const watchdog = setTimeout(() => {
  console.error('\n✗ 测试超时（180s）');
  app.exit(1);
}, 180000);

app.whenReady()
  .then(main)
  .catch(err => {
    fail += 1;
    failures.push('测试异常');
    console.error('\n✗ 测试异常: ' + (err && err.stack ? err.stack : err));
  })
  .then(async () => {
    clearTimeout(watchdog);
    console.log('\n' + '-'.repeat(56));
    console.log('O7 集成测试总计: ' + (pass + fail) + ' 项 · 通过 ' + pass + ' · 失败 ' + fail);
    if (fail) {
      console.log('失败项:');
      failures.forEach(name => console.log('  - ' + name));
    } else {
      console.log('全部通过');
    }
    console.log('临时目录: ' + TMP);
    console.log('-'.repeat(56));
    app.exit(fail ? 1 : 0);
  });
