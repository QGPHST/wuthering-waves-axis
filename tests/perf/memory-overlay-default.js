/* ============================================================
 * P2 悬浮窗默认 30 秒复用 / 超期回收诊断（Electron 主进程）
 *
 * 不设置 WW_OVERLAY_RECYCLE_MS，验证正式默认策略：
 *   - 打开悬浮窗 → 隐藏后 30 秒内窗口保留（不销毁渲染进程）
 *   - 复用期内快速打开 / 隐藏 10 轮复用同一窗口与渲染进程
 *   - 最后一次隐藏超过 30 秒后销毁窗口、回收渲染进程且无残留 PID
 *
 * 运行: electron tests/perf/memory-overlay-default.js [--out=path]
 * 输出: 一行 OVERLAY_DEFAULT_RESULT {json}
 * ============================================================ */

'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const v8 = require('v8');
const { app, BrowserWindow, ipcMain } = require('electron');

const ROOT = path.resolve(__dirname, '..', '..');
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'wwaxis-mem-overlay-default-'));
app.setPath('userData', path.join(TMP, 'userData'));
process.env.WW_AXIS_DATA_DIR = path.join(TMP, 'data');
delete process.env.WW_OVERLAY_RECYCLE_MS;

const ARGS = process.argv.slice(2);
const OUT = (() => {
  const hit = ARGS.find(item => item.startsWith('--out='));
  return hit ? hit.slice('--out='.length) : '';
})();

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const round1 = value => Math.round(value * 10) / 10;
const wsKB = metric => (metric && metric.memory && metric.memory.workingSetSize) || 0;
const privKB = metric => (metric && metric.memory && metric.memory.privateBytes) || 0;

const AXIS = {
  name: 'P2 默认回收诊断轴',
  team: ['camellya', 'sanhua', 'shorekeeper'],
  startupSteps: [
    { type: 'switch', to: 'camellya' },
    { type: 'skill', charId: 'camellya', action: 'resonance' }
  ],
  loopSteps: [
    { type: 'switch', to: 'shorekeeper' },
    { type: 'skill', charId: 'shorekeeper', action: 'resonance' },
    { type: 'skill', charId: 'shorekeeper', action: 'ultimate' },
    { type: 'switch', to: 'camellya' },
    { type: 'skill', charId: 'camellya', action: 'normal' },
    { type: 'skill', charId: 'camellya', action: 'heavy' },
    { type: 'switch', to: 'sanhua' },
    { type: 'skill', charId: 'sanhua', action: 'resonance' },
    { type: 'skill', charId: 'sanhua', action: 'echo' },
    { type: 'skill', charId: 'sanhua', action: 'normal' }
  ]
};

function mainHeap() {
  const usage = process.memoryUsage();
  const heap = v8.getHeapStatistics();
  return {
    rssMB: round1(usage.rss / 1048576),
    heapUsedMB: round1(usage.heapUsed / 1048576),
    heapTotalMB: round1(usage.heapTotal / 1048576),
    v8HeapUsedMB: round1((heap.used_heap_size || 0) / 1048576),
    v8HeapTotalMB: round1((heap.total_heap_size || 0) / 1048576)
  };
}

function summarize() {
  const metrics = app.getAppMetrics() || [];
  const sum = types => metrics.filter(m => types.includes(m.type)).reduce((s, m) => s + wsKB(m), 0);
  const sumPriv = types => metrics.filter(m => types.includes(m.type)).reduce((s, m) => s + privKB(m), 0);
  const main = sum(['Browser']);
  const renderer = sum(['Tab']);
  const mainPrivate = sumPriv(['Browser']);
  const rendererPrivate = sumPriv(['Tab']);
  const total = metrics.reduce((s, m) => s + wsKB(m), 0);
  const renderers = metrics.filter(m => m.type === 'Tab').map(m => ({
    pid: m.pid,
    workingSetMB: round1(wsKB(m) / 1024),
    privateMB: round1(privKB(m) / 1024)
  }));
  return {
    memoryMB: round1((main + renderer) / 1024),
    memoryAllMB: round1(total / 1024),
    memoryMainMB: round1(main / 1024),
    memoryRendererMB: round1(renderer / 1024),
    memoryGpuMB: round1(sum(['GPU']) / 1024),
    memoryUtilityMB: round1(sum(['Utility']) / 1024),
    privateMB: round1((mainPrivate + rendererPrivate) / 1024),
    privateMainMB: round1(mainPrivate / 1024),
    privateRendererMB: round1(rendererPrivate / 1024),
    privateGpuMB: round1(sumPriv(['GPU']) / 1024),
    privateAllMB: round1(metrics.reduce((s, m) => s + privKB(m), 0) / 1024),
    rendererCount: renderers.length,
    renderers,
    mainHeap: mainHeap()
  };
}

async function waitFor(fn, timeout, interval) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    try {
      const value = await fn();
      if (value) return value;
    } catch (err) { /* 重试 */ }
    await sleep(interval || 80);
  }
  return null;
}

function registerOverlayIpc(Windows, Settings) {
  ipcMain.handle('overlay:init', () => ({
    settings: Settings.get(),
    axis: Windows.getCurrentAxis(),
    editing: Windows.getStatus().editing
  }));
  ipcMain.handle('hotkey:get', (_event, action) => {
    const key = action === 'lock' ? 'F6' : (action === 'peek' ? 'F5' : 'F7');
    return { ok: true, action, hotkey: key, active: key, visible: true, label: key, defaultHotkey: key };
  });
  ipcMain.handle('overlay:list-axes', () => ({ ok: true, files: [] }));
  ipcMain.handle('overlay:switch-axis', () => ({ ok: false, error: '诊断模式无轴文件' }));
  ipcMain.handle('runtime:control', () => ({ ok: true }));
  ipcMain.handle('runtime:status', () => ({ state: 'idle' }));
  ipcMain.handle('overlay:set-editing', (_event, value) => Windows.setEditing(!!value));
  ipcMain.handle('overlay:set-interactive', (_event, value) => Windows.setInteractive(!!value));
  ipcMain.handle('overlay:set-compact', (_event, value) => Windows.setCompact(!!value));
  ipcMain.handle('overlay:set-scale', (_event, value) => Windows.setOverlayScale(value));
  ipcMain.handle('overlay:close', () => Windows.closeOverlay());
  ipcMain.handle('overlay:save-settings', (_event, patch) => {
    const p = patch && typeof patch === 'object' ? patch : {};
    const next = {};
    ['bgAlpha', 'contentAlpha', 'pointerAlpha'].forEach(key => {
      if (Number.isFinite(p[key])) next[key] = Math.min(Math.max(p[key], 0), 1);
    });
    if (Number.isFinite(p.scale)) next.scale = Math.min(Math.max(p.scale, 0.8), 1.5);
    const saved = Settings.patch({ overlay: next }).overlay;
    const overlay = Windows.getOverlayWindow();
    if (overlay && !overlay.isDestroyed()) overlay.webContents.send('overlay:settings', saved);
    return saved;
  });
}

async function main() {
  const { createAppServer } = require(path.join(ROOT, 'server', 'server.js'));
  const Settings = require(path.join(ROOT, 'desktop', 'settings.js'));
  const Windows = require(path.join(ROOT, 'desktop', 'window-manager.js'));

  const backend = await createAppServer({ port: 0 });
  Settings.init();
  Windows.init(backend.port);
  registerOverlayIpc(Windows, Settings);

  const mainWin = new BrowserWindow({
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
  mainWin.setAlwaysOnTop(true, 'screen-saver');
  mainWin.showInactive();
  await mainWin.loadFile(path.join(ROOT, 'index.html'));
  await mainWin.webContents.executeJavaScript(`
    localStorage.setItem('wwaxis-first-run-v1', '1');
    localStorage.setItem('wwaxis_editor_layout', 'studio');
    true;
  `);
  await mainWin.loadFile(path.join(ROOT, 'index.html'));
  await waitFor(async () => mainWin.webContents.executeJavaScript(
    `!!document.querySelector('.char-item') && typeof App !== 'undefined'`
  ), 15000);
  await sleep(500);

  const baseline = summarize();
  const basePids = baseline.renderers.map(item => item.pid);
  const report = {
    recycleMs: 30000,
    axis: { startup: AXIS.startupSteps.length, loop: AXIS.loopSteps.length },
    baseline,
    firstOpen: null,
    afterHide: null,
    reuse: null,
    expiry: null,
    at: new Date().toISOString()
  };

  const open = async (waitMs) => {
    Windows.showOverlay(AXIS);
    const win = Windows.getOverlayWindow();
    if (!win) throw new Error('悬浮窗未创建');
    await waitFor(() => !win.webContents.isLoading(), 15000, 60);
    await waitFor(() => win.webContents.executeJavaScript(
      `document.querySelectorAll('#track .step').length > 0`
    ), 15000);
    await sleep(waitMs == null ? 420 : waitMs);
    return win;
  };

  const firstWin = await open();
  const firstPid = summarize().renderers.find(item => !basePids.includes(item.pid)) || null;
  report.firstOpen = {
    processes: summarize(),
    overlayRenderer: firstPid,
    overlayDom: await firstWin.webContents.executeJavaScript(`({
      steps: document.querySelectorAll('#track .step').length,
      nodes: document.querySelectorAll('*').length,
      images: document.images.length
    })`)
  };

  const hideAt = Date.now();
  Windows.hideOverlay();
  await sleep(500);
  const winAfterHide = Windows.getOverlayWindow();
  report.afterHide = {
    elapsedMs: Date.now() - hideAt,
    windowStillExists: !!(winAfterHide && !winAfterHide.isDestroyed()),
    visible: !!(winAfterHide && !winAfterHide.isDestroyed() && winAfterHide.isVisible()),
    processes: summarize()
  };

  const rounds = 10;
  let sameWindow = 0;
  let sameRenderer = 0;
  const newPids = new Set();
  const reuseStart = Date.now();
  let lastHideAt = reuseStart;
  for (let i = 0; i < rounds; i += 1) {
    const win = await open(260);
    if (win === firstWin) sameWindow += 1;
    const proc = summarize();
    const extra = proc.renderers.find(item => !basePids.includes(item.pid));
    if (extra && firstPid && extra.pid === firstPid.pid) sameRenderer += 1;
    proc.renderers.forEach(item => { if (!basePids.includes(item.pid)) newPids.add(item.pid); });
    Windows.hideOverlay();
    lastHideAt = Date.now();
    await sleep(160);
  }
  const reuseElapsedMs = lastHideAt - reuseStart;
  const stillAlive = Windows.getOverlayWindow();
  report.reuse = {
    rounds,
    elapsedMs: reuseElapsedMs,
    sameWindowRounds: sameWindow,
    sameRendererRounds: sameRenderer,
    newRendererPids: Array.from(newPids),
    windowStillExistsAfterLastHide: !!(stillAlive && !stillAlive.isDestroyed()),
    processes: summarize(),
    withinRecycleWindow: reuseElapsedMs < 30000
  };

  const recycled = await waitFor(() => {
    const win = Windows.getOverlayWindow();
    return !win || win.isDestroyed();
  }, 36000, 150);
  const expiryElapsedMs = Date.now() - lastHideAt;
  await sleep(700);
  const afterExpiry = summarize();
  const residual = afterExpiry.renderers.map(item => item.pid).filter(pid => !basePids.includes(pid));
  report.expiry = {
    recycled: !!recycled,
    elapsedSinceLastHideMs: expiryElapsedMs,
    processes: afterExpiry,
    residualRendererPids: residual
  };

  report.checks = {
    hidden: report.afterHide.windowStillExists && !report.afterHide.visible,
    reuse: report.reuse.withinRecycleWindow && report.reuse.windowStillExistsAfterLastHide &&
      sameWindow === rounds && sameRenderer === rounds && newPids.size === 1,
    expiry: !!recycled && expiryElapsedMs >= report.recycleMs - 500 && !residual.length
  };
  if (OUT) {
    fs.mkdirSync(path.dirname(OUT), { recursive: true });
    fs.writeFileSync(OUT, JSON.stringify(report, null, 2), 'utf8');
  }
  console.log('OVERLAY_DEFAULT_RESULT ' + JSON.stringify(report));
  try { mainWin.destroy(); } catch (err) { /* 忽略 */ }
  try { backend.server.close(); } catch (err) { /* 忽略 */ }
  if (!Object.values(report.checks).every(Boolean)) throw new Error('复用诊断未通过 ' + JSON.stringify(report.checks));
  app.exit(0);
}

app.on('window-all-closed', () => {});
app.whenReady().then(main).catch(err => {
  console.error('OVERLAY_DEFAULT_ERROR ' + (err && err.stack ? err.stack : err));
  app.exit(1);
});
