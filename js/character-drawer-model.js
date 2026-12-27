/* ============================================================
 * 鸣潮可视化排轴器 · 角色抽屉纯逻辑（1.1.0 C1）
 *
 * 只做筛选 / 选人 / 交换槽位的计算，不读写 DOM 或存储。
 * 无依赖，可在 Node 单测中直接 require。
 * ============================================================ */

const CharacterDrawerModel = (function () {
  'use strict';

  const MAX_TEAM = 3;
  const FILTER_KEYS = ['role', 'weapon', 'rarity'];

  function text(value) {
    return value == null ? '' : String(value);
  }

  function normalizeKeyword(keyword) {
    return text(keyword).trim().toLowerCase();
  }

  function normalizeFilters(filters) {
    const source = filters && typeof filters === 'object' ? filters : {};
    const out = {};
    FILTER_KEYS.forEach(key => {
      out[key] = typeof source[key] === 'string' ? source[key] : '';
    });
    return out;
  }

  function activeFilterCount(filters) {
    const f = normalizeFilters(filters);
    return FILTER_KEYS.filter(key => !!f[key]).length;
  }

  function charNames(char) {
    const names = [];
    if (!char) return names;
    if (char.name) names.push(char.name);
    if (char.id) names.push(char.id);
    if (Array.isArray(char.search_names)) names.push(...char.search_names);
    return names.filter(Boolean).map(item => String(item).toLowerCase());
  }

  function matchesFilters(char, filters) {
    if (!char) return false;
    const f = normalizeFilters(filters);
    if (f.role && !(Array.isArray(char.roles) && char.roles.includes(f.role))) return false;
    if (f.weapon && char.weapon !== f.weapon) return false;
    if (f.rarity && String(char.rarity) !== f.rarity) return false;
    return true;
  }

  // 搜索按角色名 / id / 搜索别名；筛选按定位 / 武器 / 稀有度叠加
  function filterCharacters(chars, options) {
    const source = Array.isArray(chars) ? chars : [];
    const opts = options && typeof options === 'object' ? options : {};
    const keyword = normalizeKeyword(opts.keyword);
    const filters = normalizeFilters(opts.filters);
    return source.filter(char => {
      if (!matchesFilters(char, filters)) return false;
      if (!keyword) return true;
      return charNames(char).some(name => name.includes(keyword));
    });
  }

  function teamList(team) {
    return Array.isArray(team) ? team.slice(0, MAX_TEAM) : [];
  }

  function firstEmptySlot(team) {
    const list = teamList(team);
    for (let i = 0; i < MAX_TEAM; i += 1) {
      if (!list[i]) return i;
    }
    return -1;
  }

  function inTeamSlot(team, charId) {
    if (!charId) return -1;
    return teamList(team).indexOf(charId);
  }

  // 选中角色时的计划：add（空槽 / 追加）、replace（替换已占用槽位）或拒绝原因
  function planSelect(team, targetSlot, charId) {
    const list = teamList(team);
    if (!charId || typeof charId !== 'string') return { ok: false, reason: 'missing' };
    const slot = Number.isInteger(targetSlot) && targetSlot >= 0 && targetSlot < MAX_TEAM
      ? targetSlot
      : -1;
    const existing = list.indexOf(charId);

    if (slot >= 0) {
      const current = list[slot] || null;
      if (current === charId) return { ok: false, reason: 'same', slot };
      if (existing >= 0 && existing !== slot) return { ok: false, reason: 'in-team', slot: existing };
      if (current) return { ok: true, action: 'replace', slot };
      return { ok: true, action: 'add', slot };
    }

    if (existing >= 0) return { ok: false, reason: 'in-team', slot: existing };
    if (list.length >= MAX_TEAM) return { ok: false, reason: 'full' };
    return { ok: true, action: 'add', slot: list.length };
  }

  function planSwap(team, from, to) {
    const list = teamList(team);
    if (!Number.isInteger(from) || !Number.isInteger(to) ||
        from < 0 || to < 0 || from >= MAX_TEAM || to >= MAX_TEAM) {
      return { ok: false, reason: 'range' };
    }
    if (from === to) return { ok: false, reason: 'same' };
    if (!list[from] || !list[to]) return { ok: false, reason: 'empty' };
    const next = list.slice();
    const tmp = next[from];
    next[from] = next[to];
    next[to] = tmp;
    return { ok: true, team: next };
  }

  return {
    MAX_TEAM,
    normalizeKeyword,
    normalizeFilters,
    activeFilterCount,
    filterCharacters,
    firstEmptySlot,
    inTeamSlot,
    planSelect,
    planSwap
  };
})();

// Node（单测）可直接 require
if (typeof module !== 'undefined' && module.exports) module.exports = CharacterDrawerModel;
