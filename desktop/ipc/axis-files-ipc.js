/* ============================================================
 * IPC 分组 · 轴文件与通用文本文件（聚合入口）
 *
 * 具体实现按职责拆分：
 *   axis-files/transfer.js  .wwaxis 导出 / 导入对话框
 *   axis-files/library.js   轴文件库列表 / 目录 / 增删
 *   text-files-ipc.js       通用文本文件（.wwteam / 设置备份）
 * ============================================================ */

const { BrowserWindow } = require('electron');
const registerAxisTransferIpc = require('./axis-files/transfer');
const registerAxisLibraryIpc = require('./axis-files/library');
const registerTextFilesIpc = require('./text-files-ipc');

module.exports = function registerAxisFilesIpc(ctx) {
  const pickWindow = event =>
    (event && BrowserWindow.fromWebContents(event.sender)) || ctx.Windows.getMainWindow();

  registerAxisTransferIpc(ctx, pickWindow);
  registerAxisLibraryIpc(ctx, pickWindow);
  registerTextFilesIpc(ctx, pickWindow);
};
