/* ============================================================
 * 鸣潮可视化排轴器 · 本地存储封装
 * localStorage 管理: 草稿、轴库、设置
 * ============================================================ */

const Storage = (function () {

  const KEYS = {
    DRAFT:   'wuthering_axis_draft_v1',
    LIB:     'wuthering_axis_lib_v1',
    SETTING: 'wuthering_axis_settings_v1',
    GROUPS:  'wuthering_axis_groups_v1'
  };

  // 1.1.0 数据保护：把业务键写入通知给 UpdateData 持续同步（未加载时安全跳过）
  function notifyUpdateData(key) {
    try {
      if (typeof UpdateData !== 'undefined' && UpdateData && typeof UpdateData.notifyWrite === 'function') {
        UpdateData.notifyWrite(key);
      }
    } catch (err) { /* 通知失败不影响本地写入 */ }
  }

  function safeGet(key, fallback) {
    try {
      const raw = localStorage.getItem(key);
      return raw ? JSON.parse(raw) : fallback;
    } catch (e) {
      console.warn('[Storage] 读取失败:', key, e);
      return fallback;
    }
  }

  function safeSet(key, val) {
    try {
      localStorage.setItem(key, JSON.stringify(val));
      notifyUpdateData(key);
      return true;
    } catch (e) {
      console.warn('[Storage] 写入失败:', key, e);
      return false;
    }
  }

  /* ---------- 草稿 ---------- */
  // 结构: { startupSteps, loopSteps, team, teamId, settings, variables, conditions, loop, loopCount }
  // 旧草稿的 steps 自动迁移到 loopSteps
  function getDraft() {
    const raw = safeGet(KEYS.DRAFT, null);
    const draft = raw && typeof raw === 'object' ? raw : {};

    let startupSteps = Array.isArray(draft.startupSteps) ? draft.startupSteps : [];
    let loopSteps = Array.isArray(draft.loopSteps) ? draft.loopSteps : null;
    if (loopSteps === null) {
      loopSteps = Array.isArray(draft.steps) ? draft.steps : [];
    }

    return {
      startupSteps,
      loopSteps,
      team: Array.isArray(draft.team) ? draft.team : [],
      // undefined 表示旧草稿，null 表示已明确脱离队伍。
      teamId: typeof draft.teamId === 'string' ? draft.teamId : (draft.teamId === null ? null : undefined),
      loop: draft.loop !== false,
      settings: draft.settings && typeof draft.settings === 'object' ? draft.settings : null,
      // v4: 变量 / 条件 / 循环轮数
      variables: draft.variables && typeof draft.variables === 'object' ? draft.variables : {},
      conditions: Array.isArray(draft.conditions) ? draft.conditions : [],
      loopCount: Number.isFinite(draft.loopCount) ? draft.loopCount : 0
    };
  }

  // 省略 settings / v4 字段时沿用草稿里已有的值
  function saveDraft(data) {
    const source = data && typeof data === 'object' ? data : {};
    const prev = getDraft();
    return safeSet(KEYS.DRAFT, {
      startupSteps: Array.isArray(source.startupSteps) ? source.startupSteps : [],
      loopSteps: Array.isArray(source.loopSteps) ? source.loopSteps : [],
      team: Array.isArray(source.team) ? source.team : [],
      teamId: typeof source.teamId === 'string' ? source.teamId : null,
      loop: source.loop === undefined ? prev.loop : source.loop !== false,
      settings: source.settings === undefined ? (prev.settings || null) : (source.settings || null),
      variables: source.variables === undefined ? (prev.variables || {}) : (source.variables || {}),
      conditions: source.conditions === undefined ? (prev.conditions || []) : (source.conditions || []),
      loopCount: source.loopCount === undefined ? (prev.loopCount || 0) : (source.loopCount || 0)
    });
  }

  function clearDraft() {
    localStorage.removeItem(KEYS.DRAFT);
    notifyUpdateData(KEYS.DRAFT);
  }

  /* ---------- 轴库 ---------- */
  function getAxisLib() {
    return safeGet(KEYS.LIB, []);
  }

  function saveAxis(axisData) {
    const lib = getAxisLib();
    axisData.id = 'axis_' + Date.now();
    axisData.created = Date.now();
    lib.unshift(axisData);
    return safeSet(KEYS.LIB, lib) ? axisData : null;
  }

  function deleteAxis(id) {
    const lib = getAxisLib();
    const idx = lib.findIndex(a => a.id === id);
    if (idx >= 0) {
      lib.splice(idx, 1);
      return safeSet(KEYS.LIB, lib);
    }
    return false;
  }

  function updateAxis(id, patch) {
    const lib = getAxisLib();
    const item = lib.find(a => a.id === id);
    if (item) {
      Object.assign(item, patch);
      return safeSet(KEYS.LIB, lib) ? item : null;
    }
    return null;
  }

  /* ---------- 自定义角色分组 ---------- */
  function getGroups() {
    const groups = safeGet(KEYS.GROUPS, []);
    return Array.isArray(groups) ? groups : [];
  }

  function saveGroups(groups) {
    return safeSet(KEYS.GROUPS, groups);
  }

  /* ---------- 设置 ---------- */
  function getSettings() {
    return safeGet(KEYS.SETTING, { autoSave: true });
  }

  function saveSettings(patch) {
    const settings = getSettings();
    Object.assign(settings, patch);
    return safeSet(KEYS.SETTING, settings) ? settings : null;
  }

  return {
    getDraft, saveDraft, clearDraft,
    getAxisLib, saveAxis, deleteAxis, updateAxis,
    getGroups, saveGroups,
    getSettings, saveSettings
  };
})();
