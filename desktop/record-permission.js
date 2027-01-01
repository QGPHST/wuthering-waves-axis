'use strict';

const Recorder = require('./recorder');
const GameInput = require('./game-input');
const defaultCompatibility = process.platform === 'win32' && process.arch === 'x64';
function trustedFrame(event, window) {
  const contents = window?.webContents;
  return !!contents?.mainFrame && event?.sender === contents && event.senderFrame === contents.mainFrame;
}


function helperNotice(reason) {
  switch (reason) {
    case 'raw-fs-unavailable':
    case 'archive-read-failed':
      return '游戏权限较高；无法读取录制程序的真实安装归档，请更新或重新安装受信任版本';
    case 'unsafe-parent-launch':
      return '游戏权限较高；程序启动方式未通过安全检查，请退出后从正常快捷方式重新打开';
    case 'unprotected-install':
    case 'unprotected-runtime':
    case 'runtime-size':
    case 'program-files-unavailable':
      return '游戏权限较高；安装位置或运行时未通过安全检查，请使用受信任安装版本';
    case 'archive-digest-mismatch':
    case 'parent-digest-mismatch':
    case 'helper-digest-mismatch':
    case 'helper-size':
    case 'manifest-size':
    case 'manifest-invalid':
    case 'manifest-read-failed':
      return '游戏权限较高；安装文件完整性验证失败，请重新安装受信任版本';
    case 'parent-read-failed':
    case 'helper-read-failed':
    case 'helper-lock-failed':
    case 'native-unavailable':
      return '游戏权限较高；无法验证录制辅助程序，请重启程序并复查权限';
    default: return '';
  }
}

function createRecordPermission({ broker, Windows, recordOptions, getCurrent, getPhase,
  getDiagnostics, publish, onMonitorEvent, clearSuppressedMouse, readInputConfig }) {
  function recordPreference(input) {
    const saved = input.saved.record?.gameInput;
    return defaultCompatibility && input.source !== 'gamepad' &&
      (typeof saved === 'boolean' ? saved : !!broker && input.source === 'keyboard');
  }

  const approvalRenewal = '录制授权已过期或键位发生变化，请重新授权本次录制';
  const previewBindings = () => Recorder.previewRecordingBindings(readInputConfig().saved.keymap);
  const sameCodes = (a, b) => Array.isArray(a) && a.length === b.length && a.every(code => b.includes(code));

  function approvalValid(session) {
    if (!session.authorized) return false;
    const codes = previewBindings();
    if (session.authorizedTarget !== session.permissionTarget || !sameCodes(session.approvedCodes, codes)) return false;
    if (typeof broker?.isAuthorized !== 'function') return true; // legacy injected test broker
    try {
      return broker.isAuthorized({ purpose: 'recording', sessionId: session.sessionId,
        targetId: session.permissionTarget, codes }) === true;
    } catch { return false; }
  }

  function probe(session, pinTarget = false) {
    if (!session.gameInput || !broker) {
      session.permission = null;
      session.permissionTarget = null;
      return;
    }
    let result;
    const targetId = pinTarget ? session.permissionTarget : undefined;
    try { result = broker.preflight({ purpose: 'recording', sessionId: session.sessionId, targetId }); } catch {
      /* 权限未确认 */
    }
    const status = ['compatible', 'needsElevation', 'unknown', 'unsupported'].includes(result?.status)
      ? result.status : 'unknown';
    const targetChanged = pinTarget && targetId != null &&
      (result?.reason === 'target-changed' || (result?.targetId != null && result.targetId !== targetId));
    session.permission = { status: targetChanged ? 'unknown' : status,
      canAuthorize: !targetChanged && status === 'needsElevation' && result?.targetId != null && result.canAuthorize === true };
    if (session.permission.status === 'needsElevation' && !session.permission.canAuthorize) {
      const notice = helperNotice(result?.helperReason);
      if (notice) session.permission.helperNotice = notice;
    }
    session.permissionReason = targetChanged ? 'target-changed' : '';
    session.permissionTarget = result?.targetId ?? null;
    if (session.authorized && (session.permission.status !== 'needsElevation' || !approvalValid(session))) {
      releaseAuthorization(session, approvalRenewal);
    }
  }

  function releaseAuthorization(session, reason = '') {
    if (!session) return;
    session.authorization?.abort();
    session.authorization = null;
    session.authorized = false;
    session.authorizedTarget = null;
    session.approvedCodes = null;
    session.authorizationIssue = reason;
    if (session.gameInput) broker?.release?.({ purpose: 'recording', sessionId: session.sessionId });
  }

  function permissionError(session) {
    const permission = session.permission;
    if (permission?.status === 'unknown') {
      return session.permissionReason === 'target-changed' ? '鸣潮进程在倒计时期间已变化，请重新确认后开始录制' :
        '无法确认鸣潮进程权限，请确认游戏已启动并复查，或返回选择普通监听';
    }
    if (permission?.status === 'unsupported') return '当前系统不支持鸣潮兼容录制';
    if (permission?.status === 'needsElevation') {
      if (approvalValid(session)) return '';
      if (permission.canAuthorize && session.authorizationIssue) return session.authorizationIssue;
      return permission.canAuthorize ? '游戏权限高于录制程序，授权后 Windows 可能请求管理员同意' :
        (permission.helperNotice || '游戏权限高于录制程序；当前版本没有可用的受信任录制辅助程序。请保存工作，完全退出 WWAxis 后从可信位置重新启动，并按 Windows 提示授权。');
    }
    return '';
  }

  function startGameInput(session) {
    const fail = () => {
      if (getCurrent() !== session || getPhase() !== 'recording') return;
      Recorder.resetKeyboard();
      session.gameInputFailed = true;
      if (!['backendError', 'disconnected'].includes(session.capture?.state)) {
        session.capture = { state: 'backendError' };
      }
      session.listening = false;
      publish(); // 保留已有步骤，用户仍可手动停止或取消
    };
    try {
      session.gameInputFailed = false;
      const start = broker ? options => broker.start(options) : GameInput.start;
      session.capture = { state: broker ? 'starting' : 'waitingFocus' };
      const stop = start({
        purpose: 'recording',
        sessionId: session.sessionId,
        targetId: session.permissionTarget,
        onState: status => {
          if (getCurrent() !== session || getPhase() !== 'recording') return;
          const state = status?.state;
          if (!['starting', 'ready', 'waitingFocus', 'backendError', 'disconnected', 'noEvents'].includes(state)) return;
          session.capture = { state };
          if (state === 'backendError' || state === 'disconnected') fail();
          else publish();
        },
        codes: Recorder.recordingBindings(),
        stats: getDiagnostics().raw,
        win: Windows.getOverlayWindow?.(),
        reader: recordOptions?.gameReader,
        onEvent: event => {
          if (getCurrent() !== session || getPhase() !== 'recording' || session.gameInputFailed || !event) return;
          if (event.type?.endsWith('down')) getDiagnostics().boundDown++;
          onMonitorEvent(session, event, false);
        },
        onFocus: (active, method) => {
          if (getCurrent() !== session || getPhase() !== 'recording') return;
          session.gameMethod = method;
          session.gameFocused = active;
          session.focusedAt = active ? Date.now() : 0;
          if (!active) {
            Recorder.resetKeyboard();
            clearSuppressedMouse();
          }
          publish();
        },
        onError: fail
      });
      if (typeof stop !== 'function') return false;
      if (getCurrent() !== session || getPhase() !== 'recording') { stop(); return false; }
      session.stopGameInput = stop;
      return true;
    } catch {
      return false;
    }
  }

  function register(ipcMain) {
    ipcMain.handle('record:probe', (event, sessionId) => {
      if (!trustedFrame(event, Windows.getOverlayWindow?.())) return { ok: false };
      const session = getCurrent();
      if (!session || getPhase() !== 'preparing' || sessionId !== session.sessionId || session.authorization ||
          !session.gameInput || !broker) return { ok: false };
      probe(session);
      session.error = permissionError(session);
      return { ok: true, status: publish(), sessionId };
    });
  
    ipcMain.handle('record:authorize', async (event, sessionId) => {
      if (!trustedFrame(event, Windows.getOverlayWindow?.())) return { ok: false };
      const session = getCurrent();
      if (!session || getPhase() !== 'preparing' || sessionId !== session.sessionId || session.authorization ||
          session.authorized || !session.gameInput || !broker) return { ok: false };
      probe(session);
      if (!session.permission?.canAuthorize || session.permissionTarget === null) {
        session.error = permissionError(session) || '无法确认鸣潮进程权限，请重试';
        return { ok: false, status: publish(), sessionId };
      }
      const target = session.permissionTarget;
      const pending = new AbortController();
      session.authorization = pending;
      session.error = '';
      session.authorizationIssue = '';
      const codes = previewBindings();
      const onExpired = () => {
        if (getCurrent() !== session || !['preparing', 'countdown'].includes(getPhase()) ||
            session.approvedCodes !== codes || !session.authorized) return;
        releaseAuthorization(session, approvalRenewal);
        session.error = approvalRenewal;
        publish();
      };
      publish();
      let result;
      try {
        result = await broker.authorize({ purpose: 'recording', sessionId, targetId: target, codes, onExpired, signal: pending.signal });
      } catch { /* 下面统一处理失败 */ }
      if (getCurrent() !== session || getPhase() !== 'preparing' || session.authorization !== pending) return { ok: false };
      session.authorization = null;
      if (result?.status === 'ready') {
        probe(session);
        if (session.permissionTarget === target) {
          session.authorized = true;
          session.authorizedTarget = target;
          session.approvedCodes = codes;
          if (approvalValid(session)) return { ok: true, status: publish(), sessionId };
          releaseAuthorization(session, approvalRenewal);
          session.error = approvalRenewal;
          return { ok: false, status: publish(), sessionId };
        }
      }
      releaseAuthorization(session);
      session.error = result?.status === 'denied' ? '已取消系统授权，未开始录制' :
        '录制辅助程序未就绪，未开始录制';
      return { ok: false, status: publish(), sessionId };
    });
  }

  function sessionCommand(handler, overlayOnly = false) {
    return (event, sessionId, ...args) => {
      const current = getCurrent();
      const overlay = trustedFrame(event, Windows.getOverlayWindow?.());
      if ((!overlay && (overlayOnly || !trustedFrame(event, Windows.getMainWindow?.()))) ||
          !current || sessionId !== current.sessionId) {
        return { ok: false, error: '录制会话无效或已结束' };
      }
      return handler(...args);
    };
  }

  return { sessionCommand, recordPreference, probe, releaseAuthorization, permissionError, startGameInput, register,
    selectable: input => defaultCompatibility && input.source !== 'gamepad' };
}

module.exports = { createRecordPermission, trustedFrame };