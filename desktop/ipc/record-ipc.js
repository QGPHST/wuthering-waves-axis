/* ============================================================
 * IPC 分组 · 操作录制
 *
 *   record:start   打开悬浮窗 + 启动只读监听，开始记录玩家操作
 *   record:stop    停止并生成步骤（推给主窗口 record:done）
 *   record:cancel  放弃本次记录
 *   record:status  当前录制快照
 *
 * 记录期间复用 input-monitor 的只读钩子，不与播放状态机同时运行；
 * 录制时悬浮窗切到锁定态（鼠标穿透），录制面板悬停时才临时接管点击。
 * ============================================================ */

const GamepadRecording = require('../gamepad-recording');
const Model = require('../../js/gamepad-settings-model');
const Recorder = require('../recorder');

// 模块级入口: 供悬浮窗 IPC 在切轴 / 隐藏时主动中止录制并恢复悬浮窗原状态
let activeAbort = null;

module.exports = function registerRecordIpc(ctx) {
  const {
    ipcMain, Settings, Windows, InputMonitor, runtime, sendToOverlay
  } = ctx;

  let overlayWasVisible = false;
  let editingBefore = false;
  let compactBefore = false;

  function sendState(snapshot) {
    ctx.pad?.sync(snapshot.recording);
    sendToOverlay('record:state', snapshot);
  }

  function sendDone(result) {
    const win = typeof Windows.getMainWindow === 'function' ? Windows.getMainWindow() : null;
    if (win && !win.isDestroyed() && !win.webContents.isLoading()) {
      win.webContents.send('record:done', result);
    }
  }

  function focusMain() {
    const win = typeof Windows.getMainWindow === 'function' ? Windows.getMainWindow() : null;
    if (!win || win.isDestroyed()) return;
    if (win.isMinimized()) win.restore();
    win.show();
    win.focus();
  }

  function stopMonitor() {
    if (InputMonitor.status().running) InputMonitor.stop();
  }

  // 结束 / 取消后恢复悬浮窗原状态：原来没开就收起，原来开着就还原编辑态
  function restoreOverlay() {
    if (overlayWasVisible) {
      if (compactBefore && typeof Windows.setCompact === 'function') Windows.setCompact(true);
      Windows.setEditing(editingBefore);
    }
    else Windows.hideOverlay();
    overlayWasVisible = false;
    compactBefore = false;
  }

  function cleanup() {
    GamepadRecording.disarm();
    stopMonitor();
    restoreOverlay();
  }

  function abortSession() {
    if (!Recorder.status().recording) return false;
    Recorder.cancel();
    cleanup();
    sendState(Recorder.status());
    return true;
  }
  activeAbort = abortSession;

  ipcMain.handle('record:start', (_event, payload) => {
    if (Recorder.status().recording) return { ok: false, error: '已经在记录中' };
    const saved = Settings.get();
    const gp = Model.normalize(saved.inputFollow?.gamepad);
    const canListen = InputMonitor.available();
    if (!canListen && (!ctx.pad || gp.source === 'keyboard')) {
      return { ok: false, error: '原生键鼠监听不可用（未安装 uiohook-napi），无法记录操作' };
    }

    ctx.pad?.stopTest();
    // 播放中不允许同时录制：先停状态机，再接管只读钩子
    if (runtime && (runtime.state === 'running' || runtime.state === 'armed')) runtime.stop();
    stopMonitor();

    const data = payload && typeof payload === 'object' ? payload : {};
    const status = Windows.getStatus();
    overlayWasVisible = !!(status && status.visible);
    editingBefore = !!(status && status.editing);
    compactBefore = !!(status && status.compact);

    // 悬浮窗用于显示录制状态；录制时锁定，避免误拖动
    Windows.showOverlay(Windows.getCurrentAxis());
    Windows.setEditing(false);

    const started = Recorder.start({
      team: data.team,
      now: () => performance.now(),
      displayStart: Date.now(),
      duplicateKeyboard: id => ctx.pad?.duplicateKeyboard?.(id),
      gamepadHeavyShared: Model.getBinding(gp.bindings, 'normal') === Model.getBinding(gp.bindings, 'heavy'),
      keymap: saved.keymap,
      startSlot: data.startSlot,
      heavyHoldMs: (saved.play || {}).heavyHoldMs,
      onState: sendState,
      onDone: result => {
        cleanup();
        focusMain();
        sendDone(result);
      }
    });

    if (!started.ok) {
      cleanup();
      return started;
    }

    const pad = ctx.pad?.status();
    const padOnly = pad?.source === 'gamepad';
    if (padOnly && !pad.active) {
      Recorder.cancel();
      cleanup();
      return { ok: false, error: '手柄不可用，请重新检测或切换到键鼠' };
    }
    if (pad?.active) GamepadRecording.arm({ sessionId: started.sessionId });
    const listening = canListen && InputMonitor.start(event => {
      if (padOnly && event.code !== Recorder.STOP_KEY) return;
      // 鼠标悬停在悬浮窗控制区（停止 / 取消等）时，这次点击属于操作悬浮窗，
      // 不应写进录制轴；其余按键与鼠标照常记录
      if (event.type === 'mousedown' || event.type === 'mouseup') {
        const status = Windows.getStatus();
        if (status && status.interactive) return;
      }
      Recorder.feed(event);
    });
    if (!listening && !pad?.active) {
      Recorder.cancel();
      cleanup();
      return { ok: false, error: '全局键鼠监听启动失败，请检查系统权限后重试' };
    }

    sendState(Recorder.status());
    // 悬浮窗新建时可能还在加载, 延迟再推一次保证录制面板一定出现
    setTimeout(() => {
      if (Recorder.getSessionId() === started.sessionId) sendState(Recorder.status());
    }, 600);
    return { ok: true, status: Recorder.status() };
  });

  ipcMain.handle('record:stop', () => {
    return Recorder.stop('manual');
  });

  ipcMain.handle('record:cancel', () => {
    const result = Recorder.cancel();
    if (result.ok) {
      cleanup();
      sendState(Recorder.status());
    }
    return result;
  });

  ipcMain.handle('record:status', () => Recorder.status());
};

module.exports.abortSession = function abortSession() {
  return typeof activeAbort === 'function' ? activeAbort() : false;
};
