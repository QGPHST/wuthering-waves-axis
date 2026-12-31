/* 主窗口关闭选择与 Windows 通知区域。仅在首次收起时创建图标。 */
const path = require('path');
const { Tray, Menu, nativeImage } = require('electron');

function createTrayController({ app, Windows, Settings, closeOverlay, quitWarning }) {
  let tray = null;
  let quitting = false;
  let requesting = false;

  function showMain() {
    if (quitting) return;
    const win = Windows.getMainWindow();
    if (!win || win.isDestroyed()) return;
    if (win.isMinimized()) win.restore();
    win.show();
    win.focus();
  }

  function quit() {
    if (!quitting) app.quit();
  }

  function openOverlay() {
    const win = Windows.getMainWindow();
    if (!win || win.isDestroyed() || win.webContents.isLoadingMainFrame() || win.webContents.isCrashed()) {
      showMain();
      return;
    }
    // 未打开过悬浮窗时，主进程可能还没有轴，始终从编辑器读取当前双段草稿。
    if (!Windows.getStatus().visible) win.webContents.send('tray:open-overlay');
  }

  function refreshMenu() {
    if (!tray || tray.isDestroyed()) return;
    const english = Settings.get().app.language === 'en';
    const visible = Windows.getStatus().visible;
    const open = english ? 'Open overlay' : '打开悬浮窗';
    const close = english ? 'Close overlay' : '关闭悬浮窗';
    const menu = Menu.buildFromTemplate([
      { id: 'main', label: english ? 'Open WWAxis' : '打开主界面', click: showMain },
      { id: 'overlay', label: visible ? close : open, click: visible ? closeOverlay : openOverlay },
      { type: 'separator' },
      { id: 'quit', label: english ? 'Quit WWAxis' : '退出程序', click: quit }
    ]);
    tray.setContextMenu(menu);
  }

  function dispose() {
    if (tray && !tray.isDestroyed()) tray.destroy();
    tray = null;
  }

  function minimizeToTray(win) {
    try {
      if (!tray || tray.isDestroyed()) {
        const icon = nativeImage.createFromPath(path.join(__dirname, '..', 'assets', 'brand', 'tray.ico'));
        if (icon.isEmpty()) throw new Error('Invalid tray icon');
        tray = new Tray(icon);
        tray.setToolTip('WWAxis');
        tray.on('click', showMain);
        tray.on('double-click', showMain);
        refreshMenu();
      }
      win.hide();
      return true;
    } catch (err) {
      // 托盘失败时必须保留可见的主窗口入口。
      console.warn('[tray] 创建托盘失败', err);
      dispose();
      showMain();
      return false;
    }
  }

  function attach(win) {
    win.on('close', event => {
      if (quitting) return;
      if (win.webContents.isCrashed() || win.webContents.isLoadingMainFrame()) {
        if (quitWarning?.()) {
          event.preventDefault();
          setImmediate(quit);
        }
        return;
      }
      event.preventDefault();
      const action = Settings.get().app.closeAction;
      if (action === 'quit') {
        // 先结束本次 close 事件，再由 app.quit 统一关闭所有窗口。
        setImmediate(quit);
        return;
      }
      if (action === 'tray' && minimizeToTray(win)) return;
      requesting = true;
      showMain();
      win.webContents.send('window:request-close');
    });
    win.webContents.on('did-start-navigation', details => {
      if (details.isMainFrame && !details.isSameDocument) requesting = false;
    });
    win.once('closed', () => { requesting = false; });
  }

  function choose(win, action, remember) {
    if (quitting || !requesting || !win || win.isDestroyed()) return false;
    requesting = false;
    if (action !== 'tray' && action !== 'quit') return action === 'cancel';
    if (action === 'tray' && !minimizeToTray(win)) return false;
    if (remember === true) Settings.patch({ app: { closeAction: action } });
    if (action === 'quit') quit();
    return true;
  }

  app.on('before-quit', event => {
    const warning = quitWarning?.();
    if (warning) {
      event.preventDefault();
      quitting = false;
      showMain();
      require('electron').dialog.showErrorBox('暂时无法退出', warning);
      return;
    }
    quitting = true;
  });
  app.once('will-quit', dispose);
  return { attach, choose, showMain, refreshMenu };
}

module.exports = { createTrayController };
