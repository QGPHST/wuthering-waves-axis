/* ============================================================
 * 鸣潮可视化排轴器 · 角色索引
 *
 * 内容: 为原始角色数据补全默认值 + 快速查找
 * 依赖: data/constants.js (ELEMENT_LABEL)
 *       data/mechanics.js (ANOMALY_EFFECTS)
 *       data/characters.js (FIVE_STAR / FOUR_STAR)
 *       data/character-kits.js (CHARACTER_KITS, 可选: 未加载时 kit 为 null)
 * ============================================================ */

function getEffects(el) {
  const ae = ANOMALY_EFFECTS[el];
  return ae ? [ae.name] : [];
}

function getAnomalyEffect(el) {
  return ANOMALY_EFFECTS[el] || null;
}

function getVariationNote(element, role) {
  if (role === 'output') return '满变奏时切换,协奏技能威力大幅加强';
  if (role === 'buffer') return '协奏技能给队友充能,切人后自动释放';
  return '协奏技能触发稳定';
}

// 技能卡上的冷却文案；数据层给了 cdLabel 时优先（如「未标注」「状态触发」）
function getSkillCdLabel(skill) {
  if (!skill) return '—';
  if (typeof skill.cdLabel === 'string' && skill.cdLabel.trim()) return skill.cdLabel.trim();
  return 'CD ' + (Number.isFinite(skill.cd) ? skill.cd : 0) + 's';
}

/* ---------- 扩展字段归一化 ---------- */

// 角色定位标签：main 主C / sub 副C / support 辅助 / healer 治疗
const ROLE_TAGS = ['main', 'sub', 'support', 'healer'];
const ROLE_TAG_LABEL = {
  main: '主C', sub: '副C', support: '辅助', healer: '治疗'
};

function uniqueStrings(list, max) {
  const out = [];
  (Array.isArray(list) ? list : []).forEach(value => {
    const text = typeof value === 'string' ? value.trim() : '';
    if (text && !out.includes(text) && out.length < max) out.push(text);
  });
  return out;
}

// 新数据可直接写 roles: ['main','sub']；旧数据按 role + notes 推导
function deriveRoleTags(c) {
  const explicit = (Array.isArray(c.roles) ? c.roles : []).filter(tag => ROLE_TAGS.includes(tag));
  if (explicit.length) return [...new Set(explicit)];

  const notes = Array.isArray(c.notes) ? c.notes.join(' ') : '';
  const tags = [];
  const subNote = notes.includes('副C');
  const mainNote = notes.includes('主力输出') || notes.includes('站场');
  if (c.role === 'output' && (!subNote || mainNote)) tags.push('main');
  if (c.role === 'output' && subNote && !mainNote) tags.push('sub');
  if (c.role === 'buffer') tags.push('support');
  if (subNote && !tags.includes('sub')) tags.push('sub');
  if (notes.includes('辅助')) tags.push('support');
  if (notes.includes('治疗')) tags.push('healer');
  if (mainNote) tags.push('main');
  if (!tags.length) tags.push(c.role === 'buffer' ? 'support' : 'main');
  return [...new Set(tags)];
}

function roleLabelOf(c, tags) {
  if (typeof c.roleLabel === 'string' && c.roleLabel.trim()) return c.roleLabel.trim();
  if (tags.length) return tags.map(tag => ROLE_TAG_LABEL[tag] || tag).join(' / ');
  return ROLE_LABEL[c.role] || '—';
}

/* ============================================================
 * 合并 + 补全默认值
 * ============================================================ */
function buildCharacter(c) {
  const element = c.element;

  const defaultCd = { resonance: 10, assist: 8, ultimate: 180 };
  // 数据来源区分真实值 / 特殊机制 / 未标注回退值，不能仅凭数值猜测冷却是否可信
  const cdKind = (value, label, source) => {
    if (!Number.isFinite(value)) return 'default';
    if (typeof label === 'string' && /未标注|状态触发|充能|刷新/.test(label)) return 'special';
    if (value <= 0) return 'none';
    return source || 'data';
  };
  const resonanceSource = cdKind(c.resonanceCd, c.resonanceCdLabel, c.resonanceCdSource);
  const ultimateSource = cdKind(c.ultimateCd, c.ultimateCdLabel, c.ultimateCdSource);
  const resonanceKnown = resonanceSource === 'data';
  const ultimateKnown = ultimateSource === 'data';
  const resonanceCd = Number.isFinite(c.resonanceCd) ? c.resonanceCd : defaultCd.resonance;
  const ultimateCd = Number.isFinite(c.ultimateCd) ? c.ultimateCd : defaultCd.ultimate;

  const roles = deriveRoleTags(c);
  // roles 显式给出时以它为准；只写 roles 的新数据也能推导二元 role
  const explicitRoles = Array.isArray(c.roles) &&
    c.roles.some(tag => ROLE_TAGS.includes(tag));
  const role = explicitRoles
    ? (roles.includes('main') || roles.includes('sub') ? 'output' : 'buffer')
    : (c.role === 'output' ? 'output' : 'buffer');
  const systems = uniqueStrings(c.systems, 12);
  const aliases = uniqueStrings(c.aliases, 8);
  const forms = uniqueStrings(c.forms, 6);
  const systemTags = uniqueStrings([...(c.marks || []), ...systems], 16);
  const nameEn = (typeof I18N_EN_NAMES !== 'undefined' && I18N_EN_NAMES[c.id]) || '';
  const searchNames = uniqueStrings([c.name, nameEn, c.id, ...aliases], 14)
    .map(name => name.toLowerCase());

  // 异常效应只由指定角色施加（ANOMALY_APPLIERS 之外的同类属性角色只打直伤）
  const appliers = (typeof ANOMALY_APPLIERS !== 'undefined') ? ANOMALY_APPLIERS[element] : null;
  const noAnomaly = c.noAnomaly === true ||
    (Array.isArray(appliers) && !appliers.includes(c.id));

  const base = Object.assign({
    role,
    rotation: {
      energy_need: role === 'output' ? 200 : 160,
      cooldown: Object.assign({}, defaultCd, { resonance: resonanceCd, ultimate: ultimateCd })
    },
    // 不施加异常效应的角色不展示属性异常
    effects: noAnomaly ? [] : getEffects(element),
    noAnomaly,
    variation: {
      full_boost: role === 'output',
      note: getVariationNote(element, role)
    },
    role_label: roleLabelOf(c, roles),
    skills: {
      normal:    { name: '普攻', cd: 0 },
      resonance: { name: '共鸣技能', cd: resonanceCd, cdKnown: resonanceKnown,
                   cdSource: resonanceSource,
                   cdLabel: c.resonanceCdLabel || ('CD ' + resonanceCd + 's'), element },
      assist:    { name: '协奏技能(切人释放)', cd: 0, cdKnown: false, cdSource: 'none',
                   cdLabel: '切人触发', energy_gen: role === 'buffer' ? 40 : 25 },
      ultimate:  { name: '共鸣解放', cd: ultimateCd, cdKnown: ultimateKnown,
                   cdSource: ultimateSource,
                   cdLabel: c.ultimateCdLabel || ('CD ' + ultimateCd + 's'),
                   cost: role === 'output' ? 200 : 160 }
    },
    marks: c.marks || [],
    notes: c.notes || [],
    // 机制数据（来自社区整理的《角色数据》），没有则标为待补充
    kit: (typeof CHARACTER_KITS !== 'undefined' && CHARACTER_KITS[c.id]) || null
  }, c);

  // 归一化后的扩展字段始终覆盖原始值, 旧数据与角色包都能直接用
  base.role = role;
  base.roles = roles;
  base.role_label = roleLabelOf(c, roles);
  base.systems = systems;
  base.systemTags = systemTags;
  base.aliases = aliases;
  base.forms = forms;
  base.search_names = searchNames;
  base.resonanceCdSource = resonanceSource;
  base.ultimateCdSource = ultimateSource;
  base.resonanceCdKnown = resonanceKnown;
  base.ultimateCdKnown = ultimateKnown;

  // 展示名跟随界面语言；内部判定（搜索 / roles / marks）仍用中文原字段
  // 用 <html lang> 判断，避免在 i18n.js 初始化完成前访问尚未赋值的 I18n（TDZ）
  const nameZh = base.name;
  Object.defineProperty(base, 'name', {
    enumerable: true,
    configurable: true,
    get() {
      const en = typeof I18N_EN_NAMES !== 'undefined' ? I18N_EN_NAMES[base.id] : '';
      const lang = (typeof document !== 'undefined' && document.documentElement)
        ? document.documentElement.lang
        : '';
      return lang === 'en' && en ? en : nameZh;
    }
  });

  return base;
}

const BASE_CHARACTERS = [...FIVE_STAR, ...FOUR_STAR].map(buildCharacter);
const CHARACTERS = BASE_CHARACTERS.slice();

/* ---------- 快速查找 ---------- */
const CHARACTER_MAP = {};
CHARACTERS.forEach(c => CHARACTER_MAP[c.id] = c);
function getChar(id) { return CHARACTER_MAP[id] || null; }

// 角色包重载前恢复内置角色表，避免被替换 / 追加的旧包角色残留
function resetCharacterRegistry() {
  CHARACTERS.length = 0;
  BASE_CHARACTERS.forEach(c => CHARACTERS.push(c));
  Object.keys(CHARACTER_MAP).forEach(id => delete CHARACTER_MAP[id]);
  CHARACTERS.forEach(c => { CHARACTER_MAP[c.id] = c; });
}

// 运行时注册角色包: 同 ID 覆盖，新 ID 追加（角色包模块调用）
function registerCharacter(raw, options) {
  if (!raw || typeof raw !== 'object' || typeof raw.id !== 'string' || !raw.id) return null;
  const opts = options && typeof options === 'object' ? options : {};
  const next = buildCharacter(raw);
  const index = CHARACTERS.findIndex(c => c.id === next.id);
  if (index >= 0) {
    if (opts.overwrite === false) return CHARACTERS[index];
    CHARACTERS[index] = next;
  } else {
    CHARACTERS.push(next);
  }
  CHARACTER_MAP[next.id] = next;
  return next;
}

function getByElement(element) {
  return CHARACTERS.filter(c => c.element === element);
}
