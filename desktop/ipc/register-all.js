/* ============================================================
 * IPC 装配入口
 *
 * 统一包裹来源校验，再按域注册 window / overlay / runtime / record /
 * axis-files / hotkey / update / packs。
 * ============================================================ */

const { ipcMain: rawIpc, BrowserWindow, screen } = require('electron');
const Settings = require('../settings');
const Windows = require('../window-manager');
const InputMonitor = require('../input-monitor');
const Updater = require('../updater');
const TeamSlot = require('../team-slot');
const AxisFiles = require('../axis-files');
const Hotkey = require('../hotkey');
const { createTrayController } = require('../tray');
const { normalizeKeymap } = require('../axis-runtime');

const { createUpdateLifecycle } = require('../update/lifecycle');
const registerUpdateDataIpc = require('../update-data/ipc');
const Recorder = require('../recorder');
const { createRecordRecovery } = require('../record-recovery');
const registerWindowIpc = require('./window-ipc');
const registerAppLinksIpc = require('./app-links-ipc');
const registerCloudShareIpc = require('./cloud-share-ipc');
const registerOverlayIpc = require('./overlay-ipc');
const registerRuntimeIpc = require('./runtime-ipc');
const registerRecordIpc = require('./record-ipc');
const registerAxisFilesIpc = require('./axis-files-ipc');
const registerHotkeyIpc = require('./hotkey-ipc');
const registerUpdateIpc = require('./update-ipc');
const registerPacksIpc = require('./packs-ipc');

module.exports = function registerAllIpc({
  app, backend, controller, sendToOverlay, dataGuard, cloudShareOptions, recordOptions, captureBroker
}) {
  const trustedPrefix = `http://127.0.0.1:${backend.port}/`;
  const trustedSender = event => {
    const frame = event && event.senderFrame;
    const url = frame && frame.url;
    if (typeof url !== 'string' || !url.startsWith(trustedPrefix)) return false;
    const contents = event.sender;
    if (!contents || contents.isDestroyed() || frame !== contents.mainFrame) return false;
    const page = url.split(/[?#]/, 1)[0];
    if (contents === Windows.getMainWindow()?.webContents) {
      return page === trustedPrefix || page === trustedPrefix + 'index.html';
    }
    return contents === Windows.getOverlayWindow()?.webContents &&
      page === trustedPrefix + 'overlay/overlay.html';
  };
  const recordRecovery = createRecordRecovery(app.getPath('userData'));
  const lifecycle = dataGuard && createUpdateLifecycle({
    app, Windows, Settings, backend, guard: dataGuard,
    isBusy: () => recordRecovery.busy() || Recorder.status().recording ||
      (typeof registerRecordIpc.isActive === 'function' && registerRecordIpc.isActive()) ||
      ['running', 'armed', 'paused'].includes(controller.getRuntime()?.state)
  });
  const ipcMain = {
    handle(channel, listener) {
      rawIpc.handle(channel, (event, ...args) => {
        if (!trustedSender(event)) throw new Error('不允许的 IPC 调用来源');
        if (channel.startsWith('update:') || channel.startsWith('update-data:')) {
          const main = Windows.getMainWindow()?.webContents;
          if (!main || event.sender !== main || event.senderFrame !== main.mainFrame) throw new Error('仅允许主窗口操作更新');
        }
        if (lifecycle && !lifecycle.permits(channel)) return { ok: false, errorCode: 'busy' };
        return listener(event, ...args);
      });
    }
  };
  const ctx = {
    app,
    ipcMain,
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
    pad: controller.getPad(),
    runtime: controller.getRuntime(),
    sendToOverlay,
    inputFollowStatus: controller.inputFollowStatus,
    handleRuntimeControl: controller.handleRuntimeControl,
    applyInputFollow: controller.applyInputFollow,
    saveMouseSwitch: controller.saveMouseSwitch,
    currentMouseSwitch: controller.currentMouseSwitch,
    getCursorPoint: () => (recordOptions && typeof recordOptions.getCursorPoint === 'function'
      ? recordOptions.getCursorPoint()
      : screen.getCursorScreenPoint()),
    recordRecovery,
    dataGuard,
    captureBroker,
    recordOptions
  };

  const closeOverlay = registerOverlayIpc(ctx);
  ctx.tray = createTrayController({ app, Settings, Windows, closeOverlay,
    quitWarning() {
      if (registerRecordIpc.isActive() || Recorder.status().recording) return '请先完成或取消录制，再退出。';
      if (!recordRecovery.persist()) return '录制恢复副本写入失败或文件已变动。请先另存录制结果，检查磁盘和资料目录后重试。';
      return '';
    }
  });
  registerWindowIpc(ctx);
  registerAppLinksIpc(ctx);
  // 只有独立源码验收入口传入测试配置，发行版始终读取内置配置。
  registerCloudShareIpc(ctx, app.isPackaged === false ? cloudShareOptions : undefined);
  registerRuntimeIpc(ctx);
  registerRecordIpc(ctx);
  registerAxisFilesIpc(ctx);
  registerHotkeyIpc(ctx);
  if (lifecycle) {
    ctx.prepareInstall = lifecycle.prepareInstall;
    ctx.onUpdateInstallError = lifecycle.release;
    ctx.restoreBackup = lifecycle.restore;
    ipcMain.handle('update:prepared', lifecycle.answer);
    registerUpdateDataIpc(ctx, dataGuard);
  }
  const updateApi = registerUpdateIpc(ctx);
  registerPacksIpc(ctx);
  return { ...updateApi, tray: ctx.tray };
};
