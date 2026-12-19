/* ============================================================
 * 鸣潮可视化排轴器 · 窗口管理
 *
 * 职责:
 *   1. 创建主窗口 (管理/编辑界面)
 *   2. 创建透明悬浮窗 (置顶/无边框, 打开时默认处于可调态)
 *   3. 编辑模式切换、位置/尺寸持久化、多显示器边界校正
 * ============================================================ */

const path = require('path');
const { BrowserWindow, screen } = require('electron');
const Settings = require('./settings');
const OverlayPosition = require('./overlay-position');
const { normalizeSteps } = require('./axis-runtime');

let mainWin = null;
let overlayWin = null;
let currentAxis = null;   // 补全后的轴（悬浮窗渲染 / 状态机使用）
let rawAxis = null;       // 原始轴（改键位时重新补全）
let editing = false;
let interactiveActive = false;
let port = 0;
let moveTimer = null;
// 悬浮窗显示 / 隐藏回调: 主进程据此只在可见时注册播放快捷键
let visibilityHook = null;

// 悬浮窗基准尺寸与等比缩放: 拉动边缘时保持宽高比, 避免内容被压扁
const OVERLAY_BASE_WIDTH = 980;
const OVERLAY_BASE_HEIGHT = 200;
const OVERLAY_ASPECT = OVERLAY_BASE_WIDTH / OVERLAY_BASE_HEIGHT;
const OVERLAY_MIN_WIDTH = 490;
// 缩小态: 只保留顶栏的高度
const OVERLAY_COMPACT_HEIGHT = 40;
// 悬浮窗隐藏 / 关闭后的空闲回收时间: 超时销毁隐藏窗口, 释放整个渲染进程
const OVERLAY_IDLE_RECYCLE_MS = (() => {
  const raw = Number(process.env.WW_OVERLAY_RECYCLE_MS);
  return Number.isFinite(raw) && raw > 0 ? raw : 30000;
})();

let overlayRecycleTimer = null;

function cancelOverlayRecycle() {
  if (overlayRecycleTimer) {
    clearTimeout(overlayRecycleTimer);
    overlayRecycleTimer = null;
  }
}

function scheduleOverlayRecycle() {
  cancelOverlayRecycle();
  if (!overlayWin || overlayWin.isDestroyed()) return;
  overlayRecycleTimer = setTimeout(() => {
    overlayRecycleTimer = null;
    if (!overlayWin || overlayWin.isDestroyed()) return;
    if (overlayWin.isVisible()) return;
    // 关闭事件会清空 overlayWin / 编辑态并通知主窗口
    overlayWin.destroy();
  }, OVERLAY_IDLE_RECYCLE_MS);
  if (overlayRecycleTimer.unref) overlayRecycleTimer.unref();
}

// 缩小态状态与恢复尺寸
let compact = false;
let compactRestore = null;

function sanitizeAxis(axis) {
  if (!axis || typeof axis !== 'object') return null;

  const team = Array.isArray(axis.team) ? axis.team.slice(0, 3).map(String) : [];
  const keymap = (Settings.get() || {}).keymap;
  const rawSettings = axis.settings && typeof axis.settings === 'object' ? axis.settings : {};

  // v3 双段; 旧数据只有 steps 时全部视为循环轴
  const startupRaw = Array.isArray(axis.startupSteps) ? axis.startupSteps : [];
  const loopRaw = Array.isArray(axis.loopSteps)
    ? axis.loopSteps
    : (Array.isArray(axis.steps) ? axis.steps : []);

  return {
    name: String(axis.name || '当前轴').slice(0, 60),
    team,
    // 补全 input / duration, 让悬浮窗键帽与状态机共用同一份数据
    startupSteps: normalizeSteps(startupRaw, team, keymap),
    loopSteps: normalizeSteps(loopRaw, team, keymap),
    // 轴级循环开关（旧数据默认 true）
    loop: axis.loop !== false,
    // v4: 变量 / 具名条件 / 循环轮数
    variables: axis.variables && typeof axis.variables === 'object' ? axis.variables : {},
    conditions: Array.isArray(axis.conditions) ? axis.conditions : [],
    loopCount: Number.isFinite(axis.loopCount) ? Math.min(Math.max(axis.loopCount, 0), 99) : 0,
    // 目标轴长（秒）: 悬浮窗状态条显示「已用 / 目标」, 0 = 按实际全长
    targetLength: Number.isFinite(axis.targetLength)
      ? Math.min(Math.max(axis.targetLength, 0), 120)
      : 0,
    // 轴级播放覆盖透传给状态机; null = 跟随全局设置
    settings: {
      timeoutSec: Number.isFinite(rawSettings.timeoutSec)
        ? Math.min(Math.max(rawSettings.timeoutSec, 0), 60)
        : null,
      ignoreMismatch: typeof rawSettings.ignoreMismatch === 'boolean'
        ? rawSettings.ignoreMismatch
        : null,
      advanceOnMismatch: typeof rawSettings.advanceOnMismatch === 'boolean'
        ? rawSettings.advanceOnMismatch
        : null,
      scale: Number.isFinite(rawSettings.scale)
        ? Math.min(Math.max(rawSettings.scale, 0.5), 1.5)
        : null,
      pointerRatio: Number.isFinite(rawSettings.pointerRatio)
        ? Math.min(Math.max(rawSettings.pointerRatio, 0.2), 0.4)
        : null
    }
  };
}

// 改键位后重新补全当前轴并推给悬浮窗（不改变编辑 / 锁定状态）
function refreshAxis() {
  if (!rawAxis) return false;

  currentAxis = sanitizeAxis(rawAxis);
  if (overlayWin && !overlayWin.isDestroyed() && !overlayWin.webContents.isLoading()) {
    overlayWin.webContents.send('overlay:axis', currentAxis);
  }
  return true;
}

function clampPosition(x, y, w, h) {
  const display = screen.getDisplayNearestPoint({ x, y });
  return OverlayPosition.clampToWorkArea(x, y, w, h, display.workArea) || { x, y };
}

function displayAt(x, y, w, h) {
  const center = { x: Math.round(x + w / 2), y: Math.round(y + h / 2) };
  return screen.getDisplayNearestPoint(center);
}

// 按显示器分别记忆位置, 同时保留最近一次的 x/y 兼容旧配置
function savePosition(x, y, w, h) {
  const display = displayAt(x, y, w, h);
  const id = String(display.id);
  const current = Settings.get().overlay || {};
  const positions = Object.assign({}, current.positions || {});
  const normalized = OverlayPosition.normalizePosition(x, y, display.workArea);

  positions[id] = Object.assign(
    { x: Math.round(x), y: Math.round(y) },
    normalized,
    { scaleFactor: display.scaleFactor }
  );
  Settings.patch({
    overlay: {
      x: Math.round(x),
      y: Math.round(y),
      width: Math.round(w),
      height: Math.round(h),
      // 宽度即整体缩放比例, 边缘拖动后同步回设置滑杆
      scale: Math.min(Math.max(Math.round(w / OVERLAY_BASE_WIDTH * 100) / 100, 0.5), 1.5),
      displayId: id,
      positions
    }
  });
}

// 分辨率 / DPI 变化或显示器增删后, 把悬浮窗拉回当前工作区
function clampOverlayToDisplays() {
  if (!overlayWin || overlayWin.isDestroyed()) return;

  const b = overlayWin.getBounds();
  const p = clampPosition(b.x, b.y, b.width, b.height);
  if (p.x !== b.x || p.y !== b.y) overlayWin.setPosition(p.x, p.y);
  savePosition(p.x, p.y, b.width, b.height);
}

function init(appPort) {
  port = appPort;

  screen.on('display-metrics-changed', clampOverlayToDisplays);
  screen.on('display-added', clampOverlayToDisplays);
  screen.on('display-removed', clampOverlayToDisplays);
}

// 注册悬浮窗可见性回调（主进程用于动态启停播放快捷键）
function setVisibilityHook(fn) {
  visibilityHook = typeof fn === 'function' ? fn : null;
}

// 渲染层不应跳转到外部页面 / 被 window.open 打开新窗口
function lockNavigation(win) {
  const allowedPrefix = `http://127.0.0.1:${port}/`;
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', (event, url) => {
    if (typeof url !== 'string' || !url.startsWith(allowedPrefix)) event.preventDefault();
  });
}

function createMainWindow() {
  const themeBg = (Settings.get().theme || {}).bg;
  mainWin = new BrowserWindow({
    width: 1180,
    height: 760,
    minWidth: 820,
    minHeight: 560,
    frame: false,
    thickFrame: true,
    autoHideMenuBar: true,
    backgroundColor: /^#[0-9a-f]{6}$/i.test(themeBg || '') ? themeBg : '#f2f5fb',
    title: '鸣潮可视化排轴器',
    webPreferences: {
      preload: path.join(__dirname, 'main-preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      // 本应用不需要拼写检查, 关闭以避免加载 Chromium 词典资源
      spellcheck: false
    }
  });
  lockNavigation(mainWin);

  // 自绘标题栏：把最大化状态同步给渲染层切换按钮图标
  const pushWindowState = () => {
    if (!mainWin || mainWin.isDestroyed()) return;
    mainWin.webContents.send('window:state', { maximized: mainWin.isMaximized() });
  };
  mainWin.on('maximize', pushWindowState);
  mainWin.on('unmaximize', pushWindowState);

  mainWin.loadURL(`http://127.0.0.1:${port}/`);
  mainWin.on('closed', () => {
    mainWin = null;
    // 关主窗口 = 退出应用: 一并关闭可能还隐藏着的悬浮窗,
    // 否则 window-all-closed 不触发, 进程会残留并占用单实例锁
    if (overlayWin && !overlayWin.isDestroyed()) overlayWin.close();
  });
  return mainWin;
}

function ensureOverlay() {
  cancelOverlayRecycle();
  if (overlayWin && !overlayWin.isDestroyed()) return overlayWin;

  const s = Settings.get().overlay;

  // 优先恢复到上次所在显示器; 显示器分辨率 / 缩放变化时按保存的比例恢复
  const displays = screen.getAllDisplays();
  let target = displays.find(d => s.displayId != null && String(d.id) === String(s.displayId));
  if (!target && Number.isFinite(s.x) && Number.isFinite(s.y)) {
    target = screen.getDisplayNearestPoint({ x: s.x, y: s.y });
  }
  if (!target) target = screen.getPrimaryDisplay();

  const workArea = target.workArea;
  // 宽度即整体缩放比例, 高度按 980:200 等比推导, 不超过当前工作区
  const savedScale = Math.min(Math.max(Number(s.scale) || 1, 0.5), 1.5);
  const scaleWidth = Math.round(OVERLAY_BASE_WIDTH * savedScale);
  const savedWidth = Number(s.width) || 0;
  // 旧版语义: width 是可摆放视口宽, scale 才是内容缩放; 两者对不上时按 scale 迁移,
  // 避免升级后整块面板被缩到窗口的 50% 而看不清
  const legacyWidth = savedWidth > 0 && Math.abs(savedWidth / OVERLAY_BASE_WIDTH - savedScale) > 0.05;
  const requestedWidth = legacyWidth ? scaleWidth : Math.max(OVERLAY_MIN_WIDTH, savedWidth || scaleWidth);
  const overlayWidth = Math.max(OVERLAY_MIN_WIDTH,
    Math.min(Math.round(requestedWidth), workArea.width,
      Math.round((workArea.height - 24) * OVERLAY_ASPECT)));
  const overlayHeight = Math.round(overlayWidth / OVERLAY_ASPECT);

  const remembered = (s.positions || {})[String(target.id)];
  const restored = OverlayPosition.resolvePosition(remembered, workArea, overlayWidth, overlayHeight);

  let startX;
  let startY;
  if (restored) {
    startX = restored.x;
    startY = restored.y;
  } else if (Number.isFinite(s.x) && Number.isFinite(s.y)) {
    const legacy = OverlayPosition.clampToWorkArea(s.x, s.y, overlayWidth, overlayHeight, workArea);
    startX = legacy ? legacy.x : s.x;
    startY = legacy ? legacy.y : s.y;
  } else {
    startX = Math.round(workArea.x + (workArea.width - overlayWidth) / 2);
    startY = workArea.y + 72;
  }

  const pos = clampPosition(startX, startY, overlayWidth, overlayHeight);

  overlayWin = new BrowserWindow({
    x: pos.x,
    y: pos.y,
    width: overlayWidth,
    height: overlayHeight,
    transparent: true,
    backgroundColor: '#00000000',
    frame: false,
    hasShadow: false,
    roundedCorners: false,
    skipTaskbar: true,
    alwaysOnTop: true,
    resizable: true,
    minWidth: OVERLAY_MIN_WIDTH,
    minHeight: Math.round(OVERLAY_MIN_WIDTH / OVERLAY_ASPECT),
    movable: true,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    // 打开即为可调态: 允许聚焦, 鼠标不穿透; 锁定后再切回 focusable:false + 穿透
    focusable: true,
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'overlay-preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: false
    }
  });
  lockNavigation(overlayWin);

  overlayWin.setAlwaysOnTop(true, 'screen-saver');
  // 拉动任意边缘时保持 980:200, 内容不会被压扁; 程序化 setSize 不受此限制
  overlayWin.setAspectRatio(OVERLAY_ASPECT);
  overlayWin.setIgnoreMouseEvents(false, { forward: true });
  interactiveActive = false;

  // 播放快捷键只在悬浮窗可见时注册, 隐藏 / 关闭后立刻注销, 避免占用其他程序的按键
  overlayWin.on('show', () => { if (visibilityHook) visibilityHook(true); });
  overlayWin.on('hide', () => { if (visibilityHook) visibilityHook(false); });

  overlayWin.loadURL(`http://127.0.0.1:${port}/overlay/overlay.html`);

  overlayWin.webContents.on('did-finish-load', () => {
    if (!overlayWin || overlayWin.isDestroyed()) return;
    overlayWin.webContents.send('overlay:axis', currentAxis);
    overlayWin.webContents.send('overlay:editing', editing);
    overlayWin.webContents.send('overlay:compact', compact);
  });

  overlayWin.once('ready-to-show', () => {
    if (!overlayWin || overlayWin.isDestroyed()) return;
    if (editing) {
      overlayWin.show();
      overlayWin.focus();
    } else {
      overlayWin.showInactive();
    }
  });

  // 拖动 / 拉伸边缘后统一防抖落盘（含尺寸，重开时恢复同样大小）
  const saveBounds = () => {
    clearTimeout(moveTimer);
    moveTimer = setTimeout(() => {
      if (!overlayWin || overlayWin.isDestroyed()) return;
      const b = overlayWin.getBounds();
      savePosition(b.x, b.y, b.width, b.height);
    }, 250);
  };
  overlayWin.on('move', saveBounds);
  overlayWin.on('resize', () => {
    // 缩小态的高度不写回配置, 恢复后仍用正常尺寸
    if (!compact) saveBounds();
  });

  overlayWin.on('closed', () => {
    cancelOverlayRecycle();
    overlayWin = null;
    editing = false;
    compact = false;
    compactRestore = null;
    if (visibilityHook) visibilityHook(false);
    notifyMain();
  });

  return overlayWin;
}

function showOverlay(axis) {
  cancelOverlayRecycle();
  rawAxis = axis && typeof axis === 'object' ? axis : null;
  currentAxis = sanitizeAxis(rawAxis);
  const win = ensureOverlay();
  if (compact) setCompact(false);

  if (!win.isVisible()) win.showInactive();
  if (!win.webContents.isLoading()) {
    win.webContents.send('overlay:axis', currentAxis);
  }

  // 悬浮窗启动默认进入可调态（可拖动 / 调透明度）, 不再一打开就锁死穿透
  setEditing(true);
  return true;
}

function hideOverlay() {
  if (compact) setCompact(false);
  if (overlayWin && !overlayWin.isDestroyed()) {
    overlayWin.hide();
    scheduleOverlayRecycle();
  }
  notifyMain();
  return true;
}

// 只更新轴数据（不改变显示 / 编辑状态）, 用于轴级设置等轻量刷新
function updateAxis(axis) {
  if (!axis || typeof axis !== 'object') return false;
  rawAxis = axis;
  currentAxis = sanitizeAxis(rawAxis);

  if (overlayWin && !overlayWin.isDestroyed() && !overlayWin.webContents.isLoading()) {
    overlayWin.webContents.send('overlay:axis', currentAxis);
  }
  return true;
}

// 清空保存的 x/y，并把已打开的悬浮窗移回主屏中央
function resetOverlayPosition() {
  Settings.patch({ overlay: { x: null, y: null, displayId: null, positions: {} } });

  if (!overlayWin || overlayWin.isDestroyed()) return true;

  const display = screen.getPrimaryDisplay();
  const area = display.workArea;
  const bounds = overlayWin.getBounds();
  const x = Math.round(area.x + (area.width - bounds.width) / 2);
  const y = Math.round(area.y + (area.height - bounds.height) / 2);
  overlayWin.setPosition(x, y, false);
  savePosition(x, y, bounds.width, bounds.height);
  return true;
}

function editOverlay() {
  const win = ensureOverlay();
  if (!win.isVisible()) win.show();
  setEditing(true);
  return true;
}

function setEditing(value) {
  const next = !!value;
  editing = next;
  interactiveActive = false;

  if (!overlayWin || overlayWin.isDestroyed()) {
    notifyMain();
    return editing;
  }

  // 编辑态整窗可交互；退出编辑一律回到穿透锁定态（锁头由渲染层悬停后重新接管）
  overlayWin.setIgnoreMouseEvents(!editing, { forward: true });
  overlayWin.setFocusable(editing);

  if (editing) {
    overlayWin.show();
    overlayWin.focus();
  } else if (overlayWin.isVisible()) {
    // 锁定后把焦点还给游戏 / 主窗口, 避免悬浮窗带着焦点却不可交互
    overlayWin.blur();
    overlayWin.showInactive();
  }

  overlayWin.webContents.send('overlay:editing', editing);
  notifyMain();
  return editing;
}

// 锁定态下, 鼠标悬停到悬浮窗内的控制按钮时临时接管点击
function setInteractive(value) {
  if (!overlayWin || overlayWin.isDestroyed() || editing) return false;
  interactiveActive = !!value;
  overlayWin.setIgnoreMouseEvents(!interactiveActive, { forward: true });
  return true;
}

// 悬浮窗上的关闭按钮: 隐藏窗口并回到锁定态
function closeOverlay() {
  if (compact) setCompact(false);
  editing = false;
  interactiveActive = false;
  if (overlayWin && !overlayWin.isDestroyed()) {
    overlayWin.setIgnoreMouseEvents(true, { forward: true });
    overlayWin.webContents.send('overlay:editing', false);
    overlayWin.hide();
    scheduleOverlayRecycle();
  }
  notifyMain();
  return true;
}

// 缩放: 直接改窗口尺寸, 渲染层按 980 设计宽度整体缩放顶栏/卡片/状态条
function setOverlayScale(value) {
  const scale = Math.min(Math.max(Number(value) || 1, 0.5), 1.5);

  if (!overlayWin || overlayWin.isDestroyed()) {
    Settings.patch({ overlay: { scale } });
    return { scale };
  }

  const bounds = overlayWin.getBounds();
  const workArea = screen.getDisplayMatching(bounds).workArea;
  const maxWidth = Math.min(workArea.width,
    Math.round((workArea.height - 24) * OVERLAY_ASPECT));
  const width = Math.max(OVERLAY_MIN_WIDTH,
    Math.min(Math.round(OVERLAY_BASE_WIDTH * scale), maxWidth));
  const compactHeight = Math.max(28, Math.round(OVERLAY_COMPACT_HEIGHT * width / OVERLAY_BASE_WIDTH));
  const height = compact ? compactHeight : Math.round(width / OVERLAY_ASPECT);
  const actual = width / OVERLAY_BASE_WIDTH;

  if (compact) {
    compactRestore = null;
    overlayWin.setMinimumSize(Math.min(OVERLAY_MIN_WIDTH, width), compactHeight);
  }
  overlayWin.setSize(width, height, true);

  Settings.patch({ overlay: { scale: actual } });
  notifyMain();
  return { scale: actual };
}

// 缩小 / 恢复悬浮窗: 缩小时只保留顶栏, 恢复后回到原尺寸
function setCompact(value) {
  const next = !!value;
  if (!overlayWin || overlayWin.isDestroyed()) {
    compact = next;
    return { compact };
  }
  if (next === compact) return { compact };

  const bounds = overlayWin.getBounds();
  // 紧凑高度跟随当前宽度缩放, 避免整面板缩放后被裁切
  const compactHeight = Math.max(28, Math.round(OVERLAY_COMPACT_HEIGHT * bounds.width / OVERLAY_BASE_WIDTH));

  if (next) {
    compactRestore = {
      x: bounds.x,
      y: bounds.y,
      width: bounds.width,
      height: bounds.height
    };
    overlayWin.setAspectRatio(0);
    overlayWin.setResizable(false);
    overlayWin.setMinimumSize(Math.min(OVERLAY_MIN_WIDTH, bounds.width), compactHeight);
    overlayWin.setSize(bounds.width, compactHeight, true);
  } else {
    const width = compactRestore ? compactRestore.width : bounds.width;
    const height = compactRestore
      ? compactRestore.height
      : Math.round(width / OVERLAY_ASPECT);
    overlayWin.setMinimumSize(OVERLAY_MIN_WIDTH, Math.round(OVERLAY_MIN_WIDTH / OVERLAY_ASPECT));
    overlayWin.setSize(width, Math.max(120, height), true);
    overlayWin.setResizable(true);
    overlayWin.setAspectRatio(OVERLAY_ASPECT);
    compactRestore = null;
    if (overlayWin.isVisible() && !editing) overlayWin.showInactive();
  }

  compact = next;
  if (!overlayWin.webContents.isLoading()) {
    overlayWin.webContents.send('overlay:compact', compact);
  }
  notifyMain();
  return { compact };
}

function notifyMain() {
  if (!mainWin || mainWin.isDestroyed()) return;
  if (mainWin.webContents.isLoading()) return;
  mainWin.webContents.send('overlay:status', getStatus());
}

function getStatus() {
  return {
    visible: !!(overlayWin && !overlayWin.isDestroyed() && overlayWin.isVisible()),
    editing,
    compact,
    // 锁定态下鼠标悬停在悬浮窗控制区时为 true（此时点击属于操作悬浮窗）
    interactive: interactiveActive,
    hasAxis: !!currentAxis
  };
}

function getOverlayWindow() {
  return overlayWin;
}

function getCurrentAxis() {
  return currentAxis;
}

function getMainWindow() {
  return mainWin;
}

module.exports = {
  init,
  setVisibilityHook,
  createMainWindow,
  showOverlay,
  hideOverlay,
  updateAxis,
  refreshAxis,
  resetOverlayPosition,
  editOverlay,
  setEditing,
  setInteractive,
  setCompact,
  setOverlayScale,
  closeOverlay,
  getStatus,
  getOverlayWindow,
  getCurrentAxis,
  getMainWindow
};
