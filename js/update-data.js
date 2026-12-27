/* ============================================================
 * 鸣潮可视化排轴器 · 1.1.0 本地数据恢复与持续同步（渲染层）
 *
 * 应用由本地 HTTP 服务托管，localStorage 按来源（含端口）隔离。
 * 1.1.0 起主进程在 userData/update-data/ 维护带校验和的稳定存档，
 * 本模块在 App 读取队伍与草稿前完成恢复，并在之后持续同步写入。
 *
 * 接线（由主 Agent 接入 js/main.js）:
 *   1) App.init() 中、loadDraft() 之前:
 *        await UpdateData.init();
 *        await UpdateData.bootstrap();
 *   2) saveDraftNow() 成功后（或页面隐藏时）:
 *        UpdateData.syncNow();  // 或 await UpdateData.flush()
 *   3) loadDraft() 且 restoring=false 之后:
 *        UpdateData.confirmStartup();
 *   4) 浏览器模式 / 未接桥时自动降级为 unsupported，不阻塞应用。
 * ============================================================ */

const UpdateData = (function () {
  'use strict';

  // 业务键白名单：必须与 desktop/update-data/constants.js 完全一致
  const WHITELIST = Object.freeze([
    'wuthering_axis_draft_v1', 'wuthering_axis_teams_v1', 'wuthering_axis_team_axes_v1',
    'wuthering_axis_lib_v1', 'wuthering_axis_groups_v1', 'wuthering_axis_settings_v1',
    'wwaxis_lang', 'wwaxis_target_length', 'wwaxis_timeline_pps', 'wwaxis_editor_layout',
    'wwaxis_editor_sidebar_w', 'wwaxis_editor_inspector_w', 'wwaxis_settings_collapsed_v1',
    'wwaxis_gpu_mode', 'wwaxis-first-run-v1'
  ]);
  const WHITELIST_SET = new Set(WHITELIST);
  const MARKER_KEY = 'wwaxis_update_data_sync_v1';
  const SNAPSHOT_FORMAT = 'wwaxis-local-snapshot';

  let bridge = null;
  let state = 'uninitialized'; // uninitialized | unsupported | ready | migration_pending | conflict | blocked | error
  let archiveId = null;
  let revision = 0;
  let pending = false;
  let lastError = null;
  let notice = null;
  let conflictInfo = null;
  let migrationInfo = null;
  let lastAction = null;
  let lastBootstrapResult = null;
  let initialized = false;
  let suspended = false;
  let scheduled = false;
  let observerInstalled = false;
  let exitHooksInstalled = false;
  let rawStorage = null;
  let syncChain = Promise.resolve();
  let syncBusy = false;
  const listeners = new Set();

  function getStorage() {
    try { return typeof localStorage !== 'undefined' ? localStorage : null; } catch (err) { return null; }
  }

  function captureRawStorage() {
    const storage = getStorage();
    if (!storage) return null;
    const getItem = storage.getItem;
    const setItem = storage.setItem;
    const removeItem = storage.removeItem;
    return {
      getItem: key => getItem.call(storage, key),
      setItem: (key, value) => setItem.call(storage, key, value),
      removeItem: key => removeItem.call(storage, key)
    };
  }

  function rawGet(key) {
    try {
      if (rawStorage) return rawStorage.getItem(key);
      const storage = getStorage();
      return storage ? storage.getItem(key) : null;
    } catch (err) { return null; }
  }

  function rawSet(key, value) {
    try {
      if (rawStorage) rawStorage.setItem(key, value);
      else if (getStorage()) getStorage().setItem(key, value);
    } catch (err) { /* 写入失败保持原值 */ }
  }

  function rawRemove(key) {
    try {
      if (rawStorage) rawStorage.removeItem(key);
      else if (getStorage()) getStorage().removeItem(key);
    } catch (err) { /* 忽略删除失败 */ }
  }

  function readMarker() {
    const text = rawGet(MARKER_KEY);
    if (typeof text !== 'string' || !text) return null;
    try {
      const parsed = JSON.parse(text);
      if (!parsed || typeof parsed.archiveId !== 'string' || !parsed.archiveId) return null;
      if (!Number.isInteger(parsed.revision) || parsed.revision < 0) return null;
      return { archiveId: parsed.archiveId, revision: parsed.revision };
    } catch (err) { return null; }
  }

  function writeMarker(id, rev) {
    if (typeof id !== 'string' || !id || !Number.isInteger(rev) || rev < 0) return;
    archiveId = id;
    revision = rev;
    rawSet(MARKER_KEY, JSON.stringify({ archiveId: id, revision: rev, syncedAt: Date.now() }));
  }

  function readSnapshot() {
    const keys = {};
    WHITELIST.forEach(key => {
      if (!rawStorage) throw new Error('本地存储不可用');
      const raw = rawStorage.getItem(key);
      if (typeof raw === 'string') keys[key] = raw;
    });
    return { format: SNAPSHOT_FORMAT, keys };
  }

  function applySnapshot(snapshot) {
    const keys = snapshot && snapshot.keys && typeof snapshot.keys === 'object' ? snapshot.keys : {};
    const original = readSnapshot().keys;
    suspended = true;
    try {
      WHITELIST.forEach(key => {
        if (typeof keys[key] === 'string') rawSet(key, keys[key]);
        else rawRemove(key);
      });
      const applied = readSnapshot().keys;
      if (WHITELIST.some(key => keys[key] !== applied[key])) {
        for (const key of WHITELIST) {
          if (!(key in original)) rawRemove(key);
        }
        for (const key of Object.keys(original)) rawSet(key, original[key]);
        return false;
      }
      return true;
    } finally {
      suspended = false;
    }
  }

  function installWriteObserver() {
    if (observerInstalled) return;
    const storage = getStorage();
    if (!storage) return;
    const notify = key => { if (WHITELIST_SET.has(String(key))) notifyWrite(key); };
    const safeNotify = (fn) => { try { if (!suspended) fn(); } catch (err) { /* 忽略通知失败 */ } };
    try {
      // 项目中的 Storage 是业务模块。只观察当前 localStorage 对应的原生原型。
      const native = typeof window !== 'undefined' && window.Storage;
      const target = native && storage instanceof native ? native.prototype : storage;
      for (const name of ['setItem', 'removeItem', 'clear']) {
        const original = target[name];
        if (typeof original !== 'function') continue;
        target[name] = function (...args) {
          const result = original.apply(this, args);
          if (this === storage) safeNotify(() => name === 'clear' ? notifyWrite('*') : notify(args[0]));
          return result;
        };
      }
      observerInstalled = true;
    } catch (err) { /* 观察器不可用时仍由显式 notifyWrite 钩子覆盖核心键 */ }
  }

  function installExitHooks() {
    if (exitHooksInstalled) return;
    const win = typeof window !== 'undefined' ? window : null;
    if (!win || typeof win.addEventListener !== 'function') return;
    exitHooksInstalled = true;
    const onHide = () => {
      if (!bridge || !initialized || !pending) return;
      if (state !== 'ready' && state !== 'error') return;
      try {
        if (!syncBusy) syncChain = doSync(); // 无在途写入时立即发往主进程，退出也能落盘
        else syncNow();
      } catch (err) { /* 忽略退出同步失败 */ }
    };
    win.addEventListener('pagehide', onHide);
    if (win.document && typeof win.document.addEventListener === 'function') {
      win.document.addEventListener('visibilitychange', () => {
        if (win.document.visibilityState === 'hidden') onHide();
      });
    }
  }

  function blockedMessage(code) {
    if (code === 'archive_corrupt') return '稳定存档校验失败，已保留原文件并阻止回写，请从备份恢复或联系支持';
    if (code === 'archive_unknown_version') return '稳定存档来自更高的应用版本，已保留原文件并阻止回写';
    if (code === 'archive_unreadable') return '无法读取稳定存档，已保留原文件并阻止回写';
    if (/^snapshot_/.test(code || '')) return '本地存档快照格式异常，已停止同步并保留原文件';
    return '稳定存档不可写入，原文件已保留';
  }

  function migrationNotice(info) {
    const target = info || {};
    const pendingPort = target.pendingPort || 3789;
    const pendingOrigin = target.pendingOrigin || ('http://127.0.0.1:' + pendingPort);
    return {
      code: 'migration_pending', pendingOrigin, pendingPort,
      message: '检测到原端口 ' + pendingPort + ' 被占用，且当前来源没有可迁移的历史数据。' +
        '旧数据仍保留在原端口来源，请关闭占用端口的程序后回到原端口启动，或从备份恢复。'
    };
  }

  function notifyStatus() {
    if (!listeners.size) return;
    const snapshot = getStatus();
    listeners.forEach(listener => {
      try { listener(snapshot); } catch (err) { /* 订阅者异常不影响同步 */ }
    });
  }

  async function init(input) {
    const params = input || {};
    const win = typeof window !== 'undefined' ? window : null;
    const desktop = params.desktop || (win && win.wwDesktop) || null;
    const candidate = params.bridge || (desktop && desktop.updateData) || null;
    bridge = candidate && typeof candidate.bootstrap === 'function' && typeof candidate.sync === 'function'
      ? candidate : null;
    rawStorage = captureRawStorage();
    const marker = readMarker();
    if (marker) { archiveId = marker.archiveId; revision = marker.revision; }
    if (bridge) installWriteObserver();
    installExitHooks();
    initialized = true;
    state = bridge ? 'uninitialized' : 'unsupported';
    notifyStatus();
    return getStatus();
  }

  function healthyState(res) {
    if (res.marker && res.marker.archiveId) writeMarker(res.marker.archiveId, res.marker.revision);
    else if (res.archiveId) writeMarker(res.archiveId, res.revision);
    else { archiveId = null; revision = 0; }
    state = 'ready';
    pending = false;
    lastError = null;
    notice = null;
    conflictInfo = null;
    migrationInfo = null;
    lastAction = res.action;
    lastBootstrapResult = res;
    notifyStatus();
    return res;
  }

  async function handleBootstrap(res) {
    if (!res || typeof res !== 'object') {
      state = 'error';
      lastError = 'bootstrap_invalid_response';
      notice = { code: 'bootstrap_invalid_response', message: '稳定存档初始化返回异常' };
      notifyStatus();
      return { ok: false, action: 'error', errorCode: 'bootstrap_invalid_response' };
    }
    if (res.ok === true) {
      if (res.action === 'hydrate') {
        if (!applySnapshot(res.snapshot)) {
          state = 'blocked';
          lastError = 'hydrate_failed';
          notifyStatus();
          return { ok: false, errorCode: lastError };
        }
        if (res.archiveId) writeMarker(res.archiveId, res.revision);
        state = 'ready';
        pending = false;
        lastError = null;
        conflictInfo = null;
        migrationInfo = null;
        let noticeOverride = null;
        if (res.force) {
          try {
            const ack = await bridge.ackHydrate();
            if (ack && ack.ok === true && ack.archiveId) writeMarker(ack.archiveId, ack.revision);
            else {
              noticeOverride = { code: ack?.errorCode || 'ack_failed', message: '确认恢复失败，将在下次启动重试' };
            }
          } catch (err) {
            noticeOverride = { code: 'ack_failed', message: '确认恢复失败，将在下次启动重试' };
          }
        }
        if (noticeOverride) state = 'blocked';
        notice = noticeOverride;
        lastAction = res.action;
        lastBootstrapResult = res;
        notifyStatus();
        return res;
      }
      if (res.action === 'migration_pending') {
        state = 'migration_pending';
        migrationInfo = res.migration || null;
        notice = migrationNotice(res.migration);
        lastBootstrapResult = res;
        notifyStatus();
        return res;
      }
      return healthyState(res);
    }
    const code = res.errorCode || '';
    if (res.action === 'conflict' || code === 'origin_archive_conflict') {
      state = 'conflict';
      conflictInfo = res.conflict || null;
      notice = {
        code: 'origin_archive_conflict', conflict: conflictInfo,
        message: '本地来源与稳定存档内容不一致，双方副本均已保留，请确认使用哪一份数据'
      };
    } else if (res.blocked === true || /^archive_/.test(code) || /^snapshot_/.test(code)) {
      state = 'blocked';
      notice = { code: code || 'blocked', message: blockedMessage(code) };
    } else {
      state = 'error';
      lastError = res.error || code || 'bootstrap_failed';
      notice = { code: code || 'bootstrap_failed', message: '稳定存档初始化失败，本次会话继续使用本地数据' };
    }
    lastBootstrapResult = res;
    notifyStatus();
    return res;
  }

  async function bootstrap() {
    if (!bridge) {
      state = 'unsupported';
      notifyStatus();
      return { ok: false, skipped: true, action: 'unsupported', errorCode: 'unsupported' };
    }
    let res;
    try {
      res = await bridge.bootstrap({ snapshot: readSnapshot(), marker: readMarker() });
      return await handleBootstrap(res);
    } catch (err) {
      state = 'error';
      lastError = (err && err.message) || 'bootstrap_failed';
      notice = { code: 'bridge_error', message: '无法读取本地存档保护状态，本次会话继续使用本地数据' };
      notifyStatus();
      return { ok: false, action: 'error', errorCode: 'bridge_error', error: lastError };
    }
  }

  function canSync() {
    return initialized && !!bridge && (state === 'ready' || state === 'error');
  }

  async function doSync() {
    if (!bridge) return { ok: false, skipped: true, state };
    syncBusy = true;
    const marker = archiveId ? { archiveId, revision } : readMarker();
    pending = false;
    let res;
    try {
      if (state === 'error') throw new Error('尚未完成启动校验');
      res = await bridge.sync({ snapshot: readSnapshot(), marker });
    } catch (err) {
      syncBusy = false;
      pending = true;
      lastError = (err && err.message) || 'sync_failed';
      notice = { code: 'sync_failed', message: '存档同步暂时失败，将在下次编辑或退出时重试' };
      notifyStatus();
      return { ok: false, errorCode: 'sync_failed', error: lastError };
    }
    syncBusy = false;
    if (res && res.ok === true) {
      if (res.marker && res.marker.archiveId) writeMarker(res.marker.archiveId, res.marker.revision);
      else if (res.archiveId && Number.isInteger(res.revision)) writeMarker(res.archiveId, res.revision);
      state = 'ready';
      lastError = null;
      notice = null;
      conflictInfo = null;
      lastAction = 'sync';
      notifyStatus();
      return res;
    }
    const code = res && res.errorCode ? res.errorCode : 'sync_failed';
    if (code === 'origin_archive_conflict') {
      state = 'conflict';
      conflictInfo = (res && res.conflict) || null;
      notice = {
        code, conflict: conflictInfo,
        message: '本地来源与稳定存档内容不一致，双方副本均已保留，请确认使用哪一份数据'
      };
    } else if (code === 'migration_pending') {
      state = 'migration_pending';
      notice = migrationNotice(migrationInfo);
    } else if (code === 'hydrate_required') {
      state = 'blocked';
      notice = { code, message: '稳定存档已更新，请重新加载窗口完成数据恢复' };
    } else if (/^archive_/.test(code) || (res && res.blocked === true)) {
      state = 'blocked';
      notice = { code, message: blockedMessage(code) };
    } else {
      pending = true;
      lastError = code;
      notice = { code, message: '存档同步失败，将在下次编辑或退出时重试' };
    }
    lastBootstrapResult = res;
    notifyStatus();
    return res || { ok: false, errorCode: code };
  }

  function syncNow() {
    if (!canSync()) {
      return Promise.resolve({
        ok: false, skipped: true, state,
        errorCode: state === 'blocked' || state === 'conflict' || state === 'migration_pending' ? state : undefined
      });
    }
    const run = () => doSync();
    syncChain = syncChain.then(run, run);
    return syncChain;
  }

  function scheduleSync() {
    if (scheduled) return;
    scheduled = true;
    Promise.resolve().then(() => {
      scheduled = false;
      if (pending && canSync()) syncNow();
    });
  }

  function notifyWrite(key) {
    if (key !== '*' && !WHITELIST_SET.has(String(key))) return;
    if (!initialized) return;
    pending = true;
    if (canSync()) scheduleSync();
  }

  // 等待队列中及最后一次写入完成
  async function flush() {
    if (!bridge) return { ok: true, skipped: true, state: 'unsupported' };
    let result = { ok: true, skipped: true, state };
    if (canSync()) result = await syncNow();
    else await syncChain.catch(() => undefined);
    try {
      if (typeof bridge.flush === 'function') {
        const disk = await bridge.flush();
        if (!disk?.ok) return { ok: false, errorCode: 'flush_failed' };
      }
    } catch (err) { return { ok: false, errorCode: 'flush_failed', error: err.message }; }
    return result;
  }

  async function confirmStartup() {
    if (!bridge || typeof bridge.clearPendingUpgrade !== 'function') return { ok: true, skipped: true };
    if (state !== 'ready') return { ok: false, skipped: true, errorCode: 'archive_not_ready', state };
    try {
      return await bridge.clearPendingUpgrade();
    } catch (err) {
      return { ok: false, errorCode: 'bridge_error', error: (err && err.message) || 'clear_pending_failed' };
    }
  }

  async function resolveConflict(choice) {
    if (!bridge || typeof bridge.resolveConflict !== 'function') {
      return { ok: false, skipped: true, errorCode: 'unsupported' };
    }
    let res;
    try {
      res = await bridge.resolveConflict({ choice, snapshot: readSnapshot() });
    } catch (err) {
      return { ok: false, errorCode: 'bridge_error', error: (err && err.message) || 'resolve_failed' };
    }
    if (res && res.ok === true) {
      if (choice === 'archive') {
        if (!applySnapshot(res.snapshot)) {
          state = 'blocked';
          lastError = 'hydrate_failed';
          notifyStatus();
          return { ok: false, errorCode: lastError };
        }
        const ack = await callBridge('ackHydrate');
        if (!ack?.ok || !ack.archiveId) {
          state = 'blocked';
          lastError = ack?.errorCode || 'ack_failed';
          notifyStatus();
          return { ok: false, errorCode: lastError };
        }
        writeMarker(ack.archiveId, ack.revision);
      } else if (res.marker && res.marker.archiveId) {
        writeMarker(res.marker.archiveId, res.marker.revision);
      }
      state = 'ready';
      conflictInfo = null;
      notice = null;
      lastError = null;
      pending = false;
      notifyStatus();
    }
    return res;
  }

  async function callBridge(method, ...args) {
    if (!bridge || typeof bridge[method] !== 'function') {
      return { ok: false, skipped: true, errorCode: 'unsupported' };
    }
    try {
      return await bridge[method](...args);
    } catch (err) {
      return { ok: false, errorCode: 'bridge_error', error: (err && err.message) || 'bridge_error' };
    }
  }

  function listBackups() { return callBridge('listBackups'); }
  function verifyBackup(id) { return callBridge('verifyBackup', id); }
  function createBackup(reason) {
    return callBridge('createBackup', { reason: reason === 'pre-upgrade' ? 'pre-upgrade' : 'manual' });
  }
  function restoreBackup(id, opts) {
    return callBridge('restoreBackup', id, { confirmExternal: !!(opts && opts.confirmExternal === true) });
  }
  function getRemoteStatus() { return callBridge('status'); }
  function getInventory() { return callBridge('inventory'); }

  function getStatus() {
    return {
      state, bridged: !!bridge, archiveId, revision, pending, lastError,
      notice: notice ? Object.assign({}, notice) : null,
      conflict: conflictInfo ? Object.assign({}, conflictInfo) : null,
      migration: migrationInfo ? Object.assign({}, migrationInfo) : null,
      lastAction: lastAction || (lastBootstrapResult && lastBootstrapResult.action) || null
    };
  }

  function subscribe(listener) {
    if (typeof listener !== 'function') return function () {};
    listeners.add(listener);
    return function () { listeners.delete(listener); };
  }

  return {
    WHITELIST, MARKER_KEY, init, bootstrap, syncNow, flush, whenIdle: flush, notifyWrite,
    confirmStartup, resolveConflict, listBackups, verifyBackup, createBackup, restoreBackup,
    getRemoteStatus, getInventory, getStatus, subscribe
  };
})();

// Node（单测）可直接 require
if (typeof module !== 'undefined' && module.exports) module.exports = UpdateData;
