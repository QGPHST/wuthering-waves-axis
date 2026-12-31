/* ============================================================
 * 轴文件（*.wwaxis）读写
 *
 * 目录:
 *   默认 userData/axis-files；用户可在「轴文件管理」页更改，
 *   自定义目录保存在 overlay-settings.json 的 files.axisDir。
 *
 * 主窗口轴文件管理页与悬浮窗「切换轴」共用:
 *   list()          列表（只读头部字段, 单文件 ≤2MB）
 *   read(fileName)  读取并解析
 *   save(name,text) 写入（自动去重命名）
 * ============================================================ */

const fs = require('fs');
const path = require('path');
const { app } = require('electron');
const Settings = require('./settings');

const MAX_LIST_BYTES = 2 * 1024 * 1024;
const MAX_WRITE_BYTES = 512 * 1024;

function defaultDir() {
  return path.join(app.getPath('userData'), 'axis-files');
}

// 自定义目录只接受绝对路径；非法值回退默认目录，避免相对路径随启动位置漂移
function resolveDir(custom, fallback) {
  const value = typeof custom === 'string' ? custom.trim() : '';
  if (!value || !path.isAbsolute(value)) return fallback;
  return path.normalize(value);
}

function dir() {
  const files = Settings.get().files || {};
  return resolveDir(files.axisDir, defaultDir());
}

function isCustom() {
  return path.resolve(dir()) !== path.resolve(defaultDir());
}

function ensureDir() {
  const target = dir();
  fs.mkdirSync(target, { recursive: true });
  return target;
}

function sanitizeName(name) {
  return String(name || '未命名轴').replace(/[\\/:*?"<>|]/g, '_').slice(0, 80);
}

function uniquePath(targetDir, base) {
  let filePath = path.join(targetDir, base);
  let n = 1;
  while (fs.existsSync(filePath)) {
    const stem = base.replace(/\.wwaxis$/i, '');
    filePath = path.join(targetDir, `${stem} (${n}).wwaxis`);
    n += 1;
  }
  return filePath;
}

function list() {
  try {
    const targetDir = ensureDir();
    const names = fs.readdirSync(targetDir).filter(name => /\.wwaxis$/i.test(name));
    const files = names.map(fileName => {
      try {
        const full = path.join(targetDir, fileName);
        const stat = fs.statSync(full);
        if (stat.size > MAX_LIST_BYTES) return null;
        const data = JSON.parse(fs.readFileSync(full, 'utf8'));
        if (!data || typeof data !== 'object') return null;
        const startup = Array.isArray(data.startupSteps) ? data.startupSteps.length : 0;
        const loop = Array.isArray(data.loopSteps)
          ? data.loopSteps.length
          : (Array.isArray(data.steps) ? data.steps.length : 0);
        return {
          fileName,
          name: String(data.name || fileName.replace(/\.wwaxis$/i, '')).slice(0, 60),
          startup,
          loop,
          version: Number(data.version) || 3,
          size: stat.size,
          mtime: stat.mtimeMs
        };
      } catch (err) {
        return null;
      }
    }).filter(Boolean);

    files.sort((a, b) => b.mtime - a.mtime);
    return {
      ok: true,
      files,
      dir: targetDir,
      defaultDir: defaultDir(),
      custom: isCustom()
    };
  } catch (err) {
    return { ok: false, error: err.message, files: [], dir: dir(), defaultDir: defaultDir(), custom: false };
  }
}

function read(fileName) {
  const name = path.basename(String(fileName || ''));
  if (!/\.wwaxis$/i.test(name)) return { ok: false, error: '文件名不合法' };

  const full = path.join(dir(), name);
  try {
    const stat = fs.statSync(full);
    if (stat.size > MAX_LIST_BYTES) return { ok: false, error: '轴文件过大' };
    const data = JSON.parse(fs.readFileSync(full, 'utf8'));
    if (!data || typeof data !== 'object') return { ok: false, error: '轴文件格式不正确' };
    return { ok: true, fileName: name, data };
  } catch (err) {
    return { ok: false, error: '读取失败: ' + err.message };
  }
}

function save(name, text, options) {
  if (!text) return { ok: false, error: '内容为空' };
  if (Buffer.byteLength(text, 'utf8') > MAX_WRITE_BYTES) {
    return { ok: false, error: '轴文件超过 512KB 上限' };
  }
  try {
    const targetDir = ensureDir();
    let base = sanitizeName(name);
    if (!base.toLowerCase().endsWith('.wwaxis')) base += '.wwaxis';
    // overwrite: 保存队伍轴时替换同名文件, 不再自动生成 (1) 副本
    const overwrite = !!(options && options.overwrite);
    const filePath = overwrite
      ? path.join(targetDir, base)
      : uniquePath(targetDir, base);
    fs.writeFileSync(filePath, text, 'utf8');
    return { ok: true, fileName: path.basename(filePath) };
  } catch (err) {
    return { ok: false, error: err.message };
  }
}

module.exports = {
  MAX_LIST_BYTES, MAX_WRITE_BYTES,
  dir, defaultDir, resolveDir, isCustom, ensureDir, sanitizeName, uniquePath,
  list, read, save
};
