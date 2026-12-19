/* ============================================================
 * 鸣潮可视化排轴器 · 队伍存储事务（从 app-teams.js 拆出）
 *
 * 负责队伍存档快照 / 回滚、.wwteam 导出与导入事务；
 * 不持有 activeTeam / UI 状态，由 app-teams.js 传入回调协同。
 * ============================================================ */

const AppTeamsData = (function () {
  'use strict';

  // 事务快照: 两个 localStorage 原文, 用于导入失败时整体回滚
  function snapshot(storage, storeKey, axesKey) {
    let teamsRaw = null;
    let axesRaw = null;
    try { teamsRaw = storage.getItem(storeKey); } catch (err) { /* 快照失败按空处理 */ }
    try { axesRaw = storage.getItem(axesKey); } catch (err) { /* 快照失败按空处理 */ }
    return { teamsRaw, axesRaw };
  }

  function restore(storage, storeKey, axesKey, snap) {
    if (!snap) return false;
    let ok = true;
    try {
      if (snap.teamsRaw === null) storage.removeItem(storeKey);
      else storage.setItem(storeKey, snap.teamsRaw);
    } catch (err) {
      ok = false;
      console.warn('[Teams] 队伍回滚失败:', err);
    }
    try {
      if (snap.axesRaw === null) storage.removeItem(axesKey);
      else storage.setItem(axesKey, snap.axesRaw);
    } catch (err) {
      ok = false;
      console.warn('[Teams] 队伍轴回滚失败:', err);
    }
    return ok;
  }

  function exportTeams(teams) {
    return { teams: (Array.isArray(teams) ? teams : []).slice() };
  }

  // 有轴的旧队保留原 ID，导入的新编成另用新 ID，避免把旧轴挂到错误的槽位上。
  function preserveTeamAxes(merged, options, axes) {
    for (const id of merged.replacedIds) {
      if (!axes[id]) continue;
      const old = options.teams.find(team => team.id === id);
      const next = merged.teams.find(team => team.id === id);
      if (merged.teams.length >= options.maxTeams) {
        next.members = old.members.slice();
        merged.replaced -= 1;
        merged.warnings.push(`队伍已满，已跳过「${next.name}」以保留原轴`);
        continue;
      }
      let n = 1;
      let name;
      do {
        const suffix = `（备份${n++}）`;
        name = next.name.slice(0, 30 - suffix.length) + suffix;
      } while (merged.teams.some(team => team.name === name));
      merged.teams.push({ ...old, name });
      next.id = options.genId();
      merged.warnings.push(`原队伍及排轴已保留为「${name}」`);
    }
  }

  // mode: replace（整体替换）或 merge（默认，同名覆盖 / 新名追加）
  function importTeams(options) {
    const o = options || {};
    const mode = o.mode === 'replace' ? 'replace' : 'merge';
    const before = o.captureSnapshot();
    // 导入会替换 / 合并队伍并清空当前激活队伍, 先把正在编辑的轴落盘
    if (!o.persistActiveAxis()) throw new Error('当前队伍轴保存失败，未执行导入');

    if (mode === 'replace') {
      const teams = (Array.isArray(o.incoming) ? o.incoming : [])
        .slice(0, o.maxTeams)
        .map((team, index) => ({
          id: o.genId(),
          name: String((team && team.name) || ('队伍 ' + (index + 1))).slice(0, 30),
          members: o.normalizeMembers(team && team.members)
        }));
      if (!o.saveStore(teams, null) || !o.axisStore.clear()) {
        o.restoreSnapshot(before);
        throw new Error('队伍导入保存失败');
      }
      return { added: teams.length, replaced: 0, warnings: [] };
    }

    const merged = o.teamFile.merge(o.teams, o.incoming, o.maxTeams);
    const axes = o.axisStore.loadAll();
    preserveTeamAxes(merged, o, axes);
    if (!o.saveStore(merged.teams, null)) {
      o.restoreSnapshot(before);
      throw new Error('队伍导入保存失败');
    }
    return { added: merged.added, replaced: merged.replaced, warnings: merged.warnings };
  }

  return { snapshot, restore, exportTeams, importTeams };
})();
