/* ============================================================
 * WWAxis 1.1.0 · U4 本地存档保护 · 稳定存档格式校验
 *
 * 校验和覆盖整个 payload；严格校验白名单数据、迁移标记与版本。
 * 高版本返回 unknown_version（不是损坏），损坏 / 未知版本都要
 * 保留原文件并阻止回写。
 * ============================================================ */

'use strict';

const {
  FORMAT_ARCHIVE, FORMAT_SNAPSHOT, DATA_VERSION, STORAGE_KEY_SET
} = require('./constants');
const { isPlainObject, stableStringify, sha256Hex, normalizeSnapshot } = require('./util');

const CONFLICT_FORMAT = 'wwaxis-update-conflict';
const ARCHIVE_ID_RE = /^[a-f0-9]{8,64}$/;

function computeChecksum(payload) {
  return sha256Hex(stableStringify(payload));
}

function validateSnapshotStrict(raw) {
  if (!isPlainObject(raw) || !isPlainObject(raw.keys)) return null;
  const extras = Object.keys(raw).filter(key => key !== 'format' && key !== 'keys');
  if (extras.length) return null;
  if (raw.format !== undefined && raw.format !== FORMAT_SNAPSHOT) return null;
  for (const key of Object.keys(raw.keys)) {
    if (!STORAGE_KEY_SET.has(key) || typeof raw.keys[key] !== 'string') return null;
  }
  try {
    return normalizeSnapshot(raw);
  } catch (err) {
    return null;
  }
}

function validateMigration(raw) {
  if (!isPlainObject(raw)) return null;
  if (raw.status !== 'complete' && raw.status !== 'pending') return null;
  const pendingOrigin = raw.pendingOrigin === null || raw.pendingOrigin === undefined ? null : raw.pendingOrigin;
  const pendingPort = raw.pendingPort === null || raw.pendingPort === undefined ? null : raw.pendingPort;
  if (pendingOrigin !== null && (typeof pendingOrigin !== 'string' || pendingOrigin.length > 120)) return null;
  if (pendingPort !== null && (!Number.isInteger(pendingPort) || pendingPort < 1 || pendingPort > 65535)) return null;
  if (raw.status === 'pending' && (pendingOrigin === null || pendingPort === null)) return null;
  const origins = Array.isArray(raw.completedOrigins)
    ? raw.completedOrigins.filter(item => typeof item === 'string' && item.length <= 120).slice(0, 32)
    : [];
  return {
    status: raw.status,
    pendingOrigin: raw.status === 'pending' ? pendingOrigin : null,
    pendingPort: raw.status === 'pending' ? pendingPort : null,
    createdAt: Number.isFinite(raw.createdAt) ? raw.createdAt : 0,
    completedAt: Number.isFinite(raw.completedAt) ? raw.completedAt : (raw.status === 'complete' ? 0 : null),
    completedOrigins: origins
  };
}

function validatePayload(payload) {
  if (!isPlainObject(payload)) return { ok: false, status: 'corrupt', error: '存档载荷不是对象' };
  if (typeof payload.archiveId !== 'string' || !ARCHIVE_ID_RE.test(payload.archiveId)) {
    return { ok: false, status: 'corrupt', error: '存档缺少合法 archiveId' };
  }
  if (!Number.isInteger(payload.revision) || payload.revision < 0) {
    return { ok: false, status: 'corrupt', error: '存档版本代数不合法' };
  }
  const data = validateSnapshotStrict(payload.data);
  if (!data) return { ok: false, status: 'corrupt', error: '存档数据不符合白名单格式' };
  const migration = validateMigration(payload.migration);
  if (!migration) return { ok: false, status: 'corrupt', error: '存档迁移标记不合法' };
  const restoredFrom = isPlainObject(payload.restoredFrom)
    ? {
        backupId: typeof payload.restoredFrom.backupId === 'string' ? payload.restoredFrom.backupId : '',
        at: Number.isFinite(payload.restoredFrom.at) ? payload.restoredFrom.at : 0
      }
    : null;
  return {
    ok: true,
    archive: {
      archiveId: payload.archiveId,
      revision: payload.revision,
      createdAt: Number.isFinite(payload.createdAt) ? payload.createdAt : 0,
      updatedAt: Number.isFinite(payload.updatedAt) ? payload.updatedAt : 0,
      appVersion: typeof payload.appVersion === 'string' ? payload.appVersion : '',
      legacyOrigin: typeof payload.legacyOrigin === 'string' ? payload.legacyOrigin : '',
      migration,
      pendingHydrate: payload.pendingHydrate === true,
      restoredFrom,
      data
    }
  };
}

function validateArchiveDocument(doc) {
  if (!isPlainObject(doc) || doc.format !== FORMAT_ARCHIVE) {
    return { ok: false, status: 'corrupt', error: '存档格式标识不正确' };
  }
  if (!Number.isInteger(doc.version) || doc.version < 1) {
    return { ok: false, status: 'corrupt', error: '存档版本号不合法' };
  }
  if (doc.version > DATA_VERSION) {
    return { ok: false, status: 'unknown_version', error: '存档来自更高版本: v' + doc.version };
  }
  if (doc.algorithm !== 'sha256' || typeof doc.checksum !== 'string' || !/^[a-f0-9]{64}$/.test(doc.checksum)) {
    return { ok: false, status: 'corrupt', error: '存档缺少校验和' };
  }
  if (computeChecksum(doc.payload) !== doc.checksum) {
    return { ok: false, status: 'corrupt', error: '存档校验和不匹配' };
  }
  return validatePayload(doc.payload);
}

function normalizeMarker(raw) {
  if (!isPlainObject(raw)) return null;
  if (typeof raw.archiveId !== 'string' || !raw.archiveId) return null;
  if (!Number.isInteger(raw.revision) || raw.revision < 0) return null;
  return { archiveId: raw.archiveId, revision: raw.revision };
}

module.exports = {
  CONFLICT_FORMAT, ARCHIVE_ID_RE, computeChecksum,
  validateSnapshotStrict, validateMigration, validatePayload,
  validateArchiveDocument, normalizeMarker
};