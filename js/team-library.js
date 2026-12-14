/* ============================================================
 * 鸣潮可视化排轴器 · 配队库查询（纯逻辑）
 *
 * 数据: data/teams.js 的 TEAM_ROWS（社区配队总览）
 * 依赖: data/character-index.js（getChar / CHARACTERS）
 *
 * 用途:
 *   - 配队推荐：已选 1–2 人时，优先推荐配队库里的第三位成员
 *   - 空队伍：按角色所属最佳队伍给初始推荐排序
 *   - 数据校验 / 后续配队面板：按角色、梯队、成员组合查询
 *
 * 引用尚未实装的角色时，该队伍标记为 available=false，
 * 不参与推荐；等角色数据补齐后自动启用。
 * ============================================================ */

const TeamLibrary = (function () {
  'use strict';

  const TIERS = ['T0', 'T0.5', 'T1', 'T2', 'T3'];
  const TIER_WEIGHT = { T0: 12, 'T0.5': 10, T1: 8, T2: 6, T3: 4 };

  let cache = null;

  function tierRank(tier) {
    const index = TIERS.indexOf(tier);
    return index < 0 ? TIERS.length : index;
  }

  function clampStar(value) {
    return Number.isFinite(value) ? Math.min(Math.max(value, 0), 5) : 0;
  }

  function normalizeRow(row) {
    if (!Array.isArray(row) || row.length < 4) return null;
    const name = typeof row[0] === 'string' ? row[0].trim() : '';
    const tier = TIERS.includes(row[1]) ? row[1] : 'T3';
    const star = clampStar(row[2]);
    const memberIds = [];
    (Array.isArray(row[3]) ? row[3] : []).forEach(id => {
      if (typeof id === 'string' && id && !memberIds.includes(id)) memberIds.push(id);
    });
    if (!name || memberIds.length !== 3) return null;
    const nameEn = memberIds
      .map(id => (typeof I18N_EN_NAMES !== 'undefined' && I18N_EN_NAMES[id]) || id)
      .join('–');
    return { name, nameEn, tier, star, memberIds };
  }

  function resolve() {
    if (cache) return cache;
    const rows = typeof TEAM_ROWS !== 'undefined' && Array.isArray(TEAM_ROWS) ? TEAM_ROWS : [];
    cache = rows.map(normalizeRow).filter(Boolean).map(team => {
      const members = team.memberIds.map(id =>
        typeof getChar === 'function' ? getChar(id) : null);
      return Object.assign({}, team, {
        members,
        available: members.every(Boolean)
      });
    });
    return cache;
  }

  function all() {
    return resolve().slice();
  }

  function byCharacter(id) {
    return resolve().filter(team => team.memberIds.includes(id));
  }

  function byTier(tier) {
    return resolve().filter(team => team.tier === tier);
  }

  function isBetter(a, b) {
    if (!b) return true;
    const ra = tierRank(a.tier);
    const rb = tierRank(b.tier);
    if (ra !== rb) return ra < rb;
    return a.star > b.star;
  }

  function sortHits(a, b) {
    const ra = tierRank(a.best.tier);
    const rb = tierRank(b.best.tier);
    if (ra !== rb) return ra - rb;
    if (b.best.star !== a.best.star) return b.best.star - a.best.star;
    return b.teams.length - a.teams.length || a.id.localeCompare(b.id);
  }

  function hitMap() {
    return new Map();
  }

  function collect(map, team, skipIds) {
    team.memberIds.forEach(id => {
      if (skipIds.has(id)) return;
      let item = map.get(id);
      if (!item) {
        item = { id, best: null, teams: [] };
        map.set(id, item);
      }
      item.teams.push(team);
      if (isBetter(team, item.best)) item.best = team;
    });
  }

  // 包含全部已选角色的可用队伍
  function containingAll(ids) {
    const list = [];
    (ids || []).forEach(id => {
      if (typeof id === 'string' && id && !list.includes(id)) list.push(id);
    });
    if (!list.length) return [];
    return resolve().filter(team =>
      team.available && list.every(id => team.memberIds.includes(id)));
  }

  // 已选 0–2 人时，可补位的角色；按最佳队伍梯队 / 星级排序
  function candidates(selectedIds) {
    const selected = [];
    (selectedIds || []).forEach(id => {
      if (typeof id === 'string' && id && !selected.includes(id)) selected.push(id);
    });
    const skip = new Set(selected);
    const map = hitMap();
    containingAll(selected).forEach(team => {
      if (team.memberIds.length <= selected.length) return;
      collect(map, team, skip);
    });
    return [...map.values()].sort(sortHits);
  }

  // 空队伍时的初始推荐排序：按角色所属最佳队伍
  function rankedCharacters() {
    const map = hitMap();
    resolve().forEach(team => {
      if (team.available) collect(map, team, new Set());
    });
    return [...map.values()].sort(sortHits);
  }

  function bestFor(id) {
    const hits = byCharacter(id).filter(team => team.available);
    hits.sort((a, b) => {
      const ra = tierRank(a.tier);
      const rb = tierRank(b.tier);
      return ra !== rb ? ra - rb : b.star - a.star;
    });
    return hits[0] || null;
  }

  function stats() {
    const teams = resolve();
    const missing = new Set();
    const used = new Set();
    const byTier = {};
    teams.forEach(team => {
      byTier[team.tier] = (byTier[team.tier] || 0) + 1;
      team.memberIds.forEach(id => {
        if (typeof getChar === 'function' && getChar(id)) used.add(id);
        else missing.add(id);
      });
    });
    return {
      total: teams.length,
      available: teams.filter(team => team.available).length,
      unavailable: teams.filter(team => !team.available).length,
      characters: used.size,
      missingMembers: [...missing],
      byTier
    };
  }

  // 角色包重新加载后清缓存
  function reset() {
    cache = null;
  }

  return {
    TIERS,
    TIER_WEIGHT,
    tierRank,
    all,
    byCharacter,
    byTier,
    containingAll,
    candidates,
    rankedCharacters,
    bestFor,
    stats,
    reset
  };
})();

// Node（单测）可直接 require
if (typeof module !== 'undefined' && module.exports) module.exports = TeamLibrary;
