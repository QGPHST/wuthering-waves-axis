/* ============================================================
 * IPC 分组 · 悬浮窗
 *   显示 / 隐藏 / 编辑 / 缩放 / 紧凑 / 设置 / 轴列表与切换
 *   overlay:init 一次性下发设置、轴、运行时快照、语言、角色包
 * ============================================================ */

const CharacterPacks = require('../character-packs');
const Recorder = require('../recorder');
const RecordIpc = require('./record-ipc');

module.exports = function registerOverlayIpc(ctx) {
  const {
    ipcMain, Settings, Windows, runtime,
    sendToOverlay, inputFollowStatus
  } = ctx;

  // 录制期间（准备 / 倒计时 / 正式录制）关闭、隐藏、切轴 → 安全放弃本次录制
  function abortRecording() {
    if (typeof RecordIpc.abortSession === 'function' && RecordIpc.abortSession()) return;
    if (!Recorder.status().recording) return;
    Recorder.cancel();
    if (ctx.InputMonitor) ctx.InputMonitor.stop();
    sendToOverlay('record:state', Recorder.status());
  }

  ipcMain.handle('overlay:show', (_event, axis) => {
    const ok = Windows.showOverlay(axis);
    runtime.load(Windows.getCurrentAxis());
    return ok;
  });

  ipcMain.handle('overlay:hide', () => {
    abortRecording();
    runtime.stop();
    return Windows.hideOverlay();
  });

  ipcMain.handle('overlay:update-axis', (_event, axis) => {
    const prevState = runtime.state;
    const prevPhase = runtime.phase;
    const prevIndex = runtime.index;
    const ok = Windows.updateAxis(axis);
    if (!ok) return ok;

    runtime.load(Windows.getCurrentAxis());
    if (prevState === 'armed') {
      runtime.start();
    } else if (prevState === 'running' || prevState === 'paused') {
      // load() 会把状态重置为 idle；先定位到原步骤，再显式恢复运行/暂停
      const moved = runtime.jumpTo(prevPhase, prevIndex);
      if (moved) runtime.restorePlaybackState(prevState);
    }
    return ok;
  });

  ipcMain.handle('overlay:edit', () => Windows.editOverlay());
  ipcMain.handle('overlay:set-editing', (_event, value) => Windows.setEditing(value));
  ipcMain.handle('overlay:set-interactive', (_event, value) => Windows.setInteractive(!!value));
  ipcMain.handle('overlay:set-compact', (_event, value) => Windows.setCompact(!!value));
  ipcMain.handle('overlay:set-scale', (_event, value) => Windows.setOverlayScale(value));

  function closeOverlay() {
    abortRecording();
    runtime.stop();
    return Windows.closeOverlay();
  }
  ipcMain.handle('overlay:close', closeOverlay);

  ipcMain.handle('overlay:status', () => Windows.getStatus());

  ipcMain.handle('overlay:init', () => {
    const settings = Settings.get();
    return {
      settings,
      app: settings.app,
      language: (settings.app || {}).language || 'zh',
      iconStyle: (settings.app || {}).iconStyle === 'action' ? 'action' : 'game',
      packs: CharacterPacks.allData(),
      axis: Windows.getCurrentAxis(),
      editing: Windows.getStatus().editing,
      compact: Windows.getStatus().compact,
      runtime: runtime.snapshot(),
      follow: inputFollowStatus(),
      record: (typeof RecordIpc.getSnapshot === 'function' && RecordIpc.getSnapshot()) || Recorder.status()
    };
  });

  ipcMain.handle('overlay:get-settings', () => Settings.get().overlay);

  ipcMain.handle('overlay:save-settings', (_event, patch) => {
    const p = patch && typeof patch === 'object' ? patch : {};
    const next = {};
    const clamp = (value, min, max) => Math.min(Math.max(value, min), max);

    if (Number.isFinite(p.bgAlpha)) next.bgAlpha = clamp(p.bgAlpha, 0, 1);
    if (Number.isFinite(p.contentAlpha)) next.contentAlpha = clamp(p.contentAlpha, 0, 1);
    if (Number.isFinite(p.pointerAlpha)) next.pointerAlpha = clamp(p.pointerAlpha, 0, 1);
    if (Number.isFinite(p.pointerRatio)) next.pointerRatio = clamp(p.pointerRatio, 0.2, 0.4);
    if (Number.isFinite(p.scale)) next.scale = clamp(p.scale, 0.5, 1.5);
    // 窗口几何 / 多显示器位置: 备份恢复时一并接受, 下次打开悬浮窗生效
    if (Number.isFinite(p.x)) next.x = Math.round(clamp(p.x, -100000, 100000));
    if (Number.isFinite(p.y)) next.y = Math.round(clamp(p.y, -100000, 100000));
    if (Number.isFinite(p.width)) next.width = Math.round(clamp(p.width, 300, 4000));
    if (Number.isFinite(p.height)) next.height = Math.round(clamp(p.height, 28, 4000));
    if (Number.isFinite(p.displayId)) next.displayId = Math.floor(p.displayId);
    if (p.positions && typeof p.positions === 'object' && !Array.isArray(p.positions)) {
      const positions = {};
      Object.keys(p.positions).slice(0, 16).forEach(key => {
        const pos = p.positions[key];
        if (!pos || typeof pos !== 'object') return;
        if (!Number.isFinite(pos.x) || !Number.isFinite(pos.y)) return;
        positions[String(Number(key))] = {
          x: Math.round(clamp(pos.x, -100000, 100000)),
          y: Math.round(clamp(pos.y, -100000, 100000))
        };
      });
      next.positions = positions;
    }
    if (typeof p.animation === 'boolean') next.animation = p.animation;
    if (typeof p.showCharName === 'boolean') next.showCharName = p.showCharName;
    if (typeof p.fullscreenHint === 'boolean') next.fullscreenHint = p.fullscreenHint;
    if (p.layout === 'track' || p.layout === 'focus' || p.layout === 'mini') next.layout = p.layout;
    if (p.layoutsByWidth && typeof p.layoutsByWidth === 'object') {
      const map = {};
      Object.keys(p.layoutsByWidth).slice(0, 32).forEach(rawKey => {
        const key = Number(rawKey);
        const value = p.layoutsByWidth[rawKey];
        if (Number.isFinite(key) && key >= 300 && key <= 4000 &&
          ['track', 'focus', 'mini'].includes(value)) {
          map[String(Math.round(key))] = value;
        }
      });
      next.layoutsByWidth = map;
    }
    if (typeof p.sound === 'boolean') next.sound = p.sound;
    if (Number.isFinite(p.soundVolume)) next.soundVolume = clamp(p.soundVolume, 0, 1);
    // 玩家自定义外观: 由 settings.patch 深合并 + 校验, 这里原样透传
    if (p.appearance && typeof p.appearance === 'object') next.appearance = p.appearance;

    const saved = Settings.patch({ overlay: next }).overlay;
    const overlay = Windows.getOverlayWindow();
    if (overlay && !overlay.isDestroyed()) {
      overlay.webContents.send('overlay:settings', saved);
    }
    return saved;
  });

  ipcMain.handle('overlay:reset-position', () => Windows.resetOverlayPosition());

  /* ---------- 悬浮窗内切换轴 ---------- */

  ipcMain.handle('overlay:list-axes', () => ctx.axisFiles.list());

  ipcMain.handle('overlay:switch-axis', (_event, fileName) => {
    abortRecording();
    const result = ctx.axisFiles.read(fileName);
    if (!result.ok) return result;

    const data = result.data;
    const startupSteps = Array.isArray(data.startupSteps) ? data.startupSteps : [];
    const loopSteps = Array.isArray(data.loopSteps)
      ? data.loopSteps
      : (Array.isArray(data.steps) ? data.steps : []);
    if (!startupSteps.length && !loopSteps.length) {
      return { ok: false, error: '这个轴是空的' };
    }

    runtime.stop();
    const ok = Windows.updateAxis({
      name: data.name || result.fileName.replace(/\.wwaxis$/i, ''),
      team: Array.isArray(data.team) ? data.team : [],
      startupSteps,
      loopSteps,
      loop: data.loop !== false,
      settings: data.settings && typeof data.settings === 'object' ? data.settings : {},
      targetLength: Number(data.targetLength) || 0,
      // v4: 条件 / 变量 / 循环轮数 / 锚点
      variables: data.variables,
      conditions: data.conditions,
      loopCount: data.loopCount
    });
    runtime.load(Windows.getCurrentAxis());
    if (ok) {
      const mainWin = Windows.getMainWindow();
      if (mainWin && !mainWin.isDestroyed() && !mainWin.webContents.isLoading()) {
        mainWin.webContents.send('overlay:axis-switched', {
          axis: Windows.getCurrentAxis(),
          fileName: result.fileName
        });
      }
    }
    return { ok, axis: Windows.getCurrentAxis(), fileName: result.fileName };
  });
  return closeOverlay;
};
