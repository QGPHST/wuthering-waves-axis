/* ============================================================
 * 鸣潮可视化排轴器 · 队伍编成与切换
 *
 * 多队伍管理:
 *   队伍列表弹窗 (modal-team-list)     切换 / 删除 / 从当前队伍新建
 *   队伍编成面板 (modal-team-manager)  最多 30 只队伍, 每队可命名 / 编辑角色 / 保存 / 删除
 *   角色选择弹窗 (modal-team-pick)     从全部角色中选择填充某队某槽位
 *
 * 存储:
 *   localStorage 键 wuthering_axis_teams_v1
 *     { teams: [{ id, name, members }], activeId }
 *   localStorage 键 wuthering_axis_team_axes_v1
 *     { [teamId]: { startupSteps, loopSteps, settings, variables, conditions, loopCount } }
 *   每只队伍独立一份轴，切换队伍时保存当前轴并载入目标队伍的轴。
 * ============================================================ */

const AppTeams = (function () {
  'use strict';

  const STORE_KEY = 'wuthering_axis_teams_v1';
  const AXES_KEY = 'wuthering_axis_team_axes_v1';
  const MAX_TEAMS = 30;
  const TEAM_SIZE = 3;

  let ctx = null;

  // 当前正在使用的队伍预设（null = 手动排的队伍）
  let activeTeam = null;

  // 无预设时的自定义显示名（空 = 显示「自定义队伍」）
  let customName = '';

  function init(bridge) {
    ctx = bridge;
    const store = loadStore();
    activeTeam = store.teams.find(t => t.id === store.activeId) || null;
    AppTeamManager.init({
      els: ctx.els,
      openModal: ctx.openModal,
      closeModal: ctx.closeModal,
      toast: ctx.toast,
      getStore: loadStore,
      saveStore,
      genId,
      getTeam: ctx.getTeam,
      saveTeam: (id, name) => saveTeam(id, name),
      deleteTeam: (id, silent) => deleteTeam(id, silent),
      activateNewTeam: id => activateNewTeam(id),
      openTeamList
    });
  }

  /* ---------- 存储 ---------- */

  function loadStore() {
    try {
      const raw = JSON.parse(localStorage.getItem(STORE_KEY) || 'null');
      if (raw && Array.isArray(raw.teams)) {
        return {
          teams: raw.teams,
          activeId: typeof raw.activeId === 'string' ? raw.activeId : null,
          // 1.1.0 存档没有 activeId 字段，用成员匹配兜底恢复「使用中」
          legacy: !('activeId' in raw)
        };
      }
    } catch { /* 损坏则重建 */ }
    return { teams: [], activeId: null, legacy: false };
  }

  function saveStore(store) {
    const prev = loadStore();
    const next = {
      teams: store && Array.isArray(store.teams) ? store.teams : prev.teams,
      activeId: store && store.activeId !== undefined ? store.activeId : prev.activeId
    };
    try {
      localStorage.setItem(STORE_KEY, JSON.stringify(next));
      return true;
    } catch (e) {
      console.warn('[Teams] 保存失败:', e);
      return false;
    }
  }

  /* ---------- 每队一份轴 ---------- */

  // 存档读写委托 team-axis.js（纯逻辑 + localStorage 容器，便于单测）
  const axisStore = TeamAxis.createStore(
    typeof localStorage !== 'undefined' ? localStorage : null,
    AXES_KEY
  );

  function getStoredAxis(teamId) {
    return axisStore.get(teamId);
  }

  function setStoredAxis(teamId, snapshot) {
    return axisStore.set(teamId, snapshot);
  }

  function removeStoredAxis(teamId) {
    return axisStore.remove(teamId);
  }

  // 保存「当前编辑器里的轴」到正在使用的队伍
  function saveActiveAxis(snapshot) {
    if (!activeTeam) return null;
    const store = loadStore();
    if (!store.teams.some(t => t.id === activeTeam.id)) return false;
    return setStoredAxis(activeTeam.id, snapshot);
  }

  function persistActiveAxis() {
    if (!activeTeam) return true;
    const snapshot = ctx && typeof ctx.getAxisSnapshot === 'function'
      ? ctx.getAxisSnapshot()
      : null;
    return saveActiveAxis(snapshot) !== false;
  }

  // 事务快照: 队伍与每队轴两个 localStorage 键 + 当前使用中状态
  function captureStoreSnapshot() {
    let teamsRaw = null;
    let axesRaw = null;
    try { teamsRaw = localStorage.getItem(STORE_KEY); } catch (err) { /* 快照失败按空处理 */ }
    try { axesRaw = localStorage.getItem(AXES_KEY); } catch (err) { /* 快照失败按空处理 */ }
    return {
      teamsRaw,
      axesRaw,
      activeTeam: activeTeam ? {
        id: activeTeam.id,
        name: activeTeam.name,
        members: Array.isArray(activeTeam.members) ? activeTeam.members.slice() : []
      } : null,
      customName
    };
  }

  function restoreStoreSnapshot(snapshot) {
    if (!snapshot) return false;
    let ok = true;
    try {
      if (snapshot.teamsRaw === null) localStorage.removeItem(STORE_KEY);
      else localStorage.setItem(STORE_KEY, snapshot.teamsRaw);
    } catch (err) {
      ok = false;
      console.warn('[Teams] 队伍回滚失败:', err);
    }
    try {
      if (snapshot.axesRaw === null) localStorage.removeItem(AXES_KEY);
      else localStorage.setItem(AXES_KEY, snapshot.axesRaw);
    } catch (err) {
      ok = false;
      console.warn('[Teams] 队伍轴回滚失败:', err);
    }
    activeTeam = snapshot.activeTeam ? {
      id: snapshot.activeTeam.id,
      name: snapshot.activeTeam.name,
      members: (snapshot.activeTeam.members || []).slice()
    } : null;
    customName = snapshot.customName || '';
    if (ctx) {
      renderTeamList();
      if (typeof AppTeamManager !== 'undefined' && AppTeamManager.isOpen()) AppTeamManager.render();
      syncTeamBarName();
      notifyName();
    }
    return ok;
  }

  function applyStoredAxis(teamId) {
    if (!ctx || typeof ctx.applyStoredAxis !== 'function') return;
    const axis = getStoredAxis(teamId);
    ctx.applyStoredAxis(TeamAxis.isEmpty(axis) ? null : axis);
  }

  function notifyName() {
    if (ctx && typeof ctx.onTeamNameChanged === 'function') {
      ctx.onTeamNameChanged(getActiveName());
    }
  }

  function getActiveName() {
    return teamBarValue();
  }

  function getActiveTeamId() {
    return activeTeam ? activeTeam.id : null;
  }

  /* ---------- 导入 / 导出（.wwteam） ---------- */

  function exportData() {
    return { teams: loadStore().teams.slice() };
  }

  // mode: merge（默认，同名覆盖 / 新名追加）或 replace（整体替换）
  function importData(incoming, mode) {
    const store = loadStore();
    const before = captureStoreSnapshot();
    // 导入会替换 / 合并队伍并清空当前激活队伍, 先把正在编辑的轴落盘
    if (!persistActiveAxis()) throw new Error('当前队伍轴保存失败，未执行导入');
    if (mode === 'replace') {
      const teams = (Array.isArray(incoming) ? incoming : [])
        .slice(0, MAX_TEAMS)
        .map((team, index) => ({
          id: genId(),
          name: String((team && team.name) || ('队伍 ' + (index + 1))).slice(0, 30),
          members: normalizeMembers(team && team.members)
        }));
      if (!saveStore({ teams, activeId: null }) || !axisStore.clear()) {
        restoreStoreSnapshot(before);
        throw new Error('队伍导入保存失败');
      }
      activeTeam = null;
      renderTeamList();
      if (AppTeamManager.isOpen()) AppTeamManager.render();
      syncTeamBarName();
      notifyName();
      return { added: teams.length, replaced: 0, warnings: [] };
    }

    const merged = TeamFile.merge(store.teams, incoming, MAX_TEAMS);
    if (!saveStore({ teams: merged.teams, activeId: null })) {
      restoreStoreSnapshot(before);
      throw new Error('队伍导入保存失败');
    }
    // 被覆盖成员的队伍原轴已不对应新成员，清掉对应轴存档
    const axes = axisStore.loadAll();
    (merged.replacedIds || []).forEach(id => { delete axes[id]; });
    if (!axisStore.saveAll(axes)) {
      restoreStoreSnapshot(before);
      throw new Error('队伍轴导入保存失败');
    }
    activeTeam = null;
    renderTeamList();
    if (AppTeamManager.isOpen()) AppTeamManager.render();
    syncTeamBarName();
    notifyName();
    return { added: merged.added, replaced: merged.replaced, warnings: merged.warnings };
  }

  function genId() {
    return 'team_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 6);
  }

  function normalizeMembers(members) {
    const list = Array.isArray(members) ? members.slice(0, TEAM_SIZE) : [];
    while (list.length < TEAM_SIZE) list.push(null);
    return list.map(id => (id && getChar(id) ? id : null));
  }

  /* ---------- 队伍列表弹窗 ---------- */

  function openTeamList() {
    if (!ctx) return;
    renderTeamList();
    ctx.openModal(ctx.els.modalTeamList);
  }

  function renderTeamList() {
    if (!ctx) return;
    AppTeamList.render({
      els: ctx.els,
      getTeam: ctx.getTeam,
      getStore: loadStore,
      getActiveId: () => (activeTeam ? activeTeam.id : null),
      teamBarValue,
      switchTeam,
      openManager,
      deleteTeam
    });
  }

  function switchTeam(id) {
    const store = loadStore();
    const team = store.teams.find(t => t.id === id);
    if (!team) return false;

    // 切换前先把当前轴存到正在使用的队伍
    persistActiveAxis();

    const members = team.members.filter(Boolean);
    activeTeam = { id: team.id, name: team.name, members: team.members.slice() };
    customName = '';
    saveStore({ teams: store.teams, activeId: team.id });

    ctx.applyTeam(members);
    applyStoredAxis(team.id);
    ctx.closeModal(ctx.els.modalTeamList);
    syncTeamBarName();
    notifyName();

    if (!members.length) {
      ctx.toast(`已切换到空队伍「${team.name}」，轴已清空`);
    } else {
      ctx.toast(`已切换到队伍「${team.name}」`);
    }
    return true;
  }

  // 新建队伍: 设为当前队伍并清空编辑器轴（旧队伍的轴仍保留在各自存档里）
  function activateNewTeam(id) {
    const store = loadStore();
    const team = store.teams.find(t => t.id === id);
    if (!team) return false;

    persistActiveAxis();
    removeStoredAxis(team.id);
    activeTeam = { id: team.id, name: team.name, members: team.members.slice() };
    customName = '';
    saveStore({ teams: store.teams, activeId: team.id });

    ctx.applyTeam(team.members.filter(Boolean));
    if (ctx.applyStoredAxis) ctx.applyStoredAxis(null);
    syncTeamBarName();
    notifyName();
    return true;
  }

  async function deleteTeam(id, silent) {
    const store = loadStore();
    const team = store.teams.find(t => t.id === id);
    if (!team) return;
    if (!silent) {
      const ok = await AppShell.confirmDialog(`删除队伍「${team.name}」?`, {
        title: '删除队伍',
        okText: '删除',
        danger: true
      });
      if (!ok) return;
    }
    const wasActive = !!(activeTeam && activeTeam.id === id);
    if (wasActive) persistActiveAxis();
    removeStoredAxis(id);
    saveStore({
      teams: store.teams.filter(t => t.id !== id),
      activeId: store.activeId === id ? null : store.activeId
    });
    if (wasActive) {
      activeTeam = null;
      syncTeamBarName();
      notifyName();
    }
    ctx.toast(`已删除队伍「${team.name}」`);
    renderTeamList();
    if (AppTeamManager.isOpen()) AppTeamManager.render();
  }

  /* ---------- 保存当前队伍（沿用队伍栏里的名字） ---------- */

  function sameMembers(a, b) {
    const listA = (a || []).filter(Boolean);
    const listB = (b || []).filter(Boolean);
    return listA.length === listB.length && listA.every((id, i) => id === listB[i]);
  }

  function saveCurrentTeam() {
    const cur = ctx.getTeam();
    if (!cur.length) {
      ctx.toast('当前队伍是空的，先在编辑轴页面选择角色');
      return;
    }

    // 名字优先级: 队伍栏输入框 > 正在使用的预设名 > 默认
    const rawName = ctx.els.teamBarName ? ctx.els.teamBarName.value.trim() : '';
    const store = loadStore();

    // 1) 正在使用某预设且成员没变 → 只更新名字
    if (activeTeam) {
      const current = store.teams.find(t => t.id === activeTeam.id);
      if (current && sameMembers(current.members, cur)) {
        const name = rawName || current.name;
        current.name = name;
        saveStore({ teams: store.teams, activeId: activeTeam.id });
        activeTeam.name = name;
        setStoredAxis(activeTeam.id, ctx.getAxisSnapshot ? ctx.getAxisSnapshot() : null);
        ctx.els.teamBarName.value = name;
        notifyName();
        ctx.toast(`已更新队伍「${name}」`);
        renderTeamList();
        return;
      }
    }

    // 2) 已有同名预设 → 用当前成员覆盖，轴也同步到该队伍
    const name = rawName || `队伍 ${store.teams.length + 1}`;
    const existing = store.teams.find(t => t.name === name);
    if (existing) {
      existing.members = normalizeMembers(cur);
      saveStore({ teams: store.teams, activeId: existing.id });
      activeTeam = { id: existing.id, name: existing.name, members: existing.members.slice() };
      customName = '';
      setStoredAxis(existing.id, ctx.getAxisSnapshot ? ctx.getAxisSnapshot() : null);
      ctx.els.teamBarName.value = existing.name;
      notifyName();
      ctx.toast(`已用当前队伍更新「${existing.name}」`);
      renderTeamList();
      return;
    }

    // 3) 新建（保存当前队伍 → 连同当前轴一起存为新队伍）
    if (store.teams.length >= MAX_TEAMS) {
      AppShell.alertDialog(`最多保存 ${MAX_TEAMS} 只队伍，请先删除不用的队伍`);
      return;
    }
    const team = { id: genId(), name, members: normalizeMembers(cur) };
    store.teams.push(team);
    saveStore({ teams: store.teams, activeId: team.id });
    activeTeam = { id: team.id, name: team.name, members: team.members.slice() };
    customName = '';
    setStoredAxis(team.id, ctx.getAxisSnapshot ? ctx.getAxisSnapshot() : null);
    ctx.els.teamBarName.value = team.name;
    notifyName();
    ctx.toast(`已保存队伍「${team.name}」`);
    renderTeamList();
  }

  /* ---------- 队伍编成面板（委托 app-team-manager.js） ---------- */

  function openManager(teamId) {
    AppTeamManager.open(teamId);
  }

  function saveTeam(id, name) {
    const store = loadStore();
    const team = store.teams.find(t => t.id === id);
    if (!team) return;
    team.name = String(name || '').trim() || '未命名队伍';
    saveStore(store);

    // 若是正在使用的队伍: 名称与成员一起同步到队伍栏
    if (activeTeam && activeTeam.id === id) {
      activeTeam.name = team.name;
      activeTeam.members = team.members.slice();
      const members = team.members.filter(Boolean);
      ctx.applyTeam(members);
      // 清空成员时同时清空主编辑区当前轴，避免展示已移除角色的旧排轴
      if (!members.length && ctx.applyStoredAxis) ctx.applyStoredAxis(null);
      syncTeamBarName();
      notifyName();
    }
    AppTeamManager.render();
    ctx.toast(`队伍「${team.name}」已保存`);
  }

  // 导入 / 载入外部轴时脱离当前队伍（不把外部轴写回原队伍）
  function detachActive(saveCurrent) {
    if (!activeTeam) return;
    if (saveCurrent) persistActiveAxis();
    activeTeam = null;
    const store = loadStore();
    saveStore({ teams: store.teams, activeId: null });
    syncTeamBarName();
    notifyName();
  }

  // 启动时按草稿队伍恢复「使用中」状态
  // activeId 优先；仅旧版存档（无 activeId 字段）才按成员匹配，避免导入轴被误绑回队伍
  function restoreActive(members) {
    const store = loadStore();
    let team = store.activeId ? store.teams.find(t => t.id === store.activeId) : null;
    if (!team && store.legacy && Array.isArray(members) && members.length) {
      team = store.teams.find(t => sameMembers(t.members, members)) || null;
    }
    if (team) {
      activeTeam = { id: team.id, name: team.name, members: team.members.slice() };
      saveStore({ teams: store.teams, activeId: team.id });
    } else {
      activeTeam = null;
      if (store.activeId) saveStore({ teams: store.teams, activeId: null });
    }
    syncTeamBarName();
    notifyName();
    return activeTeam;
  }

  /* ---------- 队伍栏名称同步与直接改名 ---------- */

  function teamBarValue() {
    if (activeTeam) return activeTeam.name;
    return customName || '自定义队伍';
  }

  function syncTeamBarName() {
    const el = ctx.els.teamBarName;
    if (!el) return;
    el.value = teamBarValue();
  }

  // 队伍被手动改动（拖拽 / 清空 / 选人）时调用: 与预设不一致则退出「使用中」状态
  function onTeamChanged() {
    const el = ctx.els.teamBarName;
    if (!el) return;
    if (!activeTeam) {
      el.value = customName || '自定义队伍';
      notifyName();
      return;
    }
    const cur = ctx.getTeam();
    const members = activeTeam.members.filter(Boolean);
    const same = members.length === cur.length && members.every((id, i) => cur[i] === id);
    if (!same) {
      // 先把当前轴存回原队伍，再退出「使用中」
      persistActiveAxis();
      activeTeam = null;
      const store = loadStore();
      saveStore({ teams: store.teams, activeId: null });
      el.value = customName || '自定义队伍';
      notifyName();
    } else {
      el.value = activeTeam.name;
      notifyName();
    }
  }

  // 在队伍栏直接改名: 有预设 → 改预设; 无预设且有角色 → 自动保存为新队伍
  function renameCurrentTeam(name) {
    const el = ctx.els.teamBarName;
    name = String(name || '').trim();
    if (!el) return;

    if (!name) {
      // 空名字回退
      el.value = teamBarValue();
      return;
    }

    if (activeTeam) {
      const store = loadStore();
      const team = store.teams.find(t => t.id === activeTeam.id);
      if (team) {
        team.name = name;
        saveStore(store);
        activeTeam.name = name;
        notifyName();
        ctx.toast(`队伍已改名「${name}」`);
      }
      el.value = name;
      return;
    }

    const cur = ctx.getTeam();
    if (!cur.length) {
      // 空队伍: 只记显示名, 加角色后再保存
      customName = name;
      el.value = name;
      notifyName();
      ctx.toast('当前队伍是空的：添加角色后，改名会自动保存为新队伍');
      return;
    }

    const store = loadStore();
    if (store.teams.length >= MAX_TEAMS) {
      AppShell.alertDialog(`最多保存 ${MAX_TEAMS} 只队伍，请先删除不用的队伍`);
      el.value = customName || '自定义队伍';
      return;
    }
    const team = { id: genId(), name, members: normalizeMembers(cur) };
    store.teams.push(team);
    saveStore({ teams: store.teams, activeId: team.id });
    activeTeam = { id: team.id, name, members: team.members.slice() };
    customName = '';
    setStoredAxis(team.id, ctx.getAxisSnapshot ? ctx.getAxisSnapshot() : null);
    el.value = name;
    notifyName();
    ctx.toast(`已把当前队伍保存为新队伍「${name}」`);
  }

  /* ---------- 事件 ---------- */

  function bindEvents() {
    const els = ctx.els;
    if (!els.btnTeamList) return;

    // 队伍栏: 打开队伍列表
    els.btnTeamList.addEventListener('click', openTeamList);

    // 队伍栏: 直接改名（回车或失焦生效）
    els.teamBarName.addEventListener('change', () => renameCurrentTeam(els.teamBarName.value));
    els.teamBarName.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        els.teamBarName.blur();
      }
    });
    els.teamBarName.addEventListener('focus', () => els.teamBarName.select());

    // 队伍列表弹窗
    els.teamListClose.addEventListener('click', () => ctx.closeModal(els.modalTeamList));
    els.modalTeamList.addEventListener('click', (e) => {
      if (e.target === els.modalTeamList) ctx.closeModal(els.modalTeamList);
    });
    els.teamListSaveCurrent.addEventListener('click', saveCurrentTeam);
    els.teamListOpenManager.addEventListener('click', () => openManager());

    // 队伍编成面板 / 选人弹窗（委托 app-team-manager.js）
    AppTeamManager.bindEvents();
  }

  return {
    init,
    bindEvents,
    openTeamList,
    openManager,
    onTeamChanged,
    exportData,
    importData,
    // 每队一份轴：切换 / 新建 / 启动恢复 / 轴快照
    switchTeam,
    activateNewTeam,
    restoreActive,
    detachActive,
    getActiveName,
    getActiveTeamId,
    saveActiveAxis,
    captureStoreSnapshot,
    restoreStoreSnapshot,
    getStoredAxis,
    saveCurrentTeam
  };
})();
