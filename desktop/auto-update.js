/* ============================================================
 * 自动更新（electron-updater，可选，默认关闭）
 *
 * 设计:
 *   - electron-updater 作为可选依赖懒加载；未安装时 available=false,
 *     界面自动回退到「手动检查 + 打开下载页」
 *   - 默认关闭自动下载 / 自动安装；用户显式开启后才检查
 *   - 未签名包会被 Windows SmartScreen 拦截，状态里附带明确提示
 * ============================================================ */

const { app } = require('electron');
const Settings = require('./settings');
const Updater = require('./updater');

let autoUpdater = null;
let available = false;
let send = () => {};
let wired = false;
let lastState = '';

const SMARTSCREEN_TIP =
  '未签名安装包可能被 Windows SmartScreen 拦截：点「更多信息 → 仍要运行」。' +
  '如不放心，请手动下载新版本安装包覆盖安装。';

try {
  // 可选依赖: 打包 / 开发环境没装时不阻塞启动
  const mod = require('electron-updater');
  autoUpdater = mod.autoUpdater || (mod.default && mod.default.autoUpdater) || null;
  available = !!autoUpdater;
} catch (err) {
  autoUpdater = null;
  available = false;
}

function enabled() {
  return (Settings.get().update || {}).autoEnabled === true;
}

// electron-updater 走 generic 源: 取清单地址所在目录（需托管 latest.yml + 安装包）
function feedUrl() {
  const raw = process.env.WWAXIS_UPDATE_URL ||
    ((Settings.get().update || {}).manifestUrl || '');
  try {
    const safe = Updater.sanitizeUrl(raw);
    if (!safe) return '';
    const url = new URL(safe);
    url.pathname = url.pathname.replace(/[^/]*$/, '');
    url.search = '';
    url.hash = '';
    return url.toString();
  } catch (err) {
    return '';
  }
}

function applyFeed() {
  if (!available) return '';
  const url = feedUrl();
  if (!url) return '';
  try {
    autoUpdater.setFeedURL({ provider: 'generic', url });
  } catch (err) {
    console.warn('[auto-update] 设置更新源失败:', err.message);
  }
  return url;
}

function status() {
  return {
    available,
    enabled: enabled(),
    packaged: app.isPackaged,
    version: app.getVersion(),
    feedUrl: feedUrl(),
    smartScreenTip: SMARTSCREEN_TIP
  };
}

function emit(payload) {
  try {
    if (payload && payload.state) lastState = payload.state;
    send(Object.assign({}, status(), payload || {}));
  } catch (err) {
    console.warn('[auto-update] 推送状态失败:', err.message);
  }
}

function wire() {
  if (!available || wired) return;
  wired = true;

  autoUpdater.autoDownload = false;
  autoUpdater.autoInstallOnAppQuit = true;

  autoUpdater.on('checking-for-update', () => emit({ state: 'checking' }));
  autoUpdater.on('update-available', info => emit({
    state: 'available',
    info: info ? { version: info.version, releaseDate: info.releaseDate } : null
  }));
  autoUpdater.on('update-not-available', info => emit({
    state: 'none',
    info: info ? { version: info.version } : null
  }));
  autoUpdater.on('download-progress', progress => emit({
    state: 'progress',
    progress: progress ? {
      percent: Math.round(progress.percent || 0),
      transferred: progress.transferred,
      total: progress.total
    } : null
  }));
  autoUpdater.on('update-downloaded', info => emit({
    state: 'downloaded',
    info: info ? { version: info.version } : null,
    smartScreenTip: SMARTSCREEN_TIP
  }));
  autoUpdater.on('error', err => emit({
    state: 'error',
    error: (err && err.message) || '自动更新失败'
  }));
}

function availableForUpdates() {
  // 开发模式（npm start）没有安装包，electron-updater 无法真正更新
  return available && app.isPackaged;
}

function init(options) {
  const opts = options && typeof options === 'object' ? options : {};
  if (typeof opts.send === 'function') send = opts.send;
  wire();
  applyFeed();

  if (availableForUpdates() && enabled()) {
    // 启动后台检查一次；下载仍需用户点确认
    setTimeout(() => {
      autoUpdater.checkForUpdates().catch(err => emit({
        state: 'error',
        error: err.message
      }));
    }, 4000);
  }
  return status();
}

function configure(patch) {
  const p = patch && typeof patch === 'object' ? patch : {};
  if (typeof p.autoEnabled === 'boolean') {
    Settings.patch({ update: { autoEnabled: p.autoEnabled } });
    applyFeed();
    if (p.autoEnabled && !app.isPackaged) {
      emit({
        state: 'unavailable',
        error: '开发模式（npm start）不检查自动更新，请使用打包后的安装版'
      });
    } else if (p.autoEnabled && availableForUpdates() && feedUrl()) {
      autoUpdater.checkForUpdates().catch(err => emit({ state: 'error', error: err.message }));
    } else {
      emit({ state: p.autoEnabled ? 'unavailable' : 'off' });
    }
  }
  return status();
}

async function check() {
  if (!available) {
    return { ok: false, error: '未安装 electron-updater，请使用「检查更新」手动下载' };
  }
  if (!app.isPackaged) {
    return { ok: false, error: '开发模式不检查自动更新，请使用打包后的安装版' };
  }
  applyFeed();
  if (!feedUrl()) {
    return { ok: false, error: '未配置更新源：请在设置里填写更新清单地址（同一目录需托管 latest.yml）' };
  }
  try {
    await autoUpdater.checkForUpdates();
    return { ok: true };
  } catch (err) {
    return { ok: false, error: err.message };
  }
}

async function download() {
  if (!available) {
    return { ok: false, error: '未安装 electron-updater，请使用手动下载入口' };
  }
  if (!app.isPackaged) {
    return { ok: false, error: '开发模式不下载更新，请使用打包后的安装版' };
  }
  if (enabled() !== true) {
    return { ok: false, error: '自动更新已关闭，请先在设置里开启' };
  }
  applyFeed();
  if (!feedUrl()) {
    return { ok: false, error: '未配置更新源：请在设置里填写更新清单地址（同一目录需托管 latest.yml）' };
  }
  try {
    await autoUpdater.downloadUpdate();
    return { ok: true };
  } catch (err) {
    return { ok: false, error: err.message };
  }
}

function quitAndInstall() {
  if (!available || !app.isPackaged || enabled() !== true || lastState !== 'downloaded') return false;
  autoUpdater.quitAndInstall();
  return true;
}

module.exports = {
  SMARTSCREEN_TIP,
  init, status, configure, check, download, quitAndInstall, emit
};
