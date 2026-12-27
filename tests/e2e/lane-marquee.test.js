/* ============================================================
 * Electron 集成测试 · 工作区分轨鼠标框选
 *
 * 使用临时 userData、合成队伍与合成轴，通过 CDP 真实鼠标按下 / 移动 / 抬起
 * 复现首要场景，覆盖:
 *   - 未归行 7 步框选、越界松手、实时预览与回缩、批量删除与一次撤销 / 重做
 *   - 跨行、注释、Shift 追加与保留另一段选区、Shift 单击仍切换单项
 *   - Esc / 失焦 / 指针取消 / 失去捕获取消；切段、切视图、数据变化、换队丢弃过期手势
 *   - 复制与移动、200 步虚拟轴滚动框选、跨屏自动滚动、回缩、末步
 *   - 调时、Alt 重排、右键菜单、头像、模态切换、技能拖入、输入框 Delete 无回归
 *
 * 运行: electron tests/e2e/lane-marquee.test.js
 * 可选 LANE_MARQUEE_SCREENSHOT_DIR=docs/1.1.0/lane-marquee 输出两种尺寸截图。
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
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'wwaxis-marquee-e2e-'));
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

/* ---------- 合成数据（通用样例：心 / 爱弥斯 / 洛瑟菈 + 队外莉莉） ---------- */

const skill = (charId, action, extra) => Object.assign({ type: 'skill', charId, action }, extra || {});

function referenceAxis() {
  return {
    loop: true, loopCount: 2, variables: {}, conditions: [], settings: {},
    startupSteps: ['normal', 'resonance', 'echo', 'ultimate'].map(action => skill('xin', action)),
    loopSteps: [
      skill('lili', 'resonance', { duration: 1.6 }),
      { type: 'switch', to: 'xin', duration: 0.5 },
      skill('xin', 'normal', { duration: 0.3 }),
      skill('xin', 'normal', { duration: 0.3 }),
      { type: 'switch', to: 'lili', duration: 0.5 },
      skill('lili', 'normal', { duration: 0.3 }),
      skill('lili', 'heavy', { duration: 0.8 }),
      skill('lili', 'heavy', { duration: 0.8 }),
      skill('lili', 'echo', { duration: 1.2 }),
      skill('lili', 'ultimate', { duration: 2.8 })
    ]
  };
}

const REF = referenceAxis();

function mixAxis() {
  return {
    loop: true, loopCount: 2, variables: {}, conditions: [], settings: {},
    startupSteps: [skill('xin', 'normal', { duration: 0.5 })],
    loopSteps: [
      skill('xin', 'normal', { duration: 0.3 }),
      { type: 'note', text: '等 CD', duration: 0.5 },
      { type: 'switch', to: 'aemeath', duration: 0.5 },
      skill('aemeath', 'resonance', { duration: 1.6 }),
      skill('luosela', 'normal', { duration: 0.3 }),
      skill('lili', 'normal', { duration: 0.3 })
    ]
  };
}
const MIX = mixAxis();

function longAxis() {
  return {
    loop: true, loopCount: 2, variables: {}, conditions: [], settings: {},
    startupSteps: [skill('xin', 'normal', { duration: 0.5 })],
    loopSteps: Array.from({ length: 200 }, () => skill('xin', 'normal', { duration: 0.5 }))
  };
}
const LONG = longAxis();

/* ---------- 页面辅助（测试桥） ---------- */

const HELPER_SOURCE = `(() => {
  window.__mqAxis = ${JSON.stringify(REF)};
  window.__mqEvents = [];
  window.__mqSpy = { saves: 0, raw: 0 };
  document.addEventListener('ww:selection-changed', e => {
    window.__mqEvents.push(e.detail ? e.detail.selection : null);
  });
  const origSave = Storage.saveDraft;
  Storage.saveDraft = function (data) {
    window.__mqSpy.saves += 1;
    return origSave.call(this, data);
  };
  const proto = Object.getPrototypeOf(localStorage);
  const origSet = proto.setItem;
  proto.setItem = function (key, value) {
    if (key !== 'wwaxis_editor_layout') window.__mqSpy.raw += 1;
    return origSet.call(this, key, value);
  };
  const rectOf = el => {
    if (!el) return null;
    const r = el.getBoundingClientRect();
    return { left: r.left, top: r.top, right: r.right, bottom: r.bottom, width: r.width, height: r.height };
  };
  window.__mq = {
    resetSpy() {
      window.__mqSpy.saves = 0;
      window.__mqSpy.raw = 0;
      window.__mqEvents.length = 0;
    },
    spy() { return JSON.parse(JSON.stringify(window.__mqSpy)); },
    events() { return window.__mqEvents.length; },
    reset(axis, opts) {
      const data = axis ? JSON.parse(JSON.stringify(axis)) : JSON.parse(JSON.stringify(window.__mqAxis));
      Timeline.setViewMode('lanes');
      Timeline.load(data, { active: (opts && opts.active) || 'loop' });
      const box = document.getElementById('timeline-container');
      box.scrollLeft = 0;
      box.scrollTop = 0;
      if (typeof AppAxisEditorTools !== 'undefined') AppAxisEditorTools.hideStepMenu();
      if (typeof TimelineLaneMarquee !== 'undefined') TimelineLaneMarquee.cancel();
      return true;
    },
    snap() {
      const box = document.getElementById('timeline-container');
      return {
        startup: JSON.parse(JSON.stringify(Timeline.getStartupSteps())),
        loop: JSON.parse(JSON.stringify(Timeline.getLoopSteps())),
        active: Timeline.getActive(),
        selection: JSON.parse(JSON.stringify(Timeline.getSelection())),
        canUndo: Timeline.canUndo(),
        canRedo: Timeline.canRedo(),
        revision: Timeline.getRevision(),
        documentId: Timeline.getDocumentId(),
        cursor: Timeline.cursorIndex('loop'),
        cursorStartup: Timeline.cursorIndex('startup'),
        barOn: document.getElementById('ae-selection-bar').classList.contains('on'),
        barCount: document.getElementById('ae-sel-count').textContent,
        selectedCards: document.querySelectorAll('.lane-step.selected').length,
        hitCards: document.querySelectorAll('.lane-step.marquee-hit').length,
        marqueeBox: !!document.querySelector('.lane-marquee-box'),
        boxStyle: (() => {
          const b = document.querySelector('.lane-marquee-box');
          if (!b) return null;
          const cs = getComputedStyle(b);
          return {
            hidden: b.hidden, pointerEvents: cs.pointerEvents, borderWidth: cs.borderTopWidth,
            borderColor: cs.borderTopColor, background: cs.backgroundColor,
            rect: rectOf(b)
          };
        })(),
        activeGesture: typeof TimelineLaneMarquee !== 'undefined' && TimelineLaneMarquee.isActive(),
        adjusting: box.classList.contains('adjusting-time'),
        marqueeClass: box.classList.contains('lane-marquee-active'),
        virtual: !!box.querySelector('.lane-track.virtual'),
        mountedCards: box.querySelectorAll('.lane-step').length,
        scrollLeft: box.scrollLeft
      };
    },
    geo() {
      const box = document.getElementById('timeline-container');
      const track = box.querySelector('.lane-track');
      const board = track.closest('.lane-board');
      const bcs = getComputedStyle(board);
      const ruler = parseFloat(bcs.getPropertyValue('--ruler')) || 32;
      const rows = parseFloat(board.style.getPropertyValue('--rows')) || parseFloat(bcs.getPropertyValue('--rows')) || 1;
      const tr = track.getBoundingClientRect();
      const br = box.getBoundingClientRect();
      const rail = box.querySelector('.lane-rail');
      const special = box.querySelector('.lane-special');
      const length = Number(track.dataset.length) || 1;
      const colWidth = tr.width / length;
      const rowHeight = (tr.height - ruler) / Math.max(1, rows);
      return {
        box: rectOf(box), rail: rectOf(rail), track: rectOf(track),
        special: rectOf(special), ruler, rows, colWidth, rowHeight,
        length, segment: track.dataset.segment,
        scrollLeft: box.scrollLeft, maxScroll: box.scrollWidth - box.clientWidth,
        clientLeft: box.clientLeft, clientTop: box.clientTop,
        clientWidth: box.clientWidth, clientHeight: box.clientHeight,
        innerWidth, innerHeight
      };
    },
    cardRect(index, segment) {
      const sel = '.lane-step[data-index="' + index + '"][data-segment="' + (segment || Timeline.getActive()) + '"]';
      return rectOf(document.querySelector(sel));
    },
    pointInfo(x, y) {
      const el = document.elementFromPoint(x, y);
      return {
        tag: el ? el.tagName : '',
        cls: el ? String(el.className || '') : '',
        step: !!(el && el.closest && el.closest('.lane-step')),
        track: !!(el && el.closest && el.closest('.lane-track')),
        rail: !!(el && el.closest && el.closest('.lane-rail')),
        summary: !!(el && el.closest && el.closest('.tl-summary'))
      };
    },
    select(index, segment) {
      const el = document.querySelector('.lane-step[data-index="' + index + '"][data-segment="' + (segment || Timeline.getActive()) + '"]');
      if (!el) return false;
      el.click();
      return true;
    },
    setSelection(refs) { Timeline.setSelection(refs); return true; },
    dropSkill(gap, action) {
      const track = document.querySelector('.lane-track');
      const source = document.querySelector('#skills-panel [data-c2-action="' + (action || 'resonance') + '"]');
      if (!track || !source) return { ok: false, reason: 'missing' };
      const rect = track.getBoundingClientRect();
      const x = rect.left + rect.width * gap / Number(track.dataset.length) + (gap ? -2 : 2);
      const y = rect.top + rect.height / 2;
      const target = document.elementFromPoint(x, y);
      if (!track.contains(target)) return { ok: false, reason: 'target' };
      const dataTransfer = new DataTransfer();
      const send = (el, type) => el.dispatchEvent(new DragEvent(type, {
        bubbles: true, cancelable: true, dataTransfer, clientX: x, clientY: y
      }));
      const before = Timeline.getLoopSteps().length;
      send(source, 'dragstart');
      const accepted = !send(target, 'dragover');
      const handled = !send(target, 'drop');
      send(source, 'dragend');
      return { ok: accepted && handled && Timeline.getLoopSteps().length === before + 1 };
    }
  };
  return true;
})()`;

/* ---------- 页面与 CDP 工具 ---------- */

let win = null;
const run = code => win.webContents.executeJavaScript(code);
let cdpAttached = false;

async function ensureCdp() {
  if (!win.webContents.debugger.isAttached()) {
    win.webContents.debugger.attach('1.3');
    cdpAttached = true;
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

async function keyTap(key, code, vk, modifiers) {
  const m = modifiers || 0;
  await cdp('dispatchKeyEvent', { type: 'keyDown', key, code, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk, modifiers: m });
  await cdp('dispatchKeyEvent', { type: 'keyUp', key, code, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk, modifiers: m });
}

async function waitFor(script, timeout) {
  const started = Date.now();
  const limit = timeout || 12000;
  let last = null;
  while (Date.now() - started < limit) {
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

async function waitState(predicate, label, timeout) {
  const started = Date.now();
  const limit = timeout || 5000;
  let last = null;
  while (Date.now() - started < limit) {
    last = await run('window.__mq.snap()');
    if (predicate(last)) return last;
    await sleep(40);
  }
  throw new Error('等待超时: ' + label + ' → ' + JSON.stringify(last));
}

async function resize(width, height) {
  if (win.isMinimized()) win.restore();
  win.setContentSize(width, height);
  const ok = await waitFor(`innerWidth === ${width} && innerHeight === ${height}`, 4000);
  if (!ok) throw new Error('窗口未调整到 ' + width + '×' + height);
  await sleep(200);
}

async function resetAxis(axis, opts) {
  await run(`window.__mq.reset(${axis ? JSON.stringify(axis) : 'null'}, ${JSON.stringify(opts || {})})`);
  await sleep(180);
  await sleep(360);
  await run('window.__mq.resetSpy()');
}

const rowCenter = (g, i) => g.track.top + g.ruler + (i + 0.5) * g.rowHeight;
const rowBottom = (g, i) => g.track.top + g.ruler + (i + 1) * g.rowHeight;
const colX = (g, k) => g.track.left + k * g.colWidth;

/* 参考场景：起点紧邻头像栏右边界（未归行行顶空白），终点越过滚动条落在下方说明区 */
async function refPoints() {
  return run(`(() => {
    const g = window.__mq.geo();
    const startX = Math.ceil(g.rail.right) + 1;
    const startY = g.special.top + 1.5;
    const endX = Math.min(g.innerWidth - 2, Math.round(g.box.right + 4));
    const endY = Math.min(g.innerHeight - 2, Math.round(g.box.bottom + 16));
    return {
      startX, startY, endX, endY, geo: g,
      startInfo: window.__mq.pointInfo(startX, startY),
      endInfo: window.__mq.pointInfo(endX, endY)
    };
  })()`);
}

async function capture(name) {
  const dir = process.env.LANE_MARQUEE_SCREENSHOT_DIR;
  if (!dir) return;
  fs.mkdirSync(dir, { recursive: true });
  const png = (await win.webContents.capturePage()).toPNG();
  fs.writeFileSync(path.join(dir, name), png);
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
      contextIsolation: true,
      sandbox: true,
      spellcheck: false,
      backgroundThrottling: false
    }
  });
  win.webContents.on('console-message', event => {
    const level = event && event.level;
    const message = event && event.message ? event.message : String(event);
    if ((level === 'error' || level === 3) && !/frame-ancestors/.test(message)) {
      pageErrors.push(message);
    }
  });
  await win.loadFile(path.join(ROOT, 'index.html'));
  if (!await waitFor("typeof Timeline !== 'undefined' && typeof App !== 'undefined'", 15000)) {
    throw new Error('初始页面未就绪');
  }
  await run(`(() => {
    localStorage.clear();
    localStorage.setItem('wwaxis_editor_layout', 'studio');
    localStorage.setItem('wwaxis-first-run-v1', '1');
    localStorage.setItem('wwaxis_lang', 'zh');
    localStorage.setItem('wuthering_axis_teams_v1', JSON.stringify({
      activeId: 'marquee',
      teams: [{ id: 'marquee', name: '框选测试', members: ['xin', 'aemeath', 'luosela'] }]
    }));
    localStorage.setItem('wuthering_axis_team_axes_v1', JSON.stringify({ marquee: ${JSON.stringify(REF)} }));
    return true;
  })()`);
  const loaded = new Promise(resolve => win.webContents.once('did-finish-load', resolve));
  win.webContents.reload();
  await loaded;
  if (!await waitFor("typeof TimelineLaneMarquee !== 'undefined' && document.querySelectorAll('.lane-step').length === 10", 15000)) {
    throw new Error('分轨样例未就绪');
  }
  await run(HELPER_SOURCE);
  win.setIgnoreMouseEvents(true);
  await sleep(260);

  /* ============================================================
   * 1. 首要验收场景：未归行 7 步、越界松手、实时预览、删除与撤销
   * ============================================================ */
  console.log('\n一、首要验收场景：未归行 7 步框选 / 越界松手 / 删除与撤销');
  await resetAxis(REF);
  const beforeRef = await run('window.__mq.snap()');
  const pts = await refPoints();
  check('参考场景布局：三行角色 + 未归行，起点为空白且终点在步骤区外',
    pts.geo.rows === 4 && pts.geo.special && !pts.startInfo.step && !pts.startInfo.rail &&
    pts.startInfo.track && (pts.endInfo.rail || pts.endInfo.summary || !pts.endInfo.track ||
      pts.endY > pts.geo.box.bottom), JSON.stringify({ start: pts.startInfo, end: pts.endInfo }));

  await mouseDown(pts.startX, pts.startY, 0);
  const refMidX = Math.round(pts.startX + (pts.endX - pts.startX) * 0.55);
  await mouseMove(refMidX, pts.endY, 0);
  await sleep(120);
  const mid = await run('window.__mq.snap()');
  check('拖动中实时显示主题化选框层（pointer-events:none、细边框、半透明填充）并进入框选状态',
    mid.marqueeBox && mid.boxStyle && !mid.boxStyle.hidden &&
    mid.boxStyle.pointerEvents === 'none' && mid.boxStyle.borderWidth === '1px' &&
    mid.boxStyle.background !== 'rgba(0, 0, 0, 0)' &&
    mid.activeGesture && mid.marqueeClass && mid.hitCards > 0 && mid.hitCards < 7,
    JSON.stringify({ box: mid.boxStyle, hits: mid.hitCards }));
  check('拖动预览独立于正式选区：未提交、未写历史 / 草稿、多选栏不出现',
    mid.selection.length === 0 && mid.selectedCards === 0 && !mid.barOn &&
    mid.canUndo === false && mid.revision === beforeRef.revision && mid.cursor === -1 &&
    JSON.stringify(await run('window.__mq.spy()')) === JSON.stringify({ saves: 0, raw: 0 }),
    JSON.stringify({ sel: mid.selection, spy: await run('window.__mq.spy()') }));

  await mouseMove(pts.endX, pts.endY, 0);
  await sleep(140);
  const full = await run('window.__mq.snap()');
  const fullInfo = await run(`(() => {
    const b = document.querySelector('.lane-marquee-box').getBoundingClientRect();
    const g = window.__mq.geo();
    const hitIdx = [...document.querySelectorAll('.lane-step.marquee-hit')].map(el => Number(el.dataset.index)).sort((a, b) => a - b);
    return {
      hitIdx,
      box: { left: b.left, top: b.top, right: b.right, bottom: b.bottom },
      clip: {
        left: Math.max(g.track.left, g.rail.right),
        right: Math.min(g.track.right, g.box.left + g.clientLeft + g.clientWidth),
        top: Math.max(g.track.top + g.ruler, g.box.top + g.clientTop),
        bottom: Math.min(g.track.bottom, g.box.top + g.clientTop + g.clientHeight)
      }
    };
  })()`);
  check('越界拖动预览命中未归行全部 7 步，上方心 3 步不被选中',
    full.hitCards === 7 && fullInfo.hitIdx.join() === '0,4,5,6,7,8,9' && full.selection.length === 0,
    JSON.stringify(fullInfo.hitIdx));
  check('选框裁到步骤区（不覆盖头像栏 / 时间刻度 / 滚动条 / 下方说明区）',
    fullInfo.box.left >= fullInfo.clip.left - 1 && fullInfo.box.right <= fullInfo.clip.right + 1 &&
    fullInfo.box.top >= fullInfo.clip.top - 1 && fullInfo.box.bottom <= fullInfo.clip.bottom + 1 &&
    full.boxStyle.rect.width > 0 && full.boxStyle.rect.height > 0,
    JSON.stringify(fullInfo));

  await mouseUp(pts.endX, pts.endY, 0);
  await sleep(120);
  const selected = await waitState(s => !s.marqueeBox && s.selection.length === 7, '提交 7 步选区');
  const selInfo = await run(`(() => ({
    events: window.__mq.events(),
    hitCards: document.querySelectorAll('.lane-step.marquee-hit').length,
    selectedIdx: [...document.querySelectorAll('.lane-step.selected')].map(el => Number(el.dataset.index)).sort((a, b) => a - b),
    bar: document.getElementById('ae-sel-count').textContent,
    box: !!document.querySelector('.lane-marquee-box'),
    gesture: TimelineLaneMarquee.isActive()
  }))()`);
  check('松手后一次性提交 7 步选区、多选栏显示实际总数、预览层清理且只派发一次选区事件',
    selected.selection.map(r => r.segment + ':' + r.index).join() ===
      'loop:0,loop:4,loop:5,loop:6,loop:7,loop:8,loop:9' &&
    selected.barOn && selected.barCount === '已选 7 步' && selInfo.bar === '已选 7 步' &&
    selInfo.selectedIdx.join() === '0,4,5,6,7,8,9' && selInfo.hitCards === 0 &&
    !selInfo.box && !selInfo.gesture && selInfo.events === 1 &&
    selected.canUndo === false && selected.revision === beforeRef.revision &&
    JSON.stringify(await run('window.__mq.spy()')) === JSON.stringify({ saves: 0, raw: 0 }),
    JSON.stringify(selInfo));
  check('上方心切人 / 两次普攻与启动轴保持原样',
    selected.loop.length === 10 && selected.startup.length === 4 &&
    selected.loop[1].to === 'xin' && selected.loop[2].action === 'normal' && selected.loop[3].action === 'normal' &&
    JSON.stringify(selected.startup) === JSON.stringify(beforeRef.startup));

  await keyTap('Delete', 'Delete', 46, 0);
  const deleted = await waitState(s => s.loop.length === 3, 'Delete 删除所选 7 步');
  check('松手后直接按 Delete 只删除所选的 7 步，保留心 3 步与启动轴',
    deleted.selection.length === 0 && !deleted.barOn && deleted.canUndo === true &&
    deleted.loop.map(s => s.type === 'switch' ? 'switch:' + s.to : s.charId + ':' + s.action).join() ===
      'switch:xin,xin:normal,xin:normal' &&
    JSON.stringify(deleted.startup) === JSON.stringify(beforeRef.startup),
    JSON.stringify(deleted.loop));
  await keyTap('z', 'KeyZ', 90, 2);
  const undone = await waitState(s => s.loop.length === 10, 'Ctrl+Z 一次撤销');
  check('一次 Ctrl+Z 完整恢复 7 步原顺序与内容，启动轴不变，可重做',
    JSON.stringify(undone.loop) === JSON.stringify(beforeRef.loop) &&
    JSON.stringify(undone.startup) === JSON.stringify(beforeRef.startup) &&
    undone.canUndo === false && undone.canRedo === true && undone.selection.length === 0);
  await keyTap('z', 'KeyZ', 90, 2 | 8);
  const redone = await waitState(s => s.loop.length === 3, 'Ctrl+Shift+Z 重做');
  check('重做再次删除同样 7 步', redone.loop.length === 3 && redone.canRedo === false);
  await keyTap('z', 'KeyZ', 90, 2);
  await waitState(s => s.loop.length === 10, '撤销回原状');

  /* ============================================================
   * 2. 跨行 / 注释 / Shift 追加 / Shift 单击
   * ============================================================ */
  console.log('\n二、跨行、注释与 Shift 追加');
  await resetAxis(MIX);
  {
    const g = await run('window.__mq.geo()');
    // 仅框未归行 / 注释行的第 1 列（注释），不选中同一 x 范围的角色行步骤
    const sx = Math.ceil(g.rail.right) + 1;
    const sy = g.special.top + 1.5;
    const ex = colX(g, 2.15);
    const ey = Math.min(g.innerHeight - 2, Math.round(g.box.bottom + 14));
    await mouseDown(sx, sy, 0);
    await mouseMove(ex, ey, 0);
    await sleep(100);
    const notePreview = await run(`(() => [...document.querySelectorAll('.lane-step.marquee-hit')].map(el => Number(el.dataset.index)).sort((a,b) => a-b))()`);
    await mouseUp(ex, ey, 0);
    await sleep(100);
    const noteSel = await run('window.__mq.snap()');
    check('额外行注释可被框选，同 x 范围的角色行步骤不被选中',
      notePreview.join() === '1' &&
      noteSel.selection.map(r => r.segment + ':' + r.index).join() === 'loop:1' &&
      noteSel.barCount === '已选 1 步' && noteSel.selectedCards === 1,
      JSON.stringify({ notePreview, sel: noteSel.selection }));
  }
  {
    const g = await run('window.__mq.geo()');
    // 跨角色行 1、2 的第 2–4 列（切人 + 共鸣技能 + 洛瑟菈普攻）
    const sx = colX(g, 2) + 2;
    const sy = rowCenter(g, 1);
    const ex = colX(g, 5) - 2;
    const ey = rowBottom(g, 2) - 2;
    const blank = await run(`window.__mq.pointInfo(${sx}, ${sy})`);
    await mouseDown(sx, sy, 0);
    await mouseMove(ex, ey, 0);
    await sleep(110);
    const preview = await run(`(() => [...document.querySelectorAll('.lane-step.marquee-hit')].map(el => Number(el.dataset.index)).sort((a,b) => a-b))()`);
    await mouseUp(ex, ey, 0);
    await sleep(110);
    const cross = await run('window.__mq.snap()');
    check('跨行框选按卡片主体矩形命中角色行 1、2 的步骤，不含上方行与额外行',
      !blank.step && preview.join() === '2,3,4' &&
      cross.selection.map(r => r.segment + ':' + r.index).join() === 'loop:2,loop:3,loop:4' &&
      cross.barCount === '已选 3 步',
      JSON.stringify({ blank, preview, sel: cross.selection }));
  }
  {
    // Shift 追加：先选中启动轴一步，再在循环轴空白处 Shift 起拖追加 7 步
    await resetAxis(REF);
    await run(`document.querySelector('.seg-btn[data-segment="startup"]').click(); true`);
    await sleep(180);
    const startCard = await run('window.__mq.cardRect(0)');
    await mouseClick(startCard.left + startCard.width / 2, startCard.top + startCard.height / 2, 8, 'left');
    await sleep(120);
    const pre = await run('window.__mq.snap()');
    await run(`document.querySelector('.seg-btn[data-segment="loop"]').click(); true`);
    await sleep(220);
    await run('window.__mq.resetSpy()');
    const pts2 = await refPoints();
    await mouseDown(pts2.startX, pts2.startY, 8);
    await mouseMove(pts2.endX, pts2.endY, 8);
    await sleep(120);
    await mouseUp(pts2.endX, pts2.endY, 8);
    await sleep(140);
    const appended = await run('window.__mq.snap()');
    const expected = 'startup:0,loop:0,loop:4,loop:5,loop:6,loop:7,loop:8,loop:9';
    check('Shift 从空白起拖追加到按下前选区，保留另一段原选项并显示实际总数',
      pre.selection.length === 1 && pre.selection[0].segment === 'startup' && pre.selection[0].index === 0 &&
      appended.selection.map(r => r.segment + ':' + r.index).join() === expected &&
      appended.barCount === '已选 8 步' && appended.selectedCards === 7 &&
      appended.canUndo === false && appended.revision === pre.revision,
      JSON.stringify({ pre: pre.selection, sel: appended.selection, bar: appended.barCount }));
    // Shift 单击卡片仍按原行为切换单项
    const card1 = await run('window.__mq.cardRect(1)');
    await mouseClick(card1.left + card1.width / 2, card1.top + card1.height / 2, 8, 'left');
    await sleep(120);
    const added = await run('window.__mq.snap()');
    await mouseClick(card1.left + card1.width / 2, card1.top + card1.height / 2, 8, 'left');
    await sleep(120);
    const removed = await run('window.__mq.snap()');
    check('Shift 单击卡片仍切换单项，不触发框选或重复计数',
      added.selection.length === 9 && added.barCount === '已选 9 步' && !added.marqueeBox &&
      removed.selection.length === 8 && removed.barCount === '已选 8 步' && !removed.marqueeBox,
      JSON.stringify({ added: added.barCount, removed: removed.barCount }));
  }

  /* ============================================================
   * 3. Esc / 失焦 / 指针取消 / 失去捕获取消
   * ============================================================ */
  console.log('\n三、Esc、失焦、指针取消与失去捕获取消预览');
  {
    await resetAxis(REF);
    const c1 = await run('window.__mq.cardRect(1)');
    await mouseClick(c1.left + c1.width / 2, c1.top + c1.height / 2, 8, 'left');
    await sleep(100);
    const keep = await run('window.__mq.snap()');
    const pts3 = await refPoints();
    await mouseDown(pts3.startX, pts3.startY, 0);
    await mouseMove(pts3.endX, pts3.endY, 0);
    await sleep(120);
    const during = await run('window.__mq.snap()');
    await keyTap('Escape', 'Escape', 27, 0);
    await sleep(100);
    const afterEsc = await run('window.__mq.snap()');
    await mouseUp(pts3.endX, pts3.endY, 0);
    await sleep(100);
    const afterUp = await run('window.__mq.snap()');
    check('拖动中按 Esc 只撤销预览，不清空旧选区、不提交',
      keep.selection.length === 1 && during.hitCards === 7 && during.marqueeBox &&
      !afterEsc.marqueeBox && !afterEsc.activeGesture && afterEsc.hitCards === 0 &&
      afterEsc.selection.length === 1 && afterEsc.selection[0].index === 1 &&
      afterEsc.barCount === '已选 1 步' && afterUp.selection.length === 1 &&
      afterUp.canUndo === false && afterUp.revision === keep.revision,
      JSON.stringify({ during: during.hitCards, esc: afterEsc.selection, up: afterUp.selection }));
  }
  {
    await resetAxis(REF);
    await run(`window.__mq.setSelection([{ segment: 'loop', index: 1 }]); true`);
    const pts4 = await refPoints();
    await mouseDown(pts4.startX, pts4.startY, 0);
    await mouseMove(pts4.endX, pts4.endY, 0);
    await sleep(110);
    await run(`window.dispatchEvent(new Event('blur')); true`);
    await sleep(100);
    const afterBlur = await run('window.__mq.snap()');
    await mouseUp(pts4.endX, pts4.endY, 0);
    await sleep(100);
    const afterUp = await run('window.__mq.snap()');
    check('窗口失焦取消本次预览，旧选区保留，松手不提交',
      !afterBlur.marqueeBox && !afterBlur.activeGesture && afterBlur.hitCards === 0 &&
      afterBlur.selection.length === 1 && afterBlur.selection[0].index === 1 &&
      afterUp.selection.length === 1 && afterUp.selection[0].index === 1,
      JSON.stringify({ blur: afterBlur.selection, up: afterUp.selection }));
  }
  {
    await resetAxis(REF);
    await run(`window.__mq.setSelection([{ segment: 'loop', index: 4 }]); true`);
    const pts5 = await refPoints();
    await mouseDown(pts5.startX, pts5.startY, 0);
    await mouseMove(pts5.endX, pts5.endY, 0);
    await sleep(110);
    const hasCapture = await run(`(() => {
      const box = document.getElementById('timeline-container');
      return box.hasPointerCapture(1);
    })()`);
    await run(`window.dispatchEvent(new PointerEvent('pointercancel', { bubbles: true, pointerId: 1 })); true`);
    await sleep(90);
    const afterCancel = await run('window.__mq.snap()');
    await mouseUp(pts5.endX, pts5.endY, 0);
    await sleep(90);
    const afterCancelUp = await run('window.__mq.snap()');
    check('指针被取消时撤销预览并保留旧选区',
      !afterCancel.marqueeBox && !afterCancel.activeGesture && afterCancel.selection.length === 1 &&
      afterCancel.selection[0].index === 4 && afterCancelUp.selection.length === 1,
      JSON.stringify({ capture: hasCapture, sel: afterCancel.selection }));
    // 意外失去捕获
    await resetAxis(REF);
    await run(`window.__mq.setSelection([{ segment: 'loop', index: 5 }]); true`);
    const pts6 = await refPoints();
    await mouseDown(pts6.startX, pts6.startY, 0);
    await mouseMove(pts6.endX, pts6.endY, 0);
    await sleep(110);
    const captureBefore = await run(`document.getElementById('timeline-container').hasPointerCapture(1)`);
    if (captureBefore) {
      await run(`document.getElementById('timeline-container').releasePointerCapture(1); true`);
      // 指针捕获释放事件在下一次指针事件时派发；发送一次移动模拟意外失去捕获后的首个事件。
      await mouseMove(pts6.startX + 40, pts6.startY + 24, 0);
      await sleep(120);
    }
    const afterLost = await run('window.__mq.snap()');
    await mouseUp(pts6.endX, pts6.endY, 0);
    await sleep(90);
    const afterLostUp = await run('window.__mq.snap()');
    check('意外失去指针捕获时撤销预览，不写回旧索引',
      !afterLost.marqueeBox && !afterLost.activeGesture &&
      afterLost.selection.length === 1 && afterLost.selection[0].index === 5 &&
      afterLostUp.selection.length === 1 && afterLostUp.selection[0].index === 5,
      JSON.stringify({ captureBefore, sel: afterLost.selection }));
  }

  /* ============================================================
   * 4. 过期手势：切段 / 切视图 / 数据变更 / 换队
   * ============================================================ */
  console.log('\n四、切段、切视图、数据变化与换队丢弃过期手势');
  {
    await resetAxis(REF);
    const pts7 = await refPoints();
    await mouseDown(pts7.startX, pts7.startY, 0);
    await mouseMove(pts7.endX, pts7.endY, 0);
    await sleep(100);
    await run(`document.querySelector('.seg-btn[data-segment="startup"]').click(); true`);
    await sleep(150);
    const switched = await run('window.__mq.snap()');
    await mouseUp(pts7.endX, pts7.endY, 0);
    await sleep(100);
    const afterUp = await run('window.__mq.snap()');
    check('拖动中切段立即丢弃手势，松手不把旧循环索引写入启动轴',
      switched.active === 'startup' && !switched.marqueeBox && !switched.activeGesture &&
      afterUp.active === 'startup' && afterUp.selection.length === 0 &&
      afterUp.startup.length === 4 && afterUp.loop.length === 10,
      JSON.stringify({ switched: switched.active, sel: afterUp.selection }));

    // 在启动轴重新框选（切段后隔离）
    await resetAxis(REF, { active: 'startup' });
    const gs = await run('window.__mq.geo()');
    const sx = colX(gs, 0) + 2;
    const sy = rowCenter(gs, 0);
    const ex = colX(gs, 2) - 2;
    const ey = rowBottom(gs, 0) - 2;
    await mouseDown(sx, sy, 0);
    await mouseMove(ex, ey, 0);
    await sleep(100);
    await mouseUp(ex, ey, 0);
    await sleep(120);
    const startupSel = await run('window.__mq.snap()');
    check('启动轴同样支持框选，选区仅包含启动轴索引',
      startupSel.active === 'startup' &&
      startupSel.selection.map(r => r.segment + ':' + r.index).join() === 'startup:0,startup:1' &&
      startupSel.barCount === '已选 2 步' && startupSel.loop.length === 10 &&
      startupSel.startup.length === 4,
      JSON.stringify(startupSel.selection));
  }
  {
    await resetAxis(REF);
    const pts8 = await refPoints();
    await mouseDown(pts8.startX, pts8.startY, 0);
    await mouseMove(pts8.endX, pts8.endY, 0);
    await sleep(100);
    await run(`document.querySelector('#mode-toggle [data-mode="flat"]').click(); true`);
    await sleep(160);
    const flat = await run(`({ view: Timeline.getViewMode(), box: !!document.querySelector('.lane-marquee-box'), active: TimelineLaneMarquee.isActive(), sel: Timeline.getSelection().length })`);
    await mouseUp(pts8.endX, pts8.endY, 0);
    await sleep(90);
    const flatUp = await run(`({ view: Timeline.getViewMode(), sel: Timeline.getSelection().length, steps: Timeline.getLoopSteps().length })`);
    await run(`document.querySelector('#mode-toggle [data-mode="lanes"]').click(); true`);
    await sleep(160);
    check('拖动中切视图丢弃手势，切回分轨后不残留预览或选区',
      flat.view === 'flat' && !flat.box && !flat.active && flat.sel === 0 &&
      flatUp.sel === 0 && flatUp.steps === 10,
      JSON.stringify({ flat, flatUp }));
  }
  {
    await resetAxis(REF);
    await run(`window.__mq.setSelection([{ segment: 'loop', index: 1 }]); true`);
    const pts9 = await refPoints();
    await mouseDown(pts9.startX, pts9.startY, 0);
    await mouseMove(pts9.endX, pts9.endY, 0);
    await sleep(100);
    await run(`Timeline.setStepDuration('loop', 1, 0.8); true`);
    await sleep(140);
    const changed = await run('window.__mq.snap()');
    await mouseUp(pts9.endX, pts9.endY, 0);
    await sleep(100);
    const changedUp = await run('window.__mq.snap()');
    check('拖动中数据变更丢弃过期手势，不把旧索引写回新文档',
      changed.loop[1].duration === 0.8 && !changed.marqueeBox && !changed.activeGesture &&
      changed.selection.length === 0 && changedUp.selection.length === 0 &&
      changedUp.loop.length === 10 && changedUp.startup.length === 4,
      JSON.stringify({ changed: changed.loop[1].duration, sel: changedUp.selection }));
    await run('Timeline.undo(); true');
    await sleep(140);

    // 换队事件
    await resetAxis(REF);
    const pts10 = await refPoints();
    await mouseDown(pts10.startX, pts10.startY, 0);
    await mouseMove(pts10.endX, pts10.endY, 0);
    await sleep(100);
    await run(`App.applyTeam(['xin', 'aemeath', 'luosela']); true`);
    await sleep(140);
    const teamChanged = await run('window.__mq.snap()');
    await mouseUp(pts10.endX, pts10.endY, 0);
    await sleep(90);
    check('拖动中换队事件丢弃手势并保留原选区为空',
      !teamChanged.marqueeBox && !teamChanged.activeGesture &&
      teamChanged.selection.length === 0 && teamChanged.loop.length === 10);
  }

  /* ============================================================
   * 5. 复制 / 移动（复用批量操作条与撤销）
   * ============================================================ */
  console.log('\n五、复制与移动');
  {
    await resetAxis(REF);
    const g = await run('window.__mq.geo()');
    // 选未归行第 0 列与第 4 列（共 2 步）
    const sx = Math.ceil(g.rail.right) + 1;
    const sy = g.special.top + 1.5;
    const ex = colX(g, 5);
    const ey = Math.min(g.innerHeight - 2, Math.round(g.box.bottom + 14));
    await mouseDown(sx, sy, 0);
    await mouseMove(ex, ey, 0);
    await sleep(100);
    await mouseUp(ex, ey, 0);
    await sleep(120);
    const sel = await run('window.__mq.snap()');
    const copyBtn = await run(`(() => {
      const r = document.getElementById('ae-sel-copy').getBoundingClientRect();
      return { x: r.left + r.width / 2, y: r.top + r.height / 2, visible: r.width > 0 && r.height > 0 };
    })()`);
    await mouseClick(copyBtn.x, copyBtn.y, 0, 'left');
    await sleep(180);
    const copied = await run('window.__mq.snap()');
    check('框选 2 步后点击复制到另一段：启动轴追加 2 步、循环轴不变、选区清空',
      sel.selection.map(r => r.segment + ':' + r.index).join() === 'loop:0,loop:4' &&
      copyBtn.visible && copied.startup.length === 6 && copied.loop.length === 10 &&
      copied.selection.length === 0 && !copied.barOn && copied.canUndo === true &&
      copied.startup[4].charId === 'lili' && copied.startup[4].action === 'resonance' &&
      copied.startup[5].type === 'switch' && copied.startup[5].to === 'lili',
      JSON.stringify({ sel: sel.selection, startup: copied.startup.length }));
    await keyTap('z', 'KeyZ', 90, 2);
    await waitState(s => s.startup.length === 4, '撤销复制');

    await run('window.__mq.setSelection([]); true');
    const g2 = await run('window.__mq.geo()');
    const sx2 = Math.ceil(g2.rail.right) + 1;
    const sy2 = g2.special.top + 1.5;
    const ex2 = colX(g2, 5);
    const ey2 = Math.min(g2.innerHeight - 2, Math.round(g2.box.bottom + 14));
    await mouseDown(sx2, sy2, 0);
    await mouseMove(ex2, ey2, 0);
    await sleep(100);
    await mouseUp(ex2, ey2, 0);
    await sleep(120);
    const moveBtn = await run(`(() => {
      const r = document.getElementById('ae-sel-move').getBoundingClientRect();
      return { x: r.left + r.width / 2, y: r.top + r.height / 2, visible: r.width > 0 && r.height > 0 };
    })()`);
    await mouseClick(moveBtn.x, moveBtn.y, 0, 'left');
    await sleep(180);
    const moved = await run('window.__mq.snap()');
    check('框选 2 步后点击移到另一段：循环轴 10 → 8、启动轴 4 → 6、切到启动轴并清空选区',
      moveBtn.visible && moved.loop.length === 8 && moved.startup.length === 6 &&
      moved.active === 'startup' && moved.selection.length === 0 && moved.canUndo === true &&
      moved.loop.every(s => !(s.charId === 'lili' && s.action === 'resonance') && !(s.type === 'switch' && s.to === 'lili')),
      JSON.stringify({ loop: moved.loop.length, startup: moved.startup.length, active: moved.active }));
    await keyTap('z', 'KeyZ', 90, 2);
    await sleep(160);
    const movedUndo = await run('window.__mq.snap()');
    check('一次撤销恢复移动前的两段内容与编辑段',
      movedUndo.loop.length === 10 && movedUndo.startup.length === 4 &&
      movedUndo.active === 'loop' && movedUndo.selection.length === 0);
  }

  /* ============================================================
   * 6. 200 步虚拟分轨：滚动后框选、自动滚动、回缩与末步
   * ============================================================ */
  console.log('\n六、200 步虚拟分轨滚动框选与自动滚动');
  await resize(1180, 760);
  await resetAxis(LONG);
  const longInit = await run(`(() => {
    const s = window.__mq.snap();
    const g = window.__mq.geo();
    return { virtual: s.virtual, mounted: s.mountedCards, len: s.loop.length, revision: s.revision, maxScroll: g.maxScroll, scrollLeft: g.scrollLeft };
  })()`);
  check('200 步分轨保持虚拟渲染（只挂载可见附近卡片）',
    longInit.virtual && longInit.mounted > 0 && longInit.mounted < 200 && longInit.len === 200,
    JSON.stringify(longInit));

  // 滚动到接近末端，自动滚动跨屏、回缩、再选到末步
  await run(`(() => {
    const box = document.getElementById('timeline-container');
    const g = window.__mq.geo();
    box.scrollLeft = Math.max(0, g.maxScroll - 520);
    return true;
  })()`);
  await sleep(280);
  const gLong = await run('window.__mq.geo()');
  const firstColumn = Math.ceil((gLong.rail.right - gLong.track.left) / gLong.colWidth);
  const startX = Math.ceil(colX(gLong, firstColumn)) + 1;
  const startY = rowCenter(gLong, 1); // 空角色行，起点必为空白
  const edgeX = Math.round(gLong.box.left + gLong.clientLeft + gLong.clientWidth - 10);
  const row0Y = rowCenter(gLong, 0);
  await mouseDown(startX, startY, 0);
  await mouseMove(edgeX, row0Y, 0);
  await sleep(120);
  const autoStart = await run('window.__mq.snap()');
  const scrollWait = await waitFor(`(() => {
    const box = document.getElementById('timeline-container');
    return box.scrollLeft > ${Math.round(gLong.scrollLeft + 120)};
  })()`, 4000);
  await sleep(80);
  const autoMid = await run('window.__mq.snap()');
  check('长轴靠近右边缘自动横向滚动，选框与预览随内容坐标更新',
    scrollWait === true && autoStart.marqueeBox && autoMid.scrollLeft > gLong.scrollLeft + 100 &&
    autoMid.activeGesture && autoMid.marqueeBox && autoMid.hitCards > 0 && autoMid.selection.length === 0,
    JSON.stringify({ from: gLong.scrollLeft, to: autoMid.scrollLeft, hits: autoMid.hitCards }));

  // 离开右边缘：立即停止自动滚动；回缩取消离开框的高亮
  const midX = Math.round(gLong.box.left + gLong.box.width * 0.52);
  await mouseMove(midX, row0Y, 0);
  await sleep(180);
  const stoppedAt = await run('document.getElementById("timeline-container").scrollLeft');
  await sleep(240);
  const stoppedAfter = await run('document.getElementById("timeline-container").scrollLeft');
  const shrunk = await run('window.__mq.snap()');
  const hitsAtEdge = await run(`(() => [...document.querySelectorAll('.lane-step.marquee-hit')].length)()`);
  check('离开边缘立即停止自动滚动，回缩后预览命中减少且不残留离开项高亮',
    Math.abs(stoppedAfter - stoppedAt) <= 1 && shrunk.marqueeBox &&
    shrunk.hitCards === hitsAtEdge && shrunk.hitCards < autoMid.hitCards,
    JSON.stringify({ stoppedAt, stoppedAfter, before: autoMid.hitCards, after: shrunk.hitCards }));

  // 重新靠右直至滚到末尾，末步 199 进入预览并随回缩移除、再选回
  await mouseMove(edgeX, row0Y, 0);
  const reachedEnd = await waitFor(`(() => {
    const box = document.getElementById('timeline-container');
    return box.scrollLeft >= box.scrollWidth - box.clientWidth - 1;
  })()`, 5000);
  await sleep(220);
  const endPreview = await run(`(() => {
    const s = window.__mq.snap();
    const el = document.querySelector('.lane-step[data-index="199"]');
    return {
      scrollLeft: s.scrollLeft, hitCards: s.hitCards, mounted: s.mountedCards,
      lastMounted: !!el, lastHit: !!(el && el.classList.contains('marquee-hit')),
      hitIdx: [...document.querySelectorAll('.lane-step.marquee-hit')].map(el => Number(el.dataset.index)).sort((a, b) => a - b)
    };
  })()`);
  check('自动滚动到长轴末端后，虚拟窗口中的第 200 步（索引 199）进入实时预览',
    reachedEnd === true && endPreview.lastMounted && endPreview.lastHit &&
    endPreview.hitIdx.includes(199) && endPreview.hitCards > 1,
    JSON.stringify(endPreview));

  await mouseMove(midX, row0Y, 0);
  await sleep(180);
  const shrinkEnd = await run(`(() => {
    const s = window.__mq.snap();
    const el = document.querySelector('.lane-step[data-index="199"]');
    return { hitCards: s.hitCards, lastHit: !!(el && el.classList.contains('marquee-hit')) };
  })()`);
  check('跨屏后回缩取消末步高亮', !shrinkEnd.lastHit && shrinkEnd.hitCards < endPreview.hitCards,
    JSON.stringify(shrinkEnd));

  await mouseMove(edgeX, row0Y, 0);
  await sleep(160);
  const beforeUp = await run(`(() => {
    const s = window.__mq.snap();
    const idx = [...document.querySelectorAll('.lane-step.marquee-hit')].map(el => Number(el.dataset.index));
    return { hits: idx, count: s.hitCards };
  })()`);
  await mouseUp(edgeX, row0Y, 0);
  await sleep(140);
  const longSel = await run(`(() => {
    const s = window.__mq.snap();
    const el = document.querySelector('.lane-step[data-index="199"]');
    return {
      sel: s.selection, bar: s.barCount, lastSelected: !!(el && el.classList.contains('selected')),
      canUndo: s.canUndo, revision: s.revision, hitCards: s.hitCards, box: s.marqueeBox
    };
  })()`);
  check('松手提交含末步 199 的长轴选区，末步卡片标记为已选且不写历史',
    beforeUp.hits.includes(199) &&
    longSel.sel.some(r => r.segment === 'loop' && r.index === 199) &&
    beforeUp.hits.every(i => longSel.sel.some(ref => ref.index === i)) && longSel.lastSelected &&
    longSel.sel.length === 200 - firstColumn && longSel.sel.every((r, i) => r.index === firstColumn + i) &&
    longSel.canUndo === false && longSel.hitCards === 0 && !longSel.box &&
    longSel.revision === longInit.revision,
    JSON.stringify({ count: beforeUp.count, sel: longSel.sel.length, last: longSel.lastSelected }));

  // 强制跨越多个虚拟窗口，松手时第一列已卸载，不能只统计可见 DOM。
  await resetAxis(LONG);
  await run('document.getElementById("timeline-container").scrollLeft = 0');
  await waitFor(`!!document.querySelector('.lane-step[data-index="0"]')`, 2000);
  const first = await run('window.__mq.geo()');
  await mouseDown(Math.ceil(first.rail.right) + 1, rowCenter(first, 1), 0);
  await mouseMove(midX, rowCenter(first, 0), 0);
  await run('document.getElementById("timeline-container").scrollLeft = 1e6');
  const unmounted = await waitFor(`!document.querySelector('.lane-step[data-index="0"]') &&
    !!document.querySelector('.lane-step[data-index="199"]')`, 3000);
  await mouseMove(edgeX, rowCenter(first, 0), 0);
  await mouseUp(edgeX, rowCenter(first, 0), 0);
  const fullRange = await run('Timeline.getSelection()');
  check('跨越多个虚拟窗口时，已卸载的首步和中间步骤仍完整选中',
    unmounted === true && fullRange.length === 200 && fullRange.every((r, i) => r.segment === 'loop' && r.index === i),
    JSON.stringify({ unmounted, count: fullRange.length }));

  // 垂直离开步骤区停止自动滚动
  await resetAxis(LONG);
  await run(`(() => {
    const box = document.getElementById('timeline-container');
    box.scrollLeft = 1600;
    return true;
  })()`);
  await sleep(240);
  const gv = await run('window.__mq.geo()');
  const vx = Math.ceil(gv.rail.right) + 1;
  const vy = rowCenter(gv, 1);
  const vEdge = Math.round(gv.box.left + gv.clientLeft + gv.clientWidth - 10);
  await mouseDown(vx, vy, 0);
  await mouseMove(vEdge, rowCenter(gv, 0), 0);
  const scrollStart = await run('document.getElementById("timeline-container").scrollLeft');
  const scrolledOnce = await waitFor(`document.getElementById('timeline-container').scrollLeft > ${scrollStart + 40}`, 3000);
  const leaveY = Math.min(gv.innerHeight - 2, Math.round(gv.box.bottom + 22));
  await mouseMove(vEdge, leaveY, 0);
  await sleep(160);
  const leaveAt = await run('document.getElementById("timeline-container").scrollLeft');
  await sleep(260);
  const leaveAfter = await run('document.getElementById("timeline-container").scrollLeft');
  await keyTap('Escape', 'Escape', 27, 0);
  await sleep(90);
  await mouseUp(vEdge, leaveY, 0);
  await sleep(90);
  const afterLeave = await run('window.__mq.snap()');
  check('指针垂直离开步骤区后停止横向自动滚动，Esc 取消且不提交',
    scrolledOnce === true && Math.abs(leaveAfter - leaveAt) <= 1 &&
    !afterLeave.marqueeBox && !afterLeave.activeGesture && afterLeave.selection.length === 0,
    JSON.stringify({ scrollStart, leaveAt, leaveAfter }));

  /* ============================================================
   * 7. 原有交互回归
   * ============================================================ */
  console.log('\n七、调时 / Alt 重排 / 右键 / 头像 / 模态 / 技能拖入 / 输入框 Delete 回归');
  await resize(1180, 760);
  {
    // 调时拖动
    await resetAxis(REF);
    const before = await run('window.__mq.snap()');
    const card = await run('window.__mq.cardRect(2)');
    const cx = card.left + card.width / 2;
    const cy = card.top + card.height / 2;
    await mouseDown(cx, cy, 0);
    await mouseMove(cx + 16, cy, 0);
    await sleep(100);
    const preview = await run('window.__mq.snap()');
    await mouseUp(cx + 16, cy, 0);
    await sleep(160);
    const timed = await run('window.__mq.snap()');
    check('卡片上按下仍走原有拖动调时：预览 / 提交只改前一步耗时，不启动框选',
      preview.adjusting && preview.loop[1].duration === 0.5 &&
      !preview.marqueeBox && !preview.activeGesture &&
      timed.loop[1].duration === 0.7 && timed.loop[2].duration === 0.3 &&
      !timed.marqueeBox && timed.selection.length === 0 &&
      JSON.stringify(timed.startup) === JSON.stringify(before.startup),
      JSON.stringify({ pre: preview.loop[1].duration, done: timed.loop[1].duration }));
    await keyTap('z', 'KeyZ', 90, 2);
    await waitState(s => s.loop[1].duration === 0.5, '撤销调时');

    // Alt 拖动重排入口
    await run(`document.querySelector('.lane-step[data-index="2"]').addEventListener('dragstart', e => {
      window.__mqReorder = JSON.parse(e.dataTransfer.getData('text/plain'));
      e.preventDefault();
      e.target.dispatchEvent(new DragEvent('dragend', { bubbles: true }));
    }, { once: true }); true`);
    const card2 = await run('window.__mq.cardRect(2)');
    const c2x = card2.left + card2.width / 2;
    const c2y = card2.top + card2.height / 2;
    await mouseDown(c2x, c2y, 1);
    await mouseMove(c2x + 32, c2y, 1);
    await sleep(90);
    const altMid = await run('window.__mq.snap()');
    await mouseUp(c2x + 32, c2y, 1);
    await sleep(120);
    const reorder = await run('window.__mqReorder || null');
    check('Alt 拖动保留原生重排入口，不启动框选',
      reorder && reorder.type === 'reorder' && reorder.fromIndex === 2 &&
      reorder.fromSegment === 'loop' && !altMid.marqueeBox && !altMid.activeGesture,
      JSON.stringify({ reorder, mid: altMid.marqueeBox }));

    // 右键菜单
    await resetAxis(REF);
    await run(`window.__mq.setSelection([{ segment: 'loop', index: 1 }]); true`);
    const rc = await run('window.__mq.cardRect(3)');
    await mouseClick(rc.left + rc.width / 2, rc.top + rc.height / 2, 0, 'right');
    await sleep(140);
    const menuOpen = await run(`(() => ({
      open: !!document.querySelector('.ae-step-menu.on'),
      box: !!document.querySelector('.lane-marquee-box'),
      active: TimelineLaneMarquee.isActive(),
      acts: [...document.querySelectorAll('.ae-step-menu.on button[data-act]')].map(b => b.dataset.act)
    }))()`);
    await keyTap('Escape', 'Escape', 27, 0);
    await sleep(120);
    const menuClosed = await run(`(() => ({
      open: !!document.querySelector('.ae-step-menu.on'),
      sel: Timeline.getSelection().length
    }))()`);
    check('卡片右键菜单正常打开 / Esc 关闭，不启动框选且不清空选区',
      menuOpen.open && menuOpen.acts.includes('duration') && !menuOpen.box && !menuOpen.active &&
      !menuClosed.open && menuClosed.sel === 1, JSON.stringify({ menuOpen, menuClosed }));
  }
  {
    // 头像与模态切换
    await resetAxis(REF);
    const avatar = await run(`(() => {
      const el = document.querySelector('.lane-avatar[data-char-id="aemeath"]');
      const r = el.getBoundingClientRect();
      return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
    })()`);
    await mouseClick(avatar.x, avatar.y, 0, 'left');
    await sleep(160);
    const avatarClick = await run(`(() => ({
      selected: AppSkillsPanel.getSelectedCharacter(),
      sel: Timeline.getSelection().length,
      box: !!document.querySelector('.lane-marquee-box'),
      active: TimelineLaneMarquee.isActive()
    }))()`);
    await mouseDown(avatar.x, avatar.y, 0);
    await mouseMove(avatar.x + 24, avatar.y + 8, 0);
    await sleep(80);
    const avatarDrag = await run('window.__mq.snap()');
    await mouseUp(avatar.x + 24, avatar.y + 8, 0);
    await sleep(100);
    check('头像点击仍切换技能栏角色，在头像上拖动不启动框选',
      avatarClick.selected === 'aemeath' && avatarClick.sel === 0 && !avatarClick.box && !avatarClick.active &&
      !avatarDrag.marqueeBox && !avatarDrag.activeGesture && avatarDrag.selection.length === 0,
      JSON.stringify({ avatarClick, dragBox: avatarDrag.marqueeBox }));
    // 切回心以显示其模态按钮
    await run(`document.querySelector('.lane-avatar[data-char-id="xin"]').click(); true`);
    await sleep(160);
    await run(`window.__mq.setSelection([{ segment: 'loop', index: 2 }]); true`);
    const modeBtn = await run(`(() => {
      const el = document.querySelector('.character-modes[data-mode-char="xin"] button[data-mode="electro"]');
      if (!el) return null;
      const r = el.getBoundingClientRect();
      return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
    })()`);
    if (modeBtn) await mouseClick(modeBtn.x, modeBtn.y, 0, 'left');
    await sleep(180);
    const mode = await run(`(() => ({
      mode: App.getCharacterModes().xin,
      sel: Timeline.getSelection().length,
      selectedCards: document.querySelectorAll('.lane-step.selected').length,
      box: !!document.querySelector('.lane-marquee-box'),
      active: TimelineLaneMarquee.isActive()
    }))()`);
    check('共鸣模态切换正常重绘并保留选区，不启动框选',
      !!modeBtn && mode.mode === 'electro' && mode.sel === 1 && mode.selectedCards === 1 &&
      !mode.box && !mode.active, JSON.stringify({ hasBtn: !!modeBtn, mode }));
    await run(`(() => {
      const el = document.querySelector('.character-modes[data-mode-char="xin"] button[data-mode="concert"]');
      if (el) el.click();
      return true;
    })()`);
    await sleep(140);
  }
  {
    // 技能拖入
    await resetAxis(REF);
    const dropped = await run('window.__mq.dropSkill(3, "resonance")');
    await sleep(140);
    const afterDrop = await run('window.__mq.snap()');
    check('从底部技能栏拖入分轨仍按指定间隙插入，不启动框选',
      dropped.ok && afterDrop.loop.length === 11 && afterDrop.loop[3].charId === 'xin' &&
      afterDrop.loop[3].action === 'resonance' && afterDrop.selection.length === 0 &&
      !afterDrop.marqueeBox, JSON.stringify({ dropped, len: afterDrop.loop.length }));
    await keyTap('z', 'KeyZ', 90, 2);
    await waitState(s => s.loop.length === 10, '撤销技能拖入');
  }
  {
    // 输入框 Delete / Backspace 保护
    await resetAxis(REF);
    const g = await run('window.__mq.geo()');
    const sx = Math.ceil(g.rail.right) + 1;
    const sy = g.special.top + 1.5;
    const ex = colX(g, 5);
    const ey = Math.min(g.innerHeight - 2, Math.round(g.box.bottom + 14));
    await mouseDown(sx, sy, 0);
    await mouseMove(ex, ey, 0);
    await sleep(90);
    await mouseUp(ex, ey, 0);
    await sleep(120);
    const selectedBefore = await run('window.__mq.snap()');
    await run(`(() => {
      const input = document.getElementById('ae-step-search');
      input.focus();
      input.value = '共鸣';
      input.dispatchEvent(new Event('input', { bubbles: true }));
      input.setSelectionRange(2, 2);
      return true;
    })()`);
    await sleep(100);
    await keyTap('Backspace', 'Backspace', 8, 0);
    await sleep(140);
    const afterInput = await run(`(() => {
      const input = document.getElementById('ae-step-search');
      const s = window.__mq.snap();
      return {
        value: input.value,
        sel: s.selection.length,
        loopLen: s.loop.length,
        bar: s.barCount,
        box: s.marqueeBox,
        active: s.activeGesture
      };
    })()`);
    check('搜索输入框内 Backspace 保持原生删除，不误删框选步骤、不启动框选',
      selectedBefore.selection.length === 2 && afterInput.value === '共' &&
      afterInput.sel === 2 && afterInput.loopLen === 10 && afterInput.bar === '已选 2 步' &&
      !afterInput.box && !afterInput.active, JSON.stringify({ before: selectedBefore.selection.length, afterInput }));
    await run(`(() => {
      const input = document.getElementById('ae-step-search');
      input.value = '';
      input.dispatchEvent(new Event('input', { bubbles: true }));
      input.blur();
      return true;
    })()`);
    await sleep(120);
  }
  {
    // 编队抽屉打开时不会误触发框选
    await resetAxis(REF);
    await run(`document.querySelector('.cd-trigger').click(); true`);
    await sleep(320);
    const drawerOpen = await run(`(() => ({
      open: typeof AppCharacterDrawer !== 'undefined' && AppCharacterDrawer.isOpen(),
      backdrop: !!document.querySelector('.cd-root .cd-backdrop')
    }))()`);
    const g = await run('window.__mq.geo()');
    const sx = Math.ceil(g.rail.right) + 1;
    const sy = g.special.top + 1.5;
    await mouseDown(sx, sy, 0);
    await mouseMove(sx + 120, sy + 60, 0);
    await sleep(100);
    const during = await run('window.__mq.snap()');
    await mouseUp(sx + 120, sy + 60, 0);
    await sleep(90);
    const after = await run('window.__mq.snap()');
    await run(`(() => {
      const btn = document.getElementById('cd-close-btn');
      if (btn) btn.click();
      return true;
    })()`);
    await sleep(180);
    check('编队抽屉打开时遮挡分轨，不启动框选',
      drawerOpen.open && drawerOpen.backdrop && !during.marqueeBox && !during.activeGesture &&
      after.selection.length === 0 && after.loop.length === 10,
      JSON.stringify({ drawerOpen, during: during.marqueeBox }));
  }

  /* ============================================================
   * 8. 两种尺寸真实截图（拖动中 / 松开后 / 删除后 / 撤销后）
   * ============================================================ */
  console.log('\n八、1180×760 与 820×560 截图与尺寸复核');
  const shotDir = process.env.LANE_MARQUEE_SCREENSHOT_DIR;
  for (const [width, height] of [[1180, 760], [820, 560]]) {
    await resize(width, height);
    await resetAxis(REF);
    // 窄窗高度不足时纵向滚动到未归行可见，保持真实界面布局后再框选。
    await run(`(() => {
      const box = document.getElementById('timeline-container');
      box.scrollTop = Math.max(0, box.scrollHeight - box.clientHeight);
      if (document.activeElement && document.activeElement.blur) document.activeElement.blur();
      return true;
    })()`);
    await sleep(200);
    const p = await refPoints();
    await mouseDown(p.startX, p.startY, 0);
    await mouseMove(p.endX, p.endY, 0);
    await sleep(180);
    const dragSnap = await run('window.__mq.snap()');
    if (shotDir) await capture('marquee-' + width + 'x' + height + '-dragging.png');
    await mouseUp(p.endX, p.endY, 0);
    await sleep(220);
    await run(`(() => { const box = document.getElementById('timeline-container'); box.scrollTop = Math.max(0, box.scrollHeight - box.clientHeight); return true; })()`);
    await sleep(100);
    const selectedSnap = await run('window.__mq.snap()');
    if (shotDir) await capture('marquee-' + width + 'x' + height + '-selected.png');
    check(width + '×' + height + ' 拖动预览 7 步、松手后多选栏显示已选 7 步',
      dragSnap.marqueeBox && dragSnap.hitCards === 7 &&
      selectedSnap.selection.length === 7 && selectedSnap.barCount === '已选 7 步' &&
      selectedSnap.selectedCards === 7,
      JSON.stringify({ drag: dragSnap.hitCards, sel: selectedSnap.selection.length, bar: selectedSnap.barCount }));
    await keyTap('Delete', 'Delete', 46, 0);
    await waitState(s => s.loop.length === 3, width + ' 删除 7 步');
    await sleep(220);
    await run(`(() => { const box = document.getElementById('timeline-container'); box.scrollTop = Math.max(0, box.scrollHeight - box.clientHeight); return true; })()`);
    await sleep(80);
    if (shotDir) await capture('marquee-' + width + 'x' + height + '-deleted.png');
    const delSnap = await run('window.__mq.snap()');
    await keyTap('z', 'KeyZ', 90, 2);
    await waitState(s => s.loop.length === 10, width + ' 撤销删除');
    await sleep(260);
    await run(`(() => { const box = document.getElementById('timeline-container'); box.scrollTop = Math.max(0, box.scrollHeight - box.clientHeight); return true; })()`);
    await sleep(80);
    if (shotDir) await capture('marquee-' + width + 'x' + height + '-undone.png');
    const undoSnap = await run('window.__mq.snap()');
    check(width + '×' + height + ' 删除后仅剩心 3 步、一次撤销恢复 10 步且启动轴不变',
      delSnap.loop.length === 3 && delSnap.startup.length === 4 && !delSnap.barOn &&
      undoSnap.loop.length === 10 && undoSnap.startup.length === 4 &&
      undoSnap.canUndo === false && undoSnap.canRedo === true &&
      undoSnap.selection.length === 0,
      JSON.stringify({ del: delSnap.loop.length, undo: undoSnap.loop.length }));
  }
  await resize(1180, 760);

  check('运行期间无未处理的页面脚本错误', pageErrors.length === 0, pageErrors.join(' | '));

  console.log('\n' + '-'.repeat(56));
  console.log(`分轨鼠标框选集成测试: ${pass + fail} 项 · 通过 ${pass} · 失败 ${fail}`);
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
    if (cdpAttached && win && win.webContents.debugger.isAttached()) {
      try { win.webContents.debugger.detach(); } catch (err) { /* ignore */ }
    }
    app.exit(fail ? 1 : 0);
  });
