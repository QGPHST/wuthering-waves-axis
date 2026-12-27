/* ============================================================
 * 鸣潮可视化排轴器 · 角色数据包（运行时加载）
 *
 * 角色包是外置 JSON，放在 userData/character-packs/*.json，
 * 由主进程读取后交给渲染层合并；不重新打包即可新增 / 覆盖角色。
 *
 * 包格式:
 *   {
 *     "format": "wwcharacters",
 *     "version": 1,
 *     "pack": "我的角色包",
 *     "dataVersion": "2026.12",
 *     "gameVersion": "3.0",
 *     "characters": [ { id, name, rarity, element, weapon, role, ... } ]
 *   }
 *
 * 合并规则: 同 ID 覆盖内置数据，新 ID 追加；缺省字段由
 * data/character-index.js 的 buildCharacter 补全。
 * ============================================================ */

const CharacterPacks = (function () {
  'use strict';

  const FORMAT = 'wwcharacters';
  const VERSION = 1;
  const MAX_CHARACTERS = 200;
  const MAX_BYTES = 512 * 1024;

  const ELEMENTS = ['aero', 'electro', 'fusion', 'glacio', 'havoc', 'spectro'];
  const WEAPONS = ['longblade', 'sword', 'pistol', 'gauntlet', 'instrument'];
  const ROLES = ['output', 'buffer'];
  const ROLE_TAGS = ['main', 'sub', 'support', 'healer'];
  // 角色详情「机制」可用的文本字段（新数据可只写其中几项）
  const KIT_FIELDS = ['lib', 'resonance', 'variation', 'outro', 'forte', 'inherent', 'core', 'notes'];
  const ID_RE = /^[a-z][a-z0-9-]{1,39}$/;

  const loaded = [];
  // 角色表版本号：供警告分析等缓存判断角色包增删 / 覆盖后需要重算
  let revision = 0;
  function bumpRevision() { revision += 1; }
  function getRevision() { return revision; }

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

  function normalizeCharacter(raw) {
    if (!isObject(raw)) return { errors: ['角色项不是对象'] };

    const errors = [];
    if (typeof raw.id !== 'string' || !ID_RE.test(raw.id)) {
      errors.push('id 不合法（小写字母开头，允许数字与 -，2–40 字）: ' + raw.id);
    }
    const name = String(raw.name == null ? '' : raw.name).trim().slice(0, 20);
    if (!name) errors.push('name 不能为空');
    if (raw.rarity !== 4 && raw.rarity !== 5) errors.push('rarity 必须是 4 或 5: ' + raw.id);
    if (!ELEMENTS.includes(raw.element)) errors.push('element 非法: ' + raw.element);
    if (!WEAPONS.includes(raw.weapon)) errors.push('weapon 非法: ' + raw.weapon);

    const roles = Array.isArray(raw.roles)
      ? [...new Set(raw.roles.filter(tag => ROLE_TAGS.includes(tag)))]
      : [];
    // roles 优先；只写 role 的旧包保持原行为
    const role = roles.length
      ? (roles.includes('main') || roles.includes('sub') ? 'output' : 'buffer')
      : (ROLES.includes(raw.role) ? raw.role : '');
    if (!role) {
      errors.push('role 非法（output / buffer，或提供 roles 数组）: ' + raw.role);
    }
    if (errors.length) return { errors };

    const char = {
      id: raw.id,
      name,
      rarity: raw.rarity,
      element: raw.element,
      weapon: raw.weapon,
      role,
      roles,
      notes: Array.isArray(raw.notes)
        ? raw.notes.filter(note => typeof note === 'string').slice(0, 16).map(note => note.slice(0, 40))
        : [],
      marks: Array.isArray(raw.marks)
        ? raw.marks.filter(mark => typeof mark === 'string').slice(0, 12).map(mark => mark.slice(0, 20))
        : [],
      systems: Array.isArray(raw.systems)
        ? raw.systems.filter(tag => typeof tag === 'string').slice(0, 16).map(tag => tag.slice(0, 20))
        : [],
      aliases: Array.isArray(raw.aliases)
        ? raw.aliases.filter(alias => typeof alias === 'string').slice(0, 8).map(alias => alias.slice(0, 20))
        : [],
      forms: Array.isArray(raw.forms)
        ? raw.forms.map(form => (isObject(form) ? form.name : form))
          .filter(form => typeof form === 'string').slice(0, 6).map(form => form.slice(0, 30))
        : []
    };
    if (!char.roles.length) delete char.roles;
    if (typeof raw.roleLabel === 'string' && raw.roleLabel.trim()) {
      char.roleLabel = raw.roleLabel.trim().slice(0, 30);
    }
    if (typeof raw.version === 'string' && raw.version.trim()) {
      char.version = raw.version.trim().slice(0, 20);
    }
    if (typeof raw.tier === 'string' && raw.tier.trim()) {
      char.tier = raw.tier.trim().slice(0, 20);
    }
    if (raw.noAnomaly === true) char.noAnomaly = true;
    if (Number.isFinite(raw.resonanceCd)) {
      char.resonanceCd = Math.min(Math.max(raw.resonanceCd, 0), 60);
    }
    if (Number.isFinite(raw.ultimateCd)) {
      char.ultimateCd = Math.min(Math.max(raw.ultimateCd, 0), 180);
    }
    ['resonanceCdLabel', 'ultimateCdLabel'].forEach(key => {
      if (typeof raw[key] === 'string' && raw[key].trim()) {
        char[key] = raw[key].trim().slice(0, 20);
      }
    });
    if (isObject(raw.kit)) {
      const kit = {};
      KIT_FIELDS.forEach(key => {
        if (typeof raw.kit[key] === 'string' && raw.kit[key].trim()) {
          kit[key] = raw.kit[key].trim().slice(0, 800);
        }
      });
      if (Object.keys(kit).length) char.kit = kit;
    }
    return { char, errors: [] };
  }

  function normalizePack(raw) {
    if (!isObject(raw)) return { ok: false, errors: ['角色包不是 JSON 对象'] };
    const errors = [];
    if (raw.format !== FORMAT) errors.push('format 必须为 "' + FORMAT + '"');
    if (raw.version !== VERSION) errors.push('version 必须为 ' + VERSION);
    if (typeof raw.pack !== 'string' || !raw.pack.trim()) errors.push('pack 必须是非空字符串（包名）');
    if (!Array.isArray(raw.characters)) errors.push('characters 必须是数组');
    else if (!raw.characters.length) errors.push('characters 不能为空');
    else if (raw.characters.length > MAX_CHARACTERS) errors.push('单个角色包最多 ' + MAX_CHARACTERS + ' 个角色');
    if (errors.length) return { ok: false, errors: errors.slice(0, 8) };

    const characters = [];
    const seen = new Set();
    raw.characters.slice(0, MAX_CHARACTERS).forEach((item, index) => {
      const result = normalizeCharacter(item);
      if (result.errors.length) {
        errors.push('第 ' + (index + 1) + ' 个角色: ' + result.errors[0]);
        return;
      }
      if (seen.has(result.char.id)) {
        errors.push('角色 ID 重复: ' + result.char.id);
        return;
      }
      seen.add(result.char.id);
      characters.push(result.char);
    });

    if (errors.length) return { ok: false, errors: errors.slice(0, 10) };

    return {
      ok: true,
      pack: {
        format: FORMAT,
        version: VERSION,
        pack: raw.pack.trim().slice(0, 40),
        dataVersion: typeof raw.dataVersion === 'string' ? raw.dataVersion.slice(0, 20) : '',
        gameVersion: typeof raw.gameVersion === 'string' ? raw.gameVersion.slice(0, 20) : '',
        author: typeof raw.author === 'string' ? raw.author.slice(0, 30) : '',
        characters
      }
    };
  }

  // 合并一个角色包到当前角色表
  function apply(raw) {
    const result = normalizePack(raw);
    if (!result.ok) return { ok: false, errors: result.errors, added: 0, replaced: 0 };

    if (typeof registerCharacter !== 'function') {
      return { ok: false, errors: ['角色索引未加载，无法注册角色包'], added: 0, replaced: 0 };
    }

    const existing = new Set(typeof CHARACTERS !== 'undefined' ? CHARACTERS.map(c => c.id) : []);
    let added = 0;
    let replaced = 0;
    result.pack.characters.forEach(char => {
      registerCharacter(char, { overwrite: true });
      if (existing.has(char.id)) replaced += 1;
      else added += 1;
    });

    const record = {
      pack: result.pack.pack,
      dataVersion: result.pack.dataVersion,
      gameVersion: result.pack.gameVersion,
      author: result.pack.author,
      count: result.pack.characters.length,
      added,
      replaced
    };
    const prior = loaded.findIndex(item => item.pack === record.pack);
    if (prior >= 0) loaded[prior] = record;
    else loaded.push(record);
    bumpRevision();

    return { ok: true, errors: [], added, replaced, record };
  }

  function applyAll(list) {
    const packs = Array.isArray(list) ? list : [];
    if (typeof resetCharacterRegistry === 'function') resetCharacterRegistry();
    const results = packs.map(item => apply(item));
    // 即使空包列表 / 全部校验失败, 角色表也可能已被重置, 统一推进版本
    if (!results.length || !results.some(item => item.ok)) bumpRevision();
    return {
      ok: results.every(item => item.ok),
      loaded: results.filter(item => item.ok).length,
      failed: results.filter(item => !item.ok).length,
      results
    };
  }

  function list() {
    return loaded.slice();
  }

  function reset() {
    loaded.length = 0;
    if (typeof resetCharacterRegistry === 'function') resetCharacterRegistry();
    bumpRevision();
  }

  function parse(text) {
    if (typeof text !== 'string' || !text.trim()) {
      return { ok: false, errors: ['角色包内容为空'] };
    }
    if (byteLength(text) > MAX_BYTES) {
      return { ok: false, errors: ['角色包超过 512KB 上限'] };
    }
    let raw;
    try {
      raw = JSON.parse(text);
    } catch (err) {
      return { ok: false, errors: ['JSON 解析失败: ' + err.message] };
    }
    return normalizePack(raw);
  }

  function suggestFileName() {
    return 'wwaxis-characters.wwcharacters.json';
  }

  return {
    FORMAT, VERSION, MAX_CHARACTERS, MAX_BYTES, ELEMENTS, WEAPONS, ROLES, ROLE_TAGS,
    normalizeCharacter, normalizePack, apply, applyAll, list, reset, parse, suggestFileName,
    getRevision
  };
})();

// Node（主进程 / 单测）可直接 require
if (typeof module !== 'undefined' && module.exports) module.exports = CharacterPacks;
