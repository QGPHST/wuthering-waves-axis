/* ============================================================
 * 应用内更新 · 安装形态识别
 *
 * 顺序: 排除开发 / 非 Windows → 便携启动标记 → NSIS 注册表 InstallLocation。
 * app.isPackaged 或存在 app-update.yml 都不能单独证明已安装。
 * 无法确认身份时返回 unsupported，只提供官方手动下载入口。
 * ============================================================ */

'use strict';

const path = require('path');
const { execFileSync } = require('child_process');
const Constants = require('./constants');

function normalizeWinPath(value) {
  let raw = String(value == null ? '' : value).trim();
  if (!raw) return '';
  if ((raw.startsWith('"') && raw.endsWith('"')) || (raw.startsWith("'") && raw.endsWith("'"))) {
    raw = raw.slice(1, -1).trim();
  }
  if (!raw) return '';
  raw = raw.replace(/\//g, '\\').replace(/^\\\\\?\\/, '');
  let normalized = path.win32.normalize(raw);
  if (normalized.length > 3) normalized = normalized.replace(/\\+$/, '');
  return normalized.toLowerCase();
}

function parseRegQueryOutput(output, valueName) {
  const text = String(output == null ? '' : output);
  const lines = text.split(/\r?\n/);
  const escaped = String(valueName || '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const re = new RegExp('^\\s*' + escaped + '\\s+REG_[A-Z_]+\\s+(.*)$', 'i');
  for (const line of lines) {
    const match = re.exec(line);
    if (match) return match[1].trim();
  }
  return '';
}

function decodeRegistryValue(output, valueName, exeDir) {
  const utf8 = parseRegQueryOutput(output, valueName);
  if (!exeDir || normalizeWinPath(utf8) === exeDir || !Buffer.isBuffer(output)) return utf8;
  // 中文 Windows 的 reg.exe 重定向输出可能仍使用本地代码页。
  const local = parseRegQueryOutput(new TextDecoder('gbk').decode(output), valueName);
  return normalizeWinPath(local) === exeDir ? local : utf8;
}

// Do not search a caller-controlled working directory or PATH for an elevated command.
// The code runs only for the Windows installer; an unavailable system directory
// leaves the installation unconfirmed rather than falling back to a bare executable name.
let trustedRegExe = '';
function systemRegExe() {
  if (trustedRegExe) return trustedRegExe;
  const { loadKoffi } = require('../gamepad/native');
  const ffi = loadKoffi();
  if (!ffi.ok) return '';
  const readDir = ffi.koffi.load('kernel32.dll').func('uint32_t GetSystemDirectoryW(void *, uint32_t)');
  const buffer = Buffer.alloc(32768 * 2);
  const count = readDir(buffer, buffer.length / 2);
  if (!count || count >= buffer.length / 2) return '';
  const dir = buffer.toString('utf16le', 0, count * 2);
  if (!path.win32.isAbsolute(dir)) return '';
  trustedRegExe = path.win32.join(dir, 'reg.exe');
  return trustedRegExe;
}

function readRegistryValue(keyPath, valueName, exeDir) {
  try {
    const regExe = systemRegExe();
    if (!regExe) return '';
    const output = execFileSync(regExe, ['query', keyPath, '/v', valueName], {
      cwd: path.win32.dirname(regExe),
      encoding: 'buffer',
      windowsHide: true,
      timeout: 3000,
      stdio: ['ignore', 'pipe', 'ignore']
    });
    return decodeRegistryValue(output, valueName, exeDir);
  } catch (err) {
    return '';
  }
}

function detectIdentity(options) {
  const opts = options && typeof options === 'object' ? options : {};
  const appInfo = opts.appInfo && typeof opts.appInfo === 'object' ? opts.appInfo : {};
  const platform = opts.platform || process.platform;
  const env = opts.env && typeof opts.env === 'object' ? opts.env : {};

  if (!appInfo.isPackaged) return { mode: 'unsupported', reason: 'dev' };
  if (platform !== 'win32') return { mode: 'unsupported', reason: 'platform' };

  if (env.PORTABLE_EXECUTABLE_DIR || env.PORTABLE_EXECUTABLE_FILE ||
    env.PORTABLE_EXECUTABLE_APP_FILENAME) {
    return { mode: 'portable', reason: 'portable-env' };
  }

  const execPath = typeof appInfo.execPath === 'string' ? appInfo.execPath : '';
  const exeDir = normalizeWinPath(path.win32.dirname(execPath));
  if (!execPath || !exeDir) return { mode: 'unsupported', reason: 'exec-path' };

  const reader = typeof opts.readRegistryValue === 'function'
    ? opts.readRegistryValue
    : readRegistryValue;
  const keys = Array.isArray(opts.registryKeys) ? opts.registryKeys : Constants.INSTALL_REGISTRY_KEYS;

  for (const key of keys) {
    let location = '';
    try {
      location = reader(key, 'InstallLocation', exeDir);
    } catch (err) {
      location = '';
    }
    if (location && normalizeWinPath(location) === exeDir) {
      return { mode: 'installed', reason: 'registry', key };
    }
  }
  return { mode: 'unsupported', reason: 'install-identity' };
}

module.exports = {
  normalizeWinPath,
  parseRegQueryOutput,
  decodeRegistryValue,
  readRegistryValue,
  detectIdentity
};
