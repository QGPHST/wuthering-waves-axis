/* ============================================================
 * WWAxis 1.1.0 · U4 本地存档保护 · 受管文件清单
 *
 * 覆盖: 稳定存档 / overlay-settings.json / data/store.json /
 *       用户角色包 / 默认或自定义目录下的 .wwaxis（仅顶层普通文件）
 * 安全:
 *   - 不递归子目录、不跟随文件/目录链接、不接受越界名称
 *   - 数据目录落在安装目录内时报告风险并阻止不安全升级
 * ============================================================ */

'use strict';

const path = require('path');
const {
  DATA_VERSION, ARCHIVE_DIR, ARCHIVE_FILE, LIMITS, STORAGE_KEYS, KEY_LABELS
} = require('./constants');
const {
  isInside, resolveWithin, lstatOrNull, safeBaseName, readJsonOrNull, sha256Hex
} = require('./util');

function realPathOr(fs, target, fallback) {
  try { return fs.realpathSync(target); } catch (err) { return fallback; }
}

function createManagedFiles(options) {
  const opts = options || {};
  const fs = opts.fs;
  const userDataDir = path.resolve(opts.userDataDir);
  const installDir = opts.installDir ? path.resolve(opts.installDir) : null;
  const storeDir = path.resolve(opts.storeDir || path.join(userDataDir, 'data'));
  const packsDir = path.join(userDataDir, 'character-packs');
  const archiveRoot = path.join(userDataDir, ARCHIVE_DIR);
  const archiveFile = path.join(archiveRoot, ARCHIVE_FILE);
  const overlaySettingsFile = path.join(userDataDir, 'overlay-settings.json');
  const defaultAxisDir = path.join(userDataDir, 'axis-files');

  function readStoredSettings() {
    try {
      const result = readJsonOrNull(fs, overlaySettingsFile);
      return result.exists && result.value && typeof result.value === 'object' ? result.value : null;
    } catch (err) {
      return null;
    }
  }

  // 与 desktop/axis-files.js 一致：自定义目录只接受绝对路径，否则回退默认目录
  function resolveAxisDir(settings) {
    const source = settings || readStoredSettings();
    const files = source && source.files && typeof source.files === 'object' ? source.files : {};
    const custom = typeof files.axisDir === 'string' ? files.axisDir.trim() : '';
    if (custom && path.isAbsolute(custom)) {
      return { dir: path.normalize(custom), custom: true };
    }
    return { dir: defaultAxisDir, custom: false };
  }

  function checkUpgradeSafety() {
    const risks = [];
    if (installDir) {
      const axis = resolveAxisDir();
      const dirs = [
        { id: 'userData', label: '用户数据目录', path: userDataDir },
        { id: 'storeDir', label: '后端数据目录', path: storeDir },
        { id: 'packsDir', label: '角色包目录', path: packsDir },
        { id: 'axisDir', label: '轴文件目录', path: axis.dir }
      ];
      dirs.forEach(item => {
        if (isInside(installDir, item.path)) {
          risks.push({
            code: 'data_in_install_dir',
            id: item.id,
            label: item.label,
            path: item.path,
            installDir,
            message: item.label + '位于安装目录内，升级覆盖可能清空数据，已阻止不安全升级'
          });
        }
      });
    }
    return { safe: risks.length === 0, risks };
  }

  // 目录内只取顶层普通文件；链接、子目录、非法名称一律跳过并记录
  function scanDir(dir, extension, warnings, label) {
    const found = [];
    let stat = null;
    try { stat = fs.statSync(dir); } catch (err) {
      if (err.code !== 'ENOENT') warnings.push('无法检查' + label + ': ' + err.message);
      return found;
    }
    if (!stat.isDirectory()) {
      warnings.push(label + '不是目录，已跳过: ' + dir);
      return found;
    }
    const realRoot = realPathOr(fs, dir, path.resolve(dir));
    let entries;
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch (err) {
      warnings.push('无法读取' + label + ': ' + err.message);
      return found;
    }
    entries.sort((a, b) => String(a.name).localeCompare(String(b.name)));
    entries.forEach(entry => {
      const name = String(entry.name);
      if (!name.toLowerCase().endsWith(extension)) return;
      if (entry.isSymbolicLink()) {
        warnings.push(label + '包含链接，已跳过: ' + name);
        return;
      }
      if (entry.isDirectory() || !entry.isFile()) return;
      let safe;
      try { safe = safeBaseName(name, extension); } catch (err) {
        warnings.push(label + '包含非法名称，已跳过: ' + name);
        return;
      }
      const full = path.join(dir, safe);
      let statEntry = null;
      try { statEntry = fs.lstatSync(full); } catch (err) {
        warnings.push('无法读取' + label + '条目: ' + name);
        return;
      }
      if (!statEntry || statEntry.isSymbolicLink() || !statEntry.isFile()) {
        warnings.push(label + '条目不是普通文件，已跳过: ' + name);
        return;
      }
      const real = realPathOr(fs, full, full);
      if (!isInside(realRoot, real)) {
        warnings.push(label + '条目越出目录，已跳过: ' + name);
        return;
      }
      if (statEntry.size > LIMITS.maxManagedFileBytes) {
        warnings.push(label + '文件过大，已跳过: ' + name);
        return;
      }
      found.push({ name: safe, target: full, size: statEntry.size });
    });
    return found;
  }

  function collectManagedFiles() {
    const warnings = [];
    const specs = [];
    const axisInfo = resolveAxisDir();
    const axisDir = axisInfo.dir;
    const axisExternal = !isInside(userDataDir, axisDir);

    function addSingle(id, kind, rootName, relPath, target, external) {
      let stat = null;
      try { stat = lstatOrNull(fs, target); } catch (err) {
        warnings.push('无法检查受管文件: ' + relPath + ' (' + err.message + ')');
        return;
      }
      if (!stat) return;
      if (stat.isSymbolicLink() || !stat.isFile()) {
        warnings.push('受管文件是链接或非普通文件，已跳过: ' + relPath);
        return;
      }
      if (stat.size > LIMITS.maxManagedFileBytes) {
        warnings.push('受管文件过大，已跳过: ' + relPath);
        return;
      }
      specs.push({ id, kind, root: rootName, relPath, target, external: !!external, size: stat.size });
    }

    addSingle('archive', 'archive', 'userData', ARCHIVE_DIR + '/' + ARCHIVE_FILE, archiveFile, false);
    addSingle('settings', 'settings', 'userData', 'overlay-settings.json', overlaySettingsFile, false);
    addSingle('store', 'store', 'storeDir', 'store.json', path.join(storeDir, 'store.json'), false);

    scanDir(packsDir, '.json', warnings, '角色包目录').forEach(item => {
      specs.push({
        id: 'pack:' + item.name, kind: 'pack', root: 'packsDir', relPath: item.name,
        target: item.target, external: false, size: item.size
      });
    });
    scanDir(axisDir, '.wwaxis', warnings, '轴文件目录').forEach(item => {
      specs.push({
        id: 'axis:' + item.name, kind: 'axis', root: 'axisDir', relPath: item.name,
        target: item.target, external: axisExternal, size: item.size
      });
    });

    return { specs, warnings, axisDir, axisDirCustom: axisInfo.custom, axisExternal };
  }

  // 校验备份清单里的目标描述，拒绝越界 / 非法文件名
  function validateManifestEntry(entry, manifest) {
    if (!entry || typeof entry !== 'object') return false;
    if (typeof entry.storedAs !== 'string' || typeof entry.relPath !== 'string') return false;
    if (typeof entry.size !== 'number' || !Number.isFinite(entry.size) || entry.size < 0) return false;
    if (typeof entry.sha256 !== 'string' || !/^[a-f0-9]{64}$/.test(entry.sha256)) return false;
    try { resolveWithin('root', entry.storedAs); } catch (err) { return false; }
    if (entry.kind === 'archive') return entry.relPath === ARCHIVE_DIR + '/' + ARCHIVE_FILE;
    if (entry.kind === 'settings') return entry.relPath === 'overlay-settings.json';
    if (entry.kind === 'store') return entry.relPath === 'store.json';
    if (entry.kind === 'pack') {
      try { safeBaseName(entry.relPath, '.json'); return true; } catch (err) { return false; }
    }
    if (entry.kind === 'axis') {
      try { safeBaseName(entry.relPath, '.wwaxis'); return true; } catch (err) { return false; }
    }
    return false;
  }

  // 备份条目 → 当前环境下的恢复目标（只用于受管路径）
  function resolveRestoreTarget(entry, manifest) {
    if (!validateManifestEntry(entry, manifest)) throw new Error('备份条目描述不合法');
    if (entry.kind === 'archive') {
      return { root: userDataDir, target: resolveWithin(userDataDir, entry.relPath), external: false };
    }
    if (entry.kind === 'settings') {
      return { root: userDataDir, target: resolveWithin(userDataDir, entry.relPath), external: false };
    }
    if (entry.kind === 'store') {
      return { root: storeDir, target: resolveWithin(storeDir, entry.relPath), external: false };
    }
    if (entry.kind === 'pack') {
      return { root: packsDir, target: resolveWithin(packsDir, entry.relPath), external: false };
    }
    const custom = manifest && manifest.axisDirCustom === true;
    let axisRoot = defaultAxisDir;
    if (custom) {
      const recorded = manifest && typeof manifest.axisDir === 'string' ? manifest.axisDir.trim() : '';
      if (!recorded || !path.isAbsolute(recorded)) throw new Error('备份记录的自定义轴目录不合法');
      axisRoot = path.normalize(recorded);
    }
    return {
      root: axisRoot,
      target: resolveWithin(axisRoot, entry.relPath),
      external: !isInside(userDataDir, axisRoot)
    };
  }

  function inventory() {
    const axisInfo = resolveAxisDir();
    const packages = scanDir(packsDir, '.json', [], '角色包目录');
    const axes = scanDir(axisInfo.dir, '.wwaxis', [], '轴文件目录');
    const exists = target => {
      try { const st = lstatOrNull(fs, target); return !!(st && st.isFile() && !st.isSymbolicLink()); } catch (err) { return false; }
    };
    return {
      format: 'wwaxis-data-inventory',
      version: DATA_VERSION,
      userDataDir,
      installDir,
      localStorageKeys: STORAGE_KEYS.map(key => ({ key, label: KEY_LABELS[key] || key })),
      managedFiles: [
        { id: 'archive', kind: 'archive', label: '稳定存档（版本化）', path: archiveFile, exists: exists(archiveFile) },
        { id: 'settings', kind: 'settings', label: '悬浮窗与桌面设置', path: overlaySettingsFile, exists: exists(overlaySettingsFile) },
        { id: 'store', kind: 'store', label: '后端轴库数据', path: path.join(storeDir, 'store.json'), exists: exists(path.join(storeDir, 'store.json')) },
        { id: 'packs', kind: 'pack', label: '用户角色包', path: packsDir, count: packages.length, exists: packages.length > 0 },
        {
          id: 'axisFiles', kind: 'axis', label: '轴文件（.wwaxis）',
          path: axisInfo.dir, count: axes.length, exists: axes.length > 0,
          custom: axisInfo.custom, external: !isInside(userDataDir, axisInfo.dir)
        }
      ],
      safety: checkUpgradeSafety()
    };
  }

  return {
    userDataDir, installDir, storeDir, packsDir, defaultAxisDir,
    archiveRoot, archiveFile, overlaySettingsFile,
    readStoredSettings, resolveAxisDir, checkUpgradeSafety,
    collectManagedFiles, validateManifestEntry, resolveRestoreTarget, inventory,
    sha256Hex
  };
}

module.exports = { createManagedFiles };
