/* ============================================================
 * P2 实际双窗跟练诊断（Electron 主进程）
 *
 * 走真实 desktop/window-manager + IPC + 主窗口页面 + 悬浮窗 + AxisRuntime:
 *   1. 主窗口单开（页内跟练预览）
 *   2. 主窗口 + 透明悬浮窗同时可见（状态机计时循环推进）
 *   3. 主窗口最小化、悬浮窗保持可见（单列，不代替可见状态）
 *   4. 恢复主窗口、隐藏并回收悬浮窗、重新打开再次跟练
 *
 * 输出各阶段稳定工作集 / 私有内存 / CPU / 帧率 / 恢复耗时与播放期间曲线。
 * 默认连续播放 5 分钟；--minutes=<n> 可缩短，--recycle-ms=<n> 仅用于诊断加速，
 * 正式默认回收验证见 memory-overlay-default.js。
 *
 * 运行: electron tests/perf/memory-dual-window.js [--out=path] [--minutes=5]
 * CSP-8 传 --fixture=keyboard 或 --fixture=gamepad，使用相同的 200 步合成输入。
 * 输出: 一行 DUAL_RESULT {json}
 * ============================================================ */

'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const v8 = require('v8');
const { app, BrowserWindow } = require('electron');

const ROOT = path.resolve(__dirname, '..', '..');
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'wwaxis-mem-dual-'));
app.setPath('userData', path.join(TMP, 'userData'));
process.env.WW_AXIS_DATA_DIR = path.join(TMP, 'data');

const ARGS = process.argv.slice(2);
const argValue = (name, fallback) => {
  const hit = ARGS.find(item => item.startsWith('--' + name + '='));
  return hit ? hit.slice(name.length + 3) : fallback;
};
const OUT = argValue('out', '');
// CSP-8: identical 200-step workload, with isolated keyboard or SDL fixtures.
const FIXTURE = argValue('fixture', '');
if (FIXTURE && !['keyboard', 'gamepad'].includes(FIXTURE)) throw new Error('Invalid input fixture');
const MINUTES = Math.max(0.05, Number(argValue('minutes', '5')) || 5);
const RECYCLE_OVERRIDE = Number(argValue('recycle-ms', '')) || 0;
if (RECYCLE_OVERRIDE > 0) process.env.WW_OVERLAY_RECYCLE_MS = String(RECYCLE_OVERRIDE);
else delete process.env.WW_OVERLAY_RECYCLE_MS;

const TEAM = ['camellya', 'sanhua', 'shorekeeper'];
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const round1 = value => Math.round(value * 10) / 10;
const wsKB = metric => (metric && metric.memory && metric.memory.workingSetSize) || 0;
const privKB = metric => (metric && metric.memory && metric.memory.privateBytes) || 0;

const STARTUP = [
  { type: 'switch', to: 'camellya', duration: 0.8 },
  { type: 'skill', charId: 'camellya', action: 'resonance', duration: 1.1 },
  { type: 'switch', to: 'sanhua', duration: 0.8 },
  { type: 'skill', charId: 'sanhua', action: 'resonance', duration: 1.1 }
];
const LOOP = [
  { type: 'switch', to: 'shorekeeper', duration: 0.8 },
  { type: 'skill', charId: 'shorekeeper', action: 'resonance', duration: 1.1 },
  { type: 'skill', charId: 'shorekeeper', action: 'ultimate', duration: 1.4 },
  { type: 'switch', to: 'camellya', duration: 0.8 },
  { type: 'skill', charId: 'camellya', action: 'normal', duration: 0.9 },
  { type: 'skill', charId: 'camellya', action: 'heavy', duration: 0.9 },
  { type: 'skill', charId: 'camellya', action: 'resonance', duration: 1.1 },
  { type: 'switch', to: 'sanhua', duration: 0.8 },
  { type: 'skill', charId: 'sanhua', action: 'resonance', duration: 1.1 },
  { type: 'skill', charId: 'sanhua', action: 'echo', duration: 1.1 }
];

if (FIXTURE) {
  STARTUP.length = 0;
  LOOP.length = 0;
  for (let i = 0; i < 200; i++) {
    LOOP.push({ type: 'skill', charId: TEAM[0], action: i % 2 ? 'jump' : 'resonance', duration: 0.9 });
  }
}

function inputFixture(monitor) {
  let listener, pressed = -1, timer, release;
  let pulses = 0, polls = 0;
  // No global input hook or OS input injection. Only the device boundary is replaced.
  Object.assign(monitor, {
    available: () => true, status: () => ({ available: true, running: !!listener }),
    start(cb) { listener = cb; return true; }, stop() { listener = null; }
  });
  const sdl = {
    init: () => true, quit() {}, poll() { polls++; }, listIds: () => [17],
    describeId: () => ({ type: 6, name: 'Fixture' }), open: id => id, close() {},
    isConnected: () => true, readButton: (_, i) => i === pressed, readAxis: () => 0
  };
  const service = require('../../desktop/gamepad/service').createGamepadService({
    loadNative: () => ({ ok: true, sdl })
  });
  return {
    service,
    drive(runtime) {
      timer = setInterval(() => {
        if (runtime.state !== 'running') return;
        const jump = runtime.steps[runtime.index]?.action === 'jump';
        const code = jump ? 'Space' : 'KeyE';
        if (FIXTURE === 'gamepad') pressed = jump ? 0 : 3;
        else listener?.({ type: 'keydown', code });
        pulses++;
        release = setTimeout(() => {
          pressed = -1;
          if (FIXTURE === 'keyboard') listener?.({ type: 'keyup', code });
        }, 100);
      }, 900);
    },
    stats: () => ({ pulses, polls, mode: service.status().pollMode, keyboard: !!listener }),
    stop() { clearInterval(timer); clearTimeout(release); }
  };
}

function summarizeProcesses() {
  const metrics = app.getAppMetrics() || [];
  const sum = types => metrics.filter(m => types.includes(m.type)).reduce((s, m) => s + wsKB(m), 0);
  const sumPriv = types => metrics.filter(m => types.includes(m.type)).reduce((s, m) => s + privKB(m), 0);
  const main = sum(['Browser']);
  const renderer = sum(['Tab']);
  const total = metrics.reduce((s, m) => s + wsKB(m), 0);
  const renderers = metrics.filter(m => m.type === 'Tab').map(m => ({
    pid: m.pid,
    workingSetMB: round1(wsKB(m) / 1024),
    privateMB: round1(privKB(m) / 1024)
  }));
  return {
    cpuPercent: FIXTURE ? round1(metrics.reduce((n, m) => n + m.cpu.percentCPUUsage, 0)) : undefined,
    memoryMB: round1((main + renderer) / 1024),
    memoryAllMB: round1(total / 1024),
    memoryMainMB: round1(main / 1024),
    memoryRendererMB: round1(renderer / 1024),
    memoryGpuMB: round1(sum(['GPU']) / 1024),
    memoryUtilityMB: round1(sum(['Utility']) / 1024),
    privateMB: round1((sumPriv(['Browser']) + sumPriv(['Tab'])) / 1024),
    privateMainMB: round1(sumPriv(['Browser']) / 1024),
    privateRendererMB: round1(sumPriv(['Tab']) / 1024),
    privateGpuMB: round1(sumPriv(['GPU']) / 1024),
    privateAllMB: round1(metrics.reduce((s, m) => s + privKB(m), 0) / 1024),
    rendererCount: renderers.length,
    renderers
  };
}

function mainHeap() {
  const usage = process.memoryUsage();
  const heap = v8.getHeapStatistics();
  return {
    rssMB: round1(usage.rss / 1048576),
    heapUsedMB: round1(usage.heapUsed / 1048576),
    heapTotalMB: round1(usage.heapTotal / 1048576),
    externalMB: round1(usage.external / 1048576),
    v8HeapUsedMB: round1((heap.used_heap_size || 0) / 1048576),
    v8HeapTotalMB: round1((heap.total_heap_size || 0) / 1048576)
  };
}

function snapshot() {
  return Object.assign(summarizeProcesses(), { mainHeap: mainHeap(), at: new Date().toISOString() });
}

async function sampleCpu(windowMs) {
  app.getAppMetrics();
  await sleep(windowMs);
  const metrics = app.getAppMetrics() || [];
  const processes = metrics.map(m => ({
    type: m.type || 'Unknown',
    pid: m.pid,
    cpuPercent: round1(m.cpu && Number.isFinite(m.cpu.percentCPUUsage) ? m.cpu.percentCPUUsage : 0)
  }));
  const total = round1(processes.reduce((sum, item) => sum + item.cpuPercent, 0));
  return { windowMs, totalPercent: total, processes };
}

async function waitFor(fn, timeout, interval) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    try {
      const value = await fn();
      if (value) return value;
    } catch (err) { /* 重试 */ }
    await sleep(interval || 100);
  }
  return null;
}

const run = (win, code) => win.webContents.executeJavaScript(code);

async function measureRaf(win, windowMs) {
  try {
    return await run(win, `new Promise(resolve => {
      let frames = 0;
      const started = performance.now();
      let last = started;
      let maxGap = 0;
      const tick = now => {
        frames += 1;
        maxGap = Math.max(maxGap, now - last);
        last = now;
        if (now - started < ${windowMs}) requestAnimationFrame(tick);
        else resolve({
          fps: Math.round(frames / ((now - started) / 1000) * 10) / 10,
          frames: frames,
          maxGapMs: Math.round(maxGap * 10) / 10,
          visibility: document.visibilityState
        });
      };
      requestAnimationFrame(tick);
    })`);
  } catch (err) {
    return { error: err.message };
  }
}

async function pageSummary(win) {
  return run(win, `({
    visibility: document.visibilityState,
    nodes: document.querySelectorAll('*').length,
    timelineNodes: document.querySelectorAll('#timeline-container *').length,
    mode: typeof Timeline !== 'undefined' ? Timeline.getViewMode() : '',
    practice: !document.getElementById('practice-strip').hidden
  })`);
}

async function overlayDom(win) {
  try {
    return await win.webContents.executeJavaScript(`({
      steps: document.querySelectorAll('#track .step').length,
      glyphs: document.querySelectorAll('#track .gp-glyph').length,
      ghosts: document.querySelectorAll('#track .step-ghost').length,
      nodes: document.querySelectorAll('*').length,
      images: document.images.length,
      imagesLoaded: Array.from(document.images).filter(i => i.complete && i.naturalWidth > 0).length,
      progress: document.getElementById('phase-progress')?.textContent || '',
      phase: document.getElementById('phase-chip')?.dataset.phase || ''
    })`);
  } catch (err) {
    return { error: err.message };
  }
}

async function main() {
  const { createAppServer } = require(path.join(ROOT, 'server', 'server.js'));
  const Settings = require(path.join(ROOT, 'desktop', 'settings.js'));
  const Windows = require(path.join(ROOT, 'desktop', 'window-manager.js'));
  const { createRuntimeController } = require(path.join(ROOT, 'desktop', 'runtime-controller.js'));
  const registerAllIpc = require(path.join(ROOT, 'desktop', 'ipc', 'register-all.js'));
  const InputMonitor = require(path.join(ROOT, 'desktop', 'input-monitor.js'));

  const backend = await createAppServer({ port: 0 });
  Settings.init();
  // 默认安全计时，指定 fixture 时只用进程内模拟输入。
  const fixture = FIXTURE ? inputFixture(InputMonitor) : null;
  Settings.patch({ inputFollow: FIXTURE ? { enabled: true, gamepad: { source: FIXTURE } } : { enabled: false } });
  Windows.init(backend.port);
  const sendToOverlay = (channel, payload) => {
    const win = Windows.getOverlayWindow();
    if (!win || win.isDestroyed() || win.webContents.isLoading()) return;
    win.webContents.send(channel, payload);
  };
  const controller = createRuntimeController({ Settings, Windows, sendToOverlay, service: fixture?.service });
  controller.initRuntime();
  // 不启用系统级键鼠钩子
  controller.applyInputFollow(!!fixture);
  const { createDataGuard } = require('../../desktop/update-data');
  const dataGuard = createDataGuard({
    userDataDir: app.getPath('userData'), storeDir: backend.storeDir, appVersion: app.getVersion(),
    port: backend.port, originalPort: backend.port
  });
  registerAllIpc({ app, backend, controller, sendToOverlay, dataGuard });

  const mainWin = Windows.createMainWindow();
  const display = require('electron').screen.getPrimaryDisplay();
  const area = display.workArea;
  mainWin.setBounds({ x: area.x + 24, y: area.y + 24, width: 1180, height: 760 });
  mainWin.setAlwaysOnTop(true, 'floating');
  mainWin.show();
  mainWin.focus();

  await waitFor(async () => run(mainWin, `typeof App !== 'undefined' && !!document.querySelector('.char-item')`), 15000);
  await run(mainWin, `
    localStorage.setItem('wwaxis-first-run-v1', '1');
    localStorage.setItem('wwaxis_editor_layout', 'studio');
    true;
  `);
  const loaded = new Promise(resolve => mainWin.webContents.once('did-finish-load', resolve));
  mainWin.webContents.reload();
  await loaded;
  await waitFor(async () => run(mainWin, `!!document.querySelector('.char-item') &&
    typeof Timeline !== 'undefined' && typeof AppOverlay !== 'undefined'`), 20000);
  await sleep(500);

  mainWin.setBounds({ x: area.x + 24, y: area.y + 24, width: 1180, height: Math.min(760, Math.max(400, area.height - 260)) });
  await run(mainWin, `(async () => {
    const frames = n => new Promise(resolve => {
      let left = n;
      const step = () => { left -= 1; if (left <= 0) resolve(true); else requestAnimationFrame(step); };
      requestAnimationFrame(step);
    });
    App.applyTeam(${JSON.stringify(TEAM)});
    const btn = document.querySelector('#mode-toggle [data-mode="lanes"]');
    if (btn && Timeline.getViewMode() !== 'lanes') btn.click();
    Timeline.load({ startupSteps: ${JSON.stringify(STARTUP)}, loopSteps: ${JSON.stringify(LOOP)} }, { active: 'loop' });
    await frames(3);
    return true;
  })()`);
  await sleep(650);
  if (fixture) {
    mainWin.setTitle('WWAxis CSP-8 · ' + FIXTURE + ' · 双窗采样，请保持可见');
    mainWin.setMinimizable(false);
  }
  const basePids = summarizeProcesses().renderers.map(item => item.pid);
  const report = {
    fixture: FIXTURE || 'timed', refreshHz: display.displayFrequency, minutes: MINUTES,
    recycleOverrideMs: RECYCLE_OVERRIDE || null,
    battery: null,
    screen: { width: display.workArea.width, height: display.workArea.height, scaleFactor: display.scaleFactor },
    firstOpen: null,
    curve: [],
    scenarios: {},
    cleanup: {},
    at: new Date().toISOString()
  };

  /* 1. 主窗口单开：页内跟练预览 */
  const mainOnlyWarm = await run(mainWin, `(() => {
    document.getElementById('practice-start').click();
    return { hidden: document.getElementById('practice-strip').hidden };
  })()`);
  await sleep(1800);
  const mainOnlyMemory = snapshot();
  const mainOnlyCpu = await sampleCpu(2500);
  const mainOnlyRaf = await measureRaf(mainWin, 1200);
  const mainOnlyPage = await pageSummary(mainWin);
  report.scenarios.mainOnly = {
    started: mainOnlyWarm,
    memory: mainOnlyMemory,
    cpu: mainOnlyCpu,
    raf: mainOnlyRaf,
    page: mainOnlyPage
  };
  await run(mainWin, `if (!document.getElementById('practice-strip').hidden) document.getElementById('practice-stop').click(); true;`);
  await sleep(350);

  /* 2. 打开悬浮窗（真实 window-manager 路径） */
  const axisOpened = await run(mainWin, `AppOverlay.pushAxisToOverlay(null)`);
  const overlayWin = await waitFor(() => {
    const win = Windows.getOverlayWindow();
    return win && !win.isDestroyed() && !win.webContents.isLoading() ? win : null;
  }, 15000, 80);
  if (!overlayWin) throw new Error('悬浮窗未创建');
  await waitFor(() => run(overlayWin, `document.querySelectorAll('#track .step').length > 0`), 15000);
  Windows.setEditing(false);
  // 把悬浮窗移到主窗口下方，确保主窗口与悬浮窗同时可见且互不遮挡
  const mainBounds = mainWin.getBounds();
  const ob = overlayWin.getBounds();
  const belowY = Math.min(area.y + area.height - ob.height - 12, mainBounds.y + mainBounds.height + 12);
  overlayWin.setPosition(area.x + 24, Math.max(area.y + 12, belowY));
  await sleep(900);
  const openSnap = snapshot();
  const overlayRenderer = openSnap.renderers.find(item => !basePids.includes(item.pid)) || null;
  report.firstOpen = {
    ok: !!axisOpened,
    processes: openSnap,
    overlayRenderer,
    overlayDom: await overlayDom(overlayWin),
    mainPage: await pageSummary(mainWin)
  };

  /* 3. 状态机计时循环播放 5 分钟并采样曲线 */
  const runtime = controller.getRuntime();
  fixture?.drive(runtime);
  let advances = 0;
  // A loop boundary emits both last and loopRestart for one physical input.
  runtime.on('progress', event => { if (!fixture || !event.loopRestart) advances += 1; });
  const started = await run(overlayWin, `window.overlayAPI.control('start')`);
  await waitFor(() => run(overlayWin, `document.getElementById('phase-chip').dataset.phase !== 'idle'`), 5000);
  await sleep(4500);
  const playStart = Date.now();
  const durationMs = Math.round(MINUTES * 60 * 1000);
  const intervalMs = Math.min(10000, Math.max(1000, Math.round(durationMs / 12)));
  let sampleIndex = 0;
  const interruptions = [];
  const interrupted = reason => interruptions.push({ elapsedMs: Date.now() - playStart, reason });
  const hidden = () => interrupted('悬浮窗提前隐藏');
  const minimized = () => interrupted('主窗口提前最小化');
  overlayWin.on('hide', hidden);
  mainWin.on('minimize', minimized);
  const startAdvances = advances;
  const startPulses = fixture?.stats().pulses;
  for (;;) {
    const snap = snapshot();
    const elapsedMs = Date.now() - playStart;
    const visible = !overlayWin.isDestroyed() && overlayWin.isVisible() &&
      !mainWin.isDestroyed() && mainWin.isVisible() && !mainWin.isMinimized();
    if (!visible || snap.rendererCount !== 2 || runtime.state !== 'running') {
      interrupted('双窗状态异常，渲染进程 ' + snap.rendererCount + '，播放状态 ' + runtime.state);
    }
    const previous = report.curve.at(-1);
    if (previous && elapsedMs - previous.elapsedMs >= 3000 && advances === previous.advances) {
      interrupted('计时播放未推进');
    }
    report.curve.push({
      index: sampleIndex,
      input: fixture?.stats(),
      cpuPercent: snap.cpuPercent,
      elapsedMs, visible, advances, state: runtime.state,
      memoryMB: snap.memoryMB,
      memoryAllMB: snap.memoryAllMB,
      memoryMainMB: snap.memoryMainMB,
      memoryRendererMB: snap.memoryRendererMB,
      memoryGpuMB: snap.memoryGpuMB,
      privateMB: snap.privateMB,
      privateMainMB: snap.privateMainMB,
      privateRendererMB: snap.privateRendererMB,
      mainHeapUsedMB: snap.mainHeap.heapUsedMB,
      rendererCount: snap.rendererCount,
      overlay: sampleIndex % 6 === 0 ? await overlayDom(overlayWin) : undefined
    });
    if (fixture) {
      const sample = report.curve.at(-1);
      console.log('CSP8', FIXTURE, elapsedMs, advances, sample.input.mode, runtime.mode, sample.overlay?.glyphs);
      if (runtime.steps.length !== 200 || runtime.mode !== 'input' ||
        sample.input.mode !== (FIXTURE === 'gamepad' ? 'active' : 'stopped') ||
        (sample.overlay && (sample.overlay.glyphs > 0) !== (FIXTURE === 'gamepad'))) {
        interrupted('输入源、键帽或逻辑步数不符合测试条件');
      }
      if (OUT) {
        fs.mkdirSync(path.dirname(OUT), { recursive: true });
        fs.writeFileSync(OUT, JSON.stringify(report, null, 2));
      }
    }
    sampleIndex += 1;
    if (interruptions.length || elapsedMs >= durationMs) break;
    await sleep(Math.min(intervalMs, Math.max(0, durationMs - (Date.now() - playStart))));
  }
  report.playback = { durationMs, elapsedMs: Date.now() - playStart, advances: advances - startAdvances, interruptions };
  if (fixture) report.playback.pulses = fixture.stats().pulses - startPulses;
  if (interruptions.length || advances === startAdvances) {
    if (OUT) {
      fs.mkdirSync(path.dirname(OUT), { recursive: true });
      fs.writeFileSync(OUT, JSON.stringify(report, null, 2), 'utf8');
    }
    throw new Error('双窗采样中断，结果无效 ' + JSON.stringify(report.playback));
  }
  const dualMemory = snapshot();
  const dualCpu = await sampleCpu(2500);
  const dualRafMain = await measureRaf(mainWin, 1200);
  const dualRafOverlay = await measureRaf(overlayWin, 1200);
  report.scenarios.dualVisible = {
    started,
    memory: dualMemory,
    cpu: dualCpu,
    rafMain: dualRafMain,
    rafOverlay: dualRafOverlay,
    overlayDom: await overlayDom(overlayWin),
    mainPage: await pageSummary(mainWin)
  };

  /* 4. 主窗口最小化、悬浮窗可见（单独记录，不代替可见状态） */
  mainWin.removeListener('minimize', minimized);
  if (fixture) mainWin.setMinimizable(true);
  mainWin.minimize();
  await sleep(2500);
  const minMemory = snapshot();
  const minCpu = await sampleCpu(2500);
  const minOverlayRaf = await measureRaf(overlayWin, 1200);
  report.scenarios.mainMinimized = {
    minimized: mainWin.isMinimized(),
    memory: minMemory,
    cpu: minCpu,
    rafOverlay: minOverlayRaf,
    overlayDom: await overlayDom(overlayWin),
    mainPage: await pageSummary(mainWin)
  };

  /* 5. 恢复主窗口响应与悬浮窗继续运行 */
  const restoreStarted = Date.now();
  mainWin.restore();
  mainWin.show();
  let restoreFrameMs = null;
  try {
    restoreFrameMs = await run(mainWin, `new Promise(resolve => {
      const started = performance.now();
      requestAnimationFrame(() => resolve(Math.round((performance.now() - started) * 10) / 10));
    })`);
  } catch (err) { restoreFrameMs = null; }
  const restoreRoundTripMs = Date.now() - restoreStarted;
  await sleep(2200);
  const restoredMemory = snapshot();
  const restoredCpu = await sampleCpu(2000);
  const restoredRaf = await measureRaf(mainWin, 1000);
  report.scenarios.restored = {
    restoreFrameMs,
    restoreRoundTripMs,
    durationMs: Date.now() - restoreStarted,
    memory: restoredMemory,
    cpu: restoredCpu,
    rafMain: restoredRaf,
    overlayDom: await overlayDom(overlayWin),
    mainPage: await pageSummary(mainWin)
  };

  /* 6. 隐藏并回收悬浮窗（默认 30 秒；--recycle-ms 仅作诊断加速） */
  overlayWin.removeListener('hide', hidden);
  await run(mainWin, `window.wwDesktop.hideOverlay()`);
  const hideAt = Date.now();
  const recycled = await waitFor(() => {
    const win = Windows.getOverlayWindow();
    return !win || win.isDestroyed();
  }, Math.max(5000, (RECYCLE_OVERRIDE || 30000) + 8000), 100);
  const recycleElapsedMs = Date.now() - hideAt;
  await sleep(500);
  const afterRecycle = snapshot();
  const residualRendererPids = afterRecycle.renderers.map(item => item.pid).filter(pid => !basePids.includes(pid));
  report.cleanup = {
    recycled: !!recycled,
    recycleElapsedMs,
    processes: afterRecycle,
    residualRendererPids,
    mainPage: await pageSummary(mainWin)
  };

  /* 7. 再次打开并跟练 */
  await sleep(600);
  const axisAgain = await run(mainWin, `AppOverlay.pushAxisToOverlay(null)`);
  const previousAdvances = advances;
  const overlayAgain = await waitFor(() => {
    const win = Windows.getOverlayWindow();
    return win && !win.isDestroyed() && !win.webContents.isLoading() ? win : null;
  }, 15000, 80);
  if (overlayAgain) {
    await waitFor(() => run(overlayAgain, `document.querySelectorAll('#track .step').length > 0`), 15000);
    Windows.setEditing(false);
    await sleep(800);
    await run(overlayAgain, `window.overlayAPI.control('start')`);
    await waitFor(() => run(overlayAgain, `document.getElementById('phase-chip').dataset.phase !== 'idle'`), 5000);
    await sleep(5200);
    const againMemory = snapshot();
    const againCpu = await sampleCpu(2500);
    const againRaf = await measureRaf(overlayAgain, 1200);
    report.scenarios.secondPractice = {
      reopened: !!axisAgain,
      memory: againMemory,
      cpu: againCpu,
      rafOverlay: againRaf,
      overlayDom: await overlayDom(overlayAgain),
      rendererPid: (againMemory.renderers.find(item => !basePids.includes(item.pid)) || {}).pid || null
    };
    await run(overlayAgain, `window.overlayAPI.control('pause')`);
  } else {
    report.scenarios.secondPractice = { reopened: false, error: '悬浮窗再次创建失败' };
  }

  const { mainOnly, dualVisible, mainMinimized, restored, secondPractice } = report.scenarios;
  const playing = item => item.overlayDom?.steps > 0 && ['startup', 'loop'].includes(item.overlayDom.phase);
  report.checks = {
    mainOnly: mainOnly.page.practice && mainOnly.raf.fps > 0,
    dualVisible: report.firstOpen.ok && dualVisible.rafMain.fps > 0 && dualVisible.rafOverlay.fps > 0 &&
      playing(dualVisible) && !interruptions.length && report.curve.every(item => !item.overlay || playing({ overlayDom: item.overlay })),
    minimized: mainMinimized.minimized && mainMinimized.rafOverlay.fps > 0 && playing(mainMinimized),
    restored: restored.rafMain.fps > 0 && Number.isFinite(restored.restoreFrameMs) && playing(restored),
    recycle: !!recycled && !residualRendererPids.length && recycleElapsedMs >= (RECYCLE_OVERRIDE || 30000) - 500,
    secondPractice: secondPractice.reopened && secondPractice.rafOverlay.fps > 0 &&
      playing(secondPractice) && advances > previousAdvances
  };
  if (fixture) {
    fixture.stop();
    const pad = FIXTURE === 'gamepad';
    report.checks.fixture = Math.abs(report.playback.advances - report.playback.pulses) <= 1 &&
      runtime.steps.length === 200 && runtime.mode === 'input' &&
      report.curve.every(row => row.input.mode === (pad ? 'active' : 'stopped') &&
        row.input.keyboard === !pad && (!row.overlay || (row.overlay.glyphs > 0) === pad)) &&
      report.playback.advances >= Math.floor(durationMs / 1000);
    runtime.stop();
    report.stopped = fixture.stats();
    report.checks.stopped = report.stopped.mode === 'stopped' && !report.stopped.keyboard;
  }
  if (OUT) {
    fs.mkdirSync(path.dirname(OUT), { recursive: true });
    fs.writeFileSync(OUT, JSON.stringify(report, null, 2), 'utf8');
  }
  console.log('DUAL_RESULT ' + JSON.stringify(report));
  try { if (overlayAgain && !overlayAgain.isDestroyed()) overlayAgain.destroy(); } catch (err) { /* 忽略 */ }
  try { mainWin.destroy(); } catch (err) { /* 忽略 */ }
  try { controller.dispose(); } catch (err) { /* 忽略 */ }
  try { InputMonitor.stop(); } catch (err) { /* 忽略 */ }
  try { backend.server.close(); } catch (err) { /* 忽略 */ }
  if (!Object.values(report.checks).every(Boolean)) throw new Error('双窗诊断未通过 ' + JSON.stringify(report.checks));
  app.exit(0);
}

app.on('window-all-closed', () => {});
app.whenReady().then(main).catch(err => {
  console.error('DUAL_ERROR ' + (err && err.stack ? err.stack : err));
  app.exit(1);
});
