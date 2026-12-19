/* ============================================================
 * 鸣潮可视化排轴器 · 队伍文件（.wwteam）
 *
 * 单文件最多 30 只队伍，便于分享编队：
 *   { format:'wwteam', version:1, exportedAt, teams:[{ name, members:[id|null×3] }] }
 *
 * 导入策略:
 *   replace  整体替换
 *   merge    默认按名称合并，槽位未变时保留原队伍，新名字追加（最多 30 只）
 * 未知角色 ID 会被置空并给出警告，不阻塞导入。
 * ============================================================ */

const TeamFile = (function () {
  'use strict';

  const FORMAT = 'wwteam';
  const VERSION = 1;
  const MAX_TEAMS = 30;
  const TEAM_SIZE = 3;
  const MAX_BYTES = 128 * 1024;

  function isObject(value) {
    return !!value && typeof value === 'object' && !Array.isArray(value);
  }

  function byteLength(text) {
    try {
      if (typeof Buffer !== 'undefined') return Buffer.byteLength(text, 'utf8');
      if (typeof Blob === 'function') return new Blob([text]).size;
    } catch (err) { /* 忽略 */ }
    return String(text).length;
  }

  function charExists(id) {
    // 无角色数据（纯逻辑单测 / 主进程）时不阻断导入
    if (typeof getChar !== 'function') return true;
    try {
      return !!getChar(id);
    } catch (err) {
      return true;
    }
  }

  function normalizeMembers(raw, warnings, teamName, existing = false) {
    const list = Array.isArray(raw) ? raw.slice(0, TEAM_SIZE) : [];
    while (list.length < TEAM_SIZE) list.push(null);
    return list.map(id => {
      if (id === null || id === undefined || id === '') return null;
      if (typeof id !== 'string') {
        warnings.push('队伍「' + teamName + '」含非法角色 ID');
        return null;
      }
      if (!existing && !charExists(id)) {
        warnings.push('队伍「' + teamName + '」的角色不存在: ' + id);
        return null;
      }
      return id;
    });
  }

  function normalizeName(raw, index) {
    const name = String(raw == null ? '' : raw).trim().slice(0, 30);
    return name || ('队伍 ' + (index + 1));
  }

  function create(teams) {
    const list = Array.isArray(teams) ? teams.slice(0, MAX_TEAMS) : [];
    return {
      format: FORMAT,
      version: VERSION,
      exportedAt: Date.now(),
      teams: list.map((team, index) => {
        const source = isObject(team) ? team : {};
        return {
          name: normalizeName(source.name, index),
          members: normalizeMembers(source.members, [], normalizeName(source.name, index))
        };
      })
    };
  }

  function serialize(data) {
    return JSON.stringify(data, null, 2);
  }

  function validate(raw) {
    const errors = [];
    const warnings = [];
    if (!isObject(raw)) return { ok: false, errors: ['队伍文件不是 JSON 对象'], warnings };
    if (raw.format !== FORMAT) errors.push('format 必须为 "' + FORMAT + '"');
    if (raw.version !== VERSION) errors.push('version 必须为 ' + VERSION);
    if (!Array.isArray(raw.teams)) {
      errors.push('teams 必须是数组');
      return { ok: false, errors, warnings };
    }
    if (!raw.teams.length) errors.push('队伍文件里没有队伍');
    if (raw.teams.length > MAX_TEAMS) errors.push('最多 ' + MAX_TEAMS + ' 只队伍');
    if (errors.length) return { ok: false, errors: errors.slice(0, 8), warnings };

    const teams = raw.teams.slice(0, MAX_TEAMS).map((team, index) => {
      const source = isObject(team) ? team : {};
      const name = normalizeName(source.name, index);
      return { name, members: normalizeMembers(source.members, warnings, name) };
    });

    return { ok: true, teams, warnings: warnings.slice(0, 12) };
  }

  function parse(text) {
    if (typeof text !== 'string' || !text.trim()) {
      return { ok: false, errors: ['文件内容为空'], warnings: [] };
    }
    if (byteLength(text) > MAX_BYTES) {
      return { ok: false, errors: ['队伍文件超过 128KB 上限'], warnings: [] };
    }
    let raw;
    try {
      raw = JSON.parse(text);
    } catch (err) {
      return { ok: false, errors: ['JSON 解析失败: ' + err.message], warnings: [] };
    }
    return validate(raw);
  }

  // 合并导入: 同名覆盖，新名追加；超出上限截断并提示
  function merge(existing, incoming, max) {
    const limit = Number.isFinite(max) ? max : MAX_TEAMS;
    const base = Array.isArray(existing) ? existing.map((team, index) => ({
      id: team && team.id ? team.id : 'team_import_' + index,
      name: normalizeName(team && team.name, index),
      // 暂缺角色包时也保留本机槽位，不能因导入另一队而改写它。
      members: normalizeMembers(team && team.members, [], normalizeName(team && team.name, index), true)
    })) : [];
    const list = base.map(team => ({ ...team }));
    const warnings = [];
    let added = 0;

    (Array.isArray(incoming) ? incoming : []).forEach(team => {
      const name = normalizeName(team && team.name, list.length);
      const members = normalizeMembers(team && team.members, warnings, name);
      // 同名队伍可以有多只，优先匹配已经完全相同的编成。
      if (list.some(item => item.name === name && members.every((id, i) => id === item.members[i]))) return;
      const found = list.find(item => item.name === name);
      if (found) {
        found.members = members;
        return;
      }
      if (list.length >= limit) {
        warnings.push('已到 ' + limit + ' 只上限，未导入「' + name + '」');
        return;
      }
      list.push({
        id: 'team_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 6),
        name,
        members
      });
      added += 1;
    });

    // 以最终槽位为准，同一文件里多次出现同名队伍也只算一次。
    const replacedIds = base.filter((old, i) =>
      old.members.some((id, slot) => id !== list[i].members[slot])
    ).map(item => item.id);
    return { teams: list, added, replaced: replacedIds.length, replacedIds, warnings };
  }

  function suggestFileName() {
    return 'wwaxis-teams.wwteam';
  }

  return {
    FORMAT, VERSION, MAX_TEAMS, TEAM_SIZE, MAX_BYTES,
    create, serialize, validate, parse, merge, suggestFileName
  };
})();

// Node（主进程 / 单测）可直接 require
if (typeof module !== 'undefined' && module.exports) module.exports = TeamFile;
