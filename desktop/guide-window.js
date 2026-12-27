/* ============================================================
 * 鸣潮可视化排轴器 · 使用文档窗口
 *
 * 独立于主窗口的单例文档窗口：
 *   - 直接加载包内 guide/index.html（asar 内也可读）
 *   - 原生标题栏，不注入 preload / Node，保持 sandbox
 *   - 只允许 GitHub 仓库链接交给系统浏览器，其余跳转一律拦截
 * ============================================================ */

const path = require('path');
const { BrowserWindow, shell } = require('electron');

const STAR_URL = 'https://github.com/QGPHST/wuthering-waves-axis';
let guideWin = null;

function isAllowedExternal(url) {
  try {
    const parsed = new URL(String(url || ''));
    const repo = new URL(STAR_URL);
    return !parsed.username && !parsed.password && parsed.origin === repo.origin &&
      (parsed.pathname === repo.pathname || parsed.pathname.startsWith(repo.pathname + '/'));
  } catch (err) {
    return false;
  }
}

function guardNavigation(win) {
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (isAllowedExternal(url)) shell.openExternal(url).catch(() => {});
    return { action: 'deny' };
  });
  win.webContents.on('will-navigate', (event, url) => {
    if (url !== win.webContents.getURL()) event.preventDefault();
  });
}

function open(options) {
  if (guideWin && !guideWin.isDestroyed()) {
    if (guideWin.isMinimized()) guideWin.restore();
    guideWin.show();
    guideWin.focus();
    return guideWin;
  }

  const opts = options && typeof options === 'object' ? options : {};
  const bg = /^#[0-9a-f]{6}$/i.test(String(opts.bg || '')) ? opts.bg : '#f2f5fb';
  guideWin = new BrowserWindow({
    width: 1040,
    height: 720,
    minWidth: 760,
    minHeight: 520,
    show: false,
    autoHideMenuBar: true,
    backgroundColor: bg,
    title: 'WWAxis 使用文档',
    icon: path.join(__dirname, '..', 'assets', 'brand', 'icon.ico'),
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: false
    }
  });
  guardNavigation(guideWin);
  guideWin.once('ready-to-show', () => {
    if (guideWin && !guideWin.isDestroyed()) guideWin.show();
  });
  guideWin.on('closed', () => { guideWin = null; });
  guideWin.loadFile(path.join(__dirname, '..', 'guide', 'index.html'), {
    query: { bg }
  });
  return guideWin;
}

function getWindow() {
  return guideWin && !guideWin.isDestroyed() ? guideWin : null;
}

module.exports = { open, getWindow, STAR_URL };
