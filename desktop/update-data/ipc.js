/* ============================================================
 * WWAxis 1.1.0 · U4 本地存档保护 · 主进程 IPC 注册
 *
 * 由主 Agent 在 desktop/ipc/register-all.js 中调用:
 *   const registerUpdateDataIpc = require('../update-data/ipc');
 *   registerUpdateDataIpc(ctx, dataGuard);
 * ctx.ipcMain 已统一做可信来源校验；本模块只挑选白名单字段，
 * 不信任渲染层传入的端口 / 路径 / 版本。
 * ============================================================ */

'use strict';

function pickSnapshot(payload) {
  if (!payload || typeof payload !== 'object') return { snapshot: undefined, marker: null };
  return { snapshot: payload.snapshot, marker: payload.marker === undefined ? null : payload.marker };
}

module.exports = function registerUpdateDataIpc(ctx, guard) {
  const ipcMain = ctx && ctx.ipcMain;
  const dataGuard = guard || (ctx && ctx.dataGuard);
  if (!ipcMain || typeof ipcMain.handle !== 'function') {
    throw new Error('registerUpdateDataIpc 需要 ctx.ipcMain');
  }
  if (!dataGuard) throw new Error('registerUpdateDataIpc 需要 dataGuard');

  ipcMain.handle('update-data:bootstrap', (event, payload) => dataGuard.bootstrap(pickSnapshot(payload)));

  ipcMain.handle('update-data:sync', (event, payload) => dataGuard.sync(pickSnapshot(payload)));

  ipcMain.handle('update-data:ack-hydrate', () => dataGuard.ackHydrate());

  ipcMain.handle('update-data:flush', async () => {
    const result = await dataGuard.flush();
    return { ok: true, idle: result && result.idle === true };
  });

  ipcMain.handle('update-data:status', () => dataGuard.status());

  ipcMain.handle('update-data:inventory', () => dataGuard.inventory());

  ipcMain.handle('update-data:backup-create', (event, payload) => {
    const reason = payload && payload.reason === 'pre-upgrade' ? 'pre-upgrade' : 'manual';
    return dataGuard.createBackup({ reason });
  });

  ipcMain.handle('update-data:backup-list', () => dataGuard.listBackups());

  ipcMain.handle('update-data:backup-verify', (event, payload) => {
    const id = payload && typeof payload.id === 'string' ? payload.id : '';
    return dataGuard.verifyBackup(id);
  });

  ipcMain.handle('update-data:backup-restore', (event, payload) => {
    const id = payload && typeof payload.id === 'string' ? payload.id : '';
    const confirmExternal = !!(payload && payload.confirmExternal === true);
    if (ctx.restoreBackup) return ctx.restoreBackup(event, id, { confirmExternal });
    return dataGuard.restoreBackup(id, { confirmExternal });
  });

  ipcMain.handle('update-data:resolve-conflict', (event, payload) => {
    const choice = payload && (payload.choice === 'archive' || payload.choice === 'origin')
      ? payload.choice : '';
    return dataGuard.resolveConflict({ choice, snapshot: payload ? payload.snapshot : undefined });
  });

  ipcMain.handle('update-data:clear-pending-upgrade', async () => {
    const pending = await dataGuard.getPendingUpgrade();
    if (pending && ctx.app && pending.toVersion !== ctx.app.getVersion()) {
      return { ok: false, errorCode: 'version_mismatch' };
    }
    return dataGuard.clearUpgradePending();
  });

  ipcMain.handle('update-data:check-upgrade-safety', () => dataGuard.checkUpgradeSafety());
};

module.exports.CHANNELS = [
  'update-data:bootstrap', 'update-data:sync', 'update-data:ack-hydrate', 'update-data:flush',
  'update-data:status', 'update-data:inventory', 'update-data:backup-create', 'update-data:backup-list',
  'update-data:backup-verify', 'update-data:backup-restore', 'update-data:resolve-conflict',
  'update-data:clear-pending-upgrade', 'update-data:check-upgrade-safety'
];
