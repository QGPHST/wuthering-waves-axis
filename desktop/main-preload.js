/* ============================================================
 * 主窗口 Preload · 安全桥接
 * 负责把当前轴推送到悬浮窗, 以及进入悬浮窗编辑模式
 * ============================================================ */

const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('wwDesktop', {
  isDesktop: true,
  showOverlay: (axis) => ipcRenderer.invoke('overlay:show', axis),
  updateAxis: (axis) => ipcRenderer.invoke('overlay:update-axis', axis),
  editOverlay: () => ipcRenderer.invoke('overlay:edit'),
  hideOverlay: () => ipcRenderer.invoke('overlay:hide'),
  getOverlayStatus: () => ipcRenderer.invoke('overlay:status'),
  getOverlaySettings: () => ipcRenderer.invoke('overlay:get-settings'),
  saveOverlaySettings: (patch) => ipcRenderer.invoke('overlay:save-settings', patch),
  resetOverlayPosition: () => ipcRenderer.invoke('overlay:reset-position'),
  setOverlayEditing: (value) => ipcRenderer.invoke('overlay:set-editing', value),
  setOverlayScale: (value) => ipcRenderer.invoke('overlay:set-scale', value),
  onOverlayStatus: (cb) => {
    ipcRenderer.on('overlay:status', (_e, status) => cb(status));
  },
  onAxisSwitched: (cb) => {
    ipcRenderer.on('overlay:axis-switched', (_e, payload) => cb(payload));
  },
  // P2 输入跟随: 只读监听开关（默认开启 = 识别键鼠；钩子仅在播放/录制时启动）
  getInputFollow: () => ipcRenderer.invoke('input-follow:get'),
  setInputFollow: (enabled) => ipcRenderer.invoke('input-follow:set', !!enabled),
  setMouseSwitch: (patch) => ipcRenderer.invoke('input-follow:set-mouse-switch', patch),
  testMouseSwitch: () => ipcRenderer.invoke('input-follow:test-mouse-switch'),
  // P3 自定义键位 / 播放行为
  getKeymap: () => ipcRenderer.invoke('keymap:get'),
  setKeymap: (patch) => ipcRenderer.invoke('keymap:set', patch),
  getPlayOptions: () => ipcRenderer.invoke('play:get'),
  setPlayOptions: (patch) => ipcRenderer.invoke('play:set', patch),
  // 操作录制：悬浮窗记录玩家按键并生成轴
  recordStart: (payload) => ipcRenderer.invoke('record:start', payload),
  recordStop: () => ipcRenderer.invoke('record:stop'),
  recordCancel: () => ipcRenderer.invoke('record:cancel'),
  getRecordStatus: () => ipcRenderer.invoke('record:status'),
  onRecordDone: (cb) => {
    ipcRenderer.on('record:done', (_e, result) => cb(result));
  },
  // 悬浮窗播放 / 锁定快捷键（默认 F7 / F6，可在设置里自定义 / 清空禁用）
  getPlayHotkey: () => ipcRenderer.invoke('hotkey:get', 'play'),
  setPlayHotkey: (hotkey) => ipcRenderer.invoke('hotkey:set', { action: 'play', value: hotkey }),
  getOverlayHotkeys: () => ipcRenderer.invoke('hotkey:get-all'),
  setOverlayHotkey: (action, hotkey) =>
    ipcRenderer.invoke('hotkey:set', { action, value: hotkey }),
  exportAxisFile: (fileName, text) => ipcRenderer.invoke('axis:export-file', { fileName, text }),
  importAxisFile: () => ipcRenderer.invoke('axis:import-file'),
  // 通用文本文件（.wwteam / 设置备份）
  saveTextFile: (fileName, text, options) => ipcRenderer.invoke('file:save-text',
    Object.assign({ fileName, text }, options || {})),
  openTextFile: (options) => ipcRenderer.invoke('file:open-text', options || {}),
  // 轴文件管理（默认 userData/axis-files，可在界面更改目录）
  axisFiles: {
    list: () => ipcRenderer.invoke('axis-files:list'),
    openFolder: () => ipcRenderer.invoke('axis-files:open-folder'),
    chooseDir: () => ipcRenderer.invoke('axis-files:choose-dir'),
    setDir: (dir) => ipcRenderer.invoke('axis-files:set-dir', dir),
    resetDir: () => ipcRenderer.invoke('axis-files:reset-dir'),
    delete: (fileName) => ipcRenderer.invoke('axis-files:delete', fileName),
    add: (name, text, options) => ipcRenderer.invoke('axis-files:add',
      Object.assign({ name, text }, options || {})),
    importFile: () => ipcRenderer.invoke('axis-files:import')
  },
  // P4 版本检查 / 更新提示（只检查, 不自动下载安装）
  getUpdateConfig: () => ipcRenderer.invoke('update:get-config'),
  setUpdateConfig: (patch) => ipcRenderer.invoke('update:set-config', patch),
  checkUpdate: (manifestUrl) => ipcRenderer.invoke('update:check', manifestUrl),
  openUpdateUrl: (url) => ipcRenderer.invoke('update:open', url),
  onUpdateAvailable: (cb) => {
    ipcRenderer.on('update:available', (_e, result) => cb(result));
  },
  // 自动更新（electron-updater 可选，默认关）
  getAutoUpdate: () => ipcRenderer.invoke('update:auto-get'),
  setAutoUpdate: (patch) => ipcRenderer.invoke('update:auto-set', patch),
  checkAutoUpdate: () => ipcRenderer.invoke('update:auto-check'),
  downloadAutoUpdate: () => ipcRenderer.invoke('update:auto-download'),
  installAutoUpdate: () => ipcRenderer.invoke('update:auto-install'),
  onAutoUpdateStatus: (cb) => {
    ipcRenderer.on('update:auto-status', (_e, payload) => cb(payload));
  },
  // 语言 / 偏好
  getLanguage: () => ipcRenderer.invoke('app:get-language'),
  setLanguage: (language) => ipcRenderer.invoke('app:set-language', language),
  getIconStyle: () => ipcRenderer.invoke('app:get-icon-style'),
  setIconStyle: (iconStyle) => ipcRenderer.invoke('app:set-icon-style', iconStyle),
  getGpuMode: () => ipcRenderer.invoke('app:get-gpu-mode'),
  setGpuMode: (mode) => ipcRenderer.invoke('app:set-gpu-mode', mode),
  getPrefs: () => ipcRenderer.invoke('prefs:get'),
  // 角色数据包（外置 JSON，运行时加载）
  packs: {
    list: () => ipcRenderer.invoke('packs:list'),
    getAll: () => ipcRenderer.invoke('packs:get-all'),
    import: () => ipcRenderer.invoke('packs:import'),
    openFolder: () => ipcRenderer.invoke('packs:open-folder')
  },
  // 自绘标题栏：窗口控制
  minimizeWindow: () => ipcRenderer.invoke('window:minimize'),
  toggleMaximizeWindow: () => ipcRenderer.invoke('window:maximize-toggle'),
  closeWindow: () => ipcRenderer.invoke('window:close'),
  isWindowMaximized: () => ipcRenderer.invoke('window:is-maximized'),
  onWindowState: (cb) => {
    ipcRenderer.on('window:state', (_e, state) => cb(state));
  },
  // 主题底色同步（避免下次启动闪色）
  setThemeBg: (bg) => ipcRenderer.invoke('theme:set-bg', bg)
});
