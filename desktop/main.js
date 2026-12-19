/* ============================================================
 * 鸣潮可视化排轴器 · Electron 主进程（编排层）
 *
 * 只保留生命周期、后端启动与模块装配；
 * 运行时控制器在 desktop/runtime-controller.js，
 * IPC 装配在 desktop/ipc/register-all.js，具体 IPC 按域拆分。
 *
 * 安全边界:
 *   - 只做窗口展示, 不读取游戏进程 / 不注入 / 不模拟键鼠
 *   - 输入跟随为可选只读监听（默认开, 可在设置关）
 *   - 仅注册一个系统级播放快捷键（默认 F7，可在设置自定义；悬浮窗可见时生效）
 *   - 渲染层 contextIsolation + sandbox
 * ============================================================ */

const { app, BrowserWindow, Menu } = require('electron');
const path = require('path');
const { createAppServer } = require('../server/server');
const Settings = require('./settings');
const Windows = require('./window-manager');
const InputMonitor = require('./input-monitor');
const Hotkey = require('./hotkey');
const { createRuntimeController } = require('./runtime-controller');
const registerAllIpc = require('./ipc/register-all');

let backend = null;
let controller = null;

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

function initApp() {
  Settings.init();
  controller = createRuntimeController({ Settings, Windows, sendToOverlay });
  controller.initRuntime();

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
      const updateApi = registerAllIpc({ app, backend, controller, sendToOverlay });
      Menu.setApplicationMenu(null);
      Windows.createMainWindow();
      updateApi.ensureAutoUpdate();
      // 不阻塞启动; 没配置清单地址时直接跳过
      updateApi.autoCheck().catch(err => console.warn('[update] 自动检查失败:', err.message));
    })
    .catch(err => {
      console.error('[electron] 启动失败:', err);
      app.quit();
    });
}

/* ---------- 早期图形开关（必须在 app ready / GPU 进程启动前设置） ---------- */

function resolveEarlyGpuMode() {
  const args = Array.isArray(process.argv) ? process.argv.slice(1) : [];
  // 命令行优先: --disable-gpu / --ww-compat-gpu 走兼容模式, --disable-gpu-rasterization / --ww-low-gpu-mem 关闭光栅化
  if (args.includes('--disable-gpu') || args.includes('--ww-compat-gpu')) return 'compat';
  if (args.includes('--disable-gpu-rasterization') || args.includes('--ww-low-gpu-mem')) return 'no-raster';
  try {
    Settings.init();
    const mode = (Settings.get().app || {}).gpuMode;
    return ['auto', 'no-raster', 'compat'].includes(mode) ? mode : 'auto';
  } catch (err) {
    console.warn('[gpu] 读取图形模式失败, 使用默认硬件加速:', err.message);
    return 'auto';
  }
}

function applyEarlyGpuFlags() {
  const mode = resolveEarlyGpuMode();
  if (mode === 'compat') {
    app.commandLine.appendSwitch('disable-gpu');
  } else if (mode === 'no-raster') {
    app.commandLine.appendSwitch('disable-gpu-rasterization');
  }
  return mode;
}

// 单实例: 防止双开抢后端端口 / 重复悬浮窗
if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  applyEarlyGpuFlags();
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
  if (controller) controller.dispose();
  if (backend) {
    try {
      if (typeof backend.flush === 'function') backend.flush();
    } catch (err) { /* 忽略退出写盘失败 */ }
    try { backend.server.close(); } catch (err) { /* 忽略 */ }
  }
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
