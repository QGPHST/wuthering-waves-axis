/* ============================================================
 * P3 热点诊断探针（Electron 主进程，独立运行，不加入默认测试）
 *
 *   .\node_modules\.bin\electron.cmd tests/perf/p3-probe.js [--out=path]
 *
 * 按场景量化候选热点，供 P3 取舍与前后对照（所有数据来自临时 userData + 合成轴）:
 *   keysTypical   按键谱 40 组 × 5 步（200 步典型长轴，虚拟挂载）
 *   keysSingle    按键谱单一超长组：同角色连续 200 步（当前回退完整挂载）
 *   keysNotes     按键谱 198 条注释 + 2 步技能（注释组超长，当前回退完整挂载）
 *   keysBoundary  79/80 步与 40/41 步分组临界挂载数
 *   timeEdit      200 步时间轴视图连续编辑 / 撤销重做 40 轮
 *
 * 说明: GC 读数仅用于归因；自然峰值同步记录；不修改产品运行参数。
 * ============================================================ */

'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const { app, BrowserWindow } = require('electron');

const ROOT = path.resolve(__dirname, '..', '..');
const PAGE = path.join(ROOT, 'index.html');
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'wwaxis-p3-probe-'));
app.setPath('userData', path.join(TMP, 'userData'));
process.env.WW_AXIS_DATA_DIR = path.join(TMP, 'data');

const ARGS = process.argv.slice(2);
const OUT = (() => {
  const hit = ARGS.find(item => item.startsWith('--out='));
  return hit ? hit.slice('--out='.length) : '';
})();

const TEAM = ['camellya', 'sanhua', 'shorekeeper'];
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const round1 = value => Math.round(value * 10) / 10;
const wsKB = metric => (metric && metric.memory && metric.memory.workingSetSize) || 0;
const privKB = metric => (metric && metric.memory && metric.memory.privateBytes) || 0;

function collectProcesses() {
  const metrics = app.getAppMetrics() || [];
  const sum = types => metrics.filter(m => types.includes(m.type)).reduce((s, m) => s + wsKB(m), 0);
  const sumPriv = types => metrics.filter(m => types.includes(m.type)).reduce((s, m) => s + privKB(m), 0);
  const main = sum(['Browser']);
  const renderer = sum(['Tab']);
  const gpu = sum(['GPU']);
  const utility = sum(['Utility']);
  const total = metrics.reduce((s, m) => s + wsKB(m), 0);
  return {
    memoryMB: round1((main + renderer) / 1024),
    memoryAllMB: round1(total / 1024),
    memoryMainMB: round1(main / 1024),
    memoryRendererMB: round1(renderer / 1024),
    memoryGpuMB: round1(gpu / 1024),
    memoryUtilityMB: round1(utility / 1024),
    privateMB: round1((sumPriv(['Browser']) + sumPriv(['Tab'])) / 1024),
    privateMainMB: round1(sumPriv(['Browser']) / 1024),
    privateRendererMB: round1(sumPriv(['Tab']) / 1024),
    privateGpuMB: round1(sumPriv(['GPU']) / 1024),
    rendererCount: metrics.filter(m => m.type === 'Tab').length
  };
}

const PAGE_SAMPLE = `(() => {
  const round = v => Math.round(v * 10) / 10;
  const box = document.getElementById('timeline-container');
  const keysBoard = box ? box.querySelector('.keys-board') : null;
  const timeTrack = box ? box.querySelector('.time-track') : null;
  const imgs = Array.from(document.images || []);
  const loaded = imgs.filter(img => img.complete && img.naturalWidth > 0);
  const mem = performance.memory || null;
  return {
    mode: typeof Timeline !== 'undefined' ? Timeline.getViewMode() : '',
    domNodes: document.querySelectorAll('*').length,
    timelineNodes: box ? box.querySelectorAll('*').length : 0,
    keysSteps: box ? box.querySelectorAll('.keys-board .keys-step').length : 0,
    keysGroups: keysBoard ? keysBoard.querySelectorAll('.keys-group').length : 0,
    keysLogical: keysBoard && keysBoard.dataset.total ? Number(keysBoard.dataset.total) : 0,
    keysVirtual: !!(keysBoard && keysBoard.dataset.virtual === '1'),
    keysMountedGroups: keysBoard
      ? Array.from(keysBoard.querySelectorAll('.keys-group')).filter(g => g.dataset.mounted === '1').length : 0,
    keysBoardHeight: keysBoard ? keysBoard.offsetHeight : 0,
    keysScrollHeight: box ? box.scrollHeight : 0,
    timeCards: timeTrack ? timeTrack.querySelectorAll('.time-block').length : 0,
    timeRulerTicks: box ? box.querySelectorAll('.time-tick').length : 0,
    timeTrackWidth: timeTrack ? Math.round(timeTrack.getBoundingClientRect().width) : 0,
    images: imgs.length,
    imagesLoaded: loaded.length,
    decodedPixels: loaded.reduce((sum, img) => sum + img.naturalWidth * img.naturalHeight, 0),
    perfHeapMB: mem ? round(mem.usedJSHeapSize / 1048576) : null
  };
})()`;

async function withDebugger(win, fn) {
  let attached = false;
  try {
    win.webContents.debugger.attach('1.3');
    attached = true;
  } catch (err) { /* 已附加或不可用 */ }
  try {
    return await fn(attached);
  } finally {
    if (attached) {
      try { win.webContents.debugger.detach(); } catch (err) { /* 已断开 */ }
    }
  }
}

async function cdpInfo(win) {
  const info = { counters: null, heap: null };
  await withDebugger(win, async attached => {
    if (!attached) return;
    try { info.counters = await win.webContents.debugger.sendCommand('Memory.getDOMCounters'); } catch (err) { /* 忽略 */ }
    try {
      const usage = await win.webContents.debugger.sendCommand('Runtime.getHeapUsage');
      if (usage) {
        info.heap = { usedMB: round1((usage.usedSize || 0) / 1048576), totalMB: round1((usage.totalSize || 0) / 1048576) };
      }
    } catch (err) { /* 忽略 */ }
  });
  return info;
}

async function collectGarbage(win) {
  await withDebugger(win, async attached => {
    if (!attached) return;
    try {
      await win.webContents.debugger.sendCommand('HeapProfiler.enable');
      await win.webContents.debugger.sendCommand('HeapProfiler.collectGarbage');
    } catch (err) { /* 忽略 */ }
  });
  await sleep(700);
}

async function snapshot(win, withGc) {
  if (withGc) await collectGarbage(win);
  const page = await win.webContents.executeJavaScript(PAGE_SAMPLE);
  const cdp = await cdpInfo(win);
  return Object.assign(collectProcesses(), {
    page,
    jsHeapUsedMB: cdp.heap ? cdp.heap.usedMB : null,
    jsHeapTotalMB: cdp.heap ? cdp.heap.totalMB : null,
    listeners: cdp.counters ? cdp.counters.jsEventListeners : null,
    cdpNodes: cdp.counters ? cdp.counters.nodes : null
  });
}

const run = (win, script) => win.webContents.executeJavaScript(script);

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

const FRAMES = `
  const frames = n => new Promise(resolve => {
    let left = n;
    const step = () => { left -= 1; if (left <= 0) resolve(true); else requestAnimationFrame(step); };
    requestAnimationFrame(step);
  });
`;

function switchModeSnippet(mode) {
  return `if (Timeline.getViewMode() !== ${JSON.stringify(mode)}) {
    const btn = document.querySelector('#mode-toggle [data-mode="${mode}"]');
    if (!btn) throw new Error('缺少视图按钮: ${mode}');
    btn.click();
  }`;
}

function keysFixtureScript(kind) {
  return `(async () => {
    ${FRAMES}
    const team = ${JSON.stringify(TEAM)};
    let loopSteps = [];
    if (${JSON.stringify(kind)} === 'typical') {
      const actions = ['normal', 'resonance', 'echo', 'ultimate'];
      for (let g = 0; g < 40; g += 1) {
        const char = team[g % 3];
        loopSteps.push({ type: 'switch', to: char });
        for (let k = 0; k < 4; k += 1) loopSteps.push({ type: 'skill', charId: char, action: actions[k] });
      }
    } else if (${JSON.stringify(kind)} === 'single') {
      for (let i = 0; i < 200; i += 1) {
        loopSteps.push({ type: 'skill', charId: 'camellya', action: i % 3 === 0 ? 'normal' : (i % 3 === 1 ? 'resonance' : 'echo') });
      }
    } else if (${JSON.stringify(kind)} === 'notes') {
      for (let i = 0; i < 198; i += 1) loopSteps.push({ type: 'note', text: '注释 ' + (i + 1) });
      loopSteps.push({ type: 'skill', charId: 'camellya', action: 'resonance' });
      loopSteps.push({ type: 'skill', charId: 'camellya', action: 'echo' });
    }
    ${switchModeSnippet('keys')}
    Timeline.load({ startupSteps: [], loopSteps }, { active: 'loop' });
    await frames(3);
    return Timeline.getLoopSteps().length;
  })()`;
}

async function keysScenario(win, name, kind) {
  await run(win, keysFixtureScript(kind));
  await sleep(350);
  const before = await snapshot(win, false);
  // 真实滚到底部（触发虚拟窗口刷新）后采样，再回到顶部并 GC
  await run(win, `(async () => {
    ${FRAMES}
    const box = document.getElementById('timeline-container');
    box.scrollTop = box.scrollHeight;
    await frames(4);
    return true;
  })()`);
  await sleep(200);
  const bottom = await snapshot(win, false);
  const gc = await snapshot(win, true);
  const scrollResult = await run(win, `(async () => {
    ${FRAMES}
    const box = document.getElementById('timeline-container');
    box.scrollTop = 0;
    await frames(2);
    return true;
  })()`);
  return { name, kind, before, bottom, gc, scrollResult };
}

async function boundaryScenario(win) {
  const results = {};
  // 79 / 80 / 81 步（同一角色连续）与 40 / 41 步单组
  const build = (count) => Array.from({ length: count }, (_, i) => (
    { type: 'skill', charId: 'camellya', action: i % 2 ? 'normal' : 'resonance' }
  ));
  const cases2 = [
    ['single-79', build(79)],
    ['single-80', build(80)],
    ['single-81', build(81)],
    ['single-41', build(41)],
    ['single-40', build(40)],
    ['typical-200', Array.from({ length: 40 }, (_, g) => {
      const char = ['camellya', 'sanhua', 'shorekeeper'][g % 3];
      return [{ type: 'switch', to: char }].concat(
        ['normal', 'resonance', 'echo', 'ultimate'].map(action => ({ type: 'skill', charId: char, action })));
    }).flat()]
  ];
  for (const [label, list] of cases2) {
    await run(win, `(async () => {
      ${FRAMES}
      ${switchModeSnippet('keys')}
      Timeline.load({ startupSteps: [], loopSteps: ${JSON.stringify(list)} }, { active: 'loop' });
      await frames(3);
      return true;
    })()`);
    await sleep(220);
    const s = await snapshot(win, false);
    results[label] = {
      keysSteps: s.page.keysSteps, keysGroups: s.page.keysGroups, keysLogical: s.page.keysLogical,
      virtual: s.page.keysVirtual, keysMountedGroups: s.page.keysMountedGroups,
      timelineNodes: s.page.timelineNodes, domNodes: s.page.domNodes, listeners: s.listeners
    };
  }
  return results;
}

async function editScenario(win, opts) {
  const mode = opts.mode;
  const stepsKind = opts.steps || 'skills200';
  const rounds = opts.rounds || 40;
  const stepsScript = stepsKind === 'notes200'
    ? `Array.from({ length: 200 }, (_, i) => ({ type: 'note', text: '注释 ' + (i + 1), duration: 0.8 }))`
    : (stepsKind === 'skills10'
      ? `Array.from({ length: 10 }, (_, i) => ({ type: 'skill', charId: ${JSON.stringify(TEAM)}[i % 3], action: ['normal', 'resonance', 'echo', 'ultimate'][i % 4], duration: 0.8 }))`
      : (stepsKind === 'typical200'
        ? `Array.from({ length: 40 }, (_, g) => { const char = ${JSON.stringify(TEAM)}[g % 3]; return [{ type: 'switch', to: char }].concat(['normal', 'resonance', 'echo', 'ultimate'].map(action => ({ type: 'skill', charId: char, action, duration: 0.8 }))); }).flat()`
        : `Array.from({ length: 200 }, (_, i) => ({ type: 'skill', charId: ${JSON.stringify(TEAM)}[i % 3], action: ['normal', 'resonance', 'echo', 'ultimate'][i % 4], duration: 0.8 }))`));
  await run(win, `(async () => {
    ${FRAMES}
    const loopSteps = ${stepsScript};
    ${switchModeSnippet(mode)}
    Timeline.load({ startupSteps: [], loopSteps }, { active: 'loop' });
    await frames(3);
    return true;
  })()`);
  await sleep(350);
  const before = await snapshot(win, true);
  const peaks = { memoryMB: 0, memoryAllMB: 0, privateMB: 0 };
  for (let r = 0; r < rounds; r += 1) {
    await run(win, `(() => {
      const total = Timeline.getLoopSteps().length;
      const at = ${r} % Math.min(total, 8);
      Timeline.setStepDuration('loop', at, 0.5 + (${r} % 5) * 0.1);
      Timeline.setStepDuration('loop', at, 0.7 + (${r} % 4) * 0.1);
      Timeline.undo();
      Timeline.undo();
      Timeline.redo();
      Timeline.redo();
      return Timeline.getLoopSteps().length;
    })()`);
    const proc = collectProcesses();
    if (proc.memoryMB > peaks.memoryMB) peaks.memoryMB = proc.memoryMB;
    if (proc.memoryAllMB > peaks.memoryAllMB) peaks.memoryAllMB = proc.memoryAllMB;
    if (proc.privateMB > peaks.privateMB) peaks.privateMB = proc.privateMB;
  }
  const end = await snapshot(win, false);
  await sleep(300);
  const idle = await snapshot(win, true);
  return {
    mode, steps: stepsKind, rounds,
    before, end, idle,
    peaks,
    growth: {
      beforeToIdleMemoryMB: round1(idle.memoryMB - before.memoryMB),
      beforeToIdleAllMB: round1(idle.memoryAllMB - before.memoryAllMB),
      beforeToIdlePrivateMB: round1(idle.privateMB - before.privateMB),
      beforeToIdleHeapMB: round1((idle.jsHeapUsedMB || 0) - (before.jsHeapUsedMB || 0)),
      beforeToIdleDom: idle.page.domNodes - before.page.domNodes,
      beforeToIdleListeners: (idle.listeners || 0) - (before.listeners || 0),
      beforeToIdleNodes: (idle.cdpNodes || 0) - (before.cdpNodes || 0)
    }
  };
}

async function renderCountScenario(win, mode, stepsKind) {
  const stepsScript = stepsKind === 'skills10'
    ? `Array.from({ length: 10 }, (_, i) => ({ type: 'skill', charId: ${JSON.stringify(TEAM)}[i % 3], action: ['normal', 'resonance', 'echo', 'ultimate'][i % 4], duration: 0.8 }))`
    : `Array.from({ length: 200 }, (_, i) => ({ type: 'skill', charId: ${JSON.stringify(TEAM)}[i % 3], action: ['normal', 'resonance', 'echo', 'ultimate'][i % 4], duration: 0.8 }))`;
  await run(win, `(async () => {
    ${FRAMES}
    const loopSteps = ${stepsScript};
    ${switchModeSnippet(mode)}
    Timeline.load({ startupSteps: [], loopSteps }, { active: 'loop' });
    await frames(3);
    window.__p3c = { cards: 0, renders: 0, analyze: 0, timeLayout: 0, timeRuler: 0 };
    window.__p3orig = {
      render: TimelineRender.render,
      createCard: TimelineTimeView.createCard,
      layout: TimelineTimeView.layout,
      buildRuler: TimelineTimeView.buildRuler,
      analyze: typeof StepWarnings !== 'undefined' ? StepWarnings.analyzeCurrent : null
    };
    const wrap = (obj, key, counter) => {
      const orig = obj[key];
      obj[key] = function (...args) {
        window.__p3c[counter] += 1;
        return orig.apply(this, args);
      };
    };
    wrap(TimelineRender, 'render', 'renders');
    wrap(TimelineTimeView, 'createCard', 'cards');
    wrap(TimelineTimeView, 'layout', 'timeLayout');
    wrap(TimelineTimeView, 'buildRuler', 'timeRuler');
    if (typeof StepWarnings !== 'undefined') wrap(StepWarnings, 'analyzeCurrent', 'analyze');
    return true;
  })()`);
  await sleep(200);
  const result = await run(win, `(() => {
    for (const k of Object.keys(window.__p3c)) window.__p3c[k] = 0;
    Timeline.setStepDuration('loop', 0, 1.3);
    const counts = Object.assign({}, window.__p3c);
    Timeline.undo();
    TimelineRender.render = window.__p3orig.render;
    TimelineTimeView.createCard = window.__p3orig.createCard;
    TimelineTimeView.layout = window.__p3orig.layout;
    TimelineTimeView.buildRuler = window.__p3orig.buildRuler;
    if (window.__p3orig.analyze) StepWarnings.analyzeCurrent = window.__p3orig.analyze;
    return counts;
  })()`);
  return result;
}

async function scrollFpsScenario(win, mode, stepsKind) {
  const stepsScript = stepsKind === 'single200'
    ? `Array.from({ length: 200 }, (_, i) => ({ type: 'skill', charId: 'camellya', action: i % 2 ? 'normal' : 'resonance' }))`
    : (stepsKind === 'notes200'
      ? `Array.from({ length: 198 }, (_, i) => ({ type: 'note', text: '注释 ' + (i + 1) })).concat([{ type: 'skill', charId: 'camellya', action: 'resonance' }, { type: 'skill', charId: 'camellya', action: 'echo' }])`
      : (stepsKind === 'typical200'
        ? `Array.from({ length: 40 }, (_, g) => {
            const char = ${JSON.stringify(TEAM)}[g % 3];
            return [{ type: 'switch', to: char }].concat(
              ['normal', 'resonance', 'echo', 'ultimate'].map(action => ({ type: 'skill', charId: char, action })));
          }).flat()`
        : `Array.from({ length: 200 }, (_, i) => ({ type: 'skill', charId: ${JSON.stringify(TEAM)}[i % 3], action: ['normal', 'resonance', 'echo', 'ultimate'][i % 4], duration: 0.8 }))`));
  await run(win, `(async () => {
    ${FRAMES}
    const loopSteps = ${stepsScript};
    ${switchModeSnippet(mode)}
    Timeline.load({ startupSteps: [], loopSteps }, { active: 'loop' });
    await frames(3);
    return true;
  })()`);
  await sleep(250);
  return run(win, `new Promise(resolve => {
    const box = document.getElementById('timeline-container');
    const vertical = ${JSON.stringify(mode === 'keys')};
    const prop = vertical ? 'scrollTop' : 'scrollLeft';
    const max = Math.max(0, vertical ? box.scrollHeight - box.clientHeight : box.scrollWidth - box.clientWidth);
    const dist = Math.min(max, 1100);
    const windowMs = 2000;
    const speed = dist / (windowMs - 120);
    box[prop] = 0;
    requestAnimationFrame(() => {
      let frames = 0;
      let last = performance.now();
      let maxGap = 0;
      let longFrames = 0;
      const started = performance.now();
      const tick = now => {
        frames += 1;
        const gap = now - last;
        last = now;
        if (gap > maxGap) maxGap = gap;
        if (gap > 20) longFrames += 1;
        box[prop] = Math.min(max, (now - started) * speed);
        if (now - started < windowMs) requestAnimationFrame(tick);
        else {
          const elapsed = now - started;
          resolve({
            mode: ${JSON.stringify(mode)}, steps: ${JSON.stringify(stepsKind)},
            fps: Math.round(frames / (elapsed / 1000) * 10) / 10,
            frames, windowMs: Math.round(elapsed),
            maxFrameGapMs: Math.round(maxGap * 10) / 10,
            longFrames, maxScroll: max, scrollDistance: Math.round(dist),
            hidden: document.hidden, visibility: document.visibilityState,
            mounted: box.querySelectorAll('.lane-step, .keys-step, .time-block, .tl-step').length
          });
        }
      };
      requestAnimationFrame(tick);
    });
  })`);
}

async function main() {
  const win = new BrowserWindow({
    width: 1180,
    height: 760,
    show: true,
    x: 40,
    y: 40,
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: false,
      backgroundThrottling: false
    }
  });
  win.setIgnoreMouseEvents(true);
  win.setAlwaysOnTop(true, 'screen-saver');
  win.showInactive();
  await win.loadFile(PAGE);
  await run(win, `
    localStorage.setItem('wwaxis-first-run-v1', '1');
    localStorage.setItem('wwaxis_editor_layout', 'studio');
    true;
  `);
  await win.loadFile(PAGE);
  await waitReady(win, 15000);
  await sleep(400);
  await run(win, `(async () => {
    ${FRAMES}
    App.applyTeam(${JSON.stringify(TEAM)});
    await frames(2);
    return true;
  })()`);

  const result = {};
  const onlyEdit = process.env.P3_PROBE_ONLY === 'edit';
  const onlyScroll = process.env.P3_PROBE_ONLY === 'scroll';
  if (!onlyEdit && !onlyScroll) {
    result.keysTypical = await keysScenario(win, 'keysTypical', 'typical');
    result.keysSingle = await keysScenario(win, 'keysSingle', 'single');
    result.keysNotes = await keysScenario(win, 'keysNotes', 'notes');
    result.keysBoundary = await boundaryScenario(win);
  }
  if (process.env.P3_PROTOTYPE_REUSE === '1') {
    await run(win, `(() => {
      const orig = TimelineTimeView.createCard;
      const cache = new Map();
      TimelineTimeView.createCard = function (options) {
        const key = options.segment + ':' + options.index;
        let el = cache.get(key);
        if (el && el.dataset.p3Step === String(options.step && options.step.id || '')) {
          el.classList.remove('current', 'selected', 'has-warning');
          el.querySelectorAll('.step-warn-badge').forEach(node => node.remove());
          return el;
        }
        el = orig.call(this, options);
        el.dataset.p3Step = String(options.step && options.step.id || '');
        cache.set(key, el);
        return el;
      };
      return true;
    })()`);
  }
  if (!onlyScroll) result.timeEdit = await editScenario(win, { mode: 'time', steps: 'skills200' });
  if (!onlyScroll) result.keysEdit200 = await editScenario(win, { mode: 'keys', steps: 'typical200' });
  if (!onlyEdit) {
    result.scrollKeysTypical = await scrollFpsScenario(win, 'keys', 'typical200');
    result.scrollKeysSingle = await scrollFpsScenario(win, 'keys', 'single200');
    result.scrollKeysNotes = await scrollFpsScenario(win, 'keys', 'notes200');
    result.scrollTime200 = await scrollFpsScenario(win, 'time', 'skills200');
    result.scrollFlat200 = await scrollFpsScenario(win, 'flat', 'skills200');
    result.scrollLanes200 = await scrollFpsScenario(win, 'lanes', 'skills200');
  }
  if (!onlyEdit && !onlyScroll) {
    result.timeEditNotes = await editScenario(win, { mode: 'time', steps: 'notes200' });
    result.timeEdit10 = await editScenario(win, { mode: 'time', steps: 'skills10' });
    result.lanesEdit200 = await editScenario(win, { mode: 'lanes', steps: 'skills200' });
    result.flatEdit200 = await editScenario(win, { mode: 'flat', steps: 'skills200' });
    result.renderCountTime200 = await renderCountScenario(win, 'time', 'skills200');
    result.renderCountTime10 = await renderCountScenario(win, 'time', 'skills10');
    result.renderCountLanes200 = await renderCountScenario(win, 'lanes', 'skills200');
    result.renderCountFlat200 = await renderCountScenario(win, 'flat', 'skills200');
  }

  const report = { size: [1180, 760], team: TEAM, result, at: new Date().toISOString() };
  if (OUT) {
    fs.mkdirSync(path.dirname(OUT), { recursive: true });
    fs.writeFileSync(OUT, JSON.stringify(report, null, 2), 'utf8');
  }
  console.log('P3_RESULT ' + JSON.stringify(report));
  app.exit(0);
}

app.on('window-all-closed', () => {});
app.whenReady().then(main).catch(err => {
  console.error('P3_ERROR ' + (err && err.stack ? err.stack : err));
  app.exit(1);
});
