/* ============================================================
 * IPC 分组 · 播放状态机 / 输入跟随 / 键位 / 播放行为
 * ============================================================ */

module.exports = function registerRuntimeIpc(ctx) {
  const {
    ipcMain, screen, Settings, Windows, TeamSlot, runtime,
    inputFollowStatus, handleRuntimeControl, applyInputFollow,
    saveMouseSwitch, currentMouseSwitch
  } = ctx;

  ipcMain.handle('gamepad:request', (event, action, value) => {
    const main = Windows.getMainWindow()?.webContents;
    if (!main || event.sender !== main || event.senderFrame !== main.mainFrame) throw new Error('仅允许主窗口设置手柄');
    switch (action) {
      case 'getState': return ctx.pad.rescan();
      case 'getDisplayState': return ctx.pad.displayState();
      case 'selectDevice': return ctx.pad.selectDevice(value);
      case 'save': return ctx.pad.save(value);
      case 'startTest': return ctx.pad.startTest();
      case 'stopTest': return ctx.pad.stopTest();
      case 'closePanel': return ctx.pad.closePanel();
      default: throw new Error('不支持的手柄操作');
    }
  });

  ipcMain.handle('runtime:control', (_event, action, value) => handleRuntimeControl(action, value));

  ipcMain.handle('runtime:status', () => Object.assign({}, runtime.snapshot(), {
    monitor: inputFollowStatus()
  }));

  ipcMain.handle('input-follow:get', () => inputFollowStatus());

  ipcMain.handle('input-follow:set', (_event, enabled) => {
    Settings.patch({ inputFollow: { enabled: !!enabled } });
    return applyInputFollow(!!enabled);
  });

  ipcMain.handle('input-follow:set-game-compatibility', (event, enabled) => {
    const main = Windows.getMainWindow()?.webContents;
    if (!main || event.sender !== main || event.senderFrame !== main.mainFrame) throw new Error('仅允许主窗口设置兼容跟练');
    if (typeof enabled !== 'boolean') throw new Error('无效的兼容跟练设置');
    Settings.patch({ inputFollow: { gameCompatibility: enabled } });
    return applyInputFollow(!!Settings.get().inputFollow.enabled);
  });

  ipcMain.handle('input-follow:set-mouse-switch', (_event, patch) => {
    saveMouseSwitch(patch);
    const status = inputFollowStatus();
    ctx.sendToOverlay('axis:monitor', status);
    return status;
  });

  ipcMain.handle('input-follow:test-mouse-switch', () => {
    const point = screen.getCursorScreenPoint();
    const display = screen.getDisplayNearestPoint(point);
    const slot = TeamSlot.detectTeamSlot(point, display.bounds, currentMouseSwitch());
    return {
      slot,
      x: Math.round(point.x),
      y: Math.round(point.y),
      displayId: String(display.id)
    };
  });

  ipcMain.handle('keymap:get', () => Settings.get().keymap);

  ipcMain.handle('keymap:set', (_event, patch) => {
    const merged = Object.assign({}, Settings.get().keymap,
      patch && typeof patch === 'object' ? patch : {});
    const saved = Settings.patch({ keymap: ctx.normalizeKeymap(merged) }).keymap;

    runtime.setKeymap(saved);
    Windows.refreshAxis();
    runtime.load(Windows.getCurrentAxis());
    return saved;
  });

  ipcMain.handle('play:get', () => Settings.get().play);

  ipcMain.handle('play:set', (_event, patch) => {
    const p = patch && typeof patch === 'object' ? patch : {};
    const next = {};
    const clamp = (value, min, max) => Math.min(Math.max(value, min), max);

    if (Number.isFinite(p.normalRepeatMs)) next.normalRepeatMs = clamp(Math.round(p.normalRepeatMs), 50, 2000);
    if (Number.isFinite(p.heavyHoldMs)) next.heavyHoldMs = clamp(p.heavyHoldMs, 0, 1500);
    if (Number.isFinite(p.timeoutSec)) {
      next.timeoutSec = p.timeoutSec === 0 ? 0 : clamp(p.timeoutSec, 3, 10);
    }
    if (typeof p.ignoreMismatch === 'boolean') next.ignoreMismatch = p.ignoreMismatch;
    if (typeof p.advanceOnMismatch === 'boolean') next.advanceOnMismatch = p.advanceOnMismatch;
    if (typeof p.loopCountdown === 'boolean') next.loopCountdown = p.loopCountdown;

    const saved = Settings.patch({ play: next }).play;
    runtime.configure(saved);
    return saved;
  });
};
