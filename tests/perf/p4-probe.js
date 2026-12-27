/* ============================================================
 * P4 新交互残留诊断探针（Electron 主进程，独立运行，不加入默认测试）
 *
 *   .\node_modules\.bin\electron.cmd tests/perf/p4-probe.js [--out=path]
 *
 * 按固定轮次检查近期新增交互的 DOM / 监听器 / 定时器 / 动画帧 /
 * 观察器 / 指针捕获 / 草稿写入残留；使用临时 userData 与合成轴。
 * ============================================================ */

'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const { app, BrowserWindow } = require('electron');

const ROOT = path.resolve(__dirname, '..', '..');
const PAGE = path.join(ROOT, 'index.html');
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'wwaxis-p4-probe-'));
app.setPath('userData', path.join(TMP, 'userData'));
process.env.WW_AXIS_DATA_DIR = path.join(TMP, 'data');

const ARGS = process.argv.slice(2);
const OUT = (() => {
  const hit = ARGS.find(item => item.startsWith('--out='));
  return hit ? hit.slice('--out='.length) : '';
})();

const TEAM = ['xin', 'aemeath', 'luosela'];
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const round1 = v => Math.round(v * 10) / 10;
const wsKB = m => (m && m.memory && m.memory.workingSetSize) || 0;
const privKB = m => (m && m.memory && m.memory.privateBytes) || 0;

function collectProcesses() {
  const metrics = app.getAppMetrics() || [];
  const sum = types => metrics.filter(m => types.includes(m.type)).reduce((s, m) => s + wsKB(m), 0);
  const sumPriv = types => metrics.filter(m => types.includes(m.type)).reduce((s, m) => s + privKB(m), 0);
  return {
    memoryMB: round1((sum(['Browser']) + sum(['Tab'])) / 1024),
    memoryAllMB: round1(metrics.reduce((s, m) => s + wsKB(m), 0) / 1024),
    privateMB: round1((sumPriv(['Browser']) + sumPriv(['Tab'])) / 1024)
  };
}

const PAGE_SAMPLE = `(() => {
  const p = window.__p4 || { timers: new Set(), intervals: new Set(), rafs: new Set(),
    observers: { io: new Set(), ro: new Set(), mo: new Set() }, captures: new Set(), saves: 0, selectionEvents: 0 };
  const box = document.getElementById('timeline-container');
  const menu = document.querySelector('.ae-step-menu');
  return {
    domNodes: document.querySelectorAll('*').length,
    timelineNodes: box ? box.querySelectorAll('*').length : 0,
    marqueeBoxes: document.querySelectorAll('.lane-marquee-box').length,
    marqueeHits: document.querySelectorAll('.marquee-hit').length,
    marqueeActive: !!(box && box.classList.contains('lane-marquee-active')),
    ghosts: document.querySelectorAll('.lane-avatar-ghost').length,
    slotDragging: document.querySelectorAll('.slot-dragging, .slot-pressing').length,
    menuOpen: !!(menu && menu.classList.contains('on')),
    modalOpen: document.querySelectorAll('.modal-overlay.on').length,
    saves: p.saves,
    selectionEvents: p.selectionEvents,
    timers: p.timers.size,
    intervals: p.intervals.size,
    rafs: p.rafs.size,
    observers: { io: p.observers.io.size, ro: p.observers.ro.size, mo: p.observers.mo.size },
    captures: p.captures.size
  };
})()`;

async function withDebugger(win, fn) {
  let attached = false;
  try { win.webContents.debugger.attach('1.3'); attached = true; } catch (err) { /* 已附加 */ }
  try { return await fn(attached); } finally {
    if (attached) { try { win.webContents.debugger.detach(); } catch (err) { /* 已断开 */ } }
  }
}

async function collectGarbage(win) {
  await withDebugger(win, async attached => {
    if (!attached) return;
    try {
      await win.webContents.debugger.sendCommand('HeapProfiler.enable');
      await win.webContents.debugger.sendCommand('HeapProfiler.collectGarbage');
    } catch (err) { /* 忽略 */ }
  });
  await sleep(650);
}

async function snapshot(win, withGc) {
  if (withGc) await collectGarbage(win);
  const page = await win.webContents.executeJavaScript(PAGE_SAMPLE);
  let counters = null;
  let heap = null;
  await withDebugger(win, async attached => {
    if (!attached) return;
    try { counters = await win.webContents.debugger.sendCommand('Memory.getDOMCounters'); } catch (err) { /* 忽略 */ }
    try {
      const usage = await win.webContents.debugger.sendCommand('Runtime.getHeapUsage');
      if (usage) heap = round1((usage.usedSize || 0) / 1048576);
    } catch (err) { /* 忽略 */ }
  });
  return Object.assign(collectProcesses(), {
    page,
    listeners: counters ? counters.jsEventListeners : null,
    cdpNodes: counters ? counters.nodes : null,
    heapMB: heap
  });
}

const run = (win, script) => win.webContents.executeJavaScript(script);
const FRAMES = `
  const frames = n => new Promise(resolve => {
    let left = n;
    const step = () => { left -= 1; if (left <= 0) resolve(true); else requestAnimationFrame(step); };
    requestAnimationFrame(step);
  });
`;

async function waitReady(win, timeout) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    try {
      const ready = await run(win, `!!document.querySelector('.char-item') &&
        typeof Timeline !== 'undefined' &&
        document.getElementById('timeline-container').childElementCount > 0`);
      if (ready) return;
    } catch (err) { /* 初始化中 */ }
    await sleep(120);
  }
  throw new Error('页面初始化超时');
}

function longAxisScript(kind) {
  if (kind === 'skills200') {
    return `Array.from({ length: 200 }, (_, i) => ({ type: 'skill', charId: ${JSON.stringify(TEAM)}[i % 3],
      action: ['normal', 'resonance', 'echo', 'ultimate'][i % 4], duration: 0.8 }))`;
  }
  return `Array.from({ length: 40 }, (_, g) => {
    const char = ${JSON.stringify(TEAM)}[g % 3];
    return [{ type: 'switch', to: char }].concat(
      ['normal', 'resonance', 'echo', 'ultimate'].map(action => ({ type: 'skill', charId: char, action })));
  }).flat()`;
}

function loadAxisScript(mode, stepsExpr, startupExpr) {
  return `(async () => {
    ${FRAMES}
    if (typeof AppShell !== 'undefined' && AppShell.showPage &&
        !document.querySelector('.page-editor.active')) AppShell.showPage('editor');
    App.applyTeam(${JSON.stringify(TEAM)});
    if (Timeline.getViewMode() !== ${JSON.stringify(mode)}) {
      const btn = document.querySelector('#mode-toggle [data-mode="${mode}"]');
      if (!btn) throw new Error('缺少视图按钮: ' + ${JSON.stringify(mode)});
      btn.click();
    }
    Timeline.load({ startupSteps: ${startupExpr || '[]'}, loopSteps: ${stepsExpr} }, { active: 'loop' });
    await frames(3);
    return Timeline.getLoopSteps().length;
  })()`;
}

const TEAM_AXIS = `[
  { type: 'skill', charId: 'xin', action: 'normal', duration: 0.3 },
  { type: 'note', text: '等 CD', duration: 0.5 },
  { type: 'switch', to: 'aemeath', duration: 0.5 },
  { type: 'skill', charId: 'aemeath', action: 'resonance', duration: 1.6 },
  { type: 'skill', charId: 'luosela', action: 'normal', duration: 0.3 },
  { type: 'skill', charId: 'lili', action: 'echo', duration: 1.2 }
]`;

async function runScenario(win, name, config) {
  await config.prepare();
  await sleep(200);
  const before = await snapshot(win, true);
  const checkpoints = { before };
  let round = 0;
  const rounds = async count => {
    for (let i = 0; i < count; i += 1) {
      await config.round(round);
      round += 1;
    }
  };
  await rounds(1);
  checkpoints.first = await snapshot(win, false);
  if (config.rounds > 5) await rounds(4);
  checkpoints.warm = await snapshot(win, false);
  await rounds(Math.max(0, config.rounds - round));
  await sleep(config.settle || 150);
  checkpoints.end = await snapshot(win, false);
  await sleep(config.idleWait || 450);
  checkpoints.idle = await snapshot(win, true);
  return { name, rounds: config.rounds, checkpoints };
}

function summarizeItem(item) {
  const c = item.checkpoints;
  const b = c.before;
  const e = c.end;
  const i = c.idle;
  const w = c.warm;
  return {
    rounds: item.rounds,
    beforeToFirst: {
      memoryMB: round1(c.first.memoryMB - b.memoryMB),
      domNodes: c.first.page.domNodes - b.page.domNodes,
      listeners: (c.first.listeners || 0) - (b.listeners || 0),
      saves: c.first.page.saves - b.page.saves
    },
    warmToEnd: {
      memoryMB: round1(e.memoryMB - w.memoryMB),
      privateMB: round1(e.privateMB - w.privateMB),
      domNodes: e.page.domNodes - w.page.domNodes,
      listeners: (e.listeners || 0) - (w.listeners || 0),
      cdpNodes: (e.cdpNodes || 0) - (w.cdpNodes || 0),
      saves: e.page.saves - w.page.saves
    },
    beforeToIdle: {
      memoryMB: round1(i.memoryMB - b.memoryMB),
      privateMB: round1(i.privateMB - b.privateMB),
      domNodes: i.page.domNodes - b.page.domNodes,
      timelineNodes: i.page.timelineNodes - b.page.timelineNodes,
      listeners: (i.listeners || 0) - (b.listeners || 0),
      cdpNodes: (i.cdpNodes || 0) - (b.cdpNodes || 0),
      heapMB: round1((i.heapMB || 0) - (b.heapMB || 0)),
      saves: i.page.saves - b.page.saves,
      selectionEvents: i.page.selectionEvents - b.page.selectionEvents,
      timers: i.page.timers - b.page.timers,
      intervals: i.page.intervals - b.page.intervals,
      rafs: i.page.rafs - b.page.rafs,
      observers: {
        io: i.page.observers.io - b.page.observers.io,
        ro: i.page.observers.ro - b.page.observers.ro,
        mo: i.page.observers.mo - b.page.observers.mo
      },
      captures: i.page.captures - b.page.captures,
      marqueeBoxes: i.page.marqueeBoxes,
      marqueeHits: i.page.marqueeHits,
      ghosts: i.page.ghosts,
      menuOpen: i.page.menuOpen,
      modalOpen: i.page.modalOpen
    }
  };
}

async function main() {
  const win = new BrowserWindow({
    width: 1180, height: 760, show: true, x: 40, y: 40,
    webPreferences: {
      contextIsolation: true, nodeIntegration: false, sandbox: true,
      spellcheck: false, backgroundThrottling: false
    }
  });
  win.setIgnoreMouseEvents(true);
  win.setAlwaysOnTop(true, 'screen-saver');
  win.showInactive();
  await win.loadFile(PAGE);
  await run(win, `localStorage.setItem('wwaxis-first-run-v1','1');
    localStorage.setItem('wwaxis_editor_layout','studio'); true;`);
  await win.loadFile(PAGE);
  await waitReady(win, 15000);
  await sleep(400);

  await run(win, `(() => {
    const p = window.__p4 = { timers: new Set(), intervals: new Set(), rafs: new Set(),
      observers: { io: new Set(), ro: new Set(), mo: new Set() }, captures: new Set(), saves: 0, selectionEvents: 0 };
    const st = window.setTimeout.bind(window);
    const ct = window.clearTimeout.bind(window);
    window.setTimeout = function (fn, ms, ...args) {
      let id;
      const wrapped = typeof fn === 'function'
        ? function (...a) { p.timers.delete(id); return fn.apply(this, a); } : fn;
      id = st(wrapped, ms, ...args);
      p.timers.add(id);
      return id;
    };
    window.clearTimeout = function (id) { p.timers.delete(id); return ct(id); };
    const si = window.setInterval.bind(window);
    const ci = window.clearInterval.bind(window);
    window.setInterval = function (fn, ms, ...args) {
      const id = si(fn, ms, ...args);
      p.intervals.add(id);
      return id;
    };
    window.clearInterval = function (id) { p.intervals.delete(id); return ci(id); };
    const raf = window.requestAnimationFrame.bind(window);
    const caf = window.cancelAnimationFrame.bind(window);
    window.requestAnimationFrame = function (fn) {
      let id;
      id = raf(function (t) { p.rafs.delete(id); return fn(t); });
      p.rafs.add(id);
      return id;
    };
    window.cancelAnimationFrame = function (id) { p.rafs.delete(id); return caf(id); };
    const wrapObserver = (name, key) => {
      const Orig = window[name];
      if (typeof Orig !== 'function') return;
      function Wrapped(cb, opts) {
        const obs = new Orig(cb, opts);
        p.observers[key].add(obs);
        const disc = obs.disconnect.bind(obs);
        obs.disconnect = function () { p.observers[key].delete(obs); return disc(); };
        return obs;
      }
      Wrapped.prototype = Orig.prototype;
      window[name] = Wrapped;
    };
    wrapObserver('IntersectionObserver', 'io');
    wrapObserver('ResizeObserver', 'ro');
    wrapObserver('MutationObserver', 'mo');
    const spc = Element.prototype.setPointerCapture;
    const rpc = Element.prototype.releasePointerCapture;
    if (spc) Element.prototype.setPointerCapture = function (id) {
      const result = spc.call(this, id);
      p.captures.add(this);
      return result;
    };
    if (rpc) Element.prototype.releasePointerCapture = function (id) {
      try { return rpc.call(this, id); } finally { p.captures.delete(this); }
    };
    document.addEventListener('lostpointercapture', e => p.captures.delete(e.target), true);
    const origSave = Storage.saveDraft;
    Storage.saveDraft = function (...args) { p.saves += 1; return origSave.apply(this, args); };
    document.addEventListener('ww:selection-changed', () => { p.selectionEvents += 1; });
    return true;
  })()`);

  const results = [];

  results.push(await runScenario(win, 'switchViews30', {
    rounds: 30,
    prepare: async () => { await run(win, loadAxisScript('lanes', longAxisScript('typical'))); },
    round: async () => {
      await run(win, `(async () => {
        ${FRAMES}
        for (const mode of ['keys', 'lanes', 'flat', 'time']) {
          if (Timeline.getViewMode() === mode) continue;
          document.querySelector('#mode-toggle [data-mode="' + mode + '"]').click();
          await frames(2);
        }
        return true;
      })()`);
    },
    idleWait: 4600
  }));

  results.push(await runScenario(win, 'editTime200x40', {
    rounds: 40,
    prepare: async () => { await run(win, loadAxisScript('time', longAxisScript('skills200'))); },
    round: async index => {
      await run(win, `(async () => {
        ${FRAMES}
        const total = Timeline.getLoopSteps().length;
        const at = ${index} % Math.min(total, 8);
        Timeline.setStepDuration('loop', at, 0.5 + (${index} % 5) * 0.1);
        Timeline.setStepDuration('loop', at, 0.7 + (${index} % 4) * 0.1);
        Timeline.undo();
        Timeline.undo();
        Timeline.redo();
        Timeline.redo();
        await frames(1);
        return true;
      })()`);
    },
    idleWait: 700
  }));

  results.push(await runScenario(win, 'marquee50', {
    rounds: 50,
    prepare: async () => { await run(win, loadAxisScript('lanes', TEAM_AXIS)); },
    round: async index => {
      const cancel = index % 2 === 0;
      await run(win, `(async () => {
        ${FRAMES}
        const box = document.getElementById('timeline-container');
        const track = box.querySelector('.lane-track');
        const rail = box.querySelector('.lane-rail').getBoundingClientRect();
        const boxRect = box.getBoundingClientRect();
        const trackRect = track.getBoundingClientRect();
        const summary = box.querySelector('.tl-summary');
        const top = Math.max(trackRect.top + 34, summary ? summary.getBoundingClientRect().bottom : boxRect.top) + 4;
        const y = top + 12;
        const sx = rail.right + 12;
        const ex = sx + 120;
        const opts = (x, yy, buttons) => ({ bubbles: true, cancelable: true, pointerId: 5,
          pointerType: 'mouse', isPrimary: true, button: 0, buttons, clientX: x, clientY: yy });
        track.dispatchEvent(new PointerEvent('pointerdown', opts(sx, y, 1)));
        window.dispatchEvent(new PointerEvent('pointermove', opts(ex, y + 10, 1)));
        await frames(1);
        if (${cancel}) {
          window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
        } else {
          window.dispatchEvent(new PointerEvent('pointerup', opts(ex, y + 10, 0)));
          Timeline.clearSelection();
        }
        await frames(2);
        return true;
      })()`);
    },
    idleWait: 450
  }));

  results.push(await runScenario(win, 'modalSwitch20', {
    rounds: 20,
    prepare: async () => {
      await run(win, loadAxisScript('lanes', TEAM_AXIS));
      await run(win, `(async () => {
        ${FRAMES}
        const avatar = document.querySelector('.lane-avatar[data-char-id="xin"]');
        if (avatar) avatar.click();
        await frames(2);
        return true;
      })()`);
    },
    round: async index => {
      const mode = index % 2 === 0 ? 'electro' : 'concert';
      await run(win, `(async () => {
        ${FRAMES}
        const btn = document.querySelector('.character-modes[data-mode-char="xin"] button[data-mode="${mode}"]');
        if (btn) btn.click();
        await frames(2);
        return true;
      })()`);
    },
    idleWait: 700
  }));

  results.push(await runScenario(win, 'avatarDrag20', {
    rounds: 20,
    prepare: async () => { await run(win, loadAxisScript('lanes', TEAM_AXIS)); },
    round: async index => {
      const swap = index % 2 === 1;
      await run(win, `(async () => {
        ${FRAMES}
        const fromBtn = document.querySelector('.lane-avatar[data-slot="0"]');
        const toBtn = document.querySelector('.lane-avatar[data-slot="1"]');
        if (!fromBtn || !toBtn) return false;
        const fr = fromBtn.getBoundingClientRect();
        const tr = toBtn.getBoundingClientRect();
        const fx = fr.left + fr.width / 2;
        const fy = fr.top + fr.height / 2;
        const tx = tr.left + tr.width / 2;
        const ty = tr.top + tr.height / 2;
        const opts = (x, y, buttons) => ({ bubbles: true, cancelable: true, pointerId: 9,
          pointerType: 'mouse', isPrimary: true, button: 0, buttons, clientX: x, clientY: y });
        fromBtn.dispatchEvent(new PointerEvent('pointerdown', opts(fx, fy, 1)));
        await new Promise(resolve => setTimeout(resolve, 300));
        fromBtn.dispatchEvent(new PointerEvent('pointermove', opts(tx, ty, 1)));
        if (${swap}) {
          fromBtn.dispatchEvent(new PointerEvent('pointerup', opts(tx, ty, 0)));
          await frames(2);
        } else {
          window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
          await frames(1);
        }
        return true;
      })()`);
    },
    idleWait: 3000
  }));

  results.push(await runScenario(win, 'batchMenu20', {
    rounds: 20,
    prepare: async () => {
      await run(win, loadAxisScript('lanes', TEAM_AXIS));
      await run(win, `Timeline.setSelection([{ segment: 'loop', index: 0 }, { segment: 'loop', index: 1 }]); true`);
    },
    round: async () => {
      await run(win, `(async () => {
        ${FRAMES}
        const card = document.querySelector('#timeline-container .lane-step[data-index="0"]');
        if (card) {
          const r = card.getBoundingClientRect();
          card.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true,
            button: 2, clientX: r.left + r.width / 2, clientY: r.top + r.height / 2 }));
        }
        await frames(1);
        document.body.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true,
          button: 0, clientX: 1, clientY: 1 }));
        await frames(1);
        return true;
      })()`);
    },
    idleWait: 450
  }));

  const report = {
    size: [1180, 760],
    team: TEAM,
    items: results.map(item => ({
      name: item.name,
      rounds: item.rounds,
      checkpoints: item.checkpoints,
      summary: summarizeItem(item)
    })),
    at: new Date().toISOString()
  };
  if (OUT) {
    fs.mkdirSync(path.dirname(OUT), { recursive: true });
    fs.writeFileSync(OUT, JSON.stringify(report, null, 2), 'utf8');
  }
  console.log('P4_RESULT ' + JSON.stringify(report));
  app.exit(0);
}

app.on('window-all-closed', () => {});
app.whenReady().then(main).catch(err => {
  console.error('P4_ERROR ' + (err && err.stack ? err.stack : err));
  app.exit(1);
});
