/* ============================================================
 * WWAxis 1.1.0 · U4 本地存档保护 · 升级备份 / 校验 / 恢复
 *
 * 备份: userData/update-data/backups/bk-.../{manifest.json,files/...}
 *   - 覆盖受管文件（稳定存档 / 桌面设置 / 后端数据 / 角色包 / .wwaxis）
 *   - 复制后立即重读验证；全部通过才原子改名为正式备份
 *   - 最近三份成功备份按时间保留；未完成升级引用的备份不清理
 * 恢复:
 *   - 先完整校验备份 → 外部同名文件需确认 → 备份当前数据 → 逐文件原子写入
 *   - 任一步失败回滚已完成文件；绝不删除唯一可用副本
 * ============================================================ */

'use strict';

const path = require('path');
const { randomBytes } = require('crypto');
const {
  FORMAT_PENDING, DATA_VERSION, BACKUPS_DIR, PENDING_FILE, STATE_FILE, LIMITS
} = require('./constants');
const {
  codedError, isPlainObject, stableStringify, sha256Hex, writeAtomic, readTextOrNull, readJsonOrNull,
  lstatOrNull, assertNoLinksBelow, resolveWithin, makeBackupId, removeFileIfExists
} = require('./util');
const { createArchiveStore } = require('./archive');
const { createManagedFiles } = require('./managed-files');
const {
  BACKUP_ID_RE, REASONS, cleanVersion, envelope, createBackupVerifier
} = require('./backup-verify');

function createBackupManager(options) {
  const opts = options || {};
  const fs = opts.fs;
  const now = typeof opts.now === 'function' ? opts.now : Date.now;
  const randomHex = size => (typeof opts.randomHex === 'function'
    ? opts.randomHex(size) : randomBytes(size).toString('hex'));
  const appVersion = typeof opts.appVersion === 'string' ? opts.appVersion : '1.1.0';
  const managed = createManagedFiles({
    fs, userDataDir: opts.userDataDir, installDir: opts.installDir, storeDir: opts.storeDir
  });
  const verifier = createBackupVerifier({ fs, managed });
  const rootDir = managed.archiveRoot;
  const backupsDir = path.join(rootDir, BACKUPS_DIR);
  const pendingFile = path.join(rootDir, PENDING_FILE);
  const stateFile = path.join(rootDir, STATE_FILE);

  function updateState(patch) {
    try {
      const current = readJsonOrNull(fs, stateFile);
      const base = current.exists && isPlainObject(current.value) ? current.value : {};
      const next = Object.assign({}, base, patch, { updatedAt: now() });
      writeAtomic(fs, stateFile, JSON.stringify(next, null, 2) + '\n');
    } catch (err) { /* 展示用状态文件失败不影响数据安全 */ }
  }

  function getState() {
    try {
      const current = readJsonOrNull(fs, stateFile);
      return current.exists && isPlainObject(current.value) ? current.value : null;
    } catch (err) { return null; }
  }

  function getPendingUpgrade() {
    try {
      const text = readTextOrNull(fs, pendingFile);
      if (text === null) return null;
      const doc = JSON.parse(text);
      if (!isPlainObject(doc) || doc.format !== FORMAT_PENDING || doc.version !== DATA_VERSION) return null;
      if (doc.checksum !== sha256Hex(stableStringify(doc.payload))) return null;
      const payload = doc.payload;
      if (!isPlainObject(payload) || typeof payload.backupId !== 'string' || !BACKUP_ID_RE.test(payload.backupId)) {
        return null;
      }
      return payload;
    } catch (err) {
      return null;
    }
  }

  function clearUpgradePending() {
    try {
      const cleared = removeFileIfExists(fs, pendingFile);
      return { ok: true, cleared };
    } catch (err) {
      return { ok: false, errorCode: 'pending_clear_failed', error: err.message };
    }
  }

  function verifyBackup(id) {
    const backupId = typeof id === 'string' ? id : '';
    if (!BACKUP_ID_RE.test(backupId)) {
      return {
        ok: false, id: backupId, errors: [{ code: 'id_invalid', message: '备份编号不合法' }],
        filesChecked: 0, totalBytes: 0, manifest: null
      };
    }
    const dir = path.join(backupsDir, backupId);
    const stat = (() => { try { return lstatOrNull(fs, dir); } catch (err) { return null; } })();
    if (!stat || !stat.isDirectory() || stat.isSymbolicLink()) {
      return {
        ok: false, id: backupId, errors: [{ code: 'backup_missing', message: '备份不存在' }],
        filesChecked: 0, totalBytes: 0, manifest: null
      };
    }
    return Object.assign({ id: backupId }, verifier.verifyBackupDir(dir, backupId));
  }

  function markUpgradePending(input) {
    const params = input || {};
    const backupId = typeof params.backupId === 'string' ? params.backupId : '';
    if (!BACKUP_ID_RE.test(backupId)) {
      return { ok: false, errorCode: 'backup_id_invalid', error: '备份编号不合法' };
    }
    const verified = verifyBackup(backupId);
    if (!verified.ok) {
      return { ok: false, errorCode: 'backup_verify_failed', errors: verified.errors };
    }
    const payload = {
      backupId,
      fromVersion: cleanVersion(params.fromVersion, appVersion),
      toVersion: cleanVersion(params.toVersion, appVersion),
      createdAt: now(),
      appVersion
    };
    try {
      writeAtomic(fs, pendingFile, JSON.stringify(envelope(FORMAT_PENDING, payload), null, 2) + '\n');
    } catch (err) {
      return { ok: false, errorCode: 'pending_write_failed', error: err.message };
    }
    updateState({ pendingUpgrade: payload });
    return { ok: true, pending: payload };
  }

  function cleanupDir(dir) {
    try { fs.rmSync(dir, { recursive: true, force: true }); } catch (err) { /* 清理失败不阻断主流程 */ }
  }

  function isSafeDirInside(dir, root) {
    const stat = lstatOrNull(fs, dir);
    return !!(stat && stat.isDirectory() && !stat.isSymbolicLink() && resolveWithin(root, path.basename(dir)) === dir);
  }

  function pruneBackups(input) {
    const params = input || {};
    const keep = Number.isInteger(params.keep) ? Math.min(Math.max(params.keep, 1), 10) : LIMITS.backupKeep;
    const pending = getPendingUpgrade();
    const protectedIds = pending && pending.backupId ? [pending.backupId] : [];
    let names = [];
    try {
      names = fs.readdirSync(backupsDir, { withFileTypes: true })
        .filter(entry => entry.isDirectory() && !entry.isSymbolicLink() && BACKUP_ID_RE.test(String(entry.name)))
        .map(entry => String(entry.name));
    } catch (err) { names = []; }
    const validEntries = [];
    names.forEach(id => {
      const result = verifier.readManifest(path.join(backupsDir, id), id);
      if (result.ok) validEntries.push(result.payload);
    });
    validEntries.sort((a, b) => (b.createdAt - a.createdAt) || String(b.id).localeCompare(String(a.id)));
    const keepIds = new Set(validEntries.slice(0, keep).map(item => item.id));
    protectedIds.forEach(id => keepIds.add(id));
    const pruned = [];
    const skipped = [];
    validEntries.forEach(item => {
      if (keepIds.has(item.id)) return;
      const dir = path.join(backupsDir, item.id);
      if (!verifyBackup(item.id).ok) {
        skipped.push({ id: item.id, reason: 'verify_failed' });
        return;
      }
      try {
        if (!isSafeDirInside(dir, backupsDir)) {
          skipped.push({ id: item.id, reason: 'unsafe_dir' });
          return;
        }
        cleanupDir(dir);
        pruned.push(item.id);
      } catch (err) {
        skipped.push({ id: item.id, reason: err.message });
      }
    });
    return {
      ok: true, pruned, skipped, protectedIds,
      kept: Array.from(new Set([...validEntries.slice(0, keep).map(item => item.id), ...protectedIds])),
      keep
    };
  }

  function createBackup(input, deferPrune = false) {
    const params = input || {};
    const reason = REASONS.includes(params.reason) ? params.reason : 'manual';
    const safety = managed.checkUpgradeSafety();
    if (reason === 'pre-upgrade' && !safety.safe) {
      return { ok: false, errorCode: 'unsafe_data_dir', error: safety.risks[0].message, risk: safety };
    }
    const sourceVersion = cleanVersion(params.sourceVersion, appVersion);
    const targetVersion = cleanVersion(params.targetVersion, sourceVersion);
    const time = now();
    let backupId = makeBackupId(time, randomHex(3));
    for (let attempt = 1; attempt < 20; attempt += 1) {
      if (!lstatOrNull(fs, path.join(backupsDir, backupId))) break;
      backupId = makeBackupId(time + attempt, randomHex(3));
    }
    const workDir = path.join(backupsDir, '.tmp-' + backupId);
    const finalDir = path.join(backupsDir, backupId);
    const collected = managed.collectManagedFiles();
    const entries = [];
    let totalBytes = 0;
    try {
      fs.mkdirSync(workDir, { recursive: true });
      collected.specs.forEach(spec => {
        const buffer = fs.readFileSync(spec.target);
        if (buffer.length > LIMITS.maxManagedFileBytes) throw codedError('file_too_large', spec.relPath + ' 超过单文件上限');
        const sha256 = sha256Hex(buffer);
        const storedRel = spec.kind === 'archive' ? 'files/archive/archive.json'
          : spec.kind === 'settings' ? 'files/settings/overlay-settings.json'
            : spec.kind === 'store' ? 'files/store/store.json'
              : 'files/' + spec.kind + '/' + spec.relPath;
        const dest = resolveWithin(workDir, storedRel);
        writeAtomic(fs, dest, buffer);
        const copied = fs.readFileSync(dest);
        if (copied.length !== buffer.length || sha256Hex(copied) !== sha256) {
          throw codedError('copy_verify_failed', '备份副本校验失败: ' + spec.relPath);
        }
        entries.push({
          id: spec.id, kind: spec.kind, root: spec.root, relPath: spec.relPath,
          storedAs: storedRel, external: spec.external, size: buffer.length, sha256
        });
        totalBytes += buffer.length;
      });
      const payload = {
        id: backupId, createdAt: time, reason, sourceVersion, targetVersion,
        dataVersion: DATA_VERSION, appVersion,
        axisDir: collected.axisDir, axisDirCustom: collected.axisDirCustom,
        files: entries, totalBytes, warnings: collected.warnings.slice(0, 50)
      };
      writeAtomic(fs, path.join(workDir, 'manifest.json'),
        JSON.stringify(envelope('wwaxis-update-backup', payload), null, 2) + '\n');
      const workCheck = verifier.verifyBackupDir(workDir, backupId);
      if (!workCheck.ok) {
        throw Object.assign(codedError('backup_verify_failed', '备份重读校验失败'), { details: workCheck.errors });
      }
      fs.renameSync(workDir, finalDir);
      const finalCheck = verifier.verifyBackupDir(finalDir, backupId);
      if (!finalCheck.ok) {
        return {
          ok: false, errorCode: 'backup_verify_failed', error: '备份落盘后校验失败',
          errors: finalCheck.errors
        };
      }
      // 创建恢复前副本时，当前选中的备份可能正是最旧的一份。
      const prune = deferPrune ? { pruned: [], protectedIds: [] } : pruneBackups();
      updateState({ lastBackupId: backupId, lastBackupAt: time, lastBackupReason: reason });
      return {
        ok: true,
        backup: {
          id: backupId, createdAt: time, reason, sourceVersion, targetVersion,
          dataVersion: DATA_VERSION, fileCount: entries.length, totalBytes, verified: true
        },
        warnings: collected.warnings.slice(0, 50),
        pruned: prune.pruned,
        protectedIds: prune.protectedIds,
        risk: safety.safe ? null : safety
      };
    } catch (err) {
      cleanupDir(workDir);
      return {
        ok: false, errorCode: 'backup_failed', error: (err && err.message) || '备份失败',
        detailCode: err && err.code ? err.code : null,
        errors: err && err.details ? err.details : undefined
      };
    }
  }

  function listBackups() {
    const pending = getPendingUpgrade();
    const protectedId = pending && pending.backupId ? pending.backupId : null;
    let entries = [];
    try {
      entries = fs.readdirSync(backupsDir, { withFileTypes: true })
        .filter(entry => entry.isDirectory() && !entry.isSymbolicLink() && BACKUP_ID_RE.test(String(entry.name)));
    } catch (err) { entries = []; }
    const list = entries.map(entry => {
      const id = String(entry.name);
      const dir = path.join(backupsDir, id);
      const stat = lstatOrNull(fs, dir);
      const manifest = verifier.readManifest(dir, id);
      if (!manifest.ok || !stat || stat.isSymbolicLink()) {
        return {
          id, valid: false, verified: false, protectedByPending: id === protectedId,
          errors: manifest.errors || [{ code: 'entry_unsafe', message: '备份目录是链接或不可用' }],
          createdAt: 0
        };
      }
      const payload = manifest.payload;
      return {
        id, valid: true, verified: false, protectedByPending: id === protectedId,
        createdAt: payload.createdAt, reason: payload.reason,
        sourceVersion: payload.sourceVersion, targetVersion: payload.targetVersion,
        dataVersion: payload.dataVersion, fileCount: payload.files.length,
        totalBytes: payload.totalBytes, warnings: payload.warnings || []
      };
    });
    list.sort((a, b) => (b.createdAt - a.createdAt) || String(b.id).localeCompare(String(a.id)));
    return list;
  }

  function rollbackApplied(applied) {
    const errors = [];
    for (let i = applied.length - 1; i >= 0; i -= 1) {
      const item = applied[i];
      try {
        if (item.existed) {
          const original = fs.readFileSync(item.rollbackPath);
          if (sha256Hex(original) !== item.originalHash) throw new Error('回滚副本校验失败');
          assertNoLinksBelow(fs, item.root, item.target);
          writeAtomic(fs, item.target, original);
          const check = fs.readFileSync(item.target);
          if (check.length !== item.originalSize || sha256Hex(check) !== item.originalHash) {
            throw new Error('回滚写入校验失败');
          }
        } else {
          removeFileIfExists(fs, item.target);
        }
      } catch (err) {
        errors.push({ target: item.target, message: err.message });
      }
    }
    return errors;
  }

  function restoreBackup(id, input) {
    const params = input || {};
    const verified = verifyBackup(id);
    if (!verified.ok) {
      const unknown = (verified.errors || []).some(item => item && item.code === 'unknown_version');
      return {
        ok: false, errorCode: unknown ? 'backup_unknown_version' : 'backup_verify_failed',
        errors: verified.errors
      };
    }
    const backupId = verified.id;
    const manifest = verified.manifest;
    const backupDir = path.join(backupsDir, backupId);
    let plan;
    try {
      plan = manifest.files.map(entry => {
        const resolved = managed.resolveRestoreTarget(entry, manifest);
        assertNoLinksBelow(fs, resolved.root, resolved.target);
        const existing = lstatOrNull(fs, resolved.target);
        if (existing && (existing.isSymbolicLink() || !existing.isFile())) {
          throw codedError('target_unsafe', '目标不是普通文件: ' + entry.relPath);
        }
        const stored = resolveWithin(backupDir, entry.storedAs);
        assertNoLinksBelow(fs, backupDir, stored);
        return {
          entry, root: resolved.root, target: resolved.target,
          external: resolved.external, existed: !!existing, stored
        };
      });
    } catch (err) {
      return { ok: false, errorCode: 'target_unsafe', error: err.message || '恢复目标不安全' };
    }

    const externalFiles = plan.filter(item => item.external && item.existed)
      .map(item => ({ fileName: item.entry.relPath, path: item.target }));
    if (externalFiles.length && params.confirmExternal !== true) {
      return {
        ok: false, errorCode: 'external_confirmation_required',
        error: '恢复会覆盖自定义目录中的同名轴文件，请先确认', externalFiles
      };
    }

    // 恢复前先备份当前数据（失败即中止，不改动任何文件）
    const safety = createBackup({
      reason: 'pre-restore', sourceVersion: params.sourceVersion, targetVersion: params.targetVersion
    }, true);
    if (!safety.ok || safety.warnings.length) {
      return { ok: false, errorCode: 'safety_backup_failed', error: safety.error, detail: safety };
    }
    const safetyBackupId = safety.backup.id;
    const rollbackDir = path.join(rootDir, '.restore-rollback-' + backupId + '-' + randomHex(4));
    const applied = [];
    try {
      fs.mkdirSync(rollbackDir, { recursive: true });
      plan.forEach((item, index) => {
        if (!item.existed) return;
        const original = fs.readFileSync(item.target);
        const rollbackPath = path.join(rollbackDir, index + '.bin');
        writeAtomic(fs, rollbackPath, original);
        item.rollbackPath = rollbackPath;
        item.originalHash = sha256Hex(original);
        item.originalSize = original.length;
      });
      plan.forEach(item => {
        const data = fs.readFileSync(item.stored);
        if (sha256Hex(data) !== item.entry.sha256) throw codedError('restore_source_changed', '备份副本在校验后被改动');
        assertNoLinksBelow(fs, item.root, item.target);
        writeAtomic(fs, item.target, data);
        applied.push(item);
        const check = fs.readFileSync(item.target);
        if (check.length !== data.length || sha256Hex(check) !== item.entry.sha256) {
          throw codedError('restore_verify_failed', '恢复写入后校验失败: ' + item.entry.relPath);
        }
      });
      const archiveItem = plan.find(item => item.entry.kind === 'archive') || null;
      if (archiveItem) {
        const archiveStore = createArchiveStore({
          userDataDir: managed.userDataDir, appVersion, fs, now, randomHex
        });
        const loaded = archiveStore.load();
        if (loaded.status !== 'ok') {
          throw codedError('restore_archive_invalid', loaded.error || '恢复的稳定存档不可读');
        }
        const archive = loaded.archive;
        archive.pendingHydrate = true;
        archive.restoredFrom = { backupId, at: now() };
        archive.revision += 1;
        archive.updatedAt = now();
        archive.appVersion = appVersion;
        archiveStore.writeArchive(archive);
      }
      cleanupDir(rollbackDir);
      updateState({ lastRestoreAt: now(), lastRestoreBackupId: backupId, lastSafetyBackupId: safetyBackupId });
      try { pruneBackups(); } catch (err) { /* 下次成功备份时重试清理 */ }
      return {
        ok: true,
        backupId,
        safetyBackupId,
        restoredFiles: plan.map(item => ({
          id: item.entry.id, kind: item.entry.kind, path: item.target, external: item.external
        })),
        archiveRestored: !!archiveItem,
        requiresReload: true
      };
    } catch (err) {
      const rollbackErrors = rollbackApplied(applied);
      const rolledBack = rollbackErrors.length === 0;
      if (rolledBack) cleanupDir(rollbackDir);
      return {
        ok: false,
        errorCode: rolledBack ? 'restore_failed_rolled_back' : 'rollback_failed',
        error: (err && err.message) || '恢复失败',
        rolledBack,
        rollbackErrors,
        safetyBackupId,
        rollbackDir: rolledBack ? null : rollbackDir
      };
    }
  }

  return {
    managed, rootDir, backupsDir, pendingFile, stateFile,
    checkUpgradeSafety: managed.checkUpgradeSafety,
    inventory: managed.inventory,
    createBackup, listBackups, verifyBackup, verifyBackupDir: verifier.verifyBackupDir,
    pruneBackups, restoreBackup, markUpgradePending, getPendingUpgrade,
    clearUpgradePending, getState
  };
}

module.exports = {
  BACKUP_ID_RE, cleanVersion, envelope, validateManifestDocument: require('./backup-verify').validateManifestDocument,
  createBackupManager, sha256Hex
};
