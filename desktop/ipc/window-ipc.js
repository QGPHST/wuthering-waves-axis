/* ============================================================
 * IPC 分组 · 主窗口
 *   自绘标题栏（最小化 / 最大化 / 关闭 / 状态）
 *   主题底色同步（下次启动 backgroundColor）
 * ============================================================ */

module.exports = function registerWindowIpc(ctx) {
  const { ipcMain, Settings, Windows } = ctx;

  ipcMain.handle('window:minimize', () => {
    const win = Windows.getMainWindow();
    if (win) win.minimize();
  });

  ipcMain.handle('window:maximize-toggle', () => {
    const win = Windows.getMainWindow();
    if (!win) return { maximized: false };
    if (win.isMaximized()) win.unmaximize();
    else win.maximize();
    return { maximized: win.isMaximized() };
  });

  ipcMain.handle('window:close', () => {
    const win = Windows.getMainWindow();
    if (win) win.close();
  });

  ipcMain.handle('window:is-maximized', () => {
    const win = Windows.getMainWindow();
    return { maximized: !!(win && win.isMaximized()) };
  });

  ipcMain.handle('theme:set-bg', (_event, bg) => {
    const value = String(bg == null ? '' : bg).trim();
    if (!/^#[0-9a-f]{6}$/i.test(value)) return false;
    Settings.patch({ theme: { bg: value } });
    return true;
  });
};
