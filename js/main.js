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

  let saveTimer = null;
  let saveGeneration = 0;
  let restoring = true;

  // 轴级播放覆盖（null = 跟随设置里的全局值）
  let axisOptions = { timeoutSec: null, ignoreMismatch: null, advanceOnMismatch: null };

  // v4 轴级元数据: 变量 / 具名条件 / 循环轮数（随轴保存与导出）
  let axisMeta = { loop: true, variables: {}, conditions: [], loopCount: 0 };

  // DOM 引用（由 app-shell 统一缓存后回调赋值）
  let els = {};

  /* ---------- 启动 ---------- */

  async function init() {
    // 原生 select 的展开层无法跟主题，统一换成主题化下拉
    ThemedSelect.init();
    els = AppShell.cacheEls();
    initBridges();
    await UpdateData.init();
    const archive = await UpdateData.bootstrap();
    // 主题脚本早于稳定存档恢复执行，换端口或恢复备份后须重新应用已回填的配色。
    if (archive?.ok && archive.action === 'hydrate') Theme.boot();
    AppCollapse.init();
    // 在首次绘制角色列表前完成注册，避免显示可点击但尚未恢复的空队伍。
    await AppPacks.init({
      els,
      toast: AppShell.toast,
      refreshCharacters: () => {
        if (!restoring) renderAll();
      }
    });
    const languageReady = AppLanguage.init({ els, toast: AppShell.toast });
    initModules();
    await Promise.all([languageReady, AppSettingsInput.loadKeymapIntoForm()]);
    AppPractice.bindEvents();
    bindEvents();
    AppEditorLayout.bind();

    // 角色包就绪后再恢复队伍和草稿，启动渲染不触发回写。
    const restoredAxis = loadDraft();
    restoring = false;
    syncAxisName();

    renderAll();
    if (I18n.getLang() === 'en') AppLanguage.refresh();
    AppShell.markSaved();
    await AppUpdateData.init(saveDraftNow);

    // 自动从 URL 导入（旧分享链接 → 补默认键位并迁入循环轴）
    const importData = Share.tryImportFromUrl();
    if (importData) await AppAxisIO.applyImportedData(importData);

    AppRecorder.recoverPending();

    // 探测后端
    Api.check().then(updateBackendStatus);

    // 同步悬浮窗开关状态（桌面程序）
    AppOverlay.refreshOverlayStatus();
    AppOverlay.refreshPlayMode();

    // 旧存档可能只有轴而没有引导标记。仅依据启动时的草稿判断，首次打开分享链接仍可看引导。
    if (!restoredAxis) setTimeout(AppShell.maybeShowFirstRun, 350);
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
      getAxisData: AppAxisIO.currentAxisData,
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
      confirmDialog: AppShell.confirmDialog,
      openModal: AppShell.openModal,
      closeModal: AppShell.closeModal
    });
  }

  function initModules() {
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
      getAxisName,
      getAxisSnapshot,
      applyAxis,
      updateBackendStatus,
      getSaveGeneration: () => saveGeneration,
      getSaveTeamId: () => AppTeams.getActiveTeamId(),
      toast: AppShell.toast,
      openModal: AppShell.openModal,
      closeModal: AppShell.closeModal,
      getOverlayVisible: AppOverlay.getOverlayVisible,
      setOverlayVisible: AppOverlay.setOverlayVisible,
      syncOverlayButton: AppOverlay.syncOverlayButton,
      pushAxisToOverlay: AppOverlay.pushAxisToOverlay,
      exportAsText: AppExport.exportAsText,
      exportAsImage: AppExport.exportAsImage
    });

    // 轴文件管理
    AppFiles.init({
      els,
      getTeam: () => team.slice(),
      getAxisData: AppAxisIO.currentAxisData,
      toast: AppShell.toast
    });

    // 统一编辑工作区入口（搜索 / 目标轴长 / 多选与右键工具）
    AppAxisEditor.init({
      els,
      getTeam: () => team.slice(),
      toast: AppShell.toast,
      promptDialog: AppShell.promptDialog,
      pushAxisUpdate: AppOverlay.pushAxisUpdate
    });

    // 操作录制：悬浮窗记录游戏按键 → 生成轴 → 进入工作区继续编辑
    AppRecorder.init({
      els,
      getTeam: () => team.slice(),
      toast: AppShell.toast,
      alertDialog: AppShell.alertDialog,
      confirmDialog: AppShell.confirmDialog,
      openModal: AppShell.openModal,
      closeModal: AppShell.closeModal,
      closeEditor: () => AppAxisEditor.close(),
      applyRecordedSteps,
      getSaveTeamId: () => AppTeams.getActiveTeamId(),
      saveDraftNow,
      getSaveGeneration: () => saveGeneration,
      getSaveIdentity: () => JSON.stringify([Timeline.getDocumentId(), Timeline.getRevision(),
        AppTeams.getActiveTeamId(), team, getAxisName(), getAxisSnapshot()])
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

    // 设置备份 / .wwteam 队伍文件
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
    window.addEventListener('pagehide', () => {
      if (AppUpdateData.isFrozen()) return;
      if (saveTimer !== null) saveDraftNow();
      UpdateData.flush();
    });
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
      applyAxisSettings({ characterModes: getCharacterModes() });
      applyAxisMeta(null);
      Timeline.clear();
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
      });
    }

    // 点击轴步骤查看详情（步骤自带 segment）
    els.timelineContainer.addEventListener('click', (e) => {
      const stepEl = e.target.closest('.tl-step');
      if (!stepEl) return;
      // 详情栏展开会同时压缩时间轴宽度和高度，待布局更新后再定位卡片。
      if (stepEl.classList.contains('time-block')) {
        AppStepPanel.locateStep(stepEl.dataset.segment, Number(stepEl.dataset.index), {
          details: true, inline: 'nearest'
        });
        return;
      }
      if (stepEl.dataset.segment && stepEl.dataset.segment !== Timeline.getActive()) {
        Timeline.setActive(stepEl.dataset.segment);
      }
      AppStepPanel.setSelectedIndex(parseInt(stepEl.dataset.index, 10));
      AppStepPanel.renderStepPanel();
      if ((!stepEl.classList.contains('lane-step') && !stepEl.classList.contains('keys-step')) ||
          els.panelStep.closest('.inspector').offsetWidth) {
        AppStepPanel.setInspectorTab('step');
      }
    });

    // 视图模式切换 (扁平 / 时间轴)
    els.modeToggle.addEventListener('click', (e) => {
      const btn = e.target.closest('.mode-btn');
      if (!btn) return;
      AppPractice.beforeViewChange();
      els.modeToggle.querySelectorAll('.mode-btn').forEach(b => b.classList.remove('active'));
      btn.classList.add('active');
      Timeline.setViewMode(btn.dataset.mode);
      AppAxisEditor.renderInline(els.timelineContainer);
      AppStepEdit.refresh();
      AppPractice.afterViewChange();
    });

    // 轴渲染回调: 双段数据变化后统一刷新
    Timeline.onChange(change => {
      AppAxisEditor.renderInline(els.timelineContainer);
      AppEditorLayout.syncSegment(els);
      AppSkillsPanel.render();
      AppShell.updateStatusBar();
      AppStepPanel.renderWarnings();
      AppStepPanel.renderStepPanel();
      if (change.viewOnly || restoring) return;
      scheduleSave();

      // 悬浮窗开着时实时同步（启动段 / 循环段一起推）
      if (AppOverlay.getOverlayVisible()) AppOverlay.pushAxisUpdate();
    });

    // 窗口内快捷键（不注册系统级全局热键）
    AppShortcuts.bindEvents();
    AppStepEdit.bindEvents();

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
    axisOptions.characterModes = getCharacterModes();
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
    AppRoster.syncTeam();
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
    const draft = AppTeams.restoreDraft(Storage.getDraft());
    // 暂时缺包也保留原 ID 和槽位，重新加载包后即可恢复显示。
    team = draft.team.filter(id => typeof id === 'string' && id).slice(0, 3);

    applyAxisSettings(draft.settings);
    if (draft.startupSteps.length || draft.loopSteps.length) {
      Timeline.load(
        { startupSteps: draft.startupSteps, loopSteps: draft.loopSteps },
        { active: draft.loopSteps.length ? 'loop' : 'startup' }
      );
    }
    applyAxisMeta(draft);
    return draft.startupSteps.length > 0 || draft.loopSteps.length > 0;
  }

  function scheduleSave() {
    if (restoring) return;
    saveGeneration++;
    clearTimeout(saveTimer);
    if (typeof AppShell !== 'undefined' && AppShell.markSaving) AppShell.markSaving();
    saveTimer = setTimeout(saveDraftNow, 300);
  }

  // 单一保存出口：草稿与当前队伍轴都写入成功后，状态栏才显示已保存
  function saveDraftNow() {
    // 保存现有快照不产生新编辑版本，不能使同版手动轴库请求失效。
    clearTimeout(saveTimer);
    saveTimer = null;
    const snapshot = getAxisSnapshot();
    const draftSaved = Storage.saveDraft({
      ...snapshot,
      team: team.slice(),
      teamId: AppTeams.getActiveTeamId()
    });
    const teamSaved = AppTeams.saveActiveAxis(snapshot) !== false;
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
      ...axisMeta
    };
  }

  // 切换队伍时载入该队伍的轴；null / 空轴 = 清空编辑器
  function applyStoredAxis(axis) {
    const startup = axis && Array.isArray(axis.startupSteps) ? axis.startupSteps : [];
    const loop = axis && Array.isArray(axis.loopSteps) ? axis.loopSteps : [];
    applyAxisMeta(axis);
    applyAxisSettings(axis ? axis.settings : null);
    Timeline.load(
      { startupSteps: startup, loopSteps: loop },
      { active: loop.length ? 'loop' : 'startup' }
    );
    AppSkillsPanel.render();
    AppRoster.refreshChainStatus();
    AppStepPanel.renderInspector();
    AppShell.updateStatusBar();
  }

  // v4 轴级元数据: 变量 / 具名条件 / 循环轮数
  function applyAxisMeta(source) {
    const data = source && typeof source === 'object' ? source : {};
    axisMeta = {
      loop: data.loop !== false,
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
  function getCharacterModes() {
    return CharacterModes.normalize(axisOptions.characterModes, team);
  }

  function setCharacterMode(id, mode) {
    if (!team.includes(id) || !CharacterModes.list(id).some(item => item.id === mode)) return;
    const modes = getCharacterModes();
    if (modes[id] === mode) return;
    axisOptions.characterModes = { ...modes, [id]: mode };
    AppSkillsPanel.render();
    AppRoster.refreshChainStatus();
    AppAxisEditor.renderInline(els.timelineContainer);
    AppStepPanel.renderWarnings();
    AppShell.updateStatusBar();
    scheduleSave();
  }

  function applyAxisSettings(settings) {
    const raw = settings && typeof settings === 'object' ? settings : {};
    axisOptions = {
      characterModes: CharacterModes.normalize(raw.characterModes, team),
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
    // 在 Timeline.load 广播前清掉上一份轴的覆盖。
    applyAxisMeta(null);
    applyAxisSettings({ characterModes: getCharacterModes() });
    Timeline.load(
      { startupSteps: steps, loopSteps: [] },
      { active: 'startup' }
    );
    AppSkillsPanel.render();
    AppStepPanel.renderInspector();
    AppShell.updateStatusBar();
    scheduleSave();
    AppAxisEditor.open();
    if (!AppOverlay.getOverlayVisible()) AppOverlay.pushAxisUpdate();
    return true;
  }

  // 导入 / 轴库载入: 一次性替换队伍 + 双段步骤 + 轴级设置
  function applyAxis(axis) {
    if (!axis) return;

    // 外部轴不覆盖当前队伍的存档：先保存当前队伍的编辑内容，再脱离「使用中队伍」
    if (typeof AppTeams !== 'undefined' && AppTeams.detachActive) {
      AppTeams.detachActive(true);
    }
    setTeam(axis.team);
    applyAxisMeta(axis);
    applyAxisSettings(axis.settings);
    Timeline.load(
      { startupSteps: axis.startupSteps, loopSteps: axis.loopSteps },
      { active: (axis.loopSteps && axis.loopSteps.length) ? 'loop' : 'startup' }
    );

    AppRoster.syncTeam();
    AppSkillsPanel.render();
    AppRoster.refreshChainStatus();
    AppTeamBar.render();
    AppStepPanel.renderInspector();
    AppShell.updateStatusBar();
  }

  /* ---------- 整体渲染 ---------- */

  function renderAll() {
    AppRoster.renderCategorySwitch();
    AppRoster.renderCharList();
    AppTeamBar.render();
    AppSkillsPanel.render();
    AppRoster.refreshChainStatus();
    AppAxisEditor.renderInline(els.timelineContainer);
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
    getCharacterModes, setCharacterMode,
    getAxisMeta: () => axisMeta
  };
})();

// 启动
document.addEventListener('DOMContentLoaded', () => {
  App.init();
});
