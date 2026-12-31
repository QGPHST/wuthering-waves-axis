/* ============================================================
 * Electron 集成测试 · 1.1.0 D2 批量操作与高级编辑入口
 *
 * 覆盖: 跨段多选复制 / 移动 / 批量删除（顺序、指针、撤销、重载）、
 *       拆分 / 复制 / 移动 199–200–201 步容量（失败整批拒绝、零副作用）、
 *       200 步末步搜索 / 跨段与重名动作定位 / 原生按键 / Esc 分层、
 *       快捷键与弹窗 / 抽屉 / 菜单 / 按键捕获防误触、
 *       录制入口 / 取消 / 结果载入（可控桌面替身）、
 *       步骤批注与悬浮窗提示、F10 手动确认、恢复默认键位、
 *       撤销 / 重做 / 重载后的 v4 字段与两种尺寸截图。
 *
 * 运行: electron tests/e2e/editor-advanced.test.js
 *      可选 D2_SCREENSHOT_DIR=docs/1.1.0 输出 d2-*.png 截图。
 * 说明: 使用临时 userData 与可控 preload 替身，不读取 examples/ 个人样例，
 *       不在真实游戏中发送输入，不注册系统级监听。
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
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'wwaxis-d2-e2e-'));
app.commandLine.appendSwitch('force-device-scale-factor', '1');
// 遮挡测试窗口不应暂停提示浮层的 CSS 过渡。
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

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

/* ---------- 可控桌面桥替身（preload） ---------- */

const PRELOAD_SOURCE = `
const state = {
  calls: [],
  done: [],
  phase: 'idle',
  recording: false,
  startResult: { ok: true },
  stopResult: { ok: true },
  recordListeners: []
};
window.__d2Desktop = {
  calls: state.calls,
  axisCalls: () => state.calls.filter(c => c[0] === 'updateAxis').map(c => c[1]),
  setStartResult: r => { state.startResult = r; },
  setStopResult: r => { state.stopResult = r; },
  setRecording: v => {
    state.recording = !!v;
    state.phase = v ? 'recording' : 'idle';
  },
  pushRecordState: payload => {
    state.phase = payload.phase || (payload.recording ? 'recording' : 'idle');
    state.recording = !!payload.recording;
    state.recordListeners.slice().forEach(fn => fn(payload));
  },
  isRecording: () => state.recording,
  triggerDone: result => { state.done.slice().forEach(fn => fn(result)); },
  triggerFocus: () => window.dispatchEvent(new Event('focus'))
};
window.wwDesktop = {
  recordPrepare(payload) {
    state.calls.push(['recordPrepare', JSON.parse(JSON.stringify(payload || null))]);
    if (state.startResult && state.startResult.ok === false) return Promise.resolve(state.startResult);
    state.phase = 'preparing';
    state.recording = false;
    return Promise.resolve({
      ok: true,
      status: { sessionId: 1, phase: 'preparing', recording: false, team: payload && payload.team, startSlot: payload && payload.startSlot }
    });
  },
  recordStop() {
    state.calls.push(['recordStop']);
    const r = state.stopResult || { ok: true };
    state.phase = r.ok === false ? 'idle' : 'stopping';
    state.recording = false;
    return Promise.resolve(r);
  },
  getRecordStatus() {
    state.calls.push(['getRecordStatus']);
    return Promise.resolve({ phase: state.phase, recording: state.recording });
  },
  onRecordDone(fn) { state.done.push(fn); },
  onRecordState(fn) { state.recordListeners.push(fn); },
  updateAxis(axis) {
    state.calls.push(['updateAxis', JSON.parse(JSON.stringify(axis))]);
    return true;
  },
  showOverlay(axis) {
    state.calls.push(['showOverlay', JSON.parse(JSON.stringify(axis))]);
    return Promise.resolve(true);
  },
  hideOverlay() {
    state.calls.push(['hideOverlay']);
    return Promise.resolve(true);
  },
  getOverlayStatus() { return Promise.resolve({ visible: false, editing: false }); }
};
`;

const preloadPath = path.join(TMP, 'd2-preload.js');
fs.writeFileSync(preloadPath, PRELOAD_SOURCE, 'utf8');

/* ---------- 通用样例: 椿、散华、守岸人 ---------- */

const skill = (charId, action, extra) => Object.assign({ type: 'skill', charId, action }, extra || {});

function sampleAxis() {
  return {
    loop: true,
    loopCount: 2,
    variables: {},
    conditions: [],
    settings: {},
    startupSteps: ['normal', 'resonance', 'echo', 'ultimate']
      .map(action => skill('shorekeeper', action)),
    loopSteps: [
      { type: 'switch', to: 'shorekeeper' },
      skill('shorekeeper', 'resonance'),
      skill('shorekeeper', 'ultimate'),
      { type: 'switch', to: 'sanhua' },
      skill('sanhua', 'resonance'),
      skill('sanhua', 'ultimate'),
      { type: 'switch', to: 'camellya' },
      skill('camellya', 'resonance'),
      skill('camellya', 'echo'),
      skill('camellya', 'ultimate')
    ]
  };
}

const SAMPLE = sampleAxis();

/* ---------- 页面工具注入 ---------- */

const SEED_SOURCE = axis => `
(() => {
  localStorage.clear();
  localStorage.setItem('wwaxis_editor_layout', 'studio');
  localStorage.setItem('wwaxis-first-run-v1', '1');
  localStorage.setItem('wuthering_axis_teams_v1', JSON.stringify({
    activeId: 'sample',
    teams: [{ id: 'sample', name: '椿散守', members: ['camellya', 'sanhua', 'shorekeeper'] }]
  }));
  localStorage.setItem('wuthering_axis_team_axes_v1', JSON.stringify({ sample: ${JSON.stringify(axis)} }));
  return true;
})()`;

const SPY_SOURCE = `
(() => {
  const orig = Storage.saveDraft;
  window.__d2Draft = { saves: [], raw: [] };
  Storage.saveDraft = function (data) {
    window.__d2Draft.saves.push(JSON.parse(JSON.stringify(data)));
    return orig.call(this, data);
  };
  const proto = Object.getPrototypeOf(localStorage);
  const setItem = proto.setItem;
  proto.setItem = function (key, value) {
    if (key !== 'wwaxis_editor_layout') window.__d2Draft.raw.push(key);
    return setItem.call(this, key, value);
  };
  window.__d2ResetWrites = () => {
    window.__d2Draft.saves.length = 0;
    window.__d2Draft.raw.length = 0;
  };
  window.__d2Writes = () => JSON.parse(JSON.stringify(window.__d2Draft));
  return true;
})()`;

const helperSource = axis => `
(() => {
  window.__d2Orig = ${JSON.stringify(axis)};
  window.__d2Snap = () => JSON.stringify({
    startup: Timeline.getStartupSteps(),
    loop: Timeline.getLoopSteps(),
    active: Timeline.getActive(),
    cs: Timeline.cursorIndex('startup'),
    cl: Timeline.cursorIndex('loop'),
    sel: Timeline.getSelection(),
    canUndo: Timeline.canUndo(),
    canRedo: Timeline.canRedo()
  });
  window.__d2Seg = seg => {
    document.querySelector('.seg-btn[data-segment="' + seg + '"]').click();
    return true;
  };
  window.__d2ClickStep = (index, shift) => {
    const el = document.querySelector('.lane-step[data-index="' + index + '"]');
    if (!el) throw new Error('步卡未挂载: ' + index);
    el.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, shiftKey: !!shift }));
    return true;
  };
  window.__d2Key = (target, key, init) => target.dispatchEvent(new KeyboardEvent('keydown',
    Object.assign({ key: key, bubbles: true, cancelable: true }, init || {})));
  window.__d2Search = value => {
    const input = document.getElementById('ae-step-search');
    input.value = value;
    input.dispatchEvent(new Event('input', { bubbles: true }));
    return true;
  };
  window.__d2Calls = () => JSON.parse(JSON.stringify(window.__d2Desktop.calls));
  window.__d2AxisCalls = () => JSON.parse(JSON.stringify(window.__d2Desktop.axisCalls()));
  return true;
})()`;

/* ---------- 1.1.0 工作区右键更换技能图标: 合成样例与页面辅助 ---------- */

const ICON_AXIS = {
  loop: true,
  loopCount: 2,
  variables: {},
  conditions: [],
  settings: {},
  startupSteps: [
    { type: 'skill', id: 's-aug-e', charId: 'augusta', action: 'resonance', duration: 1.6 },
    { type: 'skill', id: 's-zani-n', charId: 'zani', action: 'normal', duration: 0.2 }
  ],
  loopSteps: [
    { type: 'skill', id: 'l-aug-r', charId: 'augusta', action: 'ultimate', duration: 2.8, input: 'KeyR', hint: '开大' },
    { type: 'skill', id: 'l-aug-e', charId: 'augusta', action: 'resonance', duration: 1.6 },
    { type: 'skill', id: 'l-aug-heavy', charId: 'augusta', action: 'heavy', duration: 0.3 },
    { type: 'skill', id: 'l-aug-normal', charId: 'augusta', action: 'normal', duration: 0.2 },
    { type: 'switch', id: 'l-sw-zani', to: 'zani' },
    { type: 'skill', id: 'l-zani-normal', charId: 'zani', action: 'normal', duration: 0.2 },
    { type: 'skill', id: 'l-zani-e', charId: 'zani', action: 'resonance', duration: 1.6 },
    { type: 'skill', id: 'l-zani-r', charId: 'zani', action: 'ultimate', duration: 2.8 },
    { type: 'note', id: 'l-note', text: '等 CD', duration: 0.5 },
    { type: 'skill', id: 'l-sanhua-e', charId: 'sanhua', action: 'resonance', duration: 1.6 },
    { type: 'skill', id: 'l-sanhua-echo', charId: 'sanhua', action: 'echo', duration: 0.1 },
    { type: 'skill', id: 'l-zani-params', charId: 'zani', action: 'normal', duration: 0.2,
      params: { duration: 0.2, variant: 'heavy-finale', hint: '嵌套提示' } }
  ]
};

// 赞妮放在队伍末位：分轨最下一行，便于 820×560 右下角避让与真实右键测试
const ICON_MEMBERS = ['augusta', 'sanhua', 'zani'];

const ICON_HELPERS = `(() => {
  window.__iv = {
    idx(id) { return Timeline.getLoopSteps().findIndex(s => s.id === id); },
    step(id) { return Timeline.getLoopSteps()[window.__iv.idx(id)]; },
    menu() { return document.querySelector('.ae-step-menu'); },
    sub() { return document.getElementById('step-variant-submenu'); },
    acts() { return [...document.querySelectorAll('.ae-step-menu.on button[data-act]')].map(b => b.dataset.act); },
    subItems() {
      const m = window.__iv.sub();
      if (!m || m.hidden) return [];
      return [...m.querySelectorAll('.step-variant-item')].map(it => {
        const img = it.querySelector('img');
        const fb = it.querySelector('.branch-icon > span');
        return { key: it.dataset.variantKey, kind: it.dataset.variantKind,
          label: (it.querySelector('.branch-name')?.textContent || '').trim(),
          checked: it.getAttribute('aria-checked'), current: it.classList.contains('is-current'),
          src: img ? img.getAttribute('src') : '', fallback: fb ? fb.textContent : '',
          fallbackVisible: !!fb && getComputedStyle(fb).display !== 'none' && fb.offsetWidth > 0,
          hasImg: !!img };
      });
    },
    hit(el) {
      if (!el) return false;
      const r = el.getBoundingClientRect();
      if (!r.width || !r.height) return false;
      if (r.left < 0 || r.top < 0 || r.right > innerWidth || r.bottom > innerHeight) return false;
      const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
      return !!hit && (hit === el || el.contains(hit) || hit.contains(el));
    },
    inside(el, margin) {
      if (!el) return false;
      const m = margin || 0;
      const r = el.getBoundingClientRect();
      return r.width > 0 && r.height > 0 && r.left >= m && r.top >= m && r.right <= innerWidth - m && r.bottom <= innerHeight - m;
    },
    focusKey() {
      const a = document.activeElement;
      return a && a.dataset ? { act: a.dataset.act, key: a.dataset.variantKey, kind: a.dataset.variantKind, tag: a.tagName }
        : { tag: a ? a.tagName : '' };
    },
    openIndex(segment, index, opts) {
      const o = opts || {};
      const el = document.querySelector((o.root || '') + '.tl-step[data-index="' + index + '"][data-segment="' + segment + '"]');
      if (!el) return { ok: false, reason: 'no-element', index };
      const target = (o.child && el.querySelector(o.child)) || el;
      const r = target.getBoundingClientRect();
      const x = o.x !== undefined ? o.x : r.left + r.width / 2;
      const y = o.y !== undefined ? o.y : r.top + r.height / 2;
      target.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: x, clientY: y }));
      return { ok: true, x, y, rect: { l: r.left, t: r.top, w: r.width, h: r.height } };
    },
    openStep(id, opts) { return window.__iv.openIndex('loop', window.__iv.idx(id), opts); },
    openSub() { const b = document.querySelector('.ae-step-menu.on [data-act="variant"]'); if (!b) return false; b.click(); return true; },
    pick(key) {
      const it = document.querySelector('#step-variant-submenu .step-variant-item[data-variant-key="' + key + '"]');
      if (!it) return false;
      it.click();
      return true;
    },
    esc() { window.__d2Key(document.body, 'Escape'); return true; },
    closeAll() {
      for (let i = 0; i < 3; i += 1) {
        if (!document.querySelector('.ae-step-menu.on')) break;
        window.__d2Key(document.body, 'Escape');
      }
      return !document.querySelector('.ae-step-menu.on');
    },
    stepEl(segment, index, child) {
      const el = document.querySelector('.tl-step[data-index="' + index + '"][data-segment="' + segment + '"]');
      return child && el ? (el.querySelector(child) || el) : el;
    },
    state(id) {
      const idx = window.__iv.idx(id);
      const step = Timeline.getLoopSteps()[idx];
      return { idx: idx, step: JSON.parse(JSON.stringify(step)) };
    }
  };
  return true;
})()`;

const iconShotDir = process.env.STEP_ICON_SCREENSHOT_DIR;
async function iconShot(name) {
  if (!iconShotDir) return;
  fs.mkdirSync(iconShotDir, { recursive: true });
  await waitFor("getComputedStyle(document.getElementById('status-toast')).opacity === '0'", 4000);
  await sleep(160);
  const png = (await win.webContents.capturePage()).toPNG();
  fs.writeFileSync(path.join(iconShotDir, name + '.png'), png);
}

let win = null;
const run = code => win.webContents.executeJavaScript(code);

let iconDebuggerAttached = false;
async function ensureCdp() {
  if (!win.webContents.debugger.isAttached()) {
    win.webContents.debugger.attach('1.3');
    iconDebuggerAttached = true;
  }
}
function detachCdp() {
  if (iconDebuggerAttached && win.webContents.debugger.isAttached()) {
    try { win.webContents.debugger.detach(); } catch (err) { /* 仅测试调试器 */ }
  }
  iconDebuggerAttached = false;
}
async function cdpSend(method, params) {
  await ensureCdp();
  return win.webContents.debugger.sendCommand('Input.' + method, params);
}
async function cdpClick(x, y, button) {
  const right = button === 'right';
  const name = right ? 'right' : 'left';
  await cdpSend('dispatchMouseEvent', { type: 'mouseMoved', x, y });
  await cdpSend('dispatchMouseEvent', { type: 'mousePressed', x, y, button: name, buttons: right ? 2 : 1, clickCount: 1 });
  await cdpSend('dispatchMouseEvent', { type: 'mouseReleased', x, y, button: name, buttons: 0, clickCount: 1 });
}
async function cdpKey(key, code, vk) {
  await cdpSend('dispatchKeyEvent', { type: 'keyDown', key, code, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk });
  await cdpSend('dispatchKeyEvent', { type: 'keyUp', key, code, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk });
}

/* ---------- UI-03 · 时间轴视图回归 ---------- */

const TIME_AUDIT = `(() => {
  const box = document.getElementById('timeline-container');
  const page = document.querySelector('.page-editor');
  const root = document.documentElement;
  const rect = el => {
    const r = el.getBoundingClientRect();
    return { l: r.left, t: r.top, r: r.right, b: r.bottom, w: r.width, h: r.height };
  };
  const inside = (child, parent, tol = 1.2) =>
    child.l >= parent.l - tol && child.r <= parent.r + tol &&
    child.t >= parent.t - tol && child.b <= parent.b + tol;
  const cards = [...box.querySelectorAll('.time-block')];
  const bad = [];
  let minWidth = Infinity;
  for (const card of cards) {
    const cr = rect(card);
    minWidth = Math.min(minWidth, Math.round(cr.w * 10) / 10);
    if (card.scrollWidth > card.clientWidth + 1 || card.scrollHeight > card.clientHeight + 1) {
      bad.push({ t: 'cardOverflow', idx: card.dataset.index, sw: card.scrollWidth,
        cw: card.clientWidth, sh: card.scrollHeight, ch: card.clientHeight });
    }
    if (getComputedStyle(card).display === 'none') continue;
    const children = [...card.querySelectorAll(
      '.time-index, .time-action, .time-char, .step-dur, .time-keycap, .step-badge, .step-warn-badge, .step-avatar')];
    for (const el of children) {
      const cs = getComputedStyle(el);
      if (cs.display === 'none' || cs.visibility === 'hidden') continue;
      if (el.classList.contains('step-avatar') && !el.textContent.trim() &&
          !el.querySelector('img') && !el.dataset.initial) continue;
      const er = rect(el);
      if (er.w < 1 || er.h < 1) {
        bad.push({ t: 'emptyChild', cls: el.className, idx: card.dataset.index });
        continue;
      }
      if (!inside(er, cr)) {
        bad.push({ t: 'childClipped', cls: el.className, idx: card.dataset.index, child: er, card: cr });
      }
    }
    const action = card.querySelector('.time-action');
    if (action && rect(action).h < 9) bad.push({ t: 'actionTiny', idx: card.dataset.index, h: rect(action).h });
    const img = card.querySelector('.step-avatar img');
    if (img && getComputedStyle(img).display !== 'none' && img.getAttribute('src')) {
      const fit = getComputedStyle(img).objectFit;
      if (!/cover|contain/.test(fit)) bad.push({ t: 'imgFit', fit });
      if (img.complete && img.naturalWidth > 0) {
        const ir = rect(img);
        if (Math.abs(ir.w - ir.h) > 1.5) bad.push({ t: 'imgRatio', w: ir.w, h: ir.h });
      }
    }
  }
  const segs = [...box.querySelectorAll('.tl-segment')].map(seg => {
    const name = seg.dataset.segment;
    const list = name === 'startup' ? Timeline.getStartupSteps() : Timeline.getLoopSteps();
    const durations = list.map(step => Simulator.stepDuration(step));
    const lo = TimelineTimeView.layout(durations, Timeline.getPxPerSec());
    const sCards = [...seg.querySelectorAll('.time-block')];
    const offsetBad = sCards.filter((card, i) => {
      const item = lo.items[i];
      return !item || Math.abs(parseFloat(card.style.left) - item.x) > 0.6 ||
        Math.abs(parseFloat(card.style.width) - item.width) > 0.6 ||
        Math.abs(card.offsetWidth - item.width) > 1.2;
    }).map(card => card.dataset.index);
    const ruler = seg.querySelector('.time-ruler');
    const track = seg.querySelector('.time-track');
    const ticks = [...seg.querySelectorAll('.time-tick')];
    const tickBad = ticks.filter(tick => {
      const sec = parseFloat(tick.textContent);
      return Math.abs(parseFloat(tick.style.left) - lo.xForTime(sec)) > 0.6;
    }).map(tick => tick.textContent);
    return {
      name, count: sCards.length, expected: list.length, offsetBad, tickBad,
      ticks: ticks.length, tick0: ticks[0] ? ticks[0].textContent : '',
      rulerW: Math.round(parseFloat(ruler ? ruler.style.width : '0')),
      trackW: Math.round(parseFloat(track ? track.style.width : '0')),
      totalW: Math.round(lo.totalWidth),
      boxesInsideTrack: sCards.every(card => card.offsetLeft >= 0 &&
        card.offsetLeft + card.offsetWidth <= lo.totalWidth + 1)
    };
  });
  const tick0 = box.querySelector('.time-tick');
  const tr = tick0 ? tick0.getBoundingClientRect() : null;
  const br = box.getBoundingClientRect();
  const tick0InBox = !!tr && tr.left >= br.left - 1 && tr.right <= br.right + 1;
  const pageOverflow = root.scrollWidth - innerWidth;
  let actionHit = true;
  for (const card of cards) {
    const r = card.getBoundingClientRect();
    if (r.right < br.left || r.left > br.right || r.bottom < br.top || r.top > br.bottom) continue;
    const btn = card.querySelector('.step-dur');
    if (btn) {
      const d = btn.getBoundingClientRect();
      const cx = d.left + d.width / 2;
      const cy = d.top + d.height / 2;
      const hit = document.elementFromPoint(cx, cy);
      actionHit = !!hit && (hit === btn || btn.contains(hit) || hit === card || card.contains(hit));
      if (!actionHit) bad.push({ t: 'durUnhittable', idx: card.dataset.index, cx, cy });
    }
    break;
  }
  const statusBadges = [...box.querySelectorAll('.time-status')].map(el => {
    const tip = el.dataset.tip || el.title || '';
    return {
      text: el.textContent.trim(),
      title: tip,
      parts: tip.split(' · ').filter(Boolean).length
    };
  });
  const warningBadges = [...box.querySelectorAll('.step-warn-badge')].map(el => ({
    text: el.textContent.trim(),
    inside: inside(rect(el), rect(el.closest('.time-block')))
  }));
  return {
    layout: page.dataset.layout, view: Timeline.getViewMode(), pps: Timeline.getPxPerSec(),
    innerW: innerWidth, innerH: innerHeight,
    cardCount: cards.length, minWidth, bad: [...bad],
    segs, tick0InBox, pageOverflow, actionHit,
    statusBadges, warningBadges,
    lang: I18n.getLang(), themeMode: document.documentElement.getAttribute('data-theme-mode'),
    firstAction: box.querySelector('.time-block .time-action') ? box.querySelector('.time-block .time-action').textContent : '',
    firstKey: box.querySelector('.time-block .time-keycap') ? box.querySelector('.time-block .time-keycap').textContent : '',
    firstChar: box.querySelector('.time-block .time-char') ? box.querySelector('.time-block .time-char').textContent : '',
    firstDur: box.querySelector('.time-block .step-dur') ? box.querySelector('.time-block .step-dur').textContent : '',
    nativeTitles: box.querySelectorAll('.time-block[title], .time-block [title]').length,
    cardTipsOk: cards.every(card => !!card.dataset.tip &&
      card.getAttribute('aria-label') === card.dataset.tip)
  };
})()`;

function timeAuditHealthy(a) {
  const segOk = a.segs.length === 2 && a.segs.every(seg =>
    seg.count === seg.expected && seg.offsetBad.length === 0 && seg.tickBad.length === 0 &&
    seg.ticks >= 2 && seg.tick0 === '0s' && seg.rulerW === seg.trackW &&
    seg.rulerW === seg.totalW && seg.boxesInsideTrack);
  const statusOk = a.statusBadges.every(b =>
    b.title && b.parts >= 1 &&
    parseFloat(b.text.replace(/[^\d.]/g, '')) === b.parts);
  return a.layout === 'studio' && a.view === 'time' && a.bad.length === 0 &&
    a.cardCount === 18 && a.minWidth >= 104 && segOk && a.tick0InBox &&
    a.pageOverflow <= 1 && a.actionHit && statusOk &&
    a.warningBadges.every(w => w.inside) && a.nativeTitles === 0 && a.cardTipsOk;
}

async function checkTimeView() {
  console.log('\nUI-03 工作区时间轴卡片防挤压与坐标一致');
  const TEAM = ['camellya', 'sanhua', 'shorekeeper'];
  const skill = (charId, action, duration) => ({ type: 'skill', charId, action, duration });
  const swap = (to, duration) => ({ type: 'switch', to, duration: duration || 0.5 });
  const timeAxis = {
    loop: true, variables: {}, conditions: [], loopCount: 0, settings: {},
    startupSteps: [
      swap('shorekeeper'), skill('shorekeeper', 'resonance', 1.6), skill('shorekeeper', 'ultimate', 2.8),
      swap('sanhua'), skill('sanhua', 'resonance', 1.6), skill('sanhua', 'ultimate', 2.8),
      swap('camellya'), skill('camellya', 'resonance', 1.6)
    ],
    loopSteps: [
      swap('shorekeeper'), skill('shorekeeper', 'resonance', 1.6), skill('shorekeeper', 'ultimate', 2.8),
      swap('camellya'), skill('camellya', 'resonance', 1.6), skill('camellya', 'ultimate', 2.8),
      swap('sanhua'), skill('sanhua', 'resonance', 1.6), skill('sanhua', 'ultimate', 2.8),
      skill('camellya', 'heavy', 2.8)
    ]
  };
  await seedAndReload(timeAxis);
  await run(`(() => {
    document.querySelector('.seg-btn[data-segment="loop"]').click();
    document.querySelector('#mode-toggle [data-mode="time"]').click();
    AppEditorLayout.showPanel('');
    return true;
  })()`);
  await sleep(280);
  await resizeEditor(1180, 760);
  await sleep(320);

  const base = await run(TIME_AUDIT);
  check('时间轴视图常规 1180×760：18 张卡片文字 / 头像 / 序号 / 徽章 / 耗时完整不裁切',
    timeAuditHealthy(base) && base.firstAction === '切换' && base.firstKey === '3' &&
    base.firstChar === '守岸人' && base.firstDur === '0.5s' &&
    base.warningBadges.length > 0 &&
    base.segs.every(seg => seg.name === 'startup' ? seg.rulerW >= 850 : seg.rulerW >= 1100),
    JSON.stringify(base));

  // 刻度与卡片累计时间一致：每个分段按 TimelineTimeView.layout 对齐，末步可达
  const coords = await run(`(() => {
    const box = document.getElementById('timeline-container');
    const lo = (name) => {
      const list = name === 'startup' ? Timeline.getStartupSteps() : Timeline.getLoopSteps();
      return TimelineTimeView.layout(list.map(step => Simulator.stepDuration(step)), Timeline.getPxPerSec());
    };
    const loop = lo('loop');
    const cards = [...box.querySelectorAll('.tl-segment[data-segment="loop"] .time-block')];
    const last = cards[cards.length - 1];
    return {
      ticks: [...box.querySelectorAll('.tl-segment[data-segment="loop"] .time-tick')].map(t => t.textContent),
      firstStart: loop.xForTime(loop.items[0].start),
      secondStart: loop.xForTime(loop.items[1].start),
      secondCardLeft: parseFloat(cards[1].style.left),
      lastEndX: loop.xForTime(loop.totalTime),
      lastRight: parseFloat(last.style.left) + parseFloat(last.style.width),
      lastRightInTrack: parseFloat(last.style.left) + parseFloat(last.style.width) <= loop.totalWidth + 0.5
    };
  })()`);
  check('短步最小宽度下刻度与卡片起点 / 末步仍共用同一时间→像素映射',
    coords.firstStart === 0 && coords.secondStart > 0 &&
    Math.abs(coords.secondCardLeft - coords.secondStart) < 0.6 &&
    Math.abs(coords.lastEndX - coords.lastRight) < 0.6 && coords.lastRightInTrack &&
    coords.ticks.length >= 2 && coords.ticks[0] === '0s',
    JSON.stringify(coords));

  // 选择 / 多选 / 右键菜单
  const interactions = await run(`(async () => {
    const wait = ms => new Promise(r => setTimeout(r, ms));
    const box = document.getElementById('timeline-container');
    const loopCard = (i) => box.querySelector('.tl-segment[data-segment="loop"] .time-block[data-index="' + i + '"]');
    const click = (el, shift) => el.dispatchEvent(new MouseEvent('click', {
      bubbles: true, cancelable: true, shiftKey: !!shift
    }));
    click(loopCard(1));
    await wait(100);
    const single = { active: Timeline.getActive(), cursor: Timeline.cursorIndex('loop'),
      seIndex: document.querySelector('.se-index') ? document.querySelector('.se-index').textContent : '' };
    click(loopCard(1), true);
    click(loopCard(2), true);
    await wait(100);
    const multi = { count: Timeline.getSelection().length,
      bar: document.getElementById('ae-selection-bar').classList.contains('on'),
      countText: document.getElementById('ae-sel-count').textContent };
    document.getElementById('ae-sel-clear').click();
    await wait(80);
    const card = loopCard(1);
    const r = card.getBoundingClientRect();
    card.dispatchEvent(new MouseEvent('contextmenu', {
      bubbles: true, cancelable: true, clientX: r.left + r.width / 2, clientY: r.top + r.height / 2
    }));
    await wait(80);
    const menuOpen = !!document.querySelector('.ae-step-menu.on');
    window.__d2Key(document.body, 'Escape');
    await wait(60);
    const menuClosed = !document.querySelector('.ae-step-menu.on');
    return { single, multi, menuOpen, menuClosed };
  })()`);
  check('时间轴卡片保留单选 / Shift 多选 / 右键菜单与 Esc 逐层退出',
    interactions.single.active === 'loop' && interactions.single.cursor === 1 &&
    interactions.single.seIndex === '2 / 10' && interactions.multi.count === 2 &&
    interactions.multi.bar && interactions.multi.countText === '已选 2 步' &&
    interactions.menuOpen && interactions.menuClosed, JSON.stringify(interactions));

  const crossSeg = await run(`(async () => {
    const wait = ms => new Promise(r => setTimeout(r, ms));
    const box = document.getElementById('timeline-container');
    box.querySelector('.tl-segment[data-segment="startup"] .time-block[data-index="1"]').click();
    await wait(100);
    const first = { active: Timeline.getActive(), cursor: Timeline.cursorIndex('startup'),
      seIndex: document.querySelector('.se-index') ? document.querySelector('.se-index').textContent : '' };
    box.querySelector('.tl-segment[data-segment="loop"] .time-block[data-index="3"]').click();
    await wait(100);
    return { first, back: { active: Timeline.getActive(), cursor: Timeline.cursorIndex('loop'),
      seIndex: document.querySelector('.se-index') ? document.querySelector('.se-index').textContent : '' } };
  })()`);
  check('时间轴视图点击两段卡片可准确定位到对应段与步号',
    crossSeg.first.active === 'startup' && crossSeg.first.cursor === 1 &&
    crossSeg.first.seIndex === '2 / 8' && crossSeg.back.active === 'loop' &&
    crossSeg.back.cursor === 3 && crossSeg.back.seIndex === '4 / 10',
    JSON.stringify(crossSeg));

  // 耗时按钮：点击 -> 弹窗修改 -> 宽度 / 后续卡片坐标同步 -> 撤销恢复
  const durationFlow = await run(`(async () => {
    const wait = ms => new Promise(r => setTimeout(r, ms));
    const box = document.getElementById('timeline-container');
    const cards = () => [...box.querySelectorAll('.tl-segment[data-segment="loop"] .time-block')];
    const before = { w: cards()[0].offsetWidth, nextLeft: cards()[1].offsetLeft,
      dur: cards()[0].querySelector('.step-dur').textContent, stored: Timeline.getLoopSteps()[0].duration };
    cards()[0].querySelector('.step-dur').click();
    await wait(120);
    const dialog = document.getElementById('modal-ui-dialog');
    const opened = dialog.classList.contains('on') &&
      document.getElementById('ui-dialog-title').textContent.includes('步骤耗时');
    const input = document.getElementById('ui-dialog-input');
    input.value = '3.0';
    document.getElementById('ui-dialog-ok').click();
    await wait(260);
    const afterCards = cards();
    const after = { w: afterCards[0].offsetWidth, nextLeft: afterCards[1].offsetLeft,
      dur: afterCards[0].querySelector('.step-dur').textContent,
      stored: Timeline.getLoopSteps()[0].duration,
      left: parseFloat(afterCards[0].style.left) };
    const undone = Timeline.undo();
    await wait(220);
    const restoredCards = cards();
    const restored = { w: restoredCards[0].offsetWidth, nextLeft: restoredCards[1].offsetLeft,
      dur: restoredCards[0].querySelector('.step-dur').textContent,
      stored: Timeline.getLoopSteps()[0].duration };
    return { opened, before, after, undone, restored };
  })()`);
  check('时间轴耗时按钮可点：3.0s 后卡片加宽且后续卡片按新坐标平移，撤销完整恢复',
    durationFlow.opened && durationFlow.before.w === 104 && durationFlow.before.dur === '0.5s' &&
    durationFlow.after.w === 120 && durationFlow.after.left === 0 &&
    durationFlow.after.dur === '3.0s' && durationFlow.after.stored === 3 &&
    durationFlow.after.nextLeft === durationFlow.before.nextLeft + 16 &&
    durationFlow.undone && durationFlow.restored.w === 104 &&
    durationFlow.restored.nextLeft === durationFlow.before.nextLeft &&
    durationFlow.restored.dur === '0.5s' && durationFlow.restored.stored === 0.5,
    JSON.stringify(durationFlow));

  // 拖拽落点与重排（落点按卡片实际几何，而非旧固定 44px / 2px 间距）
  const dragFlow = await run(`(async () => {
    const wait = ms => new Promise(r => setTimeout(r, ms));
    const box = document.getElementById('timeline-container');
    const seg = box.querySelector('.tl-segment[data-segment="loop"]');
    const stage = seg.querySelector('.tl-segment-stage');
    const cards = [...seg.querySelectorAll('.time-block')];
    const source = cards[0];
    const last = cards[cards.length - 1];
    const lr = last.getBoundingClientRect();
    const x = lr.right + 8;
    const y = lr.top + lr.height / 2;
    const dt = new DataTransfer();
    const send = (el, type) => el.dispatchEvent(new DragEvent(type, {
      clientX: x, clientY: y, bubbles: true, cancelable: true, dataTransfer: dt
    }));
    send(source, 'dragstart');
    send(stage, 'dragover');
    const hint = { drop: stage.classList.contains('drop-target') };
    send(stage, 'drop');
    send(source, 'dragend');
    await wait(200);
    const loop = Timeline.getLoopSteps();
    const moved = loop.length === 10 && loop[0].type === 'skill' &&
      loop[0].charId === 'shorekeeper' && loop[0].action === 'resonance' &&
      loop[9].type === 'switch' && loop[9].to === 'shorekeeper';
    const lo = TimelineTimeView.layout(loop.map(step => Simulator.stepDuration(step)), Timeline.getPxPerSec());
    const freshSeg = box.querySelector('.tl-segment[data-segment="loop"]');
    const afterCards = [...freshSeg.querySelectorAll('.time-block')];
    const offsetOk = afterCards.every((card, i) =>
      Math.abs(parseFloat(card.style.left) - lo.items[i].x) <= 0.6);
    const undone = Timeline.undo();
    await wait(180);
    return { hint, moved, offsetOk, undone, firstType: Timeline.getLoopSteps()[0].type };
  })()`);
  check('时间轴卡片拖到末尾重排后几何与布局一致，撤销恢复原顺序',
    dragFlow.hint.drop && dragFlow.moved && dragFlow.offsetOk &&
    dragFlow.undone && dragFlow.firstType === 'switch', JSON.stringify(dragFlow));

  // 双击删除 + 撤销恢复（保留原行为，不误伤耗时按钮）
  const dblFlow = await run(`(async () => {
    const wait = ms => new Promise(r => setTimeout(r, ms));
    const box = document.getElementById('timeline-container');
    const before = Timeline.getLoopSteps().length;
    const target = box.querySelector('.tl-segment[data-segment="loop"] .time-block[data-index="2"]');
    const dur = target.querySelector('.step-dur');
    const dt = dur.getBoundingClientRect();
    dur.dispatchEvent(new MouseEvent('dblclick', {
      bubbles: true, cancelable: true, clientX: dt.left + dt.width / 2, clientY: dt.top + dt.height / 2
    }));
    await wait(120);
    const durKept = Timeline.getLoopSteps().length === before;
    target.dispatchEvent(new MouseEvent('dblclick', { bubbles: true, cancelable: true }));
    await wait(160);
    const after = Timeline.getLoopSteps().length;
    const undone = Timeline.undo();
    await wait(160);
    return { durKept, after, undone, restored: Timeline.getLoopSteps().length };
  })()`);
  check('双击耗时按钮不删除步骤；双击卡片删除并可撤销恢复',
    dblFlow.durKept && dblFlow.after === 9 && dblFlow.undone && dblFlow.restored === 10,
    JSON.stringify(dblFlow));

  // 820×560 窄窗 / 侧栏展开收起 / 中英文 / 浅深与暖色主题 / 20·40·120 px/s
  const variantFailures = [];
  const auditVariant = async (label, extraOk) => {
    await run(`(() => { document.getElementById('timeline-container').scrollLeft = 0; return true; })()`);
    await sleep(120);
    const a = await run(`(() => { try { return ${TIME_AUDIT}; } catch (err) {
      return { __auditError: String(err && err.stack ? err.stack : err) };
    } })()`);
    if (a && a.__auditError) {
      variantFailures.push({ label, error: a.__auditError });
      check(label, false, a.__auditError);
      return a;
    }
    const ok = timeAuditHealthy(a) && (!extraOk || extraOk(a));
    if (!ok) variantFailures.push({ label, a });
    check(label, ok, ok ? '' : JSON.stringify({ a }));
    return a;
  };

  await resizeEditor(820, 560);
  await sleep(320);
  await auditVariant('820×560 窄窗时间轴卡片不挤压、0 秒刻度与后续刻度可见',
    a => a.innerW === 820 && a.innerH === 560);

  await resizeEditor(1180, 760);
  await sleep(300);
  await run("AppEditorLayout.showPanel('roster'); true");
  await sleep(220);
  await auditVariant('工作区展开角色列表时时间轴卡片仍可读');
  await run("AppEditorLayout.showPanel('details'); true");
  await sleep(220);
  await auditVariant('工作区展开步骤详情时时间轴卡片仍可读');
  await run("AppEditorLayout.showPanel(''); true");
  await sleep(180);

  await run(`(async () => {
    AppLanguage.setLang('en');
    await new Promise(r => setTimeout(r, 260));
    const box = document.getElementById('timeline-container');
    box.scrollLeft = 0;
    return true;
  })()`);
  await auditVariant('英文界面时间轴卡片不截断关键标识',
    a => a.lang === 'en' && a.firstAction.length > 0);
  await run(`(async () => {
    AppLanguage.setLang('zh');
    await new Promise(r => setTimeout(r, 260));
    return true;
  })()`);

  await run("Theme.apply({ preset: 'midnight' }); true");
  await sleep(120);
  await auditVariant('深色主题下时间轴卡片与刻度保持完整', a => a.themeMode === 'dark');
  await run("Theme.apply({ preset: 'custom', bg: '#f4e6cf', accent: '#b4691f' }); true");
  await sleep(120);
  await auditVariant('暖色自定义主题下时间轴卡片与刻度保持完整', a => a.themeMode === 'light');
  await run("Theme.apply({ preset: 'mist' }); true");
  await sleep(120);

  const ppsResults = [];
  for (const pps of [20, 40, 120]) {
    await run(`(async () => {
      Timeline.setPxPerSec(${pps});
      AppAxisEditor.renderInline(document.getElementById('timeline-container'));
      await new Promise(r => setTimeout(r, 160));
      document.getElementById('timeline-container').scrollLeft = 0;
      return true;
    })()`);
    await sleep(120);
    const audit = await run(TIME_AUDIT);
    const ok = timeAuditHealthy(audit) && audit.pps === pps &&
      audit.segs.every(seg => seg.rulerW === seg.trackW && seg.ticks >= 2);
    ppsResults.push({ pps, ok, audit });
    if (!ok) variantFailures.push({ label: pps + ' px/s', a: audit });
  }
  check('20 / 40 / 120 px/s 下卡片几何、刻度与轨道共用坐标且刻度可见',
    ppsResults.every(item => item.ok), JSON.stringify(ppsResults.map(item => ({
      pps: item.pps, ok: item.ok, segs: item.audit.segs.map(seg => [seg.name, seg.rulerW, seg.trackW, seg.tick0, seg.ticks])
    }))));
  if (variantFailures.length) {
    console.log('  变体失败详情: ' + JSON.stringify(variantFailures.map(f => f.label)));
  }
  await run(`(async () => {
    Timeline.setPxPerSec(40);
    AppAxisEditor.renderInline(document.getElementById('timeline-container'));
    await new Promise(r => setTimeout(r, 160));
    return true;
  })()`);

  // 长名称 / 长注释 / 缺图 / 极短步 / 多警告
  const stressAxis = {
    loop: true, variables: {}, conditions: [], loopCount: 0, settings: {},
    startupSteps: [
      { type: 'note', duration: 1.2,
        text: '这是一段很长很长的注释，用来确认时间轴卡片在窄宽度下能够换行显示并且不会溢出或裁切关键信息' },
      { type: 'skill', charId: 'ghost-char', action: 'resonance', duration: 0.1 },
      { type: 'switch', to: 'ghost-char', duration: 0.5, input: 'Digit3' },
      { type: 'skill', charId: 'camellya', action: 'normal', duration: 0.1 },
      { type: 'skill', charId: 'camellya', action: 'resonance', duration: 0.1 },
      { type: 'note', text: '即时', duration: 0, advance: 'auto' },
      { type: 'skill', charId: 'sanhua', action: 'dodge', duration: 0.1,
        inputs: ['ShiftLeft', 'Mouse2', 'KeyV'] }
    ],
    loopSteps: []
  };
  await seedAndReload(stressAxis);
  await resizeEditor(820, 560);
  await run(`(() => {
    document.querySelector('.seg-btn[data-segment="startup"]').click();
    document.querySelector('#mode-toggle [data-mode="time"]').click();
    return true;
  })()`);
  await sleep(520);
  const stress = await run(`(() => {
    const box = document.getElementById('timeline-container');
    const cards = [...box.querySelectorAll('.time-block')];
    const note = cards[0];
    const ghost = cards[1];
    const ghost2 = cards[2];
    const cap = cards[6].querySelector('.time-keycap');
    const name = cards[6].querySelector('.time-char');
    return {
      zero: cards[5].querySelector('.step-dur').textContent,
      autoKey: !!cards[5].querySelector('.time-keycap'),
      noteKey: note.querySelector('.time-keycap')?.innerText,
      noteVisible: !!note.querySelector('.time-keycap')?.offsetWidth,
      keys: cap.innerText, title: cards[6].dataset.tip || '',
      fits: cap.offsetWidth > 18 && name.offsetWidth >= 24 &&
        name.getBoundingClientRect().bottom <= cap.getBoundingClientRect().top + 1 &&
        cap.getBoundingClientRect().right <= cards[6].getBoundingClientRect().right,
      count: cards.length,
      widths: cards.map(c => c.offsetWidth),
      noteTitle: note.dataset.tip || '',
      noteFull: (note.dataset.tip || '').includes('这是一段很长很长的注释') &&
        (note.dataset.tip || '').includes('裁切关键信息'),
      noteClamp: getComputedStyle(note.querySelector('.time-action')).webkitLineClamp,
      ghostFallback: ghost.dataset.type === 'skill' &&
        !!ghost.querySelector('.step-avatar') &&
        !ghost.querySelector('.step-avatar img') &&
        ghost.querySelector('.step-avatar').dataset.initial.length > 0,
      ghostTitle: ghost.dataset.tip || '',
      ghost2Key: ghost2.querySelector('.time-keycap') ? ghost2.querySelector('.time-keycap').textContent : '',
      warningBadges: [...box.querySelectorAll('.step-warn-badge')].map(b => ({
        text: b.textContent.trim(), count: b.closest('.time-block').dataset.warningCount,
        inside: (() => {
          const r = b.getBoundingClientRect();
          const c = b.closest('.time-block').getBoundingClientRect();
          return r.left >= c.left - 1 && r.right <= c.right + 1 && r.top >= c.top - 1 && r.bottom <= c.bottom + 1;
        })()
      }))
    };
  })()`);
  check('长注释可查看全文、缺图回退首字、极短步仍保持最小可读宽度且告警徽标不被裁切',
    stress.count === 7 && stress.widths.every(w => w >= 104) && stress.noteFull &&
    stress.noteClamp === '2' && stress.ghostFallback && stress.ghost2Key === '3' &&
    stress.warningBadges.length > 0 && stress.warningBadges.every(b => b.inside),
    JSON.stringify(stress));
  check('零秒自动注释不显示确认键，手动注释保留 F10，备用键不挤掉角色名',
    stress.zero === '0.0s' && !stress.autoKey && stress.noteKey === 'F10' && stress.noteVisible &&
    stress.keys === 'Shift / RMB / V' && stress.title.includes(stress.keys) && stress.fits,
    JSON.stringify(stress));

  // 200 步长轴：虚拟挂载、末尾可达、点选 / 修改 / 撤销、搜索进入与退出
  const longSteps = Array.from({ length: 200 }, (_, i) => {
    if (i === 1) return { type: 'note', text: '即刻', duration: 0, advance: 'auto' };
    if (i === 199) return { type: 'skill', charId: 'shorekeeper', action: 'ultimate', duration: 2.8, hint: 'tail-marker' };
    const charId = TEAM[i % 3];
    if (i % 4 === 0) return swap(charId, 0.5);
    return skill(charId, i % 4 === 1 ? 'resonance' : (i % 4 === 2 ? 'ultimate' : 'normal'),
      i % 4 === 1 ? 1.6 : (i % 4 === 2 ? 2.8 : 0.1));
  });
  await seedAndReload({ loop: true, startupSteps: [skill(TEAM[0], 'normal', 1)], loopSteps: longSteps });
  await run(`(() => {
    document.querySelector('.seg-btn[data-segment="loop"]').click();
    document.querySelector('#mode-toggle [data-mode="time"]').click();
    return true;
  })()`);
  await sleep(260);
  const longInfo = await run(`(async () => {
    const wait = ms => new Promise(r => setTimeout(r, ms));
    const box = document.getElementById('timeline-container');
    const virtual = !!box.querySelector('.time-track-virtual');
    const located = AppStepPanel.locateStep('loop', 199);
    await wait(420);
    const loop = box.querySelector('.tl-segment[data-segment="loop"]');
    const cards = [...loop.querySelectorAll('.time-block')];
    const last = box.querySelector('.time-block[data-index="199"]');
    const lr = last ? last.getBoundingClientRect() : null;
    const br = box.getBoundingClientRect();
    const lo = TimelineTimeView.layout(Timeline.getLoopSteps().map(step => Simulator.stepDuration(step)), Timeline.getPxPerSec());
    const offsetOk = cards.every(card => {
      const i = Number(card.dataset.index);
      return Math.abs(parseFloat(card.style.left) - lo.items[i].x) <= 0.6 &&
        Math.abs(parseFloat(card.style.width) - lo.items[i].width) <= 0.6;
    });
    const rulerW = Math.round(parseFloat(loop.querySelector('.time-ruler').style.width));
    const trackW = Math.round(parseFloat(loop.querySelector('.time-track').style.width));
    const ticksOk = [...loop.querySelectorAll('.time-tick')].every(t => {
      const sec = parseFloat(t.textContent);
      return Math.abs(parseFloat(t.style.left) - lo.xForTime(sec)) <= 0.6;
    });
    return {
      virtual, mounted: cards.length, located,
      lastExists: !!last,
      lastInView: !!lr && lr.left >= br.left - 1 && lr.right <= br.right + 1,
      lastWidth: last ? last.offsetWidth : 0,
      lastTitle: last ? (last.dataset.tip || '') : '',
      offsetOk, rulerW, trackW, ticksOk, zero: lo.items[1].duration,
      totalW: Math.round(lo.totalWidth)
    };
  })()`);
  check('200 步时间轴按需挂载、滚到第 200 步可见且位置 / 刻度与统一布局一致',
    longInfo.virtual && longInfo.mounted > 0 && longInfo.mounted < 80 &&
    longInfo.located && longInfo.lastExists && longInfo.lastInView &&
    longInfo.lastWidth >= 104 && longInfo.lastTitle.includes('tail-marker') &&
    longInfo.zero === 0 && longInfo.offsetOk && longInfo.rulerW === longInfo.trackW &&
    longInfo.rulerW === longInfo.totalW && longInfo.ticksOk,
    JSON.stringify(longInfo));

  const longEdit = await run(`(async () => {
    const wait = ms => new Promise(r => setTimeout(r, ms));
    const box = document.getElementById('timeline-container');
    const last = box.querySelector('.time-block[data-index="199"]');
    last.click();
    await wait(120);
    const selected = { cursor: Timeline.cursorIndex('loop'), active: Timeline.getActive() };
    const visible = el => {
      if (!el || !el.offsetWidth) return false;
      const r = el.getBoundingClientRect();
      const b = box.getBoundingClientRect();
      return r.left >= b.left - 1 && r.right <= b.left + box.clientWidth + 1 &&
        r.top >= b.top - 1 && r.bottom <= b.top + box.clientHeight + 1;
    };
    const current = box.querySelector('.time-block[data-index="199"]');
    const before = { w: current.offsetWidth, dur: current.querySelector('.step-dur').textContent,
      visible: visible(current) && current.classList.contains('current') };
    const top = box.scrollTop;
    current.querySelector('.step-dur').click();
    await wait(120);
    const changed = !!document.querySelector('#modal-ui-dialog.on');
    document.getElementById('ui-dialog-input').value = '4.0';
    document.getElementById('ui-dialog-ok').click();
    await wait(300);
    const afterEl = box.querySelector('.time-block[data-index="199"]');
    const after = { w: afterEl ? afterEl.offsetWidth : 0, top, scroll: box.scrollTop,
      cursor: afterEl?.classList.contains('current'),
      dur: afterEl && afterEl.querySelector('.step-dur') ? afterEl.querySelector('.step-dur').textContent : '',
      inView: visible(afterEl) };
    const undone = Timeline.undo();
    await wait(180);
    const restored = box.querySelector('.time-block[data-index="199"]');
    return { selected, before, changed, after, undone, restoredVisible: visible(restored),
      restoredW: restored ? restored.offsetWidth : 0,
      restoredDur: restored && restored.querySelector('.step-dur') ? restored.querySelector('.step-dur').textContent : '' };
  })()`);
  check('200 步末步可点选并修改耗时，卡片增宽后仍可见且撤销恢复',
    longEdit.selected.cursor === 199 && longEdit.selected.active === 'loop' &&
    longEdit.before.visible && longEdit.before.w === 112 && longEdit.before.dur === '2.8s' &&
    longEdit.changed && longEdit.after.w === 160 &&
    longEdit.after.dur === '4.0s' && longEdit.after.inView && longEdit.undone &&
    longEdit.after.cursor && Math.abs(longEdit.after.top - longEdit.after.scroll) <= 1 &&
    longEdit.restoredVisible && longEdit.restoredW === 112 && longEdit.restoredDur === '2.8s',
    JSON.stringify(longEdit));

  const searchFlow = await run(`(async () => {
    const wait = ms => new Promise(r => setTimeout(r, ms));
    const box = document.getElementById('timeline-container');
    const input = document.getElementById('ae-step-search');
    input.focus();
    input.value = 'tail-marker';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    await wait(220);
    const searching = { mounted: box.querySelectorAll('.time-block[data-segment="loop"]').length,
      virtual: !!box.querySelector('.time-track-virtual') };
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
    await wait(320);
    const located = { cursor: Timeline.cursorIndex('loop'), active: Timeline.getActive(),
      current: box.querySelector('.time-block.search-current') ? box.querySelector('.time-block.search-current').dataset.index : '' };
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    await wait(260);
    const cleared = { value: input.value, hits: box.querySelectorAll('.search-hit').length,
      mounted: box.querySelectorAll('.time-block').length,
      virtual: !!box.querySelector('.time-track-virtual') };
    return { searching, located, cleared };
  })()`);
  check('200 步时间轴搜索时展开全部卡片并定位末步，Esc 清空后恢复按需挂载',
    searchFlow.searching.mounted === 200 && searchFlow.searching.virtual === false &&
    searchFlow.located.cursor === 199 && searchFlow.located.active === 'loop' &&
    searchFlow.located.current === '199' && searchFlow.cleared.value === '' &&
    searchFlow.cleared.hits === 0 && searchFlow.cleared.virtual === true &&
    searchFlow.cleared.mounted > 0 && searchFlow.cleared.mounted < 80,
    JSON.stringify(searchFlow));

  const tooltipTime = await run(`(async () => {
    try {
      const wait = ms => new Promise(r => setTimeout(r, ms));
      const tip = document.getElementById('timeline-tooltip');
      const card = document.querySelector('#timeline-container .time-block');
      if (!tip) return { missingTip: true };
      if (!card) return { missing: true };
      const r = card.getBoundingClientRect();
      card.dispatchEvent(new MouseEvent('mouseover', {
        bubbles: true, clientX: r.left + 12, clientY: r.top + 12
      }));
      await wait(200);
      const cs = getComputedStyle(tip);
      const shown = {
        on: tip.classList.contains('on'),
        match: tip.textContent === (card.dataset.tip || ''),
        nativeTitle: card.hasAttribute('title'),
        bg: cs.backgroundColor,
        radius: parseFloat(cs.borderRadius),
        z: Number(cs.zIndex),
        aria: tip.getAttribute('aria-hidden')
      };
      card.dispatchEvent(new MouseEvent('mouseout', { bubbles: true, relatedTarget: document.body }));
      await wait(130);
      const hidden = { on: tip.classList.contains('on'), aria: tip.getAttribute('aria-hidden') };
      return { shown, hidden };
    } catch (err) {
      return { error: String(err && err.stack || err) };
    }
  })()`);

  const tooltipViews = {};
  for (const [mode, selector] of [['lanes', '.lane-step'], ['keys', '.keys-step'], ['flat', '.tl-step']]) {
    tooltipViews[mode] = await run(`(async () => {
      try {
        const wait = ms => new Promise(r => setTimeout(r, ms));
        const btn = document.querySelector('#mode-toggle [data-mode="${mode}"]');
        if (!btn) return { missingMode: true };
        btn.click();
        await wait(320);
        const tip = document.getElementById('timeline-tooltip');
        const card = document.querySelector('#timeline-container ${selector}');
        if (!tip) return { missingTip: true };
        if (!card) return { missing: true };
        const r = card.getBoundingClientRect();
        card.dispatchEvent(new MouseEvent('mouseover', {
          bubbles: true, clientX: r.left + r.width / 2, clientY: r.top + r.height / 2
        }));
        await wait(210);
        const cs = getComputedStyle(tip);
        const shown = {
          on: tip.classList.contains('on'),
          text: tip.textContent,
          match: tip.textContent === (card.dataset.tip || ''),
          nativeTitle: card.hasAttribute('title'),
          label: card.getAttribute('aria-label') || '',
          aria: tip.getAttribute('aria-hidden'),
          bg: cs.backgroundColor,
          radius: parseFloat(cs.borderRadius),
          z: Number(cs.zIndex),
          newlines: /\\n/.test(card.dataset.tip || '')
        };
        if ('${mode}' === 'lanes') {
          document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
          await wait(100);
        } else {
          card.dispatchEvent(new MouseEvent('mouseout', { bubbles: true, relatedTarget: document.body }));
          await wait(130);
        }
        const hidden = { on: tip.classList.contains('on'), aria: tip.getAttribute('aria-hidden') };
        return { shown, hidden };
      } catch (err) {
        return { error: String(err && err.stack || err) };
      }
    })()`);
  }
  const tipColors = [tooltipTime, tooltipViews.lanes, tooltipViews.keys, tooltipViews.flat];
  const tipOk = tipColors.every(v => !v.missing && v.shown.on && v.shown.match === true &&
    v.shown.nativeTitle === false && v.shown.aria === 'false' &&
    v.shown.bg !== 'rgba(0, 0, 0, 0)' && v.shown.radius >= 6 && v.shown.z >= 1000 &&
    !v.hidden.on && v.hidden.aria === 'true');
  check('时间轴步骤悬停提示改为符合当前主题的浮层（无原生 title 提示，移出 / Esc 隐藏）',
    tipOk && tooltipViews.lanes.shown.newlines &&
    tooltipViews.lanes.shown.text.includes('Alt 拖动重排') &&
    tooltipViews.lanes.shown.label.includes('Alt 拖动重排'),
    JSON.stringify({ time: tooltipTime, lanes: tooltipViews.lanes,
      keys: tooltipViews.keys, flat: tooltipViews.flat }));

  const tooltipRace = await run(`(async () => {
    try {
      const wait = ms => new Promise(r => setTimeout(r, ms));
      const tip = document.getElementById('timeline-tooltip');
      const box = document.getElementById('timeline-container');
      const card = box.querySelector('.tl-step');
      if (!tip || !card) return { missing: true };
      const r = card.getBoundingClientRect();
      const entry = { x: r.left + 6, y: r.top + r.height / 2 };

      // 1) 延迟显示期间离开卡片：不应再弹出并残留
      card.dispatchEvent(new MouseEvent('mouseover', {
        bubbles: true, clientX: entry.x, clientY: entry.y
      }));
      await wait(35);
      card.dispatchEvent(new MouseEvent('mouseout', {
        bubbles: true, relatedTarget: box, clientX: entry.x, clientY: entry.y
      }));
      await wait(200);
      const earlyLeave = { on: tip.classList.contains('on'), aria: tip.getAttribute('aria-hidden') };

      // 2) 延迟期间移动指针：提示出现在最新指针位置，而不是进入卡片时的旧坐标
      const moved = { x: r.left + r.width - 6, y: r.top + r.height - 6 };
      card.dispatchEvent(new MouseEvent('mouseover', {
        bubbles: true, clientX: entry.x, clientY: entry.y
      }));
      await wait(35);
      card.dispatchEvent(new MouseEvent('mousemove', {
        bubbles: true, clientX: moved.x, clientY: moved.y
      }));
      // 等浮层完成 4px 入场位移，再按原有 2px 容差核对最终坐标。
      const deadline = performance.now() + 2500;
      while (!tip.classList.contains('on') || tip.getAnimations().length) {
        if (performance.now() >= deadline) throw new Error('等待提示浮层显示及过渡结束超时');
        await wait(16);
      }
      const tr = tip.getBoundingClientRect();
      const follow = {
        on: tip.classList.contains('on'),
        left: tr.left, top: tr.top, right: tr.right, bottom: tr.bottom,
        px: moved.x, py: moved.y, entryX: entry.x, entryY: entry.y
      };

      // 3) 提示显示中移入无 data-tip 区域：立即收起，不跟随鼠标残留
      const plain = box.querySelector('.tl-summary') || box;
      const pr = plain.getBoundingClientRect();
      plain.dispatchEvent(new MouseEvent('mouseover', {
        bubbles: true, relatedTarget: card, clientX: pr.left + 4, clientY: pr.top + 4
      }));
      plain.dispatchEvent(new MouseEvent('mousemove', {
        bubbles: true, clientX: pr.left + 12, clientY: pr.top + 12
      }));
      await wait(120);
      const leftToPlain = { on: tip.classList.contains('on'), aria: tip.getAttribute('aria-hidden') };

      // 4) 悬停期间卡片被重绘（节点脱离文档）：提示立即收起
      card.dispatchEvent(new MouseEvent('mouseover', {
        bubbles: true, clientX: entry.x, clientY: entry.y
      }));
      await wait(190);
      const shownBeforeRemove = tip.classList.contains('on');
      const parent = card.parentNode;
      const next = card.nextSibling;
      card.remove();
      await wait(100);
      const afterRemove = {
        shownBeforeRemove,
        on: tip.classList.contains('on'),
        aria: tip.getAttribute('aria-hidden')
      };
      if (next) parent.insertBefore(card, next); else parent.appendChild(card);
      return { earlyLeave, follow, leftToPlain, afterRemove };
    } catch (err) {
      return { error: String(err && err.stack || err) };
    }
  })()`);
  const follow = tooltipRace && tooltipRace.follow ? tooltipRace.follow : null;
  const nearLatest = !!follow && follow.on &&
    (Math.abs(follow.left - (follow.px + 14)) <= 2 ||
      Math.abs(follow.right - (follow.px - 14)) <= 2) &&
    (Math.abs(follow.top - (follow.py + 14)) <= 2 ||
      Math.abs(follow.bottom - (follow.py - 14)) <= 2);
  check('悬停提示防残留：延迟内离开不弹出、跟随最新指针、移入空白或卡片重绘立即收起',
    tooltipRace && !tooltipRace.error && !tooltipRace.missing &&
    tooltipRace.earlyLeave.on === false && tooltipRace.earlyLeave.aria === 'true' &&
    nearLatest &&
    tooltipRace.leftToPlain.on === false && tooltipRace.leftToPlain.aria === 'true' &&
    tooltipRace.afterRemove.shownBeforeRemove === true &&
    tooltipRace.afterRemove.on === false && tooltipRace.afterRemove.aria === 'true',
    JSON.stringify(tooltipRace));

  await resizeEditor(1180, 760);
  await sleep(200);
}

async function checkStepIconReplace() {
  console.log('\n工作区右键更换技能图标');
  await resizeEditor(1180, 760);
  await sleep(200);
  await seedIconAxis(ICON_AXIS, ICON_MEMBERS);
  await waitFor("!document.querySelector('#status-toast.show')", 3000);
  await ensureCdp();
  try {
    /* ---------- A. 真实 Electron 右键与点击：奥古斯塔 R 基础 → 三段 → 二段 → 基础 ---------- */
    await run(`(() => {
      Timeline.clearSelection();
      const idx = window.__iv.idx('l-aug-r');
      const el = document.querySelector('.lane-step[data-index="' + idx + '"]');
      if (el) el.click();
      return true;
    })()`);
    await sleep(240);
    await iconShot('augusta-before-1180');

    const pre = await run(`(() => {
      const idx0 = window.__iv.idx('l-aug-r');
      const idx1 = window.__iv.idx('l-aug-e');
      const idx5 = window.__iv.idx('l-zani-normal');
      const idx7 = window.__iv.idx('l-zani-r');
      window.__d2ClickStep(idx1, false);
      window.__d2ClickStep(idx5, true);
      window.__d2ClickStep(idx7, true);
      Timeline.setCursor('loop', idx1);
      Timeline.setActive('loop');
      AppSkillsPanel.selectCharacter('sanhua');
      const box = document.getElementById('timeline-container');
      box.scrollLeft = Math.min(40, Math.max(0, box.scrollWidth - box.clientWidth));
      window.__d2ResetWrites();
      window.__ivEvents.length = 0;
      const el = document.querySelector('.lane-step[data-index="' + idx0 + '"]');
      const img = el ? el.querySelector('.lane-image') : null;
      const s0 = Timeline.getLoopSteps()[idx0];
      return {
        idx0, idx1, idx5, idx7,
        step0: JSON.parse(JSON.stringify(s0)),
        startup: JSON.stringify(Timeline.getStartupSteps()),
        loop: JSON.stringify(Timeline.getLoopSteps()),
        count: Timeline.getLoopSteps().length,
        total: Timeline.getLanes('loop').totalTime,
        actions: Timeline.getLanes('loop').columns.map(c => c.type + ':' + (c.charId || '') + ':' + c.duration).join('|'),
        cursor: Timeline.cursorIndex('loop'),
        selection: Timeline.getSelection().map(r => r.segment + ':' + r.index),
        active: Timeline.getActive(),
        scroll: box.scrollLeft,
        selectedChar: AppSkillsPanel.getSelectedCharacter(),
        rev: Timeline.getRevision(),
        key: el ? el.dataset.key : '',
        label: el ? el.dataset.label : '',
        src: img ? img.getAttribute('src') : ''
      };
    })()`);

    const target0 = await run(`(() => {
      const el = document.querySelector('.lane-step[data-index="' + window.__iv.idx('l-aug-r') + '"]');
      const img = el.querySelector('.lane-image');
      const r = img && img.getBoundingClientRect().width > 0 ? img.getBoundingClientRect() : el.getBoundingClientRect();
      return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
    })()`);
    await cdpClick(target0.x, target0.y, 'right');
    await sleep(160);

    const mainMenu = await run(`(() => {
      const menu = window.__iv.menu();
      if (!menu || !menu.classList.contains('on')) return { on: false };
      const btns = [...menu.querySelectorAll('button[data-act]')];
      const first = btns[0];
      return {
        on: true,
        acts: btns.map(b => b.dataset.act),
        labels: btns.map(b => b.textContent.trim()),
        firstIcon: !!(first && first.querySelector('.ui-ico[data-ui="image"]')),
        firstArrow: !!(first && first.querySelector('.ae-sub-arrow')),
        firstAria: first ? {
          haspopup: first.getAttribute('aria-haspopup'), expanded: first.getAttribute('aria-expanded'),
          controls: first.getAttribute('aria-controls'), role: first.getAttribute('role')
        } : null,
        allHit: btns.every(b => window.__iv.hit(b)),
        inside: window.__iv.inside(menu, 0),
        active: window.__iv.focusKey().act,
        bottomBranch: SkillsBranches.isOpen(),
        selectedChar: AppSkillsPanel.getSelectedCharacter()
      };
    })()`);
    check('Electron 真实右键命中图标：有分支步骤显示五项菜单，更换图标位于从该步拆分上方',
      mainMenu.on && mainMenu.acts.join() === 'variant,split,duration,hint,delete' &&
      mainMenu.labels.join() === '更换图标,从该步拆分,耗时,批注,删除步骤' &&
      mainMenu.firstIcon && mainMenu.firstArrow && mainMenu.firstAria &&
      mainMenu.firstAria.haspopup === 'menu' && mainMenu.firstAria.expanded === 'false' &&
      mainMenu.firstAria.controls === 'step-variant-submenu' && mainMenu.firstAria.role === 'menuitem' &&
      mainMenu.allHit && mainMenu.inside && mainMenu.active === 'variant' &&
      !mainMenu.bottomBranch && mainMenu.selectedChar === 'sanhua', JSON.stringify(mainMenu));
    await iconShot('augusta-menu-1180');

    const vbtn = await run(`(() => {
      const b = document.querySelector('.ae-step-menu.on [data-act="variant"]');
      if (!b) return null;
      const r = b.getBoundingClientRect();
      return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
    })()`);
    if (vbtn) await cdpClick(vbtn.x, vbtn.y, 'left');
    await sleep(180);

    const sub0 = await run(`(() => {
      const sub = window.__iv.sub();
      const main = window.__iv.menu();
      if (!sub || sub.hidden || !main) return { open: false };
      const items = window.__iv.subItems();
      const sr = sub.getBoundingClientRect();
      const mr = main.getBoundingClientRect();
      const cur = sub.querySelector('.step-variant-item.is-current');
      const checkEl = sub.querySelector('.step-variant-item.is-current .step-variant-check');
      const nodes = [...sub.querySelectorAll('.step-variant-item')];
      const cs = cur ? getComputedStyle(cur) : null;
      return {
        open: true,
        labels: items.map(i => i.label),
        keys: items.map(i => i.key),
        checked: items.map(i => i.checked),
        src: items.map(i => i.src),
        currentKey: items.filter(i => i.current).map(i => i.key).join('|'),
        checkVisible: !!checkEl && checkEl.offsetWidth > 0 && getComputedStyle(checkEl).display !== 'none',
        currentBg: cs ? cs.backgroundColor : '',
        currentBorder: cs ? cs.borderTopColor : '',
        roles: nodes.every(n => n.getAttribute('role') === 'menuitemradio' && n.getAttribute('aria-label')),
        roleMenu: sub.getAttribute('role'),
        ariaLabel: sub.getAttribute('aria-label'),
        allHit: nodes.every(n => window.__iv.hit(n)),
        inside: window.__iv.inside(sub, 0),
        adjacent: sr.left >= mr.right - 1 || sr.right <= mr.left + 1,
        expanded: main.querySelector('[data-act="variant"]').getAttribute('aria-expanded'),
        activeKey: window.__iv.focusKey().key,
        activeInside: !!(document.activeElement && sub.contains(document.activeElement))
      };
    })()`);
    check('点击更换图标展开紧邻三选一子面板：基础首位、完整名称与图标、当前项描边勾选、可访问名称',
      sub0.open && sub0.keys.join() === ',ultimate2,ultimate3' &&
      sub0.labels.join() === '共鸣解放,共鸣解放二段,共鸣解放三段' &&
      sub0.checked.join() === 'true,false,false' && sub0.currentKey === '' &&
      sub0.src[0].endsWith('assets/skills/augusta/ultimate.png') &&
      sub0.src[1].endsWith('assets/skills/augusta/ultimate2.png') &&
      sub0.src[2].endsWith('assets/skills/augusta/ultimate3.png') &&
      sub0.checkVisible && sub0.currentBg !== 'rgba(0, 0, 0, 0)' && sub0.currentBorder !== 'rgba(0, 0, 0, 0)' &&
      sub0.roles && sub0.roleMenu === 'menu' && sub0.ariaLabel === '更换图标' &&
      sub0.allHit && sub0.inside && sub0.adjacent && sub0.expanded === 'true' &&
      sub0.activeKey === '' && sub0.activeInside, JSON.stringify(sub0));
    await iconShot('augusta-ultimate-options-1180');

    await run('window.__d2ResetWrites(); window.__ivEvents.length = 0; true');
    const opt3 = await run(`(() => {
      const it = document.querySelector('#step-variant-submenu .step-variant-item[data-variant-key="ultimate3"]');
      if (!it) return null;
      const r = it.getBoundingClientRect();
      return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
    })()`);
    if (opt3) await cdpClick(opt3.x, opt3.y, 'left');
    await sleep(520);

    const afterReal = await run(`(() => {
      const idx = window.__iv.idx('l-aug-r');
      const step = Timeline.getLoopSteps()[idx];
      const el = document.querySelector('.lane-step[data-index="' + idx + '"]');
      const img = el ? el.querySelector('.lane-image') : null;
      const menu = window.__iv.menu();
      const sub = window.__iv.sub();
      const writes = window.__d2Writes();
      const stored = JSON.parse(localStorage.getItem('wuthering_axis_team_axes_v1') || '{}')['icon-team'] || {};
      const storedStep = stored.loopSteps ? stored.loopSteps[idx] : null;
      let draftStep = null;
      try {
        const draft = Storage.getDraft();
        draftStep = draft && draft.loopSteps ? draft.loopSteps[idx] : null;
      } catch (err) { draftStep = null; }
      return {
        step0: JSON.parse(JSON.stringify(step)),
        loop: JSON.stringify(Timeline.getLoopSteps()),
        startup: JSON.stringify(Timeline.getStartupSteps()),
        menuOn: !!(menu && menu.classList.contains('on')),
        subHidden: !sub || sub.hidden,
        subItems: window.__iv.subItems().length,
        label: el ? el.dataset.label : '',
        key: el ? el.dataset.key : '',
        src: img ? img.getAttribute('src') : '',
        count: Timeline.getLoopSteps().length,
        total: Timeline.getLanes('loop').totalTime,
        cursor: Timeline.cursorIndex('loop'),
        selection: Timeline.getSelection().map(r => r.segment + ':' + r.index),
        active: Timeline.getActive(),
        scroll: document.getElementById('timeline-container').scrollLeft,
        selectedChar: AppSkillsPanel.getSelectedCharacter(),
        rev: Timeline.getRevision(),
        canUndo: Timeline.canUndo(), canRedo: Timeline.canRedo(),
        events: window.__ivEvents.map(e => e.viewOnly),
        saves: writes.saves.length,
        raw: writes.raw.slice(),
        storedVariant: storedStep ? storedStep.variant : null,
        draftVariant: draftStep ? draftStep.variant : null
      };
    })()`);
    const expectedLoop = JSON.stringify(JSON.parse(pre.loop).map((step, index) =>
      index === pre.idx0 ? Object.assign({}, step, { variant: 'ultimate3' }) : step));
    check('真实点击三段只替换一次：步骤 ID / 角色 / 动作 / 时长 / 键位 / 提示与总计不变，选区指针滚动保持',
      afterReal.step0.variant === 'ultimate3' &&
      JSON.stringify(afterReal.step0) === JSON.stringify(Object.assign({}, pre.step0, { variant: 'ultimate3' })) &&
      afterReal.loop === expectedLoop && afterReal.startup === pre.startup &&
      afterReal.count === pre.count && afterReal.total === pre.total &&
      afterReal.label.includes('共鸣解放三段') && afterReal.key === pre.key && afterReal.key === 'R' &&
      afterReal.src.endsWith('assets/skills/augusta/ultimate3.png') &&
      afterReal.menuOn === false && afterReal.subHidden === true && afterReal.subItems === 0 &&
      afterReal.cursor === pre.cursor && afterReal.selection.join() === pre.selection.join() &&
      afterReal.selection.length === 2 && afterReal.active === pre.active &&
      afterReal.scroll === pre.scroll && afterReal.selectedChar === 'sanhua',
      JSON.stringify({ after: afterReal, pre: { cursor: pre.cursor, selection: pre.selection, scroll: pre.scroll, key: pre.key } }));
    check('一次有效替换只产生一次非视图变更通知与一次草稿 / 队伍轴保存',
      afterReal.events.length === 1 && afterReal.events[0] === false &&
      afterReal.rev === pre.rev + 1 && afterReal.saves === 1 &&
      afterReal.raw.includes('wuthering_axis_team_axes_v1') &&
      afterReal.storedVariant === 'ultimate3' && afterReal.draftVariant === 'ultimate3',
      JSON.stringify({ events: afterReal.events, rev: afterReal.rev, saves: afterReal.saves,
        raw: afterReal.raw, stored: afterReal.storedVariant, draft: afterReal.draftVariant }));

    const panelFlow = await run(`(async () => {
      const wait = ms => new Promise(r => setTimeout(r, ms));
      const idx = window.__iv.idx('l-aug-r');
      const el = document.querySelector('.lane-step[data-index="' + idx + '"]');
      el.click();
      await wait(160);
      const editName = (document.querySelector('.se-name')?.textContent || '').trim();
      const editKey = (document.querySelector('.se-key')?.textContent || '').trim();
      const detailTag = (document.querySelector('#panel-step .step-detail-tag')?.textContent || '').trim();
      const input = document.getElementById('ae-step-search');
      input.focus();
      input.value = '共鸣解放三段';
      input.dispatchEvent(new Event('input', { bubbles: true }));
      await wait(80);
      const searchCount = (document.getElementById('ae-step-search-count')?.textContent || '').trim();
      const hits = document.querySelectorAll('#timeline-container .search-hit').length;
      input.value = '';
      input.dispatchEvent(new Event('input', { bubbles: true }));
      input.blur();
      await wait(80);
      return { editName, editKey, detailTag, searchCount, hits };
    })()`);
    check('替换后编辑条、步骤详情与搜索立即显示新形态名称，按键保持 R',
      panelFlow.editName.includes('共鸣解放三段') && panelFlow.editKey === 'R' &&
      panelFlow.detailTag.includes('共鸣解放三段') && panelFlow.searchCount === '1 处' &&
      panelFlow.hits === 1, JSON.stringify(panelFlow));
    await sleep(160);
    await iconShot('augusta-after-1180');

    // 菜单当前标记：三段 → 二段 → 基础
    const cycle = await run(`(async () => {
      const wait = ms => new Promise(r => setTimeout(r, ms));
      const out = {};
      const open = async () => {
        window.__iv.openStep('l-aug-r');
        await wait(40);
        window.__iv.openSub();
        await wait(60);
        return { labels: window.__iv.subItems().map(i => i.label), keys: window.__iv.subItems().map(i => i.key),
          current: window.__iv.subItems().filter(i => i.current).map(i => i.key).join('|'),
          checked: window.__iv.subItems().map(i => i.checked).join() };
      };
      out.cur3 = await open();
      window.__iv.pick('ultimate2');
      await wait(120);
      const s2 = window.__iv.step('l-aug-r');
      const el2 = window.__iv.stepEl('loop', window.__iv.idx('l-aug-r'));
      out.after2 = { variant: s2.variant, label: el2.dataset.label, key: el2.dataset.key,
        src: el2.querySelector('.lane-image')?.getAttribute('src') || '',
        count: Timeline.getLoopSteps().length, total: Timeline.getLanes('loop').totalTime };
      out.cur2 = await open();
      window.__iv.pick('');
      await wait(120);
      const sBase = window.__iv.step('l-aug-r');
      const elBase = window.__iv.stepEl('loop', window.__iv.idx('l-aug-r'));
      out.afterBase = { hasVariant: Object.prototype.hasOwnProperty.call(sBase, 'variant'),
        step: JSON.parse(JSON.stringify(sBase)),
        label: elBase.dataset.label, key: elBase.dataset.key,
        src: elBase.querySelector('.lane-image')?.getAttribute('src') || '',
        count: Timeline.getLoopSteps().length, total: Timeline.getLanes('loop').totalTime,
        menuOn: !!document.querySelector('.ae-step-menu.on'),
        subHidden: !window.__iv.sub() || window.__iv.sub().hidden };
      return out;
    })()`);
    check('右键菜单当前标记随形态切换：三段 → 二段 → 基础，标签 / 图标 / 数量与总时长同步且基础无残留',
      cycle.cur3.current === 'ultimate3' && cycle.cur3.checked === 'false,false,true' &&
      cycle.after2.variant === 'ultimate2' && cycle.after2.label.includes('共鸣解放二段') &&
      cycle.after2.key === pre.key && cycle.after2.src.endsWith('assets/skills/augusta/ultimate2.png') &&
      cycle.after2.count === pre.count && cycle.after2.total === pre.total &&
      cycle.cur2.current === 'ultimate2' && cycle.cur2.checked === 'false,true,false' &&
      cycle.afterBase.hasVariant === false &&
      JSON.stringify(cycle.afterBase.step) === JSON.stringify(pre.step0) &&
      cycle.afterBase.label.includes('共鸣解放') && !cycle.afterBase.label.includes('段') &&
      cycle.afterBase.key === pre.key && cycle.afterBase.src.endsWith('assets/skills/augusta/ultimate.png') &&
      cycle.afterBase.count === pre.count && cycle.afterBase.total === pre.total &&
      cycle.afterBase.menuOn === false && cycle.afterBase.subHidden === true, JSON.stringify(cycle));

    // 撤销 / 重做 DOM 同步与跟练预览名称
    const historyFlow = await run(`(async () => {
      const wait = ms => new Promise(r => setTimeout(r, ms));
      const idx = window.__iv.idx('l-aug-r');
      const labelOf = () => (window.__iv.stepEl('loop', idx).dataset.label || '');
      const srcOf = () => window.__iv.stepEl('loop', idx).querySelector('.lane-image')?.getAttribute('src') || '';
      Timeline.setStepVariant('loop', idx, 'ultimate3');
      await wait(60);
      const set = { label: labelOf(), src: srcOf(), variant: window.__iv.step('l-aug-r').variant, canUndo: Timeline.canUndo() };
      const undone = Timeline.undo();
      await wait(80);
      const afterUndo = { label: labelOf(), src: srcOf(), variant: window.__iv.step('l-aug-r').variant,
        hasVariant: Object.prototype.hasOwnProperty.call(window.__iv.step('l-aug-r'), 'variant'), canRedo: Timeline.canRedo() };
      const redone = Timeline.redo();
      await wait(80);
      const afterRedo = { label: labelOf(), src: srcOf(), variant: window.__iv.step('l-aug-r').variant };
      return { set, undone, afterUndo, redone, afterRedo };
    })()`);
    check('替换后撤销一次恢复原形态、重做一次恢复新形态，各视图节点即时同步',
      historyFlow.set.variant === 'ultimate3' && historyFlow.set.label.includes('共鸣解放三段') &&
      historyFlow.set.src.endsWith('ultimate3.png') &&
      historyFlow.undone && historyFlow.afterUndo.hasVariant === false &&
      historyFlow.afterUndo.label.includes('共鸣解放') && !historyFlow.afterUndo.label.includes('段') &&
      historyFlow.afterUndo.src.endsWith('assets/skills/augusta/ultimate.png') && historyFlow.afterUndo.canRedo &&
      historyFlow.redone && historyFlow.afterRedo.variant === 'ultimate3' &&
      historyFlow.afterRedo.label.includes('共鸣解放三段') && historyFlow.afterRedo.src.endsWith('ultimate3.png'),
      JSON.stringify(historyFlow));

    const practice = await run(`(async () => {
      const wait = ms => new Promise(r => setTimeout(r, ms));
      Timeline.setActive('loop');
      AppSkillsPanel.selectCharacter('augusta');
      await wait(120);
      const startButton = document.getElementById('practice-start');
      if (!startButton) return { missing: true };
      startButton.click();
      await wait(120);
      const strip = document.getElementById('practice-strip');
      const out = {
        active: !strip.hidden,
        name: (strip.querySelector('strong')?.textContent || '').trim(),
        key: (strip.querySelector('.pr-now kbd')?.textContent || '').trim(),
        status: (strip.querySelector('.pr-status')?.textContent || '').trim(),
        item: window.__iv.step('l-aug-r').variant
      };
      AppPractice.stop();
      await wait(80);
      out.stopped = strip.hidden;
      return out;
    })()`);
    check('跟练预览即时显示新形态名称且按键不变，停止后恢复',
      practice.active && practice.name.includes('共鸣解放三段') && practice.key === 'R' &&
      practice.stopped && practice.item === 'ultimate3', JSON.stringify(practice));

    /* ---------- B. 奥古斯塔共鸣技能 / 重击 / 普攻：分组与菜单切换 ---------- */
    const flowB = await run(`(async () => {
      const wait = ms => new Promise(r => setTimeout(r, ms));
      const snapBefore = JSON.stringify(Timeline.getLoopSteps());
      window.__d2ResetWrites();
      window.__ivEvents.length = 0;
      const openInfo = async id => {
        window.__iv.openStep(id);
        await wait(40);
        const acts = window.__iv.acts();
        const hasSub = window.__iv.openSub();
        await wait(70);
        const items = window.__iv.subItems();
        const sub = window.__iv.sub();
        const hit = hasSub && !!sub && [...sub.querySelectorAll('.step-variant-item')].every(el => window.__iv.hit(el));
        const inside = hasSub && window.__iv.inside(sub, 0);
        const current = items.filter(i => i.current).map(i => i.key).join('|');
        const closed = window.__iv.closeAll();
        await wait(30);
        return { acts, labels: items.map(i => i.label), keys: items.map(i => i.key),
          kinds: items.map(i => i.kind), current: current, hit, inside, closed,
          subHidden: !window.__iv.sub() || window.__iv.sub().hidden };
      };
      const e = await openInfo('l-aug-e');
      const heavy = await openInfo('l-aug-heavy');
      const normal = await openInfo('l-aug-normal');
      const writes = window.__d2Writes();
      return {
        e, heavy, normal,
        same: JSON.stringify(Timeline.getLoopSteps()) === snapBefore,
        writes: { saves: writes.saves.length, raw: writes.raw.length },
        events: window.__ivEvents.length, canUndo: Timeline.canUndo()
      };
    })()`);
    check('奥古斯塔共鸣技能 4 项、重击 2 项、普攻含解放普攻与升拳且不混入强化重击',
      flowB.e.acts.join() === 'variant,split,duration,hint,delete' &&
      flowB.e.labels.join() === '共鸣技能,强化共鸣技能1,强化共鸣技能2,强化共鸣技能3' &&
      flowB.e.keys.join() === ',resonance2,resonance3,enhanced-resonance3' && flowB.e.current === '' &&
      flowB.e.hit && flowB.e.inside && flowB.e.closed && flowB.e.subHidden &&
      flowB.heavy.labels.join() === '重击,强化重击' && flowB.heavy.keys.join() === ',enhanced-heavy' &&
      flowB.heavy.current === '' && flowB.heavy.hit && flowB.heavy.closed &&
      flowB.normal.acts.join() === 'variant,split,duration,hint,delete' &&
      flowB.normal.labels.join() === '普攻,共鸣解放普攻,升拳' &&
      flowB.normal.keys.join() === ',ultimate-normal,rising-punch' &&
      flowB.normal.current === '' && flowB.normal.closed && flowB.normal.subHidden &&
      flowB.same && flowB.writes.saves === 0 && flowB.writes.raw === 0 &&
      flowB.events === 0 && flowB.canUndo === true, JSON.stringify(flowB));

    await run(`(async () => {
      const wait = ms => new Promise(r => setTimeout(r, ms));
      window.__iv.openStep('l-sanhua-e');
      await wait(70);
      return true;
    })()`);
    await iconShot('plain-menu-1180');
    await run("window.__d2Key(document.body, 'Escape'); true");
    await sleep(60);

    await run(`(async () => {
      const wait = ms => new Promise(r => setTimeout(r, ms));
      window.__iv.openStep('l-zani-normal');
      await wait(60);
      window.__iv.openSub();
      await wait(100);
      return true;
    })()`);
    await iconShot('zani-normal-3-1180');
    await run("window.__d2Key(document.body, 'Escape'); window.__d2Key(document.body, 'Escape'); true");
    await sleep(70);

    /* ---------- C. 赞妮三选一 / 同绑 F / 底栏选中其他角色仍按右键目标 ---------- */
    const flowC = await run(`(async () => {
      const wait = ms => new Promise(r => setTimeout(r, ms));
      const desktop = window.wwDesktop;
      const hadKeymap = Object.prototype.hasOwnProperty.call(desktop, 'getKeymap');
      const savedKeymap = desktop.getKeymap;
      const out = {};
      const openInfo = async id => {
        window.__iv.openStep(id);
        await wait(40);
        const acts = window.__iv.acts();
        window.__iv.openSub();
        await wait(70);
        const items = window.__iv.subItems();
        const el = window.__iv.stepEl('loop', window.__iv.idx(id));
        return { acts, labels: items.map(i => i.label), keys: items.map(i => i.key),
          kinds: items.map(i => i.kind), current: items.filter(i => i.current).map(i => i.key).join('|'),
          label: el.dataset.label, key: el.dataset.key,
          selectedChar: AppSkillsPanel.getSelectedCharacter() };
      };
      try {
        AppSkillsPanel.selectCharacter('augusta');
        await wait(120);
        const nm = await openInfo('l-zani-normal');
        out.zaniNormal = nm;
        out.pickNormal = window.__iv.pick('enhanced-normal1');
        await wait(140);
        const sN = window.__iv.step('l-zani-normal');
        const lN = window.__iv.stepEl('loop', window.__iv.idx('l-zani-normal'));
        out.afterNormal = {
          step: JSON.parse(JSON.stringify(sN)), label: lN.dataset.label, key: lN.dataset.key,
          src: lN.querySelector('.lane-image')?.getAttribute('src') || '',
          selectedChar: AppSkillsPanel.getSelectedCharacter(),
          menuOn: !!document.querySelector('.ae-step-menu.on')
        };
        window.__iv.esc();
        await wait(30);

        desktop.getKeymap = async () => ({ resonance: 'KeyF', ultimate: 'KeyF' });
        await AppSettingsInput.loadKeymapIntoForm();
        AppSkillsPanel.selectCharacter('augusta');
        AppSkillsPanel.render();
        AppAxisEditor.renderInline(document.getElementById('timeline-container'));
        await wait(160);
        out.bottomSameKey = ['resonance', 'ultimate'].map(action => {
          const card = document.querySelector('#skills-panel .c2-card[data-action="' + action + '"]');
          return action + ':' + (card && card.querySelector('kbd') ? card.querySelector('kbd').textContent : '');
        }).join();
        out.stepKeys = {
          e: window.__iv.stepEl('loop', window.__iv.idx('l-zani-e')).dataset.key,
          r: window.__iv.stepEl('loop', window.__iv.idx('l-zani-r')).dataset.key
        };
        out.zaniE = await openInfo('l-zani-e');
        out.closeE = window.__iv.closeAll();
        await wait(30);
        out.zaniR = await openInfo('l-zani-r');
        out.pickUlt = window.__iv.pick('ultimate2');
        await wait(140);
        const sR = window.__iv.step('l-zani-r');
        const lR = window.__iv.stepEl('loop', window.__iv.idx('l-zani-r'));
        out.afterUlt = {
          step: JSON.parse(JSON.stringify(sR)), label: lR.dataset.label, key: lR.dataset.key,
          src: lR.querySelector('.lane-image')?.getAttribute('src') || '',
          selectedChar: AppSkillsPanel.getSelectedCharacter()
        };
        out.eUntouched = !Object.prototype.hasOwnProperty.call(window.__iv.step('l-zani-e'), 'variant');
      } finally {
        desktop.getKeymap = async () => ({
          normal: 'Mouse0', heavy: 'Mouse0', resonance: 'KeyE', echo: 'KeyQ',
          ultimate: 'KeyR', assist: '', switch: ['Digit1', 'Digit2', 'Digit3'], note: 'F10'
        });
        await AppSettingsInput.loadKeymapIntoForm();
        if (hadKeymap) desktop.getKeymap = savedKeymap;
        else delete desktop.getKeymap;
        AppSkillsPanel.selectCharacter('augusta');
        AppSkillsPanel.render();
        AppAxisEditor.renderInline(document.getElementById('timeline-container'));
        await wait(160);
      }
      out.restoredKeys = {
        e: window.__iv.stepEl('loop', window.__iv.idx('l-zani-e')).dataset.key,
        r: window.__iv.stepEl('loop', window.__iv.idx('l-zani-r')).dataset.key
      };
      out.bottomRestored = ['resonance', 'ultimate'].map(action => {
        const card = document.querySelector('#skills-panel .c2-card[data-action="' + action + '"]');
        return action + ':' + (card && card.querySelector('kbd') ? card.querySelector('kbd').textContent : '');
      }).join();
      return out;
    })()`);
    check('赞妮普攻三选一含重斩·终夜（仍归 normal），底栏选中奥古斯塔时右键仍按赞妮目标替换',
      flowC.zaniNormal.acts.join() === 'variant,split,duration,hint,delete' &&
      flowC.zaniNormal.labels.join() === '普攻,强化普攻,重斩·终夜' &&
      flowC.zaniNormal.keys.join() === ',enhanced-normal1,heavy-finale' &&
      flowC.zaniNormal.current === '' && flowC.zaniNormal.selectedChar === 'augusta' &&
      flowC.pickNormal && flowC.afterNormal.step.action === 'normal' &&
      flowC.afterNormal.step.charId === 'zani' && flowC.afterNormal.step.variant === 'enhanced-normal1' &&
      flowC.afterNormal.step.duration === 0.2 && flowC.afterNormal.label.includes('强化普攻') &&
      flowC.afterNormal.key === 'LMB' && flowC.afterNormal.src.endsWith('assets/skills/zani/enhanced-normal1.png') &&
      flowC.afterNormal.selectedChar === 'augusta' && flowC.afterNormal.menuOn === false,
      JSON.stringify({ menu: flowC.zaniNormal, after: flowC.afterNormal }));
    check('赞妮共鸣技能与解放同绑 F 时各只显示自己 2 项，键位不变且底栏角色不参与目标判断',
      flowC.bottomSameKey === 'resonance:F,ultimate:F' &&
      flowC.stepKeys.e === 'F' && flowC.stepKeys.r === 'F' &&
      flowC.zaniE.labels.join() === '共鸣技能,强化共鸣技能' &&
      flowC.zaniE.keys.join() === ',enhanced-resonance' && flowC.zaniE.current === '' &&
      flowC.zaniE.selectedChar === 'augusta' && flowC.closeE &&
      flowC.zaniR.labels.join() === '共鸣解放,共鸣解放二段' &&
      flowC.zaniR.keys.join() === ',ultimate2' && flowC.zaniR.current === '' &&
      flowC.zaniR.selectedChar === 'augusta' && flowC.pickUlt &&
      flowC.afterUlt.step.action === 'ultimate' && flowC.afterUlt.step.variant === 'ultimate2' &&
      flowC.afterUlt.step.duration === 2.8 && flowC.afterUlt.label.includes('共鸣解放二段') &&
      flowC.afterUlt.key === 'F' && flowC.afterUlt.src.endsWith('assets/skills/zani/ultimate2.png') &&
      flowC.eUntouched && flowC.restoredKeys.e === 'E' && flowC.restoredKeys.r === 'R' &&
      flowC.bottomRestored === 'resonance:E,ultimate:R', JSON.stringify(flowC));

    /* ---------- D. 分轨 / 按键谱 / 扁平 / 时间轴四视图同步与右键目标 ---------- */
    const viewResults = {};
    for (const mode of ['lanes', 'keys', 'flat', 'time']) {
      await run(`(async () => {
        const wait = ms => new Promise(r => setTimeout(r, ms));
        const btn = document.querySelector('#mode-toggle [data-mode="${mode}"]');
        if (btn) btn.click();
        else {
          Timeline.setViewMode('${mode}');
          AppAxisEditor.renderInline(document.getElementById('timeline-container'));
        }
        await wait(240);
        return true;
      })()`);
      const info = await run(`(() => {
        const idx5 = window.__iv.idx('l-zani-normal');
        const idx0 = window.__iv.idx('l-aug-r');
        const el5 = document.querySelector('.tl-step[data-index="' + idx5 + '"][data-segment="loop"]');
        const el0 = document.querySelector('.tl-step[data-index="' + idx0 + '"][data-segment="loop"]');
        let label5 = '';
        let label0 = '';
        let key5 = '';
        let src5 = '';
        let src0 = '';
        let tip5 = '';
        let dur5 = '';
        if ('${mode}' === 'lanes') {
          label5 = el5?.dataset.label || '';
          label0 = el0?.dataset.label || '';
          key5 = el5?.dataset.key || '';
          tip5 = el5?.dataset.tip || '';
          src5 = el5?.querySelector('.lane-image')?.getAttribute('src') || '';
          src0 = el0?.querySelector('.lane-image')?.getAttribute('src') || '';
        } else if ('${mode}' === 'keys') {
          label5 = (el5?.querySelector('.keys-action')?.textContent || '').trim();
          label0 = (el0?.querySelector('.keys-action')?.textContent || '').trim();
          key5 = [...(el5?.querySelectorAll('.keys-keycap') || [])].map(k => k.textContent).join('/');
          tip5 = el5?.dataset.tip || '';
        } else if ('${mode}' === 'flat') {
          label5 = (el5?.querySelector('.step-label')?.textContent || '').trim();
          label0 = (el0?.querySelector('.step-label')?.textContent || '').trim();
          tip5 = el5?.dataset.tip || '';
          dur5 = (el5?.querySelector('.step-dur')?.textContent || '').trim();
        } else {
          label5 = (el5?.querySelector('.time-action')?.textContent || '').trim();
          label0 = (el0?.querySelector('.time-action')?.textContent || '').trim();
          key5 = (el5?.querySelector('.time-keycap')?.textContent || '').trim();
          tip5 = el5?.dataset.tip || '';
        }
        return { mode: Timeline.getViewMode(), label5, label0, key5, src5, src0, tip5, dur5,
          count: Timeline.getLoopSteps().length, total: Timeline.getLanes('loop').totalTime };
      })()`);
      // 只在检查右键菜单时模拟前台，避免其他窗口抢焦点触发正常的失焦关闭。
      const menuView = await require('./with-page-focus.js')(win, () => run(`(async () => {
        const wait = ms => new Promise(r => setTimeout(r, ms));
        const frame = () => new Promise(resolve => requestAnimationFrame(resolve));
        await frame();
        await frame();
        const child = '${mode}' === 'lanes' ? '.lane-image'
          : '${mode}' === 'keys' ? '.keys-keycap' : '${mode}' === 'flat' ? '.step-label' : '.time-action';
        const opened = window.__iv.openStep('l-zani-normal', { child });
        await wait(50);
        const acts = window.__iv.acts();
        const firstExpanded = document.querySelector('.ae-step-menu.on [data-act="variant"]')?.getAttribute('aria-expanded');
        const subOpened = window.__iv.openSub();
        await wait(70);
        const items = window.__iv.subItems();
        const sub = window.__iv.sub();
        const allHit = !!sub && [...sub.querySelectorAll('.step-variant-item')].every(el => window.__iv.hit(el));
        const inside = window.__iv.inside(sub, 0);
        const closed = window.__iv.closeAll();
        await wait(30);
        return { opened: opened.ok, acts, firstExpanded, subOpened,
          labels: items.map(i => i.label), keys: items.map(i => i.key),
          current: items.filter(i => i.current).map(i => i.key).join('|'),
          allHit, inside, closed };
      })()`));
      viewResults[mode] = { info, menuView };
    }
    const viewOk = mode => {
      const { info, menuView } = viewResults[mode];
      const labelOk = info.label5.includes('强化普攻') && info.label0.includes('共鸣解放三段') &&
        info.tip5.includes('强化普攻') && info.count === pre.count && info.total === pre.total;
      const menuOk = menuView.opened && menuView.acts.join() === 'variant,split,duration,hint,delete' &&
        menuView.firstExpanded === 'false' && menuView.subOpened &&
        menuView.labels.join() === '普攻,强化普攻,重斩·终夜' &&
        menuView.keys.join() === ',enhanced-normal1,heavy-finale' &&
        menuView.current === 'enhanced-normal1' && menuView.allHit && menuView.inside && menuView.closed;
      return labelOk && menuOk;
    };
    check('四视图替换后立即显示新形态与图标（分轨 / 按键谱 / 扁平 / 时间轴），右键卡片内容仍按命中步骤',
      viewOk('lanes') && viewOk('keys') && viewOk('flat') && viewOk('time') &&
      viewResults.lanes.info.key5 === 'LMB' && viewResults.lanes.info.src5.endsWith('enhanced-normal1.png') &&
      viewResults.lanes.info.src0.endsWith('ultimate3.png') &&
      viewResults.flat.info.dur5 === '0.2s' &&
      viewResults.time.info.key5 === 'LMB' &&
      Object.keys(viewResults).every(mode => viewResults[mode].info.mode === mode),
      JSON.stringify(viewResults));

    await run(`(async () => {
      const btn = document.querySelector('#mode-toggle [data-mode="lanes"]');
      if (btn) btn.click();
      await new Promise(r => setTimeout(r, 220));
      return true;
    })()`);
    const detailFlow = await run(`(async () => {
      const wait = ms => new Promise(r => setTimeout(r, ms));
      const idx5 = window.__iv.idx('l-zani-normal');
      Timeline.setCursor('loop', idx5);
      Timeline.setActive('loop');
      AppStepPanel.setSelectedIndex(idx5);
      AppStepPanel.renderStepPanel();
      AppStepEdit.refresh();
      await wait(90);
      const editName = (document.querySelector('.se-name')?.textContent || '').trim();
      const editKey = (document.querySelector('.se-key')?.textContent || '').trim();
      const detailTag = (document.querySelector('#panel-step .step-detail-tag')?.textContent || '').trim();
      const el5 = window.__iv.stepEl('loop', idx5);
      const r = el5.getBoundingClientRect();
      el5.dispatchEvent(new MouseEvent('mouseover', { bubbles: true, clientX: r.left + r.width / 2, clientY: r.top + r.height / 2 }));
      await wait(190);
      const tt = document.getElementById('timeline-tooltip');
      const tipOn = tt.classList.contains('on');
      const tipText = (tt.textContent || '').trim();
      el5.dispatchEvent(new MouseEvent('mouseout', { bubbles: true, relatedTarget: document.body }));
      await wait(110);
      const input = document.getElementById('ae-step-search');
      input.focus();
      input.value = '强化普攻';
      input.dispatchEvent(new Event('input', { bubbles: true }));
      await wait(100);
      const searchCount = (document.getElementById('ae-step-search-count')?.textContent || '').trim();
      const hits = [...document.querySelectorAll('#timeline-container .search-hit')].map(el => el.dataset.segment + ':' + el.dataset.index);
      input.value = '';
      input.dispatchEvent(new Event('input', { bubbles: true }));
      input.blur();
      await wait(80);
      return { editName, editKey, detailTag, tip: el5.dataset.tip || '', tipOn, tipText, searchCount, hits,
        idx5: String(idx5) };
    })()`);
    check('编辑条 / 步骤详情 / 悬停提示 / 搜索同步显示新形态名称且按键仍为 LMB',
      detailFlow.editName.includes('强化普攻') && detailFlow.editKey === 'LMB' &&
      detailFlow.detailTag.includes('强化普攻') && detailFlow.tip.includes('强化普攻') &&
      detailFlow.tipOn && detailFlow.tipText.includes('强化普攻') &&
      detailFlow.searchCount === '1 处' && detailFlow.hits.length === 1 &&
      detailFlow.hits[0] === 'loop:' + detailFlow.idx5, JSON.stringify(detailFlow));

    /* ---------- E. 底栏互斥 / 键盘 / Esc 分层 / 防误触 / 连续 30 轮 ---------- */
    const interlock = await run(`(async () => {
      const wait = ms => new Promise(r => setTimeout(r, ms));
      AppSkillsPanel.selectCharacter('augusta');
      await wait(150);
      SkillsBranches.close();
      await wait(30);
      document.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, pointerType: 'mouse' }));
      const card = document.querySelector('#skills-panel .c2-card[data-action="ultimate"]');
      card.dispatchEvent(new PointerEvent('pointerenter', { pointerType: 'mouse' }));
      await wait(170);
      const bottomOpen = SkillsBranches.isOpen();
      window.__iv.openStep('l-aug-r');
      await wait(60);
      const mainOpen = !!document.querySelector('.ae-step-menu.on');
      const bottomClosed = !SkillsBranches.isOpen();
      document.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, pointerType: 'mouse' }));
      card.dispatchEvent(new PointerEvent('pointerenter', { pointerType: 'mouse' }));
      await wait(180);
      const hoverBlocked = !SkillsBranches.isOpen();
      const closed = window.__iv.closeAll();
      await wait(30);
      return { bottomOpen, mainOpen, bottomClosed, hoverBlocked, closed,
        selected: AppSkillsPanel.getSelectedCharacter() };
    })()`);
    check('步骤右键菜单打开时关闭底栏分支并阻止底栏悬停展开，避免两个菜单互抢焦点',
      interlock.bottomOpen && interlock.mainOpen && interlock.bottomClosed &&
      interlock.hoverBlocked && interlock.closed && interlock.selected === 'augusta',
      JSON.stringify(interlock));

    const keyState = () => run(`(() => {
      const sub = window.__iv.sub();
      const main = window.__iv.menu();
      const f = window.__iv.focusKey();
      return { act: f.act, key: f.key, kind: f.kind, tag: f.tag,
        mainOpen: !!(main && main.classList.contains('on')),
        subOpen: !!sub && !sub.hidden,
        expanded: main && main.querySelector('[data-act="variant"]')
          ? main.querySelector('[data-act="variant"]').getAttribute('aria-expanded') : null };
    })()`);

    await run("window.__iv.openStep('l-aug-r'); true");
    await sleep(80);
    const k0 = await keyState();
    await cdpKey('ArrowDown', 'ArrowDown', 40);
    await sleep(50);
    const k1 = await keyState();
    await cdpKey('ArrowUp', 'ArrowUp', 38);
    await sleep(50);
    const k2 = await keyState();
    await cdpKey('ArrowRight', 'ArrowRight', 39);
    await sleep(80);
    const k3 = await keyState();
    await cdpKey('ArrowLeft', 'ArrowLeft', 37);
    const leftOption = await keyState();
    await cdpKey('ArrowRight', 'ArrowRight', 39);
    const rightOption = await keyState();
    check('形态子菜单内左右键在三段与二段之间往返，当前勾选项保持不变',
      leftOption.subOpen && leftOption.key === 'ultimate2' && rightOption.subOpen && rightOption.key === 'ultimate3' &&
      await run("document.querySelector('.step-variant-item[aria-checked=true]')?.dataset.variantKey === 'ultimate3'"),
      JSON.stringify({ leftOption, rightOption }));
    await cdpKey('ArrowDown', 'ArrowDown', 40);
    await sleep(40);
    const k4 = await keyState();
    await cdpKey('ArrowDown', 'ArrowDown', 40);
    await sleep(40);
    const k5 = await keyState();
    check('键盘主菜单方向键移动、右方向键展开子面板并聚焦当前项，方向键在选项间移动',
      k0.mainOpen && k0.act === 'variant' && k1.act === 'split' && k2.act === 'variant' &&
      k3.subOpen && k3.key === 'ultimate3' && k3.kind === 'variant' && k3.expanded === 'true' &&
      k4.key === '' && k4.kind === 'base' && k5.key === 'ultimate2',
      JSON.stringify({ k0, k1, k2, k3, k4, k5 }));

    await run('window.__d2ResetWrites(); window.__ivEvents.length = 0; true');
    await cdpKey('Enter', 'Enter', 13);
    await sleep(460);
    const keyPick = await run(`(() => {
      const idx = window.__iv.idx('l-aug-r');
      const step = window.__iv.step('l-aug-r');
      const el = window.__iv.stepEl('loop', idx);
      const writes = window.__d2Writes();
      return {
        variant: step.variant, label: el.dataset.label,
        src: el.querySelector('.lane-image')?.getAttribute('src') || '',
        mainOpen: !!document.querySelector('.ae-step-menu.on'),
        subHidden: !window.__iv.sub() || window.__iv.sub().hidden,
        events: window.__ivEvents.map(e => e.viewOnly), saves: writes.saves.length,
        selection: Timeline.getSelection().length
      };
    })()`);
    check('子面板 Enter 确认只替换一次并收起两层菜单，一次通知一次保存',
      keyPick.variant === 'ultimate2' && keyPick.label.includes('共鸣解放二段') &&
      keyPick.src.endsWith('ultimate2.png') && !keyPick.mainOpen && keyPick.subHidden &&
      keyPick.events.join() === 'false' && keyPick.saves === 1 && keyPick.selection === 0,
      JSON.stringify(keyPick));
    await run('Timeline.undo(); true');
    await sleep(120);
    const undoneKey = await run(`(() => ({
      variant: window.__iv.step('l-aug-r').variant,
      label: window.__iv.stepEl('loop', window.__iv.idx('l-aug-r')).dataset.label
    }))()`);
    check('键盘替换后撤销一次恢复原形态', undoneKey.variant === 'ultimate3' &&
      undoneKey.label.includes('共鸣解放三段'), JSON.stringify(undoneKey));

    await run("window.__iv.openStep('l-aug-r'); true");
    await sleep(70);
    await cdpKey('ArrowRight', 'ArrowRight', 39);
    await sleep(60);
    await cdpKey('ArrowDown', 'ArrowDown', 40);
    await sleep(40);
    const spaceFocus = await keyState();
    await cdpKey(' ', 'Space', 32);
    await sleep(180);
    const spacePick = await run(`(() => {
      const idx = window.__iv.idx('l-aug-r');
      const step = window.__iv.step('l-aug-r');
      const el = window.__iv.stepEl('loop', idx);
      return { hasVariant: Object.prototype.hasOwnProperty.call(step, 'variant'),
        label: el.dataset.label,
        mainOpen: !!document.querySelector('.ae-step-menu.on'),
        subHidden: !window.__iv.sub() || window.__iv.sub().hidden };
    })()`);
    await run('Timeline.undo(); true');
    await sleep(120);
    check('子面板空格确认选回基础形态并清除 variant 字段、收起菜单，撤销恢复三段',
      spaceFocus.key === '' && spacePick.hasVariant === false &&
      spacePick.label.includes('共鸣解放') && !spacePick.label.includes('段') &&
      !spacePick.mainOpen && spacePick.subHidden &&
      (await run("window.__iv.step('l-aug-r').variant")) === 'ultimate3',
      JSON.stringify({ spaceFocus, spacePick }));

    const escSetup = await run(`(async () => {
      const wait = ms => new Promise(r => setTimeout(r, ms));
      Timeline.clearSelection();
      const idx5 = window.__iv.idx('l-zani-normal');
      Timeline.toggleSelection('loop', idx5);
      await wait(380);
      window.__d2ResetWrites();
      window.__ivEvents.length = 0;
      const before = JSON.stringify(Timeline.getLoopSteps());
      window.__iv.openStep('l-aug-r');
      await wait(40);
      return { selection: Timeline.getSelection().length, before };
    })()`);
    await cdpKey('ArrowRight', 'ArrowRight', 39);
    await sleep(70);
    const escK0 = await keyState();
    await cdpKey('Escape', 'Escape', 27);
    await sleep(70);
    const escK1 = await keyState();
    const escAfter1 = await run(`(() => ({ selection: Timeline.getSelection().length,
      axis: JSON.stringify(Timeline.getLoopSteps()), writes: window.__d2Writes() }))()`);
    await cdpKey('Escape', 'Escape', 27);
    await sleep(70);
    const escK2 = await keyState();
    const escAfter2 = await run(`(() => ({ selection: Timeline.getSelection().length,
      axis: JSON.stringify(Timeline.getLoopSteps()), events: window.__ivEvents.length,
      writes: window.__d2Writes() }))()`);
    check('Esc 分层：第一次关子面板并把焦点还给更换图标，第二次关主菜单，保留多选且不写轴',
      escSetup.selection === 1 && escK0.subOpen && escK1.mainOpen && !escK1.subOpen &&
      escK1.act === 'variant' && escK1.expanded === 'false' &&
      escAfter1.selection === 1 && escAfter1.axis === escSetup.before &&
      escAfter1.writes.saves.length === 0 && !escK2.mainOpen && !escK2.subOpen &&
      escAfter2.selection === 1 && escAfter2.axis === escSetup.before &&
      escAfter2.events === 0 && escAfter2.writes.saves.length === 0,
      JSON.stringify({ escSetup, escK0, escK1, escAfter1, escK2, escAfter2 }));

    await run(`(async () => {
      const wait = ms => new Promise(r => setTimeout(r, ms));
      window.__iv.openStep('l-aug-r');
      await wait(40);
      window.__iv.openSub();
      await wait(60);
      return true;
    })()`);
    const guardBefore = await run(`(() => ({
      selection: Timeline.getSelection().length, steps: Timeline.getLoopSteps().length,
      axis: JSON.stringify(Timeline.getLoopSteps())
    }))()`);
    await cdpKey('Delete', 'Delete', 46);
    await sleep(60);
    const afterDeleteKey = await run(`(() => ({
      selection: Timeline.getSelection().length, steps: Timeline.getLoopSteps().length,
      axis: JSON.stringify(Timeline.getLoopSteps()),
      subOpen: !!(window.__iv.sub() && !window.__iv.sub().hidden),
      mainOpen: !!document.querySelector('.ae-step-menu.on')
    }))()`);
    await run(`(() => { window.__d2Key(document.body, 'Escape', { isComposing: true }); return true; })()`);
    await sleep(60);
    const afterIme = await run(`(() => ({
      subOpen: !!(window.__iv.sub() && !window.__iv.sub().hidden),
      mainOpen: !!document.querySelector('.ae-step-menu.on')
    }))()`);
    await run(`(() => { window.__d2Key(document.body, 'Escape'); window.__d2Key(document.body, 'Escape'); return true; })()`);
    await sleep(50);
    const guardClosed = await run("!document.querySelector('.ae-step-menu.on')");
    check('子面板打开时 Delete 不误删多选、输入法组字 Esc 不关闭菜单，正常 Esc 仍可逐层退出',
      guardBefore.selection === 1 && afterDeleteKey.selection === 1 &&
      afterDeleteKey.steps === guardBefore.steps && afterDeleteKey.axis === guardBefore.axis &&
      afterDeleteKey.subOpen && afterDeleteKey.mainOpen &&
      afterIme.subOpen && afterIme.mainOpen && guardClosed,
      JSON.stringify({ guardBefore, afterDeleteKey, afterIme, guardClosed }));

    const rounds = await run(`(async () => {
      const wait = ms => new Promise(r => setTimeout(r, ms));
      Timeline.clearSelection();
      const before = JSON.stringify(Timeline.getLoopSteps());
      const beforeUndo = Timeline.canUndo();
      const beforeRev = Timeline.getRevision();
      window.__d2ResetWrites();
      window.__ivEvents.length = 0;
      const failures = [];
      for (let i = 0; i < 30; i += 1) {
        window.__iv.openStep('l-aug-r');
        if (!window.__iv.openSub()) failures.push('openSub:' + i);
        if (i % 3 === 2) {
          const outside = document.getElementById('timeline-container');
          outside.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }));
          outside.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
        } else {
          window.__d2Key(document.body, 'Escape');
          window.__d2Key(document.body, 'Escape');
        }
        await wait(8);
        const menuOpen = !!document.querySelector('.ae-step-menu.on');
        const sub = window.__iv.sub();
        const subHidden = !sub || sub.hidden;
        const subItems = window.__iv.subItems().length;
        const nodes = document.querySelectorAll('.ae-step-menu').length;
        const subNodes = document.querySelectorAll('#step-variant-submenu, .step-variant-menu').length;
        if (menuOpen || !subHidden || subItems || nodes !== 1 || subNodes !== 1) {
          failures.push(i + ':' + menuOpen + ':' + subHidden + ':' + subItems + ':' + nodes + ':' + subNodes);
        }
      }
      const writes = window.__d2Writes();
      return {
        failures,
        noChange: JSON.stringify(Timeline.getLoopSteps()) === before &&
          Timeline.canUndo() === beforeUndo && Timeline.getRevision() === beforeRev,
        saves: writes.saves.length, raw: writes.raw.length, events: window.__ivEvents.length,
        menuNodes: document.querySelectorAll('.ae-step-menu').length,
        subNodes: document.querySelectorAll('.step-variant-menu').length,
        subItems: window.__iv.subItems().length
      };
    })()`);
    check('连续 30 轮展开 / Esc / 外部点击关闭无残留菜单、重复节点、历史或写入',
      rounds.failures.length === 0 && rounds.noChange && rounds.saves === 0 && rounds.raw === 0 &&
      rounds.events === 0 && rounds.menuNodes === 1 && rounds.subNodes === 1 && rounds.subItems === 0,
      JSON.stringify(rounds));

    const oneShot = await run(`(async () => {
      const wait = ms => new Promise(r => setTimeout(r, ms));
      const idx = window.__iv.idx('l-aug-r');
      window.__d2ResetWrites();
      window.__ivEvents.length = 0;
      window.__iv.openStep('l-aug-r');
      await wait(20);
      window.__iv.openSub();
      await wait(40);
      const ok = window.__iv.pick('ultimate2');
      await wait(430);
      const writes = window.__d2Writes();
      return { ok, variant: window.__iv.step('l-aug-r').variant,
        label: window.__iv.stepEl('loop', idx).dataset.label,
        events: window.__ivEvents.map(e => e.viewOnly), saves: writes.saves.length,
        count: Timeline.getLoopSteps().length };
    })()`);
    check('30 轮开关后单次选择仍只替换一次、只写一次，无重复回调',
      oneShot.ok && oneShot.variant === 'ultimate2' && oneShot.label.includes('共鸣解放二段') &&
      oneShot.events.join() === 'false' && oneShot.saves === 1 && oneShot.count === pre.count,
      JSON.stringify(oneShot));

    /* ---------- F. 主题与英文界面 ---------- */
    const savedTheme = await run("JSON.stringify(Theme.get())");
    const savedLang = await run("I18n.getLang()");
    const themeCases = [
      { id: 'dawn', cfg: { preset: 'dawn' } },
      { id: 'midnight', cfg: { preset: 'midnight' } },
      { id: 'custom', cfg: { preset: 'custom', bg: '#1b2436', accent: '#e8a45c' } }
    ];
    const themeResults = [];
    for (const tc of themeCases) {
      await run(`Theme.apply(${JSON.stringify(tc.cfg)}); true`);
      await sleep(120);
      const opened = await run(`(async () => {
        const wait = ms => new Promise(r => setTimeout(r, ms));
        window.__iv.openStep('l-aug-r');
        await wait(40);
        window.__iv.openSub();
        await wait(90);
        const sub = window.__iv.sub();
        const main = window.__iv.menu();
        if (!sub || sub.hidden) return { open: false };
        const items = window.__iv.subItems();
        const nodes = [...sub.querySelectorAll('.step-variant-item')];
        const cur = sub.querySelector('.step-variant-item.is-current');
        const other = nodes.find(n => n !== cur);
        const cs = cur ? getComputedStyle(cur) : null;
        const os = other ? getComputedStyle(other) : null;
        const ms = getComputedStyle(sub);
        const checkEl = sub.querySelector('.step-variant-item.is-current .step-variant-check');
        return {
          open: true, labels: items.map(i => i.label),
          inside: window.__iv.inside(sub, 0), allHit: nodes.every(n => window.__iv.hit(n)),
          menuBg: ms.backgroundColor, menuBorder: ms.borderTopColor,
          curBorder: cs ? cs.borderTopColor : '', curBg: cs ? cs.backgroundColor : '',
          otherBorder: os ? os.borderTopColor : '',
          check: !!checkEl && checkEl.offsetWidth > 0,
          expanded: main.querySelector('[data-act="variant"]').getAttribute('aria-expanded')
        };
      })()`);
      themeResults.push(Object.assign({ id: tc.id }, opened));
      if (tc.id === 'dawn') await iconShot('augusta-options-dawn-1180');
      if (tc.id === 'midnight') await iconShot('augusta-options-dark-1180');
      await run("window.__d2Key(document.body, 'Escape'); window.__d2Key(document.body, 'Escape'); true");
      await sleep(70);
    }
    check('浅色 / 深色 / 自定义主题下子面板沿用主题变量、当前项描边勾选与悬停焦点可区分',
      themeResults.every(t => t.open && t.inside && t.allHit && t.check &&
        t.expanded === 'true' && t.menuBg !== 'rgba(0, 0, 0, 0)' &&
        t.menuBorder !== 'rgba(0, 0, 0, 0)' && t.curBg !== 'rgba(0, 0, 0, 0)' &&
        t.curBorder !== 'rgba(0, 0, 0, 0)' && t.curBorder !== t.otherBorder &&
        t.labels.join() === '共鸣解放,共鸣解放二段,共鸣解放三段') &&
      new Set(themeResults.map(t => t.menuBg)).size === themeCases.length &&
      new Set(themeResults.map(t => t.menuBorder)).size === themeCases.length,
      JSON.stringify(themeResults));

    await run(`Theme.apply(JSON.parse(${JSON.stringify(savedTheme)})); true`);
    await sleep(80);
    if (savedLang !== 'en') {
      await run("AppLanguage.setLang('en'); true");
      await sleep(220);
    }
    const english = await run(`(async () => {
      const wait = ms => new Promise(r => setTimeout(r, ms));
      window.__iv.openStep('l-aug-r');
      await wait(50);
      const menu = window.__iv.menu();
      const variantBtn = menu.querySelector('[data-act="variant"]');
      const labels = [...menu.querySelectorAll('button[data-act]')].map(b => b.textContent.trim());
      window.__iv.openSub();
      await wait(80);
      const sub = window.__iv.sub();
      const items = window.__iv.subItems();
      return {
        lang: I18n.getLang(),
        triggerLabel: variantBtn.textContent.trim(),
        menuFirst: labels[0],
        menuLabels: labels,
        subAria: sub.getAttribute('aria-label'),
        itemLabels: items.map(i => i.label),
        itemKeys: items.map(i => i.key),
        current: items.filter(i => i.current).map(i => i.key).join('|'),
        inside: window.__iv.inside(sub, 0),
        allHit: [...sub.querySelectorAll('.step-variant-item')].every(n => window.__iv.hit(n))
      };
    })()`);
    await iconShot('augusta-options-en-1180');
    await run("window.__d2Key(document.body, 'Escape'); window.__d2Key(document.body, 'Escape'); true");
    await sleep(60);
    check('英文界面入口为 Change icon，主菜单与子面板名称、aria-label 及当前标记同步翻译',
      english.lang === 'en' && english.triggerLabel === 'Change icon' &&
      english.menuFirst === 'Change icon' && english.subAria === 'Change icon' &&
      english.menuLabels.join() === 'Change icon,Split from this step,Duration,Hint,Delete step' &&
      english.itemLabels.join() === 'Resonance Liberation,Resonance Liberation II,Resonance Liberation III' &&
      english.itemKeys.join() === ',ultimate2,ultimate3' && english.current === 'ultimate2' &&
      english.inside && english.allHit, JSON.stringify(english));
    await run(`(() => {
      if (I18n.getLang() !== 'zh') AppLanguage.setLang('zh');
      Theme.apply(JSON.parse(${JSON.stringify(savedTheme)}));
      return true;
    })()`);
    await sleep(180);

    /* ---------- G. 临时注册缺图回退 / 820 窄窗避让 / 长列表滚动 ---------- */
    await run(`(() => {
      window.__ivHadSanhua = Object.prototype.hasOwnProperty.call(CHARACTER_EXTRA_ICONS, 'sanhua');
      window.__ivSavedSanhua = window.__ivHadSanhua ? CHARACTER_EXTRA_ICONS.sanhua : null;
      CHARACTER_EXTRA_ICONS.sanhua = [
        ['s-res-miss', '测试缺图形态', 'resonance'],
        ['s-res-miss', '重复登记', 'resonance'],
        ['s-res-bad', '非法协奏', 'assist'],
        ['Bad Key', '非法键', 'resonance'],
        ['s-echo-ok', '声骸测试形态', 'echo']
      ];
      SkillsBranches.close();
      return true;
    })()`);
    try {
      const tempRes = await run(`(async () => {
        const wait = ms => new Promise(r => setTimeout(r, ms));
        window.__iv.openStep('l-sanhua-e');
        await wait(50);
        const acts = window.__iv.acts();
        window.__iv.openSub();
        await wait(100);
        const items = window.__iv.subItems();
        const missing = items.find(i => i.key === 's-res-miss');
        return {
          acts, labels: items.map(i => i.label), keys: items.map(i => i.key),
          kinds: items.map(i => i.kind), current: items.filter(i => i.current).map(i => i.key).join('|'),
          missingSrc: missing ? missing.src : '', missingHasImg: missing ? missing.hasImg : null,
          missingFallback: missing ? missing.fallback : ''
        };
      })()`);
      const fallbackReady = await waitFor(`(() => {
        const it = document.querySelector('#step-variant-submenu .step-variant-item[data-variant-key="s-res-miss"]');
        if (!it) return false;
        const img = it.querySelector('img');
        const fb = it.querySelector('.branch-icon > span');
        return !img && !!fb && fb.textContent === '测' && getComputedStyle(fb).display !== 'none' && fb.offsetWidth > 0;
      })()`, 3000);
      const fallbackInfo = await run("window.__iv.subItems()");
      await iconShot('temp-missing-1180');
      const tempPick = await run(`(async () => {
        const wait = ms => new Promise(r => setTimeout(r, ms));
        const ok = window.__iv.pick('s-res-miss');
        await wait(420);
        const step = window.__iv.step('l-sanhua-e');
        const el = window.__iv.stepEl('loop', window.__iv.idx('l-sanhua-e'));
        const skill = el.querySelector('.lane-skill');
        const stepAfter = { action: step.action, variant: step.variant, charId: step.charId, duration: step.duration };
        const lane = {
          label: el.dataset.label, key: el.dataset.key,
          src: el.querySelector('.lane-image')?.getAttribute('src') || '',
          fallbackText: skill ? skill.textContent.trim() : '',
          hasImg: !!el.querySelector('.lane-image')
        };
        Timeline.undo();
        await wait(120);
        window.__iv.openStep('l-sanhua-echo');
        await wait(50);
        const echoActs = window.__iv.acts();
        window.__iv.openSub();
        await wait(90);
        const echoItems = window.__iv.subItems();
        const echoMenu = {
          echoActs, labels: echoItems.map(i => i.label), keys: echoItems.map(i => i.key),
          current: echoItems.filter(i => i.current).map(i => i.key).join('|')
        };
        window.__iv.closeAll();
        await wait(40);
        const restored = window.__iv.step('l-sanhua-e');
        return { ok, stepAfter, lane, echoMenu,
          undone: !Object.prototype.hasOwnProperty.call(restored, 'variant') };
      })()`);
      check('临时注册无分支角色立即生成入口：非法 / 重复登记被过滤，缺图显示首字且仍可选',
        tempRes.acts.join() === 'variant,split,duration,hint,delete' &&
        tempRes.labels.join() === '共鸣技能,测试缺图形态' && tempRes.keys.join() === ',s-res-miss' &&
        tempRes.kinds.join() === 'base,variant' && tempRes.current === '' &&
        fallbackReady === true &&
        fallbackInfo.some(i => i.key === 's-res-miss' && i.fallback === '测' && i.fallbackVisible && !i.hasImg) &&
        tempPick.ok && tempPick.stepAfter.action === 'resonance' &&
        tempPick.stepAfter.variant === 's-res-miss' && tempPick.stepAfter.charId === 'sanhua' &&
        tempPick.stepAfter.duration === 1.6 && tempPick.lane.label.includes('测试缺图形态') &&
        tempPick.lane.key === 'E' && tempPick.lane.fallbackText.includes('测') &&
        tempPick.lane.hasImg === false &&
        tempPick.echoMenu.echoActs.join() === 'variant,split,duration,hint,delete' &&
        tempPick.echoMenu.labels.join() === '声骸技能,声骸测试形态' &&
        tempPick.echoMenu.keys.join() === ',s-echo-ok' && tempPick.echoMenu.current === '' &&
        tempPick.undone, JSON.stringify({ tempRes, fallbackReady, fallbackInfo, tempPick }));
    } finally {
      await run(`(() => {
        if (window.__ivHadSanhua) CHARACTER_EXTRA_ICONS.sanhua = window.__ivSavedSanhua;
        else delete CHARACTER_EXTRA_ICONS.sanhua;
        window.__iv.closeAll();
        return true;
      })()`);
      await sleep(60);
    }
    const tempRestored = await run(`(async () => {
      const wait = ms => new Promise(r => setTimeout(r, ms));
      window.__iv.openStep('l-sanhua-e');
      await wait(40);
      const acts = window.__iv.acts();
      window.__iv.closeAll();
      await wait(30);
      return { acts, menuOn: !!document.querySelector('.ae-step-menu.on') };
    })()`);
    check('临时注册测试后恢复数据：无分支角色菜单回到原四项',
      tempRestored.acts.join() === 'split,duration,hint,delete' && !tempRestored.menuOn,
      JSON.stringify(tempRestored));

    await resizeEditor(820, 560);
    await sleep(430);
    const narrowPrep = await run(`(async () => {
      const wait = ms => new Promise(r => setTimeout(r, ms));
      const btn = document.querySelector('#mode-toggle [data-mode="lanes"]');
      if (btn) btn.click();
      await wait(260);
      const box = document.getElementById('timeline-container');
      box.scrollLeft = box.scrollWidth - box.clientWidth;
      await wait(320);
      const idx = window.__iv.idx('l-zani-params');
      const el = window.__iv.stepEl('loop', idx);
      const img = el ? (el.querySelector('.lane-image') || el) : null;
      const r = img ? img.getBoundingClientRect() : null;
      return {
        idx, exists: !!el, r: r ? { l: r.left, t: r.top, w: r.width, h: r.height } : null,
        scrollLeft: box.scrollLeft, max: box.scrollWidth - box.clientWidth,
        viewport: [innerWidth, innerHeight], label: el ? el.dataset.label : ''
      };
    })()`);
    if (narrowPrep.r) {
      await cdpClick(narrowPrep.r.l + narrowPrep.r.w / 2, narrowPrep.r.t + narrowPrep.r.h / 2, 'right');
      await sleep(180);
    }
    const narrowMain = await run(`(() => {
      const menu = window.__iv.menu();
      if (!menu || !menu.classList.contains('on')) return { open: false };
      const btns = [...menu.querySelectorAll('button[data-act]')];
      return {
        open: true, acts: btns.map(b => b.dataset.act),
        menuInside: window.__iv.inside(menu, 0), menuHit: btns.every(b => window.__iv.hit(b)),
        selected: AppSkillsPanel.getSelectedCharacter()
      };
    })()`);
    const narrowVBtn = await run(`(() => {
      const b = document.querySelector('.ae-step-menu.on [data-act="variant"]');
      if (!b) return null;
      const r = b.getBoundingClientRect();
      return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
    })()`);
    if (narrowVBtn) await cdpClick(narrowVBtn.x, narrowVBtn.y, 'left');
    await sleep(190);
    const narrowSub = await run(`(() => {
      const sub = window.__iv.sub();
      const main = window.__iv.menu();
      if (!sub || sub.hidden || !main) return { open: false };
      const items = window.__iv.subItems();
      const sr = sub.getBoundingClientRect();
      const mr = main.getBoundingClientRect();
      const nodes = [...sub.querySelectorAll('.step-variant-item')];
      return {
        open: true, labels: items.map(i => i.label), keys: items.map(i => i.key),
        current: items.filter(i => i.current).map(i => i.key).join('|'),
        inside: window.__iv.inside(sub, 0), allHit: nodes.every(n => window.__iv.hit(n)),
        adjacent: sr.left >= mr.right - 1 || sr.right <= mr.left + 1,
        flippedLeft: sr.right <= mr.left + 1 && main.querySelector('[data-act="variant"]').classList.contains('opens-left'),
        rect: { l: sr.left, t: sr.top, r: sr.right, b: sr.bottom },
        mainRect: { l: mr.left, t: mr.top, r: mr.right, b: mr.bottom },
        scrollClass: sub.classList.contains('is-scroll')
      };
    })()`);
    await iconShot('narrow-bottom-right-820');
    const narrowOpt = await run(`(() => {
      const it = document.querySelector('#step-variant-submenu .step-variant-item[data-variant-key="enhanced-normal1"]');
      if (!it) return null;
      const r = it.getBoundingClientRect();
      return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
    })()`);
    if (narrowOpt) await cdpClick(narrowOpt.x, narrowOpt.y, 'left');
    await sleep(220);
    const narrowAfter = await run(`(async () => {
      const wait = ms => new Promise(r => setTimeout(r, ms));
      const idx = window.__iv.idx('l-zani-params');
      const step = Timeline.getLoopSteps()[idx];
      const el = window.__iv.stepEl('loop', idx);
      const out = {
        variant: step.variant, paramsVariant: step.params && step.params.variant,
        paramsHint: step.params && step.params.hint, label: el.dataset.label,
        src: el.querySelector('.lane-image')?.getAttribute('src') || '',
        count: Timeline.getLoopSteps().length, total: Timeline.getLanes('loop').totalTime,
        menuOn: !!document.querySelector('.ae-step-menu.on'),
        subHidden: !window.__iv.sub() || window.__iv.sub().hidden
      };
      Timeline.undo();
      await wait(160);
      const restored = Timeline.getLoopSteps()[idx];
      out.undo = {
        hasTop: Object.prototype.hasOwnProperty.call(restored, 'variant'),
        paramsVariant: restored.params && restored.params.variant,
        label: window.__iv.stepEl('loop', idx).dataset.label
      };
      return out;
    })()`);
    check('820×560 右下角真实右键：菜单与子面板翻折避让不越界、全部选项可点，params 形态识别并同步替换',
      narrowPrep.exists && narrowPrep.label.includes('重斩·终夜') &&
      narrowMain.open && narrowMain.acts.join() === 'variant,split,duration,hint,delete' &&
      narrowMain.menuInside && narrowMain.menuHit &&
      narrowSub.open && narrowSub.labels.join() === '普攻,强化普攻,重斩·终夜' &&
      narrowSub.keys.join() === ',enhanced-normal1,heavy-finale' &&
      narrowSub.current === 'heavy-finale' && narrowSub.inside && narrowSub.allHit &&
      narrowSub.adjacent && narrowSub.flippedLeft &&
      narrowSub.rect.l >= 0 && narrowSub.rect.t >= 0 &&
      narrowSub.rect.r <= 820 && narrowSub.rect.b <= 560 &&
      narrowAfter.variant === 'enhanced-normal1' && narrowAfter.paramsVariant === 'enhanced-normal1' &&
      narrowAfter.paramsHint === '嵌套提示' && narrowAfter.label.includes('强化普攻') &&
      narrowAfter.src.endsWith('assets/skills/zani/enhanced-normal1.png') &&
      narrowAfter.count === pre.count && narrowAfter.total === pre.total &&
      !narrowAfter.menuOn && narrowAfter.subHidden &&
      narrowAfter.undo.hasTop === false && narrowAfter.undo.paramsVariant === 'heavy-finale' &&
      narrowAfter.undo.label.includes('重斩·终夜'),
      JSON.stringify({ narrowPrep, narrowMain, narrowSub, narrowAfter }));

    const wrapFlow = await run(`(async () => {
      CHARACTER_EXTRA_ICONS.zani.push(['wrap-test', '换行测试', 'normal']);
      try {
        const wait = ms => new Promise(r => setTimeout(r, ms));
        const idx = window.__iv.idx('l-zani-normal');
        const el = window.__iv.stepEl('loop', idx);
        const r = el.getBoundingClientRect();
        window.__iv.openIndex('loop', idx, {
          child: '.lane-image', x: 350,
          y: Math.max(80, Math.min(innerHeight - 80, r.top + r.height / 2))
        });
        await wait(50);
        const acts = window.__iv.acts();
        window.__iv.openSub();
        await wait(100);
        const sub = window.__iv.sub();
        const main = window.__iv.menu();
        if (!sub || sub.hidden) return { open: false };
        const items = window.__iv.subItems();
        const sr = sub.getBoundingClientRect();
        const mr = main.getBoundingClientRect();
        const nodes = [...sub.querySelectorAll('.step-variant-item')];
        const rows = new Set(nodes.map(n => Math.round(n.getBoundingClientRect().top))).size;
        const out = {
          open: true, acts, inside: window.__iv.inside(sub, 0),
          menuInside: window.__iv.inside(main, 0), allHit: nodes.every(n => window.__iv.hit(n)),
          rows, width: sr.width, height: sr.height,
          adjacent: sr.left >= mr.right - 1 || sr.right <= mr.left + 1,
          labels: items.map(i => i.label), current: items.filter(i => i.current).map(i => i.key).join('|')
        };
        const closed = window.__iv.closeAll();
        await wait(40);
        out.closed = closed;
        return out;
      } finally { CHARACTER_EXTRA_ICONS.zani.pop(); }
    })()`);
    check('820 中部右键时子面板受限宽度自动换行，全部选项仍在可视区可点',
      wrapFlow.open && wrapFlow.acts.join() === 'variant,split,duration,hint,delete' &&
      wrapFlow.inside && wrapFlow.menuInside && wrapFlow.allHit &&
      wrapFlow.rows >= 2 && wrapFlow.width <= 820 - 16 && wrapFlow.closed &&
      wrapFlow.labels.join() === '普攻,强化普攻,重斩·终夜,换行测试' &&
      wrapFlow.current === 'enhanced-normal1', JSON.stringify(wrapFlow));

    await run(`(() => {
      window.__ivHadSanhua2 = Object.prototype.hasOwnProperty.call(CHARACTER_EXTRA_ICONS, 'sanhua');
      window.__ivSavedSanhua2 = window.__ivHadSanhua2 ? CHARACTER_EXTRA_ICONS.sanhua : null;
      CHARACTER_EXTRA_ICONS.sanhua = Array.from({ length: 80 }, (_, i) => ['s-many-' + (i + 1), '测试形态' + (i + 1), 'echo']);
      SkillsBranches.close();
      return true;
    })()`);
    try {
      const manyRes = await run(`(async () => {
        const wait = ms => new Promise(r => setTimeout(r, ms));
        const box = document.getElementById('timeline-container');
        const idx = window.__iv.idx('l-sanhua-echo');
        const el0 = window.__iv.stepEl('loop', idx);
        const r0 = el0.getBoundingClientRect();
        box.scrollLeft = Math.max(0, Math.min(box.scrollWidth - box.clientWidth,
          box.scrollLeft + (r0.left + r0.width / 2) - 410));
        await wait(260);
        const el = window.__iv.stepEl('loop', idx);
        const r = el.getBoundingClientRect();
        window.__iv.openIndex('loop', idx, {
          child: '.lane-image',
          x: Math.max(80, Math.min(innerWidth - 80, r.left + r.width / 2)),
          y: Math.max(80, Math.min(innerHeight - 80, r.top + r.height / 2))
        });
        await wait(50);
        window.__iv.openSub();
        await wait(110);
        const sub = window.__iv.sub();
        if (!sub || sub.hidden) return { open: false };
        const list = sub.querySelector('.step-variant-list');
        const items = window.__iv.subItems();
        const out = {
          open: true, count: items.length,
          labels0: items[0] && items[0].label,
          labelsLast: items[items.length - 1] && items[items.length - 1].label,
          inside: window.__iv.inside(sub, 0), scrollClass: sub.classList.contains('is-scroll'),
          listScrollable: list.scrollHeight > list.clientHeight + 1
        };
        list.scrollTop = list.scrollHeight;
        list.dispatchEvent(new Event('scroll', { bubbles: true }));
        await wait(130);
        out.stillOpen = !sub.hidden && !!document.querySelector('.ae-step-menu.on');
        const last = sub.querySelector('.step-variant-item[data-variant-key="s-many-80"]');
        if (last) last.scrollIntoView({ block: 'nearest' });
        await wait(90);
        out.lastHit = !!last && window.__iv.hit(last);
        const sr = sub.getBoundingClientRect();
        const lr = last ? last.getBoundingClientRect() : null;
        out.lastVisible = !!lr && lr.bottom <= sr.bottom + 1 && lr.top >= sr.top - 1;
        out.clicked = window.__iv.pick('s-many-80');
        await wait(180);
        const step = window.__iv.step('l-sanhua-echo');
        out.step = { action: step.action, variant: step.variant, charId: step.charId };
        out.menuOn = !!document.querySelector('.ae-step-menu.on');
        Timeline.undo();
        await wait(120);
        return out;
      })()`);
      check('820 长列表子面板自动换行并在内部滚动，滚动不关闭自身，末项可见可选',
        manyRes.open && manyRes.count === 81 && manyRes.labels0 === '声骸技能' &&
        manyRes.labelsLast === '测试形态80' && manyRes.inside && manyRes.scrollClass &&
        manyRes.listScrollable && manyRes.stillOpen && manyRes.lastHit && manyRes.lastVisible &&
        manyRes.clicked && manyRes.step.action === 'echo' && manyRes.step.variant === 's-many-80' &&
        manyRes.step.charId === 'sanhua' && !manyRes.menuOn, JSON.stringify(manyRes));
    } finally {
      await run(`(() => {
        if (window.__ivHadSanhua2) CHARACTER_EXTRA_ICONS.sanhua = window.__ivSavedSanhua2;
        else delete CHARACTER_EXTRA_ICONS.sanhua;
        window.__iv.closeAll();
        return true;
      })()`);
      await sleep(70);
    }

    await resizeEditor(1180, 760);
    await sleep(380);

    /* ---------- H. 悬浮窗推送 / 分享往返 / 保存重载 / 200 步虚拟末步 ---------- */
    const finalFlow = await run(`(async () => {
      const wait = ms => new Promise(r => setTimeout(r, ms));
      const idx0 = window.__iv.idx('l-aug-r');
      const idx5 = window.__iv.idx('l-zani-normal');
      const idx7 = window.__iv.idx('l-zani-r');
      const idx11 = window.__iv.idx('l-zani-params');
      Timeline.setStepVariant('loop', idx0, 'ultimate3');
      await wait(430);
      window.__d2ResetWrites();
      window.__ivEvents.length = 0;
      window.__d2Desktop.calls.length = 0;
      AppOverlay.setOverlayVisible(true);
      Timeline.setStepVariant('loop', idx5, 'heavy-finale');
      await wait(430);
      const axisCalls = window.__d2AxisCalls();
      AppOverlay.setOverlayVisible(false);
      const pushed = axisCalls.length ? axisCalls[axisCalls.length - 1] : null;
      const pAt = idx => (pushed && pushed.loopSteps && pushed.loopSteps[idx]) || null;
      const pushInfo = {
        calls: axisCalls.length,
        count: pushed && pushed.loopSteps ? pushed.loopSteps.length : 0,
        step0: pAt(idx0) && pAt(idx0).variant,
        normal: pAt(idx5) && pAt(idx5).variant,
        ult: pAt(idx7) && pAt(idx7).variant,
        params: pAt(idx11) && pAt(idx11).variant,
        paramsHint: pAt(idx11) && pAt(idx11).hint
      };
      const eff = s => (s && (s.variant || (s.params && s.params.variant))) || '';
      const rawAxis = { team: App.getTeam(), startupSteps: Timeline.getStartupSteps(), loopSteps: Timeline.getLoopSteps() };
      const decoded = Share.decodeAxis(Share.encodeAxis(rawAxis));
      const origLoop = Timeline.getLoopSteps();
      const shareRows = decoded ? decoded.loopSteps : [];
      const shareOk = shareRows.length === origLoop.length && shareRows.every((s, i) => {
        const o = origLoop[i];
        return (s.type || 'skill') === (o.type || 'skill') &&
          (s.charId || s.to || '') === (o.charId || o.to || '') &&
          (s.action || '') === (o.action || '') &&
          (s.variant || '') === eff(o) &&
          Math.abs((s.duration === undefined ? 0 : s.duration) - (o.duration === undefined ? 0 : o.duration)) < 0.001;
      });
      const draft = Storage.getDraft();
      const stored = JSON.parse(localStorage.getItem('wuthering_axis_team_axes_v1') || '{}')['icon-team'] || {};
      const writes = window.__d2Writes();
      return {
        pushInfo, shareOk, shareCount: shareRows.length,
        currentVariants: origLoop.map(eff).join(','),
        shareVariants: shareRows.map(s => s.variant || '').join(','),
        draftVariants: draft && draft.loopSteps ? draft.loopSteps.map(eff).join(',') : '',
        storedVariants: stored.loopSteps ? stored.loopSteps.map(eff).join(',') : '',
        saves: writes.saves.length, events: window.__ivEvents.map(e => e.viewOnly)
      };
    })()`);
    const expectedVariants = ['ultimate3', '', '', '', '', 'heavy-finale', '', 'ultimate2', '', '', '', 'heavy-finale'].join(',');
    check('替换后实时推送悬浮窗轴数据、草稿与队伍轴各保存一次、分享编解码往返保留各形态',
      finalFlow.pushInfo.calls === 1 && finalFlow.pushInfo.count === pre.count &&
      finalFlow.pushInfo.step0 === 'ultimate3' && finalFlow.pushInfo.normal === 'heavy-finale' &&
      finalFlow.pushInfo.ult === 'ultimate2' && finalFlow.pushInfo.params === 'heavy-finale' &&
      finalFlow.pushInfo.paramsHint === '嵌套提示' &&
      finalFlow.currentVariants === expectedVariants && finalFlow.shareOk &&
      finalFlow.shareCount === pre.count && finalFlow.shareVariants === expectedVariants &&
      finalFlow.draftVariants === expectedVariants && finalFlow.storedVariants === expectedVariants &&
      finalFlow.saves === 1 && finalFlow.events.join() === 'false', JSON.stringify(finalFlow));

    await reloadPage();
    await installHelpers(ICON_AXIS);
    await run(ICON_HELPERS);
    await run(`(() => {
      const btn = document.querySelector('#mode-toggle [data-mode="lanes"]');
      if (btn) btn.click();
      return true;
    })()`);
    await sleep(380);
    const reloaded = await run(`(() => {
      const loop = Timeline.getLoopSteps();
      const idx0 = window.__iv.idx('l-aug-r');
      const idx11 = window.__iv.idx('l-zani-params');
      const el0 = window.__iv.stepEl('loop', idx0);
      const el11 = window.__iv.stepEl('loop', idx11);
      const img0 = el0 ? el0.querySelector('.lane-image') : null;
      return {
        count: loop.length,
        variants: loop.map(s => s.variant || (s.params && s.params.variant) || '').join(','),
        step0: loop[idx0] ? { id: loop[idx0].id, variant: loop[idx0].variant, input: loop[idx0].input, hint: loop[idx0].hint } : null,
        params: loop[idx11] ? { paramsVariant: loop[idx11].params && loop[idx11].params.variant,
          hint: loop[idx11].params && loop[idx11].params.hint } : null,
        label0: el0 ? el0.dataset.label : '',
        src0: img0 ? img0.getAttribute('src') : '',
        label11: el11 ? el11.dataset.label : '',
        view: Timeline.getViewMode()
      };
    })()`);
    check('保存重载后基础与变体形态、键位 / 提示与各视图图标正确往返',
      reloaded.count === pre.count && reloaded.variants === expectedVariants &&
      reloaded.step0 && reloaded.step0.variant === 'ultimate3' &&
      reloaded.step0.input === 'KeyR' && reloaded.step0.hint === '开大' &&
      reloaded.params && reloaded.params.paramsVariant === 'heavy-finale' &&
      reloaded.params.hint === '嵌套提示' &&
      reloaded.label0.includes('共鸣解放三段') &&
      reloaded.src0.endsWith('assets/skills/augusta/ultimate3.png') &&
      reloaded.label11.includes('重斩·终夜'), JSON.stringify(reloaded));

    const full = await run(`(async () => {
      const wait = ms => new Promise(r => setTimeout(r, ms));
      const steps = Array.from({ length: 199 }, (_, i) => ({ type: 'note', id: 'n' + i, text: 'n' + i }));
      steps.push({ type: 'skill', id: 'full-last', charId: 'augusta', action: 'ultimate', duration: 2.8 });
      Timeline.load({ startupSteps: [], loopSteps: steps }, { active: 'loop' });
      Timeline.setViewMode('lanes');
      const laneBtn = document.querySelector('#mode-toggle [data-mode="lanes"]');
      if (laneBtn) laneBtn.click();
      else AppAxisEditor.renderInline(document.getElementById('timeline-container'));
      await wait(280);
      const box = document.getElementById('timeline-container');
      box.scrollLeft = box.scrollWidth - box.clientWidth;
      await wait(380);
      const target = () => document.querySelector('.lane-step[data-index="199"]');
      const first = target();
      if (!first) return { mounted: false, scrollLeft: box.scrollLeft, max: box.scrollWidth - box.clientWidth };
      Timeline.setCursor('loop', 199);
      Timeline.toggleSelection('loop', 199);
      await wait(80);
      const scrollBefore = box.scrollLeft;
      const r = target().getBoundingClientRect();
      target().dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true,
        clientX: r.left + r.width / 2, clientY: r.top + r.height / 2 }));
      await wait(70);
      const acts = window.__iv.acts();
      const subOpened = window.__iv.openSub();
      await wait(90);
      const items = window.__iv.subItems();
      const ok = window.__iv.pick('ultimate3');
      await wait(300);
      const s = Timeline.getLoopSteps()[199];
      const afterEl = target();
      const out = {
        mounted: true, acts, subOpened, labels: items.map(i => i.label),
        clicked: ok, length: Timeline.getLoopSteps().length, variant: s && s.variant, id: s && s.id,
        label: afterEl ? afterEl.dataset.label : '',
        src: afterEl ? (afterEl.querySelector('.lane-image')?.getAttribute('src') || '') : '',
        scrollBefore, scrollAfter: box.scrollLeft,
        cursor: Timeline.cursorIndex('loop'),
        selection: Timeline.getSelection().map(r2 => r2.segment + ':' + r2.index),
        menuOn: !!document.querySelector('.ae-step-menu.on'),
        subHidden: !window.__iv.sub() || window.__iv.sub().hidden
      };
      Timeline.undo();
      await wait(130);
      out.undoneVariant = Timeline.getLoopSteps()[199].variant === undefined;
      return out;
    })()`);
    check('200 步满段虚拟末步可右键替换：只改目标、保持 200 步与选区指针滚动，不触发容量拒绝',
      full.mounted && full.acts.join() === 'variant,split,duration,hint,delete' &&
      full.subOpened && full.labels.join() === '共鸣解放,共鸣解放二段,共鸣解放三段' &&
      full.clicked && full.length === 200 && full.variant === 'ultimate3' && full.id === 'full-last' &&
      full.label.includes('共鸣解放三段') && full.src.endsWith('assets/skills/augusta/ultimate3.png') &&
      Math.abs(full.scrollAfter - full.scrollBefore) <= 2 &&
      full.cursor === 199 && full.selection.join() === 'loop:199' &&
      !full.menuOn && full.subHidden && full.undoneVariant, JSON.stringify(full));

  } finally {
    detachCdp();
  }
}

// Windows 最小化后渲染视口可能停在旧尺寸，恢复后核对实际宽高再操作。
async function resizeEditor(width, height) {
  if (win.isMinimized()) win.restore();
  win.setContentSize(width, height);
  const ready = await waitFor('innerWidth === ' + width + ' && innerHeight === ' + height, 3000);
  if (ready !== true) throw new Error('窗口尺寸未生效 ' + width + '×' + height + ' 实际 ' + await run('[innerWidth, innerHeight]'));
}

async function waitFor(script, timeout = 12000) {
  const started = Date.now();
  let last = null;
  while (Date.now() - started < timeout) {
    try {
      last = await run(script);
      if (last) return last;
    } catch (err) {
      last = err.message;
    }
    await sleep(100);
  }
  return last;
}

async function waitReady() {
  return waitFor(`(() => {
    if (typeof AppRecorder === 'undefined' || typeof Timeline === 'undefined') return false;
    if (!window.__d2Desktop) return false;
    if (document.querySelectorAll('.char-item').length === 0) return false;
    const box = document.getElementById('timeline-container');
    return !!box && box.childElementCount > 0;
  })()`, 15000);
}

async function reloadPage() {
  const loaded = new Promise(resolve => win.webContents.once('did-finish-load', resolve));
  win.webContents.reload();
  await loaded;
  if (!await waitReady()) throw new Error('页面重载后未就绪');
  await sleep(430);
}

async function seedAndReload(axis) {
  await run(SEED_SOURCE(axis));
  await reloadPage();
  await installHelpers(axis);
}

async function installHelpers(axis) {
  await run(SPY_SOURCE);
  await run(helperSource(axis));
  await run('window.__d2ResetWrites(); true');
}

async function seedIconAxis(axis, members) {
  await run(`(() => {
    localStorage.clear();
    localStorage.setItem('wwaxis_editor_layout', 'studio');
    localStorage.setItem('wwaxis-first-run-v1', '1');
    localStorage.setItem('wuthering_axis_teams_v1', JSON.stringify({
      activeId: 'icon-team',
      teams: [{ id: 'icon-team', name: '图标替换测试', members: ${JSON.stringify(members)} }]
    }));
    localStorage.setItem('wuthering_axis_team_axes_v1', JSON.stringify({ 'icon-team': ${JSON.stringify(axis)} }));
    return true;
  })()`);
  await reloadPage();
  await installHelpers(axis);
  await run(ICON_HELPERS);
  await run(`(() => {
    window.__ivEvents = [];
    Timeline.onChange(p => window.__ivEvents.push({ viewOnly: p.viewOnly, active: p.active }));
    return true;
  })()`);
  await sleep(280);
}

/* ---------- 主流程 ---------- */

async function main() {
  win = new BrowserWindow({
    width: 1180,
    height: 760,
    useContentSize: true,
    frame: false,
    show: true,
    backgroundColor: '#f4f6fa',
    webPreferences: {
      backgroundThrottling: false,
      contextIsolation: false,
      sandbox: false,
      spellcheck: false,
      preload: preloadPath
    }
  });
  win.webContents.on('console-message', (event) => {
    const level = event && event.level;
    const message = event && event.message ? event.message : String(event);
    if ((level === 'error' || level === 3) && !/frame-ancestors/.test(message)) {
      pageErrors.push(message);
    }
  });
  await win.loadFile(path.join(ROOT, 'index.html'));
  if (!await waitFor("typeof Timeline !== 'undefined' && typeof AppRecorder !== 'undefined'")) {
    throw new Error('初始页面未就绪');
  }
  await seedAndReload(SAMPLE);

  /* ---------- 1. 多选、复制、移动、批量删除 ---------- */

  console.log('\n多选复制 / 移动 / 批量删除（通用样例）');
  const initial = await run(`(() => {
    const loop = Timeline.getLoopSteps();
    return {
      layout: document.querySelector('.page-editor').dataset.layout,
      startup: Timeline.getStartupSteps().length,
      loop: loop.length,
      eighth: loop[7].charId + ':' + loop[7].action,
      laneSteps: document.querySelectorAll('.lane-step').length,
      mode: Timeline.getViewMode(),
      edits: document.getElementById('step-edit').hidden
    };
  })()`);
  check('样例载入：椿散守、启动 4 步循环 10 步、循环第 8 步为椿 E、分轨工作区',
    initial.layout === 'studio' && initial.startup === 4 && initial.loop === 10 &&
    initial.eighth === 'camellya:resonance' && initial.laneSteps === 10 &&
    initial.mode === 'lanes', JSON.stringify(initial));

  const multi = await run(`(() => {
    window.__d2ClickStep(7, true);
    const one = Timeline.getSelection();
    const barOn = document.getElementById('ae-selection-bar').classList.contains('on');
    const count = document.getElementById('ae-sel-count').textContent;
    const editHidden = document.getElementById('step-edit').hidden;
    window.__d2ClickStep(1, true);
    const two = Timeline.getSelection().length;
    window.__d2ClickStep(1, true);
    const cancelled = Timeline.getSelection().length;
    window.__d2ClickStep(7, true);
    const cleared = Timeline.getSelection().length === 0;
    document.getElementById('ae-sel-clear').click();
    return {
      one: one.length, barOn, count, editHidden, two, cancelled,
      barOff: !document.getElementById('ae-selection-bar').classList.contains('on'),
      cleared, writes: window.__d2Writes()
    };
  })()`);
  check('Shift 多选、取消、清空工具条并让出单步编辑区，全程不写轴',
    multi.one === 1 && multi.barOn && multi.count === '已选 1 步' && multi.editHidden &&
    multi.two === 2 && multi.cancelled === 1 && multi.cleared && multi.barOff &&
    multi.writes.saves.length === 0 && multi.writes.raw.length === 0, JSON.stringify(multi));

  // ---- 复制 ----
  const copyFlow = await run(`(async () => {
    const wait = ms => new Promise(r => setTimeout(r, ms));
    window.__d2Seg('startup'); window.__d2ClickStep(2, false);
    window.__d2Seg('loop'); window.__d2ClickStep(5, false);
    window.__d2ClickStep(7, true); window.__d2ClickStep(1, true);
    window.__d2Seg('startup'); window.__d2ClickStep(1, true);
    window.__d2Seg('loop');
    const sel = Timeline.getSelection().map(r => r.segment + ':' + r.index);
    const before = window.__d2Snap();
    const writesBefore = window.__d2Writes();
    document.getElementById('ae-sel-copy').click();
    const startup = Timeline.getStartupSteps();
    const loop = Timeline.getLoopSteps();
    const copied = {
      count: startup.length,
      loopCount: loop.length,
      appended: startup.slice(4).map(s => s.charId + ':' + s.action),
      ids: startup.slice(4).map(s => s.id),
      active: Timeline.getActive(),
      cs: Timeline.cursorIndex('startup'),
      cl: Timeline.cursorIndex('loop'),
      sel: Timeline.getSelection().length,
      canUndo: Timeline.canUndo(),
      canRedo: Timeline.canRedo(),
      toast: document.getElementById('status-toast').textContent,
      barOn: document.getElementById('ae-selection-bar').classList.contains('on'),
      editHidden: document.getElementById('step-edit').hidden
    };
    window.__d2Key(document.body, 'z', { ctrlKey: true });
    const afterUndo = window.__d2Snap();
    const undoToast = document.getElementById('status-toast').textContent;
    window.__d2Key(document.body, 'z', { ctrlKey: true, shiftKey: true });
    const afterRedo = window.__d2Snap();
    const redoToast = document.getElementById('status-toast').textContent;
    await wait(430);
    const writes = window.__d2Writes();
    const storedAxis = JSON.parse(localStorage.getItem('wuthering_axis_team_axes_v1')).sample;
    return {
      sel, before, writesBefore, copied, afterUndo, undoToast, afterRedo, redoToast, writes,
      storedStartup: storedAxis.startupSteps.length, storedLoop: storedAxis.loopSteps.length,
      storedTail: storedAxis.startupSteps.slice(4).map(s => s.charId + ':' + s.action),
      draftTail: writes.saves[0] ? writes.saves[0].startupSteps.slice(4).map(s => s.charId + ':' + s.action) : []
    };
  })()`);
  const copyTail = ['shorekeeper:resonance', 'shorekeeper:resonance', 'camellya:resonance'];
  const copyOriginal = await run(`(() => {
    const orig = window.__d2Orig;
    return {
      startup: orig.startupSteps.length,
      loop: orig.loopSteps.length,
      active: Timeline.getActive()
    };
  })()`);
  check('切段多选同类共鸣动作跨两段共 3 步，复制到启动轴顺序按段与原始索引',
    copyFlow.sel.join() === 'loop:7,loop:1,startup:1' && copyFlow.writesBefore.saves.length === 0 &&
    copyFlow.copied.count === 7 && copyFlow.copied.loopCount === 10 &&
    copyFlow.copied.appended.join() === copyTail.join() &&
    new Set(copyFlow.copied.ids).size === 3 && copyFlow.copied.ids.every(Boolean) &&
    copyFlow.copied.active === 'loop' && copyFlow.copied.cs === 2 && copyFlow.copied.cl === 5 &&
    copyFlow.copied.sel === 0 && copyFlow.copied.canUndo && !copyFlow.copied.canRedo &&
    copyFlow.copied.barOn === false && copyFlow.copied.editHidden === false,
    JSON.stringify(copyFlow.copied));
  check('复制提示明确来源数量与目标段',
    copyFlow.copied.toast.includes('已复制 3 步到启动轴'), copyFlow.copied.toast);
  const copyBefore = JSON.parse(copyFlow.before);
  const copyUndo = JSON.parse(copyFlow.afterUndo);
  const copyUndoOk = JSON.stringify([copyUndo.startup, copyUndo.loop, copyUndo.active,
    copyUndo.cs, copyUndo.cl, copyUndo.sel, copyUndo.canUndo, copyUndo.canRedo]) ===
    JSON.stringify([copyBefore.startup, copyBefore.loop, 'loop', 2, 5, [], false, true]);
  const copyRedo = JSON.parse(copyFlow.afterRedo);
  check('一次撤销恢复原两段、指针与编辑段，重做再恢复复制，各提示一次',
    copyUndoOk && copyFlow.undoToast.includes('已撤销') &&
    copyFlow.redoToast.includes('已重做') &&
    copyRedo.startup.length === 7 && copyRedo.loop.length === 10 &&
    copyRedo.active === 'loop' && copyRedo.cs === 2 && copyRedo.cl === 5 &&
    copyRedo.sel.length === 0 && copyRedo.canUndo && !copyRedo.canRedo &&
    copyRedo.startup.slice(4).map(s => s.charId + ':' + s.action).join() === copyTail.join(),
    JSON.stringify({ undoOk: copyUndoOk, redo: copyFlow.redoToast }));
  check('复制后草稿与队伍轴各写一次，两段实际数据保留顺序',
    copyFlow.writes.saves.length === 1 && copyFlow.writes.raw.includes('wuthering_axis_draft_v1') &&
    copyFlow.writes.raw.includes('wuthering_axis_team_axes_v1') &&
    copyFlow.storedStartup === 7 && copyFlow.storedLoop === 10 &&
    copyFlow.storedTail.join() === copyTail.join() &&
    copyFlow.draftTail.join() === copyTail.join(), JSON.stringify({
      writes: copyFlow.writes, stored: copyFlow.storedStartup + '/' + copyFlow.storedLoop,
      tail: copyFlow.storedTail
    }));
  check('复制前样例保持 4 / 10 步', copyOriginal.startup === 4 && copyOriginal.loop === 10);

  await reloadPage();
  const copyReload = await run(`(() => ({
    startup: Timeline.getStartupSteps().length,
    loop: Timeline.getLoopSteps().length,
    tail: Timeline.getStartupSteps().slice(4).map(s => s.charId + ':' + s.action),
    loopOrder: Timeline.getLoopSteps().map(s => s.type === 'switch' ? '→' + s.to : s.charId + ':' + s.action),
    active: Timeline.getActive(),
    undo: Timeline.canUndo(),
    loopCount: App.getAxisMeta().loopCount
  }))()`);
  check('重新载入后两段实际数据仍为复制后的 7 / 10 步且顺序正确',
    copyReload.startup === 7 && copyReload.loop === 10 &&
    copyReload.tail.join() === copyTail.join() && copyReload.active === 'loop' &&
    !copyReload.undo && copyReload.loopCount === 2 &&
    copyReload.loopOrder[7] === 'camellya:resonance' && copyReload.loopOrder.length === 10,
    JSON.stringify(copyReload));

  // ---- 移动 ----
  await seedAndReload(SAMPLE);
  const moveFlow = await run(`(async () => {
    const wait = ms => new Promise(r => setTimeout(r, ms));
    window.__d2Seg('startup'); window.__d2ClickStep(2, false);
    window.__d2Seg('loop'); window.__d2ClickStep(7, false);
    window.__d2ClickStep(7, true); window.__d2ClickStep(1, true);
    window.__d2Seg('startup'); window.__d2ClickStep(1, true);
    window.__d2Seg('loop');
    const sel = Timeline.getSelection().map(r => r.segment + ':' + r.index);
    const before = window.__d2Snap();
    window.__d2ResetWrites();
    document.getElementById('ae-sel-move').click();
    const startup = Timeline.getStartupSteps();
    const loop = Timeline.getLoopSteps();
    const moved = {
      startupLen: startup.length,
      loopLen: loop.length,
      startupOrder: startup.map(s => s.charId + ':' + s.action),
      loopOrder: loop.map(s => s.type === 'switch' ? '→' + s.to : s.charId + ':' + s.action),
      active: Timeline.getActive(),
      cs: Timeline.cursorIndex('startup'),
      cl: Timeline.cursorIndex('loop'),
      sel: Timeline.getSelection().length,
      canUndo: Timeline.canUndo(),
      canRedo: Timeline.canRedo(),
      toast: document.getElementById('status-toast').textContent,
      barOn: document.getElementById('ae-selection-bar').classList.contains('on'),
      editHidden: document.getElementById('step-edit').hidden
    };
    window.__d2Key(document.body, 'z', { ctrlKey: true });
    const afterUndo = window.__d2Snap();
    window.__d2Key(document.body, 'z', { ctrlKey: true, shiftKey: true });
    const afterRedo = window.__d2Snap();
    await wait(430);
    const writes = window.__d2Writes();
    const stored = JSON.parse(localStorage.getItem('wuthering_axis_team_axes_v1')).sample;
    return {
      sel, before, moved, afterUndo, afterRedo, writes,
      storedStartup: stored.startupSteps.map(s => s.charId + ':' + s.action),
      storedLoop: stored.loopSteps.length,
      draftStartup: writes.saves[0] ? writes.saves[0].startupSteps.map(s => s.charId + ':' + s.action) : []
    };
  })()`);
  const movedStartup = [
    'shorekeeper:normal', 'shorekeeper:echo', 'shorekeeper:ultimate',
    'shorekeeper:resonance', 'shorekeeper:resonance', 'camellya:resonance'
  ];
  const movedLoop = [
    '→shorekeeper', 'shorekeeper:ultimate', '→sanhua', 'sanhua:resonance',
    'sanhua:ultimate', '→camellya', 'camellya:echo', 'camellya:ultimate'
  ];
  check('跨段混选移动：来源段保持原顺序，目标段按文档顺序追加，切到目标段并跟随指针',
    moveFlow.sel.join() === 'loop:7,loop:1,startup:1' &&
    moveFlow.moved.startupLen === 6 && moveFlow.moved.loopLen === 8 &&
    moveFlow.moved.startupOrder.join() === movedStartup.join() &&
    moveFlow.moved.loopOrder.join() === movedLoop.join() &&
    moveFlow.moved.active === 'startup' && moveFlow.moved.cs === 1 && moveFlow.moved.cl === -1 &&
    moveFlow.moved.sel === 0 && moveFlow.moved.canUndo && !moveFlow.moved.canRedo &&
    moveFlow.moved.barOn === false && moveFlow.moved.editHidden === false,
    JSON.stringify(moveFlow.moved));
  check('移动提示明确数量与目标段', moveFlow.moved.toast.includes('已移动 3 步到启动轴'),
    moveFlow.moved.toast);
  const moveBefore = JSON.parse(moveFlow.before);
  const moveUndo = JSON.parse(moveFlow.afterUndo);
  const moveUndoOk = JSON.stringify([moveUndo.startup, moveUndo.loop, moveUndo.active,
    moveUndo.cs, moveUndo.cl, moveUndo.sel, moveUndo.canUndo, moveUndo.canRedo]) ===
    JSON.stringify([moveBefore.startup, moveBefore.loop, 'loop', 2, 7, [], false, true]);
  check('一次撤销恢复两段、原编辑段与两段指针，重做再恢复移动结果',
    moveUndoOk &&
    JSON.parse(moveFlow.afterRedo).active === 'startup' &&
    JSON.parse(moveFlow.afterRedo).startup.map(s => s.charId + ':' + s.action).join() === movedStartup.join() &&
    JSON.parse(moveFlow.afterRedo).loop.length === 8,
    JSON.stringify({ undoOk: moveUndoOk }));
  check('移动后草稿与队伍轴各写一次，两段实际数据与顺序正确',
    moveFlow.writes.saves.length === 1 &&
    moveFlow.writes.raw.includes('wuthering_axis_draft_v1') &&
    moveFlow.writes.raw.includes('wuthering_axis_team_axes_v1') &&
    moveFlow.storedStartup.join() === movedStartup.join() && moveFlow.storedLoop === 8 &&
    moveFlow.draftStartup.join() === movedStartup.join(), JSON.stringify(moveFlow.writes));

  await reloadPage();
  const moveReload = await run(`(() => ({
    startupLen: Timeline.getStartupSteps().length,
    loopLen: Timeline.getLoopSteps().length,
    startupOrder: Timeline.getStartupSteps().map(s => s.charId + ':' + s.action),
    loopOrder: Timeline.getLoopSteps().map(s => s.type === 'switch' ? '→' + s.to : s.charId + ':' + s.action)
  }))()`);
  check('重新载入后两段实际数据仍为移动后的 6 / 8 步且顺序正确',
    moveReload.startupLen === 6 && moveReload.loopLen === 8 &&
    moveReload.startupOrder.join() === movedStartup.join() &&
    moveReload.loopOrder.join() === movedLoop.join(), JSON.stringify(moveReload));

  // ---- 批量删除 ----
  await seedAndReload(SAMPLE);
  const deleteFlow = await run(`(async () => {
    const wait = ms => new Promise(r => setTimeout(r, ms));
    window.__d2Seg('loop'); window.__d2ClickStep(5, false);
    window.__d2ClickStep(2, true); window.__d2ClickStep(7, true);
    window.__d2Seg('startup'); window.__d2ClickStep(1, true);
    window.__d2Seg('loop');
    const before = window.__d2Snap();
    document.getElementById('ae-sel-delete').click();
    const removed = {
      startup: Timeline.getStartupSteps().map(s => s.action),
      loopLen: Timeline.getLoopSteps().length,
      loopOrder: Timeline.getLoopSteps().map(s => s.type === 'switch' ? '→' + s.to : s.charId + ':' + s.action),
      active: Timeline.getActive(), cs: Timeline.cursorIndex('startup'), cl: Timeline.cursorIndex('loop'),
      sel: Timeline.getSelection().length, canUndo: Timeline.canUndo(),
      toast: document.getElementById('status-toast').textContent,
      barOn: document.getElementById('ae-selection-bar').classList.contains('on')
    };
    document.getElementById('studio-undo').click();
    const undone = window.__d2Snap();
    document.getElementById('studio-redo').click();
    const redone = window.__d2Snap();
    await wait(430);
    return { before, removed, undone, redone, writes: window.__d2Writes() };
  })()`);
  const deleteBefore = JSON.parse(deleteFlow.before);
  const deleteUndo = JSON.parse(deleteFlow.undone);
  const deleteUndoOk = JSON.stringify([deleteUndo.startup, deleteUndo.loop, deleteUndo.active,
    deleteUndo.cs, deleteUndo.cl, deleteUndo.sel, deleteUndo.canUndo, deleteUndo.canRedo]) ===
    JSON.stringify([deleteBefore.startup, deleteBefore.loop, 'loop', -1, 5, [], false, true]);
  check('跨段多选批量删除只删所选原始索引，保留重复动作与指针，一次撤销恢复',
    deleteFlow.removed.startup.join() === 'normal,echo,ultimate' &&
    deleteFlow.removed.loopLen === 8 &&
    deleteFlow.removed.loopOrder[1] === 'shorekeeper:resonance' &&
    deleteFlow.removed.active === 'loop' && deleteFlow.removed.cs === -1 && deleteFlow.removed.cl === 4 &&
    deleteFlow.removed.sel === 0 && deleteFlow.removed.canUndo && !deleteFlow.removed.barOn &&
    deleteFlow.removed.toast.includes('已删除所选 3 步') &&
    deleteUndoOk &&
    JSON.parse(deleteFlow.redone).startup.length === 3,
    JSON.stringify({ removed: deleteFlow.removed, undoOk: deleteUndoOk }));
  check('批量删除同样只保存一次最终草稿',
    deleteFlow.writes.saves.length === 1 &&
    deleteFlow.writes.saves[0].startupSteps.length === 3 &&
    deleteFlow.writes.saves[0].loopSteps.length === 8, JSON.stringify(deleteFlow.writes));

  /* ---------- 2. 容量 199 / 200 / 201（拆分 / 复制 / 移动） ---------- */

  console.log('\n批量操作容量边界（199 / 200 / 201）');
  await seedAndReload(SAMPLE);

  const splitCap = await run(`(async () => {
    const wait = ms => new Promise(r => setTimeout(r, ms));
    const mk = n => Array.from({ length: n }, (_, i) => ({ type: 'note', text: 'n' + i }));
    const out = {};
    for (const target of [199, 200, 201]) {
      const base = {
        startupSteps: [
          { type: 'skill', charId: 'camellya', action: 'resonance' },
          { type: 'skill', charId: 'sanhua', action: 'echo' }
        ],
        loopSteps: mk(target - 2)
      };
      Timeline.load(base, { active: 'startup' });
      if (target === 201) {
        Timeline.appendStep({ type: 'note', text: 'redo-marker' });
        Timeline.undo();
      }
      await wait(360);
      window.__d2ResetWrites();
      window.__d2ClickStep(1, false);
      window.__d2ClickStep(0, true);
      const before = window.__d2Snap();
      const selBar = document.getElementById('ae-selection-bar').classList.contains('on');
      document.getElementById('ae-sel-split').click();
      if (target <= 200) {
        await wait(80);
        const loop = Timeline.getLoopSteps();
        const ok = {
          loopLen: loop.length, startupLen: Timeline.getStartupSteps().length,
          first: loop[0] && loop[0].action, second: loop[1] && loop[1].action,
          active: Timeline.getActive(), sel: Timeline.getSelection().length,
          canUndo: Timeline.canUndo(), toast: document.getElementById('status-toast').textContent
        };
        document.getElementById('studio-undo').click();
        await wait(80);
        const undone = window.__d2Snap();
        out[target] = { selBar, before, ok, undone, writes: window.__d2Writes() };
      } else {
        await wait(430);
        const afterFail = window.__d2Snap();
        const toast = document.getElementById('status-toast').textContent;
        const redoDisabled = document.getElementById('studio-redo').disabled;
        const barStillOn = document.getElementById('ae-selection-bar').classList.contains('on');
        const writes = window.__d2Writes();
        document.getElementById('studio-redo').click();
        await wait(80);
        const redone = {
          startupLen: Timeline.getStartupSteps().length,
          last: Timeline.getStartupSteps().at(-1) && Timeline.getStartupSteps().at(-1).text,
          loopLen: Timeline.getLoopSteps().length
        };
        out[target] = { before, afterFail, same: before === afterFail, toast, redoDisabled, barStillOn, writes, redone };
      }
    }
    return out;
  })()`);
  check('拆分到 199 / 200 步完整成功：循环轴前 2 步为拆出的步骤，编辑段切到循环轴，一次撤销恢复',
    splitCap[199].ok.loopLen === 199 && splitCap[199].ok.startupLen === 0 &&
    splitCap[199].ok.first === 'resonance' && splitCap[199].ok.second === 'echo' &&
    splitCap[199].ok.active === 'loop' && splitCap[199].ok.sel === 0 &&
    splitCap[199].ok.canUndo && splitCap[199].ok.toast.includes('已从该步拆到循环轴') &&
    JSON.parse(splitCap[199].undone).startup.length === 2 &&
    JSON.parse(splitCap[199].undone).loop.length === 197 &&
    JSON.parse(splitCap[199].undone).active === 'startup' && !JSON.parse(splitCap[199].undone).canUndo &&
    splitCap[200].ok.loopLen === 200 && splitCap[200].ok.startupLen === 0 &&
    splitCap[200].ok.active === 'loop' &&
    JSON.parse(splitCap[200].undone).startup.length === 2 &&
    JSON.parse(splitCap[200].undone).loop.length === 198,
    JSON.stringify(splitCap));
  check('拆分到 201 步整批拒绝：两段、编辑段、指针、多选、撤销/重做、草稿全部不变且提示超出 1 步',
    splitCap[201].same && JSON.parse(splitCap[201].afterFail).startup.length === 2 &&
    JSON.parse(splitCap[201].afterFail).loop.length === 199 &&
    JSON.parse(splitCap[201].afterFail).active === 'startup' &&
    JSON.parse(splitCap[201].afterFail).cs === 1 &&
    JSON.parse(splitCap[201].afterFail).sel.length === 1 &&
    JSON.parse(splitCap[201].afterFail).canRedo === true &&
    splitCap[201].redoDisabled === false && splitCap[201].barStillOn &&
    splitCap[201].writes.saves.length === 0 && splitCap[201].writes.raw.length === 0 &&
    splitCap[201].toast.includes('超过 200 步上限') && splitCap[201].toast.includes('先减少 1 步') &&
    splitCap[201].redone.startupLen === 3 && splitCap[201].redone.last === 'redo-marker' &&
    splitCap[201].redone.loopLen === 199,
    JSON.stringify(splitCap[201]));

  const copyCap = await run(`(async () => {
    const wait = ms => new Promise(r => setTimeout(r, ms));
    const mk = n => Array.from({ length: n }, (_, i) => ({ type: 'note', text: 'n' + i }));
    const res = () => ({ type: 'skill', charId: 'camellya', action: 'resonance' });
    const out = {};
    for (const target of [199, 200, 201]) {
      const base = {
        startupSteps: mk(target - 2),
        loopSteps: [res(), res(), { type: 'note', text: 'tail' }]
      };
      Timeline.load(base, { active: 'loop' });
      if (target === 201) {
        Timeline.appendStep({ type: 'note', text: 'redo-marker' });
        Timeline.undo();
      }
      await wait(360);
      window.__d2ResetWrites();
      window.__d2ClickStep(2, false);
      window.__d2ClickStep(0, true);
      window.__d2ClickStep(1, true);
      const before = window.__d2Snap();
      document.getElementById('ae-sel-copy').click();
      if (target <= 200) {
        await wait(80);
        const startup = Timeline.getStartupSteps();
        const ok = {
          startupLen: startup.length, loopLen: Timeline.getLoopSteps().length,
          tail: startup.slice(-2).map(s => s.charId + ':' + s.action),
          active: Timeline.getActive(), cs: Timeline.cursorIndex('startup'), cl: Timeline.cursorIndex('loop'),
          sel: Timeline.getSelection().length, canUndo: Timeline.canUndo(),
          toast: document.getElementById('status-toast').textContent
        };
        document.getElementById('studio-undo').click();
        await wait(80);
        out[target] = { before, ok, undone: window.__d2Snap(), writes: window.__d2Writes() };
      } else {
        await wait(430);
        const afterFail = window.__d2Snap();
        const toast = document.getElementById('status-toast').textContent;
        const redoDisabled = document.getElementById('studio-redo').disabled;
        const barText = document.getElementById('ae-sel-count').textContent;
        const writes = window.__d2Writes();
        document.getElementById('studio-redo').click();
        await wait(80);
        const redone = {
          startupLen: Timeline.getStartupSteps().length,
          loopLen: Timeline.getLoopSteps().length,
          last: Timeline.getLoopSteps().at(-1) && Timeline.getLoopSteps().at(-1).text
        };
        out[target] = { before, afterFail, same: before === afterFail, toast, redoDisabled, barText, writes, redone };
      }
    }
    // 同段 + 跨段混选复制到 201 步：整批拒绝，不先复制同段那一步
    const mixed = {
      startupSteps: mk(199),
      loopSteps: [{ type: 'note', text: 'L0' }, res()]
    };
    Timeline.load(mixed, { active: 'loop' });
    Timeline.appendStep({ type: 'note', text: 'redo-marker' });
    Timeline.undo();
    await wait(360);
    window.__d2ResetWrites();
    window.__d2ClickStep(0, false);
    window.__d2Seg('startup'); window.__d2ClickStep(1, true);
    window.__d2Seg('loop'); window.__d2ClickStep(1, true);
    const mixedBefore = window.__d2Snap();
    document.getElementById('ae-sel-copy').click();
    await wait(430);
    const mixedAfter = window.__d2Snap();
    const mixedToast = document.getElementById('status-toast').textContent;
    const mixedRedoDisabled = document.getElementById('studio-redo').disabled;
    const mixedWrites = window.__d2Writes();
    const mixedBarOn = document.getElementById('ae-selection-bar').classList.contains('on');
    document.getElementById('studio-redo').click();
    await wait(80);
    const mixedRedone = {
      startupLen: Timeline.getStartupSteps().length,
      loopLen: Timeline.getLoopSteps().length,
      last: Timeline.getLoopSteps().at(-1) && Timeline.getLoopSteps().at(-1).text
    };
    out.mixed = {
      mixedBefore, mixedAfter, same: mixedBefore === mixedAfter, toast: mixedToast,
      redoDisabled: mixedRedoDisabled, writes: mixedWrites, barOn: mixedBarOn, redone: mixedRedone,
      startupLen: JSON.parse(mixedAfter).startup.length, loopLen: JSON.parse(mixedAfter).loop.length,
      sel: JSON.parse(mixedAfter).sel.length
    };
    return out;
  })()`);
  check('复制到 199 / 200 步完整成功：目标段追加两个副本、顺序正确、编辑段和指针不变，一次撤销恢复',
    copyCap[199].ok.startupLen === 199 && copyCap[199].ok.loopLen === 3 &&
    copyCap[199].ok.tail.join() === 'camellya:resonance,camellya:resonance' &&
    copyCap[199].ok.active === 'loop' && copyCap[199].ok.cs === -1 && copyCap[199].ok.cl === 2 &&
    copyCap[199].ok.sel === 0 && copyCap[199].ok.canUndo &&
    copyCap[199].ok.toast.includes('已复制 2 步到启动轴') &&
    JSON.parse(copyCap[199].undone).startup.length === 197 &&
    JSON.parse(copyCap[199].undone).loop.length === 3 && !JSON.parse(copyCap[199].undone).canUndo &&
    copyCap[200].ok.startupLen === 200 && copyCap[200].ok.loopLen === 3 &&
    JSON.parse(copyCap[200].undone).startup.length === 198,
    JSON.stringify(copyCap));
  const copyFail201 = JSON.parse(copyCap[201].afterFail);
  check('复制到 201 步整批拒绝（不产生部分复制）：目标 199 步保持、选区 2 步与指针、重做和草稿全保留',
    copyCap[201].same && copyFail201.startup.length === 199 && copyFail201.loop.length === 3 &&
    copyFail201.sel.length === 2 && copyFail201.cl === 2 &&
    copyCap[201].redoDisabled === false && copyCap[201].barText === '已选 2 步' &&
    copyCap[201].writes.saves.length === 0 && copyCap[201].writes.raw.length === 0 &&
    copyCap[201].toast.includes('目标启动轴仅剩 1 步') &&
    copyCap[201].toast.includes('所选需要 2 步') &&
    copyCap[201].toast.includes('已整批取消') &&
    copyCap[201].redone.startupLen === 199 && copyCap[201].redone.loopLen === 4 &&
    copyCap[201].redone.last === 'redo-marker',
    JSON.stringify(copyCap[201]));
  check('同段 / 跨段混选复制到 201 步整批拒绝：不先复制同段那一步，选区/编辑段/重做与草稿不变',
    copyCap.mixed.same && copyCap.mixed.startupLen === 199 && copyCap.mixed.loopLen === 2 &&
    copyCap.mixed.sel === 2 && copyCap.mixed.redoDisabled === false && copyCap.mixed.barOn &&
    copyCap.mixed.writes.saves.length === 0 && copyCap.mixed.writes.raw.length === 0 &&
    copyCap.mixed.toast.includes('目标启动轴仅剩 1 步') &&
    copyCap.mixed.toast.includes('所选需要 2 步') && copyCap.mixed.toast.includes('已整批取消') &&
    copyCap.mixed.redone.startupLen === 199 && copyCap.mixed.redone.loopLen === 3 &&
    copyCap.mixed.redone.last === 'redo-marker',
    JSON.stringify(copyCap.mixed));

  const moveCap = await run(`(async () => {
    const wait = ms => new Promise(r => setTimeout(r, ms));
    const mk = n => Array.from({ length: n }, (_, i) => ({ type: 'note', text: 'n' + i }));
    const res = () => ({ type: 'skill', charId: 'camellya', action: 'resonance' });
    const out = {};
    for (const target of [199, 200, 201]) {
      const base = { startupSteps: mk(target - 1), loopSteps: [res(), res()] };
      Timeline.load(base, { active: 'loop' });
      if (target === 201) {
        Timeline.appendStep({ type: 'note', text: 'redo-marker' });
        Timeline.undo();
      }
      await wait(360);
      window.__d2ResetWrites();
      window.__d2ClickStep(1, false);
      window.__d2ClickStep(0, true);
      const before = window.__d2Snap();
      document.getElementById('ae-sel-move').click();
      if (target <= 200) {
        await wait(80);
        const ok = {
          startupLen: Timeline.getStartupSteps().length,
          loopLen: Timeline.getLoopSteps().length,
          last: Timeline.getStartupSteps().at(-1) && Timeline.getStartupSteps().at(-1).charId,
          rest: Timeline.getLoopSteps()[0] && Timeline.getLoopSteps()[0].charId,
          active: Timeline.getActive(), sel: Timeline.getSelection().length,
          canUndo: Timeline.canUndo(), toast: document.getElementById('status-toast').textContent
        };
        document.getElementById('studio-undo').click();
        await wait(80);
        const undone = window.__d2Snap();
        const undoneParsed = JSON.parse(undone);
        out[target] = {
          before, ok, undone, writes: window.__d2Writes(),
          undoSummary: {
            startup: undoneParsed.startup.length, loop: undoneParsed.loop.length,
            active: undoneParsed.active, cl: undoneParsed.cl
          }
        };
      } else {
        await wait(430);
        const afterFail = window.__d2Snap();
        const toast = document.getElementById('status-toast').textContent;
        const redoDisabled = document.getElementById('studio-redo').disabled;
        const barText = document.getElementById('ae-sel-count').textContent;
        const writes = window.__d2Writes();
        document.getElementById('studio-redo').click();
        await wait(80);
        const redone = {
          startupLen: Timeline.getStartupSteps().length,
          loopLen: Timeline.getLoopSteps().length,
          last: Timeline.getLoopSteps().at(-1) && Timeline.getLoopSteps().at(-1).text
        };
        out[target] = { before, afterFail, same: before === afterFail, toast, redoDisabled, barText, writes, redone };
      }
    }
    return out;
  })()`);
  check('跨段移动到 199 / 200 步完整成功：目标段末尾加入所选、编辑段切到目标段，一次撤销恢复两段与编辑段、指针',
    moveCap[199].ok.startupLen === 199 && moveCap[199].ok.loopLen === 1 &&
    moveCap[199].ok.last === 'camellya' && moveCap[199].ok.rest === 'camellya' &&
    moveCap[199].ok.active === 'startup' && moveCap[199].ok.sel === 0 &&
    moveCap[199].ok.canUndo && moveCap[199].ok.toast.includes('已移动 1 步到启动轴') &&
    moveCap[199].undoSummary.startup === 198 && moveCap[199].undoSummary.loop === 2 &&
    moveCap[199].undoSummary.active === 'loop' && moveCap[199].undoSummary.cl === 1 &&
    !JSON.parse(moveCap[199].undone).canUndo &&
    moveCap[200].ok.startupLen === 200 && moveCap[200].ok.loopLen === 1 &&
    moveCap[200].undoSummary.startup === 199 && moveCap[200].undoSummary.loop === 2,
    JSON.stringify({ m199: moveCap[199].ok, u199: moveCap[199].undoSummary, m200: moveCap[200].ok }));
  const moveFail201 = JSON.parse(moveCap[201].afterFail);
  check('跨段移动到 201 步整批拒绝：不切段、不丢多选和指针、重做与草稿不变并提示容量',
    moveCap[201].same && moveFail201.startup.length === 200 && moveFail201.loop.length === 2 &&
    moveFail201.active === 'loop' && moveFail201.cl === 1 &&
    moveFail201.sel.length === 1 && moveFail201.canRedo === true &&
    moveCap[201].redoDisabled === false && moveCap[201].barText === '已选 1 步' &&
    moveCap[201].writes.saves.length === 0 && moveCap[201].writes.raw.length === 0 &&
    moveCap[201].toast.includes('目标启动轴仅剩 0 步') &&
    moveCap[201].toast.includes('所选需要 1 步') &&
    moveCap[201].toast.includes('已整批取消') &&
    moveCap[201].redone.startupLen === 200 && moveCap[201].redone.loopLen === 3 &&
    moveCap[201].redone.last === 'redo-marker',
    JSON.stringify(moveCap[201]));

  /* ---------- 3. 搜索、原生按键与 Esc 分层 ---------- */

  console.log('\n搜索定位、窗口化渲染与按键防误触');
  await seedAndReload(SAMPLE);
  const searchLong = await run(`(async () => {
    const wait = ms => new Promise(r => setTimeout(r, ms));
    const longLoop = Array.from({ length: 199 }, (_, i) => ({ type: 'note', text: 'test-' + i }));
    longLoop.push({ type: 'note', text: '末步目标' });
    Timeline.load({
      startupSteps: window.__d2Orig.startupSteps,
      loopSteps: longLoop
    }, { active: 'loop' });
    await wait(410);
    window.__d2ResetWrites();
    const box = document.getElementById('timeline-container');
    const input = document.getElementById('ae-step-search');
    const axisState = () => JSON.stringify({
      startup: Timeline.getStartupSteps(), loop: Timeline.getLoopSteps(),
      active: Timeline.getActive(), canUndo: Timeline.canUndo(), canRedo: Timeline.canRedo()
    });
    const axisBefore = axisState();
    const virtualBefore = !!box.querySelector('.lane-track.virtual');
    const mountedBefore = box.querySelectorAll('.lane-step').length;
    input.focus();
    input.value = '末步目标';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    await wait(80);
    const searching = {
      value: input.value,
      count: document.getElementById('ae-step-search-count').textContent,
      virtual: !!box.querySelector('.lane-track.virtual'),
      mounted: box.querySelectorAll('.lane-step').length,
      hits: box.querySelectorAll('.tl-step.search-hit').length,
      dim: box.querySelectorAll('.tl-step.search-dim').length,
      hitIndex: box.querySelector('.tl-step.search-hit') && box.querySelector('.tl-step.search-hit').dataset.index
    };
    window.__d2Key(input, 'Enter');
    await wait(100);
    const located = {
      scrollLeft: box.scrollLeft,
      current: box.querySelector('.search-current') && box.querySelector('.search-current').dataset.index,
      currentSegment: box.querySelector('.search-current') && box.querySelector('.search-current').dataset.segment,
      cursor: Timeline.cursorIndex('loop'),
      row: document.querySelector('.current .lane-step') && document.querySelector('.current .lane-step').dataset.index,
      indexText: document.querySelector('.se-index') && document.querySelector('.se-index').textContent,
      sameAxis: axisState() === axisBefore,
      canUndo: Timeline.canUndo(),
      writes: window.__d2Writes()
    };
    // 输入框与可编辑文本保留原生按键：不改轴、不清选区、不触发 Timeline 撤销
    window.__d2ClickStep(199, true);
    input.focus();
    const nativeDelete = window.__d2Key(input, 'Delete');
    const nativeBackspace = window.__d2Key(input, 'Backspace');
    const nativeLeft = window.__d2Key(input, 'ArrowLeft');
    const nativeRight = window.__d2Key(input, 'ArrowRight');
    const nativeUndo = window.__d2Key(input, 'z', { ctrlKey: true });
    const teamName = document.getElementById('team-bar-name');
    teamName.focus();
    const teamDelete = window.__d2Key(teamName, 'Delete');
    const teamUndo = window.__d2Key(teamName, 'z', { ctrlKey: true });
    const editable = document.createElement('div');
    editable.contentEditable = 'true';
    document.body.appendChild(editable);
    const editableDelete = window.__d2Key(editable, 'Delete');
    const editableUndo = window.__d2Key(editable, 'z', { ctrlKey: true });
    editable.remove();
    input.focus();
    const afterNative = {
      sameAxis: axisState() === axisBefore,
      cursor: Timeline.cursorIndex('loop'),
      selection: Timeline.getSelection().length,
      value: input.value,
      writes: window.__d2Writes()
    };
    // Esc 只清空搜索，不关闭多选 / 工作区
    const escResult = window.__d2Key(input, 'Escape');
    await wait(80);
    const cleared = {
      escPrevented: escResult === false,
      value: input.value,
      count: document.getElementById('ae-step-search-count').textContent,
      hits: box.querySelectorAll('.search-hit, .search-current').length,
      virtual: !!box.querySelector('.lane-track.virtual'),
      mounted: box.querySelectorAll('.lane-step').length,
      sameAxis: axisState() === axisBefore,
      selection: Timeline.getSelection().length,
      studio: document.querySelector('.page-editor').classList.contains('active') &&
        box.getBoundingClientRect().width > 0,
      writes: window.__d2Writes()
    };
    // 有可撤销历史时，在输入框内按 Ctrl+Z 仍只走原生撤销
    Timeline.removeStep(0);
    const beforeInputUndo = window.__d2Snap();
    window.__d2ResetWrites();
    input.focus();
    const inputUndo = window.__d2Key(input, 'z', { ctrlKey: true });
    const keptHistory = Timeline.canUndo() && Timeline.getLoopSteps().length === 199 &&
      window.__d2Snap() === beforeInputUndo && window.__d2Writes().saves.length === 0;
    Timeline.undo();
    await wait(390);
    return {
      virtualBefore, mountedBefore, searching, located, cleared,
      native: {
        deleteOk: nativeDelete === true, backspaceOk: nativeBackspace === true,
        leftOk: nativeLeft === true, rightOk: nativeRight === true,
        undoOk: nativeUndo === true, teamDelete: teamDelete === true,
        teamUndo: teamUndo === true, editableDelete: editableDelete === true,
        editableUndo: editableUndo === true, afterNative, inputUndo: inputUndo === true,
        keptHistory
      },
      canUndoAfter: Timeline.canUndo(),
      undoRestored: Timeline.getLoopSteps().length === 200
    };
  })()`);
  check('200 步分轨初始窗口化渲染，搜索暂时全量渲染并统计末步命中 1 处',
    searchLong.virtualBefore && searchLong.mountedBefore > 0 && searchLong.mountedBefore < 200 &&
    searchLong.searching.value === '末步目标' && searchLong.searching.count === '1 处' &&
    searchLong.searching.virtual === false && searchLong.searching.mounted === 200 &&
    searchLong.searching.hits === 1 && searchLong.searching.dim === 199 &&
    searchLong.searching.hitIndex === '199', JSON.stringify({
      before: [searchLong.virtualBefore, searchLong.mountedBefore],
      searching: searchLong.searching
    }));
  check('回车定位虚拟列表外的末步：滚动、当前命中、指针与详情同步，且不写轴/历史/草稿',
    searchLong.located.scrollLeft > 0 && searchLong.located.current === '199' &&
    searchLong.located.currentSegment === 'loop' && searchLong.located.cursor === 199 &&
    searchLong.located.row === '199' && searchLong.located.indexText === '200 / 200' &&
    searchLong.located.sameAxis && !searchLong.located.canUndo &&
    searchLong.located.writes.saves.length === 0 && searchLong.located.writes.raw.length === 0,
    JSON.stringify(searchLong.located));
  check('搜索框、队名输入与可编辑文本保留 Delete / Backspace / 方向键 / Ctrl+Z 原生行为，不改轴与选区',
    searchLong.native.deleteOk && searchLong.native.backspaceOk && searchLong.native.leftOk &&
    searchLong.native.rightOk && searchLong.native.undoOk && searchLong.native.teamDelete &&
    searchLong.native.teamUndo && searchLong.native.editableDelete && searchLong.native.editableUndo &&
    searchLong.native.inputUndo && searchLong.native.keptHistory &&
    searchLong.native.afterNative.sameAxis && searchLong.native.afterNative.cursor === 199 &&
    searchLong.native.afterNative.selection === 1 && searchLong.native.afterNative.value === '末步目标' &&
    searchLong.native.afterNative.writes.saves.length === 0, JSON.stringify(searchLong.native));
  check('Esc 清空搜索并恢复窗口化渲染，只清一层且不丢选区/指针/编辑页，不写轴',
    searchLong.cleared.escPrevented && searchLong.cleared.value === '' &&
    searchLong.cleared.count === '' && searchLong.cleared.hits === 0 &&
    searchLong.cleared.virtual && searchLong.cleared.mounted < 200 &&
    searchLong.cleared.sameAxis && searchLong.cleared.selection === 1 &&
    searchLong.cleared.studio &&
    searchLong.cleared.writes.saves.length === 0 && searchLong.cleared.writes.raw.length === 0 &&
    !searchLong.canUndoAfter && searchLong.undoRestored, JSON.stringify({
      cleared: searchLong.cleared, after: searchLong.canUndoAfter, restored: searchLong.undoRestored
    }));

  const searchDup = await run(`(async () => {
    const wait = ms => new Promise(r => setTimeout(r, ms));
    const res = { type: 'skill', charId: 'camellya', action: 'resonance' };
    Timeline.load({
      startupSteps: [
        res,
        { type: 'skill', charId: 'sanhua', action: 'normal' },
        { type: 'skill', charId: 'camellya', action: 'resonance' }
      ],
      loopSteps: [
        { type: 'note', text: 'x' },
        { type: 'skill', charId: 'camellya', action: 'resonance' },
        { type: 'note', text: 'target' },
        { type: 'skill', charId: 'camellya', action: 'resonance' },
        { type: 'note', text: 'y' }
      ]
    }, { active: 'loop' });
    await wait(380);
    window.__d2ResetWrites();
    const box = document.getElementById('timeline-container');
    const input = document.getElementById('ae-step-search');
    const axisOnly = () => JSON.stringify({
      startup: Timeline.getStartupSteps(), loop: Timeline.getLoopSteps(),
      canUndo: Timeline.canUndo(), canRedo: Timeline.canRedo()
    });
    const axisBefore = axisOnly();
    input.focus();
    input.value = '共鸣';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    await wait(80);
    const countText = document.getElementById('ae-step-search-count').textContent;
    const hitsInLoop = box.querySelectorAll('.tl-step.search-hit').length;
    const visits = [];
    for (let i = 0; i < 5; i += 1) {
      window.__d2Key(input, 'Enter');
      await wait(80);
      const current = box.querySelector('.tl-step.search-current');
      visits.push({
        active: Timeline.getActive(),
        cs: Timeline.cursorIndex('startup'),
        cl: Timeline.cursorIndex('loop'),
        current: current ? current.dataset.segment + ':' + current.dataset.index : null,
        countCurrent: box.querySelectorAll('.tl-step.search-current').length
      });
    }
    const afterVisits = window.__d2Writes();
    const same = axisOnly() === axisBefore;
    const esc = window.__d2Key(input, 'Escape');
    await wait(60);
    const cleared = input.value === '' && document.getElementById('ae-step-search-count').textContent === '' &&
      box.querySelectorAll('.search-hit, .search-current').length === 0;
    return {
      countText, hitsInLoop, visits, afterVisits, same, cleared,
      escPrevented: esc === false,
      keys: visits.map(v => v.current),
      studio: document.querySelector('.page-editor').classList.contains('active') &&
        box.getBoundingClientRect().width > 0
    };
  })()`);
  check('跨段与重名动作按段和原始索引区分：共 4 处命中，当前段只高亮本段 2 处',
    searchDup.countText === '4 处' && searchDup.hitsInLoop === 2 &&
    searchDup.same && searchDup.afterVisits.saves.length === 0 && searchDup.afterVisits.raw.length === 0,
    JSON.stringify(searchDup));
  check('回车依次定位 启动 0 → 启动 2 → 循环 1 → 循环 3 并回绕，切段、指针与唯一当前命中同步',
    searchDup.keys.join() === 'startup:0,startup:2,loop:1,loop:3,startup:0' &&
    searchDup.visits.every(v => v.countCurrent === 1) &&
    searchDup.visits[0].active === 'startup' && searchDup.visits[0].cs === 0 &&
    searchDup.visits[1].active === 'startup' && searchDup.visits[1].cs === 2 &&
    searchDup.visits[2].active === 'loop' && searchDup.visits[2].cl === 1 &&
    searchDup.visits[3].active === 'loop' && searchDup.visits[3].cl === 3 &&
    searchDup.visits[4].active === 'startup' && searchDup.visits[4].cs === 0 &&
    searchDup.escPrevented && searchDup.cleared && searchDup.studio,
    JSON.stringify(searchDup.visits));

  // Esc 分层：搜索 + 右键菜单；搜索 + 抽屉；搜索 + 弹窗
  const escLayers = await run(`(async () => {
    const wait = ms => new Promise(r => setTimeout(r, ms));
    const input = document.getElementById('ae-step-search');
    input.focus();
    input.value = 'target';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    await wait(70);
    const step = document.querySelector('.lane-step[data-index="2"]');
    const rect = step.getBoundingClientRect();
    step.dispatchEvent(new MouseEvent('contextmenu', {
      bubbles: true, cancelable: true, clientX: rect.left + rect.width / 2, clientY: rect.top + rect.height / 2
    }));
    await wait(50);
    const menuOpened = AppAxisEditorTools.isMenuOpen();
    input.focus();
    window.__d2Key(input, 'Escape');
    await wait(60);
    const firstEsc = {
      searchCleared: input.value === '',
      menuStillOpen: AppAxisEditorTools.isMenuOpen(),
      studio: document.querySelector('.page-editor').classList.contains('active')
    };
    window.__d2Key(input, 'Escape');
    await wait(60);
    const secondEsc = {
      menuClosed: !AppAxisEditorTools.isMenuOpen(),
      studio: document.querySelector('.page-editor').classList.contains('active')
    };
    // 抽屉打开时 Esc 只关抽屉，保留搜索关键字与工作区
    input.value = 'target';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    await wait(60);
    document.querySelector('.cd-trigger').click();
    await wait(320);
    const drawerOpen = AppCharacterDrawer.isOpen();
    const drawerTarget = document.querySelector('#cd-close-btn') || document.querySelector('.cd-drawer');
    window.__d2Key(drawerTarget, 'Escape');
    await wait(180);
    const drawerEsc = {
      drawerClosed: !AppCharacterDrawer.isOpen(),
      searchKept: input.value === 'target',
      countKept: document.getElementById('ae-step-search-count').textContent === '1 处',
      studio: document.querySelector('.page-editor').classList.contains('active')
    };
    input.focus();
    window.__d2Key(input, 'Escape');
    await wait(60);
    // 弹窗打开时 Esc 只关弹窗，保留选区与工作区
    window.__d2ClickStep(1, true);
    const selectedBefore = Timeline.getSelection().length;
    const step1 = document.querySelector('.lane-step[data-index="2"]');
    const r1 = step1.getBoundingClientRect();
    step1.dispatchEvent(new MouseEvent('contextmenu', {
      bubbles: true, cancelable: true, clientX: r1.left + r1.width / 2, clientY: r1.top + r1.height / 2
    }));
    await wait(60);
    document.querySelector('.ae-step-menu [data-act="duration"]').click();
    await wait(100);
    const dialogOpen = document.getElementById('modal-ui-dialog').classList.contains('on');
    const dialogInput = document.getElementById('ui-dialog-input');
    window.__d2Key(dialogInput, 'Escape');
    await wait(100);
    const modalEsc = {
      dialogClosed: !document.getElementById('modal-ui-dialog').classList.contains('on'),
      selectionKept: Timeline.getSelection().length === selectedBefore,
      studio: document.querySelector('.page-editor').classList.contains('active')
    };
    document.getElementById('ae-sel-clear').click();
    return { menuOpened, firstEsc, secondEsc, drawerOpen, drawerEsc, dialogOpen, modalEsc };
  })()`);
  check('Esc 分层：搜索与菜单每次只关闭一层，抽屉/弹窗打开时 Esc 只关自身',
    escLayers.menuOpened && escLayers.firstEsc.searchCleared && escLayers.firstEsc.menuStillOpen &&
    escLayers.firstEsc.studio && escLayers.secondEsc.menuClosed && escLayers.secondEsc.studio &&
    escLayers.drawerOpen && escLayers.drawerEsc.drawerClosed && escLayers.drawerEsc.searchKept &&
    escLayers.drawerEsc.countKept && escLayers.drawerEsc.studio &&
    escLayers.dialogOpen && escLayers.modalEsc.dialogClosed &&
    escLayers.modalEsc.selectionKept && escLayers.modalEsc.studio, JSON.stringify(escLayers));

  /* ---------- 4. 快捷键、弹窗 / 抽屉 / 菜单 / 抓键防误触 ---------- */

  console.log('\n快捷键与防误触');
  await seedAndReload(SAMPLE);
  const guards = await run(`(() => {
    const input = document.getElementById('ae-step-search');
    window.__d2Search('共鸣技能');
    const before = window.__d2Snap();
    const ime = window.__d2Key(input, 'Enter', { isComposing: true }) &&
      window.__d2Key(input, 'Enter', { keyCode: 229 }) && before === window.__d2Snap();
    window.__d2Search('');
    window.__d2ClickStep(7);
    const single = window.__d2Snap();
    const singleGuard = window.__d2Key(document.body, 'Delete', { keyCode: 229 }) &&
      window.__d2Snap() === single;
    window.__d2ClickStep(7, true);
    const selected = window.__d2Snap();
    const textbox = document.createElement('div');
    textbox.setAttribute('role', 'textbox');
    document.body.append(textbox);
    const native = window.__d2Key(textbox, 'Backspace') && selected === window.__d2Snap();
    textbox.remove();
    const step = document.querySelector('.lane-step[data-index="7"]');
    step.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }));
    const menu = AppAxisEditorTools.isMenuOpen() && window.__d2Key(document.body, 'Delete') &&
      selected === window.__d2Snap();
    window.__d2Key(document.body, 'Escape');
    Timeline.load(structuredClone(window.__d2Orig));
    return { ime, native, menu, singleGuard };
  })()`);
  check('中文输入法确认候选词时不触发跨段搜索定位', guards.ime, JSON.stringify(guards));
  check('输入法组字期间不删除 D1 当前步骤', guards.singleGuard, JSON.stringify(guards));
  check('文本编辑区和右键菜单期间不误删多选项', guards.native && guards.menu, JSON.stringify(guards));
  const shortcuts = await run(`(async () => {
    const wait = ms => new Promise(r => setTimeout(r, ms));
    const callsStart = window.__d2Desktop.calls.length;
    window.__d2ResetWrites();
    Timeline.appendStep({ type: 'note', text: 'hotkey-marker' });
    await wait(360);
    window.__d2ResetWrites();
    const before = window.__d2Snap();
    const undoEvent = window.__d2Key(document.body, 'z', { ctrlKey: true });
    const undone = {
      len: Timeline.getLoopSteps().length,
      canUndo: Timeline.canUndo(), canRedo: Timeline.canRedo(),
      toast: document.getElementById('status-toast').textContent
    };
    const redoEvent = window.__d2Key(document.body, 'z', { ctrlKey: true, shiftKey: true });
    const redone = {
      len: Timeline.getLoopSteps().length,
      canUndo: Timeline.canUndo(), canRedo: Timeline.canRedo(),
      toast: document.getElementById('status-toast').textContent
    };
    // 右键菜单打开时 Ctrl+Z 不触发撤销
    const step7 = document.querySelector('.lane-step[data-index="7"]');
    const r7 = step7.getBoundingClientRect();
    step7.dispatchEvent(new MouseEvent('contextmenu', {
      bubbles: true, cancelable: true, clientX: r7.left + r7.width / 2, clientY: r7.top + r7.height / 2
    }));
    await wait(50);
    const menuOpen = AppAxisEditorTools.isMenuOpen();
    const menuGuardEvent = window.__d2Key(document.body, 'z', { ctrlKey: true });
    const menuGuard = {
      menuOpen, prevented: menuGuardEvent === false,
      len: Timeline.getLoopSteps().length, canUndo: Timeline.canUndo()
    };
    window.__d2Key(document.body, 'Escape');
    await wait(50);
    menuGuard.closedByEsc = !AppAxisEditorTools.isMenuOpen();
    // 抽屉打开时 Ctrl+Z / Delete / F8 全部不触发
    window.__d2ClickStep(7, true);
    const selectionBefore = Timeline.getSelection().length;
    document.querySelector('.cd-trigger').click();
    await wait(320);
    const drawerOpen = AppCharacterDrawer.isOpen();
    const drawerUndo = window.__d2Key(document.body, 'z', { ctrlKey: true });
    const drawerDelete = window.__d2Key(document.body, 'Delete');
    const drawerF8 = window.__d2Key(document.body, 'F8');
    await wait(80);
    const drawerCalls = window.__d2Calls().slice(callsStart);
    const drawerGuard = {
      drawerOpen, prevented: drawerUndo === false && drawerDelete === false && drawerF8 === false,
      len: Timeline.getLoopSteps().length, canUndo: Timeline.canUndo(),
      selection: Timeline.getSelection().length,
      overlayShown: drawerCalls.some(c => c[0] === 'showOverlay')
    };
    document.getElementById('cd-close-btn').click();
    await wait(260);
    // 弹窗打开时 Ctrl+Z / Delete / Esc 不改轴、不丢选区（选区从抽屉测试保留）
    const step7b = document.querySelector('.lane-step[data-index="7"]');
    const r7b = step7b.getBoundingClientRect();
    step7b.dispatchEvent(new MouseEvent('contextmenu', {
      bubbles: true, cancelable: true, clientX: r7b.left + r7b.width / 2, clientY: r7b.top + r7b.height / 2
    }));
    await wait(50);
    document.querySelector('.ae-step-menu [data-act="duration"]').click();
    await wait(90);
    const dialogOpen = document.getElementById('modal-ui-dialog').classList.contains('on');
    const dialogUndo = window.__d2Key(document.getElementById('ui-dialog-ok'), 'z', { ctrlKey: true });
    const dialogDelete = window.__d2Key(document.getElementById('ui-dialog-ok'), 'Delete');
    const dialogEsc = window.__d2Key(document.getElementById('ui-dialog-input'), 'Escape');
    await wait(100);
    const dialogGuard = {
      dialogOpen, prevented: dialogUndo === false && dialogDelete === false && dialogEsc === false,
      closed: !document.getElementById('modal-ui-dialog').classList.contains('on'),
      len: Timeline.getLoopSteps().length, canUndo: Timeline.canUndo(),
      selection: Timeline.getSelection().length, cs: Timeline.cursorIndex('startup')
    };
    // 按键捕获：Esc 取消捕获，不改轴也不丢选区
    document.getElementById('ae-sel-clear').click();
    window.__d2ClickStep(7, false);
    const panelStep = document.getElementById('panel-step');
    const captureBtn = panelStep.querySelector('#step-input');
    captureBtn.click();
    await wait(60);
    const capturing = AppStepPanel.isCapturing();
    const captureSnapshot = window.__d2Snap();
    const captureEsc = window.__d2Key(captureBtn, 'Escape');
    await wait(80);
    const captureGuard = {
      capturing, prevented: captureEsc === false,
      ended: !AppStepPanel.isCapturing(),
      same: window.__d2Snap() === captureSnapshot,
      cursor: Timeline.cursorIndex('loop'),
      studio: document.querySelector('.page-editor').classList.contains('active')
    };
    // 正常 F8 仍可开关悬浮窗
    window.__d2Key(document.body, 'Escape');
    const f8On = window.__d2Key(document.body, 'F8');
    await wait(140);
    const overlayOn = AppOverlay.getOverlayVisible();
    const f8OnCalls = window.__d2Calls().filter(c => c[0] === 'showOverlay').length;
    const f8Off = window.__d2Key(document.body, 'F8');
    await wait(140);
    const overlayOff = AppOverlay.getOverlayVisible();
    const f8Calls = window.__d2Calls();
    const f8 = {
      onPrevented: f8On === false, offPrevented: f8Off === false,
      overlayOn, overlayOff,
      shown: f8OnCalls > 0, hidden: f8Calls.some(c => c[0] === 'hideOverlay')
    };
    return { before, undoEvent, undone, redoEvent, redone, menuGuard, drawerGuard, dialogGuard, captureGuard, f8 };
  })()`);
  check('Ctrl+Z / Ctrl+Shift+Z 正常撤销重做并提示',
    shortcuts.undoEvent === false && shortcuts.undone.len === 10 &&
    !shortcuts.undone.canUndo && shortcuts.undone.canRedo &&
    shortcuts.undone.toast.includes('已撤销') &&
    shortcuts.redoEvent === false && shortcuts.redone.len === 11 &&
    shortcuts.redone.canUndo && !shortcuts.redone.canRedo &&
    shortcuts.redone.toast.includes('已重做'), JSON.stringify({
      undo: shortcuts.undone, redo: shortcuts.redone
    }));
  check('右键菜单、抽屉、弹窗与按键捕获期间快捷键/Delete/Esc 不误触轴、选区或浮窗',
    shortcuts.menuGuard.menuOpen && !shortcuts.menuGuard.prevented &&
    shortcuts.menuGuard.len === 11 && shortcuts.menuGuard.canUndo && shortcuts.menuGuard.closedByEsc &&
    shortcuts.drawerGuard.drawerOpen && !shortcuts.drawerGuard.prevented &&
    shortcuts.drawerGuard.len === 11 && shortcuts.drawerGuard.canUndo &&
    shortcuts.drawerGuard.selection === 1 && !shortcuts.drawerGuard.overlayShown &&
    shortcuts.dialogGuard.dialogOpen && !shortcuts.dialogGuard.prevented &&
    shortcuts.dialogGuard.closed && shortcuts.dialogGuard.len === 11 &&
    shortcuts.dialogGuard.canUndo && shortcuts.dialogGuard.selection === 1 &&
    shortcuts.captureGuard.capturing && shortcuts.captureGuard.prevented &&
    shortcuts.captureGuard.ended && shortcuts.captureGuard.same &&
    shortcuts.captureGuard.cursor === 7 && shortcuts.captureGuard.studio,
    JSON.stringify({ menu: shortcuts.menuGuard, drawer: shortcuts.drawerGuard,
      dialog: shortcuts.dialogGuard, capture: shortcuts.captureGuard }));
  check('无遮挡时 F8 仍能打开和隐藏悬浮窗',
    shortcuts.f8.onPrevented && shortcuts.f8.offPrevented &&
    shortcuts.f8.overlayOn && !shortcuts.f8.overlayOff &&
    shortcuts.f8.shown && shortcuts.f8.hidden, JSON.stringify(shortcuts.f8));

  /* ---------- 5. 录制入口、取消、结果载入（可控桌面替身） ---------- */

  console.log('\n操作录制入口、取消与结果载入（桌面替身）');
  await seedAndReload(SAMPLE);
  const recorder = await run(`(async () => {
    const wait = ms => new Promise(r => setTimeout(r, ms));
    const calls = () => window.__d2Calls();
    const countCalls = name => calls().filter(c => c[0] === name).length;
    const buttonText = () => document.getElementById('ae-record').textContent.trim();
    window.__d2ResetWrites();
    const before = window.__d2Snap();
    // 取消弹窗与替换确认
    document.getElementById('ae-record').click();
    await wait(90);
    const modal = document.getElementById('modal-record');
    const opened = {
      modal: modal.classList.contains('on'),
      slots: document.querySelectorAll('#record-team .record-team-slot').length,
      modes: document.querySelectorAll('#record-start-mode [data-slot]').length
    };
    document.querySelector('#record-start-mode [data-slot="2"]').click();
    document.getElementById('record-start').click();
    await wait(100);
    const confirmOpen = document.getElementById('modal-ui-dialog').classList.contains('on');
    document.getElementById('ui-dialog-cancel').click();
    await wait(100);
    const cancelled = {
      confirmOpen,
      startCalls: countCalls('recordPrepare'),
      modalStillOpen: modal.classList.contains('on'),
      running: AppRecorder.isRunning(),
      label: buttonText(),
      sameAxis: window.__d2Snap() === before
    };
    document.getElementById('record-cancel').click();
    await wait(60);
    cancelled.modalClosed = !modal.classList.contains('on');
    // 启动失败
    window.__d2Desktop.setStartResult({ ok: false, error: '监听不可用' });
    document.getElementById('ae-record').click();
    await wait(80);
    document.getElementById('record-start').click();
    await wait(90);
    document.getElementById('ui-dialog-ok').click();
    await wait(220);
    const alertDialog = document.getElementById('modal-ui-dialog');
    const failed = {
      alertOpen: alertDialog.classList.contains('on'),
      alertText: document.getElementById('ui-dialog-message').textContent,
      modalClosed: !modal.classList.contains('on'),
      running: AppRecorder.isRunning(),
      label: buttonText(),
      lastStart: calls().filter(c => c[0] === 'recordPrepare').at(-1)
    };
    document.getElementById('ui-dialog-ok').click();
    await wait(80);
    window.__d2Desktop.setStartResult({ ok: true });
    // 打开录制准备悬浮窗（选择 3 号位起始）
    document.getElementById('ae-record').click();
    await wait(80);
    document.querySelector('#record-start-mode [data-slot="2"]').click();
    document.getElementById('record-start').click();
    await wait(90);
    document.getElementById('ui-dialog-ok').click();
    await wait(260);
    const started = {
      phase: AppRecorder.getPhase(),
      running: AppRecorder.isRunning(),
      label: buttonText(),
      modalClosed: !modal.classList.contains('on'),
      lastStart: calls().filter(c => c[0] === 'recordPrepare').at(-1)
    };
    // 悬浮窗点击开始录制后主进程推送 countdown → recording
    window.__d2Desktop.pushRecordState({ phase: 'countdown', recording: false, countdown: 3 });
    await wait(80);
    const counting = { phase: AppRecorder.getPhase(), label: buttonText() };
    window.__d2Desktop.pushRecordState({ phase: 'recording', recording: true, count: 0, team: ['camellya', 'sanhua', 'shorekeeper'] });
    await wait(80);
    const recording = { phase: AppRecorder.getPhase(), label: buttonText() };
    // 停止 + 录制结果载入（不发送真实输入）
    document.getElementById('ae-record').click();
    await wait(120);
    const stopped = {
      stopCalls: countCalls('recordStop'),
      running: AppRecorder.isRunning()
    };
    window.__d2Desktop.triggerDone({
      sessionId: 1, ok: true, reason: 'manual', count: 4,
      steps: [
        { type: 'skill', charId: 'camellya', action: 'resonance', duration: 1.2, hint: '录制提示', input: 'KeyT' },
        { type: 'switch', to: 'sanhua', duration: 0.5 },
        { type: 'skill', charId: 'sanhua', action: 'echo', duration: 0.8 },
        { type: 'skill', charId: 'sanhua', action: 'ultimate', duration: 2.5 }
      ]
    });
    await wait(220);
    const startup = Timeline.getStartupSteps();
    const meta = App.getAxisMeta();
    const done = {
      running: AppRecorder.isRunning(),
      label: buttonText(),
      startupLen: startup.length,
      loopLen: Timeline.getLoopSteps().length,
      active: Timeline.getActive(),
      first: startup[0] && {
        charId: startup[0].charId, action: startup[0].action,
        duration: startup[0].duration, hint: startup[0].hint, input: startup[0].input
      },
      toast: document.getElementById('status-toast').textContent,
      editorVisible: document.querySelector('.page-editor').classList.contains('active') &&
        document.getElementById('timeline-container').getBoundingClientRect().width > 0,
      meta: { loop: meta.loop, loopCount: meta.loopCount,
        variables: Object.keys(meta.variables).length, conditions: meta.conditions.length }
    };
    // 空结果不覆盖当前轴
    const beforeEmpty = window.__d2Snap();
    window.__d2Desktop.setRecording(false);
    document.getElementById('ae-record').click();
    await wait(80);
    document.getElementById('record-start').click();
    await wait(90);
    document.getElementById('ui-dialog-ok').click();
    await wait(260);
    window.__d2Desktop.triggerDone({ sessionId: 1, ok: true, steps: [] });
    await wait(120);
    const emptyDone = {
      same: window.__d2Snap() === beforeEmpty,
      toast: document.getElementById('status-toast').textContent,
      running: AppRecorder.isRunning()
    };
    // 窗口重新聚焦时用状态查询同步录制按钮
    window.__d2Desktop.setRecording(true);
    window.__d2Desktop.triggerFocus();
    await wait(160);
    const focusOn = { running: AppRecorder.isRunning(), label: buttonText() };
    window.__d2Desktop.setRecording(false);
    window.__d2Desktop.triggerFocus();
    await wait(160);
    const focusOff = { running: AppRecorder.isRunning(), label: buttonText() };
    // 非桌面环境提示（临时移除替身）
    const saved = window.wwDesktop;
    window.wwDesktop = undefined;
    document.getElementById('ae-record').click();
    await wait(90);
    const nonDesktop = {
      alertOpen: document.getElementById('modal-ui-dialog').classList.contains('on'),
      alertText: document.getElementById('ui-dialog-message').textContent
    };
    document.getElementById('ui-dialog-ok').click();
    await wait(60);
    window.wwDesktop = saved;
    return {
      opened, cancelled, failed, started, counting, recording, stopped, done, emptyDone, focusOn, focusOff, nonDesktop
    };
  })()`);
  check('录制弹窗展示 3 槽与 4 种起始方式，取消弹窗 / 取消替换均不发请求且不改轴',
    recorder.opened.modal && recorder.opened.slots === 3 && recorder.opened.modes === 4 &&
    recorder.cancelled.confirmOpen && recorder.cancelled.startCalls === 0 &&
    recorder.cancelled.modalStillOpen && !recorder.cancelled.running &&
    recorder.cancelled.label === '记录操作' && recorder.cancelled.sameAxis &&
    recorder.cancelled.modalClosed, JSON.stringify({
      opened: recorder.opened, cancelled: recorder.cancelled
    }));
  check('录制启动失败提示错误并恢复按钮，不进入录制态',
    recorder.failed.alertOpen && recorder.failed.alertText.includes('打开录制悬浮窗失败：监听不可用') &&
    recorder.failed.modalClosed && !recorder.failed.running &&
    recorder.failed.label === '记录操作' &&
    recorder.failed.lastStart[1].startSlot === 1, JSON.stringify(recorder.failed));
  check('桌面替身收到准备请求（队伍 + 起始号位），准备阶段按钮显示录制准备中',
    recorder.started.running && recorder.started.phase === 'preparing' &&
    recorder.started.label === '录制准备中' &&
    recorder.started.modalClosed &&
    recorder.started.lastStart[1].startSlot === 2 &&
    recorder.started.lastStart[1].team.join() === 'camellya,sanhua,shorekeeper',
    JSON.stringify(recorder.started));
  check('主进程推送 countdown / recording 时按钮同步为即将开始 / 停止记录',
    recorder.counting.phase === 'countdown' && recorder.counting.label === '即将开始' &&
    recorder.recording.phase === 'recording' && recorder.recording.label.includes('停止记录'),
    JSON.stringify({ counting: recorder.counting, recording: recorder.recording }));
  check('点击停止发出 recordStop，录制结果载入启动轴并清空循环轴与旧 v4 覆盖',
    recorder.stopped.stopCalls === 1 && recorder.done.startupLen === 4 &&
    recorder.done.loopLen === 0 && recorder.done.active === 'startup' &&
    !recorder.done.running && recorder.done.label === '记录操作' &&
    recorder.done.first.charId === 'camellya' && recorder.done.first.action === 'resonance' &&
    recorder.done.first.duration === 1.2 && recorder.done.first.hint === '录制提示' &&
    recorder.done.first.input === 'KeyT' && recorder.done.toast.includes('已生成 4 步') &&
    recorder.done.editorVisible && recorder.done.meta.loop === true &&
    recorder.done.meta.loopCount === 0 && recorder.done.meta.variables === 0 &&
    recorder.done.meta.conditions === 0, JSON.stringify(recorder.done));
  check('空录制结果提示且不改轴；窗口聚焦按主进程状态同步按钮；非桌面模式友好提示',
    recorder.emptyDone.same && recorder.emptyDone.toast.includes('没有记录到操作') &&
    !recorder.emptyDone.running &&
    recorder.focusOn.running && recorder.focusOn.label.includes('停止记录') &&
    !recorder.focusOff.running && recorder.focusOff.label === '记录操作' &&
    recorder.nonDesktop.alertOpen && recorder.nonDesktop.alertText.includes('只在桌面程序中可用'),
    JSON.stringify({ empty: recorder.emptyDone, on: recorder.focusOn,
      off: recorder.focusOff, nonDesktop: recorder.nonDesktop }));

  /* ---------- 6. 批注 / 悬浮窗提示 / F10 / 恢复默认 / v4 重载 ---------- */

  console.log('\n步骤批注、悬浮窗提示、F10 手动确认与 v4 字段');
  await seedAndReload(SAMPLE);
  const richFlow = await require('./with-page-focus.js')(win, () => run(`(async () => {
    const wait = ms => new Promise(r => setTimeout(r, ms));
    const rich = JSON.parse(JSON.stringify(window.__d2Orig));
    rich.loopSteps[7].params = { duration: 1.4, hint: '旧批注', input: 'KeyT' };
    rich.loopSteps[7].anchor = 'burst';
    rich.loopSteps[7].condition = 'ready';
    rich.loopSteps[7].setVar = { name: 'phase', value: 1 };
    Timeline.load(rich, { active: 'loop' });
    const meta = App.getAxisMeta();
    meta.loop = true;
    meta.loopCount = 2;
    meta.variables = { ready: false, phase: 1 };
    meta.conditions = [{ name: 'ready', var: 'ready', op: 'truthy' }];
    await wait(380);
    window.__d2ResetWrites();
    const panelToggle = document.querySelector('[data-editor-panel="details"]');
    panelToggle.click();
    await wait(160);
    window.__d2ClickStep(7, false);
    await wait(80);
    const initial = {
      hint: document.getElementById('step-hint') && document.getElementById('step-hint').value,
      keyInput: document.getElementById('step-input') && document.getElementById('step-input').value,
      src: document.querySelector('.step-input-src') && document.querySelector('.step-input-src').textContent,
      seconds: document.getElementById('step-seconds') && document.getElementById('step-seconds').value,
      seKey: document.querySelector('.se-key') && document.querySelector('.se-key').textContent,
      cursor: Timeline.cursorIndex('loop'),
      panelVisible: document.querySelector('.inspector').offsetWidth > 0
    };
    const rawStep = () => Timeline.getLoopSteps()[7];
    const normStep = () => AppAxisIO.currentAxisData().loopSteps[7];
    // 右键批注：提示预填 v4 params 中的旧值；确认后同时写入顶层与 params
    const stepEl = () => document.querySelector('.lane-step[data-index="7"]') ||
      document.querySelector('.lane-step[data-index="7"]');
    const openMenu = () => {
      const el = stepEl();
      const r = el.getBoundingClientRect();
      el.dispatchEvent(new MouseEvent('contextmenu', {
        bubbles: true, cancelable: true, clientX: r.left + r.width / 2, clientY: r.top + r.height / 2
      }));
    };
    openMenu();
    await wait(50);
    document.querySelector('.ae-step-menu [data-act="hint"]').click();
    await wait(80);
    const promptInitial = document.getElementById('ui-dialog-input').value;
    document.getElementById('ui-dialog-input').value = '等声骸结束';
    document.getElementById('ui-dialog-ok').click();
    await wait(180);
    const afterMenuHint = {
      rawHint: rawStep().hint,
      rawParamsHint: rawStep().params && rawStep().params.hint,
      rawParamsInput: rawStep().params && rawStep().params.input,
      duration: rawStep().duration != null ? rawStep().duration : rawStep().params.duration,
      anchor: rawStep().anchor, condition: rawStep().condition, setVar: rawStep().setVar,
      normHint: normStep().hint, normInput: normStep().input,
      cursor: Timeline.cursorIndex('loop'), canUndo: Timeline.canUndo(),
      toast: document.getElementById('status-toast').textContent,
      hintField: document.getElementById('step-hint') && document.getElementById('step-hint').value
    };
    window.__d2Key(document.body, 'z', { ctrlKey: true });
    await wait(80);
    const afterUndo = {
      normHint: normStep().hint, rawParamsHint: rawStep().params && rawStep().params.hint,
      cursor: Timeline.cursorIndex('loop')
    };
    window.__d2Key(document.body, 'z', { ctrlKey: true, shiftKey: true });
    await wait(80);
    const afterRedo = { normHint: normStep().hint };
    // 清空批注（留空 = 清除）
    openMenu();
    await wait(50);
    document.querySelector('.ae-step-menu [data-act="hint"]').click();
    await wait(80);
    const clearPromptValue = document.getElementById('ui-dialog-input').value;
    document.getElementById('ui-dialog-input').value = '';
    document.getElementById('ui-dialog-ok').click();
    await wait(180);
    const clearedHint = {
      rawHint: rawStep().hint, rawParamsHint: rawStep().params && rawStep().params.hint,
      normHint: normStep().hint, anchor: rawStep().anchor, condition: rawStep().condition,
      duration: rawStep().params && rawStep().params.duration, canUndo: Timeline.canUndo()
    };
    // 步骤详情提示框写入，并推送悬浮窗提示
    const hintInput = document.getElementById('step-hint');
    hintInput.value = '悬浮窗提示A';
    hintInput.dispatchEvent(new Event('change', { bubbles: true }));
    await wait(120);
    const axisCalls = window.__d2AxisCalls();
    const lastPush = axisCalls.at(-1);
    const detailHint = {
      rawHint: rawStep().hint, rawParamsHint: rawStep().params && rawStep().params.hint,
      normHint: normStep().hint, cursor: Timeline.cursorIndex('loop'),
      toast: document.getElementById('status-toast').textContent,
      pushedHint: lastPush && lastPush.loopSteps[7] && lastPush.loopSteps[7].hint,
      pushedDuration: lastPush && lastPush.loopSteps[7] && lastPush.loopSteps[7].duration,
      pushedInput: lastPush && lastPush.loopSteps[7] && lastPush.loopSteps[7].input,
      pushedAnchor: lastPush && lastPush.loopSteps[7] && lastPush.loopSteps[7].anchor,
      pushedCondition: lastPush && lastPush.loopSteps[7] && lastPush.loopSteps[7].condition,
      pushedSetVar: lastPush && lastPush.loopSteps[7] && lastPush.loopSteps[7].setVar,
      pushes: axisCalls.length
    };
    window.__d2Key(document.body, 'z', { ctrlKey: true });
    await wait(70);
    const hintUndone = normStep().hint;
    window.__d2Key(document.body, 'z', { ctrlKey: true, shiftKey: true });
    await wait(70);
    const hintRedone = normStep().hint;
    // 通过单步编辑条把耗时改为 2.3 秒（Timeline.setStepDuration 同步 params）
    const seconds = document.getElementById('step-seconds');
    seconds.focus();
    if (!document.hasFocus() || document.activeElement !== seconds) {
      throw new Error('单步编辑条的时长输入框未获得焦点');
    }
    seconds.value = '2.3';
    document.getElementById('step-seconds').dispatchEvent(new KeyboardEvent('keydown', {
      key: 'Enter', bubbles: true, cancelable: true
    }));
    await wait(120);
    const durationEdit = {
      seconds: document.getElementById('step-seconds').value,
      seKey: document.querySelector('.se-key').textContent,
      normDuration: normStep().duration,
      rawDuration: rawStep().duration,
      paramsDuration: rawStep().params && rawStep().params.duration,
      cursor: Timeline.cursorIndex('loop'),
      canUndo: Timeline.canUndo()
    };
    window.__d2Key(document.body, 'z', { ctrlKey: true });
    await wait(70);
    const durationUndone = normStep().duration;
    window.__d2Key(document.body, 'z', { ctrlKey: true, shiftKey: true });
    await wait(70);
    const durationRedone = normStep().duration;
    // F10 手动确认
    document.getElementById('step-input-manual').click();
    await wait(130);
    const f10 = {
      rawInput: rawStep().input, rawInputs: rawStep().inputs,
      paramsInput: rawStep().params && rawStep().params.input,
      paramsInputs: rawStep().params && rawStep().params.inputs,
      paramsHint: rawStep().params && rawStep().params.hint,
      paramsDuration: rawStep().params && rawStep().params.duration,
      anchor: rawStep().anchor, condition: rawStep().condition, setVar: rawStep().setVar,
      normInput: normStep().input,
      seKey: document.querySelector('.se-key').textContent,
      inputBox: document.getElementById('step-input').value,
      cursor: Timeline.cursorIndex('loop'),
      toast: document.getElementById('status-toast').textContent,
      pushedInput: window.__d2AxisCalls().at(-1).loopSteps[7].input
    };
    window.__d2Key(document.body, 'z', { ctrlKey: true });
    await wait(70);
    const f10Undone = { normInput: normStep().input, paramsInput: rawStep().params && rawStep().params.input };
    window.__d2Key(document.body, 'z', { ctrlKey: true, shiftKey: true });
    await wait(70);
    const f10Redone = normStep().input;
    // 恢复默认键位
    document.getElementById('step-input-clear').click();
    await wait(130);
    const clearedKey = {
      rawInput: rawStep().input, rawInputs: rawStep().inputs,
      paramsInput: rawStep().params && rawStep().params.input,
      paramsInputs: rawStep().params && rawStep().params.inputs,
      paramsHint: rawStep().params && rawStep().params.hint,
      paramsDuration: rawStep().params && rawStep().params.duration,
      anchor: rawStep().anchor, condition: rawStep().condition,
      normInput: normStep().input,
      seKey: document.querySelector('.se-key').textContent,
      inputBox: document.getElementById('step-input').value,
      cursor: Timeline.cursorIndex('loop'),
      toast: document.getElementById('status-toast').textContent,
      pushedInput: window.__d2AxisCalls().at(-1).loopSteps[7].input
    };
    window.__d2Key(document.body, 'z', { ctrlKey: true });
    await wait(70);
    const clearUndone = normStep().input;
    window.__d2Key(document.body, 'z', { ctrlKey: true, shiftKey: true });
    await wait(70);
    const clearRedone = normStep().input;
    await wait(430);
    const writesBeforeReload = window.__d2Writes();
    const lastDraft = writesBeforeReload.saves.at(-1);
    const draftStep = lastDraft && lastDraft.loopSteps[7];
    const stored = JSON.parse(localStorage.getItem('wuthering_axis_team_axes_v1')).sample;
    const storedStep = stored.loopSteps[7];
    return {
      initial, promptInitial, afterMenuHint, clearPromptValue, clearedHint,
      detailHint, hintUndone, hintRedone, durationEdit, durationUndone, durationRedone,
      f10, f10Undone, f10Redone, clearedKey, clearUndone, clearRedone,
      afterUndo, afterRedo,
      writesBeforeReload: {
        saves: writesBeforeReload.saves.length,
        raw: writesBeforeReload.raw.slice(),
        draftStep: draftStep && {
          hint: draftStep.hint, paramsHint: draftStep.params && draftStep.params.hint,
          input: draftStep.params && draftStep.params.input,
          paramsDuration: draftStep.params && draftStep.params.duration,
          anchor: draftStep.anchor, condition: draftStep.condition, setVar: draftStep.setVar
        },
        draftMeta: lastDraft && {
          loopCount: lastDraft.loopCount, loop: lastDraft.loop,
          variables: lastDraft.variables, conditions: lastDraft.conditions
        },
        storedStep: storedStep && {
          hint: storedStep.hint, paramsHint: storedStep.params && storedStep.params.hint,
          paramsDuration: storedStep.params && storedStep.params.duration,
          anchor: storedStep.anchor, condition: storedStep.condition, setVar: storedStep.setVar
        }
      }
    };
  })()`));
  check('v4 params 步骤在详情显示旧提示 / 自定义键 T / 时长 1.4s，批注弹窗预填扁平后的旧批注',
    richFlow.initial.hint === '旧批注' && richFlow.initial.keyInput.includes('T') &&
    richFlow.initial.src === '自定义' && richFlow.initial.seconds === '1.4' &&
    richFlow.initial.seKey === 'T' && richFlow.initial.cursor === 7 &&
    richFlow.initial.panelVisible && richFlow.promptInitial === '旧批注',
    JSON.stringify({ initial: richFlow.initial, prompt: richFlow.promptInitial }));
  check('右键批注同时写入顶层与 v4 params，保留时长/锚点/条件/变量，撤销重做各一次定位原步',
    richFlow.afterMenuHint.rawHint === '等声骸结束' &&
    richFlow.afterMenuHint.rawParamsHint === '等声骸结束' &&
    richFlow.afterMenuHint.rawParamsInput === 'KeyT' &&
    richFlow.afterMenuHint.duration === 1.4 &&
    richFlow.afterMenuHint.anchor === 'burst' && richFlow.afterMenuHint.condition === 'ready' &&
    richFlow.afterMenuHint.setVar.name === 'phase' && richFlow.afterMenuHint.setVar.value === 1 &&
    richFlow.afterMenuHint.normHint === '等声骸结束' &&
    richFlow.afterMenuHint.normInput === 'KeyT' && richFlow.afterMenuHint.cursor === 7 &&
    richFlow.afterMenuHint.canUndo && richFlow.afterMenuHint.hintField === '等声骸结束' &&
    richFlow.afterMenuHint.toast.includes('批注已保存') &&
    richFlow.afterUndo.normHint === '旧批注' && richFlow.afterUndo.cursor === 7 &&
    richFlow.afterRedo.normHint === '等声骸结束', JSON.stringify({
      after: richFlow.afterMenuHint, undo: richFlow.afterUndo, redo: richFlow.afterRedo
    }));
  check('批注留空同时清除顶层与 params 提示，保留其余 v4 字段',
    richFlow.clearPromptValue === '等声骸结束' &&
    richFlow.clearedHint.rawHint === undefined && richFlow.clearedHint.rawParamsHint === undefined &&
    richFlow.clearedHint.normHint === '' && richFlow.clearedHint.anchor === 'burst' &&
    richFlow.clearedHint.condition === 'ready' && richFlow.clearedHint.duration === 1.4 &&
    richFlow.clearedHint.canUndo, JSON.stringify(richFlow.clearedHint));
  check('步骤详情提示写入并实时推送悬浮窗轴数据，保留键位/时长/锚点/条件/变量，可撤销重做',
    richFlow.detailHint.rawHint === '悬浮窗提示A' &&
    richFlow.detailHint.rawParamsHint === '悬浮窗提示A' &&
    richFlow.detailHint.normHint === '悬浮窗提示A' && richFlow.detailHint.cursor === 7 &&
    richFlow.detailHint.toast.includes('提示会显示在悬浮窗等待文案里') &&
    richFlow.detailHint.pushedHint === '悬浮窗提示A' &&
    richFlow.detailHint.pushedDuration === 1.4 && richFlow.detailHint.pushedInput === 'KeyT' &&
    richFlow.detailHint.pushedAnchor === 'burst' && richFlow.detailHint.pushedCondition === 'ready' &&
    richFlow.detailHint.pushedSetVar.name === 'phase' &&
    richFlow.hintUndone === '' && richFlow.hintRedone === '悬浮窗提示A',
    JSON.stringify(richFlow.detailHint));
  check('单步编辑条改时长到 2.3s 同步顶层与 params，撤销重做保持提示与键位',
    richFlow.durationEdit.seconds === '2.3' && richFlow.durationEdit.seKey === 'T' &&
    richFlow.durationEdit.normDuration === 2.3 && richFlow.durationEdit.rawDuration === 2.3 &&
    richFlow.durationEdit.paramsDuration === 2.3 && richFlow.durationEdit.cursor === 7 &&
    richFlow.durationEdit.canUndo && richFlow.durationUndone === 1.4 &&
    richFlow.durationRedone === 2.3, JSON.stringify(richFlow.durationEdit));
  check('F10 手动确认写入顶层与 params、清除容错键并推送悬浮窗，撤销重做恢复原键',
    richFlow.f10.rawInput === 'F10' && richFlow.f10.rawInputs === undefined &&
    richFlow.f10.paramsInput === 'F10' && richFlow.f10.paramsInputs === undefined &&
    richFlow.f10.paramsHint === '悬浮窗提示A' && richFlow.f10.paramsDuration === 2.3 &&
    richFlow.f10.anchor === 'burst' && richFlow.f10.condition === 'ready' &&
    richFlow.f10.setVar.value === 1 && richFlow.f10.normInput === 'F10' &&
    richFlow.f10.seKey === 'F10' && richFlow.f10.inputBox === 'F10' &&
    richFlow.f10.cursor === 7 && richFlow.f10.toast.includes('F10 手动确认') &&
    richFlow.f10.pushedInput === 'F10' &&
    richFlow.f10Undone.normInput === 'KeyT' && richFlow.f10Undone.paramsInput === 'KeyT' &&
    richFlow.f10Redone === 'F10', JSON.stringify(richFlow.f10));
  check('恢复默认键位删除顶层与 params 覆盖、回落默认 E 并推送悬浮窗，撤销重做逐项恢复',
    richFlow.clearedKey.rawInput === undefined && richFlow.clearedKey.rawInputs === undefined &&
    richFlow.clearedKey.paramsInput === undefined && richFlow.clearedKey.paramsInputs === undefined &&
    richFlow.clearedKey.paramsHint === '悬浮窗提示A' && richFlow.clearedKey.paramsDuration === 2.3 &&
    richFlow.clearedKey.anchor === 'burst' && richFlow.clearedKey.condition === 'ready' &&
    richFlow.clearedKey.normInput === 'KeyE' && richFlow.clearedKey.seKey === 'E' &&
    richFlow.clearedKey.inputBox === 'E' && richFlow.clearedKey.cursor === 7 &&
    richFlow.clearedKey.toast.includes('已恢复为默认键位') &&
    richFlow.clearedKey.pushedInput === 'KeyE' &&
    richFlow.clearUndone === 'F10' && richFlow.clearRedone === 'KeyE',
    JSON.stringify(richFlow.clearedKey));
  check('重载前草稿与队伍轴写入最终键位、提示、时长及 v4 元数据',
    richFlow.writesBeforeReload.saves >= 1 &&
    richFlow.writesBeforeReload.raw.includes('wuthering_axis_draft_v1') &&
    richFlow.writesBeforeReload.raw.includes('wuthering_axis_team_axes_v1') &&
    richFlow.writesBeforeReload.draftStep.hint === '悬浮窗提示A' &&
    richFlow.writesBeforeReload.draftStep.paramsHint === '悬浮窗提示A' &&
    richFlow.writesBeforeReload.draftStep.input === undefined &&
    richFlow.writesBeforeReload.draftStep.paramsDuration === 2.3 &&
    richFlow.writesBeforeReload.draftStep.anchor === 'burst' &&
    richFlow.writesBeforeReload.draftStep.condition === 'ready' &&
    richFlow.writesBeforeReload.draftStep.setVar.value === 1 &&
    richFlow.writesBeforeReload.draftMeta.loopCount === 2 &&
    richFlow.writesBeforeReload.draftMeta.loop === true &&
    richFlow.writesBeforeReload.draftMeta.variables.phase === 1 &&
    richFlow.writesBeforeReload.draftMeta.conditions[0].name === 'ready' &&
    richFlow.writesBeforeReload.storedStep.paramsHint === '悬浮窗提示A' &&
    richFlow.writesBeforeReload.storedStep.paramsDuration === 2.3,
    JSON.stringify(richFlow.writesBeforeReload));

  await reloadPage();
  await installHelpers(SAMPLE);
  const richReload = await run(`(async () => {
    await new Promise(r => setTimeout(r, 120));
    const raw = Timeline.getLoopSteps()[7];
    const norm = AppAxisIO.currentAxisData().loopSteps[7];
    const meta = App.getAxisMeta();
    const beforeClick = {
      cursor: Timeline.cursorIndex('loop'),
      layout: document.querySelector('.page-editor').dataset.layout,
      startup: Timeline.getStartupSteps().length, loop: Timeline.getLoopSteps().length
    };
    document.querySelector('[data-editor-panel="details"]').click();
    await new Promise(r => setTimeout(r, 160));
    window.__d2ClickStep(7, false);
    await new Promise(r => setTimeout(r, 80));
    const ui = {
      hint: document.getElementById('step-hint') && document.getElementById('step-hint').value,
      keyInput: document.getElementById('step-input') && document.getElementById('step-input').value,
      seconds: document.getElementById('step-seconds') && document.getElementById('step-seconds').value,
      seKey: document.querySelector('.se-key') && document.querySelector('.se-key').textContent
    };
    // 搜索批注文字：验证重载后的提示可被跨段数据搜索命中
    window.__d2ResetWrites();
    const box = document.getElementById('timeline-container');
    const input = document.getElementById('ae-step-search');
    input.focus();
    input.value = '悬浮窗提示';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    await new Promise(r => setTimeout(r, 70));
    const searchCount = document.getElementById('ae-step-search-count').textContent;
    window.__d2Key(input, 'Enter');
    await new Promise(r => setTimeout(r, 80));
    const hit = box.querySelector('.tl-step.search-hit');
    const search = {
      count: searchCount,
      hit: hit ? hit.dataset.segment + ':' + hit.dataset.index : null,
      cursor: Timeline.cursorIndex('loop')
    };
    window.__d2Key(input, 'Escape');
    await new Promise(r => setTimeout(r, 450));
    const writes = window.__d2Writes();
    return {
      beforeClick, raw, norm, meta, ui, search, writes
    };
  })()`);
  check('重载后保持工作区双段、清除旧指针，实际加载的 v4 提示/键位/时长/锚点/条件/变量正确',
    richReload.beforeClick.layout === 'studio' && richReload.beforeClick.startup === 4 &&
    richReload.beforeClick.loop === 10 && richReload.beforeClick.cursor === -1 &&
    richReload.norm.input === 'KeyE' && richReload.norm.hint === '悬浮窗提示A' &&
    richReload.norm.duration === 2.3 && richReload.norm.anchor === 'burst' &&
    richReload.norm.condition === 'ready' && richReload.norm.setVar.name === 'phase' &&
    richReload.norm.setVar.value === 1 && richReload.raw.params.hint === '悬浮窗提示A' &&
    richReload.raw.params.duration === 2.3 && richReload.raw.params.input === undefined &&
    richReload.raw.hint === '悬浮窗提示A' &&
    richReload.meta.loopCount === 2 && richReload.meta.loop === true &&
    richReload.meta.variables.phase === 1 && richReload.meta.variables.ready === false &&
    richReload.meta.conditions.length === 1 && richReload.meta.conditions[0].name === 'ready',
    JSON.stringify({ pre: richReload.beforeClick, norm: richReload.norm, raw: richReload.raw,
      meta: richReload.meta }));
  check('重载后详情显示提示、默认键 E 与 2.3s，搜索能命中提示且不写轴',
    richReload.ui.hint === '悬浮窗提示A' && richReload.ui.keyInput === 'E' &&
    richReload.ui.seconds === '2.3' && richReload.ui.seKey === 'E' &&
    richReload.search.count === '1 处' && richReload.search.hit === 'loop:7' &&
    richReload.search.cursor === 7 && richReload.writes.saves.length === 0 &&
    richReload.writes.raw.length === 0,
    JSON.stringify({ ui: richReload.ui, search: richReload.search, writes: richReload.writes }));

  /* ---------- 7. 布局切换 / 经典布局与两种尺寸截图 ---------- */

  console.log('\n布局切换与两种尺寸可达性');
  await seedAndReload(SAMPLE);
  const layoutFlow = await run(`(async () => {
    const wait = ms => new Promise(r => setTimeout(r, ms));
    const axisOnly = () => JSON.stringify({
      startup: Timeline.getStartupSteps(), loop: Timeline.getLoopSteps(),
      canUndo: Timeline.canUndo(), canRedo: Timeline.canRedo()
    });
    const axisBefore = axisOnly();
    const box = document.getElementById('timeline-container');
    const input = document.getElementById('ae-step-search');
    input.focus(); input.value = '共鸣技能';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    window.__d2ClickStep(7, true);
    await wait(80);
    const modes = {};
    for (const mode of ['flat', 'time', 'lanes']) {
      document.querySelector('#mode-toggle [data-mode="' + mode + '"]').click();
      await wait(120);
      modes[mode] = {
        view: Timeline.getViewMode(),
        steps: box.querySelectorAll('.tl-step').length,
        barOn: document.getElementById('ae-selection-bar').classList.contains('on')
      };
    }
    document.querySelector('[data-editor-layout="classic"]').click();
    await wait(180);
    const classicLayout = document.querySelector('.page-editor').dataset.layout;
    const classicMode = Timeline.getViewMode();
    const classicView = box.querySelectorAll('.tl-step').length;
    AppAxisEditor.open();
    await wait(220);
    const workspaceReturn = {
      layout: document.querySelector('.page-editor').dataset.layout,
      oldPanel: !!document.getElementById('axis-editor-overlay'),
      view: Timeline.getViewMode()
    };
    document.querySelector('#mode-toggle [data-mode="flat"]').click();
    await wait(180);
    input.focus();
    input.value = '共鸣技能';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    await wait(120);
    const workspaceSearch = {
      count: document.getElementById('ae-step-search-count').textContent,
      hits: document.querySelectorAll('#timeline-container .tl-step.search-hit').length,
      bothSegments: !!document.querySelector('#timeline-container .tl-step[data-segment="startup"].search-hit') &&
        !!document.querySelector('#timeline-container .tl-step[data-segment="loop"].search-hit')
    };
    window.__d2Key(input, 'Enter');
    await wait(120);
    const workspaceLocate = {
      hit: document.querySelector('#timeline-container .tl-step.search-current') &&
        document.querySelector('#timeline-container .tl-step.search-current').dataset.segment + ':' +
        document.querySelector('#timeline-container .tl-step.search-current').dataset.index,
      active: Timeline.getActive(), cs: Timeline.cursorIndex('startup')
    };
    window.__d2Key(input, 'Escape');
    await wait(80);
    const workspaceCleared = input.value === '' &&
      document.querySelectorAll('#timeline-container .search-hit').length === 0;
    window.__d2Seg('loop');
    await wait(100);
    document.getElementById('ae-sel-clear').click();
    document.querySelector('#mode-toggle [data-mode="lanes"]').click();
    await wait(180);
    return {
      modes, classicLayout, classicMode, classicView, workspaceReturn, workspaceSearch, workspaceLocate, workspaceCleared,
      axisSame: axisOnly() === axisBefore, before: axisBefore,
      backStudio: document.querySelector('.page-editor').dataset.layout,
      writes: window.__d2Writes()
    };
  })()`);
  check('扁平 / 时间轴 / 分轨切换与经典布局往返保留双段、选区和搜索，不写轴',
    layoutFlow.modes.flat.view === 'flat' && layoutFlow.modes.flat.steps === 14 &&
    layoutFlow.modes.time.view === 'time' && layoutFlow.modes.time.steps === 14 &&
    layoutFlow.modes.lanes.view === 'lanes' && layoutFlow.modes.lanes.steps === 10 &&
    layoutFlow.modes.flat.barOn && layoutFlow.modes.time.barOn && layoutFlow.modes.lanes.barOn &&
    layoutFlow.classicLayout === 'classic' && layoutFlow.classicMode === 'flat' &&
    layoutFlow.classicView === 14 &&
    layoutFlow.workspaceReturn.layout === 'studio' && layoutFlow.workspaceReturn.oldPanel === false &&
    layoutFlow.workspaceReturn.view === 'lanes' && layoutFlow.backStudio === 'studio' &&
    layoutFlow.writes.saves.length === 0 && layoutFlow.writes.raw.length === 0 &&
    layoutFlow.axisSame, JSON.stringify({
      modes: layoutFlow.modes, classic: layoutFlow.classicLayout, writes: layoutFlow.writes,
      axisSame: layoutFlow.axisSame
    }));
  check('经典「编辑轴」直达工作区后搜索两段命中、回车切段定位、Esc 清空且不写轴',
    layoutFlow.workspaceSearch.count === '4 处' && layoutFlow.workspaceSearch.hits === 4 &&
    layoutFlow.workspaceSearch.bothSegments &&
    layoutFlow.workspaceLocate.hit === 'startup:1' && layoutFlow.workspaceLocate.active === 'startup' &&
    layoutFlow.workspaceLocate.cs === 1 && layoutFlow.workspaceCleared,
    JSON.stringify({ search: layoutFlow.workspaceSearch, locate: layoutFlow.workspaceLocate,
      cleared: layoutFlow.workspaceCleared }));

  const extras = await run(`(() => {
    const axis = structuredClone(window.__d2Orig);
    axis.loopSteps[7].params = { inputs: ['KeyT', 'KeyY'], hint: '保留提示', duration: 1.8 };
    Timeline.load(axis);
    window.__d2ClickStep(7);
    const step = () => Timeline.getSteps()[7];
    document.querySelector('#panel-step [data-remove-input="1"]').click();
    const removed = step().input === 'KeyT' && step().params.input === 'KeyT' &&
      !step().inputs && !step().params.inputs && step().params.hint === '保留提示';
    const undone = Timeline.undo() && step().params.inputs?.join() === 'KeyT,KeyY' && !Timeline.canUndo();
    const heavy = structuredClone(window.__d2Orig);
    heavy.loopSteps[7].action = 'heavy';
    heavy.loopSteps[7].params = { holdMs: 650, hint: '蓄力' };
    Timeline.load(heavy);
    window.__d2ClickStep(7);
    const setHold = value => {
      const el = document.getElementById('step-hold-ms');
      el.value = value;
      el.dispatchEvent(new Event('change', { bubbles: true }));
    };
    setHold('800');
    const changed = step().holdMs === 800 && step().params.holdMs === 800;
    setHold('0');
    const restored = !step().holdMs && !step().params.holdMs && step().params.hint === '蓄力' &&
      Timeline.undo() && step().params.holdMs === 800;
    Timeline.load(structuredClone(window.__d2Orig));
    return { removed, undone, changed, restored };
  })()`);
  check('仅保存在 v4 params.inputs 的容错键可删除并一步撤销',
    extras.removed && extras.undone, JSON.stringify(extras));
  check('重击长按阈值同步 v4 参数，恢复全局值和撤销时保留提示',
    extras.changed && extras.restored, JSON.stringify(extras));

  // 两种尺寸: 批量工具条、搜索、菜单可点击并保存 d2- 截图
  const shotDir = process.env.D2_SCREENSHOT_DIR;
  if (shotDir) {
    fs.mkdirSync(shotDir, { recursive: true });
    // 等待前一项测试的状态提示退场，避免干扰批量操作截图。
    await waitFor("!document.querySelector('#status-toast.show')", 5000);
  }
  for (const [width, height] of [[1180, 760], [820, 560]]) {
    await resizeEditor(width, height);
    await sleep(380);
    const sizeFlow = await run(`(async () => {
      const wait = ms => new Promise(r => setTimeout(r, ms));
      window.__d2Seg('loop');
      await wait(100);
      window.__d2ClickStep(7, true);
      window.__d2ClickStep(1, true);
      const input = document.getElementById('ae-step-search');
      input.focus();
      input.value = '共鸣技能';
      input.dispatchEvent(new Event('input', { bubbles: true }));
      await wait(120);
      const hitTest = el => {
        const r = el.getBoundingClientRect();
        if (!r.width || !r.height) return false;
        if (r.left < 0 || r.top < 0 || r.right > innerWidth || r.bottom > innerHeight) return false;
        const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
        return !!hit && (hit === el || el.contains(hit) || hit.contains(el));
      };
      const barButtons = ['ae-sel-delete', 'ae-sel-copy', 'ae-sel-move', 'ae-sel-split', 'ae-sel-clear']
        .map(id => document.getElementById(id));
      const bar = document.getElementById('ae-selection-bar');
      const searchInput = document.getElementById('ae-step-search');
      const searchCount = document.getElementById('ae-step-search-count');
      const box = document.getElementById('timeline-container');
      const cells = [...box.querySelectorAll('.lane-avatar, .lane-step')];
      const layout = {
        allLanes: cells.length === 13 && cells.every(hitTest) &&
          box.scrollHeight <= box.clientHeight + 1 && box.scrollWidth <= box.clientWidth + 1,
        selectionBar: bar.classList.contains('on') && barButtons.every(hitTest),
        search: hitTest(searchInput) && input.value === '共鸣技能' &&
          searchCount.textContent === '4 处' && searchCount.getBoundingClientRect().width > 0,
        barCount: document.getElementById('ae-sel-count').textContent,
        hitCount: document.querySelectorAll('.tl-step.search-hit').length,
        viewport: [innerWidth, innerHeight]
      };
      const menuInfo = () => {
        const menu = document.querySelector('.ae-step-menu');
        if (!menu) return null;
        const buttons = Array.from(menu.querySelectorAll('button[data-act]'));
        const r = menu.getBoundingClientRect();
        return {
          on: menu.classList.contains('on'),
          hit: buttons.every(hitTest),
          inside: r.left >= 0 && r.top >= 0 && r.right <= innerWidth && r.bottom <= innerHeight,
          acts: buttons.map(b => b.dataset.act)
        };
      };
      window.__d2SizeInfo = { layout, menuInfo, hitTest };
      return layout;
    })()`);
    check(width + '×' + height + ' 批量工具条与搜索可见可点，搜索命中统计 4 处',
      sizeFlow.selectionBar && sizeFlow.search && sizeFlow.barCount === '已选 2 步' &&
      sizeFlow.hitCount >= 2 && sizeFlow.viewport.join() === width + ',' + height,
      JSON.stringify(sizeFlow));
    check(width + '×' + height + ' 多选与搜索并用时三人十步同屏且可点击',
      sizeFlow.allLanes, JSON.stringify(sizeFlow));
    if (shotDir) {
      const png = (await win.webContents.capturePage()).toPNG();
      fs.writeFileSync(path.join(shotDir, 'd2-advanced-' + width + '.png'), png);
    }
    const menuFlow = await run(`(async () => {
      const wait = ms => new Promise(r => setTimeout(r, ms));
      // 退出搜索会清空选区，只比较操作前后两段完整的步骤内容。
      const axisData = () => JSON.stringify([Timeline.getStartupSteps(), Timeline.getLoopSteps()]);
      const beforeMenu = axisData();
      // 单选步骤右键仍为原单击菜单（多选集合右键会切到批量菜单，由专项测试覆盖）
      Timeline.setSelection([{ segment: 'loop', index: 7 }]);
      const step = () => document.querySelector('.lane-step[data-index="7"]');
      const r = step().getBoundingClientRect();
      step().dispatchEvent(new MouseEvent('contextmenu', {
        bubbles: true, cancelable: true, clientX: r.left + r.width / 2, clientY: r.top + r.height / 2
      }));
      await wait(100);
      const info = window.__d2SizeInfo.menuInfo();
      const menu = document.querySelector('.ae-step-menu');
      window.__d2ResetWrites();
      const durationBtn = menu && menu.querySelector('[data-act="duration"]');
      if (durationBtn) durationBtn.click();
      await wait(110);
      const dialogOpen = document.getElementById('modal-ui-dialog').classList.contains('on');
      document.getElementById('ui-dialog-cancel').click();
      await wait(80);
      const clearBtn = document.getElementById('ae-sel-clear');
      const cr = clearBtn.getBoundingClientRect();
      const hit = document.elementFromPoint(cr.left + cr.width / 2, cr.top + cr.height / 2);
      if (hit) hit.click();
      await wait(60);
      const input = document.getElementById('ae-step-search');
      input.focus();
      window.__d2Key(input, 'Escape');
      await wait(450);
      return {
        info, dialogOpen,
        barOff: !document.getElementById('ae-selection-bar').classList.contains('on'),
        cleared: Timeline.getSelection().length === 0 && input.value === '',
        same: axisData() === beforeMenu &&
          Timeline.getLoopSteps().length === 10 && Timeline.getStartupSteps().length === 4,
        writes: window.__d2Writes()
      };
    })()`);
    check(width + '×' + height + ' 右键菜单（含椿共鸣技能更换图标）可见可点，点击耗时打开弹窗且不改轴、无草稿写入',
      menuFlow.info && menuFlow.info.on && menuFlow.info.hit && menuFlow.info.inside &&
      menuFlow.info.acts.join() === 'variant,split,duration,hint,delete' &&
      menuFlow.dialogOpen && menuFlow.barOff && menuFlow.cleared && menuFlow.same &&
      menuFlow.writes.saves.length === 0 && menuFlow.writes.raw.length === 0,
      JSON.stringify(menuFlow));
    if (shotDir) {
      // 重新打开菜单截图，随后用 Esc 关闭
      await run(`(async () => {
        const wait = ms => new Promise(r => setTimeout(r, ms));
        window.__d2ClickStep(7, true);
        window.__d2ClickStep(1, true);
        const input = document.getElementById('ae-step-search');
        input.value = '共鸣技能';
        input.dispatchEvent(new Event('input', { bubbles: true }));
        await wait(80);
        input.blur();
        const step = document.querySelector('.lane-step[data-index="7"]');
        const r = step.getBoundingClientRect();
        step.dispatchEvent(new MouseEvent('contextmenu', {
          bubbles: true, cancelable: true, clientX: r.left + r.width / 2, clientY: r.top + r.height / 2
        }));
        await wait(120);
        return true;
      })()`);
      const menuPng = (await win.webContents.capturePage()).toPNG();
      fs.writeFileSync(path.join(shotDir, 'd2-menu-' + width + '.png'), menuPng);
      await run(`(() => {
        window.__d2Key(document.body, 'Escape');
        document.getElementById('ae-sel-clear').click();
        const input = document.getElementById('ae-step-search');
        input.focus();
        window.__d2Key(input, 'Escape');
        return true;
      })()`);
      await sleep(120);
    }
  }
  await resizeEditor(1180, 760);
  await sleep(200);
  await checkTimeView();
  await checkStepIconReplace();

  check('运行期间无未处理的页面错误', pageErrors.length === 0, pageErrors.join(' | '));

  console.log('\n' + '-'.repeat(56));
  console.log(`D2 高级编辑集成测试: ${pass + fail} 项 · 通过 ${pass} · 失败 ${fail}`);
  console.log('临时目录: ' + TMP);
  console.log('-'.repeat(56));
  app.exit(fail ? 1 : 0);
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
  })
  .then(() => {
    clearTimeout(watchdog);
    app.exit(fail ? 1 : 0);
  });
