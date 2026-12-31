/* ============================================================
 * 悬浮窗 Preload · 安全桥接
 * 只暴露悬浮窗需要的只读/设置接口, 不开放 Node
 * ============================================================ */

const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('overlayAPI', {
  getInit: () => ipcRenderer.invoke('overlay:init'),

  onAxis: (cb) => {
    ipcRenderer.on('overlay:axis', (_e, axis) => cb(axis));
  },

  onEditing: (cb) => {
    ipcRenderer.on('overlay:editing', (_e, value) => cb(!!value));
  },

  onSettings: (cb) => {
    ipcRenderer.on('overlay:settings', (_e, settings) => cb(settings));
  },

  saveSettings: (patch) => ipcRenderer.invoke('overlay:save-settings', patch),

  setEditing: (value) => ipcRenderer.invoke('overlay:set-editing', !!value),

  // 锁定态下鼠标悬停到控制按钮时, 临时关闭鼠标穿透以便点击
  setInteractive: (value) => ipcRenderer.invoke('overlay:set-interactive', !!value),

  // 缩小 / 恢复悬浮窗（只保留顶栏）
  setCompact: (value) => ipcRenderer.invoke('overlay:set-compact', !!value),
  onCompact: (cb) => {
    ipcRenderer.on('overlay:compact', (_e, value) => cb(!!value));
  },

  // 缩放: 改窗口尺寸, 整块面板（顶栏/编辑栏/卡片/状态）一起缩放
  setScale: (value) => ipcRenderer.invoke('overlay:set-scale', value),
  onScale: (cb) => {
    ipcRenderer.on('overlay:scale', (_e, scale) => cb(scale));
  },

  closeOverlay: () => ipcRenderer.invoke('overlay:close'),

  // 1.1.4: 悬浮窗内直接切换轴文件（只读取轴文件目录下的 .wwaxis，支持自定义目录）
  listAxes: () => ipcRenderer.invoke('overlay:list-axes'),
  switchAxis: (fileName) => ipcRenderer.invoke('overlay:switch-axis', fileName),

  // 锁定 / 缩小态没有可点的播放按钮: 主进程播放 / 锁定快捷键转发到渲染层
  onHotkey: (cb) => {
    ipcRenderer.on('overlay:hotkey', (_e, payload) => cb(payload));
  },
  // 播放 / 锁定快捷键当前值 / 设置页修改后实时更新按钮角标
  getPlayHotkey: () => ipcRenderer.invoke('hotkey:get', 'play'),
  getHotkey: (action) => ipcRenderer.invoke('hotkey:get', action),
  onHotkeyConfig: (cb) => {
    ipcRenderer.on('overlay:hotkey-config', (_e, payload) => cb(payload));
  },

  /* ---- P2: 播放由主进程状态机驱动 ---- */
  getRuntime: () => ipcRenderer.invoke('runtime:status'),
  control: (action, value) => ipcRenderer.invoke('runtime:control', action, value),

  onState: (cb) => {
    ipcRenderer.on('axis:state', (_e, snapshot) => cb(snapshot));
  },
  onProgress: (cb) => {
    ipcRenderer.on('axis:progress', (_e, payload) => cb(payload));
  },
  onCountdown: (cb) => {
    ipcRenderer.on('axis:countdown', (_e, payload) => cb(payload));
  },
  onWarning: (cb) => {
    ipcRenderer.on('axis:warning', (_e, payload) => cb(payload));
  },
  onMonitor: (cb) => {
    ipcRenderer.on('axis:monitor', (_e, payload) => cb(payload));
  },

  // 操作录制：准备 / 倒计时 / 录制状态推送 + 开始 / 停止 / 取消 / 选起始号位
  onRecordState: (cb) => {
    ipcRenderer.on('record:state', (_e, payload) => cb(payload));
  },
  recordStart: sessionId => ipcRenderer.invoke('record:start', sessionId),
  recordProbe: sessionId => ipcRenderer.invoke('record:probe', sessionId),
  recordAuthorize: sessionId => ipcRenderer.invoke('record:authorize', sessionId),
  recordStop: sessionId => ipcRenderer.invoke('record:stop', sessionId),
  recordCancel: sessionId => ipcRenderer.invoke('record:cancel', sessionId),
  recordSelectSlot: (slot, sessionId) => ipcRenderer.invoke('record:select-slot', sessionId, slot),
  getRecordStatus: () => ipcRenderer.invoke('record:status'),

  // 1.1.1: 中英切换（主窗口改语言后即时同步）
  onLanguage: (cb) => {
    ipcRenderer.on('overlay:language', (_e, lang) => cb(lang));
  },

  // 图标风格: 主窗口切换后即时重建悬浮窗技能图标
  onIconStyle: (cb) => {
    ipcRenderer.on('overlay:icon-style', (_e, style) => cb(style));
  }
});
