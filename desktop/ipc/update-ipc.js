/* ============================================================
 * IPC 分组 · 应用更新 / 语言
 *
 * 正式更新（U1/U3）: 固定 GitHub 官方源，状态以主进程快照为准。
 * 旧 IPC（update:get-config / update:set-config / update:check /
 * update:open）仅保留兼容外壳：忽略自定义清单地址，open 只允许
 * 官方 GitHub Releases 链接，不能绕过官方源约束。
 * ============================================================ */

const { app, shell } = require('electron');
const Settings = require('../settings');
const Updater = require('../updater');
const AutoUpdate = require('../auto-update');
const Constants = require('../update/constants');

module.exports = function registerUpdateIpc(ctx) {
  const { ipcMain, Windows, sendToOverlay } = ctx;
  const state = { autoRegistered: false };

  function updateConfigPayload() {
    const saved = Settings.get().update || {};
    const snapshot = AutoUpdate.getSnapshot();
    return {
      version: app.getVersion(),
      manifestUrl: saved.manifestUrl || '',
      envUrl: Updater.sanitizeUrl(process.env.WWAXIS_UPDATE_URL),
      effectiveUrl: Constants.RELEASES_PAGE,
      lastCheckAt: snapshot.lastCheckAt,
      autoEnabled: saved.autoEnabled === true,
      auto: snapshot
    };
  }

  function sendUpdateAvailable(result) {
    const win = Windows.getMainWindow();
    if (!win || win.isDestroyed()) return;
    const send = () => {
      if (!win.isDestroyed()) win.webContents.send('update:available', result);
    };
    if (win.webContents.isLoading()) win.webContents.once('did-finish-load', send);
    else send();
  }

  function sendAutoStatus(payload) {
    const win = Windows.getMainWindow();
    if (!win || win.isDestroyed() || win.webContents.isLoading()) return;
    win.webContents.send('update:auto-status', payload);
  }

  function ensureAutoUpdate() {
    if (state.autoRegistered) return;
    state.autoRegistered = true;
    const options = { send: sendAutoStatus };
    if (typeof ctx.prepareInstall === 'function') options.prepareInstall = ctx.prepareInstall;
    if (typeof ctx.onUpdateInstallError === 'function') options.onInstallError = ctx.onUpdateInstallError;
    AutoUpdate.init(options);
  }

  // 启动检查统一走官方源（24 小时节流），不再读取旧 JSON 清单
  async function autoCheck() {
    ensureAutoUpdate();
    return AutoUpdate.startupCheck();
  }

  /* ---------- 兼容旧配置（自定义更新源已停用） ---------- */

  ipcMain.handle('update:get-config', () => updateConfigPayload());

  ipcMain.handle('update:set-config', (_event, patch) => {
    ensureAutoUpdate();
    const p = patch && typeof patch === 'object' ? patch : {};
    if (typeof p.autoEnabled === 'boolean') {
      const saved = AutoUpdate.configure({ autoEnabled: p.autoEnabled });
      if (saved && saved.ok === false) return saved;
    }
    // manifestUrl 不再写入、不再用于联网或安装
    return Object.assign({ ok: true }, updateConfigPayload());
  });

  ipcMain.handle('update:check', async () => {
    ensureAutoUpdate();
    const result = await AutoUpdate.check();
    const snapshot = AutoUpdate.getSnapshot();
    if (!result || !result.ok) {
      return {
        ok: false,
        errorCode: (result && result.errorCode) || snapshot.errorCode || 'network',
        error: (result && result.error) || snapshot.error || '检查更新失败'
      };
    }
    const hasUpdate = snapshot.state === 'available' && !!snapshot.info;
    const legacy = {
      ok: true,
      current: snapshot.version,
      latest: hasUpdate ? snapshot.info.version : snapshot.version,
      hasUpdate,
      url: hasUpdate ? Constants.RELEASES_PAGE : '',
      notes: hasUpdate ? snapshot.info.notes : '',
      manifestUrl: Constants.RELEASES_PAGE
    };
    if (hasUpdate) sendUpdateAvailable(legacy);
    return legacy;
  });

  ipcMain.handle('update:open', async (_event, url) => {
    const target = String(url == null ? '' : url).trim();
    if (!Constants.isOfficialReleaseUrl(target)) {
      return { ok: false, error: '只允许打开官方 GitHub Releases 页面或安装包链接' };
    }
    try {
      await shell.openExternal(target);
      return { ok: true };
    } catch (err) {
      return { ok: false, error: '打开官方页面失败: ' + err.message };
    }
  });

  /* ---------- 应用内更新（快照 + 任务） ---------- */

  ipcMain.handle('update:auto-get', () => {
    ensureAutoUpdate();
    return AutoUpdate.getSnapshot();
  });

  ipcMain.handle('update:auto-set', (_event, patch) => {
    ensureAutoUpdate();
    const p = patch && typeof patch === 'object' ? patch : {};
    return AutoUpdate.configure({
      autoEnabled: typeof p.autoEnabled === 'boolean' ? p.autoEnabled : undefined
    });
  });

  ipcMain.handle('update:auto-check', () => {
    ensureAutoUpdate();
    return AutoUpdate.check();
  });

  ipcMain.handle('update:auto-download', () => {
    ensureAutoUpdate();
    return AutoUpdate.download();
  });

  ipcMain.handle('update:auto-cancel', () => {
    ensureAutoUpdate();
    return AutoUpdate.cancel();
  });

  ipcMain.handle('update:auto-install', () => {
    ensureAutoUpdate();
    return AutoUpdate.install();
  });

  ipcMain.handle('update:open-official', (_event, kind) => {
    ensureAutoUpdate();
    return AutoUpdate.openOfficial(kind);
  });

  /* ---------- 语言 ---------- */

  ipcMain.handle('app:get-language', () => ({
    language: (Settings.get().app || {}).language || 'zh'
  }));

  ipcMain.handle('app:set-language', (_event, language) => {
    const lang = language === 'en' ? 'en' : 'zh';
    Settings.patch({ app: { language: lang } });
    ctx.tray.refreshMenu();
    sendToOverlay('overlay:language', lang);
    return { ok: true, language: lang };
  });

  ipcMain.handle('app:get-icon-style', () => ({
    iconStyle: (Settings.get().app || {}).iconStyle === 'action' ? 'action' : 'game'
  }));

  ipcMain.handle('app:set-icon-style', (_event, style) => {
    const iconStyle = style === 'action' ? 'action' : 'game';
    Settings.patch({ app: { iconStyle } });
    sendToOverlay('overlay:icon-style', iconStyle);
    return { ok: true, iconStyle };
  });

  /* ---------- 图形渲染模式（重启生效） ---------- */

  const GPU_MODES = ['auto', 'no-raster', 'compat'];
  function normalizeGpuMode(mode) {
    return GPU_MODES.includes(mode) ? mode : 'auto';
  }

  ipcMain.handle('app:get-gpu-mode', () => {
    const prefs = Settings.get().app || {};
    return { ok: true, mode: normalizeGpuMode(prefs.gpuMode), restartRequired: true };
  });

  ipcMain.handle('app:set-gpu-mode', (_event, mode) => {
    const next = normalizeGpuMode(mode);
    Settings.patch({ app: { gpuMode: next } });
    return { ok: true, mode: next, restartRequired: true };
  });

  ipcMain.handle('prefs:get', () => {
    const saved = Settings.get();
    return {
      language: (saved.app || {}).language || 'zh',
      theme: saved.theme,
      overlay: saved.overlay,
      keymap: saved.keymap,
      play: saved.play,
      update: updateConfigPayload()
    };
  });

  return { autoCheck, ensureAutoUpdate };
};
