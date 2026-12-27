/* ============================================================
 * 鸣潮可视化排轴器 · 统一编辑工作区入口
 *
 * 经典「编辑轴」按钮与旧面板调用方都进入同一工作区：
 *   渲染 / 搜索 / 目标轴长 / 多选批量 / 右键工具 / 缩放
 * 角色、技能、试播、录制、轴库与悬浮窗入口由工作区各模块提供。
 * ============================================================ */

const AppAxisEditor = (function () {
  'use strict';

  let ctx = null;

  // 目标轴长（秒），默认 30s（鸣潮轴普遍 ≤30s）
  const TARGET_KEY = 'wwaxis_target_length';
  let targetLength = readTargetLength();

  function readTargetLength() {
    try {
      const value = Number(localStorage.getItem(TARGET_KEY));
      if (Number.isFinite(value) && value >= 1 && value <= 120) return value;
    } catch (err) { /* 隐私模式忽略 */ }
    return 30;
  }

  function getTargetLength() { return targetLength; }

  // 轴内搜索关键字（重新渲染后自动恢复高亮）
  let searchKeyword = '';
  let searchHits = [];
  let searchHitIndex = -1;

  function init(bridge) {
    ctx = bridge;
    targetLength = readTargetLength();
    if (ctx.els.aeTargetLength) ctx.els.aeTargetLength.value = targetLength;

    // 工具层（多选条 / 右键菜单 / 缩放平移）
    AppAxisEditorTools.init({
      els: ctx.els,
      isOpen: () => studioActive(),
      toast: ctx.toast,
      promptDialog: ctx.promptDialog,
      getTeam: () => ctx.getTeam(),
      refreshTimeline,
      scrollTimelineEnd
    });
  }

  /* ---------- 打开 / 关闭 ---------- */

  function studioActive() {
    return AppEditorLayout.isStudio() && !!ctx.els.timelineContainer.closest('.page-editor.active');
  }

  function renderInline(container) {
    if (!container) return;
    Timeline.render(container);
    TimelineSummary.updateTarget(container, targetLength);
    if (AppEditorLayout.isStudio()) {
      if (searchKeyword) applySearch(searchKeyword);
      else if (ctx.els.aeStepSearchCount) ctx.els.aeStepSearchCount.textContent = '';
      AppAxisEditorTools.renderSelectionBar();
    }
  }

  function syncLayout() {
    AppAxisEditorTools.hideStepMenu();
    AppAxisEditorTools.renderSelectionBar();
    AppAxisEditorTools.applyZoom();
    if (searchKeyword) {
      if (ctx.els.aeStepSearch) ctx.els.aeStepSearch.value = '';
      applySearch('');
      renderInline(ctx.els.timelineContainer);
    }
  }

  // 经典布局的「编辑轴」与旧面板调用方：统一切到同一队伍的工作区。
  function open() {
    if (!AppEditorLayout.isStudio()) {
      AppEditorLayout.openStudio();
      return;
    }
    if (!studioActive()) AppShell.showPage('editor');
  }

  // 旧面板关闭调用方（例如录制开始前收起编辑界面）：只清理临时浮层。
  function close() {
    AppAxisEditorTools.hideStepMenu();
  }

  function onKey(e) {
    if (e.defaultPrevented || e.isComposing || e.keyCode === 229 ||
        e.target.isContentEditable || !studioActive()) return;
    if ((typeof AppDialogs !== 'undefined' && AppDialogs.isOpen()) ||
        document.querySelector('.modal-overlay.on') ||
        (typeof AppCharacterDrawer !== 'undefined' && AppCharacterDrawer.isOpen()) ||
        AppStepPanel.isCapturing() || AppSettings.isCapturing()) return;

    // 搜索框内 Esc = 清空搜索, 不关闭其他界面；无搜索内容时继续处理下一层
    if (e.key === 'Escape' && e.target === ctx.els.aeStepSearch &&
        (ctx.els.aeStepSearch.value || searchKeyword)) {
      e.preventDefault();
      ctx.els.aeStepSearch.value = '';
      updateSearch();
      return;
    }
    // 其他输入框 / 下拉内的 Esc 保留原生行为，避免误清多选
    if (e.key === 'Escape' && AppShortcuts.isTyping(e.target) && e.target !== ctx.els.aeStepSearch) return;

    // Delete = 删除所选（焦点在输入框时交给原生行为）
    if ((e.key === 'Delete' || e.key === 'Backspace') && !AppShortcuts.isTyping(e.target) &&
        !AppAxisEditorTools.isMenuOpen()) {
      if (Timeline.getSelection().length) {
        e.preventDefault();
        const removed = Timeline.removeSelected();
        ctx.toast(`已删除所选 ${removed} 步`);
        return;
      }
    }

    if (e.key === 'Escape') {
      if (AppAxisEditorTools.isMenuOpen()) {
        AppAxisEditorTools.hideStepMenu();
        e.preventDefault();
        return;
      }
      if (searchKeyword) {
        ctx.els.aeStepSearch.value = '';
        updateSearch();
        e.preventDefault();
        return;
      }
      if (Timeline.getSelection().length) {
        Timeline.clearSelection();
        e.preventDefault();
      }
    }
  }

  /* ---------- 时间轴刷新 / 滚动 ---------- */

  function refreshTimeline() {
    renderInline(ctx.els.timelineContainer);
  }

  function scrollTimelineEnd() {
    const el = ctx.els.timelineContainer;
    if (el) el.scrollLeft = el.scrollWidth;
  }

  /* ---------- 轴内搜索 ---------- */

  function searchBox() {
    return ctx.els.timelineContainer;
  }

  // 按步骤数据生成检索文本（角色 / 动作 / 注释 / 提示 / 按键），不依赖当前渲染节点
  function searchTextOf(step) {
    if (!step || typeof step !== 'object') return '';
    const flat = typeof StepModel !== 'undefined' ? StepModel.flatten(step) : step;
    const parts = [];
    if (flat.type === 'note') parts.push(flat.text || '');
    else if (flat.type === 'switch') {
      const char = typeof getChar === 'function' ? getChar(flat.to) : null;
      parts.push('切换', char?.name || flat.to || '');
    } else {
      const char = typeof getChar === 'function' ? getChar(flat.charId) : null;
      const action = (typeof stepActionLabel === 'function' ? stepActionLabel(flat) : '') ||
        ACTION_LABEL[flat.action] || flat.action || '';
      parts.push(char?.name || flat.charId || '', action);
      if (typeof I18n !== 'undefined') parts.push(I18n.t(action));
    }
    parts.push(flat.hint || '');
    try { parts.push(AppSettingsInput.stepKeyLabel(flat, ctx.getTeam()) || ''); } catch (err) { /* 忽略键位 */ }
    return parts.filter(Boolean).join(' ').toLowerCase();
  }

  // 两段按文档顺序收集命中，每个命中以「段 + 原始索引」区分
  function collectHits() {
    const query = searchKeyword.toLowerCase();
    if (!query) return [];
    const hits = [];
    Timeline.SEGMENTS.forEach(segment => {
      const list = segment === 'startup' ? Timeline.getStartupSteps() : Timeline.getLoopSteps();
      list.forEach((step, index) => { if (searchTextOf(step).includes(query)) hits.push({ segment, index }); });
    });
    return hits;
  }

  const hitKey = hit => (hit ? hit.segment + ':' + hit.index : '');

  // 只改高亮类名与计数，不写轴、不产生历史或草稿
  function applySearch(keyword) {
    const next = String(keyword || '').trim();
    if (next !== searchKeyword) { searchKeyword = next; searchHitIndex = -1; }
    searchHits = collectHits();
    if (searchHitIndex >= searchHits.length) searchHitIndex = -1;
    const box = searchBox();
    if (!box) return 0;

    const query = searchKeyword.toLowerCase();
    const keys = new Set(searchHits.map(hitKey));
    const current = hitKey(searchHits[searchHitIndex]);
    box.querySelectorAll('.tl-step').forEach(el => {
      const key = el.dataset.segment + ':' + el.dataset.index;
      const hit = !!query && keys.has(key);
      el.classList.toggle('search-hit', hit);
      el.classList.toggle('search-dim', !!query && !hit);
      el.classList.toggle('search-current', hit && key === current);
    });
    if (ctx.els.aeStepSearchCount) {
      ctx.els.aeStepSearchCount.textContent = query ? `${searchHits.length} 处` : '';
    }
    return searchHits.length;
  }

  // 进入搜索时暂时退出长轴虚拟渲染，保证虚拟列表外的末步也能命中；清空后恢复
  function updateSearch() {
    const value = ctx.els.aeStepSearch.value.trim();
    const searching = !!value;
    const wasSearching = !!searchKeyword;
    searchKeyword = value;
    searchHitIndex = -1;
    if (!searching) searchHits = [];
    if (searching !== wasSearching) {
      refreshTimeline();
      return;
    }
    applySearch(value);
  }

  // 回车逐一定位全部命中（含另一段与虚拟列表之外的末步），同步当前段、指针与详情
  function locateHit() {
    const keyword = ctx.els.aeStepSearch ? ctx.els.aeStepSearch.value.trim() : '';
    if (keyword !== searchKeyword) { searchKeyword = keyword; searchHitIndex = -1; }
    searchHits = collectHits();
    if (!searchHits.length) {
      applySearch(searchKeyword);
      return false;
    }
    searchHitIndex = (searchHitIndex + 1) % searchHits.length;
    const hit = searchHits[searchHitIndex];
    if (Timeline.getActive() !== hit.segment) Timeline.setActive(hit.segment);
    applySearch(searchKeyword);
    AppStepPanel.locateStep(hit.segment, hit.index);
    return true;
  }

  /* ---------- 目标轴长 ---------- */

  function setTargetLength() {
    const input = ctx.els.aeTargetLength;
    let value = parseInt(input.value, 10);
    if (!Number.isFinite(value) || value < 1) value = 30;
    if (value > 120) value = 120;
    targetLength = value;
    input.value = value;
    try { localStorage.setItem(TARGET_KEY, String(value)); } catch (err) { /* 隐私模式忽略 */ }
    TimelineSummary.updateTarget(ctx.els.timelineContainer, value);
    if (typeof ctx.pushAxisUpdate === 'function') ctx.pushAxisUpdate();
    ctx.toast(`目标轴长已设为 ${value}s`);
  }

  /* ---------- 事件 ---------- */

  function bindEvents() {
    const els = ctx.els;
    if (els.btnOpenAxisEditor) els.btnOpenAxisEditor.addEventListener('click', open);
    AppAxisEditorTools.bindSelectionBar();

    // 输入即高亮，回车逐个定位。输入法确认候选词时保留原生行为。
    if (els.aeStepSearch) {
      els.aeStepSearch.addEventListener('input', updateSearch);
      els.aeStepSearch.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' && !e.defaultPrevented && !e.isComposing && e.keyCode !== 229) {
          e.preventDefault();
          locateHit();
        }
      });
    }

    // 队伍 / 图标风格变化时刷新当前时间轴
    document.addEventListener('ww:team-changed', () => {
      if (AppEditorLayout.isStudio()) renderInline(ctx.els.timelineContainer);
    });
    document.addEventListener('ww:icon-style-changed', () => {
      if (AppEditorLayout.isStudio()) renderInline(ctx.els.timelineContainer);
    });

    // 时间轴：滚轮缩放 + 左键拖拽平移 + 右键步骤菜单 + 主题化悬停提示
    AppAxisEditorTools.bindTimelineTools();
    if (typeof AppTimelineTooltip !== 'undefined') {
      AppTimelineTooltip.bind(els.timelineContainer, els.timelineTooltip);
    }

    if (els.aeTargetLength) {
      els.aeTargetLength.addEventListener('change', setTargetLength);
      els.aeTargetLength.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') { e.preventDefault(); setTargetLength(); }
      });
    }

    document.addEventListener('keydown', onKey);
  }

  return {
    init,
    bindEvents,
    renderInline,
    syncLayout,
    open,
    close,
    getTargetLength
  };
})();
