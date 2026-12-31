/* ============================================================
 * IPC 分组 · 操作录制
 *
 * 录制生命周期（主进程持有唯一权威状态）:
 *   idle → preparing → countdown → recording → stopping → idle
 *   任意允许阶段均可安全取消 / 异常清理。
 *
 *   record:prepare      主窗口创建准备会话并打开可调整的悬浮窗
 *   record:select-slot  准备阶段选择起始号位（0 = 等待首次切人）
 *   record:start        悬浮窗点击「开始录制」，进入 3-2-1 倒计时后正式录制
 *   record:stop         停止并生成步骤（推给主窗口 record:done）
 *   record:cancel       放弃本次录制（不覆盖原轴）
 *   record:status       当前录制快照
 *
 * 键鼠输入二选一：默认只读钩子，或仅鸣潮前台的绑定键状态。只在 recording 阶段启动。
 * 录制时悬浮窗锁定穿透，只有停止 / 取消按钮悬停时临时接管鼠标；
 * 被过滤的只有成对的悬浮窗点击，不会吞掉游戏内已按下的鼠标释放。
 * ============================================================ */

'use strict';

const GamepadRecording = require('../gamepad-recording');
const Model = require('../../js/gamepad-settings-model');
const Recorder = require('../recorder');
const { createRecordPermission, trustedFrame } = require('../record-permission');
const {
  normalizeTeam, sameTeam, resolveSlot, newDiagnostics, createSnapshotReader, createRecordDelivery
} = require('../record-state');

const DEFAULT_COUNTDOWN_MS = 3000;

let activeAbort = null;
let activeBusy = null;
let activeStatus = null;

module.exports = function registerRecordIpc(ctx) {
  const {
    ipcMain, Settings, Windows, InputMonitor, runtime, sendToOverlay
  } = ctx;

  const broker = ctx.captureBroker;
  const recovery = ctx.recordRecovery;
  const { sendToMain, focusMain } = createRecordDelivery(ctx, trustedFrame);

  const rawCountdown = ctx.recordOptions && Number.isFinite(ctx.recordOptions.countdownMs)
    ? ctx.recordOptions.countdownMs
    : ctx.recordCountdownMs;
  const countdownMs = Number.isFinite(rawCountdown) ? Math.max(0, rawCountdown) : DEFAULT_COUNTDOWN_MS;
  const setT = typeof ctx.setTimeoutFn === 'function' ? ctx.setTimeoutFn : setTimeout;
  const clearT = typeof ctx.clearTimeoutFn === 'function' ? ctx.clearTimeoutFn : clearTimeout;

  let phase = 'idle';
  let current = null;
  let serial = 0;
  let diagnostics = newDiagnostics();
  const suppressedMouse = new Set();

  function isActive() {
    return !!current && phase !== 'idle';
  }

  function readInputConfig() {
    const saved = Settings.get() || {};
    const gp = Model.normalize(saved.inputFollow && saved.inputFollow.gamepad);
    const source = ['keyboard', 'gamepad', 'auto', 'mixed'].includes(gp.source) ? gp.source : 'keyboard';
    const canListen = typeof InputMonitor.available === 'function' && !!InputMonitor.available();
    return {
      saved,
      gp,
      source,
      canListen,
      usable: canListen || (source !== 'keyboard' && !!ctx.pad)
    };
  }

  const permission = createRecordPermission({ broker, Windows, recordOptions: ctx.recordOptions,
    getCurrent: () => current, getPhase: () => phase, getDiagnostics: () => diagnostics, readInputConfig,
    publish, onMonitorEvent, clearSuppressedMouse: () => suppressedMouse.clear() });
  const { sessionCommand, recordPreference, probe, releaseAuthorization, permissionError, startGameInput } = permission;
  const snapshot = createSnapshotReader({
    getCurrent: () => current,
    getPhase: () => phase,
    getDiagnostics: () => diagnostics
  });

  function publish() {
    const snap = snapshot();
    if (ctx.pad && typeof ctx.pad.sync === 'function') {
      ctx.pad.sync(snap.phase === 'recording' && !!snap.recording);
    }
    sendToOverlay('record:state', snap);
    sendToMain('record:state', snap);
    return snap;
  }

  function stopMonitor() {
    if (current && current.stopGameInput) {
      current.stopGameInput();
      current.stopGameInput = null;
      current.gameFocused = false;
    }
    if (typeof InputMonitor.status === 'function' && InputMonitor.status().running) InputMonitor.stop();
  }

  function clearSessionTimer(session) {
    if (!session || session.timer == null) return;
    clearT(session.timer);
    session.timer = null;
  }

  function cleanupOverlay(session) {
    if (typeof Windows.flushOverlayBounds === 'function') Windows.flushOverlayBounds();
    if (typeof Windows.setInteractive === 'function') Windows.setInteractive(false);
    if (session.overlayWasVisible) {
      if (session.compactBefore && typeof Windows.setCompact === 'function') Windows.setCompact(true);
      Windows.setEditing(session.editingBefore);
    } else {
      Windows.setEditing(false);
      Windows.hideOverlay();
    }
  }

  function failPreparing(session, error, skipMonitor = false) {
    if (current !== session) return false;
    phase = 'preparing';
    if (Recorder.status().recording) {
      try { Recorder.cancel(); } catch (err) { /* 清理异常不阻断恢复 */ }
    }
    GamepadRecording.disarm();
    if (!skipMonitor) stopMonitor();
    releaseAuthorization(session);
    suppressedMouse.clear();
    clearSessionTimer(session);
    session.countdown = 0;
    session.countdownRemainingMs = 0;
    session.countdownEndsAt = 0;
    session.error = error || '无法开始录制';
    if (typeof Windows.setInteractive === 'function') Windows.setInteractive(false);
    Windows.setEditing(true);
    publish();
    return false;
  }

  function handleRecorderDone(session, result) {
    if (current !== session) return;
    const completed = { ...result, sessionId: session.sessionId };
    const delivery = recovery && result.steps?.length
      ? recovery.capture(completed, session.recoveryTarget) : completed;
    clearSessionTimer(session);
    GamepadRecording.disarm();
    stopMonitor();
    releaseAuthorization(session);
    suppressedMouse.clear();
    phase = 'stopping';
    session.finalResult = result;
    publish();
    cleanupOverlay(session);
    // 先推送完成结果（携带 sessionId）再广播 idle，主窗口可先核对目标文档再清理录制目标。
    sendToMain('record:done', delivery);
    current = null;
    phase = 'idle';
    publish();
    focusMain();
  }

  function resetStaleInteractive() {
    if (typeof Windows.setInteractive === 'function') Windows.setInteractive(false);
    diagnostics.staleInteractiveReset += 1;
    return false;
  }

  function overlayInteractiveAtCursor() {
    const status = typeof Windows.getStatus === 'function' ? Windows.getStatus() : null;
    if (!status || !status.interactive) return false;
    const win = typeof Windows.getOverlayWindow === 'function' ? Windows.getOverlayWindow() : null;
    // Electron BrowserWindow.isDestroyed 是方法；缺失 / 不是函数或已销毁时不能信任残留交互态。
    const destroyed = !win || typeof win.isDestroyed !== 'function' || !!win.isDestroyed();
    if (destroyed || typeof win.getBounds !== 'function') return resetStaleInteractive();
    const point = typeof ctx.getCursorPoint === 'function' ? ctx.getCursorPoint() : null;
    if (!point || !Number.isFinite(point.x) || !Number.isFinite(point.y)) {
      return resetStaleInteractive();
    }
    diagnostics.windowBoundsChecks += 1;
    const b = win.getBounds();
    if (!b || !Number.isFinite(b.x) || !Number.isFinite(b.y) ||
        !Number.isFinite(b.width) || !Number.isFinite(b.height)) {
      return resetStaleInteractive();
    }
    const inside = point.x >= b.x && point.x <= b.x + b.width &&
      point.y >= b.y && point.y <= b.y + b.height;
    if (!inside) return resetStaleInteractive();
    return true;
  }

  function onMonitorEvent(session, event, padOnly) {
    if (current !== session || phase !== 'recording') {
      diagnostics.droppedStaleSession += 1;
      return;
    }
    if (!event || typeof event !== 'object') return;
    diagnostics.received += 1;
    if (padOnly && event.code !== Recorder.STOP_KEY) {
      diagnostics.droppedPadOnly += 1;
      return;
    }
    if (event.type === 'mousedown' || event.type === 'mouseup') {
      const overlayHit = overlayInteractiveAtCursor();
      if (event.type === 'mousedown') {
        if (overlayHit) {
          suppressedMouse.add(event.code);
          diagnostics.mouseDownSuppressed += 1;
          diagnostics.suppressedOverlayClick += 1;
          return;
        }
      } else if (suppressedMouse.has(event.code)) {
        suppressedMouse.delete(event.code);
        diagnostics.mouseUpSuppressed += 1;
        diagnostics.suppressedOverlayClick += 1;
        return;
      } else if (overlayHit) {
        // 按下发生在游戏内（已记录），即使释放时悬停到悬浮窗也必须补发，
        // 否则待确认的普攻长按无法正确判定重击。
        diagnostics.mouseUpPassedAfterRecorded += 1;
      }
    }
    diagnostics.fed += 1;
    Recorder.feed(event);
  }

  function scheduleCountdownTick(session) {
    if (phase !== 'countdown' || current !== session) return;
    if (session.countdownRemainingMs <= 0) {
      beginRecording(session);
      return;
    }
    const display = Math.max(1, Math.ceil(session.countdownRemainingMs / 1000));
    if (display !== session.countdown) {
      session.countdown = display;
      publish();
    }
    const delay = Math.min(session.countdownRemainingMs, 1000);
    session.timer = setT(() => {
      session.timer = null;
      if (phase !== 'countdown' || current !== session) return;
      session.countdownRemainingMs = Math.max(0, session.countdownRemainingMs - delay);
      scheduleCountdownTick(session);
    }, delay);
  }

  function beginRecording(session) {
    if (current !== session) return false;
    session.timer = null;
    if (session.gameInput && broker) {
      probe(session, true);
      const error = permissionError(session);
      if (error) return failPreparing(session, error);
    }
    const input = readInputConfig();
    if (ctx.pad && typeof ctx.pad.stopTest === 'function') ctx.pad.stopTest();
    stopMonitor();
    const keyboardOnly = !session.gameInput && session.inputSource === 'keyboard';
    if (keyboardOnly && (!input.canListen || !InputMonitor.start(event => onMonitorEvent(session, event, false)))) {
      return failPreparing(session, InputMonitor.recordingError?.() || '原生键鼠监听不可用（未安装 uiohook-napi），无法记录操作', true);
    }
    suppressedMouse.clear();
    phase = 'recording';
    const started = Recorder.start({
      team: session.team,
      now: typeof ctx.recordNow === 'function' ? ctx.recordNow : () => performance.now(),
      displayStart: Date.now(),
      duplicateKeyboard: id => ctx.pad?.duplicateKeyboard?.(id),
      gamepadHeavyShared: Model.getBinding(input.gp.bindings, 'normal') ===
        Model.getBinding(input.gp.bindings, 'heavy'),
      keymap: input.saved.keymap,
      startSlot: session.startSlot,
      heavyHoldMs: (input.saved.play || {}).heavyHoldMs,
      onState: recStatus => {
        if (current !== session || phase !== 'recording') return;
        if (recStatus && recStatus.recording) publish();
      },
      onDone: result => {
        if (current === session) handleRecorderDone(session, result);
      }
    });
    if (!started || started.ok !== true) {
      return failPreparing(session, (started && started.error) || '无法开始录制');
    }
    const pad = ctx.pad && typeof ctx.pad.status === 'function' ? ctx.pad.status() : null;
    const padOnly = !!(pad && pad.source === 'gamepad');
    if (session.gameInput && (padOnly || input.source === 'gamepad')) {
      return failPreparing(session, '请先将输入设备从手柄切换为键鼠、自动或混合');
    }
    if (padOnly && !pad.active) {
      return failPreparing(session, '手柄不可用，请重新检测或切换到键鼠');
    }
    if (pad && pad.active) GamepadRecording.arm({ sessionId: started.sessionId });
    const listening = session.gameInput ? startGameInput(session) :
      keyboardOnly || (input.canListen && InputMonitor.start(event => onMonitorEvent(session, event, padOnly)));
    if (session.gameInput && !listening) return failPreparing(session, '鸣潮兼容录制不可用，请取消后改用默认监听');
    if (!listening && !(pad && pad.active)) {
      return failPreparing(session, InputMonitor.recordingError?.() || (input.canListen
        ? '全局键鼠监听启动失败，请检查系统权限后重试'
        : '原生键鼠监听不可用（未安装 uiohook-napi），无法记录操作'));
    }
    session.listening = listening && !session.gameInputFailed;
    session.padActive = !!(pad && pad.active);
    session.startedAt = Date.now();
    publish();
    return true;
  }

  function beginCountdown(session) {
    if (phase !== 'preparing' || current !== session) return false;
    const input = readInputConfig();
    if (!session.gameInput && session.inputSource === 'keyboard' && (!input.canListen || InputMonitor.prepareStart?.() === false)) {
      session.error = InputMonitor.recordingError?.() || '原生键鼠监听不可用（未安装 uiohook-napi），无法记录操作';
      publish();
      return false;
    }
    if (typeof Windows.flushOverlayBounds === 'function') Windows.flushOverlayBounds();
    if (typeof Windows.setInteractive === 'function') Windows.setInteractive(false);
    Windows.setEditing(false);
    session.error = '';
    if (countdownMs <= 0) return beginRecording(session);
    phase = 'countdown';
    session.countdownTotal = Math.max(1, Math.ceil(countdownMs / 1000));
    session.countdown = session.countdownTotal;
    session.countdownRemainingMs = countdownMs;
    session.countdownEndsAt = Date.now() + countdownMs;
    publish();
    scheduleCountdownTick(session);
    return true;
  }

  function cancelActive() {
    const session = current;
    if (!session || phase === 'idle') return { ok: false, error: '当前没有进行中的录制' };
    const previousPhase = phase;
    const sessionId = session.sessionId;
    clearSessionTimer(session);
    GamepadRecording.disarm();
    stopMonitor();
    releaseAuthorization(session);
    suppressedMouse.clear();
    phase = 'stopping';
    if (Recorder.status().recording) {
      try { Recorder.cancel(); } catch (err) { /* 忽略取消异常 */ }
    }
    cleanupOverlay(session);
    current = null;
    phase = 'idle';
    publish();
    return { ok: true, cancelled: true, previousPhase, sessionId };
  }

  function abortActive() {
    if (!isActive()) return false;
    cancelActive();
    return true;
  }

  ipcMain.handle('record:prepare', (event, payload) => {
    if (!trustedFrame(event, Windows.getMainWindow?.())) return { ok: false };
    if (payload?.sessionId !== undefined && payload.sessionId !== current?.sessionId) return { ok: false };
    const data = payload && typeof payload === 'object' ? payload : {};
    if (recovery?.busy()) return { ok: false, error: '请先处理上一次录制的恢复副本' };
    const team = normalizeTeam(data.team);
    if (!team.some(Boolean)) return { ok: false, error: '当前队伍是空的，请先选择角色' };
    const slotResult = resolveSlot(team, data.startSlot);
    if (!slotResult.ok) return { ok: false, error: slotResult.error };
    const input = readInputConfig();
    const saveGameInput = data.saveGameInput === true && trustedFrame(event, Windows.getMainWindow?.());
    const gameInput = typeof data.gameInput === 'boolean' ? data.gameInput : recordPreference(input);
    if (gameInput && input.source === 'gamepad') {
      return { ok: false, error: '请先将输入设备从手柄切换为键鼠、自动或混合' };
    }
    if (!gameInput && (!input.usable || (input.source === 'keyboard' && !isActive() && InputMonitor.prepareStart?.() === false))) {
      return { ok: false, error: InputMonitor.recordingError?.() || '原生键鼠监听不可用（未安装 uiohook-napi），无法记录操作' };
    }

    if (phase === 'countdown' || phase === 'recording' || phase === 'stopping') {
      return {
        ok: false, error: '录制已经在进行中',
        status: snapshot(), sessionId: current ? current.sessionId : 0
      };
    }

    let preservedFlags = null;
    if (phase === 'preparing' && current) {
      if (sameTeam(current.team, team)) {
        if (current.gameInput !== gameInput || current.inputSource !== input.source) releaseAuthorization(current);
        current.startSlot = slotResult.slot;
        current.error = '';
        current.inputSource = input.source;
        current.gameInput = gameInput;
        probe(current);
        if (current.authorized && current.authorizedTarget !== current.permissionTarget) releaseAuthorization(current);
        current.inputAvailable = gameInput || input.canListen || input.source !== 'keyboard';
        Windows.showOverlay(Windows.getCurrentAxis());
        Windows.setEditing(true);
        if (typeof Windows.setInteractive === 'function') Windows.setInteractive(false);
        publish();
        if (saveGameInput && input.source !== 'gamepad' &&
            typeof data.gameInput === 'boolean') Settings.patch?.({ record: { gameInput } });
        return { ok: true, reused: true, status: snapshot(), sessionId: current.sessionId };
      }
      clearSessionTimer(current);
      releaseAuthorization(current);
      preservedFlags = {
        overlayWasVisible: current.overlayWasVisible,
        editingBefore: current.editingBefore,
        compactBefore: current.compactBefore
      };
      current = null;
      phase = 'idle';
    } else {
      if (ctx.pad && typeof ctx.pad.stopTest === 'function') ctx.pad.stopTest();
      if (runtime && runtime.state && runtime.state !== 'idle' && typeof runtime.stop === 'function') {
        runtime.stop();
      }
      stopMonitor();
      const status = typeof Windows.getStatus === 'function' ? Windows.getStatus() : {};
      preservedFlags = {
        overlayWasVisible: !!(status && status.visible),
        editingBefore: !!(status && status.editing),
        compactBefore: !!(status && status.compact)
      };
    }

    Windows.showOverlay(Windows.getCurrentAxis());
    Windows.setEditing(true);
    if (typeof Windows.setInteractive === 'function') Windows.setInteractive(false);
    diagnostics = newDiagnostics();
    suppressedMouse.clear();
    current = {
      sessionId: ++serial,
      recoveryTarget: data.target && typeof data.target.token === 'string' &&
        data.target.token.length <= 100 && Number.isSafeInteger(data.target.documentId) &&
        Number.isSafeInteger(data.target.revision) ? {
          token: data.target.token, documentId: data.target.documentId, revision: data.target.revision
        } : null,
      team,
      startSlot: slotResult.slot,
      inputSource: input.source,
      gameInput,
      inputAvailable: gameInput || input.canListen || input.source !== 'keyboard',
      error: '',
      overlayWasVisible: preservedFlags.overlayWasVisible,
      editingBefore: preservedFlags.editingBefore,
      compactBefore: preservedFlags.compactBefore,
      timer: null,
      countdown: 0,
      countdownTotal: 0,
      countdownRemainingMs: 0,
      countdownEndsAt: 0,
      listening: false,
      padActive: false,
      startedAt: 0,
      finalResult: null
    };
    phase = 'preparing';
    probe(current);
    if (saveGameInput && input.source !== 'gamepad' &&
        typeof data.gameInput === 'boolean') Settings.patch?.({ record: { gameInput } });
    publish();
    return { ok: true, status: snapshot(), sessionId: current.sessionId };
  });

  ipcMain.handle('record:select-slot', sessionCommand((value) => {
    if (phase !== 'preparing' || !current) {
      return { ok: false, error: '当前不在录制准备阶段' };
    }
    const slot = Number(value);
    if (!Number.isInteger(slot) || slot < 0 || slot > 3) {
      return { ok: false, error: '起始角色无效' };
    }
    if (slot > 0 && !current.team[slot - 1]) {
      return { ok: false, error: `第 ${slot} 号位没有角色` };
    }
    current.startSlot = slot;
    current.error = '';
    publish();
    return { ok: true, status: snapshot() };
  }, true));

  permission.register(ipcMain);

  ipcMain.handle('record:start', sessionCommand(() => {
    if (phase === 'preparing' && current) {
      const session = current;
      if (session.authorization) {
        return { ok: false, error: '正在等待系统授权', status: snapshot(), sessionId: session.sessionId };
      }
      probe(session);
      session.error = permissionError(session);
      if (session.error) return { ok: false, error: session.error, status: publish(), sessionId: session.sessionId };
      beginCountdown(session);
      if (phase === 'preparing' && current === session) {
        return { ok: false, error: session.error || '无法开始录制', status: snapshot(), sessionId: session.sessionId };
      }
      if (current !== session) {
        return { ok: false, error: '录制会话已结束', status: snapshot(), sessionId: session.sessionId };
      }
      return { ok: true, status: snapshot(), sessionId: session.sessionId };
    }
    if (phase === 'countdown' || phase === 'recording' || phase === 'stopping') {
      return {
        ok: false, error: '录制已经进行中',
        status: snapshot(), sessionId: current ? current.sessionId : 0
      };
    }
    return { ok: false, error: '请先在主程序打开录制悬浮窗' };
  }));

  ipcMain.handle('record:stop', sessionCommand(() => {
    if (!current || phase !== 'recording') {
      const error = phase === 'preparing'
        ? '尚未开始录制'
        : (phase === 'countdown' ? '倒计时中尚未开始录制' : '当前没有在记录');
      return { ok: false, error };
    }
    return Recorder.stop('manual');
  }));

  ipcMain.handle('record:cancel', sessionCommand(() => {
    if (!isActive()) {
      if (Recorder.status().recording) Recorder.cancel();
      return { ok: false, error: '当前没有进行中的录制' };
    }
    return cancelActive();
  }));

  ipcMain.handle('record:status', () => {
    const input = readInputConfig();
    return { ...snapshot(), gameInputDefault: recordPreference(input),
      gameInputSelectable: permission.selectable(input) };
  });

  if (typeof Windows.setOverlayClosedHook === 'function') {
    Windows.setOverlayClosedHook(() => {
      if (isActive()) abortActive();
    });
  }

  activeAbort = abortActive;
  activeBusy = isActive;
  activeStatus = snapshot;
};

module.exports.abortSession = function abortSession() {
  return typeof activeAbort === 'function' ? activeAbort() : false;
};

module.exports.isActive = function isActive() {
  return typeof activeBusy === 'function' ? activeBusy() : false;
};

module.exports.getSnapshot = function getSnapshot() {
  return typeof activeStatus === 'function' ? activeStatus() : null;
};
