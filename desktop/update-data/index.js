/* ============================================================
 * WWAxis 1.1.0 · U4 本地存档保护 · 主进程门面
 *
 * createDataGuard() 汇总稳定存档、迁移、备份与恢复，所有写操作
 * 串行排队；flush() 等待队列中最后一次写入完成。
 * 不依赖 electron，可直接用临时目录做离线单测。
 * ============================================================ */

'use strict';

const fs = require('fs');
const crypto = require('crypto');
const { ORIGINAL_PORT, DATA_VERSION } = require('./constants');
const { createArchiveStore } = require('./archive');
const { createBackupManager } = require('./backup');

const HEALTHY_ACTIONS = new Set([
  'migrated', 'fresh', 'in_sync', 'adopted', 'updated_from_origin',
  'hydrate', 'migration_completed_empty'
]);

function createDataGuard(options) {
  const opts = options || {};
  if (!opts.userDataDir || typeof opts.userDataDir !== 'string') {
    throw new Error('createDataGuard 需要 userDataDir');
  }
  const fsImpl = opts.fs || fs;
  const now = typeof opts.now === 'function' ? opts.now : Date.now;
  const randomHex = typeof opts.randomHex === 'function'
    ? opts.randomHex
    : size => crypto.randomBytes(size).toString('hex');
  const appVersion = typeof opts.appVersion === 'string' && opts.appVersion ? opts.appVersion : '1.1.0';
  const originalPort = Number.isInteger(opts.originalPort) ? opts.originalPort : ORIGINAL_PORT;
  const port = Number.isInteger(opts.port) ? opts.port : originalPort;

  const archive = createArchiveStore({
    userDataDir: opts.userDataDir, appVersion, fs: fsImpl, now, randomHex
  });
  const backups = createBackupManager({
    userDataDir: opts.userDataDir, installDir: opts.installDir, storeDir: opts.storeDir,
    appVersion, fs: fsImpl, now, randomHex
  });

  let chain = Promise.resolve();
  let lastBootstrap = null;
  let lastBootstrapHealthy = false;
  let lastSync = null;

  function enqueue(task) {
    const run = chain.then(task, task);
    chain = run.then(() => undefined, () => undefined);
    return run;
  }

  function flush() {
    return chain.then(() => ({ ok: true, idle: true }));
  }

  // Synchronous readback and removal share one main-process turn. Never
  // release a recording on a renderer acknowledgement alone.
  function verifyRecording(item, proof) {
    try {
      const loaded = archive.load();
      if (loaded.status !== 'ok' || !proof || !item?.steps?.length) return false;
      const doc = loaded.archive;
      if (doc.pendingHydrate || doc.migration.status === 'pending' ||
          doc.archiveId !== proof.archiveId || doc.revision !== proof.revision) return false;
      const keys = doc.data.keys;
      const draft = JSON.parse(keys.wuthering_axis_draft_v1);
      const sameSteps = axis => Array.isArray(axis?.loopSteps) && !axis.loopSteps.length &&
        JSON.stringify(axis.startupSteps) === JSON.stringify(item.steps);
      const sameMembers = members => Array.isArray(members) && members.length <= 3 &&
        [0, 1, 2].every(i => (members[i] ?? null) === (item.team[i] ?? null));
      if (!sameSteps(draft) || !sameMembers(draft.team) || draft.teamId !== proof.teamId) return false;
      if (proof.teamId === null) return true;
      if (typeof proof.teamId !== 'string' || !proof.teamId) return false;
      const teams = JSON.parse(keys.wuthering_axis_teams_v1);
      const member = teams.teams.find(t => t.id === proof.teamId);
      const axes = JSON.parse(keys.wuthering_axis_team_axes_v1);
      return teams.activeId === proof.teamId && sameMembers(member?.members) &&
        Object.hasOwn(axes, proof.teamId) && sameSteps(axes[proof.teamId]);
    } catch { return false; }
  }

  function originFor(portNumber) {
    return 'http://127.0.0.1:' + portNumber;
  }

  function bootstrap(input) {
    const params = input || {};
    return enqueue(() => {
      const activePort = Number.isInteger(params.port) ? params.port : port;
      const payload = {
        origin: originFor(activePort),
        port: activePort,
        originalPort,
        originalPortOccupied: params.originalPortOccupied !== undefined
          ? params.originalPortOccupied === true
          : activePort !== originalPort,
        snapshot: params.snapshot,
        marker: params.marker
      };
      let result;
      try {
        result = archive.bootstrap(payload);
      } catch (err) {
        result = {
          ok: false, action: 'blocked', blocked: true,
          errorCode: err && err.code === 'snapshot_invalid' ? 'snapshot_invalid' : 'bootstrap_failed',
          error: (err && err.message) || '初始化稳定存档失败'
        };
      }
      lastBootstrap = {
        action: result.action || null,
        ok: result.ok === true,
        errorCode: result.errorCode || null,
        archiveId: result.archiveId || null,
        revision: Number.isInteger(result.revision) ? result.revision : null,
        pendingOrigin: result.migration ? result.migration.pendingOrigin || null : null
      };
      lastBootstrapHealthy = result.ok === true && HEALTHY_ACTIONS.has(result.action);
      return result;
    });
  }

  function sync(input) {
    const params = input || {};
    return enqueue(() => {
      const payload = {
        origin: originFor(Number.isInteger(params.port) ? params.port : port),
        snapshot: params.snapshot,
        marker: params.marker
      };
      let result;
      try {
        result = archive.sync(payload);
      } catch (err) {
        result = { ok: false, errorCode: 'sync_failed', error: (err && err.message) || '写入稳定存档失败' };
      }
      lastSync = {
        ok: result.ok === true,
        revision: Number.isInteger(result.revision) ? result.revision : null,
        errorCode: result.errorCode || null
      };
      return result;
    });
  }

  function ackHydrate() {
    return enqueue(() => {
      let result;
      try {
        result = archive.ackHydrate({ origin: originFor(port) });
      } catch (err) {
        result = { ok: false, errorCode: 'ack_failed', error: (err && err.message) || '确认恢复失败' };
      }
      if (result.ok) lastBootstrapHealthy = true;
      return result;
    });
  }

  function resolveConflict(input) {
    const params = input || {};
    return enqueue(() => {
      let result;
      try {
        result = archive.resolveConflict({
          choice: params.choice,
          snapshot: params.snapshot,
          origin: originFor(port)
        });
      } catch (err) {
        result = { ok: false, errorCode: 'conflict_resolve_failed', error: (err && err.message) || '处理冲突失败' };
      }
      if (result.ok) {
        lastBootstrapHealthy = true;
        lastBootstrap = {
          action: result.choice === 'archive' ? 'resolved_archive' : 'resolved_origin',
          ok: true, errorCode: null, archiveId: result.archiveId || null,
          revision: Number.isInteger(result.revision) ? result.revision : null, pendingOrigin: null
        };
      }
      return result;
    });
  }

  function createBackup(input) {
    const params = Object.assign({ targetVersion: appVersion }, input || {});
    return enqueue(() => backups.createBackup(params));
  }

  function listBackups() {
    return enqueue(() => backups.listBackups());
  }

  function verifyBackup(id) {
    return enqueue(() => backups.verifyBackup(id));
  }

  function pruneBackups(input) {
    return enqueue(() => backups.pruneBackups(input));
  }

  function restoreBackup(id, input) {
    const params = Object.assign({}, input || {});
    return enqueue(() => backups.restoreBackup(id, params));
  }

  function markUpgradePending(input) {
    return enqueue(() => backups.markUpgradePending(input));
  }

  function getPendingUpgrade() {
    return enqueue(() => backups.getPendingUpgrade());
  }

  // 新版本完成存档读取后才清除待升级标记，失败时保留以便恢复入口继续可见
  function clearUpgradePending() {
    return enqueue(() => {
      if (!lastBootstrapHealthy) {
        return { ok: false, errorCode: 'archive_not_verified', error: '存档尚未完成读取校验' };
      }
      return backups.clearUpgradePending();
    });
  }

  function checkUpgradeSafety() {
    return backups.checkUpgradeSafety();
  }

  // 升级前冻结后的完整服务端流程：风险检查 → 存档健康检查 → 备份校验 → 写待升级标记
  // 任一步失败均返回 ok:false，主 Agent 的 prepareInstall 必须据此阻断升级
  function prepareUpgrade(input) {
    const params = input || {};
    const toVersion = typeof params.toVersion === 'string' && params.toVersion ? params.toVersion : appVersion;
    return enqueue(() => {
      const safety = backups.checkUpgradeSafety();
      if (!safety.safe) {
        return { ok: false, errorCode: 'unsafe_data_dir', error: safety.risks[0].message, risk: safety };
      }
      const described = archive.describe();
      if (!lastBootstrapHealthy || lastSync?.ok === false || described.status !== 'ok' ||
          described.migration?.status === 'pending' || described.pendingHydrate) {
        return {
          ok: false, errorCode: 'archive_unhealthy',
          error: described.error || ('稳定存档状态异常: ' + described.status), archive: described
        };
      }
      const created = backups.createBackup({
        reason: 'pre-upgrade', sourceVersion: appVersion, targetVersion: toVersion
      });
      if (!created.ok) {
        return {
          ok: false, errorCode: created.errorCode === 'unsafe_data_dir' ? 'unsafe_data_dir' : 'backup_failed',
          error: created.error || '升级前备份失败', detail: created
        };
      }
      if (created.warnings?.length) return { ok: false, errorCode: 'backup_failed', error: created.warnings[0] };
      const marked = backups.markUpgradePending({
        backupId: created.backup.id, fromVersion: appVersion, toVersion
      });
      if (!marked.ok) {
        return {
          ok: false, errorCode: 'pending_mark_failed',
          error: marked.error || '无法写入待升级标记',
          backup: created.backup, detail: marked
        };
      }
      return { ok: true, backup: created.backup, pending: marked.pending };
    });
  }

  function inventory() {
    return enqueue(() => Object.assign(backups.inventory(), {
      format: 'wwaxis-data-inventory',
      version: DATA_VERSION,
      archive: archive.describe(),
      pendingUpgrade: backups.getPendingUpgrade()
    }));
  }

  function status() {
    return enqueue(() => {
      const described = archive.describe();
      const list = backups.listBackups();
      const pending = backups.getPendingUpgrade();
      const safety = backups.checkUpgradeSafety();
      const valid = list.filter(item => item.valid);
      return {
        format: 'wwaxis-data-status',
        version: DATA_VERSION,
        appVersion,
        port,
        originalPort,
        archive: described,
        lastBootstrap,
        lastSync,
        migrationPending: !!(described.migration && described.migration.status === 'pending')
          || !!(lastBootstrap && lastBootstrap.action === 'migration_pending'),
        conflict: !!(lastBootstrap && lastBootstrap.action === 'conflict'),
        backups: list,
        latestBackup: valid.length ? valid[0] : null,
        pendingUpgrade: pending,
        safety,
        paths: {
          userDataDir: backups.managed.userDataDir,
          archive: archive.archiveFile,
          conflicts: archive.conflictsDir,
          backups: backups.backupsDir
        }
      };
    });
  }

  return {
    bootstrap, sync, ackHydrate, resolveConflict, flush, verifyRecording,
    createBackup, listBackups, verifyBackup, pruneBackups, restoreBackup,
    markUpgradePending, getPendingUpgrade, clearUpgradePending,
    checkUpgradeSafety, prepareUpgrade, inventory, status,
    describeArchive: () => archive.describe(),
    paths: {
      userDataDir: backups.managed.userDataDir,
      archive: archive.archiveFile,
      backups: backups.backupsDir,
      conflicts: archive.conflictsDir,
      pendingUpgrade: backups.pendingFile
    }
  };
}

module.exports = { createDataGuard, HEALTHY_ACTIONS };
