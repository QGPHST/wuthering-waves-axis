/* ============================================================
 * P1 悬浮窗内存与生命周期诊断（Electron 主进程）
 *
 * 走真实 desktop/window-manager 路径创建 / 隐藏 / 回收透明悬浮窗:
 *   - 打开前主窗口进程基线
 *   - 悬浮窗打开时独立渲染进程的内存与 DOM
 *   - 隐藏 → 空闲回收后渲染进程退出确认
 *   - 反复打开 / 关闭 10 轮后的进程与内存
 *
 * 运行: electron tests/perf/memory-overlay.js [--out=path]
 * 输出: 一行 OVERLAY_RESULT {json}
 * 说明: 使用临时 userData 与测试悬浮窗回收时长(300ms), 不写入真实配置。
 * ============================================================ */

'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const v8 = require('v8');
const { app, BrowserWindow, ipcMain } = require('electron');

const ROOT = path.resolve(__dirname, '..', '..');
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'wwaxis-mem-overlay-'));
app.setPath('userData', path.join(TMP, 'userData'));
process.env.WW_AXIS_DATA_DIR = path.join(TMP, 'data');
process.env.WW_OVERLAY_RECYCLE_MS = '300';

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
  name: 'P1 内存诊断轴',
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

function registerOverlayIpc(Windows, Settings, stats) {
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
    if (typeof p.animation === 'boolean') next.animation = p.animation;
    if (typeof p.showCharName === 'boolean') next.showCharName = p.showCharName;
    const saved = Settings.patch({ overlay: next }).overlay;
    const overlay = Windows.getOverlayWindow();
    if (overlay && !overlay.isDestroyed()) overlay.webContents.send('overlay:settings', saved);
    stats.settingsSaves += 1;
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
  const stats = { settingsSaves: 0 };
  registerOverlayIpc(Windows, Settings, stats);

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

  const openOverlay = async () => {
    Windows.showOverlay(AXIS);
    const win = Windows.getOverlayWindow();
    if (!win) throw new Error('悬浮窗未创建');
    await waitFor(() => !win.webContents.isLoading(), 15000, 60);
    await waitFor(() => win.webContents.executeJavaScript(
      `document.querySelectorAll('#track .step').length > 0`
    ), 15000);
    await sleep(450);
    return win;
  };
  const closeOverlay = async () => {
    Windows.hideOverlay();
    // 等待空闲回收销毁窗口并释放渲染进程
    const gone = await waitFor(() => {
      const win = Windows.getOverlayWindow();
      return !win || win.isDestroyed();
    }, 5000, 80);
    await sleep(500);
    return !!gone;
  };

  // 首次打开
  const firstWin = await openOverlay();
  const firstOpen = await firstWin.webContents.executeJavaScript(`({
    steps: document.querySelectorAll('#track .step').length,
    nodes: document.querySelectorAll('*').length,
    images: document.images.length,
    imagesLoaded: Array.from(document.images).filter(i => i.complete && i.naturalWidth > 0).length
  })`);
  const openSnapshot = summarize();
  const overlayPid = openSnapshot.renderers.find(item => !basePids.includes(item.pid));
  const overlayRenderer = overlayPid || null;
  const firstRecycled = await closeOverlay();
  const afterClose = summarize();

  // 反复打开 / 关闭 10 轮（每轮真实创建并回收）
  const rounds = 10;
  let recycled = 0;
  const roundSeries = [];
  for (let i = 0; i < rounds; i += 1) {
    const win = await openOverlay();
    if (i === 0) {
      await win.webContents.executeJavaScript(`true`);
    }
    const closed = await closeOverlay();
    if (closed) recycled += 1;
    const snap = summarize();
    roundSeries.push({
      round: i + 1,
      recycled: closed,
      memoryMainMB: snap.memoryMainMB,
      memoryRendererMB: snap.memoryRendererMB,
      memoryGpuMB: snap.memoryGpuMB,
      privateMainMB: snap.privateMainMB,
      privateRendererMB: snap.privateRendererMB,
      privateGpuMB: snap.privateGpuMB,
      mainHeapUsedMB: snap.mainHeap.heapUsedMB,
      mainHeapTotalMB: snap.mainHeap.heapTotalMB,
      rendererCount: snap.rendererCount
    });
  }
  const afterRounds = summarize();
  const residualPids = afterRounds.renderers.map(item => item.pid).filter(pid => !basePids.includes(pid));

  const report = {
    axis: { startup: AXIS.startupSteps.length, loop: AXIS.loopSteps.length },
    recycleMs: 300,
    baseline,
    firstOpen: {
      processes: openSnapshot,
      overlayPid: overlayRenderer ? overlayRenderer.pid : null,
      overlayRenderer,
      overlayDom: firstOpen
    },
    firstClose: { recycled: firstRecycled, processes: afterClose },
    rounds: {
      count: rounds,
      recycled,
      residualRendererPids: residualPids,
      processes: afterRounds,
      roundSeries,
      growthMemoryMB: round1(afterRounds.memoryMB - baseline.memoryMB),
      growthAllMB: round1(afterRounds.memoryAllMB - baseline.memoryAllMB),
      growthPrivateMB: round1(afterRounds.privateMB - baseline.privateMB),
      growthPrivateMainMB: round1(afterRounds.privateMainMB - baseline.privateMainMB),
      growthPrivateRendererMB: round1(afterRounds.privateRendererMB - baseline.privateRendererMB)
    },
    settingsSaves: stats.settingsSaves,
    at: new Date().toISOString()
  };

  if (OUT) {
    fs.mkdirSync(path.dirname(OUT), { recursive: true });
    fs.writeFileSync(OUT, JSON.stringify(report, null, 2), 'utf8');
  }
  console.log('OVERLAY_RESULT ' + JSON.stringify(report));
  try { mainWin.destroy(); } catch (err) { /* 忽略 */ }
  try { backend.server.close(); } catch (err) { /* 忽略 */ }
  app.exit(0);
}

app.on('window-all-closed', () => {});
app.whenReady().then(main).catch(err => {
  console.error('OVERLAY_ERROR ' + (err && err.stack ? err.stack : err));
  app.exit(1);
});
