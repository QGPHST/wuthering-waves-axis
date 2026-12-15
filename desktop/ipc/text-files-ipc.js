/* ============================================================
 * IPC 分组 · 通用文本文件（.wwteam / 设置备份）
 * ============================================================ */

const fs = require('fs');
const path = require('path');
const { dialog } = require('electron');

const MAX_TEXT_BYTES = 1024 * 1024;

module.exports = function registerTextFilesIpc(ctx, pickWindow) {
  const { ipcMain } = ctx;

  ipcMain.handle('file:save-text', async (event, payload) => {
    const data = payload && typeof payload === 'object' ? payload : {};
    const text = typeof data.text === 'string' ? data.text : '';
    if (!text) return { ok: false, error: '导出内容为空' };
    if (Buffer.byteLength(text, 'utf8') > MAX_TEXT_BYTES) {
      return { ok: false, error: '文件超过 1MB 上限' };
    }

    const ext = String(data.extension || 'json').replace(/[^a-z0-9.]/gi, '').toLowerCase();
    const base = String(data.fileName || 'wwaxis-export.' + ext)
      .replace(/[\\/:*?"<>|]/g, '_')
      .slice(0, 80);
    const win = pickWindow(event);
    const options = {
      title: data.title || '导出文件',
      defaultPath: base,
      filters: [{ name: data.filterName || ext.toUpperCase() + ' 文件', extensions: [ext] }]
    };
    const result = win
      ? await dialog.showSaveDialog(win, options)
      : await dialog.showSaveDialog(options);
    if (result.canceled || !result.filePath) return { ok: false, canceled: true };

    try {
      fs.writeFileSync(result.filePath, text, 'utf8');
      return { ok: true, filePath: result.filePath };
    } catch (err) {
      return { ok: false, error: '写入失败: ' + err.message };
    }
  });

  ipcMain.handle('file:open-text', async (event, payload) => {
    const data = payload && typeof payload === 'object' ? payload : {};
    const ext = String(data.extension || 'json').replace(/[^a-z0-9.]/gi, '').toLowerCase();
    const win = pickWindow(event);
    const options = {
      title: data.title || '打开文件',
      filters: [{ name: data.filterName || ext.toUpperCase() + ' 文件', extensions: [ext, 'json'] }],
      properties: ['openFile']
    };
    const result = win
      ? await dialog.showOpenDialog(win, options)
      : await dialog.showOpenDialog(options);
    if (result.canceled || !result.filePaths || !result.filePaths.length) {
      return { ok: false, canceled: true };
    }

    const filePath = result.filePaths[0];
    try {
      const stat = fs.statSync(filePath);
      if (stat.size > MAX_TEXT_BYTES) return { ok: false, error: '文件超过 1MB 上限' };
      return {
        ok: true,
        text: fs.readFileSync(filePath, 'utf8'),
        fileName: path.basename(filePath)
      };
    } catch (err) {
      return { ok: false, error: '读取失败: ' + err.message };
    }
  });
};
