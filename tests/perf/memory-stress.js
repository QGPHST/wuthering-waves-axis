/* ============================================================
 * P1 内存压力与泄漏诊断（Electron 主进程）
 *
 * 按固定轮次反复执行真实交互，分别记录:
 *   首次(1 轮后) / 预热(5 轮后) / 结束(全部轮次后) / 空闲回收(GC + 等待)
 * 的进程内存、JS Heap、DOM 节点、事件监听器与图片数量；
 * 用于区分持续泄漏与正常的缓存 / 分配器预热。
 *
 * 运行: electron tests/perf/memory-stress.js [--out=path]
 * 输出: 一行 STRESS_RESULT {json}
 * ============================================================ */

'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const { app, BrowserWindow } = require('electron');

const ROOT = path.resolve(__dirname, '..', '..');
const PAGE = path.join(ROOT, 'index.html');
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'wwaxis-mem-stress-'));
app.setPath('userData', path.join(TMP, 'userData'));
process.env.WW_AXIS_DATA_DIR = path.join(TMP, 'data');

const ARGS = process.argv.slice(2);
const OUT = (() => {
  const hit = ARGS.find(item => item.startsWith('--out='));
  return hit ? hit.slice('--out='.length) : '';
})();

const TEAM = ['camellya', 'sanhua', 'shorekeeper'];
const ALT_TEAM = ['yinlin', 'changli', 'jiyan'];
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
    privateGpuMB: round1(sumPriv(['GPU']) / 1024),
    privateAllMB: round1(metrics.reduce((s, m) => s + privKB(m), 0) / 1024),
    rendererCount: metrics.filter(m => m.type === 'Tab').length
  };
}

const PAGE_SAMPLE = `(() => {
  const round = v => Math.round(v * 10) / 10;
  const box = document.getElementById('timeline-container');
  const imgs = Array.from(document.images || []);
  const loaded = imgs.filter(img => img.complete && img.naturalWidth > 0);
  const mem = performance.memory || null;
  const drawer = document.querySelector('.cd-root');
  const keysBoard = box ? box.querySelector('.keys-board') : null;
  return {
    domNodes: document.querySelectorAll('*').length,
    timelineNodes: box ? box.querySelectorAll('*').length : 0,
    images: imgs.length,
    imagesLoaded: loaded.length,
    decodedPixels: loaded.reduce((sum, img) => sum + img.naturalWidth * img.naturalHeight, 0),
    drawerItems: drawer ? drawer.querySelectorAll('.cd-char-item').length : 0,
    drawerImages: drawer ? drawer.querySelectorAll('img').length : 0,
    keysSteps: box ? box.querySelectorAll('.keys-board .keys-step').length : 0,
    keysLogical: keysBoard && keysBoard.dataset.total ? Number(keysBoard.dataset.total) : 0,
    keysVirtual: !!(keysBoard && keysBoard.dataset.virtual === '1'),
    perfHeapMB: mem ? round(mem.usedJSHeapSize / 1048576) : null,
    mode: typeof Timeline !== 'undefined' ? Timeline.getViewMode() : '',
    loopSteps: typeof Timeline !== 'undefined' ? Timeline.getLoopSteps().length : 0
  };
})()`;

async function cdpInfo(win) {
  const info = { counters: null, heap: null };
  let attached = false;
  try {
    win.webContents.debugger.attach('1.3');
    attached = true;
  } catch (err) { /* 忽略 */ }
  if (attached) {
    try {
      info.counters = await win.webContents.debugger.sendCommand('Memory.getDOMCounters');
      const usage = await win.webContents.debugger.sendCommand('Runtime.getHeapUsage');
      if (usage) {
        info.heap = {
          usedMB: round1((usage.usedSize || 0) / 1048576),
          totalMB: round1((usage.totalSize || 0) / 1048576)
        };
      }
    } catch (err) { /* 忽略 */ }
    try { win.webContents.debugger.detach(); } catch (err) { /* 已断开 */ }
  }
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
}

async function withDebugger(win, fn) {
  let attached = false;
  try {
    win.webContents.debugger.attach('1.3');
    attached = true;
  } catch (err) { /* 忽略 */ }
  try { return await fn(attached); } finally {
    if (attached) {
      try { win.webContents.debugger.detach(); } catch (err) { /* 已断开 */ }
    }
  }
}

async function snapshot(win, withGc) {
  if (withGc) {
    await collectGarbage(win);
    await sleep(700);
  }
  const page = await win.webContents.executeJavaScript(PAGE_SAMPLE);
  const cdp = await cdpInfo(win);
  return Object.assign(collectProcesses(), {
    page,
    jsHeapUsedMB: cdp.heap ? cdp.heap.usedMB : null,
    jsHeapTotalMB: cdp.heap ? cdp.heap.totalMB : null,
    listeners: cdp.counters ? cdp.counters.jsEventListeners : null,
    nodes: cdp.counters ? cdp.counters.nodes : null
  });
}

async function run(win, script) {
  return win.webContents.executeJavaScript(script);
}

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

async function stressItem(win, name, config) {
  // config: { prepare, round, rounds, settle }
  await config.prepare();
  await sleep(180);
  const before = await snapshot(win, true);
  const checkpoints = { before };
  let round = 0;
  const runRounds = async count => {
    for (let i = 0; i < count; i += 1) {
      await config.round(round);
      round += 1;
    }
  };
  await runRounds(1);
  checkpoints.first = await snapshot(win, false);
  if (config.rounds > 5) await runRounds(4);
  checkpoints.warm = await snapshot(win, false);
  const remain = Math.max(0, config.rounds - round);
  await runRounds(remain);
  await sleep(config.settle || 150);
  checkpoints.end = await snapshot(win, false);
  await sleep(config.idleWait || 400);
  checkpoints.idle = await snapshot(win, true);
  return { name, rounds: config.rounds, checkpoints };
}

function delta(from, to, key) {
  return round1((to[key] || 0) - (from[key] || 0));
}

function summarizeItem(item) {
  const c = item.checkpoints;
  return {
    rounds: item.rounds,
    beforeToFirst: {
      memoryMB: delta(c.before, c.first, 'memoryMB'),
      privateMB: delta(c.before, c.first, 'privateMB'),
      domNodes: c.first.page.domNodes - c.before.page.domNodes,
      listeners: (c.first.listeners || 0) - (c.before.listeners || 0)
    },
    warmToEnd: {
      memoryMB: delta(c.warm, c.end, 'memoryMB'),
      privateMB: delta(c.warm, c.end, 'privateMB'),
      jsHeapUsedMB: round1((c.end.jsHeapUsedMB || 0) - (c.warm.jsHeapUsedMB || 0)),
      domNodes: c.end.page.domNodes - c.warm.page.domNodes,
      listeners: (c.end.listeners || 0) - (c.warm.listeners || 0)
    },
    beforeToIdle: {
      memoryMB: delta(c.before, c.idle, 'memoryMB'),
      memoryAllMB: delta(c.before, c.idle, 'memoryAllMB'),
      privateMB: delta(c.before, c.idle, 'privateMB'),
      jsHeapUsedMB: round1((c.idle.jsHeapUsedMB || 0) - (c.before.jsHeapUsedMB || 0)),
      domNodes: c.idle.page.domNodes - c.before.page.domNodes,
      listeners: (c.idle.listeners || 0) - (c.before.listeners || 0),
      imagesLoaded: c.idle.page.imagesLoaded - c.before.page.imagesLoaded
    }
  };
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
  // 与 measure.js 一致：忽略鼠标并置顶，避免长跑时被其他窗口遮挡触发渲染节流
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

  // 基准: 三人队伍 + 启动 4 步 / 循环 10 步
  await run(win, `(async () => {
    ${FRAMES}
    App.applyTeam(${JSON.stringify(TEAM)});
    const startupSteps = [
      { type: 'switch', to: 'camellya' },
      { type: 'skill', charId: 'camellya', action: 'resonance' },
      { type: 'switch', to: 'sanhua' },
      { type: 'skill', charId: 'sanhua', action: 'resonance' }
    ];
    const loopSteps = [
      { type: 'switch', to: 'shorekeeper' },
      { type: 'skill', charId: 'shorekeeper', action: 'resonance' },
      { type: 'skill', charId: 'shorekeeper', action: 'ultimate' },
      { type: 'switch', to: 'camellya' },
      { type: 'skill', charId: 'camellya', action: 'normal' },
      { type: 'skill', charId: 'camellya', action: 'heavy' },
      { type: 'skill', charId: 'camellya', action: 'resonance' },
      { type: 'switch', to: 'sanhua' },
      { type: 'skill', charId: 'sanhua', action: 'resonance' },
      { type: 'skill', charId: 'sanhua', action: 'echo' }
    ];
    if (Timeline.getViewMode() !== 'lanes') {
      document.querySelector('#mode-toggle [data-mode="lanes"]').click();
    }
    Timeline.load({ startupSteps, loopSteps }, { active: 'loop' });
    await frames(3);
    return true;
  })()`);
  await sleep(250);

  const results = [];

  const loadLongAxis = () => run(win, `(async () => {
    ${FRAMES}
    const team = ${JSON.stringify(TEAM)};
    const actions = ['normal', 'resonance', 'echo', 'ultimate'];
    const loopSteps = [];
    for (let g = 0; g < 40; g += 1) {
      const char = team[g % 3];
      loopSteps.push({ type: 'switch', to: char });
      for (let k = 0; k < 4; k += 1) loopSteps.push({ type: 'skill', charId: char, action: actions[k] });
    }
    if (Timeline.getViewMode() !== 'lanes') {
      document.querySelector('#mode-toggle [data-mode="lanes"]').click();
    }
    Timeline.load({ startupSteps: [], loopSteps }, { active: 'loop' });
    await frames(3);
    return true;
  })()`);

  // 1. 反复切换四种视图 30 轮
  results.push(await stressItem(win, 'switchViews', {
    rounds: 30,
    prepare: async () => {
      await loadLongAxis();
    },
    round: async () => {
      await run(win, `(async () => {
        ${FRAMES}
        const modes = ['keys', 'lanes', 'flat', 'time'];
        for (const mode of modes) {
          if (Timeline.getViewMode() === mode) continue;
          const btn = document.querySelector('#mode-toggle [data-mode="' + mode + '"]');
          if (!btn) throw new Error('缺少视图按钮: ' + mode);
          btn.click();
          await frames(2);
        }
        return true;
      })()`);
    },
    idleWait: 4500
  }));

  // 回到 10 步常规轴做抽屉 / 详情 / 练习 / 队伍压力
  const loadTeamAxis = () => run(win, `(async () => {
    ${FRAMES}
    App.applyTeam(${JSON.stringify(TEAM)});
    const startupSteps = [
      { type: 'switch', to: 'camellya' },
      { type: 'skill', charId: 'camellya', action: 'resonance' },
      { type: 'switch', to: 'sanhua' },
      { type: 'skill', charId: 'sanhua', action: 'resonance' }
    ];
    const loopSteps = [
      { type: 'switch', to: 'shorekeeper' },
      { type: 'skill', charId: 'shorekeeper', action: 'resonance' },
      { type: 'skill', charId: 'shorekeeper', action: 'ultimate' },
      { type: 'switch', to: 'camellya' },
      { type: 'skill', charId: 'camellya', action: 'normal' },
      { type: 'skill', charId: 'camellya', action: 'heavy' },
      { type: 'skill', charId: 'camellya', action: 'resonance' },
      { type: 'switch', to: 'sanhua' },
      { type: 'skill', charId: 'sanhua', action: 'resonance' },
      { type: 'skill', charId: 'sanhua', action: 'echo' }
    ];
    if (Timeline.getViewMode() !== 'lanes') {
      document.querySelector('#mode-toggle [data-mode="lanes"]').click();
    }
    Timeline.load({ startupSteps, loopSteps }, { active: 'loop' });
    await frames(3);
    return true;
  })()`);
  await loadTeamAxis();
  await sleep(250);

  // 2. 抽屉打开关闭 30 轮
  results.push(await stressItem(win, 'drawer', {
    rounds: 30,
    prepare: async () => {},
    round: async () => {
      await run(win, `(async () => {
        ${FRAMES}
        AppCharacterDrawer.open();
        await frames(2);
        AppCharacterDrawer.close();
        await frames(1);
        return true;
      })()`);
    },
    settle: 300,
    idleWait: 400
  }));

  // 3. 角色详情打开关闭 30 轮
  results.push(await stressItem(win, 'charDetail', {
    rounds: 30,
    prepare: async () => {},
    round: async () => {
      await run(win, `(async () => {
        ${FRAMES}
        AppCharDetail.open('camellya');
        await frames(2);
        AppCharDetail.close();
        await frames(1);
        return true;
      })()`);
    },
    idleWait: 400
  }));

  // 4. 跟练预览开始 / 退出 30 轮
  results.push(await stressItem(win, 'practice', {
    rounds: 30,
    prepare: async () => {
      if (await run(win, `AppCharacterDrawer.isOpen()`)) await run(win, `AppCharacterDrawer.close(); true;`);
    },
    round: async () => {
      await run(win, `(async () => {
        ${FRAMES}
        document.getElementById('practice-start').click();
        await frames(2);
        document.getElementById('practice-stop').click();
        await frames(1);
        return true;
      })()`);
    },
    idleWait: 400
  }));

  // 5. 队伍切换 20 轮
  results.push(await stressItem(win, 'teamSwitch', {
    rounds: 20,
    prepare: async () => {},
    round: async index => {
      const team = index % 2 === 0 ? ALT_TEAM : TEAM;
      await run(win, `(async () => {
        ${FRAMES}
        App.applyTeam(${JSON.stringify(team)});
        await frames(2);
        return true;
      })()`);
    },
    idleWait: 400
  }));

  // 6. 连续编辑与撤销重做（40 轮）
  await loadTeamAxis();
  await sleep(250);
  results.push(await stressItem(win, 'editUndoRedo', {
    rounds: 40,
    prepare: async () => {},
    round: async index => {
      await run(win, `(async () => {
        ${FRAMES}
        const total = Timeline.getLoopSteps().length;
        const at = ${index} % Math.max(1, total);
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
    idleWait: 400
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
  console.log('STRESS_RESULT ' + JSON.stringify(report));
  app.exit(0);
}

app.on('window-all-closed', () => {});
app.whenReady().then(main).catch(err => {
  console.error('STRESS_ERROR ' + (err && err.stack ? err.stack : err));
  app.exit(1);
});
