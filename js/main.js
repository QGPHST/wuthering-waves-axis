/* ============================================================
 * 鸣潮可视化排轴器 · 主应用（装配层）
 *
 * 只保留跨模块状态与模块装配:
 *   启动 / 队伍 / 轴名 / 草稿 / 轴级设置 / 核心事件总线
 *
 * 其余职责均已拆分:
 *   app-shell.js           DOM 缓存 / Toast / 状态栏 / 弹窗 / 标题栏 / Esc
 *   app-step-panel.js      右侧详情面板 / 步骤按键捕获 / 轴级警告
 *   app-overlay-bridge.js  桌面悬浮窗 / 播放模式
 *   app-roster.js          角色列表 / 详情 / 分组 / 机制概览 / 推荐
 *   app-skills-panel.js    技能面板 / 切人 / 注释
 *   app-splitter.js        左右分隔条（主界面与轴编辑面板共用）
 *   app-settings.js        设置弹窗 / 键位 / 播放行为 / 轴级覆盖
 *   app-axis-io.js         保存 / 轴库 / 导入导出 / 分享
 *   app-export.js          文本 / 图片导出
 *   input-capture.js       键鼠事件 → 轴键名
 * ============================================================ */

const App = (function () {
  'use strict';

  // 当前选中的队伍 (固定3人)
  let team = [];
  let backendOnline = false;

  // 当前编辑段（用于判断是否需要重选步骤）
  let lastSegment = 'loop';
  let saveTimer = null;

  // 轴级播放覆盖（null = 跟随设置里的全局值）
  let axisOptions = { timeoutSec: null, ignoreMismatch: null, advanceOnMismatch: null };

  // v4 轴级元数据: 变量 / 具名条件 / 循环轮数（随轴保存与导出）
  let axisMeta = { variables: {}, conditions: [], loopCount: 0 };

  // DOM 引用（由 app-shell 统一缓存后回调赋值）
  let els = {};

  /* ---------- 启动 ---------- */

  function init() {
    // 原生 select 的展开层无法跟主题，统一换成主题化下拉
    ThemedSelect.init();
    // 设置页分区支持折叠 / 展开动画
    AppCollapse.init();
    els = AppShell.cacheEls();
    initBridges();
    initModules();
    bindEvents();
    AppEditorLayout.bind();

    // 草稿先装载, 再恢复「使用中队伍」/ 队伍名 / 渲染
    loadDraft();
    if (typeof AppTeams !== 'undefined' && AppTeams.restoreActive) {
      AppTeams.restoreActive(team);
    }
    syncAxisName();

    renderAll();
    AppShell.markSaved();

    // 自动从 URL 导入（旧分享链接 → 补默认键位并迁入循环轴）
    const importData = Share.tryImportFromUrl();
    if (importData) {
      const axis = AxisFile.migrateShare(importData);
      if (axis) applyAxis(axis);
    }

    // 探测后端
    Api.check().then(updateBackendStatus);

    // 同步悬浮窗开关状态（桌面程序）
    AppOverlay.refreshOverlayStatus();
    AppOverlay.refreshPlayMode();

    // 首次使用引导（localStorage 标记，只弹一次）
    setTimeout(AppShell.maybeShowFirstRun, 350);
  }

  // 三个协作模块与主程序共享同一份状态读写口
  function initBridges() {
    AppShell.init({
      els,
      getTeam,
      getOverlayVisible: AppOverlay.getOverlayVisible,
      getBackendOnline: () => backendOnline
    });

    AppOverlay.init({
      els,
      getTeam,
      getAxisName,
      getAxisOptions: () => axisOptions,
      getTargetLength: () => AppAxisEditor.getTargetLength(),
      applyAxis: axis => applyAxis(axis),
      toast: AppShell.toast,
      updateStatusBar: AppShell.updateStatusBar
    });

    AppStepPanel.init({
      els,
      getTeam,
      toast: AppShell.toast,
      pushAxisUpdate: AppOverlay.pushAxisUpdate
    });

    // 队伍栏：渲染 / 拖拽入队 / 长按换位 / 清空
    AppTeamBar.init({
      els,
      getTeam,
      setTeam,
      onTeamChanged,
      toggleChar,
      openRecommend: slotIndex => AppRoster.openRecommendModal(slotIndex),
      toast: AppShell.toast,
      confirmDialog: AppShell.confirmDialog
    });
  }

  function initModules() {
    // 语言最先初始化: 后面的渲染与提示都按当前语言输出
    AppLanguage.init({ els, toast: AppShell.toast });
    AppShortcuts.init({ toast: AppShell.toast });

    // 角色 / 队伍
    AppRoster.init({
      els,
      getTeam: () => team.slice(),
      setTeam: setTeam,
      onTeamChanged,
      toast: AppShell.toast,
      applyAxisSettings
    });

    // 技能面板（轴尾快捷追加 / 切人 / 注释）
    AppSkillsPanel.init({
      els,
      getTeam: () => team.slice(),
      openModal: AppShell.openModal,
      closeModal: AppShell.closeModal,
      toast: AppShell.toast
    });

    // 角色详情 / 配队推荐弹窗（从 app-roster 拆分）
    AppCharDetail.init({
      els,
      getTeam: () => team.slice(),
      setTeam,
      onTeamChanged,
      openModal: AppShell.openModal,
      closeModal: AppShell.closeModal,
      toast: AppShell.toast
    });

    AppRecommendUI.init({
      els,
      getTeam: () => team.slice(),
      openModal: AppShell.openModal,
      closeModal: AppShell.closeModal
    });

    // 设置
    AppSettings.init({
      els,
      getAxisOptions: () => axisOptions,
      applyAxisSettings,
      pushAxisUpdate: AppOverlay.pushAxisUpdate,
      pushAxisToOverlay: AppOverlay.pushAxisToOverlay,
      toast: AppShell.toast,
      openModal: AppShell.openModal,
      getOverlayVisible: AppOverlay.getOverlayVisible,
      setOverlayVisible: AppOverlay.setOverlayVisible,
      getOverlayEditing: AppOverlay.getOverlayEditing,
      setOverlayEditing: AppOverlay.setOverlayEditing,
      syncOverlayButton: AppOverlay.syncOverlayButton,
      syncOverlayLockButton: AppOverlay.syncOverlayLockButton,
      updateStatusBar: AppShell.updateStatusBar,
      refreshOverlayStatus: AppOverlay.refreshOverlayStatus,
      refreshPlayMode: AppOverlay.refreshPlayMode,
      isStepCapturing: AppStepPanel.isCapturing,
      endStepCapture: AppStepPanel.endStepCapture
    });

    // 保存 / 轴库 / 导入导出 / 分享
    AppAxisIO.init({
      els,
      getTeam: () => team.slice(),
      setTeam: setTeam,
      getAxisName,
      getAxisOptions: () => axisOptions,
      getAxisMeta: () => axisMeta,
      applyAxis,
      updateBackendStatus,
      markSaved: AppShell.markSaved,
      toast: AppShell.toast,
      openModal: AppShell.openModal,
      closeModal: AppShell.closeModal,
      getOverlayVisible: AppOverlay.getOverlayVisible,
      setOverlayVisible: AppOverlay.setOverlayVisible,
      syncOverlayButton: AppOverlay.syncOverlayButton,
      pushAxisToOverlay: AppOverlay.pushAxisToOverlay,
      exportAsText: () => AppExport.exportAsText(AppAxisIO.currentAxisData()),
      exportAsImage: () => AppExport.exportAsImage(AppAxisIO.currentAxisData())
    });

    // 轴文件管理
    AppFiles.init({
      els,
      getTeam: () => team.slice(),
      getAxisName,
      getAxisOptions: () => axisOptions,
      getAxisData: AppAxisIO.currentAxisData,
      toast: AppShell.toast
    });

    // 全屏轴编辑面板
    AppAxisEditor.init({
      els,
      getTeam: () => team.slice(),
      toast: AppShell.toast,
      confirmDialog: AppShell.confirmDialog,
      promptDialog: AppShell.promptDialog,
      openTeamList: () => AppTeams.openTeamList(),
      saveTeamAxis: () => AppFiles.saveTeamAxis(),
      pushAxisUpdate: AppOverlay.pushAxisUpdate,
      resetAxisScope: () => {
        applyAxisMeta(null);
        applyAxisSettings(null);
      }
    });

    // 操作录制：悬浮窗记录游戏按键 → 生成轴 → 打开轴编辑面板
    AppRecorder.init({
      els,
      getTeam: () => team.slice(),
      toast: AppShell.toast,
      alertDialog: AppShell.alertDialog,
      confirmDialog: AppShell.confirmDialog,
      openModal: AppShell.openModal,
      closeModal: AppShell.closeModal,
      closeEditor: () => AppAxisEditor.close(),
      applyRecordedSteps
    });

    // 队伍编成 / 切换（每队一份轴：切换时保存当前轴并载入目标轴）
    AppTeams.init({
      els,
      getTeam: () => team.slice(),
      applyTeam: applyTeam,
      toast: AppShell.toast,
      openModal: AppShell.openModal,
      closeModal: AppShell.closeModal,
      getAxisSnapshot,
      applyStoredAxis,
      onTeamNameChanged: () => syncAxisName()
    });

    // 角色包（外置 JSON 运行时加载）/ 设置备份 / .wwteam 队伍文件
    AppPacks.init({
      els,
      toast: AppShell.toast,
      refreshCharacters: () => {
        AppRoster.renderCharList();
        AppSkillsPanel.render();
        AppRoster.refreshChainStatus();
      }
    });
    AppBackup.init({ els, toast: AppShell.toast });
    AppTeamFile.init({ els, toast: AppShell.toast });
  }

  /* ---------- 后端状态 ---------- */

  function updateBackendStatus(online) {
    backendOnline = !!online;
    AppStatusBar.updateBackendStatus(online);
  }

  /* ---------- 队伍名（左上角只读） ---------- */

  function getAxisName() {
    if (typeof AppTeams !== 'undefined' && AppTeams.getActiveName) {
      return AppTeams.getActiveName();
    }
    return '自定义队伍';
  }

  // 导入轴不修改左上角文字：它始终是当前队伍名（只读）
  function syncAxisName() {
    if (!els.axisNameInput) return;
    els.axisNameInput.value = getAxisName();
    els.axisNameInput.title = '当前队伍名（在下方队伍栏修改）';
  }

  /* ---------- 核心事件 ---------- */

  function bindEvents() {
    // 外壳：状态栏 / 标题栏 / 下拉 / 首次引导 / 全局 Esc
    AppShell.bindEvents();

    // 清空当前双段轴
    els.btnClear.addEventListener('click', async () => {
      if (Timeline.getAllSteps().length === 0) return;
      const ok = await AppShell.confirmDialog('清空当前排轴（启动轴 + 循环轴）?', {
        title: '清空轴',
        okText: '清空',
        danger: true
      });
      if (!ok) return;
      Timeline.clear();
      applyAxisSettings(null);
      applyAxisMeta(null);
      AppStepPanel.resetSelection();
      AppSkillsPanel.render();
    });

    // 悬浮窗 + 播放模式
    AppOverlay.bindEvents();

    // 队伍槽（左上角队伍名由队伍栏同步，只读）
    els.btnClearTeam.addEventListener('click', () => AppTeamBar.clear());
    AppTeamBar.bindEvents();

    // 右侧面板标签
    els.inspectorTabs.addEventListener('click', (e) => {
      const tab = e.target.closest('.inspector-tab');
      if (tab) AppStepPanel.setInspectorTab(tab.dataset.tab);
    });

    // 编辑段切换
    if (els.segmentSwitch) {
      els.segmentSwitch.addEventListener('click', (e) => {
        const btn = e.target.closest('.seg-btn');
        if (!btn) return;
        Timeline.setActive(btn.dataset.segment);
        AppStepPanel.setSelectedIndex(Timeline.getSteps().length ? 0 : -1);
        AppStepPanel.renderStepPanel();
      });
    }

    // 点击轴步骤查看详情（步骤自带 segment）
    els.timelineContainer.addEventListener('click', (e) => {
      const stepEl = e.target.closest('.tl-step');
      if (!stepEl) return;
      if (stepEl.dataset.segment && stepEl.dataset.segment !== Timeline.getActive()) {
        Timeline.setActive(stepEl.dataset.segment);
      }
      AppStepPanel.setSelectedIndex(parseInt(stepEl.dataset.index, 10));
      AppStepPanel.renderStepPanel();
      AppStepPanel.setInspectorTab('step');
    });

    // 视图模式切换 (扁平 / 时间轴)
    els.modeToggle.addEventListener('click', (e) => {
      const btn = e.target.closest('.mode-btn');
      if (!btn) return;
      els.modeToggle.querySelectorAll('.mode-btn').forEach(b => b.classList.remove('active'));
      btn.classList.add('active');
      Timeline.setViewMode(btn.dataset.mode);
      Timeline.render(els.timelineContainer);
    });

    // 轴渲染回调: 双段数据变化后统一刷新
    Timeline.onChange(() => {
      const active = Timeline.getActive();
      if (active !== lastSegment) {
        lastSegment = active;
        AppStepPanel.setSelectedIndex(Timeline.getSteps().length ? 0 : -1);
      }

      Timeline.render(els.timelineContainer);
      AppEditorLayout.syncSegment(els);
      AppSkillsPanel.render();
      AppShell.updateStatusBar();
      AppStepPanel.renderWarnings();
      AppStepPanel.renderStepPanel();
      scheduleSave();

      // 悬浮窗开着时实时同步（启动段 / 循环段一起推）
      if (AppOverlay.getOverlayVisible()) AppOverlay.pushAxisUpdate();
    });

    // 窗口内快捷键（不注册系统级全局热键）
    AppShortcuts.bindEvents();

    // 拖拽: 全局 drop zone
    document.addEventListener('dragover', e => e.preventDefault());
    document.addEventListener('drop', e => e.preventDefault());

    // 步骤详情里的按键捕获
    AppStepPanel.bindStepInputCapture();

    // 模块事件
    AppRoster.bindEvents();
    AppSkillsPanel.bindEvents();
    AppCharDetail.bindEvents();
    AppRecommendUI.bindEvents();
    AppSettings.bindEvents();
    AppAxisIO.bindEvents();
    AppAxisEditor.bindEvents();
    AppTeams.bindEvents();
    AppFiles.bindEvents();
    AppLanguage.bindEvents();
    AppBackup.bindEvents();
    AppPacks.bindEvents();
    AppTeamFile.bindEvents();
  }

  /* ---------- 队伍 ---------- */

  function getTeam() { return team.slice(); }

  // 纯赋值（AppRoster 等调用方自行触发 onTeamChanged）
  function setTeam(next) {
    team = Array.isArray(next) ? next.slice(0, 3) : [];
  }

  // 赋值并全量刷新（队伍预设切换用）
  function applyTeam(next) {
    setTeam(next);
    onTeamChanged();
  }

  function toggleChar(charId) {
    AppRoster.toggleChar(charId);
  }

  function onTeamChanged() {
    AppRoster.renderCharList();
    AppSkillsPanel.render();
    AppRoster.refreshChainStatus();
    AppTeamBar.render();
    syncAxisName();
    AppShell.updateStatusBar();
    AppStepPanel.renderWarnings();
    scheduleSave();
    if (typeof AppTeams !== 'undefined' && AppTeams.onTeamChanged) AppTeams.onTeamChanged();
    // 广播队伍变化（轴编辑面板等打开中的界面据此刷新）
    document.dispatchEvent(new CustomEvent('ww:team-changed'));
  }

  /* ---------- 草稿 / 轴级设置 ---------- */

  function loadDraft() {
    const draft = Storage.getDraft();
    if (draft.team && draft.team.length) {
      team = draft.team.filter(id => getChar(id));
    }

    if (draft.startupSteps.length || draft.loopSteps.length) {
      Timeline.load(
        { startupSteps: draft.startupSteps, loopSteps: draft.loopSteps },
        { active: draft.loopSteps.length ? 'loop' : 'startup' }
      );
      AppStepPanel.setSelectedIndex(Timeline.getSteps().length ? 0 : -1);
    }
    applyAxisMeta(draft);
    applyAxisSettings(draft.settings);
  }

  function scheduleSave() {
    clearTimeout(saveTimer);
    if (typeof AppShell !== 'undefined' && AppShell.markSaving) AppShell.markSaving();
    saveTimer = setTimeout(saveDraftNow, 300);
  }

  // 单一保存出口：草稿与当前队伍轴都写入成功后，状态栏才显示已保存
  function saveDraftNow() {
    saveTimer = null;
    const draftSaved = Storage.saveDraft({
      startupSteps: Timeline.getStartupSteps(),
      loopSteps: Timeline.getLoopSteps(),
      team: team.slice(),
      settings: axisOptions,
      variables: axisMeta.variables,
      conditions: axisMeta.conditions,
      loopCount: axisMeta.loopCount
    });
    let teamSaved = true;
    if (typeof AppTeams !== 'undefined' && AppTeams.saveActiveAxis) {
      teamSaved = AppTeams.saveActiveAxis(getAxisSnapshot()) !== false;
    }
    if (!draftSaved || !teamSaved) {
      if (typeof AppShell !== 'undefined' && AppShell.markSaveFailed) AppShell.markSaveFailed();
      return false;
    }
    if (typeof AppShell !== 'undefined' && AppShell.markSaved) AppShell.markSaved();
    return true;
  }

  // 当前编辑器轴快照（供队伍存档 / 切换使用）
  function getAxisSnapshot() {
    return {
      startupSteps: Timeline.getStartupSteps(),
      loopSteps: Timeline.getLoopSteps(),
      settings: axisOptions,
      variables: axisMeta.variables,
      conditions: axisMeta.conditions,
      loopCount: axisMeta.loopCount
    };
  }

  // 切换队伍时载入该队伍的轴；null / 空轴 = 清空编辑器
  function applyStoredAxis(axis) {
    const startup = axis && Array.isArray(axis.startupSteps) ? axis.startupSteps : [];
    const loop = axis && Array.isArray(axis.loopSteps) ? axis.loopSteps : [];
    Timeline.load(
      { startupSteps: startup, loopSteps: loop },
      { active: loop.length ? 'loop' : 'startup' }
    );
    applyAxisMeta((startup.length || loop.length) ? axis : null);
    applyAxisSettings(axis ? axis.settings : null);
    AppStepPanel.setSelectedIndex(Timeline.getSteps().length ? 0 : -1);
    AppSkillsPanel.render();
    AppStepPanel.renderInspector();
    AppShell.updateStatusBar();
    if (AppOverlay.getOverlayVisible()) AppOverlay.pushAxisUpdate();
  }

  // v4 轴级元数据: 变量 / 具名条件 / 循环轮数
  function applyAxisMeta(source) {
    const data = source && typeof source === 'object' ? source : {};
    axisMeta = {
      variables: typeof AxisV4 !== 'undefined'
        ? AxisV4.normalizeVariables(data.variables)
        : {},
      conditions: typeof AxisV4 !== 'undefined'
        ? AxisV4.normalizeConditions(data.conditions)
        : [],
      loopCount: typeof AxisV4 !== 'undefined'
        ? AxisV4.normalizeLoopCount(data.loopCount)
        : 0
    };
    return axisMeta;
  }

  // 轴级设置: null / 缺省 = 跟随全局
  function applyAxisSettings(settings) {
    const raw = settings && typeof settings === 'object' ? settings : {};
    axisOptions = {
      timeoutSec: Number.isFinite(raw.timeoutSec) ? Math.min(Math.max(raw.timeoutSec, 0), 60) : null,
      ignoreMismatch: typeof raw.ignoreMismatch === 'boolean' ? raw.ignoreMismatch : null,
      advanceOnMismatch: typeof raw.advanceOnMismatch === 'boolean' ? raw.advanceOnMismatch : null
    };
    AppSettings.syncAxisOverrideForm();
    scheduleSave();
  }

  // 录制结束：整段步骤进入启动轴，用户可在轴编辑面板里修改或拆分
  function applyRecordedSteps(steps) {
    if (!Array.isArray(steps) || !steps.length) return false;
    Timeline.load(
      { startupSteps: steps, loopSteps: [] },
      { active: 'startup' }
    );
    // 新录的轴不继承上一份轴的变量 / 条件 / 轮数 / 轴级覆盖
    applyAxisMeta(null);
    applyAxisSettings(null);
    AppStepPanel.setSelectedIndex(0);
    AppSkillsPanel.render();
    AppStepPanel.renderInspector();
    AppShell.updateStatusBar();
    scheduleSave();
    AppAxisEditor.open();
    // 悬浮窗开着时同步成新录的轴；隐藏时也更新存档, 下次打开直接可见
    AppOverlay.pushAxisUpdate();
    return true;
  }

  // 导入 / 轴库载入: 一次性替换队伍 + 双段步骤 + 轴级设置
  function applyAxis(axis) {
    if (!axis) return;

    // 外部轴不覆盖当前队伍的存档：先保存当前队伍的编辑内容，再脱离「使用中队伍」
    if (typeof AppTeams !== 'undefined' && AppTeams.detachActive) {
      AppTeams.detachActive(true);
    }
    team = (axis.team || []).filter(id => getChar(id));
    Timeline.load(
      { startupSteps: axis.startupSteps, loopSteps: axis.loopSteps },
      { active: (axis.loopSteps && axis.loopSteps.length) ? 'loop' : 'startup' }
    );
    applyAxisMeta(axis);
    applyAxisSettings(axis.settings);
    AppStepPanel.setSelectedIndex(Timeline.getSteps().length ? 0 : -1);

    AppRoster.renderCharList();
    AppSkillsPanel.render();
    AppRoster.refreshChainStatus();
    AppTeamBar.render();
    AppStepPanel.renderInspector();
    AppShell.updateStatusBar();

    if (AppOverlay.getOverlayVisible()) AppOverlay.pushAxisUpdate();
  }

  /* ---------- 整体渲染 ---------- */

  function renderAll() {
    AppRoster.renderCategorySwitch();
    AppRoster.renderCharList();
    AppTeamBar.render();
    AppSkillsPanel.render();
    AppRoster.refreshChainStatus();
    Timeline.render(els.timelineContainer);
    AppEditorLayout.syncSegment(els);
    AppStepPanel.renderInspector();
    AppShell.updateStatusBar();
  }

  return {
    init,
    getTeam,
    setTeam,
    applyTeam,
    toggleChar,
    getAxisMeta: () => axisMeta
  };
})();

// 启动
document.addEventListener('DOMContentLoaded', () => {
  App.init();
});
