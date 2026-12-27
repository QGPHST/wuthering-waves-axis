/* ============================================================
 * P1 内存画像探针（Electron 主进程）
 *
 * 按统一口径记录各阶段:
 *   - 各 Electron 进程 Working Set / Private Bytes / CPU
 *   - 页面 JS Heap、DOM 节点、图片数量与实际解码像素
 *   - 自然状态读数(natural) 与 GC 辅助读数(gc) 分开保存
 *
 * 运行: electron tests/perf/memory-profile.js [--out=path] [--size=1180x760]
 * 输出: 一行 MEM_RESULT {json}; 可选写入 --out 指定文件
 * 说明: 每个进程使用独立临时 userData, 使用通用样例队伍(椿/散华/守岸人),
 *       不读取用户草稿或 examples/axes 下的个人样例。
 * ============================================================ */

'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const { app, BrowserWindow } = require('electron');

const ROOT = path.resolve(__dirname, '..', '..');
const PAGE = path.join(ROOT, 'index.html');
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'wwaxis-mem-profile-'));
app.setPath('userData', path.join(TMP, 'userData'));
process.env.WW_AXIS_DATA_DIR = path.join(TMP, 'data');

const ARGS = process.argv.slice(2);
function argValue(name, fallback) {
  const hit = ARGS.find(item => item.startsWith('--' + name + '='));
  return hit ? hit.slice(name.length + 3) : fallback;
}
const OUT = argValue('out', '');
const SIZE = argValue('size', '1180x760').split('x').map(Number);
const WIDTH = Number.isFinite(SIZE[0]) ? SIZE[0] : 1180;
const HEIGHT = Number.isFinite(SIZE[1]) ? SIZE[1] : 760;

const TEAM = ['camellya', 'sanhua', 'shorekeeper'];
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const round1 = value => Math.round(value * 10) / 10;

const workingSetKB = metric => {
  const value = metric && metric.memory && metric.memory.workingSetSize;
  return Number.isFinite(value) ? value : 0;
};
const privateKB = metric => {
  const value = metric && metric.memory && metric.memory.privateBytes;
  return Number.isFinite(value) ? value : 0;
};

function readPaint(win) {
  return win.webContents.executeJavaScript(`
    new Promise(resolve => {
      const deadline = Date.now() + 3000;
      const check = () => {
        const entries = performance.getEntriesByType('paint');
        if (entries.length) {
          resolve(Object.fromEntries(entries.map(e => [e.name, Math.round(e.startTime)])));
          return;
        }
        if (Date.now() > deadline) { resolve({}); return; }
        requestAnimationFrame(check);
      };
      check();
    })
  `);
}

function collectProcesses() {
  const metrics = app.getAppMetrics() || [];
  const processes = metrics.map(metric => ({
    type: metric.type || 'Unknown',
    pid: metric.pid,
    name: metric.name || '',
    workingSetMB: round1(workingSetKB(metric) / 1024),
    privateMB: round1(privateKB(metric) / 1024)
  }));
  const sum = types => metrics
    .filter(metric => types.includes(metric.type))
    .reduce((total, metric) => total + workingSetKB(metric), 0);
  const sumPrivate = types => metrics
    .filter(metric => types.includes(metric.type))
    .reduce((total, metric) => total + privateKB(metric), 0);
  const mainKB = sum(['Browser']);
  const rendererKB = sum(['Tab']);
  const gpuKB = sum(['GPU']);
  const utilityKB = sum(['Utility']);
  const totalKB = metrics.reduce((total, metric) => total + workingSetKB(metric), 0);
  return {
    memoryMB: round1((mainKB + rendererKB) / 1024),
    memoryAllMB: round1(totalKB / 1024),
    memoryMainMB: round1(mainKB / 1024),
    memoryRendererMB: round1(rendererKB / 1024),
    memoryGpuMB: round1(gpuKB / 1024),
    memoryUtilityMB: round1(utilityKB / 1024),
    memoryOtherMB: round1((totalKB - mainKB - rendererKB - gpuKB - utilityKB) / 1024),
    privateMB: round1((sumPrivate(['Browser']) + sumPrivate(['Tab'])) / 1024),
    privateMainMB: round1(sumPrivate(['Browser']) / 1024),
    privateRendererMB: round1(sumPrivate(['Tab']) / 1024),
    privateGpuMB: round1(sumPrivate(['GPU']) / 1024),
    privateUtilityMB: round1(sumPrivate(['Utility']) / 1024),
    privateAllMB: round1(metrics.reduce((total, metric) => total + privateKB(metric), 0) / 1024),
    rendererCount: metrics.filter(metric => metric.type === 'Tab').length,
    processCount: metrics.length,
    processes
  };
}

const PAGE_SAMPLE = `(() => {
  const round = v => Math.round(v * 10) / 10;
  const imgs = Array.from(document.images || []);
  const loaded = imgs.filter(img => img.complete && img.naturalWidth > 0);
  const mem = performance.memory || null;
  const box = document.getElementById('timeline-container');
  const keysBoard = box ? box.querySelector('.keys-board') : null;
  const drawer = document.querySelector('.cd-root');
  const drawerImgs = drawer ? Array.from(drawer.querySelectorAll('img')) : [];
  const drawerLoaded = drawerImgs.filter(img => img.complete && img.naturalWidth > 0);
  const visibleLoaded = loaded.filter(img => {
    const r = img.getBoundingClientRect();
    return r.width > 0 && r.height > 0 && r.bottom > 0 && r.right > 0 &&
      r.top < innerHeight && r.left < innerWidth;
  });
  return {
    heapUsedMB: mem ? round(mem.usedJSHeapSize / 1048576) : null,
    heapTotalMB: mem ? round(mem.totalJSHeapSize / 1048576) : null,
    domNodes: document.querySelectorAll('*').length,
    timelineNodes: box ? box.querySelectorAll('*').length : 0,
    images: imgs.length,
    imagesLoaded: loaded.length,
    visibleImagesLoaded: visibleLoaded.length,
    decodedPixels: loaded.reduce((sum, img) => sum + img.naturalWidth * img.naturalHeight, 0),
    drawerImages: drawerImgs.length,
    drawerImagesLoaded: drawerLoaded.length,
    keysSteps: box ? box.querySelectorAll('.keys-board .keys-step').length : 0,
    keysLogical: keysBoard && keysBoard.dataset.total ? Number(keysBoard.dataset.total) : 0,
    keysVirtual: !!(keysBoard && keysBoard.dataset.virtual === '1'),
    laneSteps: box ? box.querySelectorAll('.lane-step').length : 0,
    mode: typeof Timeline !== 'undefined' ? Timeline.getViewMode() : '',
    lang: document.documentElement.lang || '',
    themeMode: document.documentElement.getAttribute('data-theme-mode') || ''
  };
})()`;

async function withDebugger(win, fn) {
  let attached = false;
  try {
    win.webContents.debugger.attach('1.3');
    attached = true;
  } catch (err) { /* 调试器不可用时跳过 GC / 计数 */ }
  try {
    return await fn(attached);
  } finally {
    if (attached) {
      try { win.webContents.debugger.detach(); } catch (err) { /* 已断开 */ }
    }
  }
}

async function cdpCounters(win) {
  const result = { counters: null, heap: null };
  await withDebugger(win, async attached => {
    if (!attached) return;
    try {
      result.counters = await win.webContents.debugger.sendCommand('Memory.getDOMCounters');
    } catch (err) { /* 旧版 Chromium 可能没有 */ }
    try {
      const usage = await win.webContents.debugger.sendCommand('Runtime.getHeapUsage');
      if (usage) {
        result.heap = {
          usedMB: round1((usage.usedSize || 0) / 1048576),
          totalMB: round1((usage.totalSize || 0) / 1048576),
          embedderMB: round1((usage.embedderHeapUsedSize || 0) / 1048576)
        };
      }
    } catch (err) { /* 忽略 */ }
  });
  return result;
}

async function naturalSample(win) {
  const processes = collectProcesses();
  const page = await win.webContents.executeJavaScript(PAGE_SAMPLE);
  const cdp = await cdpCounters(win);
  return Object.assign(processes, { page, counters: cdp.counters, heap: cdp.heap });
}

async function gcSample(win) {
  await withDebugger(win, async attached => {
    if (!attached) return;
    try {
      await win.webContents.debugger.sendCommand('HeapProfiler.enable');
      await win.webContents.debugger.sendCommand('HeapProfiler.collectGarbage');
    } catch (err) { /* 调试器不可用时保持原读数 */ }
  });
  // 与 measure.js 相同: GC 后留出空闲让渲染进程归还已释放页
  await sleep(900);
  return naturalSample(win);
}

async function sampleCpu(windowMs) {
  // 先调用一次重置各进程「自上次调用以来」的 CPU 统计
  app.getAppMetrics();
  await sleep(windowMs);
  const metrics = app.getAppMetrics() || [];
  const processes = metrics.map(metric => ({
    type: metric.type || 'Unknown',
    pid: metric.pid,
    cpuPercent: round1(metric.cpu && Number.isFinite(metric.cpu.percentCPUUsage)
      ? metric.cpu.percentCPUUsage : 0),
    idleWakeups: round1(metric.cpu && Number.isFinite(metric.cpu.idleWakeupsPerSecond)
      ? metric.cpu.idleWakeupsPerSecond : 0)
  }));
  const totalPercent = round1(processes.reduce((sum, item) => sum + item.cpuPercent, 0));
  return { windowMs, totalPercent, processes };
}

async function record(stages, win, name, options) {
  const opts = options || {};
  const item = { at: new Date().toISOString() };
  if (opts.cpu) item.cpu = await sampleCpu(opts.cpu);
  item.natural = await naturalSample(win);
  if (opts.gc) item.gc = await gcSample(win);
  stages[name] = item;
  return item;
}

async function run(win, script) {
  return win.webContents.executeJavaScript(script);
}

async function waitReady(win, timeout) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    try {
      const ready = await run(win, `!!document.querySelector('.char-item') &&
        typeof Timeline !== 'undefined' &&
        document.getElementById('timeline-container').childElementCount > 0`);
      if (ready) return true;
    } catch (err) { /* 页面尚在初始化 */ }
    await sleep(120);
  }
  throw new Error('页面初始化超时');
}

const FRAMES_HELPER = `
  const frames = n => new Promise(resolve => {
    let left = n;
    const step = () => { left -= 1; if (left <= 0) resolve(true); else requestAnimationFrame(step); };
    requestAnimationFrame(step);
  });
`;

function team10Script() {
  return `(async () => {
    ${FRAMES_HELPER}
    const team = ${JSON.stringify(TEAM)};
    App.applyTeam(team);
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
    return { team: App.getTeam(), loop: Timeline.getLoopSteps().length, startup: Timeline.getStartupSteps().length };
  })()`;
}

function switchModeSnippet(mode) {
  return `if (Timeline.getViewMode() !== ${JSON.stringify(mode)}) {
    const btn = document.querySelector('#mode-toggle [data-mode="${mode}"]');
    if (!btn) throw new Error('缺少视图按钮: ${mode}');
    btn.click();
  }`;
}

function lanes200Script() {
  return `(async () => {
    ${FRAMES_HELPER}
    const team = ${JSON.stringify(TEAM)};
    const actions = ['normal', 'heavy', 'resonance', 'echo', 'ultimate'];
    const loopSteps = [];
    for (let i = 0; i < 200; i += 1) {
      loopSteps.push({ type: 'skill', charId: team[i % 3], action: actions[i % 5] });
    }
    ${switchModeSnippet('lanes')}
    Timeline.load({ startupSteps: [], loopSteps }, { active: 'loop' });
    await frames(3);
    return Timeline.getLoopSteps().length;
  })()`;
}

function keys200Script() {
  return `(async () => {
    ${FRAMES_HELPER}
    const team = ${JSON.stringify(TEAM)};
    const actions = ['normal', 'resonance', 'echo', 'ultimate'];
    const loopSteps = [];
    for (let g = 0; g < 40; g += 1) {
      const char = team[g % 3];
      loopSteps.push({ type: 'switch', to: char });
      for (let k = 0; k < 4; k += 1) loopSteps.push({ type: 'skill', charId: char, action: actions[k] });
    }
    ${switchModeSnippet('keys')}
    Timeline.load({ startupSteps: [], loopSteps }, { active: 'loop' });
    await frames(3);
    return Timeline.getLoopSteps().length;
  })()`;
}

function practiceScript(rounds) {
  return `(async () => {
    ${FRAMES_HELPER}
    const startButton = document.getElementById('practice-start');
    const stopButton = document.getElementById('practice-stop');
    for (let i = 0; i < ${rounds}; i += 1) {
      startButton.click();
      await frames(2);
      stopButton.click();
      await frames(1);
    }
    return { stripHidden: document.getElementById('practice-strip').hidden };
  })()`;
}

function drawerScript(rounds) {
  return `(async () => {
    ${FRAMES_HELPER}
    for (let i = 0; i < ${rounds}; i += 1) {
      AppCharacterDrawer.open();
      await frames(2);
      AppCharacterDrawer.close();
      await frames(1);
    }
    return { open: AppCharacterDrawer.isOpen() };
  })()`;
}

function editUndoScript() {
  return `(async () => {
    ${FRAMES_HELPER}
    for (let i = 0; i < 40; i += 1) {
      const total = Timeline.getLoopSteps().length;
      const index = i % Math.max(1, total);
      Timeline.setStepDuration('loop', index, 0.5 + (i % 5) * 0.1);
      Timeline.setStepDuration('loop', index, 0.7 + (i % 4) * 0.1);
      Timeline.undo();
      Timeline.undo();
      Timeline.redo();
      Timeline.redo();
    }
    await frames(2);
    return { loop: Timeline.getLoopSteps().length, canUndo: Timeline.canUndo() };
  })()`;
}

function switchViewsScript(rounds) {
  return `(async () => {
    ${FRAMES_HELPER}
    const modes = ['keys', 'lanes', 'flat', 'time'];
    for (let r = 0; r < ${rounds}; r += 1) {
      for (const mode of modes) {
        if (Timeline.getViewMode() === mode) continue;
        const btn = document.querySelector('#mode-toggle [data-mode="' + mode + '"]');
        if (!btn) throw new Error('缺少视图按钮: ' + mode);
        btn.click();
        await frames(2);
      }
    }
    return { mode: Timeline.getViewMode() };
  })()`;
}

async function main() {
  const win = new BrowserWindow({
    width: WIDTH,
    height: HEIGHT,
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
  win.setAlwaysOnTop(true, 'screen-saver');
  win.showInactive();

  const stages = {};

  /* 1. 冷启动（新 profile 首次加载, 含首次运行引导状态） */
  const coldStarted = Date.now();
  await win.loadFile(PAGE);
  const coldLoadMs = Date.now() - coldStarted;
  const coldPaint = await readPaint(win);
  await waitReady(win, 15000);
  await sleep(250);
  const coldStart = await naturalSample(win);
  const cold = {
    loadMs: coldLoadMs,
    firstPaintMs: coldPaint['first-paint'] || coldLoadMs,
    firstContentfulPaintMs: coldPaint['first-contentful-paint'] || coldLoadMs,
    natural: coldStart
  };

  /* 2. 热启动（跳过首次引导, 固定工作区布局） */
  await run(win, `
    localStorage.setItem('wwaxis-first-run-v1', '1');
    localStorage.setItem('wwaxis_editor_layout', 'studio');
    true;
  `);
  const hotStarted = Date.now();
  await win.loadFile(PAGE);
  const loadMs = Date.now() - hotStarted;
  const paint = await readPaint(win);
  await waitReady(win, 15000);
  await sleep(300);

  await record(stages, win, 'hotStart', { cpu: 2500, gc: true });

  /* 3. 空队伍与空轴 */
  await run(win, `(async () => {
    ${FRAMES_HELPER}
    App.applyTeam([]);
    Timeline.clear();
    await frames(3);
    return true;
  })()`);
  await sleep(150);
  await record(stages, win, 'emptyTeamEmptyAxis', { gc: true });

  /* 4. 常规三人队伍 + 启动 4 步 / 循环 10 步 */
  await run(win, team10Script());
  await sleep(250);
  await record(stages, win, 'team10Loop', { gc: true });

  /* 5. 跟练预览 30 轮 */
  await record(stages, win, 'practiceBefore', {});
  await run(win, practiceScript(30));
  await sleep(150);
  await record(stages, win, 'practice30', { gc: true });

  /* 6. 角色抽屉: 首次打开 / 关闭 / 30 轮 */
  await record(stages, win, 'drawerBefore', {});
  await run(win, `(async () => {
    ${FRAMES_HELPER}
    AppCharacterDrawer.open();
    await frames(2);
    return true;
  })()`);
  await sleep(400);
  await record(stages, win, 'drawerOpen', {});
  await run(win, `AppCharacterDrawer.close(); true;`);
  // 关闭清理在 240ms 滑出动画结束后执行，等清理完成再取"关闭后"读数
  await sleep(360);
  await record(stages, win, 'drawerClosed', {});
  await run(win, drawerScript(29));
  await sleep(350);
  await record(stages, win, 'drawer30', { gc: true });

  /* 7. 角色详情弹窗打开 / 关闭 */
  await run(win, `AppCharDetail.open('camellya'); true;`);
  await sleep(300);
  await record(stages, win, 'charDetailOpen', {});
  await run(win, `AppCharDetail.close(); true;`);
  await sleep(150);
  await record(stages, win, 'charDetailClosed', { gc: true });

  /* 8. 中英文与深浅主题切换 */
  await run(win, `AppLanguage.setLang('en'); true;`);
  await sleep(350);
  await record(stages, win, 'langEn', {});
  await run(win, `Theme.save({ preset: 'midnight' }); true;`);
  await sleep(200);
  await record(stages, win, 'langEnThemeDark', {});
  await run(win, `AppLanguage.setLang('zh'); Theme.save({ preset: 'mist' }); true;`);
  await sleep(300);
  await record(stages, win, 'langThemeRestored', { gc: true });

  /* 9. 连续编辑与撤销重做 */
  await run(win, editUndoScript());
  await sleep(150);
  await record(stages, win, 'editUndoRedo', { gc: true });

  /* 10. 200 步三人分轨 */
  await run(win, lanes200Script());
  await sleep(250);
  await record(stages, win, 'lanes200', { gc: true });

  /* 11. 200 步按键谱 */
  await run(win, keys200Script());
  await sleep(500);
  await record(stages, win, 'keys200', { cpu: 2500, gc: true });

  /* 12. 200 步扁平视图与时间轴视图 */
  await run(win, `(async () => {
    ${FRAMES_HELPER}
    ${switchModeSnippet('flat')}
    await frames(3);
    return Timeline.getViewMode();
  })()`);
  await sleep(150);
  await record(stages, win, 'flat200', {});
  await run(win, `(async () => {
    ${FRAMES_HELPER}
    ${switchModeSnippet('time')}
    await frames(3);
    return Timeline.getViewMode();
  })()`);
  await sleep(150);
  await record(stages, win, 'time200', {});

  /* 13. 反复切换四种视图 30 轮 */
  await run(win, `(async () => {
    ${FRAMES_HELPER}
    ${switchModeSnippet('lanes')}
    await frames(2);
    return Timeline.getViewMode();
  })()`);
  await sleep(150);
  await record(stages, win, 'switchViewsBefore', {});
  await run(win, switchViewsScript(30));
  await sleep(200);
  await record(stages, win, 'switchViews30', { gc: true });

  /* 14. 回到分轨后长时间空闲 + CPU 采样（超过按键谱缓存回收时限） */
  await run(win, `(async () => {
    ${FRAMES_HELPER}
    ${switchModeSnippet('lanes')}
    await frames(2);
    return true;
  })()`);
  await sleep(4600);
  await record(stages, win, 'idle', { cpu: 2500, gc: true });

  const report = {
    size: [WIDTH, HEIGHT],
    team: TEAM,
    hotFirstPaintMs: paint['first-paint'] || loadMs,
    hotFirstContentfulPaintMs: paint['first-contentful-paint'] || loadMs,
    hotLoadMs: loadMs,
    cold: Object.assign({}, cold, { firstPaintMs: cold.firstPaintMs }),
    stages,
    at: new Date().toISOString()
  };

  const text = JSON.stringify(report);
  if (OUT) {
    fs.mkdirSync(path.dirname(OUT), { recursive: true });
    fs.writeFileSync(OUT, JSON.stringify(report, null, 2), 'utf8');
  }
  console.log('MEM_RESULT ' + text);
  app.exit(0);
}

app.on('window-all-closed', () => {});
app.whenReady()
  .then(main)
  .catch(err => {
    console.error('MEM_ERROR ' + (err && err.stack ? err.stack : err));
    app.exit(1);
  });
