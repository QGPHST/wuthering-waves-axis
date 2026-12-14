/* ============================================================
 * IPC 分组 · 轴文件与通用文本文件
 *   .wwaxis 原生保存 / 打开对话框
 *   userData/axis-files（或用户自定义目录）列表 / 删除 / 添加 / 导入
 *   轴文件目录更改 / 恢复默认
 *   通用 file:save-text / file:open-text（.wwteam / .wwsettings.json）
 * ============================================================ */

const fs = require('fs');
const path = require('path');
const { BrowserWindow, dialog } = require('electron');

const MAX_TEXT_BYTES = 1024 * 1024;

module.exports = function registerAxisFilesIpc(ctx) {
  const { ipcMain, Windows, Settings, axisFiles } = ctx;

  const pickWindow = event =>
    (event && BrowserWindow.fromWebContents(event.sender)) || Windows.getMainWindow();

  // 校验并切换轴文件目录：必须是绝对路径且可写，否则保持原目录
  function applyDir(target) {
    const value = String(target || '').trim();
    if (!value || !path.isAbsolute(value)) {
      return { ok: false, error: '请选择绝对路径的文件夹' };
    }
    const normalized = path.normalize(value);
    try {
      fs.mkdirSync(normalized, { recursive: true });
      const probe = path.join(normalized, '.wwaxis-write-test-' + process.pid);
      fs.writeFileSync(probe, 'ok', 'utf8');
      fs.unlinkSync(probe);
    } catch (err) {
      return { ok: false, error: '目录不可写: ' + err.message };
    }

    Settings.patch({ files: { axisDir: normalized } });
    return Object.assign({ ok: true }, axisFiles.list(), { dir: normalized, custom: true });
  }

  /* ---------- .wwaxis 导出 / 导入 ---------- */

  ipcMain.handle('axis:export-file', async (event, payload) => {
    const data = payload && typeof payload === 'object' ? payload : {};
    const text = typeof data.text === 'string' ? data.text : '';
    if (!text) return { ok: false, error: '导出内容为空' };
    if (Buffer.byteLength(text, 'utf8') > 512 * 1024) {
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
      if (stat.size > 512 * 1024) return { ok: false, error: '文件超过 512KB 上限' };
      return {
        ok: true,
        text: fs.readFileSync(filePath, 'utf8'),
        fileName: path.basename(filePath)
      };
    } catch (err) {
      return { ok: false, error: '读取失败: ' + err.message };
    }
  });

  /* ---------- 轴文件管理 ---------- */

  ipcMain.handle('axis-files:list', () => axisFiles.list());

  ipcMain.handle('axis-files:choose-dir', async (event) => {
    const win = pickWindow(event);
    const options = {
      title: '选择轴文件保存目录',
      properties: ['openDirectory', 'createDirectory']
    };
    const result = win
      ? await dialog.showOpenDialog(win, options)
      : await dialog.showOpenDialog(options);
    if (result.canceled || !result.filePaths || !result.filePaths.length) {
      return { ok: false, canceled: true };
    }
    return applyDir(result.filePaths[0]);
  });

  // 供自动化测试 / 高级入口直接指定目录；choose-dir 内部同样走这里
  ipcMain.handle('axis-files:set-dir', (_event, target) => applyDir(target));

  ipcMain.handle('axis-files:reset-dir', () => {
    Settings.patch({ files: { axisDir: '' } });
    return Object.assign({ ok: true }, axisFiles.list());
  });

  ipcMain.handle('axis-files:open-folder', () => {
    try {
      const dir = axisFiles.ensureDir();
      require('electron').shell.openPath(dir);
      return { ok: true, dir };
    } catch (err) {
      return { ok: false, error: err.message };
    }
  });

  ipcMain.handle('axis-files:delete', (_event, fileName) => {
    try {
      const name = path.basename(String(fileName || ''));
      if (!name || !/\.wwaxis$/i.test(name)) return { ok: false, error: '非法文件名' };
      const target = path.join(axisFiles.dir(), name);
      if (!fs.existsSync(target)) return { ok: false, error: '文件不存在' };
      fs.unlinkSync(target);
      return { ok: true };
    } catch (err) {
      return { ok: false, error: err.message };
    }
  });

  ipcMain.handle('axis-files:add', (_event, payload) => {
    const data = payload && typeof payload === 'object' ? payload : {};
    const text = typeof data.text === 'string' ? data.text : '';
    if (!text) return { ok: false, error: '内容为空' };
    if (Buffer.byteLength(text, 'utf8') > 512 * 1024) {
      return { ok: false, error: '轴文件超过 512KB 上限' };
    }
    return axisFiles.save(data.name, text, { overwrite: !!data.overwrite });
  });

  ipcMain.handle('axis-files:import', async (event) => {
    const win = pickWindow(event);
    const options = {
      title: '添加轴文件',
      filters: [{ name: '鸣潮轴文件', extensions: ['wwaxis'] }],
      properties: ['openFile']
    };
    const result = win
      ? await dialog.showOpenDialog(win, options)
      : await dialog.showOpenDialog(options);

    if (result.canceled || !result.filePaths || !result.filePaths.length) {
      return { ok: false, canceled: true };
    }

    const src = result.filePaths[0];
    try {
      const stat = fs.statSync(src);
      if (stat.size > 512 * 1024) return { ok: false, error: '文件超过 512KB 上限' };
      const text = fs.readFileSync(src, 'utf8');
      const dir = axisFiles.ensureDir();
      const dest = axisFiles.uniquePath(dir, path.basename(src));
      fs.writeFileSync(dest, text, 'utf8');
      return { ok: true, fileName: path.basename(dest) };
    } catch (err) {
      return { ok: false, error: err.message };
    }
  });

  /* ---------- 通用文本文件（.wwteam / 设置备份） ---------- */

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
