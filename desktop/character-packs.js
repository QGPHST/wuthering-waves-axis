/* ============================================================
 * 角色数据包（主进程侧）
 *
 * 读取两处:
 *   data/packs/*.json                 内置 / 随包分发
 *   userData/character-packs/*.json   用户自定义（可在设置里导入）
 *
 * 只负责读文件与基本大小校验，字段校验在渲染层
 * js/character-packs.js 统一处理。
 * ============================================================ */

const fs = require('fs');
const path = require('path');
const { app, dialog, BrowserWindow, shell } = require('electron');

const MAX_BYTES = 512 * 1024;
const EXT = /\.json$/i;

function builtinDir() {
  return path.join(__dirname, '..', 'data', 'packs');
}

function userDir() {
  return path.join(app.getPath('userData'), 'character-packs');
}

function ensureUserDir() {
  const dir = userDir();
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

function readPack(file, source) {
  try {
    const stat = fs.statSync(file);
    if (stat.size > MAX_BYTES) {
      return { source, fileName: path.basename(file), error: '超过 512KB 上限' };
    }
    const data = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (!data || typeof data !== 'object') {
      return { source, fileName: path.basename(file), error: '不是 JSON 对象' };
    }
    return { source, fileName: path.basename(file), data };
  } catch (err) {
    return { source, fileName: path.basename(file), error: err.message };
  }
}

function listDir(dir, source) {
  try {
    if (!fs.existsSync(dir)) return [];
    return fs.readdirSync(dir)
      .filter(name => EXT.test(name))
      .sort()
      .map(name => readPack(path.join(dir, name), source));
  } catch (err) {
    return [];
  }
}

function list() {
  const packs = [
    ...listDir(builtinDir(), 'builtin'),
    ...listDir(userDir(), 'user')
  ].filter(item => !item.error);

  return {
    ok: true,
    packs,
    dir: userDir(),
    builtinDir: builtinDir()
  };
}

// 供渲染层 / 悬浮窗批量应用：内置角色已随 data/characters.js（悬浮窗为 overlay-data.js）加载,
// 运行时只合并用户自定义包, 避免重复重建 61 个内置角色对象
function allData() {
  return listDir(userDir(), 'user')
    .filter(item => !item.error)
    .map(item => item.data);
}

async function importPack(event) {
  const win = (event && BrowserWindow.fromWebContents(event.sender)) || null;
  const options = {
    title: '导入角色数据包',
    filters: [{ name: '角色包 JSON', extensions: ['json'] }],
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
    if (stat.size > MAX_BYTES) return { ok: false, error: '角色包超过 512KB 上限' };
    const text = fs.readFileSync(src, 'utf8');
    JSON.parse(text);   // 先确认是合法 JSON
    const dir = ensureUserDir();
    const dest = path.join(dir, path.basename(src).replace(/[\\/:*?"<>|]/g, '_').slice(0, 80));
    fs.writeFileSync(dest, text, 'utf8');
    return { ok: true, fileName: path.basename(dest), list: list() };
  } catch (err) {
    return { ok: false, error: '导入失败: ' + err.message };
  }
}

function openFolder() {
  try {
    const dir = ensureUserDir();
    shell.openPath(dir);
    return { ok: true, dir };
  } catch (err) {
    return { ok: false, error: err.message };
  }
}

module.exports = {
  builtinDir, userDir, ensureUserDir, list, allData, importPack, openFolder
};
