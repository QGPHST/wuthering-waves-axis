/* ============================================================
 * IPC 分组 · .wwaxis 轴文件导出 / 导入
 * ============================================================ */

const fs = require('fs');
const path = require('path');
const { dialog } = require('electron');

const MAX_AXIS_BYTES = 512 * 1024;

module.exports = function registerAxisTransferIpc(ctx, pickWindow) {
  const { ipcMain } = ctx;

  ipcMain.handle('axis:export-file', async (event, payload) => {
    const data = payload && typeof payload === 'object' ? payload : {};
    const text = typeof data.text === 'string' ? data.text : '';
    if (!text) return { ok: false, error: '导出内容为空' };
    if (Buffer.byteLength(text, 'utf8') > MAX_AXIS_BYTES) {
      return { ok: false, error: '轴文件超过 512KB 上限' };
    }

    const base = String(data.fileName || '未命名轴.wwaxis')
      .replace(/[\\/:*?"<>|]/g, '_')
      .slice(0, 80);
    const fileName = base.toLowerCase().endsWith('.wwaxis') ? base : base + '.wwaxis';
    const win = pickWindow(event);

    const options = {
      title: '导出 .wwaxis 轴文件',
      defaultPath: fileName,
      filters: [{ name: '鸣潮轴文件', extensions: ['wwaxis'] }]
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

  ipcMain.handle('axis:import-file', async (event) => {
    const win = pickWindow(event);
    const options = {
      title: '导入 .wwaxis 轴文件',
      filters: [{ name: '鸣潮轴文件', extensions: ['wwaxis', 'json'] }],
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
      if (stat.size > MAX_AXIS_BYTES) return { ok: false, error: '文件超过 512KB 上限' };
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
