/* ============================================================
 * 鸣潮可视化排轴器 · 角色选择抽屉（1.1.0 C1）
 *
 * 统一工作区里的编队入口：
 *   角色搜索 / 筛选 / 详情、空槽选人、槽位更换、取消更换、槽位交换
 *   复用 AppRoster 详情与推荐、AppTeams 队伍列表 / 编成、
 *   AppTeamBar 的 dropToSlot / replaceSlot / swapSlots 写入队伍
 *
 * 独立模块：不改 Timeline / 模拟器 / 存储 / main.js 初始化；
 * 挂载时向队伍栏注入「编队」入口，DOMContentLoaded 自动 mount。
 * 视图与骨架委托 AppCharacterDrawerView，纯计算委托 CharacterDrawerModel。
 * ============================================================ */

const AppCharacterDrawer = (function () {
  'use strict';

  let mounted = false;
  let root = null;
  let trigger = null;
  let ui = {};
  let lastFocus = null;
  let avatarObserver = null;
  let closeCleanupTimer = null;
  let renderSig = '';

  const state = {
    open: false,
    keyword: '',
    filters: { role: '', weapon: '', rarity: '' },
    filtersOpen: false,
    targetSlot: -1,
    replacing: false,
    swapMode: false,
    swapFrom: -1
  };

  function t(key, params) {
    return typeof I18n !== 'undefined' ? I18n.t(key, params) : key;
  }

  function team() {
    if (typeof App !== 'undefined' && typeof App.getTeam === 'function') {
      const list = App.getTeam();
      return Array.isArray(list) ? list.slice(0, 3) : [];
    }
    return [];
  }

  function teamName() {
    if (typeof AppTeams !== 'undefined' && typeof AppTeams.getActiveName === 'function') {
      return AppTeams.getActiveName();
    }
    const input = document.getElementById('team-bar-name');
    return input ? input.value : t('自定义队伍');
  }

  function toast(message) {
    if (typeof AppShell !== 'undefined' && typeof AppShell.toast === 'function') {
      AppShell.toast(message);
    }
  }

  /* ---------- 挂载 ---------- */

  function injectTrigger(bar) {
    if (!bar) return;
    const existing = bar.querySelector('#btn-open-character-drawer');
    if (existing) { trigger = existing; return; }
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.id = 'btn-open-character-drawer';
    btn.className = 'btn ghost cd-trigger';
    btn.textContent = t('编队');
    btn.title = t('编队：添加、更换或交换队伍角色');
    btn.setAttribute('aria-haspopup', 'dialog');
    btn.setAttribute('aria-expanded', 'false');
    const slots = bar.querySelector('#team-slots');
    if (slots) slots.insertAdjacentElement('afterend', btn);
    else bar.appendChild(btn);
    trigger = btn;
  }

  function buildRoot(app) {
    root = document.createElement('div');
    root.className = 'cd-root cd-idle';
    root.id = 'character-drawer-root';
    root.inert = true;
    root.setAttribute('aria-hidden', 'true');
    root.innerHTML = AppCharacterDrawerView.skeleton();
    app.appendChild(root);
    ui = AppCharacterDrawerView.collect(root);
  }

  /* 抽屉头像懒加载：只解码列表视口附近的角色，关闭后释放节点与图片 */
  function loadAvatar(img) {
    if (!img || !img.dataset.src) return;
    img.src = img.dataset.src;
  }

  function disconnectAvatarObserver() {
    if (avatarObserver) {
      avatarObserver.disconnect();
      avatarObserver = null;
    }
  }

  function observeAvatars() {
    disconnectAvatarObserver();
    if (!ui.list) return;
    const imgs = Array.from(ui.list.querySelectorAll('img[data-src]'));
    if (!imgs.length) return;
    if (typeof IntersectionObserver !== 'function') {
      imgs.forEach(loadAvatar);
      return;
    }
    avatarObserver = new IntersectionObserver(entries => {
      entries.forEach(entry => {
        if (!entry.isIntersecting) return;
        loadAvatar(entry.target);
        avatarObserver.unobserve(entry.target);
      });
    }, { root: ui.list, rootMargin: '160px 0px' });
    imgs.forEach(img => avatarObserver.observe(img));
  }

  function scheduleCloseCleanup() {
    clearTimeout(closeCleanupTimer);
    // 等滑出动画结束再释放列表 DOM / 图片，保留关闭时的视觉过渡
    closeCleanupTimer = setTimeout(() => {
      closeCleanupTimer = null;
      if (state.open || !root) return;
      disconnectAvatarObserver();
      // 打开时会完整重绘，空闲态清空列表 / 槽位 / 筛选，释放隐藏面板的节点与图片
      [ui.list, ui.slots, ui.context, ui.filters].forEach(el => { if (el) el.innerHTML = ''; });
      renderSig = '';
      root.classList.add('cd-idle');
    }, 240);
  }

  function mount() {
    if (mounted) return true;
    const app = document.querySelector('.app') || document.body;
    const bar = document.getElementById('team-bar');
    if (!app || !bar) return false;
    mounted = true;
    buildRoot(app);
    injectTrigger(bar);
    bindEvents();
    watchEditor();
    return true;
  }

  /* ---------- 打开 / 关闭 ---------- */

  function resetTarget() {
    state.targetSlot = -1;
    state.replacing = false;
    state.swapMode = false;
    state.swapFrom = -1;
  }

  function isStudio() {
    return typeof AppEditorLayout === 'undefined' || typeof AppEditorLayout.isStudio !== 'function'
      ? true
      : AppEditorLayout.isStudio();
  }

  function open(options) {
    if (!mounted && !mount()) return false;
    if (!isStudio()) return false;
    if (typeof SkillsBranches !== 'undefined') SkillsBranches.close();
    const opts = options && typeof options === 'object' ? options : {};
    lastFocus = document.activeElement;
    clearTimeout(closeCleanupTimer);
    closeCleanupTimer = null;
    state.open = true;
    state.keyword = '';
    state.filters = { role: '', weapon: '', rarity: '' };
    state.filtersOpen = false;
    resetTarget();
    const slot = Number.isInteger(opts.slot) && opts.slot >= 0 && opts.slot < 3 ? opts.slot : -1;
    if (slot >= 0) {
      state.targetSlot = slot;
      state.replacing = !!team()[slot];
    }
    if (ui.search) ui.search.value = '';
    // 从空闲态恢复显示：用空骨架先完成一帧样式刷新，再添加 on 并重绘，保留滑入过渡且避免同步布局拖慢动画
    const wasIdle = root.classList.contains('cd-idle');
    root.classList.remove('cd-idle');
    if (wasIdle) void root.offsetWidth;
    root.classList.add('on');
    root.inert = false;
    root.setAttribute('aria-hidden', 'false');
    if (trigger) trigger.setAttribute('aria-expanded', 'true');
    render();
    if (typeof requestAnimationFrame === 'function') {
      requestAnimationFrame(() => { if (ui.search) ui.search.focus(); });
    }
    return true;
  }

  // 队伍栏槽位点击入口：空槽选人 / 已选角色进入更换（可取消，不改队伍）
  function openForSlot(slotIndex) {
    const index = Number(slotIndex);
    if (!Number.isInteger(index) || index < 0 || index >= 3) return false;
    return open({ slot: index });
  }

  function close() {
    if (!state.open || !root) return;
    state.open = false;
    resetTarget();
    root.classList.remove('on');
    root.inert = true;
    root.setAttribute('aria-hidden', 'true');
    if (trigger) trigger.setAttribute('aria-expanded', 'false');
    if (lastFocus && typeof lastFocus.focus === 'function' && lastFocus.isConnected) {
      try { lastFocus.focus(); } catch { /* 焦点目标已不可用 */ }
    }
    lastFocus = null;
    scheduleCloseCleanup();
  }

  function isOpen() {
    return state.open;
  }

  function renderSignature() {
    const lang = typeof I18n !== 'undefined' ? I18n.getLang() : 'zh';
    const pack = typeof CharacterPacks !== 'undefined' && CharacterPacks.getRevision
      ? CharacterPacks.getRevision() : 0;
    return JSON.stringify([
      state.keyword, state.filters, state.filtersOpen, state.targetSlot, state.replacing,
      state.swapMode, state.swapFrom, team(), teamName(), lang, pack
    ]);
  }

  function render() {
    if (!root) return;
    const sig = renderSignature();
    // 快速重复打开时上一次关闭清理尚未执行，数据未变直接复用列表 DOM，避免反复重建 61 张卡与头像
    if (sig === renderSig && !root.classList.contains('cd-idle') &&
        ui.list && ui.list.childElementCount) {
      return;
    }
    AppCharacterDrawerView.render(ui, state, { teamName: teamName() });
    renderSig = sig;
    if (state.open) observeAvatars();
  }

  /* ---------- 交互 ---------- */

  function onSlotClick(index) {
    const list = team();
    if (state.swapMode) {
      if (!list[index]) { toast(t('只能与已有角色的槽位交换')); return; }
      if (state.swapFrom < 0) { state.swapFrom = index; render(); return; }
      if (state.swapFrom === index) { state.swapFrom = -1; render(); return; }
      const plan = CharacterDrawerModel.planSwap(list, state.swapFrom, index);
      if (!plan.ok) { state.swapFrom = -1; render(); return; }
      const from = state.swapFrom;
      state.swapMode = false;
      state.swapFrom = -1;
      if (typeof AppTeamBar !== 'undefined' && typeof AppTeamBar.swapSlots === 'function') {
        AppTeamBar.swapSlots(from, index);
      }
      render();
      return;
    }
    state.targetSlot = index;
    state.replacing = !!list[index];
    state.swapMode = false;
    state.swapFrom = -1;
    render();
  }

  function onPick(charId) {
    const list = team();
    const plan = CharacterDrawerModel.planSelect(list, state.swapMode ? -1 : state.targetSlot, charId);
    if (!plan.ok) {
      if (plan.reason === 'in-team') {
        toast(t('已在 {slot} 号位，可用「交换槽位」调整顺序', { slot: plan.slot + 1 }));
      } else if (plan.reason === 'full') {
        toast(t('队伍已满，请点击槽位更换角色'));
      }
      return;
    }
    if (plan.action === 'replace') {
      const slot = plan.slot;
      resetTarget();
      if (typeof AppTeamBar !== 'undefined' && typeof AppTeamBar.replaceSlot === 'function') {
        AppTeamBar.replaceSlot(charId, slot);
      }
      render();
      return;
    }
    const wasTarget = state.targetSlot >= 0;
    const slot = wasTarget ? state.targetSlot : plan.slot;
    if (typeof AppTeamBar !== 'undefined' && typeof AppTeamBar.dropToSlot === 'function') {
      AppTeamBar.dropToSlot(charId, slot);
    }
    if (wasTarget) {
      const next = CharacterDrawerModel.firstEmptySlot(team());
      state.targetSlot = next >= 0 ? next : -1;
      state.replacing = false;
    } else {
      state.targetSlot = -1;
      state.replacing = false;
    }
    render();
  }

  function cancelTarget() {
    const wasReplacing = state.replacing;
    state.targetSlot = -1;
    state.replacing = false;
    render();
    toast(wasReplacing ? t('已取消更换') : t('已取消选人'));
  }

  function removeTargetSlot() {
    const index = state.targetSlot;
    const id = index >= 0 ? team()[index] : '';
    if (!id) return;
    const char = getChar(id);
    const name = char ? char.name : id;
    state.targetSlot = -1;
    state.replacing = false;
    if (typeof AppRoster !== 'undefined' && typeof AppRoster.toggleChar === 'function') {
      AppRoster.toggleChar(id);
    }
    render();
    toast(t('已移出 {name}', { name }));
  }

  function toggleSwap() {
    if (state.swapMode) {
      state.swapMode = false;
      state.swapFrom = -1;
      render();
      return;
    }
    if (team().filter(Boolean).length < 2) {
      toast(t('至少需要 2 名角色才能交换'));
      return;
    }
    state.targetSlot = -1;
    state.replacing = false;
    state.swapMode = true;
    state.swapFrom = -1;
    render();
  }

  function cancelSwap() {
    state.swapMode = false;
    state.swapFrom = -1;
    render();
  }

  function toggleFilters() {
    state.filtersOpen = !state.filtersOpen;
    render();
  }

  function setFilter(key, value) {
    state.filters[key] = value;
    render();
  }

  function clearSearch() {
    state.keyword = '';
    if (ui.search) ui.search.value = '';
    render();
  }

  function clearFilters() {
    state.filters = { role: '', weapon: '', rarity: '' };
    state.keyword = '';
    if (ui.search) ui.search.value = '';
    render();
  }

  function openDetail(charId) {
    if (typeof AppRoster !== 'undefined' && typeof AppRoster.openCharDetail === 'function') {
      AppRoster.openCharDetail(charId);
    }
  }

  function openRecommend() {
    const slot = state.targetSlot >= 0 && !state.replacing ? state.targetSlot : -1;
    if (typeof AppRoster !== 'undefined' && typeof AppRoster.openRecommendModal === 'function') {
      AppRoster.openRecommendModal(slot);
    }
  }

  function openTeamList() {
    if (typeof AppTeams !== 'undefined' && typeof AppTeams.openTeamList === 'function') {
      AppTeams.openTeamList();
    }
  }

  function openTeamManager() {
    if (typeof AppTeams !== 'undefined' && typeof AppTeams.openManager === 'function') {
      AppTeams.openManager();
    }
  }

  function onTeamChanged() {
    if (!state.open) return;
    const list = team();
    if (state.swapMode) {
      if (list.filter(Boolean).length < 2) { state.swapMode = false; state.swapFrom = -1; }
      else if (state.swapFrom >= 0 && !list[state.swapFrom]) state.swapFrom = -1;
    } else if (state.targetSlot >= 0) {
      if (state.replacing && !list[state.targetSlot]) { state.targetSlot = -1; state.replacing = false; }
      else if (!state.replacing && list[state.targetSlot]) { state.targetSlot = -1; }
    }
    render();
  }

  /* ---------- 事件 ---------- */

  function findFocusable() {
    if (!ui.drawer) return [];
    return Array.from(ui.drawer.querySelectorAll(
      'button:not([disabled]), input:not([disabled]), [tabindex]:not([tabindex="-1"])'
    )).filter(node => node.offsetParent !== null || node === document.activeElement);
  }

  function hasModalOpen() {
    if (typeof AppDialogs !== 'undefined' && typeof AppDialogs.isOpen === 'function' && AppDialogs.isOpen()) return true;
    return !!document.querySelector('.modal-overlay.on');
  }

  function onKeyDown(e) {
    if (!state.open) return;
    if (hasModalOpen()) return;
    if (e.key === 'Escape') {
      if (e.defaultPrevented) return;
      if (e.target === ui.search && state.keyword.trim()) {
        e.preventDefault();
        e.stopPropagation();
        clearSearch();
        return;
      }
      e.preventDefault();
      e.stopPropagation();
      close();
      return;
    }
    if (e.key === 'Tab') {
      const items = findFocusable();
      if (!items.length) return;
      const first = items[0];
      const last = items[items.length - 1];
      if (e.shiftKey && document.activeElement === first) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault();
        first.focus();
      }
    }
  }

  function onClick(e) {
    if (!state.open) return;
    const target = e.target;
    if (!target || typeof target.closest !== 'function') return;
    if (target.closest('.cd-backdrop') || target.closest('#cd-close-btn') || target.closest('#cd-done')) {
      close();
      return;
    }
    if (target.closest('#cd-swap-btn')) { toggleSwap(); return; }
    if (target.closest('#cd-search-clear')) {
      clearSearch();
      if (ui.search) ui.search.focus();
      return;
    }
    if (target.closest('.cd-cancel-target')) { cancelTarget(); return; }
    if (target.closest('.cd-cancel-swap')) { cancelSwap(); return; }
    if (target.closest('.cd-remove-slot')) { removeTargetSlot(); return; }
    if (target.closest('#cd-filter-toggle')) { toggleFilters(); return; }
    if (target.closest('[data-cd-action="clear-filters"]')) { clearFilters(); return; }
    if (target.closest('[data-cd-action="clear-search"]')) { clearSearch(); return; }
    const filterBtn = target.closest('.cd-filter-btn');
    if (filterBtn) { setFilter(filterBtn.dataset.cdFilter, filterBtn.dataset.cdValue || ''); return; }
    const slotBtn = target.closest('.cd-slot');
    if (slotBtn) { onSlotClick(Number(slotBtn.dataset.cdSlot)); return; }
    const detailBtn = target.closest('.cd-char-detail');
    if (detailBtn) { openDetail(detailBtn.dataset.cdDetail); return; }
    const pickBtn = target.closest('.cd-char-main');
    if (pickBtn && !pickBtn.disabled) { onPick(pickBtn.dataset.cdPick); return; }
    if (target.closest('#cd-recommend')) { openRecommend(); return; }
    if (target.closest('#cd-team-list')) { openTeamList(); return; }
    if (target.closest('#cd-team-manager')) { openTeamManager(); return; }
  }

  function onInput(e) {
    if (!state.open || !e.target || e.target !== ui.search) return;
    state.keyword = e.target.value;
    AppCharacterDrawerView.updateSearchClear(ui, state.keyword);
    render();
  }

  function watchEditor() {
    const editor = document.querySelector('.page-editor');
    if (!editor || typeof MutationObserver !== 'function') return;
    const observer = new MutationObserver(() => {
      if (!state.open) return;
      if (!editor.classList.contains('active') || !isStudio()) close();
    });
    observer.observe(editor, { attributes: true, attributeFilter: ['class', 'data-layout'] });
  }

  function bindEvents() {
    root.addEventListener('click', onClick);
    root.addEventListener('input', onInput);
    document.addEventListener('keydown', onKeyDown, true);
    document.addEventListener('click', e => {
      if (!state.open || !e.target || typeof e.target.closest !== 'function') return;
      if (e.target.closest('.nav-item, [data-editor-layout]')) close();
    }, true);
    if (trigger) trigger.addEventListener('click', () => {
      if (state.open) close();
      else open();
    });
    document.addEventListener('ww:team-changed', onTeamChanged);
    document.addEventListener('ww:language-changed', () => {
      if (!root) return;
      if (trigger) trigger.textContent = t('编队');
      if (state.open) render();
    });
  }

  function refresh() {
    if (state.open) render();
  }

  function getState() {
    return Object.assign({}, state, { filters: Object.assign({}, state.filters) });
  }

  // 在 index.html 末尾自动挂载；也可由上层显式调用 mount()
  if (typeof document !== 'undefined') {
    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', () => mount(), { once: true });
    } else {
      Promise.resolve().then(() => mount());
    }
  }

  return {
    mount,
    open,
    openForSlot,
    close,
    refresh,
    isOpen,
    getState
  };
})();
