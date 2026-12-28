/* ============================================================
 * IPC 分组 · 应用级链接与使用文档
 *   guide:open    只允许主窗口打开包内使用文档
 *   app:open-star 只允许主窗口打开固定 GitHub 仓库
 * ============================================================ */

const { shell } = require('electron');
const GuideWindow = require('../guide-window');

module.exports = function registerAppLinksIpc(ctx) {
  const { app, ipcMain, Settings, Windows } = ctx;

  ipcMain.handle('guide:open', event => {
    const main = Windows.getMainWindow();
    if (!main || event.sender !== main.webContents) return { ok: false };
    const theme = Settings.get().theme || {};
    GuideWindow.open({ bg: theme.bg });
    return { ok: true };
  });

  ipcMain.handle('app:get-version', event => {
    const main = Windows.getMainWindow();
    if (!main || event.sender !== main.webContents) return { ok: false };
    return { ok: true, version: app.getVersion() };
  });

  ipcMain.handle('app:open-bilibili', async event => {
    const main = Windows.getMainWindow();
    if (!main || event.sender !== main.webContents || event.senderFrame !== main.webContents.mainFrame) {
      return { ok: false };
    }
    try {
      await shell.openExternal('https://space.bilibili.com/442026030');
      return { ok: true };
    } catch (err) {
      return { ok: false };
    }
  });

  ipcMain.handle('app:open-star', event => {
    const main = Windows.getMainWindow();
    if (!main || event.sender !== main.webContents) return { ok: false };
    shell.openExternal(GuideWindow.STAR_URL).catch(() => {});
    return { ok: true };
  });
};
