/* ============================================================
 * IPC 分组 · 版本检查 / 自动更新 / 语言
 *
 * 手动更新（原有能力）: 读清单 → 提示新版本 → 打开下载页
 * 自动更新（1.1.1 新增）: electron-updater 可选，默认关闭
 * 语言: app.language 写入 overlay-settings.json，推送悬浮窗
 * ============================================================ */

const { app, shell } = require('electron');
const Settings = require('../settings');
const Updater = require('../updater');
const AutoUpdate = require('../auto-update');

const UPDATE_INTERVAL_MS = 24 * 60 * 60 * 1000;

module.exports = function registerUpdateIpc(ctx) {
  const { ipcMain, Windows, sendToOverlay } = ctx;
  const state = { autoRegistered: false };

  function effectiveManifestUrl() {
    return Updater.sanitizeUrl(process.env.WWAXIS_UPDATE_URL) ||
      Updater.sanitizeUrl((Settings.get().update || {}).manifestUrl);
  }

  function updateConfigPayload() {
    const saved = Settings.get().update || {};
    return {
      version: app.getVersion(),
      manifestUrl: saved.manifestUrl || '',
      envUrl: Updater.sanitizeUrl(process.env.WWAXIS_UPDATE_URL),
      effectiveUrl: effectiveManifestUrl(),
      lastCheckAt: Number(saved.lastCheckAt) || 0,
      autoEnabled: saved.autoEnabled === true,
      auto: AutoUpdate.status()
    };
  }

  async function runUpdateCheck(manifestUrl) {
    const url = Updater.sanitizeUrl(manifestUrl) || effectiveManifestUrl();
    if (!url) return { ok: false, error: '未配置更新清单地址' };

    const result = await Updater.checkForUpdate({
      manifestUrl: url,
      currentVersion: app.getVersion()
    });
    if (result.ok) Settings.patch({ update: { lastCheckAt: Date.now() } });
    return result;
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

  // 启动后台检查: 24 小时内只查一次, 有新版本才打扰用户
  async function autoCheck() {
    if (!effectiveManifestUrl()) return;
    const saved = Settings.get().update || {};
    if (Date.now() - (Number(saved.lastCheckAt) || 0) < UPDATE_INTERVAL_MS) return;

    const result = await runUpdateCheck();
    if (!result.ok || !result.hasUpdate) return;
    sendUpdateAvailable(result);
  }

  function sendAutoStatus(payload) {
    const win = Windows.getMainWindow();
    if (!win || win.isDestroyed() || win.webContents.isLoading()) return;
    win.webContents.send('update:auto-status', payload);
  }

  function ensureAutoUpdate() {
    if (state.autoRegistered) return;
    state.autoRegistered = true;
    AutoUpdate.init({ send: sendAutoStatus });
  }

  /* ---------- 手动更新 ---------- */

  ipcMain.handle('update:get-config', () => updateConfigPayload());

  ipcMain.handle('update:set-config', (_event, patch) => {
    const p = patch && typeof patch === 'object' ? patch : {};
    const next = {};

    if (typeof p.manifestUrl === 'string') {
      const raw = p.manifestUrl.trim();
      const prev = Updater.sanitizeUrl((Settings.get().update || {}).manifestUrl);
      if (raw) {
        const url = Updater.sanitizeUrl(raw);
        if (!url) return { ok: false, error: '更新清单地址必须是 https 链接（本机回环地址可用 http）' };
        next.manifestUrl = url;
      } else {
        next.manifestUrl = '';
      }
      if (next.manifestUrl !== prev) next.lastCheckAt = 0;
    }

    Settings.patch({ update: next });
    return Object.assign({ ok: true }, updateConfigPayload());
  });

  ipcMain.handle('update:check', (_event, manifestUrl) => runUpdateCheck(manifestUrl));

  ipcMain.handle('update:open', async (_event, url) => {
    const target = Updater.sanitizeUrl(url);
    if (!target) return { ok: false, error: '下载地址无效（只支持 https，本机回环地址可用 http）' };
    try {
      await shell.openExternal(target);
      return { ok: true };
    } catch (err) {
      return { ok: false, error: '打开下载页失败: ' + err.message };
    }
  });

  /* ---------- 自动更新（可选） ---------- */

  ipcMain.handle('update:auto-get', () => {
    ensureAutoUpdate();
    return AutoUpdate.status();
  });

  ipcMain.handle('update:auto-set', (_event, patch) => {
    ensureAutoUpdate();
    const p = patch && typeof patch === 'object' ? patch : {};
    const status = AutoUpdate.configure({
      autoEnabled: p.autoEnabled === true ? true : (p.autoEnabled === false ? false : undefined)
    });
    return Object.assign({ ok: true }, status);
  });

  ipcMain.handle('update:auto-check', () => AutoUpdate.check());
  ipcMain.handle('update:auto-download', () => AutoUpdate.download());
  ipcMain.handle('update:auto-install', () => {
    const ok = AutoUpdate.quitAndInstall();
    return ok ? { ok: true } : { ok: false, error: '没有已下载的更新，或自动更新未开启 / 开发模式不可安装' };
  });

  /* ---------- 语言 ---------- */

  ipcMain.handle('app:get-language', () => ({
    language: (Settings.get().app || {}).language || 'zh'
  }));

  ipcMain.handle('app:set-language', (_event, language) => {
    const lang = language === 'en' ? 'en' : 'zh';
    Settings.patch({ app: { language: lang } });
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
