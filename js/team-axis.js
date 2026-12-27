/* ============================================================
 * 鸣潮可视化排轴器 · 队伍轴快照（纯逻辑）
 *
 * 每只队伍独立保存一份轴：
 *   { startupSteps, loopSteps, settings, variables, conditions, loop, loopCount }
 *
 * 本模块只做复制 / 归一化 / 空轴判断，供 AppTeams 存取 localStorage，
 * 便于单测覆盖「切换队伍 → 换轴」「新队伍 → 空轴」的边界。
 * ============================================================ */

const TeamAxis = (function () {
  'use strict';

  const MAX_STEPS = 200;

  function clone(value) {
    try {
      return JSON.parse(JSON.stringify(value));
    } catch (err) {
      return null;
    }
  }

  function normalizeSteps(list) {
    if (!Array.isArray(list)) return [];
    return clone(list.slice(0, MAX_STEPS)) || [];
  }

  function normalizeSettings(raw) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
    const settings = {};
    if (Number.isFinite(raw.timeoutSec)) settings.timeoutSec = raw.timeoutSec;
    if (typeof raw.ignoreMismatch === 'boolean') settings.ignoreMismatch = raw.ignoreMismatch;
    if (typeof raw.advanceOnMismatch === 'boolean') settings.advanceOnMismatch = raw.advanceOnMismatch;
    if (typeof CharacterModes !== 'undefined' && raw.characterModes) {
      const modes = CharacterModes.normalize(raw.characterModes);
      if (Object.keys(modes).length) settings.characterModes = modes;
    }
    return Object.keys(settings).length ? settings : null;
  }

  function empty() {
    return {
      startupSteps: [],
      loopSteps: [],
      settings: null,
      variables: {},
      conditions: [],
      loop: true,
      loopCount: 0
    };
  }

  // 从编辑器快照生成可存储的队伍轴（深拷贝，后续编辑不会污染存档）
  function snapshot(raw) {
    if (!raw || typeof raw !== 'object') return null;
    const startupSteps = normalizeSteps(raw.startupSteps);
    const loopSteps = normalizeSteps(raw.loopSteps);
    const variables = raw.variables && typeof raw.variables === 'object' && !Array.isArray(raw.variables)
      ? (clone(raw.variables) || {})
      : {};
    const conditions = Array.isArray(raw.conditions) ? (clone(raw.conditions) || []) : [];
    const loopCount = Number.isFinite(raw.loopCount) ? raw.loopCount : 0;

    return {
      startupSteps,
      loopSteps,
      settings: normalizeSettings(raw.settings),
      variables,
      conditions,
      loop: raw.loop !== false,
      loopCount
    };
  }

  // 读取 / 导入时的容错：缺字段补空
  function normalize(raw) {
    if (!raw || typeof raw !== 'object') return empty();
    return snapshot(raw) || empty();
  }

  function isEmpty(axis) {
    if (!axis || typeof axis !== 'object') return true;
    const startup = Array.isArray(axis.startupSteps) ? axis.startupSteps : [];
    const loop = Array.isArray(axis.loopSteps) ? axis.loopSteps : [];
    if (startup.length || loop.length) return false;
    const hasSettings = !!(axis.settings && typeof axis.settings === 'object' &&
      Object.keys(axis.settings).length);
    const hasVariables = !!(axis.variables && typeof axis.variables === 'object' &&
      Object.keys(axis.variables).length);
    const hasConditions = Array.isArray(axis.conditions) && axis.conditions.length > 0;
    const hasLoopCount = Number.isFinite(axis.loopCount) && axis.loopCount > 0;
    return !(hasSettings || hasVariables || hasConditions || hasLoopCount || axis.loop === false);
  }

  // localStorage 存档层: { [teamId]: axis }，空轴自动删除键，损坏数据回落空表
  function createStore(storage, key) {
    function loadAll() {
      if (!storage) return {};
      try {
        const raw = JSON.parse(storage.getItem(key) || '{}');
        return raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
      } catch (err) {
        return {};
      }
    }

    function saveAll(axes) {
      if (!storage) return false;
      try {
        storage.setItem(key, JSON.stringify(axes || {}));
        if (typeof UpdateData !== 'undefined' && UpdateData && typeof UpdateData.notifyWrite === 'function') {
          UpdateData.notifyWrite(key);
        }
        return true;
      } catch (err) {
        console.warn('[team-axis] 轴存档写入失败:', err);
        return false;
      }
    }

    function get(teamId) {
      if (!teamId) return empty();
      return normalize(loadAll()[teamId]);
    }

    function set(teamId, raw) {
      if (!teamId) return false;
      if (raw && [raw.startupSteps, raw.loopSteps].some(list =>
        Array.isArray(list) && list.length > MAX_STEPS)) return false;
      const axes = loadAll();
      const next = snapshot(raw);
      if (!next || isEmpty(next)) delete axes[teamId];
      else axes[teamId] = next;
      return saveAll(axes);
    }

    function remove(teamId) {
      if (!teamId) return false;
      const axes = loadAll();
      if (axes[teamId] === undefined) return false;
      delete axes[teamId];
      return saveAll(axes);
    }

    function clear() {
      return saveAll({});
    }

    return { loadAll, saveAll, get, set, remove, clear };
  }

  return { MAX_STEPS, empty, snapshot, normalize, isEmpty, createStore };
})();

// Node（单测）可直接 require
if (typeof module !== 'undefined' && module.exports) module.exports = TeamAxis;
