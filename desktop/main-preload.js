/* ============================================================
 * 主窗口 Preload · 安全桥接
 * 负责把当前轴推送到悬浮窗, 以及进入悬浮窗编辑模式
 * ============================================================ */

const { contextBridge, ipcRenderer } = require('electron');

// 更新状态监听只向 ipcRenderer 注册一次，回调去重后分发给渲染层
const autoUpdateListeners = [];
let autoUpdateBound = false;

function subscribeAutoUpdate(cb) {
  if (typeof cb !== 'function' || autoUpdateListeners.includes(cb)) return;
  autoUpdateListeners.push(cb);
  if (autoUpdateBound) return;
  autoUpdateBound = true;
  ipcRenderer.on('update:auto-status', (_e, payload) => {
    autoUpdateListeners.slice().forEach(fn => {
      try {
        fn(payload);
      } catch (err) {
        /* 渲染层回调异常不影响其他订阅者 */
      }
    });
  });
}

contextBridge.exposeInMainWorld('wwDesktop', {
  isDesktop: true,
  onPrepareUpdate: cb => { ipcRenderer.on('update:prepare', (_e, payload) => cb(payload)); },
  onResumeUpdate: cb => { ipcRenderer.on('update:resume', (_e, id) => cb(id)); },
  answerUpdate: payload => ipcRenderer.invoke('update:prepared', payload),
  // 1.1.0 U4 本地存档保护（稳定存档 / 迁移 / 备份 / 恢复）
  updateData: {
    bootstrap: (payload) => ipcRenderer.invoke('update-data:bootstrap', payload || {}),
    sync: (payload) => ipcRenderer.invoke('update-data:sync', payload || {}),
    ackHydrate: () => ipcRenderer.invoke('update-data:ack-hydrate'),
    flush: () => ipcRenderer.invoke('update-data:flush'),
    status: () => ipcRenderer.invoke('update-data:status'),
    inventory: () => ipcRenderer.invoke('update-data:inventory'),
    createBackup: (payload) => ipcRenderer.invoke('update-data:backup-create', payload || {}),
    listBackups: () => ipcRenderer.invoke('update-data:backup-list'),
    verifyBackup: (id) => ipcRenderer.invoke('update-data:backup-verify', { id }),
    restoreBackup: (id, opts) => ipcRenderer.invoke('update-data:backup-restore', {
      id, confirmExternal: !!(opts && opts.confirmExternal === true)
    }),
    resolveConflict: (payload) => ipcRenderer.invoke('update-data:resolve-conflict', payload || {}),
    clearPendingUpgrade: () => ipcRenderer.invoke('update-data:clear-pending-upgrade'),
    checkUpgradeSafety: () => ipcRenderer.invoke('update-data:check-upgrade-safety')
  },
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
  onOverlayScale: (cb) => {
    ipcRenderer.on('overlay:scale', (_e, scale) => cb(scale));
  },
  onOverlayStatus: (cb) => {
    ipcRenderer.on('overlay:status', (_e, status) => cb(status));
  },
  onAxisSwitched: (cb) => {
    ipcRenderer.on('overlay:axis-switched', (_e, payload) => cb(payload));
  },
  // P2 输入跟随: 只读监听开关（默认开启 = 识别键鼠；钩子仅在播放/录制时启动）
  gamepad: {
    getDisplayState: () => ipcRenderer.invoke('gamepad:request', 'getDisplayState'),
    getState: () => ipcRenderer.invoke('gamepad:request', 'getState'),
    save: patch => ipcRenderer.invoke('gamepad:request', 'save', patch),
    selectDevice: id => ipcRenderer.invoke('gamepad:request', 'selectDevice', id),
    startTest: () => ipcRenderer.invoke('gamepad:request', 'startTest'),
    stopTest: () => ipcRenderer.invoke('gamepad:request', 'stopTest'),
    closePanel: () => ipcRenderer.invoke('gamepad:request', 'closePanel'),
    subscribe(cb) {
      const listener = (_event, data) => cb(data);
      ipcRenderer.on('gamepad:state', listener);
      return () => {
        ipcRenderer.removeListener('gamepad:state', listener);
      };
    }
  },
  getInputFollow: () => ipcRenderer.invoke('input-follow:get'),
  setGameCompatibility: enabled => ipcRenderer.invoke('input-follow:set-game-compatibility', !!enabled),
  setInputFollow: (enabled) => ipcRenderer.invoke('input-follow:set', !!enabled),
  setMouseSwitch: (patch) => ipcRenderer.invoke('input-follow:set-mouse-switch', patch),
  testMouseSwitch: () => ipcRenderer.invoke('input-follow:test-mouse-switch'),
  // P3 自定义键位 / 播放行为
  getKeymap: () => ipcRenderer.invoke('keymap:get'),
  setKeymap: (patch) => ipcRenderer.invoke('keymap:set', patch),
  getPlayOptions: () => ipcRenderer.invoke('play:get'),
  setPlayOptions: (patch) => ipcRenderer.invoke('play:set', patch),
  // 操作录制：主窗口打开准备悬浮窗；正式录制由悬浮窗开始 / 停止
  supportsGameInput: process.platform === 'win32' && process.arch === 'x64',
  recordPrepare: (payload) => ipcRenderer.invoke('record:prepare', payload),
  recordStart: sessionId => ipcRenderer.invoke('record:start', sessionId),
  recordStop: sessionId => ipcRenderer.invoke('record:stop', sessionId),
  recordCancel: sessionId => ipcRenderer.invoke('record:cancel', sessionId),
  getRecordStatus: () => ipcRenderer.invoke('record:status'),
  getRecordRecovery: () => ipcRenderer.invoke('record:recovery'),
  resolveRecordRecovery: (id, action, proof) => ipcRenderer.invoke('record:resolve-recovery', id, action, proof),
  onRecordState: (cb) => {
    ipcRenderer.on('record:state', (_e, payload) => cb(payload));
  },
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
  // 应用内更新（固定 GitHub 官方源，主进程保存唯一状态快照）
  getAutoUpdate: () => ipcRenderer.invoke('update:auto-get'),
  setAutoUpdate: (patch) => ipcRenderer.invoke('update:auto-set', patch),
  checkAutoUpdate: () => ipcRenderer.invoke('update:auto-check'),
  downloadAutoUpdate: () => ipcRenderer.invoke('update:auto-download'),
  cancelAutoUpdate: () => ipcRenderer.invoke('update:auto-cancel'),
  installAutoUpdate: () => ipcRenderer.invoke('update:auto-install'),
  openOfficialRelease: (kind) => ipcRenderer.invoke('update:open-official', kind),
  onAutoUpdateStatus: (cb) => subscribeAutoUpdate(cb),
  // 语言 / 偏好
  getLanguage: () => ipcRenderer.invoke('app:get-language'),
  setLanguage: (language) => ipcRenderer.invoke('app:set-language', language),
  getIconStyle: () => ipcRenderer.invoke('app:get-icon-style'),
  setIconStyle: (iconStyle) => ipcRenderer.invoke('app:set-icon-style', iconStyle),
  getGpuMode: () => ipcRenderer.invoke('app:get-gpu-mode'),
  setGpuMode: (mode) => ipcRenderer.invoke('app:set-gpu-mode', mode),
  // 使用文档（独立窗口）与关于页 Star
  openGuide: () => ipcRenderer.invoke('guide:open'),
  cloudShare: {
    getStatus: () => ipcRenderer.invoke('cloud-share:status'),
    create: payload => ipcRenderer.invoke('cloud-share:create', payload),
    get: code => ipcRenderer.invoke('cloud-share:get', code)
  },
  openBilibili: () => ipcRenderer.invoke('app:open-bilibili'),
  openStar: () => ipcRenderer.invoke('app:open-star'),
  getAppVersion: () => ipcRenderer.invoke('app:get-version'),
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
  chooseClose: (action, remember) => ipcRenderer.invoke('window:close-choice', action, remember),
  closePreference: action => ipcRenderer.invoke('window:close-preference', action),
  restoreWindow: () => ipcRenderer.invoke('window:restore'),
  onCloseRequested: cb => { ipcRenderer.on('window:request-close', () => cb()); },
  onTrayOpenOverlay: cb => { ipcRenderer.on('tray:open-overlay', () => cb()); },
  isWindowMaximized: () => ipcRenderer.invoke('window:is-maximized'),
  onWindowState: (cb) => {
    ipcRenderer.on('window:state', (_e, state) => cb(state));
  },
  // 主题底色同步（避免下次启动闪色）
  setThemeBg: (bg) => ipcRenderer.invoke('theme:set-bg', bg)
});
