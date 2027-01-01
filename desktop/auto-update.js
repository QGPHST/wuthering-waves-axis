/* ============================================================
 * 应用内更新（electron-updater）
 *
 * 适配层：加载真实 electron-updater / app / shell / Settings，
 * 交给 desktop/update/engine.js 状态机。正式更新源固定为
 * GitHub QGPHST/wuthering-waves-axis 稳定频道。
 * ============================================================ */

'use strict';

const { app, shell } = require('electron');
const Settings = require('./settings');
const Identity = require('./update/identity');
const Engine = require('./update/engine');

const SMARTSCREEN_TIP =
  '未签名安装包可能被 Windows SmartScreen 拦截。' +
  '如不放心，请手动下载官方安装包并核对发布页。';

let engine = null;

function loadUpdater() {
  try {
    // 运行依赖损坏时仍允许离线启动和手动下载
    const mod = require('electron-updater');
    return mod.autoUpdater || (mod.default && mod.default.autoUpdater) || null;
  } catch (err) {
    return null;
  }
}

function detectMode() {
  return Identity.detectIdentity({
    appInfo: {
      isPackaged: app.isPackaged,
      execPath: process.execPath,
      version: app.getVersion()
    },
    platform: process.platform,
    registryKeys: ['HKLM\\Software\\' + require('./update/constants').APP_GUID],
    env: process.env
  }).mode;
}

function getEngine() {
  if (engine) return engine;
  engine = Engine.createUpdateEngine({
    updater: loadUpdater(),
    verifyManifest: require('./update/signature').verify,
    launchProtectedInstaller: require('./update/protected-launch').launchProtectedInstaller,
    onInstallerAccepted: () => app.quit(),
    appInfo: {
      version: app.getVersion(),
      isPackaged: app.isPackaged,
      execPath: process.execPath
    },
    detectMode,
    settings: Settings,
    openExternal: url => shell.openExternal(url)
  });
  return engine;
}

function init(options) {
  return getEngine().init(options);
}

function getSnapshot() {
  return getEngine().snapshot();
}

function configure(patch) {
  return getEngine().configure(patch);
}

function check() {
  return getEngine().check();
}

function startupCheck() {
  return getEngine().startupCheck();
}

function download() {
  return getEngine().download();
}

function cancel() {
  return getEngine().cancel();
}

function install() {
  return getEngine().install();
}

function abortInstall(payload) {
  return getEngine().abortInstall(payload);
}

function openOfficial(kind) {
  return getEngine().openOfficial(kind);
}

function setPrepareInstall(fn) {
  getEngine().setPrepareInstall(fn);
}

function setInstallErrorHandler(fn) {
  getEngine().setInstallErrorHandler(fn);
}

module.exports = {
  SMARTSCREEN_TIP,
  init,
  getSnapshot,
  status: getSnapshot,
  configure,
  check,
  startupCheck,
  download,
  cancel,
  install,
  abortInstall,
  openOfficial,
  setPrepareInstall,
  setInstallErrorHandler
};
