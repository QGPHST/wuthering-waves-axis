/* ============================================================
 * Electron 集成测试 · 1.1.0 CSP-7 编辑器手柄键帽提示与录制 UI 辅助
 *
 * 使用合成队伍 / 合成轴 / 临时 userData，不读取任何真实存档或角色包样例。
 * 覆盖:
 *   - 无手柄配置 / 服务不可用 / 浏览器模式 DOM 完全不变
 *   - Xbox / PS 图例、四视图（扁平 / 时间轴 / 分轨 / 按键谱）键帽位置、
 *     原始键鼠键帽隐藏与无提示步骤保留原样、组合键 / 长按 / 自定义原键位
 *   - 图例与绑定原地刷新：节点复用、滚动 / 选区 / 撤销栈 / 草稿 / IPC 零副作用
 *   - 技能栏 / 步骤详情独立渲染 API
 *   - 200 步长轴四视图虚拟挂载末步、换位、Ctrl 多选、右键批量调时与撤销、
 *     框选、拖动调时与撤销、刷新保持虚拟挂载与滚动
 *   - 820×560 / 1180×760 组合键与长按截图（CSP7_SCREENSHOT_DIR）
 *
 * 运行: electron tests/e2e/gamepad-editor.test.js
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
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'wwaxis-csp7-e2e-'));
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

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

/* ---------- 合成数据 ---------- */

const TEAM = ['zani', 'sanhua', 'shorekeeper'];
const DEFAULT_BINDINGS = {
  normal: 'west', heavy: 'west', resonance: 'north', ultimate: 'rt',
  echo: 'lb+west', dodge: 'rb', jump: 'south',
  switch: ['up', 'right', 'down'], assist: '', note: ''
};

const skill = (charId, action, extra) => Object.assign({ type: 'skill', charId, action }, extra || {});
const swap = (to, extra) => Object.assign({ type: 'switch', to }, extra || {});
const note = (text, extra) => Object.assign({ type: 'note', text }, extra || {});

function shortAxis() {
  return {
    loop: true,
    loopCount: 2,
    variables: {},
    conditions: [],
    settings: {},
    startupSteps: [skill('zani', 'normal', { duration: 0.5 })],
    loopSteps: [
      swap('shorekeeper', { duration: 0.5 }),                       // 0 → slot3: down
      skill('shorekeeper', 'echo', { duration: 0.9 }),              // 1 → lb+west 组合键
      skill('shorekeeper', 'heavy', { duration: 0.8 }),             // 2 → west 长按
      skill('zani', 'normal', { variant: 'heavy-finale', duration: 0.6 }), // 3 → 基础动作 normal
      swap('sanhua', { duration: 0.5 }),                            // 4 → slot2: right
      skill('sanhua', 'resonance', { duration: 1.1 }),              // 5 → north
      skill('sanhua', 'resonance', { input: 'KeyT', duration: 1.0 }), // 6 → north + 自定义原键位 T
      note('等待', { duration: 1.4 }),                              // 7 → note 默认空绑定：无提示
      skill('sanhua', 'assist', { duration: 0.8 }),                 // 8 → assist 无提示
      skill('sanhua', 'ultimate', { duration: 1.8 }),               // 9 → rt
      note('自动等待', { advance: 'auto', duration: 1.0 })          // 10 → 自动推进永远无提示
    ]
  };
}

const SHORT = shortAxis();

const EXPECTED_CURRENT = {
  startup: { 0: { binding: 'west', hold: false, chord: false } },
  loop: {
    0: { binding: 'down', hold: false, chord: false },
    1: { binding: 'lb+west', hold: false, chord: true },
    2: { binding: 'west', hold: true, chord: false },
    3: { binding: 'west', hold: false, chord: false },
    4: { binding: 'right', hold: false, chord: false },
    5: { binding: 'north', hold: false, chord: false },
    6: { binding: 'north', hold: false, chord: false, raw: 'T' },
    7: null,
    8: null,
    9: { binding: 'rt', hold: false, chord: false },
    10: null
  }
};

function longAxis() {
  const actions = ['normal', 'resonance', 'echo', 'dodge', 'ultimate'];
  const chars = ['zani', 'sanhua', 'shorekeeper'];
  const steps = [];
  for (let i = 0; i < 197; i += 1) {
    // 每 5 步切换一次角色，让按键谱分组不超过 40 步以启用虚拟挂载
    steps.push(skill(chars[Math.floor(i / 5) % chars.length], actions[i % actions.length], { duration: 0.8 }));
  }
  steps.push(swap('shorekeeper', { duration: 0.5 }));
  steps.push(skill('zani', 'heavy', { duration: 0.8 }));
  steps.push(skill('zani', 'echo', { duration: 0.8 }));
  return steps;
}

const LONG_STEPS = longAxis();

function showcaseAxis() {
  return {
    loop: true, loopCount: 0, variables: {}, conditions: [], settings: {},
    startupSteps: [],
    loopSteps: [
      skill('zani', 'echo', { duration: 1.2 }),
      skill('zani', 'heavy', { duration: 1.0 }),
      skill('zani', 'normal', { duration: 0.6 }),
      swap('sanhua', { duration: 0.5 }),
      skill('sanhua', 'resonance', { duration: 1.1 })
    ]
  };
}

const SHOWCASE = showcaseAxis();

/* ---------- 可控桌面桥替身（只含合成数据，不连接真实手柄服务） ---------- */

const PRELOAD_SOURCE = `
const clone = value => JSON.parse(JSON.stringify(value));
const defaults = {
  source: 'keyboard', legend: 'auto', device: 'auto',
  press: 0.3, release: 0.15, chordMs: 80,
  bindings: ${JSON.stringify(DEFAULT_BINDINGS)}
};
const state = {
  calls: [], packs: [], visible: false,
  gamepad: {
    available: true, browser: false, reason: '',
    settings: clone(defaults),
    devices: [{ sessionId: 'pad-xbox', name: 'Synthetic Xbox Pad', family: 'xbox' }],
    selectedId: 'pad-xbox',
    playing: false, recording: false, disconnected: false, testing: false, pressed: []
  },
  subscribers: []
};
window.__c7Desktop = {
  calls: state.calls,
  getGamepadCalls: () => state.calls.filter(c => c[0].startsWith('gamepad.')).map(c => c[0]),
  setGamepadState(next) {
    state.gamepad = clone(next);
    return true;
  },
  patchSettings(patch) {
    state.gamepad.settings = Object.assign({}, state.gamepad.settings, patch);
    return true;
  },
  notify() {
    const snapshot = clone(state.gamepad);
    state.subscribers.slice().forEach(fn => { try { fn(snapshot); } catch (err) { /* ignore */ } });
    return true;
  },
  resetCalls() { state.calls.length = 0; return true; }
};
window.wwDesktop = {
  updateAxis(axis) {
    state.calls.push(['updateAxis', clone(axis)]);
    return true;
  },
  showOverlay(axis) {
    state.visible = true;
    state.calls.push(['showOverlay', clone(axis)]);
    return Promise.resolve(true);
  },
  hideOverlay() {
    state.visible = false;
    state.calls.push(['hideOverlay']);
    return Promise.resolve(true);
  },
  getOverlayStatus() {
    state.calls.push(['getOverlayStatus']);
    return Promise.resolve({ visible: state.visible, editing: false });
  },
  getRecordStatus() { return Promise.resolve({ recording: false }); },
  onRecordDone() {},
  packs: {
    list() { state.calls.push(['packsList']); return Promise.resolve({ ok: true, packs: state.packs }); },
    import() { return Promise.resolve({ ok: false, canceled: true }); },
    openFolder() { return Promise.resolve({ ok: false }); }
  },
  gamepad: {
    getState() { state.calls.push(['gamepad.getState']); return Promise.resolve(clone(state.gamepad)); },
    save(patch) {
      state.calls.push(['gamepad.save', clone(patch)]);
      state.gamepad.settings = Object.assign({}, state.gamepad.settings, patch || {});
      return Promise.resolve({ ok: true, state: clone(state.gamepad) });
    },
    selectDevice(id) {
      state.calls.push(['gamepad.selectDevice', id]);
      state.gamepad.selectedId = id;
      return Promise.resolve({ ok: true, state: clone(state.gamepad) });
    },
    startTest() { state.calls.push(['gamepad.startTest']); return Promise.resolve({ ok: false, error: 'synthetic' }); },
    stopTest() { state.calls.push(['gamepad.stopTest']); return Promise.resolve(true); },
    closePanel() { state.calls.push(['gamepad.closePanel']); return Promise.resolve(true); },
    subscribe(fn) {
      state.subscribers.push(fn);
      return () => { const i = state.subscribers.indexOf(fn); if (i >= 0) state.subscribers.splice(i, 1); };
    }
  }
};
`;
const preloadPath = path.join(TMP, 'csp7-preload.js');
fs.writeFileSync(preloadPath, PRELOAD_SOURCE, 'utf8');

/* ---------- 页面工具注入 ---------- */

const HELPER_SOURCE = `
(() => {
  window.__c7Wait = ms => new Promise(resolve => setTimeout(resolve, ms));
  window.__c7Writes = { saves: 0, raw: 0 };
  const origSave = Storage.saveDraft;
  Storage.saveDraft = function (data) {
    window.__c7Writes.saves += 1;
    return origSave.call(this, data);
  };
  const proto = Object.getPrototypeOf(localStorage);
  const origSet = proto.setItem;
  proto.setItem = function (key, value) {
    if (key !== 'wwaxis_editor_layout') window.__c7Writes.raw += 1;
    return origSet.call(this, key, value);
  };
  window.__c7Changes = 0;
  Timeline.onChange(ev => { if (!ev || !ev.viewOnly) window.__c7Changes += 1; });

  const rectObj = r => ({ l: r.left, t: r.top, r: r.right, b: r.bottom, w: r.width, h: r.height });
  const overlap = (a, b) => Math.max(0, Math.min(a.r, b.r) - Math.max(a.l, b.l)) *
    Math.max(0, Math.min(a.b, b.b) - Math.max(a.t, b.t));

  window.__c7 = {
    view(mode) {
      const b = document.querySelector('.mode-btn[data-mode="' + mode + '"]');
      if (b) b.click();
      else Timeline.setViewMode(mode);
      return Timeline.getViewMode();
    },
    seg(seg) {
      const b = document.querySelector('.seg-btn[data-segment="' + seg + '"]');
      if (b) b.click();
      else Timeline.setActive(seg);
      return Timeline.getActive();
    },
    snap() {
      return JSON.stringify({
        startup: Timeline.getStartupSteps(),
        loop: Timeline.getLoopSteps(),
        active: Timeline.getActive(),
        view: Timeline.getViewMode(),
        sel: Timeline.getSelection(),
        canUndo: Timeline.canUndo(),
        canRedo: Timeline.canRedo(),
        revision: Timeline.getRevision()
      });
    },
    writes() { return JSON.parse(JSON.stringify(window.__c7Writes)); },
    resetSpy() {
      window.__c7Writes.saves = 0;
      window.__c7Writes.raw = 0;
      window.__c7Changes = 0;
      window.__c7Desktop.resetCalls();
      return true;
    },
    calls() { return JSON.parse(JSON.stringify(window.__c7Desktop.calls)); },
    gamepadSaveCalls() {
      return window.__c7Desktop.calls.filter(c => c[0] === 'gamepad.save').length;
    },
    counts() {
      const box = document.getElementById('timeline-container');
      return {
        cards: box.querySelectorAll('.tl-step[data-segment][data-index]').length,
        hints: box.querySelectorAll('.gp-step-hint').length,
        decorated: box.querySelectorAll('.gp-step-decorated').length,
        mounted: [...box.querySelectorAll('.tl-step[data-segment][data-index]')]
          .map(el => el.dataset.segment + ':' + el.dataset.index).sort()
      };
    },
    scroll() {
      const box = document.getElementById('timeline-container');
      return { left: box.scrollLeft, top: box.scrollTop };
    },
    setScroll(left, top) {
      const box = document.getElementById('timeline-container');
      box.scrollLeft = left;
      if (top != null) box.scrollTop = top;
      return true;
    },
    scrollEnd() {
      const box = document.getElementById('timeline-container');
      box.scrollLeft = box.scrollWidth;
      box.scrollTop = box.scrollHeight;
      return { left: box.scrollLeft, top: box.scrollTop, sw: box.scrollWidth, sh: box.scrollHeight };
    },
    cardsRefs() {
      window.__c7Refs = [...document.querySelectorAll('.tl-step[data-segment][data-index]')];
      return window.__c7Refs.length;
    },
    sameRefs() {
      const now = [...document.querySelectorAll('.tl-step[data-segment][data-index]')];
      return now.length === window.__c7Refs.length && now.every((el, i) => el === window.__c7Refs[i]);
    },
    hints() {
      const box = document.getElementById('timeline-container');
      const boxRect = box.getBoundingClientRect();
      const out = [];
      document.querySelectorAll('.tl-step[data-segment][data-index]').forEach(card => {
        const hint = card.querySelector('.gp-step-hint');
        const glyph = hint ? hint.querySelector('.gp-glyph') : null;
        const raw = hint ? hint.querySelector('.gp-editor-raw') : null;
        const hintRect = hint ? rectObj(hint.getBoundingClientRect()) : null;
        const cardRect = rectObj(card.getBoundingClientRect());
        const locals = [...card.querySelectorAll('.step-keycap,.time-keycap,.keys-keycap,.keys-keycaps,.keys-or,.lane-key,.lane-number')];
        const textRects = [...card.querySelectorAll('.step-label,.step-dur,.time-action,.time-char,.keys-action')]
          .map(el => ({ cls: el.className, rect: rectObj(el.getBoundingClientRect()) }))
          .filter(item => item.rect.w > 0 && item.rect.h > 0);
        const view = typeof GamepadEditor !== 'undefined' ? GamepadEditor.viewOf(card) : '';
        out.push({
          segment: card.dataset.segment,
          index: Number(card.dataset.index),
          view,
          decorated: card.classList.contains('gp-step-decorated'),
          hasHint: !!hint,
          family: hint ? hint.dataset.gpFamily : '',
          binding: hint ? hint.dataset.gpBinding : '',
          hold: hint ? hint.dataset.gpHold : '',
          title: hint ? hint.title : '',
          tip: hint ? hint.getAttribute('data-tip') : '',
          aria: hint ? hint.getAttribute('aria-label') : '',
          glyphAria: glyph ? glyph.getAttribute('aria-label') : '',
          glyphClass: glyph ? (glyph.getAttribute('class') || '') : '',
          glyphBinding: glyph ? (glyph.getAttribute('data-binding') || '') : '',
          glyphWidth: glyph ? glyph.getBoundingClientRect().width : 0,
          raw: raw ? raw.textContent : '',
          rawTitle: raw ? raw.title : '',
          hintRect,
          cardRect,
          insideCard: !!hintRect && hintRect.l >= cardRect.l - 3 && hintRect.r <= cardRect.r + 3 &&
            hintRect.t >= cardRect.t - 3 && hintRect.b <= cardRect.b + 3,
          boxRect: rectObj(boxRect),
          inViewport: !!hintRect && hintRect.l >= boxRect.left - 2 && hintRect.r <= boxRect.right + 2 &&
            hintRect.t >= boxRect.top - 2 && hintRect.b <= boxRect.bottom + 2,
          localCount: locals.length,
          localHidden: locals.length ? locals.every(el => getComputedStyle(el).display === 'none') : null,
          localVisible: locals.length ? locals.some(el => getComputedStyle(el).display !== 'none') : null,
          textOverlaps: hintRect ? textRects
            .map(item => ({ cls: item.cls, area: overlap(hintRect, item.rect) }))
            .filter(item => item.area > 1) : []
        });
      });
      return out;
    },
    loadLong() {
      Timeline.setViewMode('flat');
      Timeline.load({ startupSteps: [], loopSteps: ${JSON.stringify(LONG_STEPS)} }, { active: 'loop' });
      Timeline.clearSelection();
      const box = document.getElementById('timeline-container');
      box.scrollLeft = 0;
      box.scrollTop = 0;
      if (typeof GamepadEditor !== 'undefined') GamepadEditor.applyAll();
      return Timeline.getLoopSteps().length;
    },
    loadShowcase() {
      Timeline.setViewMode('flat');
      Timeline.load(${JSON.stringify(SHOWCASE)}, { active: 'loop' });
      Timeline.clearSelection();
      const box = document.getElementById('timeline-container');
      box.scrollLeft = 0;
      box.scrollTop = 0;
      if (typeof GamepadEditor !== 'undefined') GamepadEditor.applyAll();
      return Timeline.getLoopSteps().length;
    },
    stepCenter(index, segment) {
      const seg = segment || 'loop';
      const card = document.querySelector('.tl-step[data-segment="' + seg + '"][data-index="' + index + '"]');
      if (!card) return null;
      const face = card.querySelector('.lane-face,.lane-image,.lane-skill') || card;
      const r = face.getBoundingClientRect();
      return { x: r.left + r.width / 2, y: r.top + r.height / 2, rect: rectObj(card.getBoundingClientRect()) };
    },
    lastHint() {
      return window.__c7.hints().find(h => h.segment === 'loop' && h.index === 199) || null;
    },
    menuState() {
      const menu = document.querySelector('.ae-step-menu');
      const dialog = document.getElementById('modal-ui-dialog');
      return {
        open: !!(menu && menu.classList.contains('on')),
        acts: menu ? [...menu.querySelectorAll('button[data-act]')].map(b => b.dataset.act) : [],
        head: menu ? (menu.querySelector('.ae-step-menu-head') || { textContent: '' }).textContent.trim() : '',
        dialog: !!(dialog && dialog.classList.contains('on')),
        dialogTitle: document.getElementById('ui-dialog-title')?.textContent || '',
        dialogInput: document.getElementById('ui-dialog-input')?.value ?? null
      };
    },
    setDialogValue(value) {
      const input = document.getElementById('ui-dialog-input');
      if (!input) return false;
      input.value = value;
      input.dispatchEvent(new Event('input', { bubbles: true }));
      return true;
    },
    okDialog() {
      const btn = document.getElementById('ui-dialog-ok');
      if (btn) btn.click();
      return !!btn;
    },
    marqueePoints() {
      const box = document.getElementById('timeline-container');
      const br = box.getBoundingClientRect();
      const cards = [...box.querySelectorAll('.lane-step[data-segment="loop"]')]
        .map(el => ({ el, idx: Number(el.dataset.index), r: el.getBoundingClientRect() }))
        .filter(c => c.r.width > 0 && c.r.height > 0 && c.r.right > br.left + 2 && c.r.left < br.right - 2)
        .sort((a, b) => a.idx - b.idx);
      const targets = cards.filter(c => c.idx >= 197);
      if (!targets.length) return null;
      const first = targets[0];
      const last = targets[targets.length - 1];
      const bad = el => !!(el && el.closest && el.closest('.lane-step,.lane-avatar,.lane-time,.tl-summary,.lane-current,.gp-step-hint'));
      let start = null;
      const xs = [];
      for (let x = Math.max(br.left + 4, first.r.left - 64); x <= first.r.left - 4; x += 6) xs.push(x);
      const ys = [];
      for (let y = Math.max(br.top + 34, first.r.top - 12); y <= Math.min(br.bottom - 4, first.r.bottom + 18); y += 6) ys.push(y);
      for (const y of ys) {
        for (const x of xs) {
          const el = document.elementFromPoint(x, y);
          if (!bad(el) && el && el.closest('.lane-track')) { start = { x, y }; break; }
        }
        if (start) break;
      }
      if (!start) return null;
      const end = {
        x: Math.min(br.right - 4, last.r.right + 8),
        y: Math.min(br.bottom - 4, Math.max(first.r.bottom, last.r.bottom) + 6)
      };
      return { start, end, targetIdxs: targets.map(t => t.idx) };
    },
    marqueeInfo() {
      const box = document.querySelector('.lane-marquee-box');
      return {
        box: !!box,
        hits: [...document.querySelectorAll('.lane-step.marquee-hit')].map(el => Number(el.dataset.index)).sort((a, b) => a - b),
        hints: document.querySelectorAll('.lane-step.marquee-hit .gp-step-hint').length,
        active: typeof TimelineLaneMarquee !== 'undefined' && TimelineLaneMarquee.isActive()
      };
    }
  };
  return true;
})()`;

let win = null;
const run = code => win.webContents.executeJavaScript(code);

async function ensureCdp() {
  if (!win.webContents.debugger.isAttached()) {
    win.webContents.debugger.attach('1.3');
  }
}

async function cdp(method, params) {
  await ensureCdp();
  return win.webContents.debugger.sendCommand('Input.' + method, params);
}

async function mouseDown(x, y, modifiers) {
  const m = modifiers || 0;
  await cdp('dispatchMouseEvent', { type: 'mouseMoved', x, y, button: 'left', buttons: 1, modifiers: m, clickCount: 0 });
  await cdp('dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', buttons: 1, modifiers: m, clickCount: 1 });
}

async function mouseMove(x, y, modifiers) {
  const m = modifiers || 0;
  await cdp('dispatchMouseEvent', { type: 'mouseMoved', x, y, button: 'left', buttons: 1, modifiers: m, clickCount: 0 });
}

async function mouseUp(x, y, modifiers) {
  const m = modifiers || 0;
  await cdp('dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', buttons: 0, modifiers: m, clickCount: 1 });
}

async function mouseClick(x, y, modifiers, button) {
  const m = modifiers || 0;
  const btn = button === 'right' ? 'right' : 'left';
  const buttons = btn === 'right' ? 2 : 1;
  await cdp('dispatchMouseEvent', { type: 'mouseMoved', x, y, button: btn, buttons: 0, modifiers: m, clickCount: 0 });
  await cdp('dispatchMouseEvent', { type: 'mousePressed', x, y, button: btn, buttons, modifiers: m, clickCount: 1 });
  await cdp('dispatchMouseEvent', { type: 'mouseReleased', x, y, button: btn, buttons: 0, modifiers: m, clickCount: 1 });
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
    await sleep(80);
  }
  return last;
}

async function resize(width, height) {
  if (win.isMinimized()) win.restore();
  win.setContentSize(width, height);
  const ok = await waitFor(`innerWidth === ${width} && innerHeight === ${height}`, 4000);
  if (!ok) throw new Error('窗口未调整到 ' + width + '×' + height);
  await sleep(220);
}

function activeState(overrides) {
  return Object.assign({
    available: true, browser: false, reason: '',
    settings: {
      source: 'gamepad', legend: 'auto', device: 'auto',
      press: 0.3, release: 0.15, chordMs: 80, bindings: Object.assign({}, DEFAULT_BINDINGS)
    },
    devices: [{ sessionId: 'pad-xbox', name: 'Synthetic Xbox Pad', family: 'xbox' }],
    selectedId: 'pad-xbox',
    playing: false, recording: false, disconnected: false, testing: false, pressed: []
  }, overrides || {});
}

function withBindings(bindings, legend) {
  const state = activeState();
  state.settings.bindings = Object.assign({}, DEFAULT_BINDINGS, bindings);
  if (legend) state.settings.legend = legend;
  return state;
}

async function setGamepadState(state) {
  await run(`window.__c7Desktop.setGamepadState(${JSON.stringify(state)})`);
  return run(`(async () => GamepadEditor.setState(await window.wwDesktop.gamepad.getState()))()`);
}

/* ---------- 四视图审计 ---------- */

function auditView(mode, data) {
  const issues = [];
  const loop = data.filter(d => d.segment === 'loop');
  if (loop.length !== 11) issues.push('loop 卡片数 ' + loop.length + ' != 11');
  const startup = data.filter(d => d.segment === 'startup');
  if ((mode === 'flat' || mode === 'time') && startup.length !== 1) {
    issues.push('startup 卡片数 ' + startup.length + ' != 1');
  }
  const expectedMap = { startup: EXPECTED_CURRENT.startup, loop: EXPECTED_CURRENT.loop };
  for (const card of data) {
    const exp = expectedMap[card.segment] ? expectedMap[card.segment][card.index] : undefined;
    if (exp === undefined) continue;
    const tag = `${mode}:${card.segment}:${card.index}`;
    if (exp === null) {
      if (card.decorated || card.hasHint) issues.push(tag + ' 不应有提示');
      if (card.localCount > 0 && !card.localVisible) issues.push(tag + ' 无提示却隐藏了原键帽');
      continue;
    }
    if (!card.decorated || !card.hasHint) { issues.push(tag + ' 缺少手柄提示'); continue; }
    if (card.family !== 'xbox') issues.push(tag + ' family=' + card.family);
    if (card.binding !== exp.binding) issues.push(tag + ' binding=' + card.binding + ' != ' + exp.binding);
    if (card.hold !== String(exp.hold)) issues.push(tag + ' hold=' + card.hold);
    if (card.glyphBinding !== exp.binding) issues.push(tag + ' glyph-binding=' + card.glyphBinding);
    if (!card.glyphClass.includes('gp-glyph--xbox')) issues.push(tag + ' 非 xbox 图标类');
    if (!!card.glyphClass.match(/gp-glyph--chord/) !== exp.chord) issues.push(tag + ' chord 类不符');
    if (!!card.glyphClass.match(/gp-glyph--hold/) !== exp.hold) issues.push(tag + ' hold 类不符');
    if (!card.glyphAria || !card.title || card.aria !== card.title) issues.push(tag + ' 无障碍标签缺失');
    if (!exp.raw && card.title !== card.glyphAria) issues.push(tag + ' title 与图标标签不一致');
    if (exp.raw) {
      if (card.raw !== exp.raw) issues.push(tag + ' raw=' + card.raw + ' != ' + exp.raw);
      if (!card.rawTitle.includes(exp.raw) || !card.title.includes(exp.raw) || !card.title.includes(card.glyphAria)) {
        issues.push(tag + ' 自定义原键位缺少 title/aria');
      }
    } else if (card.raw) {
      issues.push(tag + ' 默认键位不应显示 raw=' + card.raw);
    }
    if (card.localCount > 0 && !card.localHidden) issues.push(tag + ' 原键盘帽未隐藏');
    if (!card.hintRect || card.hintRect.w <= 0 || card.hintRect.h <= 0 || card.glyphWidth <= 0) {
      issues.push(tag + ' 键帽尺寸为 0');
    }
    if (card.textOverlaps.length) issues.push(tag + ' 与文字重叠 ' + JSON.stringify(card.textOverlaps));
    if (mode === 'lanes' || mode === 'lane') {
      if (!card.inViewport) issues.push(tag + ' 分轨键帽超出容器');
    } else if (!card.insideCard) {
      issues.push(tag + ' 键帽超出卡片 rect=' + JSON.stringify(card.hintRect) + ' card=' + JSON.stringify(card.cardRect));
    }
  }
  return issues;
}

async function auditMode(mode) {
  await run(`window.__c7.view(${JSON.stringify(mode)})`);
  await sleep(200);
  const data = await run('window.__c7.hints()');
  return { mode, data, issues: auditView(mode, data) };
}

/* ---------- 截图 ---------- */

async function capture(name) {
  const dir = process.env.CSP7_SCREENSHOT_DIR;
  const image = await win.webContents.capturePage();
  const size = image.getSize();
  if (!dir) return { saved: false, size };
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, name);
  const png = image.toPNG();
  fs.writeFileSync(file, png);
  return { saved: true, size, file, bytes: png.length };
}

/* ---------- 主流程 ---------- */

async function main() {
  win = new BrowserWindow({
    width: 1180, height: 760, useContentSize: true, frame: false, show: true,
    backgroundColor: '#f4f6fa',
    webPreferences: {
      contextIsolation: false, sandbox: false, spellcheck: false,
      backgroundThrottling: false, preload: preloadPath
    }
  });
  win.setIgnoreMouseEvents(true);
  win.show();
  win.webContents.on('console-message', event => {
    const level = event && event.level;
    const message = event && event.message ? event.message : String(event);
    if ((level === 'error' || level === 3) && !/frame-ancestors/.test(message)) pageErrors.push(message);
  });

  await win.loadFile(path.join(ROOT, 'index.html'));
  if (!await waitFor("typeof Timeline !== 'undefined' && typeof AppRecorder !== 'undefined'", 15000)) {
    throw new Error('初始页面未就绪');
  }
  await run(`(() => {
    localStorage.clear();
    localStorage.setItem('wwaxis_editor_layout', 'studio');
    localStorage.setItem('wwaxis-first-run-v1', '1');
    localStorage.setItem('wwaxis_lang', 'zh');
    localStorage.setItem('wuthering_axis_teams_v1', JSON.stringify({
      activeId: 'csp7',
      teams: [{ id: 'csp7', name: 'CSP-7 合成队', members: ${JSON.stringify(TEAM)} }]
    }));
    localStorage.setItem('wuthering_axis_team_axes_v1', JSON.stringify({ csp7: ${JSON.stringify(SHORT)} }));
    return true;
  })()`);
  const loaded = new Promise(resolve => win.webContents.once('did-finish-load', resolve));
  win.webContents.reload();
  await loaded;
  if (!await waitFor("typeof Timeline !== 'undefined' && Timeline.getLoopSteps().length === 11", 15000)) {
    throw new Error('合成样例未就绪');
  }
  await run(HELPER_SOURCE);

  /* ============================================================
   * 1. 无配置 / 不可用：DOM 原样不动
   * ============================================================ */
  console.log('\n一、无手柄配置 / 不可用时保持原样');
  await run("window.__c7.view('flat')");
  await sleep(180);
  const beforeInject = await run(`(() => ({
    html: document.getElementById('timeline-container').innerHTML,
    counts: window.__c7.counts(),
    snap: window.__c7.snap()
  }))()`);
  const editorJs = fs.readFileSync(path.join(ROOT, 'js', 'gamepad-editor.js'), 'utf8');
  const editorCss = fs.readFileSync(path.join(ROOT, 'css', 'gamepad-editor.css'), 'utf8');
  // 正式 index.html 尚未引入新脚本（由主 Agent 接入）；CSP 禁止内联 script 标签。
// 未接入时通过 executeJavaScript 注入等价全局模块；接入后直接使用页面自带实例。
  const preinstalled = await run("typeof GamepadEditor !== 'undefined'");
  if (!preinstalled) {
    await run(`(() => {
      const style = document.createElement('style');
      style.id = 'csp7-editor-style';
      style.textContent = ${JSON.stringify(editorCss)};
      document.head.appendChild(style);
      return true;
    })()`);
    await run(`(() => {
${editorJs}
      window.GamepadEditor = GamepadEditor;
      return true;
    })()`);
  }
  await sleep(260);
  const afterInject = await run(`(async () => {
    const model = await GamepadEditor.refresh();
    return {
      model,
      html: document.getElementById('timeline-container').innerHTML,
      counts: window.__c7.counts(),
      snap: window.__c7.snap()
    };
  })()`);
  check('默认 keyboard 配置下新模块保持 inactive',
    afterInject.model && afterInject.model.active === false, JSON.stringify(afterInject.model));
  check('默认配置注入脚本 / 样式后时间轴 DOM 完全不变',
    afterInject.html === beforeInject.html &&
    afterInject.counts.cards === beforeInject.counts.cards &&
    afterInject.counts.hints === 0 && afterInject.counts.decorated === 0 &&
    afterInject.snap === beforeInject.snap,
    JSON.stringify({ before: beforeInject.counts, after: afterInject.counts }));

  const unavailable = activeState({ available: false });
  await run(`(async () => {
    window.__c7Desktop.setGamepadState(${JSON.stringify(unavailable)});
    await GamepadEditor.refresh();
    return true;
  })()`);
  await sleep(100);
  const unavailableInfo = await run(`({
    model: GamepadEditor.getModel(),
    counts: window.__c7.counts(),
    html: document.getElementById('timeline-container').innerHTML
  })`);
  check('服务不可用（available=false）保持 inactive 且 DOM 原样',
    unavailableInfo.model.active === false && unavailableInfo.counts.hints === 0 &&
    unavailableInfo.html === beforeInject.html, JSON.stringify(unavailableInfo.model));

  const browserMode = activeState({ browser: true, available: true });
  await run(`(async () => {
    window.__c7Desktop.setGamepadState(${JSON.stringify(browserMode)});
    await GamepadEditor.refresh();
    return true;
  })()`);
  await sleep(100);
  const browserInfo = await run(`({
    model: GamepadEditor.getModel(),
    counts: window.__c7.counts(),
    html: document.getElementById('timeline-container').innerHTML
  })`);
  check('浏览器模式不激活也不改动 DOM',
    browserInfo.model.active === false && browserInfo.counts.hints === 0 &&
    browserInfo.html === beforeInject.html, JSON.stringify(browserInfo.model));

  /* ============================================================
   * 2. 四视图提示、组合键 / 长按 / 自定义 / 变体 / 无绑定
   * ============================================================ */
  console.log('\n二、四视图键帽提示核对');
  await setGamepadState(activeState());
  await sleep(160);
  const modelActive = await run('GamepadEditor.getModel()');
  check('source=gamepad 且服务可用时激活 Xbox 模型',
    modelActive.active === true && modelActive.family === 'xbox', JSON.stringify(modelActive));

  for (const mode of ['flat', 'time', 'lanes', 'keys']) {
    const result = await auditMode(mode);
    check(`${mode} 视图：10 个有绑定步骤显示正确键帽，2 个无提示步骤保持原样`,
      result.issues.length === 0,
      JSON.stringify(result.issues.slice(0, 8)));
    const loop6 = result.data.find(d => d.segment === 'loop' && d.index === 6);
    const loop1 = result.data.find(d => d.segment === 'loop' && d.index === 1);
    const loop2 = result.data.find(d => d.segment === 'loop' && d.index === 2);
    const loop3 = result.data.find(d => d.segment === 'loop' && d.index === 3);
    const localVisibleStep = result.data.find(d => d.segment === 'loop' && d.index === 8 && d.localCount > 0);
    check(`${mode} 视图：组合键 / 长按 / 自定义原键位 / 变体按基础动作解释`,
      loop1 && loop1.glyphClass.includes('gp-glyph--chord') &&
      loop2 && loop2.glyphClass.includes('gp-glyph--hold') &&
      loop3 && loop3.binding === 'west' && loop3.hold === 'false' &&
      loop6 && loop6.binding === 'north' && loop6.raw === 'T' &&
      (!localVisibleStep || localVisibleStep.localVisible === true),
      JSON.stringify({ loop1, loop2, loop3, loop6 }));
  }

  const glyphLabel = await run(`GamepadGlyphs.label({ family: 'xbox', binding: 'lb+west', hold: false })`);
  const flatAfter = await auditMode('flat');
  const echoHint = flatAfter.data.find(d => d.segment === 'loop' && d.index === 1);
  check('组合键图标 aria/title 与会话键帽公共 label 一致',
    echoHint && echoHint.title === glyphLabel && echoHint.glyphAria === glyphLabel,
    JSON.stringify({ title: echoHint && echoHint.title, label: glyphLabel }));

  /* ============================================================
   * 3. 图例切换与原地刷新不产生副作用
   * ============================================================ */
  console.log('\n三、图例 / 绑定原地刷新无副作用');
  await run("window.__c7.view('flat')");
  await sleep(160);
  await run(`(() => {
    const box = document.getElementById('timeline-container');
    box.scrollLeft = Math.min(40, Math.max(0, box.scrollWidth - box.clientWidth));
    Timeline.setSelection([{ segment: 'loop', index: 1 }, { segment: 'loop', index: 2 }]);
    return true;
  })()`);
  await sleep(140);
  const invariantBefore = await run(`(() => {
    window.__c7.cardsRefs();
    window.__c7.resetSpy();
    return {
      scroll: window.__c7.scroll(),
      counts: window.__c7.counts(),
      snap: window.__c7.snap(),
      writes: window.__c7.writes()
    };
  })()`);
  const psState = activeState();
  psState.settings.legend = 'playstation';
  await setGamepadState(psState);
  await sleep(140);
  const invariantAfter = await run(`(() => ({
    refs: window.__c7.sameRefs(),
    scroll: window.__c7.scroll(),
    counts: window.__c7.counts(),
    snap: window.__c7.snap(),
    writes: window.__c7.writes(),
    changes: window.__c7Changes,
    saveCalls: window.__c7.gamepadSaveCalls(),
    calls: window.__c7.calls().map(c => c[0]),
    hints: window.__c7.hints().filter(h => h.segment === 'loop')
  }))()`);
  check('图例切 PS：原地重绘为 gp-glyph--ps，卡片节点复用 / 滚动 / 选区 / 撤销栈 / 草稿零变化',
    invariantAfter.refs &&
    invariantAfter.hints.filter(h => h.hasHint).every(h => h.family === 'playstation' && h.glyphClass.includes('gp-glyph--ps')) &&
    invariantAfter.hints.filter(h => !h.hasHint).every(h => !h.decorated) &&
    invariantAfter.scroll.left === invariantBefore.scroll.left &&
    invariantAfter.scroll.top === invariantBefore.scroll.top &&
    JSON.stringify(invariantAfter.counts) === JSON.stringify(invariantBefore.counts) &&
    invariantAfter.snap === invariantBefore.snap &&
    invariantAfter.writes.saves === 0 && invariantAfter.writes.raw === 0 &&
    invariantAfter.changes === 0 && invariantAfter.saveCalls === 0 &&
    !invariantAfter.calls.some(name => name === 'updateAxis' || name === 'gamepad.save') &&
    invariantAfter.hints.filter(h => h.hasHint).every(h => h.binding === (EXPECTED_CURRENT.loop[h.index] || {}).binding),
    JSON.stringify({ refs: invariantAfter.refs, scroll: invariantAfter.scroll, writes: invariantAfter.writes, calls: invariantAfter.calls }));

  const psDevice = activeState();
  psDevice.settings.legend = 'auto';
  psDevice.devices = [{ sessionId: 'pad-ps', name: 'Synthetic PS Pad', family: 'playstation' }];
  psDevice.selectedId = 'pad-ps';
  await run(`(async () => {
    window.__c7Desktop.setGamepadState(${JSON.stringify(psDevice)});
    await GamepadEditor.refresh();
    return true;
  })()`);
  await sleep(120);
  const autoPs = await run(`({
    model: GamepadEditor.getModel(),
    hints: window.__c7.hints().filter(h => h.hasHint).map(h => [h.family, h.glyphClass.includes('gp-glyph--ps')]),
    refs: window.__c7.sameRefs()
  })`);
  check('图例 auto + 设备 family=playstation 自动解析 PS 键帽且节点仍复用',
    autoPs.model.family === 'playstation' &&
    autoPs.hints.every(item => item[0] === 'playstation' && item[1] === true) && autoPs.refs === true,
    JSON.stringify(autoPs.model));

  await run(`(() => {
    window.__c7Desktop.setGamepadState(${JSON.stringify(activeState())});
    window.__c7Desktop.notify();
    return true;
  })()`);
  await sleep(140);
  const pushBack = await run(`({
    model: GamepadEditor.getModel(),
    hints: window.__c7.hints().filter(h => h.hasHint).map(h => [h.family, h.glyphClass.includes('gp-glyph--xbox')]),
    refs: window.__c7.sameRefs()
  })`);
  check('订阅通道推送 Xbox 状态后原地恢复且保留卡片节点',
    pushBack.model.family === 'xbox' &&
    pushBack.hints.every(item => item[0] === 'xbox' && item[1] === true) && pushBack.refs === true,
    JSON.stringify(pushBack.model));

  /* ============================================================
   * 4. 自定义绑定 / 清除绑定 / 手动确认注释 / 自动注释
   * ============================================================ */
  console.log('\n四、自定义绑定与清除绑定');
  const customState = withBindings({
    normal: 'south', heavy: 'east', resonance: '', echo: 'rb',
    ultimate: 'lt', dodge: 'rs', jump: 'ls', switch: ['left', 'up', 'down'], note: 'back'
  });
  await setGamepadState(customState);
  await sleep(120);
  const customFlat = await run('window.__c7.hints()');
  const flatBy = index => customFlat.find(d => d.segment === 'loop' && d.index === index);
  const customChecks = {
    switch3: flatBy(0).binding === 'down',
    echoSingle: flatBy(1).binding === 'rb' && !flatBy(1).glyphClass.includes('gp-glyph--chord'),
    heavyEast: flatBy(2).binding === 'east' && flatBy(2).hold === 'true',
    normalSouth: flatBy(3).binding === 'south' && flatBy(3).hold === 'false',
    switch2: flatBy(4).binding === 'up',
    resonanceUnbound: !flatBy(5).hasHint && !flatBy(5).decorated,
    customUnboundNoRaw: !flatBy(6).hasHint && flatBy(6).raw === '',
    noteBack: flatBy(7).hasHint && flatBy(7).binding === 'back',
    assistNoHint: !flatBy(8).hasHint && !flatBy(8).decorated,
    ultimateLt: flatBy(9).binding === 'lt',
    autoNoteNoHint: !flatBy(10).hasHint && !flatBy(10).decorated,
    startupSouth: customFlat.find(d => d.segment === 'startup' && d.index === 0).binding === 'south',
    normalOriginal: flatBy(3).localCount === 0
  };
  check('自定义绑定按新标注重绘，清空绑定 / 协奏 / 自动注释不生成提示',
    Object.values(customChecks).every(Boolean), JSON.stringify(customChecks));

  await run("window.__c7.view('time')");
  await sleep(180);
  const customTime = await run('window.__c7.hints()');
  const time5 = customTime.find(d => d.segment === 'loop' && d.index === 5);
  const time7 = customTime.find(d => d.segment === 'loop' && d.index === 7);
  const time10 = customTime.find(d => d.segment === 'loop' && d.index === 10);
  check('时间轴视图清空绑定后恢复原键盘帽；手动确认注释显示 back，自动推进注释不显示',
    time5 && !time5.hasHint && !time5.decorated && time5.localVisible === true &&
    time7 && time7.hasHint && time7.binding === 'back' &&
    time10 && !time10.hasHint && !time10.decorated,
    JSON.stringify({ time5, time7, time10 }));

  await setGamepadState(activeState());
  await sleep(120);

  /* ============================================================
   * 5. 技能栏 / 步骤详情独立渲染 API
   * ============================================================ */
  console.log('\n五、技能栏 / 步骤详情独立渲染');
  const apiResult = await run(`(() => {
    const team = App.getTeam();
    const loop = Timeline.getLoopSteps();
    const detail = document.createElement('div');
    detail.id = 'csp7-detail-host';
    detail.hidden = true;
    const skillHost = document.createElement('div');
    skillHost.id = 'csp7-skill-host';
    skillHost.hidden = true;
    document.body.append(detail, skillHost);
    const inspect = host => ({
      hidden: host.hidden,
      count: host.querySelectorAll('.gp-step-hint').length,
      binding: host.querySelector('.gp-step-hint')?.dataset.gpBinding || '',
      family: host.querySelector('.gp-step-hint')?.dataset.gpFamily || '',
      chord: !!host.querySelector('.gp-glyph--chord'),
      hold: !!host.querySelector('.gp-glyph--hold'),
      raw: host.querySelector('.gp-editor-raw')?.textContent || '',
      title: host.querySelector('.gp-step-hint')?.title || ''
    });
    GamepadEditor.renderDetailHint(loop[1], team, detail);
    const detailEcho = inspect(detail);
    GamepadEditor.renderDetailHint(loop[8], team, detail);
    const detailAssist = inspect(detail);
    GamepadEditor.renderDetailHint(loop[6], team, detail);
    const detailCustom = inspect(detail);
    GamepadEditor.renderSkillHint({ type: 'skill', charId: 'sanhua', action: 'echo' }, team, skillHost);
    const skillEcho = inspect(skillHost);
    GamepadEditor.renderSkillHint({ type: 'switch', to: 'shorekeeper' }, team, skillHost);
    const skillSwitch = inspect(skillHost);
    GamepadEditor.renderSkillHint({ type: 'skill', charId: 'zani', action: 'normal', variant: 'heavy-finale' }, team, skillHost);
    const skillVariant = inspect(skillHost);
    GamepadEditor.setModel(null);
    GamepadEditor.renderDetailHint(loop[1], team, detail);
    const detailInactive = inspect(detail);
    GamepadEditor.setState(${JSON.stringify(activeState())});
    GamepadEditor.renderSkillHint({ type: 'skill', charId: 'sanhua', action: 'assist' }, team, skillHost);
    const skillAssist = inspect(skillHost);
    const defaultDetail = document.createElement('span');
    defaultDetail.id = 'step-gamepad-detail';
    defaultDetail.hidden = true;
    const defaultSkill = document.createElement('span');
    defaultSkill.id = 'skills-gamepad-hint';
    defaultSkill.hidden = true;
    document.body.append(defaultDetail, defaultSkill);
    GamepadEditor.renderDetailHint(loop[1], team);
    const detailDefault = inspect(defaultDetail);
    GamepadEditor.renderSkillHint({ type: 'skill', charId: 'sanhua', action: 'echo' }, team);
    const skillDefault = inspect(defaultSkill);
    defaultDetail.remove();
    defaultSkill.remove();
    detail.remove();
    skillHost.remove();
    return {
      detailEcho, detailAssist, detailCustom, detailInactive, skillEcho, skillSwitch, skillVariant, skillAssist,
      detailDefault, skillDefault
    };
  })()`);
  check('步骤详情渲染：组合键 / 变体 / 自定义原键位 / 无绑定与 inactive 隐藏',
    apiResult.detailEcho.hidden === false && apiResult.detailEcho.binding === 'lb+west' &&
    apiResult.detailEcho.chord === true && apiResult.detailEcho.family === 'xbox' &&
    apiResult.detailAssist.hidden === true && apiResult.detailAssist.count === 0 &&
    apiResult.detailCustom.hidden === false && apiResult.detailCustom.raw === 'T' &&
    apiResult.detailInactive.hidden === true && apiResult.detailInactive.count === 0,
    JSON.stringify(apiResult));
  check('技能栏渲染：组合键、切人槽位、变体基础动作、协奏无提示',
    apiResult.skillEcho.binding === 'lb+west' && apiResult.skillEcho.chord === true &&
    apiResult.skillSwitch.binding === 'down' && apiResult.skillVariant.binding === 'west' &&
    apiResult.skillVariant.hold === false && apiResult.skillAssist.hidden === true,
    JSON.stringify(apiResult));
  check('未显式传 host 时按默认挂载点 step-gamepad-detail / skills-gamepad-hint 渲染',
    apiResult.detailDefault.hidden === false && apiResult.detailDefault.binding === 'lb+west' &&
    apiResult.detailDefault.chord === true &&
    apiResult.skillDefault.hidden === false && apiResult.skillDefault.binding === 'lb+west' &&
    apiResult.skillDefault.chord === true,
    JSON.stringify({ detailDefault: apiResult.detailDefault, skillDefault: apiResult.skillDefault }));

  /* ============================================================
   * 6. 200 步长轴四视图末步与虚拟挂载刷新
   * ============================================================ */
  console.log('\n六、200 步长轴四视图末步 / 虚拟挂载 / 原地刷新');
  await run('window.__c7.loadLong()');
  await sleep(300);
  for (const mode of ['flat', 'time', 'lanes', 'keys']) {
    await run(`window.__c7.view(${JSON.stringify(mode)})`);
    await sleep(200);
    await run(`(() => {
      window.__c7.setScroll(99999, 99999);
      return true;
    })()`);
    await sleep(380);
    await run(`(() => {
      const box = document.getElementById('timeline-container');
      box.scrollLeft = box.scrollWidth;
      box.scrollTop = box.scrollHeight;
      return true;
    })()`);
    await sleep(240);
    const end = await run(`(async () => {
      const counts = window.__c7.counts();
      const hints = window.__c7.hints();
      const last = hints.find(h => h.segment === 'loop' && h.index === 199) || null;
      const prev = hints.find(h => h.segment === 'loop' && h.index === 198) || null;
      const box = document.getElementById('timeline-container');
      const scroll = window.__c7.scroll();
      window.__c7.cardsRefs();
      window.__c7.resetSpy();
      const snapBefore = window.__c7.snap();
      const countBefore = JSON.stringify(counts);
      const mountedBefore = JSON.stringify(counts.mounted);
      await GamepadEditor.refresh();
      await window.__c7Wait(80);
      const afterRefresh = {
        refs: window.__c7.sameRefs(),
        counts: window.__c7.counts(),
        scroll: window.__c7.scroll(),
        snap: window.__c7.snap(),
        writes: window.__c7.writes(),
        changes: window.__c7Changes,
        saveCalls: window.__c7.gamepadSaveCalls(),
        calls: window.__c7.calls().map(c => c[0]),
        last: window.__c7.lastHint()
      };
      const ps = ${JSON.stringify(activeState())};
      ps.settings.legend = 'playstation';
      GamepadEditor.setState(ps);
      await window.__c7Wait(60);
      const psHint = window.__c7.lastHint();
      const psState = {
        refs: window.__c7.sameRefs(),
        counts: window.__c7.counts(),
        scroll: window.__c7.scroll(),
        family: psHint && psHint.family,
        psGlyph: !!(psHint && psHint.glyphClass.includes('gp-glyph--ps'))
      };
      GamepadEditor.setState(${JSON.stringify(activeState())});
      await window.__c7Wait(40);
      return {
        mode: Timeline.getViewMode(), counts, last, prev, scroll,
        canScroll: box.scrollWidth > box.clientWidth || box.scrollHeight > box.clientHeight,
        afterRefresh, countBefore, mountedBefore, snapBefore, psState
      };
    })()`);
    check(`${mode} 200 步末步提示正确且未展开全部虚拟卡片`,
      end.mode === mode && end.counts.cards > 0 && end.counts.cards < 200 &&
      end.last && end.last.hasHint && end.last.binding === 'lb+west' &&
      end.last.glyphClass.includes('gp-glyph--chord') && end.last.decorated &&
      (!end.prev || (end.prev.hasHint && end.prev.binding === 'west' && end.prev.hold === 'true')),
      JSON.stringify({ counts: end.counts.cards, last: end.last, prev: end.prev }));
    check(`${mode} 长轴刷新：节点复用 / 挂载集合 / 滚动 / 历史 / 选区 / 草稿零变化，PS 图例原地更新`,
      end.afterRefresh.refs === true &&
      JSON.stringify(end.afterRefresh.counts) === end.countBefore &&
      end.afterRefresh.scroll.left === end.scroll.left && end.afterRefresh.scroll.top === end.scroll.top &&
      end.afterRefresh.snap === end.snapBefore &&
      end.afterRefresh.writes.saves === 0 && end.afterRefresh.writes.raw === 0 &&
      end.afterRefresh.changes === 0 && end.afterRefresh.saveCalls === 0 &&
      !end.afterRefresh.calls.some(name => name === 'updateAxis' || name === 'gamepad.save') &&
      end.afterRefresh.last && end.afterRefresh.last.family === 'xbox' &&
      end.psState.refs === true &&
      JSON.stringify(end.psState.counts) === end.countBefore &&
      end.psState.scroll.left === end.scroll.left && end.psState.scroll.top === end.scroll.top &&
      end.psState.family === 'playstation' && end.psState.psGlyph === true,
      JSON.stringify({ refresh: end.afterRefresh, ps: end.psState, before: { scroll: end.scroll, counts: end.countSnapshot } }));
  }

  /* ============================================================
   * 7. 长轴换位 / Ctrl 多选 / 右键批量调时 / 框选 / 拖动调时
   * ============================================================ */
  console.log('\n七、200 步长轴交互回归（换位 / Ctrl 多选 / 批量调时 / 框选 / 拖动调时）');
  await run("window.__c7.view('lanes')");
  await sleep(200);
  await run(`(() => {
    const box = document.getElementById('timeline-container');
    box.scrollLeft = box.scrollWidth;
    box.scrollTop = 0;
    return true;
  })()`);
  await sleep(400);
  const beforeSwap = await run(`({
    loopLen: Timeline.getLoopSteps().length,
    team: App.getTeam(),
    rev: Timeline.getRevision(),
    current: document.querySelector(".lane-step[data-index='197'] .gp-step-hint")?.dataset.gpBinding || ""
  })`);
  await run('(() => { AppTeamBar.swapSlots(0, 2); return true; })()');
  await sleep(420);
  await run(`(() => {
    const box = document.getElementById('timeline-container');
    box.scrollLeft = box.scrollWidth;
    box.scrollTop = 0;
    return true;
  })()`);
  await sleep(320);
  const afterSwap = await run(`({
    loopLen: Timeline.getLoopSteps().length,
    team: App.getTeam(),
    rev: Timeline.getRevision(),
    current: document.querySelector(".lane-step[data-index='197'] .gp-step-hint")?.dataset.gpBinding || "",
    decorated: document.querySelector(".lane-step[data-index='197']")?.classList.contains("gp-step-decorated") || false,
    hidden: (() => { const c = document.querySelector(".lane-step[data-index='197']"); const k = c && c.querySelector(".lane-number"); return !k || getComputedStyle(k).display === "none"; })(),
    last: window.__c7.lastHint()
  })`);
  check('队伍换位后切人手柄提示随最新槽位更新（3→1: down→up），不改变步骤与历史',
    beforeSwap.current === 'down' && afterSwap.current === 'up' &&
    afterSwap.decorated === true && afterSwap.hidden === true &&
    afterSwap.loopLen === 200 && beforeSwap.loopLen === 200 &&
    afterSwap.team[0] === 'shorekeeper' && afterSwap.team[2] === 'zani' &&
    afterSwap.rev === beforeSwap.rev &&
    afterSwap.last && afterSwap.last.hasHint && afterSwap.last.binding === 'lb+west',
    JSON.stringify({ beforeSwap, afterSwap: Object.assign({}, afterSwap, { last: !!afterSwap.last }) }));
  await run('window.__c7.resetSpy()');

  // Ctrl 多选（每次点击前重新取中心：多选栏出现会压缩时间轴高度）
  const p197 = await run('window.__c7.stepCenter(197)');
  await mouseClick(p197.x, p197.y, 2);
  await sleep(140);
  const p198 = await run('window.__c7.stepCenter(198)');
  check('末步及前两步在分轨视口内可点击', !!(p197 && p198 && p197.x > 0 && p197.y > 0 && p198.x > 0),
    JSON.stringify({ p197, p198 }));
  await mouseClick(p198.x, p198.y, 2);
  await sleep(160);
  const multiState = await run(`({
    selection: Timeline.getSelection().map(r => r.segment + ':' + r.index).sort(),
    bar: document.getElementById('ae-sel-count').textContent,
    barOn: document.getElementById('ae-selection-bar').classList.contains('on'),
    selectedHints: [...document.querySelectorAll('.lane-step.selected')].map(el => ({
      index: Number(el.dataset.index),
      decorated: el.classList.contains('gp-step-decorated'),
      binding: el.querySelector('.gp-step-hint')?.dataset.gpBinding || '',
      hidden: (() => { const k = el.querySelector('.lane-number,.lane-key'); return !k || getComputedStyle(k).display === 'none'; })()
    }))
  })`);
  check('Ctrl 多选末两步后多选栏与手柄提示保持正常',
    multiState.barOn && multiState.bar === '已选 2 步' &&
    multiState.selection.includes('loop:197') && multiState.selection.includes('loop:198') &&
    multiState.selectedHints.every(h => h.decorated && h.hidden && h.binding),
    JSON.stringify(multiState));

  // 右键多选步骤 → 批量耗时
  const p198Menu = await run('window.__c7.stepCenter(198)');
  await mouseClick(p198Menu.x, p198Menu.y, 0, 'right');
  await sleep(200);
  const menu = await run('window.__c7.menuState()');
  check('右键多选集合打开批量菜单（含耗时 / 删除）',
    menu.open && menu.acts.includes('duration') && menu.acts.includes('delete') && !menu.dialog,
    JSON.stringify(menu));
  const durationBtn = await run(`(() => {
    const btn = document.querySelector('.ae-step-menu button[data-act="duration"]');
    if (!btn) return null;
    const r = btn.getBoundingClientRect();
    return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
  })()`);
  if (durationBtn) {
    await mouseClick(durationBtn.x, durationBtn.y, 0);
    await sleep(180);
    await run(`(() => { window.__c7.setDialogValue('1.2'); window.__c7.okDialog(); return true; })()`);
    await sleep(320);
  }
  const batchAfter = await run(`({
    dialog: window.__c7.menuState().dialog,
    durations: [Timeline.getLoopSteps()[197].duration, Timeline.getLoopSteps()[198].duration],
    canUndo: Timeline.canUndo(),
    selectedHints: [...document.querySelectorAll('.lane-step.selected')].map(el => ({
      index: Number(el.dataset.index),
      decorated: el.classList.contains('gp-step-decorated'),
      binding: el.querySelector('.gp-step-hint')?.dataset.gpBinding || '',
      hold: el.querySelector('.gp-step-hint')?.dataset.gpHold || ''
    })),
    last: window.__c7.lastHint()
  })`);
  check('批量耗时更新选中步骤，重绘后手柄提示仍正确',
    !batchAfter.dialog && batchAfter.durations[0] === 1.2 && batchAfter.durations[1] === 1.2 &&
    batchAfter.canUndo && batchAfter.selectedHints.length === 2 &&
    batchAfter.selectedHints.every(h => h.decorated && h.binding) &&
    batchAfter.selectedHints.some(h => h.index === 198 && h.binding === 'west' && h.hold === 'true') &&
    batchAfter.last && batchAfter.last.hasHint && batchAfter.last.binding === 'lb+west',
    JSON.stringify(batchAfter));
  await run('Timeline.undo()');
  await sleep(260);
  const batchUndo = await run(`({
    durations: [Timeline.getLoopSteps()[197].duration, Timeline.getLoopSteps()[198].duration],
    last: window.__c7.lastHint(),
    heavy: (() => {
      const card = document.querySelector('.lane-step[data-index="198"]');
      const hint = card && card.querySelector('.gp-step-hint');
      return hint ? { binding: hint.dataset.gpBinding, hold: hint.dataset.gpHold, decorated: card.classList.contains('gp-step-decorated') } : null;
    })()
  })`);
  check('撤销批量耗时后时长还原且手柄提示仍在',
    batchUndo.durations[0] === 0.5 && batchUndo.durations[1] === 0.8 &&
    batchUndo.last && batchUndo.last.binding === 'lb+west' &&
    batchUndo.heavy && batchUndo.heavy.decorated && batchUndo.heavy.binding === 'west' && batchUndo.heavy.hold === 'true',
    JSON.stringify(batchUndo));

  // 框选
  await run(`(() => {
    document.getElementById('ae-sel-clear').click();
    window.__c7.setScroll(99999, 0);
    return true;
  })()`);
  await sleep(260);
  await run(`(() => {
    const box = document.getElementById('timeline-container');
    box.scrollLeft = box.scrollWidth;
    return true;
  })()`);
  await sleep(300);
  const pts = await run('window.__c7.marqueePoints()');
  check('分轨框选起点定位成功', !!(pts && pts.start && pts.end), JSON.stringify(pts));
  if (pts && pts.start) {
    await mouseDown(pts.start.x, pts.start.y, 0);
    const midX = Math.round(pts.start.x + (pts.end.x - pts.start.x) * 0.6);
    await mouseMove(midX, pts.end.y, 0);
    await sleep(140);
    const mid = await run('window.__c7.marqueeInfo()');
    check('框选拖动中卡片实时命中且手柄提示节点保留', mid.box && mid.active && mid.hits.length > 0,
      JSON.stringify(mid));
    await mouseMove(pts.end.x, pts.end.y, 0);
    await sleep(140);
    await mouseUp(pts.end.x, pts.end.y, 0);
    await sleep(280);
    const marqueeResult = await run(`({
      info: window.__c7.marqueeInfo(),
      selection: Timeline.getSelection().map(r => r.segment + ':' + r.index).sort(),
      bar: document.getElementById('ae-sel-count').textContent,
      selectedHints: [...document.querySelectorAll('.lane-step.selected')].every(el => el.querySelector('.gp-step-hint')),
      last: window.__c7.lastHint()
    })`);
    check('分轨框选提交后选中卡片保留手柄提示',
      !marqueeResult.info.box && marqueeResult.info.hits.length === 0 &&
      marqueeResult.selection.length > 0 && marqueeResult.barOn !== false &&
      marqueeResult.selectedHints === true && marqueeResult.selection.includes('loop:199') &&
      marqueeResult.last && marqueeResult.last.hasHint && marqueeResult.last.binding === 'lb+west',
      JSON.stringify(marqueeResult));
  }
  await run(`(() => {
    Timeline.clearSelection();
    window.__c7.setScroll(99999, 0);
    return true;
  })()`);
  await sleep(240);
  await run(`(() => {
    const box = document.getElementById('timeline-container');
    box.scrollLeft = box.scrollWidth;
    return true;
  })()`);
  await sleep(300);

  // 拖动末步调整前一步时长
  const dragP = await run('window.__c7.stepCenter(199)');
  const beforeDrag = await run(`({
    prev: Timeline.getLoopSteps()[198].duration,
    last: window.__c7.lastHint()
  })`);
  check('末步位于视口内且可拖动', !!(dragP && dragP.x > 0 && dragP.y > 0), JSON.stringify(dragP));
  if (dragP) {
    await mouseDown(dragP.x, dragP.y, 0);
    await mouseMove(dragP.x + 12, dragP.y, 0);
    await mouseMove(dragP.x + 24, dragP.y, 0);
    await sleep(100);
    await mouseUp(dragP.x + 24, dragP.y, 0);
    await sleep(300);
    const dragAfter = await run(`({
      prev: Timeline.getLoopSteps()[198].duration,
      last: window.__c7.lastHint()
    })`);
    check('向外拖动末步延长前一步时长，同时保留末步组合键与前一步长按提示',
      dragAfter.prev > beforeDrag.prev &&
      dragAfter.last && dragAfter.last.hasHint && dragAfter.last.binding === 'lb+west' &&
      dragAfter.last.glyphClass.includes('gp-glyph--chord'),
      JSON.stringify({ before: beforeDrag.prev, after: dragAfter.prev, last: dragAfter.last }));
    await run('Timeline.undo()');
    await sleep(260);
    const dragUndo = await run(`({
      prev: Timeline.getLoopSteps()[198].duration,
      last: window.__c7.lastHint(),
      prevHint: (() => {
        const card = document.querySelector('.lane-step[data-index="198"]');
        const hint = card && card.querySelector('.gp-step-hint');
        return hint ? { binding: hint.dataset.gpBinding, hold: hint.dataset.gpHold } : null;
      })()
    })`);
    check('撤销拖动调时后时长还原，手柄提示仍在',
      dragUndo.prev === beforeDrag.prev &&
      dragUndo.last && dragUndo.last.binding === 'lb+west' &&
      dragUndo.prevHint && dragUndo.prevHint.binding === 'west' && dragUndo.prevHint.hold === 'true',
      JSON.stringify(dragUndo));
  }

  // 恢复队伍顺序，供截图使用
  await run('(() => { AppTeamBar.swapSlots(0, 2); return true; })()');
  await sleep(300);

  /* ============================================================
   * 8. 截图 820×560 / 1180×760
   * ============================================================ */
  console.log('\n八、组合键 / 长按截图（820×560 与 1180×760）');
  await setGamepadState(activeState());
  for (const shot of [{ w: 820, h: 560 }, { w: 1180, h: 760 }]) {
    await resize(shot.w, shot.h);
    await run('window.__c7.loadShowcase()');
    await run("window.__c7.view('flat')");
    await sleep(300);
    const shotInfo = await run(`(() => {
      GamepadEditor.applyAll();
      const hints = window.__c7.hints();
      return {
        inner: [innerWidth, innerHeight],
        cards: hints.length,
        first: hints.find(h => h.index === 0),
        second: hints.find(h => h.index === 1)
      };
    })()`);
    const name = `gamepad-editor-${shot.w}x${shot.h}.png`;
    const cap = await capture(name);
    check(`${shot.w}×${shot.h} 截图覆盖组合键与长按且尺寸正确`,
      shotInfo.inner[0] === shot.w && shotInfo.inner[1] === shot.h &&
      shotInfo.first && shotInfo.first.glyphClass.includes('gp-glyph--chord') &&
      shotInfo.first.hintRect && shotInfo.first.hintRect.w > 0 && shotInfo.first.inViewport &&
      shotInfo.second && shotInfo.second.glyphClass.includes('gp-glyph--hold') &&
      shotInfo.second.hintRect && shotInfo.second.hintRect.w > 0 && shotInfo.second.inViewport &&
      cap.size.width === shot.w && cap.size.height === shot.h &&
      (!cap.saved || (cap.bytes > 2000 && fs.readFileSync(cap.file).readUInt32BE(16) === shot.w && fs.readFileSync(cap.file).readUInt32BE(20) === shot.h)),
      JSON.stringify({
        inner: shotInfo.inner,
        first: shotInfo.first && { cls: shotInfo.first.glyphClass, rect: shotInfo.first.hintRect, inViewport: shotInfo.first.inViewport, decorated: shotInfo.first.decorated, box: shotInfo.first.boxRect },
        second: shotInfo.second && { cls: shotInfo.second.glyphClass, rect: shotInfo.second.hintRect, inViewport: shotInfo.second.inViewport, decorated: shotInfo.second.decorated, box: shotInfo.second.boxRect },
        cap
      }));
    if (cap.saved) console.log('    截图已保存: ' + cap.file);
  }

  /* ---------- 页面错误守卫 ---------- */
  check('页面无未处理 console error', pageErrors.length === 0, JSON.stringify(pageErrors.slice(0, 5)));
}

/* ---------- 启动 ---------- */

app.whenReady().then(async () => {
  try {
    await main();
  } catch (err) {
    fail += 1;
    console.error('\n测试异常:', err && err.stack ? err.stack : err);
  }
  console.log('\n--------------------------------------------------------');
  console.log('CSP-7 编辑器手柄提示 E2E: ' + (pass + fail) + ' 项 · 通过 ' + pass + ' · 失败 ' + fail);
  console.log('--------------------------------------------------------');
  try { win.webContents.debugger.detach(); } catch (err) { /* ignore */ }
  app.exit(fail ? 1 : 0);
}).catch(err => {
  console.error(err);
  app.exit(1);
});