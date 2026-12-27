/* ============================================================
 * WWAxis 1.1.0 · U4 本地存档保护 · 基础工具
 *
 * 稳定序列化 / 校验和 / 白名单快照归一化 / 路径边界 /
 * 同目录临时文件 + 校验原子写入。所有文件系统访问都走传入的
 * fs 实现，单测可注入故障而不接触真实用户目录。
 * ============================================================ */

'use strict';

const crypto = require('crypto');
const path = require('path');
const { FORMAT_SNAPSHOT, STORAGE_KEY_SET, LIMITS } = require('./constants');

function codedError(code, message) {
  const err = new Error(message || code);
  err.code = code;
  return err;
}

function isPlainObject(value) {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

// 键名排序的确定性 JSON，用于校验和与内容比较
function stableStringify(value) {
  if (value === null || typeof value !== 'object') {
    return value === undefined ? 'null' : JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return '[' + value.map(item => stableStringify(item)).join(',') + ']';
  }
  const keys = Object.keys(value).filter(key => value[key] !== undefined).sort();
  return '{' + keys.map(key => JSON.stringify(key) + ':' + stableStringify(value[key])).join(',') + '}';
}

function sha256Hex(data) {
  return crypto.createHash('sha256')
    .update(Buffer.isBuffer(data) ? data : Buffer.from(String(data), 'utf8'))
    .digest('hex');
}

// 仅保留白名单业务键，值必须是字符串；未知键丢弃，非法类型拒绝
function normalizeSnapshot(raw) {
  let source = {};
  if (raw === undefined || raw === null) {
    source = {};
  } else if (!isPlainObject(raw)) {
    throw codedError('snapshot_invalid');
  } else if (Object.prototype.hasOwnProperty.call(raw, 'keys')) {
    if (!isPlainObject(raw.keys)) throw codedError('snapshot_invalid');
    if (raw.format !== undefined && raw.format !== FORMAT_SNAPSHOT) throw codedError('snapshot_invalid');
    source = raw.keys;
  } else if (raw.format !== undefined) {
    throw codedError('snapshot_invalid');
  } else {
    source = raw;
  }

  const keys = {};
  let total = 0;
  Object.keys(source).filter(key => STORAGE_KEY_SET.has(key)).sort().forEach(key => {
    const value = source[key];
    if (typeof value !== 'string') throw codedError('snapshot_invalid_value');
    const bytes = Buffer.byteLength(value, 'utf8');
    if (bytes > LIMITS.maxKeyBytes) throw codedError('snapshot_too_large');
    total += bytes;
    keys[key] = value;
  });
  if (total > LIMITS.maxSnapshotBytes) throw codedError('snapshot_too_large');
  return { format: FORMAT_SNAPSHOT, keys };
}

function emptySnapshot() {
  return { format: FORMAT_SNAPSHOT, keys: {} };
}

function snapshotHasKeys(snapshot) {
  return !!(snapshot && snapshot.keys && Object.keys(snapshot.keys).length > 0);
}

function hashSnapshot(snapshot) {
  return sha256Hex(stableStringify(normalizeSnapshot(snapshot)));
}

/* ---------- 路径边界 ---------- */

function normalizeForCompare(target) {
  const resolved = path.resolve(String(target));
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved;
}

function isInside(parent, child) {
  const base = normalizeForCompare(parent);
  const target = normalizeForCompare(child);
  if (base === target) return true;
  const prefix = base.endsWith(path.sep) ? base : base + path.sep;
  return target.startsWith(prefix);
}

// 拒绝绝对路径、盘符、空段与 .. 段
function validateRelPath(rel) {
  if (typeof rel !== 'string' || !rel || rel.includes('\0')) throw codedError('PATH_INVALID');
  if (path.isAbsolute(rel) || path.posix.isAbsolute(rel) || path.win32.isAbsolute(rel)) {
    throw codedError('PATH_ESCAPE');
  }
  const parts = rel.split(/[\\/]+/);
  if (!parts.length || parts.some(part => !part || part === '.' || part === '..' || part.includes(':'))) {
    throw codedError('PATH_ESCAPE');
  }
  return parts;
}

function resolveWithin(root, rel) {
  const parts = validateRelPath(rel);
  const base = path.resolve(root);
  const target = path.resolve(base, ...parts);
  if (!isInside(base, target) || normalizeForCompare(target) === normalizeForCompare(base)) {
    throw codedError('PATH_ESCAPE');
  }
  return target;
}

function lstatOrNull(fsImpl, target) {
  try {
    return fsImpl.lstatSync(target);
  } catch (err) {
    if (err && (err.code === 'ENOENT' || err.code === 'ENOTDIR')) return null;
    throw err;
  }
}

// 允许根目录本身是用户配置的路径（可能经系统链接），但其下任一段都不允许链接跳转
function assertNoLinksBelow(fsImpl, root, target) {
  const base = path.resolve(root);
  const abs = path.resolve(target);
  if (!isInside(base, abs)) throw codedError('PATH_ESCAPE');
  const rel = path.relative(base, abs);
  if (!rel || rel.startsWith('..')) return;
  let current = base;
  for (const part of rel.split(path.sep)) {
    current = path.join(current, part);
    const stat = lstatOrNull(fsImpl, current);
    if (!stat) break;
    if (stat.isSymbolicLink()) throw codedError('LINK_TRAVERSAL');
  }
}

function safeBaseName(name, extension) {
  if (typeof name !== 'string' || !name || name.length > 120 || name.includes('\0')) {
    throw codedError('NAME_INVALID');
  }
  if (name !== path.basename(name) || /[\\/]/.test(name) || name.includes('..') || name.includes(':')) {
    throw codedError('NAME_INVALID');
  }
  if (extension && !name.toLowerCase().endsWith(extension)) throw codedError('NAME_INVALID');
  return name;
}

/* ---------- 原子文件读写 ---------- */

let tmpSeq = 0;

function writeAtomic(fsImpl, file, data, options) {
  const opts = options || {};
  const dir = path.dirname(file);
  fsImpl.mkdirSync(dir, { recursive: true });
  const buffer = Buffer.isBuffer(data) ? data : Buffer.from(String(data), opts.encoding || 'utf8');
  tmpSeq += 1;
  const tmp = path.join(dir,
    '.' + path.basename(file) + '.tmp-' + process.pid + '-' + tmpSeq + '-' + crypto.randomBytes(4).toString('hex'));
  let fd = null;
  try {
    fd = fsImpl.openSync(tmp, 'wx', 0o644);
    fsImpl.writeFileSync(fd, buffer);
    if (typeof fsImpl.fsyncSync === 'function') {
      try { fsImpl.fsyncSync(fd); } catch (err) { if (!err || (err.code !== 'EINVAL' && err.code !== 'EPERM')) throw err; }
    }
    if (typeof fsImpl.fstatSync === 'function') {
      const stat = fsImpl.fstatSync(fd);
      if (stat && Number.isFinite(stat.size) && stat.size !== buffer.length) throw codedError('SHORT_WRITE');
    }
    fsImpl.closeSync(fd);
    fd = null;
    fsImpl.renameSync(tmp, file);
    return file;
  } catch (err) {
    if (fd !== null) { try { fsImpl.closeSync(fd); } catch (closeErr) { /* 忽略关闭失败 */ } }
    try { fsImpl.unlinkSync(tmp); } catch (unlinkErr) { /* 临时文件可能尚未创建 */ }
    throw err;
  }
}

function readTextOrNull(fsImpl, file) {
  try {
    return fsImpl.readFileSync(file, 'utf8');
  } catch (err) {
    if (err && (err.code === 'ENOENT' || err.code === 'ENOTDIR')) return null;
    throw err;
  }
}

function readJsonOrNull(fsImpl, file) {
  const text = readTextOrNull(fsImpl, file);
  if (text === null) return { exists: false, value: null };
  try {
    return { exists: true, value: JSON.parse(text) };
  } catch (err) {
    return { exists: true, value: null, corrupt: true };
  }
}

function removeFileIfExists(fsImpl, file) {
  const stat = lstatOrNull(fsImpl, file);
  if (!stat) return false;
  if (stat.isDirectory() && !stat.isSymbolicLink()) throw codedError('NOT_A_FILE');
  fsImpl.unlinkSync(file);
  return true;
}

// 可排序的备份编号（UTC 时间 + 随机后缀），同一毫秒并发也不会重名
function makeTimestamp(ms) {
  const iso = new Date(ms).toISOString();
  return iso.replace(/[-:]/g, '').replace(/\.\d{3}Z$/, '') + '-' + String(iso.slice(20, 23)).padStart(3, '0');
}

function makeBackupId(nowMs, randomHex) {
  return 'bk-' + makeTimestamp(nowMs) + '-' + String(randomHex || crypto.randomBytes(3).toString('hex')).slice(0, 6);
}

module.exports = {
  codedError, isPlainObject, stableStringify, sha256Hex,
  normalizeSnapshot, emptySnapshot, snapshotHasKeys, hashSnapshot,
  normalizeForCompare, isInside, validateRelPath, resolveWithin,
  lstatOrNull, assertNoLinksBelow, safeBaseName,
  writeAtomic, readTextOrNull, readJsonOrNull, removeFileIfExists,
  makeTimestamp, makeBackupId
};