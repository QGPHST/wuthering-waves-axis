/* ============================================================
 * 鸣潮可视化排轴器 · Electron 主进程（装配层）
 *
 * 只保留生命周期、后端、播放状态机与模块装配；
 * IPC 按域拆分到 desktop/ipc/：
 *   window-ipc.js       窗口控制 / 主题底色
 *   overlay-ipc.js      悬浮窗显示 / 设置 / 切轴
 *   runtime-ipc.js      状态机 / 输入跟随 / 键位 / 播放行为
 *   axis-files-ipc.js   轴文件与通用文本文件读写
 *   update-ipc.js       版本检查 / 自动更新 / 语言
 *   packs-ipc.js        角色数据包
 *
 * 安全边界:
 *   - 只做窗口展示, 不读取游戏进程 / 不注入 / 不模拟键鼠
 *   - 输入跟随为可选只读监听（默认开, 可在设置关）
 *   - 仅注册一个系统级播放快捷键（默认 F7，可在设置自定义；悬浮窗可见时生效）
 *   - 渲染层 contextIsolation + sandbox
 * ============================================================ */

const { app, BrowserWindow, Menu, screen } = require('electron');
const path = require('path');
const { createAppServer } = require('../server/server');
const Settings = require('./settings');
const Windows = require('./window-manager');
const InputMonitor = require('./input-monitor');
const Updater = require('./updater');
const TeamSlot = require('./team-slot');
const AxisFiles = require('./axis-files');
const Hotkey = require('./hotkey');
const { AxisRuntime, normalizeKeymap } = require('./axis-runtime');

const registerWindowIpc = require('./ipc/window-ipc');
const registerOverlayIpc = require('./ipc/overlay-ipc');
const registerRuntimeIpc = require('./ipc/runtime-ipc');
const registerRecordIpc = require('./ipc/record-ipc');
const registerAxisFilesIpc = require('./ipc/axis-files-ipc');
const registerHotkeyIpc = require('./ipc/hotkey-ipc');
const registerUpdateIpc = require('./ipc/update-ipc');
const registerPacksIpc = require('./ipc/packs-ipc');

let backend = null;
let runtime = null;

function sendToOverlay(channel, payload) {
  const win = Windows.getOverlayWindow();
  if (!win || win.isDestroyed() || win.webContents.isLoading()) return;
  win.webContents.send(channel, payload);
}

async function startBackend() {
  if (app.isPackaged) {
    process.env.WW_AXIS_DATA_DIR = path.join(app.getPath('userData'), 'data');
  }
  try {
    backend = await createAppServer({ port: 3789 });
  } catch (e) {
    console.warn('[electron] 3789 被占用, 改用随机端口');
    backend = await createAppServer({ port: 0 });
  }
  return backend.port;
}

function clamp(value, min, max) {
  return Math.min(Math.max(value, min), max);
}

/* ---------- P2 输入跟随 ---------- */

function inputFollowStatus() {
  const saved = Settings.get().inputFollow || {};
  const monitor = InputMonitor.status();
  const requested = !!saved.enabled;
  return {
    requested,
    active: requested && monitor.available,
    available: monitor.available,
    running: monitor.running,
    backend: monitor.backend,
    error: monitor.error,
    mouseSwitch: currentMouseSwitch(),
    mode: runtime ? runtime.mode : 'timed'
  };
}

/* ---------- 鼠标点队伍栏切人 ---------- */

let mouseSwitchCache = null;

function currentMouseSwitch() {
  if (!mouseSwitchCache) {
    mouseSwitchCache = TeamSlot.normalizeMouseSwitch(
      (Settings.get().inputFollow || {}).mouseSwitch
    );
  }
  return mouseSwitchCache;
}

function saveMouseSwitch(patch) {
  const next = TeamSlot.normalizeMouseSwitch(Object.assign({}, currentMouseSwitch(), patch || {}));
  Settings.patch({ inputFollow: { mouseSwitch: next } });
  mouseSwitchCache = next;
  return next;
}

function toDipPoint(event) {
  const raw = { x: Math.round(event.x), y: Math.round(event.y) };
  if (!Number.isFinite(raw.x) || !Number.isFinite(raw.y)) return null;
  try {
    if (typeof screen.screenToDipPoint === 'function') {
      const point = screen.screenToDipPoint(raw);
      if (point && Number.isFinite(point.x) && Number.isFinite(point.y)) return point;
    }
  } catch (err) { /* 老版本 Electron 没有该 API */ }
  return raw;
}

function detectTeamClick(event) {
  const config = currentMouseSwitch();
  if (!config.enabled) return 0;
  if (!event || event.type !== 'mousedown' || event.code !== 'Mouse0') return 0;

  const point = toDipPoint(event);
  if (!point) return 0;

  let display = null;
  try {
    display = screen.getDisplayNearestPoint(point);
  } catch (err) { /* 忽略 */ }
  if (!display || !display.bounds) return 0;
  return TeamSlot.detectTeamSlot(point, display.bounds, config);
}

function syncMonitor() {
  if (!runtime) return;
  const active = runtime.mode === 'input' &&
    (runtime.state === 'running' || runtime.state === 'armed');

  if (!active) {
    InputMonitor.stop();
    return;
  }
  if (!InputMonitor.start(event => {
    const slot = detectTeamClick(event);
    if (slot) {
      runtime.feedTeamSwitch(slot);
      return;
    }
    runtime.feed(event);
  })) {
    runtime.setMode('timed');
    sendToOverlay('axis:monitor', inputFollowStatus());
  }
}

function applyInputFollow(requested) {
  const want = !!requested;
  const available = InputMonitor.available();

  runtime.setMode(want && available ? 'input' : 'timed');
  if (!want || !available) InputMonitor.stop();
  else syncMonitor();

  const status = inputFollowStatus();
  sendToOverlay('axis:monitor', status);
  return status;
}

function initRuntime() {
  const saved = Settings.get();
  runtime = new AxisRuntime(Object.assign({
    countdownMs: 3000,
    keymap: saved.keymap
  }, saved.play || {}));

  runtime.on('state', snapshot => {
    syncMonitor();
    sendToOverlay('axis:state', Object.assign({}, snapshot, {
      monitor: inputFollowStatus()
    }));
  });
  runtime.on('progress', payload => sendToOverlay('axis:progress', payload));
  runtime.on('countdown', payload => sendToOverlay('axis:countdown', payload));
  runtime.on('warning', payload => sendToOverlay('axis:warning', payload));

  runtime.load(Windows.getCurrentAxis());
  applyInputFollow((Settings.get().inputFollow || {}).enabled);
}

function handleRuntimeControl(action, value) {
  if (!runtime) return null;

  switch (action) {
    case 'start':
      runtime.load(Windows.getCurrentAxis());
      runtime.start();
      break;
    case 'pause': runtime.pause(); break;
    case 'resume': runtime.resume(); break;
    case 'stop': runtime.stop(); break;
    case 'next': runtime.next(); break;
    case 'prev': runtime.prev(); break;
    case 'jump':
      if (value && typeof value === 'object') runtime.jumpTo(value.phase, value.index);
      break;
    case 'anchor':
      if (typeof value === 'string') runtime.jumpToAnchor(value);
      break;
    case 'set-var':
      if (value && typeof value === 'object') runtime.setVariable(value.name, value.value);
      break;
    case 'restart': {
      const axis = Windows.getCurrentAxis();
      runtime.jumpTo(
        axis && axis.startupSteps && axis.startupSteps.length ? 'startup' : 'loop',
        0
      );
      break;
    }
    case 'set-loop': runtime.setLoop(!!value); break;
    default: break;
  }

  return Object.assign({}, runtime.snapshot(), { monitor: inputFollowStatus() });
}

/* ---------- IPC 装配 ---------- */

function registerIpc() {
  const ctx = {
    app,
    ipcMain: require('electron').ipcMain,
    BrowserWindow,
    screen,
    Settings,
    Windows,
    InputMonitor,
    Updater,
    TeamSlot,
    normalizeKeymap,
    axisFiles: AxisFiles,
    Hotkey,
    runtime,
    sendToOverlay,
    inputFollowStatus,
    handleRuntimeControl,
    applyInputFollow,
    saveMouseSwitch,
    currentMouseSwitch
  };

  registerWindowIpc(ctx);
  registerOverlayIpc(ctx);
  registerRuntimeIpc(ctx);
  registerRecordIpc(ctx);
  registerAxisFilesIpc(ctx);
  registerHotkeyIpc(ctx);
  const updateApi = registerUpdateIpc(ctx);
  registerPacksIpc(ctx);
  return updateApi;
}

function initApp() {
  Settings.init();
  initRuntime();

  startBackend()
    .then(port => {
      Windows.init(port);
      // 悬浮窗可见时才注册快捷键; 隐藏 / 关闭后由 Hotkey 模块注销
      Hotkey.setHandler(action => {
        const map = { lock: 'toggle-lock', peek: 'toggle-peek' };
        sendToOverlay('overlay:hotkey', { action: map[action] || 'toggle-play' });
      });
      Hotkey.setDesired(Settings.get().hotkey || {});
      Windows.setVisibilityHook(visible => Hotkey.setVisible(visible));
      const updateApi = registerIpc();
      Menu.setApplicationMenu(null);
      Windows.createMainWindow();
      // 不阻塞启动; 没配置清单地址时直接跳过
      updateApi.autoCheck().catch(err => console.warn('[update] 自动检查失败:', err.message));
    })
    .catch(err => {
      console.error('[electron] 启动失败:', err);
      app.quit();
    });
}

// 单实例: 防止双开抢后端端口 / 重复悬浮窗
if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => {
    let win = Windows.getMainWindow();
    // 主窗口已被关闭但进程仍在时, 重新创建而不是静默失败
    if (!win || win.isDestroyed()) win = Windows.createMainWindow();
    if (win) {
      if (win.isMinimized()) win.restore();
      win.show();
      win.focus();
    }
  });

  app.whenReady().then(initApp);
}

app.on('activate', () => {
  if (BrowserWindow.getAllWindows().length === 0) {
    if (!Windows.getMainWindow()) Windows.createMainWindow();
  }
});

app.on('will-quit', () => {
  InputMonitor.stop();
  Hotkey.dispose();
  if (runtime) runtime.dispose();
});

app.on('window-all-closed', () => {
  if (backend && backend.server) {
    try { backend.server.close(); } catch (err) { /* 忽略 */ }
  }
  if (process.platform !== 'darwin') app.quit();
});
