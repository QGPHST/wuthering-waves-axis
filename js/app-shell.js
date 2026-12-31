/* ============================================================
 * 鸣潮可视化排轴器 · 应用外壳
 *
 * 职责:
 *   DOM 缓存 / 弹窗开关 / Toast / 状态栏 / 保存标记
 *   首次使用引导 / 自绘标题栏 / 动作栏下拉 / 全局 Esc 快捷键
 *
 * 依赖: Timeline、Simulator、Storage、AppSettings（均为全局）
 * 注入: main.js 通过 init(bridge) 提供 els / getTeam / getOverlayVisible / getBackendOnline
 * ============================================================ */

const AppShell = (function () {
  'use strict';

  let ctx = null;
  let els = {};

  let toastTimer = null;

  const FIRST_RUN_KEY = 'wwaxis-first-run-v1';
  const FULLSCREEN_TIP = '独占全屏时悬浮窗会被游戏画面遮挡：请在游戏设置里把显示模式改成「无边框窗口」';
  const TOAST_MS = 2600;

  function init(bridge) {
    ctx = bridge;
    els = bridge.els || {};
    AppDialogs.init({ els });
    AppWindow.init({ els });
    AppStatusBar.init({
      els,
      getTeam: () => ctx.getTeam(),
      getOverlayVisible: () => ctx.getOverlayVisible(),
      getBackendOnline: () => ctx.getBackendOnline()
    });
  }

  /* ---------- DOM 缓存 ---------- */

  function cacheEls() {
    els = {
      charList:       document.getElementById('char-list'),
      filterBar:      document.getElementById('filter-bar'),
      filterToggle:   document.getElementById('filter-toggle'),
      filterCount:    document.getElementById('filter-count'),
      categorySwitch: document.getElementById('category-switch'),
      actionBar:      document.getElementById('action-bar'),
      modeToggle:     document.getElementById('mode-toggle'),
      timelineContainer: document.getElementById('timeline-container'),
      skillsPanel:    document.getElementById('skills-panel'),
      chainStatus:    document.getElementById('chain-status'),
      backendStatus:  document.getElementById('backend-status'),
      tooltip:        document.getElementById('char-tooltip'),
      timelineTooltip: document.getElementById('timeline-tooltip'),
      // 顶栏
      axisNameInput:  document.getElementById('axis-name-input'),
      teamSlots:      document.getElementById('team-slots'),
      teamBar:        document.getElementById('team-bar'),
      charSearch:     document.getElementById('char-search'),
      charSearchClear: document.getElementById('char-search-clear'),
      winMin:         document.getElementById('win-min'),
      winMax:         document.getElementById('win-max'),
      winClose:       document.getElementById('win-close'),
      // 右侧信息面板
      inspectorTabs:  document.getElementById('inspector-tabs'),
      panelStep:      document.getElementById('panel-step'),
      panelMechanics: document.getElementById('panel-mechanics'),
      panelWarnings:  document.getElementById('panel-warnings'),
      // 状态栏
      statusSave:     document.getElementById('status-save'),
      statusAxis:     document.getElementById('status-axis'),
      statusOverlay:  document.getElementById('status-overlay'),
      statusFullscreenHint: document.getElementById('status-fullscreen-hint'),
      statusBackend:  document.getElementById('status-backend'),
      statusToast:    document.getElementById('status-toast'),
      // 角色分组 / 详情
      modalChar:      document.getElementById('modal-char'),
      charDetailTitle: document.getElementById('char-detail-title'),
      charDetailBody: document.getElementById('char-detail-body'),
      modalCharClose: document.getElementById('modal-char-close'),
      modalFirstRun:  document.getElementById('modal-firstrun'),
      modalFirstRunClose: document.getElementById('modal-firstrun-close'),
      firstRunStart:  document.getElementById('firstrun-start'),
      // 队伍编成 / 切换
      btnTeamList:    document.getElementById('btn-team-list'),
      teamBarName:    document.getElementById('team-bar-name'),
      btnOpenTeamManager: document.getElementById('btn-open-team-manager'),
      modalTeamList:  document.getElementById('modal-team-list'),
      teamListClose:  document.getElementById('team-list-close'),
      teamListBox:    document.getElementById('team-list-box'),
      teamListCurrent: document.getElementById('team-list-current'),
      teamListSaveCurrent: document.getElementById('team-list-save-current'),
      teamListOpenManager: document.getElementById('team-list-open-manager'),
      modalTeamManager: document.getElementById('modal-team-manager'),
      teamManagerClose: document.getElementById('team-manager-close'),
      teamManagerCount: document.getElementById('team-manager-count'),
      teamManagerAdd: document.getElementById('team-manager-add'),
      teamManagerList: document.getElementById('team-manager-list'),
      modalTeamPick:  document.getElementById('modal-team-pick'),
      teamPickClose:  document.getElementById('team-pick-close'),
      teamPickList:   document.getElementById('team-pick-list'),
      teamPickSearch: document.getElementById('team-pick-search'),
      modalTeamReplace: document.getElementById('modal-team-replace'),
      teamReplaceTitle: document.getElementById('team-replace-title'),
      teamReplaceDesc: document.getElementById('team-replace-desc'),
      teamReplaceList: document.getElementById('team-replace-list'),
      teamReplaceClose: document.getElementById('team-replace-close'),
      teamReplaceCancel: document.getElementById('team-replace-cancel'),
      // 通用提示 / 确认弹窗
      modalUiDialog:  document.getElementById('modal-ui-dialog'),
      uiDialogTitle:  document.getElementById('ui-dialog-title'),
      uiDialogMessage: document.getElementById('ui-dialog-message'),
      uiDialogInput:  document.getElementById('ui-dialog-input'),
      uiDialogOk:     document.getElementById('ui-dialog-ok'),
      uiDialogCancel: document.getElementById('ui-dialog-cancel'),
      // 动作栏
      segmentSwitch:  document.getElementById('segment-switch'),
      btnOverlay:     document.getElementById('btn-overlay'),
      btnOverlayEdit: document.getElementById('btn-overlay-edit'),
      playModeToggle: document.getElementById('play-mode-toggle'),
      btnClearTeam:   document.getElementById('btn-clear-team'),
      btnSave:        document.getElementById('btn-save'),
      btnLib:         document.getElementById('btn-lib'),
      btnClear:       document.getElementById('btn-clear'),
      btnImport:      document.getElementById('btn-import'),
      btnShare:       document.getElementById('btn-share'),
      exportDropdown: document.getElementById('export-dropdown'),
      btnExportMenu:  document.getElementById('btn-export-menu'),
      exportMenu:     document.getElementById('export-menu'),
      btnRecommend:   document.getElementById('btn-recommend'),
      btnGenerate:    document.getElementById('btn-generate'),
      btnAddSwitch:   document.getElementById('btn-add-switch'),
      btnAddNote:     document.getElementById('btn-add-note'),
      // 配队推荐弹窗
      modalRecommend: document.getElementById('modal-recommend'),
      modalRecommendList: document.getElementById('recommend-list'),
      modalRecommendDesc: document.getElementById('recommend-desc'),
      modalRecommendClose: document.getElementById('modal-recommend-close'),
      // 弹窗
      modalLib:       document.getElementById('modal-lib'),
      modalLibList:   document.getElementById('axis-lib-list'),
      modalLibClose:  document.getElementById('modal-lib-close'),
      modalImport:    document.getElementById('modal-import'),
      modalImportClose: document.getElementById('modal-import-close'),
      modalImportInput: document.getElementById('import-input'),
      modalImportConfirm: document.getElementById('import-confirm'),
      importDrop:     document.getElementById('import-drop'),
      importFileBtn:  document.getElementById('import-file-btn'),
      importFileInput: document.getElementById('import-file-input'),
      // 分享弹窗
      modalSkydive: document.getElementById('modal-skydive'),
      modalShare:     document.getElementById('modal-share'),
      modalShareClose: document.getElementById('modal-share-close'),
      shareStatus:    document.getElementById('share-status'),
      shareOutput:    document.getElementById('share-output'),
      shareLink:      document.getElementById('share-link'),
      shareCode:      document.getElementById('share-code'),
      shareCopy:      document.getElementById('share-copy'),
      // 设置页
      settingsDesktopHint: document.getElementById('settings-desktop-hint'),
      setBg:          document.getElementById('set-bg'),
      setContent:     document.getElementById('set-content'),
      setPointer:     document.getElementById('set-pointer'),
      setRatio:       document.getElementById('set-ratio'),
      setScale:       document.getElementById('set-scale'),
      setAnimation:   document.getElementById('set-animation'),
      setCharName:    document.getElementById('set-char-name'),
      setIconStyle:   document.getElementById('set-icon-style'),
      setGpuMode:     document.getElementById('set-gpu-mode'),
      setOverlayLayout: document.getElementById('set-overlay-layout'),
      setSound:       document.getElementById('set-sound'),
      setSoundVolume: document.getElementById('set-sound-volume'),
      setSoundVolumeValue: document.getElementById('set-sound-volume-value'),
      setBgValue:     document.getElementById('set-bg-value'),
      setContentValue: document.getElementById('set-content-value'),
      setPointerValue: document.getElementById('set-pointer-value'),
      setRatioValue:  document.getElementById('set-ratio-value'),
      setScaleValue:  document.getElementById('set-scale-value'),
      settingsOpenOverlay: document.getElementById('settings-open-overlay'),
      settingsResetPosition: document.getElementById('settings-reset-position'),
      settingsLock:   document.getElementById('settings-lock'),
      setPlayHotkey:  document.getElementById('set-play-hotkey'),
      setPlayHotkeyHint: document.getElementById('set-play-hotkey-hint'),
      setPlayHotkeyReset: document.getElementById('set-play-hotkey-reset'),
      setLockHotkey:  document.getElementById('set-lock-hotkey'),
      setLockHotkeyHint: document.getElementById('set-lock-hotkey-hint'),
      setLockHotkeyReset: document.getElementById('set-lock-hotkey-reset'),
      setPeekHotkey:  document.getElementById('set-peek-hotkey'),
      setPeekHotkeyHint: document.getElementById('set-peek-hotkey-hint'),
      setPeekHotkeyReset: document.getElementById('set-peek-hotkey-reset'),
      setInputFollow: document.getElementById('set-input-follow'),
      setInputFollowStatus: document.getElementById('set-input-follow-status'),
      setMouseSwitch: document.getElementById('set-mouse-switch'),
      setMouseX:      document.getElementById('set-mouse-x'),
      setMouseY:      document.getElementById('set-mouse-y'),
      setMouseGap:    document.getElementById('set-mouse-gap'),
      setMouseRadius: document.getElementById('set-mouse-radius'),
      mouseSwitchTest: document.getElementById('mouse-switch-test'),
      // 主题
      themePresets:   document.getElementById('theme-presets'),
      themeBg:        document.getElementById('theme-bg'),
      themeAccent:    document.getElementById('theme-accent'),
      themeApplyCustom: document.getElementById('theme-apply-custom'),
      themeReset:     document.getElementById('theme-reset'),
      // 键位 / 播放行为
      keymapInputs: Array.from(document.querySelectorAll('.keymap-input')),
      settingsResetKeymap: document.getElementById('settings-reset-keymap'),
      setNormalRepeat: document.getElementById('set-normal-repeat'),
      setHeavyHold:   document.getElementById('set-heavy-hold'),
      setTimeoutMode: document.getElementById('set-timeout'),
      setMismatch:    document.getElementById('set-mismatch'),
      setLoopCountdown: document.getElementById('set-loop-countdown'),
      // 应用更新 / 关于版本号
      aboutVersion:   document.getElementById('about-version'),
      updateCurrentVersion: document.getElementById('update-current-version'),
      updateLastCheck: document.getElementById('update-last-check'),
      updateOpenRelease: document.getElementById('update-open-release'),
      updateCheck:    document.getElementById('update-check'),
      updateCheckLabel: document.getElementById('update-check-label'),
      updateCheckNote: document.getElementById('update-check-note'),
      updateStatus:   document.getElementById('update-status'),
      updateError:    document.getElementById('update-error'),
      updateErrorMessage: document.getElementById('update-error-message'),
      updateErrorDetail: document.getElementById('update-error-detail'),
      updateCard:     document.getElementById('update-card'),
      updateTargetVersion: document.getElementById('update-target-version'),
      updateTargetMeta: document.getElementById('update-target-meta'),
      updateTargetSize: document.getElementById('update-target-size'),
      updateNotes:    document.getElementById('update-notes'),
      updateProgressWrap: document.getElementById('update-progress-wrap'),
      updateProgress: document.getElementById('update-progress'),
      updateProgressFill: document.getElementById('update-progress-fill'),
      updateProgressPercent: document.getElementById('update-progress-percent'),
      updateProgressBytes: document.getElementById('update-progress-bytes'),
      updateProgressSpeed: document.getElementById('update-progress-speed'),
      updateActions:  document.getElementById('update-actions'),
      updateDownload: document.getElementById('update-download'),
      updateCancel:   document.getElementById('update-cancel'),
      updateInstall:  document.getElementById('update-install'),
      updateOpenPortable: document.getElementById('update-open-portable'),
      updateLater:    document.getElementById('update-later'),
      // 轴级覆盖（当前轴）
      setAxisTimeout: document.getElementById('set-axis-timeout'),
      setAxisMismatch: document.getElementById('set-axis-mismatch'),
      axisOverrideHint: document.getElementById('axis-override-hint'),
      // 选择角色弹窗
      modalChoose:    document.getElementById('modal-choose'),
      modalChooseClose: document.getElementById('modal-choose-close'),
      chooseTitle:    document.getElementById('choose-title'),
      chooseList:     document.getElementById('choose-list'),
      // 左侧导航 + 页面
      navRail:        document.getElementById('nav-rail'),
      pages:          document.getElementById('pages'),
      // 主页
      homeSummary:    document.getElementById('home-summary'),
      homeEdit:       document.getElementById('home-edit'),
      homeOverlay:    document.getElementById('home-overlay'),
      homeOverlayEdit: document.getElementById('home-overlay-edit'),
      // 轴文件管理页
      filesList:      document.getElementById('axis-files-list'),
      filesHint:      document.getElementById('files-hint'),
      filesAddCurrent: document.getElementById('files-add-current'),
      filesImport:    document.getElementById('files-import'),
      filesOpenFolder: document.getElementById('files-open-folder'),
      filesChooseDir: document.getElementById('files-choose-dir'),
      filesResetDir:  document.getElementById('files-reset-dir'),
      filesRefresh:   document.getElementById('files-refresh'),
      // 编辑工作区入口 / 目标轴长 / 多选批量
      btnOpenAxisEditor: document.getElementById('btn-open-axis-editor'),
      btnSaveTeamAxis: document.getElementById('btn-save-team-axis'),
      aeTargetLength: document.getElementById('ae-target-length'),
      // 轴内搜索 / 多选批量
      aeStepSearch:   document.getElementById('ae-step-search'),
      aeStepSearchCount: document.getElementById('ae-step-search-count'),
      aeSelectionBar: document.getElementById('ae-selection-bar'),
      aeSelCount:     document.getElementById('ae-sel-count'),
      aeSelDelete:    document.getElementById('ae-sel-delete'),
      aeSelCopy:      document.getElementById('ae-sel-copy'),
      aeSelMove:      document.getElementById('ae-sel-move'),
      aeSelSplit:     document.getElementById('ae-sel-split'),
      aeSelClear:     document.getElementById('ae-sel-clear'),
      // 操作录制
      aeRecord:       document.getElementById('ae-record'),
      modalRecord:    document.getElementById('modal-record'),
      recordClose:    document.getElementById('record-close'),
      recordCancel:   document.getElementById('record-cancel'),
      recordStart:    document.getElementById('record-start'),
      recordTeam:     document.getElementById('record-team'),
      recordStartMode: document.getElementById('record-start-mode'),
      recordGameInput: document.getElementById('record-game-input'),
      recordStatus:   document.getElementById('record-status'),
      // 快捷键速查
      modalShortcuts: document.getElementById('modal-shortcuts'),
      modalShortcutsClose: document.getElementById('modal-shortcuts-close'),
      // 1.1.1: 语言 / 备份 / 角色包 / 自动更新 / 队伍文件
      setLanguage:    document.getElementById('set-language'),
      setLanguageHint: document.getElementById('set-language-hint'),
      backupExport:   document.getElementById('backup-export'),
      backupImport:   document.getElementById('backup-import'),
      backupStatus:   document.getElementById('backup-status'),
      packsImport:    document.getElementById('packs-import'),
      packsOpenFolder: document.getElementById('packs-open-folder'),
      packsReload:    document.getElementById('packs-reload'),
      packsStatus:    document.getElementById('packs-status'),
      setAutoUpdate:  document.getElementById('set-auto-update'),
      teamExport:     document.getElementById('team-export'),
      teamImport:     document.getElementById('team-import')
    };

    // 过滤状态（由角色模块读取）
    els.filters = { role: '', weapon: '', rarity: '' };
    return els;
  }

  /* ---------- 弹窗 ---------- */

  function openModal(el) { AppDialogs.openModal(el); }
  function closeModal(el) {
    AppDialogs.closeModal(el);
    // 角色详情关闭后清空内容（Esc / 遮罩 / 按钮统一走这里），避免残留技能图标节点
    if (el === els.modalChar && els.charDetailBody) els.charDetailBody.innerHTML = '';
  }

  /* ---------- 动画工具 ----------
   * 统一用 CSS class 触发一次性动画, 结束即移除, 避免长期 will-change / 计时器堆积。
   * 只用 transform / opacity 等合成层属性, 降低主线程与内存压力。 */
  function restartAnimation(el, className, fallbackMs = 420) {
    if (!el || !className) return;
    el.classList.remove(className);
    void el.offsetWidth;          // 强制重排, 让同一动画可重复触发
    el.classList.add(className);
    const clear = () => el.classList.remove(className);
    el.addEventListener('animationend', clear, { once: true });
    // 窗口隐藏 / 减少动态效果时 animationend 可能不触发, 做一次兜底
    clearTimeout(el.__animTimer);
    el.__animTimer = setTimeout(clear, fallbackMs);
  }

  /* ---------- 通用弹窗（委托 app-dialogs.js） ---------- */

  // 确认: 返回 true / false
  function confirmDialog(message, options) {
    return AppDialogs.confirm(message, options);
  }

  // 提示: 返回 Promise<void>（调用方可直接忽略）
  function alertDialog(message, options) {
    return AppDialogs.alert(message, options);
  }

  // 输入: 返回字符串 / null
  function promptDialog(message, defaultValue, options) {
    return AppDialogs.prompt(message, defaultValue, options);
  }

  function closeAllModals() {
    [
      els.modalLib, els.modalImport, els.modalRecommend,
      els.modalSkydive, els.modalShare, els.modalChar, els.modalChoose,
      els.modalTeamList, els.modalTeamManager, els.modalTeamPick,
      els.modalTeamReplace, els.modalShortcuts
    ].forEach(closeModal);
    if (AppDialogs.isOpen()) AppDialogs.finish(false);
    closeFirstRun();
  }

  /* ---------- 快捷键速查 ---------- */

  function openShortcuts() {
    closeAllModals();
    openModal(els.modalShortcuts);
  }

  /* ---------- 首次使用引导 ---------- */

  // 每个浏览器 / 用户配置只弹一次
  function maybeShowFirstRun() {
    if (!els.modalFirstRun) return;
    try {
      if (localStorage.getItem(FIRST_RUN_KEY) === '1') return;
    } catch (err) { /* 隐私模式忽略 */ }
    openModal(els.modalFirstRun);
  }

  function closeFirstRun() {
    if (!els.modalFirstRun || !els.modalFirstRun.classList.contains('on')) return;
    closeModal(els.modalFirstRun);
    try { localStorage.setItem(FIRST_RUN_KEY, '1'); } catch (err) { /* 隐私模式忽略 */ }
  }

  /* ---------- Toast / 状态栏 ---------- */

  function toast(message, duration) {
    if (!els.statusToast) return;
    els.statusToast.textContent = message;
    els.statusToast.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => els.statusToast.classList.remove('show'), duration || TOAST_MS);
  }

  function showFullscreenTip(duration) {
    toast(FULLSCREEN_TIP, duration || 8000);
  }

  /* ---------- 状态栏 / 主页概览（委托 app-statusbar.js） ---------- */

  function updateStatusBar() {
    AppStatusBar.updateStatusBar();
  }

  function updateHomeSummary() {
    AppStatusBar.updateHomeSummary();
  }

  function markSaving() {
    AppStatusBar.markSaving();
  }

  function markSaved() {
    AppStatusBar.markSaved();
  }

  function markSaveFailed(detail) {
    AppStatusBar.markSaveFailed(detail);
  }

  /* ---------- 标题栏 / 动作栏 ---------- */

  function closeActionDropdowns() {
    document.querySelectorAll('#action-bar .dropdown.open').forEach(d => d.classList.remove('open'));
  }

  // 动作栏分组下拉：队伍 / 轴 / 更多（文件下拉由 app-axis-io 自行管理，这里只负责统一收起）
  function bindActionDropdowns() {
    if (els.actionBar) {
      els.actionBar.addEventListener('click', (e) => {
        const trigger = e.target.closest('[data-dropdown]');
        if (trigger) {
          e.stopPropagation();
          const dd = trigger.closest('.dropdown');
          const willOpen = !dd.classList.contains('open');
          closeActionDropdowns();
          if (willOpen) dd.classList.add('open');
          return;
        }
        if (e.target.closest('.dropdown-menu button')) closeActionDropdowns();
      });
    }
    document.addEventListener('click', (e) => {
      if (!e.target.closest('#action-bar .dropdown')) closeActionDropdowns();
    });
  }

  /* ---------- 全局快捷键 ---------- */

  function onGlobalKey(e) {
    if (e.key === 'Escape') {
      // 对话框打开时只关对话框, 不连带关掉底层弹窗
      if (AppDialogs.isOpen()) { AppDialogs.finish(false); return; }
      closeAllModals();
      if (typeof AppSplitter !== 'undefined' && AppSplitter.cancelDrags) AppSplitter.cancelDrags();
    }
  }

  /* ---------- 页面导航 ---------- */

  const PAGES = ['home', 'editor', 'files', 'settings', 'about'];
  let activePage = null;

  function showPage(page) {
    if (!PAGES.includes(page)) page = 'editor';
    if (page !== 'editor') AppPractice.stop();
    // 切页时结束可能还在进行的分隔条拖动，清掉残留引导线 / 宽度气泡
    if (typeof AppSplitter !== 'undefined' && AppSplitter.cancelDrags) AppSplitter.cancelDrags();
    const changed = page !== activePage;
    if (changed && activePage === 'settings') AppSettings.closeGamepadPanel();
    activePage = page;

    document.querySelectorAll('.nav-item').forEach(n =>
      n.classList.toggle('active', n.dataset.page === page));
    document.querySelectorAll('.page').forEach(p =>
      p.classList.toggle('active', p.dataset.page === page));

    // 切换动画: 只在真正换页时播放一次
    if (changed) {
      restartAnimation(document.querySelector('.page.active'), 'anim-in', 460);
    }

    if (page === 'editor') {
      // 切回编辑器时重新渲染, 保证时间轴按当前宽度排布
      if (els.timelineContainer && Timeline && Timeline.render) {
        AppAxisEditor.renderInline(els.timelineContainer);
      }
      // 模块均为顶层 const, 不能挂在 window 上判断, 直接用全局标识符
      if (typeof AppSkillsPanel !== 'undefined' && AppSkillsPanel.render) AppSkillsPanel.render();
    } else if (page === 'settings') {
      if (typeof AppSettings !== 'undefined' && AppSettings.refreshSettingsPage) AppSettings.refreshSettingsPage();
    } else if (page === 'files') {
      if (typeof AppFiles !== 'undefined' && AppFiles.refresh) AppFiles.refresh();
    } else if (page === 'about') {
      if (typeof AppSettings !== 'undefined' && AppSettings.refreshAboutVersion) AppSettings.refreshAboutVersion();
      if (typeof AppGuide !== 'undefined') AppGuide.syncStarBanner();
    }

    // 新页面节点可能还没被翻译（英文模式下）
    if (typeof I18n !== 'undefined' && I18n.getLang() === 'en') {
      I18n.apply(document.querySelector('.page.active'));
    }
  }

  function bindNavEvents() {
    if (!els.navRail) return;
    els.navRail.addEventListener('click', (e) => {
      const item = e.target.closest('.nav-item');
      if (item) showPage(item.dataset.page);
    });

    // 主页快捷操作：进编辑器 / 显示悬浮窗 / 直接打开悬浮设置 / 使用文档
    if (els.homeEdit) els.homeEdit.addEventListener('click', () => showPage('editor'));
    if (els.homeOverlay && els.btnOverlay) els.homeOverlay.addEventListener('click', () => els.btnOverlay.click());
    if (els.homeOverlayEdit && els.btnOverlayEdit) {
      els.homeOverlayEdit.addEventListener('click', () => els.btnOverlayEdit.click());
    }
    if (typeof AppGuide !== 'undefined') AppGuide.init({ toast });
  }

  /* ---------- 事件绑定 ---------- */

  function bindEvents() {
    // 全屏提示常驻入口：独占全屏下悬浮窗会被游戏画面遮挡
    if (els.statusFullscreenHint) {
      els.statusFullscreenHint.addEventListener('click', () => showFullscreenTip());
    }

    AppWindow.bindEvents();
    bindActionDropdowns();
    bindNavEvents();

    // 首次启动引导
    if (els.modalFirstRunClose) els.modalFirstRunClose.addEventListener('click', closeFirstRun);
    if (els.firstRunStart) els.firstRunStart.addEventListener('click', closeFirstRun);
    if (els.modalFirstRun) {
      els.modalFirstRun.addEventListener('click', (e) => {
        if (e.target === els.modalFirstRun) closeFirstRun();
      });
    }

    // 快捷键速查（F1）
    if (els.modalShortcuts) {
      if (els.modalShortcutsClose) {
        els.modalShortcutsClose.addEventListener('click', () => closeModal(els.modalShortcuts));
      }
      els.modalShortcuts.addEventListener('click', (e) => {
        if (e.target === els.modalShortcuts) closeModal(els.modalShortcuts);
      });
      document.addEventListener('keydown', (e) => {
        if (e.key !== 'F1') return;
        e.preventDefault();
        if (els.modalShortcuts.classList.contains('on')) closeModal(els.modalShortcuts);
        else openShortcuts();
      });
    }

    document.addEventListener('keydown', onGlobalKey);
  }

  return {
    init,
    cacheEls,
    openModal,
    closeModal,
    restartAnimation,
    confirmDialog,
    alertDialog,
    promptDialog,
    maybeShowFirstRun,
    toast,
    showFullscreenTip,
    updateStatusBar,
    updateHomeSummary,
    showPage,
    openShortcuts,
    markSaving,
    markSaved,
    markSaveFailed,
    bindEvents
  };
})();
