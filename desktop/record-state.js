/* ============================================================
 * 操作录制 · 快照、参数与窗口交付辅助（通过上下文注入窗口）
 *
 * 与 record-ipc 共享 prepare / countdown / recording / stopping
 * 的统一快照结构，供主窗口与悬浮窗同步渲染。
 * ============================================================ */

'use strict';

const Recorder = require('./recorder');
const Raw = require('./game-raw-input');

const INPUT_LABELS = {
  keyboard: '键鼠',
  gamepad: '手柄',
  auto: '自动识别',
  mixed: '键鼠 + 手柄'
};

function normalizeTeam(raw) {
  const list = Array.isArray(raw) ? raw : [];
  return [0, 1, 2].map(i => (typeof list[i] === 'string' && list[i] ? list[i] : null));
}

function sameTeam(a, b) {
  if (!Array.isArray(a) || !Array.isArray(b)) return false;
  return [0, 1, 2].every(i => (a[i] || null) === (b[i] || null));
}

function resolveSlot(team, requested) {
  if (requested === undefined || requested === null) {
    const index = team.findIndex(Boolean);
    return { ok: true, slot: index >= 0 ? index + 1 : 0 };
  }
  if (!Number.isInteger(requested)) return { ok: false, error: '起始角色无效' };
  if (requested === 0) return { ok: true, slot: 0 };
  if (requested < 1 || requested > 3) return { ok: false, error: '起始角色无效' };
  if (!team[requested - 1]) return { ok: false, error: `第 ${requested} 号位没有角色` };
  return { ok: true, slot: requested };
}

function newDiagnostics() {
  return {
    received: 0,
    boundDown: 0,
    raw: Raw.counters(),
    fed: 0,
    droppedPadOnly: 0,
    droppedStaleSession: 0,
    suppressedOverlayClick: 0,
    mouseDownSuppressed: 0,
    mouseUpSuppressed: 0,
    mouseUpPassedAfterRecorded: 0,
    staleInteractiveReset: 0,
    windowBoundsChecks: 0
  };
}

function createSnapshotReader(source) {
  const getCurrent = source.getCurrent;
  const getPhase = source.getPhase;
  const getDiagnostics = source.getDiagnostics;

  function withDiagnostics(recDiagnostics) {
    const diag = getDiagnostics();
    return Object.assign({}, diag, { raw: Object.assign({}, diag.raw) },
      recDiagnostics ? { recorder: recDiagnostics } : {});
  }

  function inputFields(session) {
    return {
      inputSource: session.inputSource,
      gameInput: !!session.gameInput,
      permission: session.permission ? { ...session.permission } : null,
      capture: session.capture ? { ...session.capture } : null,
      authorizing: !!session.authorization,
      authorized: !!session.authorized,
      gameMethod: session.gameMethod || '',
      gameFocused: !!session.gameFocused,
      focusedAt: session.focusedAt || 0,
      gameInputFailed: !!session.gameInputFailed,
      inputLabel: INPUT_LABELS[session.inputSource] || session.inputSource || '',
      inputAvailable: !!session.inputAvailable
    };
  }

  function idleSnapshot() {
    return {
      phase: 'idle', state: 'idle', sessionId: 0,
      recording: false, preparing: false, counting: false, stopping: false,
      slot: 0, charId: '', team: [], count: 0, recent: [], elapsedMs: 0, hint: '',
      countdown: 0, countdownTotal: 0, countdownEndsAt: 0,
      startSlot: 0, inputSource: '', inputLabel: '', inputAvailable: false, error: '',
      diagnostics: withDiagnostics()
    };
  }

  function prepareSnapshot(phase, session) {
    const team = session.team.slice();
    return Object.assign({
      phase, state: phase, sessionId: session.sessionId,
      recording: false,
      preparing: phase === 'preparing',
      counting: phase === 'countdown',
      stopping: false,
      countdown: phase === 'countdown' ? session.countdown : 0,
      countdownTotal: session.countdownTotal || 0,
      countdownEndsAt: phase === 'countdown' ? session.countdownEndsAt : 0,
      team,
      startSlot: session.startSlot,
      slot: session.startSlot,
      charId: session.startSlot ? team[session.startSlot - 1] || '' : '',
      count: 0, recent: [], elapsedMs: 0, startedAt: 0,
      hint: phase === 'countdown'
        ? '倒计时结束后开始录制'
        : (session.error || (session.startSlot ? '' : '请先按 1 / 2 / 3 选择起始角色，选择前的技能操作不会写入轴')),
      error: session.error || '',
      diagnostics: withDiagnostics()
    }, inputFields(session));
  }

  function stoppingSnapshot(session) {
    const res = session.finalResult;
    const team = session.team.slice();
    return Object.assign({
      phase: 'stopping', state: 'stopping', sessionId: session.sessionId,
      recording: false, preparing: false, counting: false, stopping: true,
      countdown: 0, countdownTotal: 0, countdownEndsAt: 0,
      team, startSlot: session.startSlot, slot: session.startSlot,
      charId: session.startSlot ? team[session.startSlot - 1] || '' : '',
      count: res.count || 0,
      recent: Array.isArray(res.steps) ? res.steps.slice(-8) : [],
      elapsedMs: res.elapsedMs || 0,
      startedAt: session.startedAt || 0,
      hint: '正在生成轴…',
      error: '',
      diagnostics: withDiagnostics()
    }, inputFields(session));
  }

  return function snapshot() {
    const phase = getPhase();
    const session = getCurrent();
    if (!session || phase === 'idle') return idleSnapshot();
    if (phase === 'preparing' || phase === 'countdown') return prepareSnapshot(phase, session);
    if (phase === 'stopping' && session.finalResult) return stoppingSnapshot(session);
    const rec = Recorder.status();
    return Object.assign({}, rec, {
      phase, state: phase, sessionId: session.sessionId,
      recording: phase === 'recording' && !!rec.recording,
      preparing: false, counting: false, stopping: phase === 'stopping',
      countdown: 0, countdownTotal: 0, countdownEndsAt: 0,
      startSlot: session.startSlot,
      error: '',
      diagnostics: withDiagnostics(rec.diagnostics)
    }, inputFields(session));
  };
}

function createRecordDelivery({ ipcMain, Windows, recordRecovery: recovery, dataGuard }, trustedFrame) {
  if (recovery) {
    ipcMain.handle('record:recovery', event => {
      if (!trustedFrame(event, Windows.getMainWindow?.())) return null;
      recovery.persist?.();
      return recovery.peek();
    });
    ipcMain.handle('record:resolve-recovery', (event, id, action, proof) => {
      if (!trustedFrame(event, Windows.getMainWindow?.())) return false;
      if (action === 'saved') {
        const item = recovery.peek();
        if (!item || item.recoveryId !== id || !dataGuard?.verifyRecording?.(item, proof)) return false;
      }
      return recovery.resolve(id, action);
    });
  }

  function sendToMain(channel, payload) {
    const win = typeof Windows.getMainWindow === 'function' ? Windows.getMainWindow() : null;
    try {
      if (!win || win.isDestroyed() || win.webContents.isLoading()) return;
      win.webContents.send(channel, payload);
    } catch { /* 主窗重载后可重新获取待处理结果。 */ }
  }

  function focusMain() {
    const win = typeof Windows.getMainWindow === 'function' ? Windows.getMainWindow() : null;
    if (!win || win.isDestroyed()) return;
    if (win.isMinimized()) win.restore();
    win.show();
    win.focus();
  }

  return { sendToMain, focusMain };
}

module.exports = {
  createRecordDelivery,
  INPUT_LABELS,
  normalizeTeam,
  sameTeam,
  resolveSlot,
  newDiagnostics,
  createSnapshotReader
};
