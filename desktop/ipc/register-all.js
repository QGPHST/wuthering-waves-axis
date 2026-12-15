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
const { normalizeKeymap } = require('../axis-runtime');

const registerWindowIpc = require('./window-ipc');
const registerOverlayIpc = require('./overlay-ipc');
const registerRuntimeIpc = require('./runtime-ipc');
const registerRecordIpc = require('./record-ipc');
const registerAxisFilesIpc = require('./axis-files-ipc');
const registerHotkeyIpc = require('./hotkey-ipc');
const registerUpdateIpc = require('./update-ipc');
const registerPacksIpc = require('./packs-ipc');

module.exports = function registerAllIpc({ app, backend, controller, sendToOverlay }) {
  const trustedPrefix = `http://127.0.0.1:${backend.port}/`;
  const trustedSender = event => {
    const frame = event && event.senderFrame;
    const url = frame && frame.url;
    return typeof url === 'string' && url.startsWith(trustedPrefix);
  };
  const ipcMain = {
    handle(channel, listener) {
      rawIpc.handle(channel, (event, ...args) => {
        if (!trustedSender(event)) throw new Error('不允许的 IPC 调用来源');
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
    runtime: controller.getRuntime(),
    sendToOverlay,
    inputFollowStatus: controller.inputFollowStatus,
    handleRuntimeControl: controller.handleRuntimeControl,
    applyInputFollow: controller.applyInputFollow,
    saveMouseSwitch: controller.saveMouseSwitch,
    currentMouseSwitch: controller.currentMouseSwitch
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
};
