/* ============================================================
 * WWAxis 1.1.0 · U4 本地存档保护 · 带版本号的稳定存档
 *
 * 位置: userData/update-data/archive.json（与本地服务端口无关）
 * 内容: 白名单 localStorage 业务键的快照 + 迁移状态 + 同步代数
 * 保护:
 *   - 校验和 + 同目录临时文件 + 原子替换
 *   - 损坏 / 未知版本 / 读取失败：保留原文件，阻止任何回写
 *   - 首次迁移遇到原端口被占用且当前来源为空：标记待迁移，不写空数据
 *   - 两端内容不同且无同步血缘：保留冲突副本，绝不静默覆盖
 * ============================================================ */

'use strict';

const crypto = require('crypto');
const path = require('path');
const {
  FORMAT_ARCHIVE, DATA_VERSION, ARCHIVE_DIR, ARCHIVE_FILE, CONFLICTS_DIR, STORAGE_KEYS
} = require('./constants');
const {
  stableStringify, normalizeSnapshot, emptySnapshot,
  snapshotHasKeys, hashSnapshot, writeAtomic, readTextOrNull, makeTimestamp
} = require('./util');
const {
  CONFLICT_FORMAT, computeChecksum, validateArchiveDocument, normalizeMarker
} = require('./archive-schema');

function createArchiveStore(options) {
  const opts = options || {};
  const fs = opts.fs;
  const now = typeof opts.now === 'function' ? opts.now : Date.now;
  const randomHex = size => (typeof opts.randomHex === 'function'
    ? opts.randomHex(size) : crypto.randomBytes(size).toString('hex'));
  const appVersion = typeof opts.appVersion === 'string' ? opts.appVersion : '1.1.0';
  const userDataDir = path.resolve(opts.userDataDir);
  const rootDir = path.join(userDataDir, ARCHIVE_DIR);
  const archiveFile = path.join(rootDir, ARCHIVE_FILE);
  const conflictsDir = path.join(rootDir, CONFLICTS_DIR);

  function load() {
    let text;
    try {
      text = readTextOrNull(fs, archiveFile);
    } catch (err) {
      return { status: 'unreadable', error: '读取稳定存档失败: ' + err.message, writeBlocked: true };
    }
    if (text === null) return { status: 'missing', writeBlocked: false };
    let doc;
    try {
      doc = JSON.parse(text);
    } catch (err) {
      return { status: 'corrupt', error: '稳定存档不是合法 JSON', writeBlocked: true };
    }
    const checked = validateArchiveDocument(doc);
    if (!checked.ok) return { status: checked.status, error: checked.error, writeBlocked: true };
    return { status: 'ok', archive: checked.archive, writeBlocked: false };
  }

  function writeArchive(archive) {
    const payload = {
      archiveId: archive.archiveId,
      revision: archive.revision,
      createdAt: archive.createdAt,
      updatedAt: archive.updatedAt,
      appVersion: archive.appVersion,
      legacyOrigin: archive.legacyOrigin,
      migration: archive.migration,
      pendingHydrate: archive.pendingHydrate === true,
      restoredFrom: archive.restoredFrom || null,
      data: normalizeSnapshot(archive.data)
    };
    const envelope = {
      format: FORMAT_ARCHIVE,
      version: DATA_VERSION,
      algorithm: 'sha256',
      checksum: computeChecksum(payload),
      payload
    };
    writeAtomic(fs, archiveFile, JSON.stringify(envelope, null, 2) + '\n');
    return archive;
  }

  function newArchive(snapshot, origin, migration) {
    const time = now();
    return {
      archiveId: randomHex(16), revision: 1, createdAt: time, updatedAt: time,
      appVersion, legacyOrigin: origin, migration, pendingHydrate: false,
      restoredFrom: null, data: snapshot
    };
  }

  function completeMigration(archive, origin) {
    const migration = archive.migration;
    migration.status = 'complete';
    migration.pendingOrigin = null;
    migration.pendingPort = null;
    migration.completedAt = now();
    if (!migration.completedOrigins.includes(origin)) migration.completedOrigins.push(origin);
  }

  function writeConflictCopy(archive, snapshot, origin) {
    fs.mkdirSync(conflictsDir, { recursive: true });
    const hash = hashSnapshot(snapshot);
    const suffix = '-' + hash.slice(0, 8) + '.json';
    let existing = null;
    try {
      existing = fs.readdirSync(conflictsDir).find(name => name.endsWith(suffix)) || null;
    } catch (err) { existing = null; }
    if (existing) {
      return { id: existing.replace(/\.json$/, ''), file: path.join(conflictsDir, existing), deduped: true };
    }
    const payload = {
      createdAt: now(), origin, archiveId: archive.archiveId, archiveRevision: archive.revision,
      archiveHash: hashSnapshot(archive.data), originHash: hash,
      originSnapshot: snapshot, archiveSnapshot: archive.data
    };
    const doc = { format: CONFLICT_FORMAT, version: 1, checksum: computeChecksum(payload), payload };
    const fileName = 'conflict-' + makeTimestamp(now()) + suffix;
    const file = path.join(conflictsDir, fileName);
    writeAtomic(fs, file, JSON.stringify(doc, null, 2) + '\n');
    return { id: fileName.replace(/\.json$/, ''), file, deduped: false };
  }

  function conflictResult(archive, snapshot, origin, originHash, archiveHash) {
    let conflict;
    try {
      const copy = writeConflictCopy(archive, snapshot, origin);
      conflict = { id: copy.id, file: copy.file, archiveRevision: archive.revision, originHash, archiveHash };
    } catch (err) {
      conflict = { file: null, error: err.message, archiveRevision: archive.revision, originHash, archiveHash };
    }
    return {
      ok: false, action: 'conflict', errorCode: 'origin_archive_conflict',
      error: '本地来源与稳定存档内容不一致，已保留双方副本等待确认',
      archiveId: archive.archiveId, revision: archive.revision, conflict
    };
  }

  function blockedResult(loaded) {
    return {
      ok: false, action: 'blocked', blocked: true, writeBlocked: true,
      errorCode: 'archive_' + loaded.status, error: loaded.error
    };
  }

  function bootstrap(input) {
    const params = input || {};
    const port = Number.isInteger(params.port) ? params.port : 0;
    const originalPort = Number.isInteger(params.originalPort) ? params.originalPort : 3789;
    const origin = typeof params.origin === 'string' && params.origin
      ? params.origin.slice(0, 120) : 'http://127.0.0.1:' + port;
    const originalPortOccupied = params.originalPortOccupied !== undefined
      ? !!params.originalPortOccupied : port !== originalPort;
    let snapshot;
    try {
      snapshot = normalizeSnapshot(params.snapshot);
    } catch (err) {
      return { ok: false, action: 'blocked', blocked: true, errorCode: err.code || 'snapshot_invalid' };
    }
    const marker = normalizeMarker(params.marker);
    const originHasData = snapshotHasKeys(snapshot);
    const originHash = hashSnapshot(snapshot);
    const loaded = load();

    if (loaded.status === 'missing') {
      if (originHasData) {
        const archive = newArchive(snapshot, origin, {
          status: 'complete', pendingOrigin: null, pendingPort: null,
          createdAt: now(), completedAt: now(), completedOrigins: [origin]
        });
        writeArchive(archive);
        return {
          ok: true, action: 'migrated', archiveId: archive.archiveId, revision: archive.revision,
          marker: { archiveId: archive.archiveId, revision: archive.revision }, snapshot: null
        };
      }
      if (originalPortOccupied) {
        const pendingOrigin = 'http://127.0.0.1:' + originalPort;
        const archive = newArchive(emptySnapshot(), pendingOrigin, {
          status: 'pending', pendingOrigin, pendingPort: originalPort,
          createdAt: now(), completedAt: null, completedOrigins: []
        });
        writeArchive(archive);
        return {
          ok: true, action: 'migration_pending', archiveId: archive.archiveId,
          revision: archive.revision, migration: { pendingOrigin, pendingPort: originalPort },
          snapshot: null, writeBlocked: true
        };
      }
      return { ok: true, action: 'fresh', archiveId: null, revision: 0, marker: null, snapshot: null };
    }

    if (loaded.status !== 'ok') return blockedResult(loaded);
    const archive = loaded.archive;
    const archiveHash = hashSnapshot(archive.data);

    if (archive.pendingHydrate) {
      return {
        ok: true, action: 'hydrate', force: true, reason: 'restored',
        archiveId: archive.archiveId, revision: archive.revision, snapshot: archive.data
      };
    }

    if (archive.migration.status === 'pending') {
      if (originHasData) {
        completeMigration(archive, origin);
        archive.legacyOrigin = origin;
        archive.data = snapshot;
        archive.revision += 1;
        archive.updatedAt = now();
        archive.appVersion = appVersion;
        writeArchive(archive);
        return {
          ok: true, action: 'migrated', archiveId: archive.archiveId, revision: archive.revision,
          marker: { archiveId: archive.archiveId, revision: archive.revision }, snapshot: null
        };
      }
      if (port === originalPort) {
        completeMigration(archive, origin);
        archive.data = emptySnapshot();
        archive.revision += 1;
        archive.updatedAt = now();
        writeArchive(archive);
        return {
          ok: true, action: 'migration_completed_empty', archiveId: archive.archiveId,
          revision: archive.revision, snapshot: null,
          marker: { archiveId: archive.archiveId, revision: archive.revision }
        };
      }
      return {
        ok: true, action: 'migration_pending', archiveId: archive.archiveId, revision: archive.revision,
        migration: {
          pendingOrigin: archive.migration.pendingOrigin, pendingPort: archive.migration.pendingPort
        },
        snapshot: null, writeBlocked: true
      };
    }

    const markerMatches = !!(marker && marker.archiveId === archive.archiveId);

    if (originHash === archiveHash) {
      return {
        ok: true, action: markerMatches && marker.revision === archive.revision ? 'in_sync' : 'adopted',
        archiveId: archive.archiveId, revision: archive.revision,
        marker: { archiveId: archive.archiveId, revision: archive.revision }, snapshot: null
      };
    }

    // 同一来源在已同步代数上继续写入（含合法清空）：推送到稳定存档
    if (markerMatches && marker.revision === archive.revision) {
      archive.data = snapshot;
      archive.revision += 1;
      archive.updatedAt = now();
      archive.appVersion = appVersion;
      writeArchive(archive);
      return {
        ok: true, action: 'updated_from_origin', archiveId: archive.archiveId, revision: archive.revision,
        marker: { archiveId: archive.archiveId, revision: archive.revision }, snapshot: null
      };
    }

    // 来源为空且从未同步过：换端口 / 清空浏览器存储后的恢复
    if (!originHasData) {
      return {
        ok: true, action: 'hydrate', force: false, reason: 'origin_empty',
        archiveId: archive.archiveId, revision: archive.revision, snapshot: archive.data
      };
    }

    return conflictResult(archive, snapshot, origin, originHash, archiveHash);
  }

  function sync(input) {
    const params = input || {};
    let snapshot;
    try {
      snapshot = normalizeSnapshot(params.snapshot);
    } catch (err) {
      return { ok: false, errorCode: err.code || 'snapshot_invalid', error: '本地快照格式不合法' };
    }
    const marker = normalizeMarker(params.marker);
    const origin = typeof params.origin === 'string' ? params.origin.slice(0, 120) : '';
    const loaded = load();
    if (loaded.status !== 'missing' && loaded.status !== 'ok') {
      return {
        ok: false, blocked: true, errorCode: 'archive_' + loaded.status,
        error: loaded.error, writeBlocked: true
      };
    }
    const snapshotHash = hashSnapshot(snapshot);
    if (loaded.status === 'missing') {
      if (!snapshotHasKeys(snapshot)) {
        return { ok: true, unchanged: true, empty: true, archiveId: null, revision: 0, marker: null };
      }
      const archive = newArchive(snapshot, origin, {
        status: 'complete', pendingOrigin: null, pendingPort: null,
        createdAt: now(), completedAt: now(), completedOrigins: origin ? [origin] : []
      });
      writeArchive(archive);
      return {
        ok: true, created: true, archiveId: archive.archiveId, revision: archive.revision,
        marker: { archiveId: archive.archiveId, revision: archive.revision }
      };
    }

    const archive = loaded.archive;
    if (archive.pendingHydrate) {
      return { ok: false, errorCode: 'hydrate_required', error: '需要先恢复稳定存档到本地来源' };
    }
    if (archive.migration.status === 'pending') {
      return { ok: false, blocked: true, errorCode: 'migration_pending', error: '首次迁移尚未完成，已阻止空白回写' };
    }
    const archiveHash = hashSnapshot(archive.data);
    const markerMatches = !!(marker && marker.archiveId === archive.archiveId);
    if (snapshotHash === archiveHash) {
      return {
        ok: true, unchanged: true, archiveId: archive.archiveId, revision: archive.revision,
        marker: { archiveId: archive.archiveId, revision: archive.revision }
      };
    }
    if (!markerMatches || marker.revision !== archive.revision) {
      let conflict;
      try {
        const copy = writeConflictCopy(archive, snapshot, origin);
        conflict = { id: copy.id, file: copy.file, archiveRevision: archive.revision, originHash: snapshotHash, archiveHash };
      } catch (err) {
        conflict = { file: null, error: err.message, archiveRevision: archive.revision };
      }
      return {
        ok: false, errorCode: 'origin_archive_conflict',
        error: '本地来源与稳定存档内容不一致，已保留双方副本等待确认', conflict
      };
    }
    archive.data = snapshot;
    archive.revision += 1;
    archive.updatedAt = now();
    archive.appVersion = appVersion;
    writeArchive(archive);
    return {
      ok: true, updated: true, archiveId: archive.archiveId, revision: archive.revision,
      marker: { archiveId: archive.archiveId, revision: archive.revision }
    };
  }

  function ackHydrate(input) {
    const params = input || {};
    const loaded = load();
    if (loaded.status !== 'ok') {
      return {
        ok: false, blocked: loaded.writeBlocked === true,
        errorCode: loaded.status === 'missing' ? 'archive_missing' : 'archive_' + loaded.status,
        error: loaded.error || '稳定存档不存在'
      };
    }
    const archive = loaded.archive;
    if (!archive.pendingHydrate) {
      return { ok: true, alreadyClear: true, archiveId: archive.archiveId, revision: archive.revision };
    }
    archive.pendingHydrate = false;
    archive.revision += 1;
    archive.updatedAt = now();
    archive.appVersion = appVersion;
    if (typeof params.origin === 'string' && params.origin &&
        !archive.migration.completedOrigins.includes(params.origin)) {
      archive.migration.completedOrigins.push(params.origin);
    }
    writeArchive(archive);
    return {
      ok: true, archiveId: archive.archiveId, revision: archive.revision,
      marker: { archiveId: archive.archiveId, revision: archive.revision }
    };
  }

  // 冲突处理：choice = 'archive'（采用稳定存档并覆盖当前来源）| 'origin'（采用当前来源写入稳定存档）
  function resolveConflict(input) {
    const params = input || {};
    const loaded = load();
    if (loaded.status !== 'ok') {
      return { ok: false, errorCode: 'archive_' + loaded.status, error: loaded.error || '没有可用的稳定存档' };
    }
    const archive = loaded.archive;
    if (params.choice === 'archive') {
      return {
        ok: true, choice: 'archive', archiveId: archive.archiveId, revision: archive.revision,
        snapshot: archive.data, marker: { archiveId: archive.archiveId, revision: archive.revision }
      };
    }
    if (params.choice !== 'origin') {
      return { ok: false, errorCode: 'choice_invalid', error: '未知的冲突处理方式' };
    }
    let snapshot;
    try {
      snapshot = normalizeSnapshot(params.snapshot);
    } catch (err) {
      return { ok: false, errorCode: err.code || 'snapshot_invalid', error: '本地快照格式不合法' };
    }
    const origin = typeof params.origin === 'string' ? params.origin.slice(0, 120) : '';
    let copy = null;
    try { copy = writeConflictCopy(archive, snapshot, origin); } catch (err) { copy = null; }
    archive.data = snapshot;
    archive.revision += 1;
    archive.updatedAt = now();
    archive.appVersion = appVersion;
    if (archive.migration.status !== 'complete') completeMigration(archive, origin);
    writeArchive(archive);
    return {
      ok: true, choice: 'origin', archiveId: archive.archiveId, revision: archive.revision,
      marker: { archiveId: archive.archiveId, revision: archive.revision },
      conflict: copy ? { id: copy.id, file: copy.file, deduped: copy.deduped } : null
    };
  }

  function describe() {
    const loaded = load();
    if (loaded.status !== 'ok') {
      return {
        status: loaded.status, error: loaded.error || null, writeBlocked: loaded.writeBlocked === true,
        archiveId: null, revision: 0, keyCount: 0, bytes: 0, keys: [], migration: null, pendingHydrate: false
      };
    }
    const archive = loaded.archive;
    const keys = Object.keys(archive.data.keys).sort();
    return {
      status: 'ok', error: null, writeBlocked: false,
      archiveId: archive.archiveId, revision: archive.revision, updatedAt: archive.updatedAt,
      appVersion: archive.appVersion, legacyOrigin: archive.legacyOrigin,
      migration: archive.migration, pendingHydrate: archive.pendingHydrate,
      restoredFrom: archive.restoredFrom, keyCount: keys.length, keys,
      bytes: Buffer.byteLength(stableStringify(archive.data), 'utf8')
    };
  }

  return {
    rootDir, archiveFile, conflictsDir,
    load, writeArchive, bootstrap, sync, ackHydrate, resolveConflict, describe,
    snapshotKeys: STORAGE_KEYS.slice()
  };
}

module.exports = {
  CONFLICT_FORMAT, computeChecksum, validateArchiveDocument, normalizeMarker,
  createArchiveStore
};