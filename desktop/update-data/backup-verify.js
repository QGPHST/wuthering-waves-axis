/* ============================================================
 * WWAxis 1.1.0 · U4 本地存档保护 · 备份清单与完整性校验
 *
 * 清单格式: { format, version, algorithm, checksum, payload }
 * 重读校验: 逐文件核对大小 / SHA-256，稳定存档额外校验信封与
 * 白名单，任一失败都视为不可用备份（不参与恢复 / 轮换清理）。
 * ============================================================ */

'use strict';

const path = require('path');
const { FORMAT_BACKUP, DATA_VERSION } = require('./constants');
const {
  isPlainObject, stableStringify, sha256Hex, readTextOrNull, lstatOrNull,
  assertNoLinksBelow, resolveWithin
} = require('./util');
const { validateArchiveDocument } = require('./archive-schema');

const BACKUP_ID_RE = /^bk-[A-Za-z0-9-]{4,80}$/;
const VERSION_RE = /^[0-9A-Za-z][0-9A-Za-z.+-]{0,39}$/;
const REASONS = ['pre-upgrade', 'manual', 'pre-restore'];

function cleanVersion(value, fallback) {
  return typeof value === 'string' && VERSION_RE.test(value) ? value : fallback;
}

function envelope(format, payload) {
  return {
    format,
    version: DATA_VERSION,
    algorithm: 'sha256',
    checksum: sha256Hex(stableStringify(payload)),
    payload
  };
}

function validateManifestDocument(doc, expectedId, managed) {
  const errors = [];
  const fail = (code, message) => { errors.push({ code, message }); };
  if (!isPlainObject(doc) || doc.format !== FORMAT_BACKUP) {
    fail('manifest_format', '备份清单格式标识不正确');
    return { ok: false, errors };
  }
  if (!Number.isInteger(doc.version) || doc.version < 1) {
    fail('manifest_version', '备份清单版本号不合法');
    return { ok: false, errors };
  }
  if (doc.version > DATA_VERSION) {
    fail('unknown_version', '备份来自更高版本: v' + doc.version);
    return { ok: false, errors };
  }
  if (doc.algorithm !== 'sha256' || typeof doc.checksum !== 'string' ||
      doc.checksum !== sha256Hex(stableStringify(doc.payload))) {
    fail('manifest_checksum', '备份清单校验和不匹配');
    return { ok: false, errors };
  }
  const payload = doc.payload;
  if (!isPlainObject(payload)) {
    fail('manifest_payload', '备份清单缺少载荷');
    return { ok: false, errors };
  }
  if (typeof payload.id !== 'string' || !BACKUP_ID_RE.test(payload.id)) {
    fail('manifest_id', '备份编号不合法');
  } else if (expectedId && payload.id !== expectedId) {
    fail('manifest_id', '备份编号与目录不一致');
  }
  if (!Number.isFinite(payload.createdAt)) fail('manifest_time', '备份时间不合法');
  if (typeof payload.sourceVersion !== 'string' || typeof payload.targetVersion !== 'string') {
    fail('manifest_version', '来源 / 目标版本缺失');
  }
  if (!Number.isInteger(payload.dataVersion) || payload.dataVersion < 1) {
    fail('manifest_version', '数据版本不合法');
  } else if (payload.dataVersion > DATA_VERSION) {
    fail('unknown_version', '备份数据版本高于当前程序支持: v' + payload.dataVersion);
  }
  if (!Array.isArray(payload.files)) {
    fail('manifest_files', '备份文件列表不合法');
    return { ok: false, errors };
  }
  if (!Number.isFinite(payload.totalBytes) || payload.totalBytes < 0) fail('manifest_size', '备份总大小不合法');
  if (typeof payload.axisDir !== 'string' || typeof payload.axisDirCustom !== 'boolean') {
    fail('manifest_axis', '轴文件目录记录不合法');
  }
  const seenStored = new Set();
  const seenTarget = new Set();
  let sum = 0;
  payload.files.forEach(entry => {
    if (!managed.validateManifestEntry(entry, payload)) {
      fail('manifest_entry', '备份条目描述不合法');
      return;
    }
    if (seenStored.has(entry.storedAs)) fail('manifest_entry', '备份条目存储路径重复');
    const targetKey = entry.kind === 'axis' ? entry.relPath.toLowerCase() : entry.kind + ':' + entry.relPath;
    if (seenTarget.has(targetKey)) fail('manifest_entry', '备份目标重复: ' + entry.relPath);
    seenStored.add(entry.storedAs);
    seenTarget.add(targetKey);
    sum += entry.size;
  });
  if (Number.isFinite(payload.totalBytes) && payload.totalBytes !== sum) {
    fail('manifest_size', '备份总大小与条目不一致');
  }
  return { ok: errors.length === 0, errors, payload };
}

function createBackupVerifier(options) {
  const opts = options || {};
  const fs = opts.fs;
  const managed = opts.managed;

  function readManifest(backupDir, expectedId) {
    let text;
    try {
      text = readTextOrNull(fs, path.join(backupDir, 'manifest.json'));
    } catch (err) {
      return { ok: false, errors: [{ code: 'manifest_read', message: '读取备份清单失败: ' + err.message }] };
    }
    if (text === null) return { ok: false, errors: [{ code: 'manifest_missing', message: '缺少备份清单' }] };
    let doc;
    try { doc = JSON.parse(text); } catch (err) {
      return { ok: false, errors: [{ code: 'manifest_json', message: '备份清单不是合法 JSON' }] };
    }
    return validateManifestDocument(doc, expectedId, managed);
  }

  function verifyBackupDir(backupDir, expectedId) {
    const manifestResult = readManifest(backupDir, expectedId);
    if (!manifestResult.ok) {
      return { ok: false, errors: manifestResult.errors, filesChecked: 0, totalBytes: 0, manifest: null };
    }
    const manifest = manifestResult.payload;
    const errors = [];
    let checked = 0;
    let totalBytes = 0;
    manifest.files.forEach(entry => {
      let storedPath;
      try {
        storedPath = resolveWithin(backupDir, entry.storedAs);
        assertNoLinksBelow(fs, backupDir, storedPath);
      } catch (err) {
        errors.push({ code: err.code || 'stored_path', message: '备份条目路径不安全: ' + entry.storedAs });
        return;
      }
      let stat = null;
      try { stat = lstatOrNull(fs, storedPath); } catch (err) {
        errors.push({ code: 'stored_stat', message: '无法检查备份文件: ' + entry.storedAs });
        return;
      }
      if (!stat || !stat.isFile() || stat.isSymbolicLink()) {
        errors.push({ code: 'stored_missing', message: '备份文件缺失或不是普通文件: ' + entry.storedAs });
        return;
      }
      let buffer;
      try { buffer = fs.readFileSync(storedPath); } catch (err) {
        errors.push({ code: 'stored_read', message: '读取备份文件失败: ' + entry.storedAs });
        return;
      }
      totalBytes += buffer.length;
      if (buffer.length !== entry.size || sha256Hex(buffer) !== entry.sha256) {
        errors.push({ code: 'stored_checksum', message: '备份文件完整性校验失败: ' + entry.relPath });
        return;
      }
      if (entry.kind === 'archive') {
        let doc = null;
        try { doc = JSON.parse(buffer.toString('utf8')); } catch (err) { doc = null; }
        const archiveCheck = validateArchiveDocument(doc);
        if (!archiveCheck.ok) {
          errors.push({ code: 'archive_invalid', message: '备份中的稳定存档不可用: ' + archiveCheck.error });
          return;
        }
      }
      checked += 1;
    });
    if (totalBytes !== manifest.totalBytes) {
      errors.push({ code: 'total_bytes', message: '备份文件总大小与清单不一致' });
    }
    return { ok: errors.length === 0, errors, manifest, filesChecked: checked, totalBytes };
  }

  return { readManifest, verifyBackupDir };
}

module.exports = {
  BACKUP_ID_RE, VERSION_RE, REASONS, cleanVersion, envelope, validateManifestDocument,
  createBackupVerifier
};