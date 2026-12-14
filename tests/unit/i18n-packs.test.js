#!/usr/bin/env node
/* ============================================================
 * 纯逻辑单测 · js/i18n.js / js/character-packs.js
 * 运行: node tests/unit/i18n-packs.test.js
 * ============================================================ */

'use strict';

const path = require('path');
const fs = require('fs');
const vm = require('vm');

const ROOT = path.resolve(__dirname, '..', '..');

// i18n.js 的静态词条在 data/i18n-en-base.js；Node 单测先加载到全局
const baseSrc = fs.readFileSync(path.join(ROOT, 'data', 'i18n-en-base.js'), 'utf8');
const baseCtx = {};
vm.createContext(baseCtx);
global.I18N_EN_BASE = vm.runInContext(baseSrc + '\nI18N_EN_BASE', baseCtx);

const I18n = require(path.join(ROOT, 'js', 'i18n.js'));
const CharacterPacks = require(path.join(ROOT, 'js', 'character-packs.js'));

let pass = 0;
let fail = 0;

function check(name, cond, detail) {
  if (cond) {
    pass += 1;
    console.log('  \u2713 ' + name);
  } else {
    fail += 1;
    console.log('  \u2717 ' + name + (detail ? ' \u2192 ' + detail : ''));
  }
}

function eq(name, actual, expected) {
  check(name, JSON.stringify(actual) === JSON.stringify(expected),
    '期望 ' + JSON.stringify(expected) + '，实际 ' + JSON.stringify(actual));
}

function section(title) {
  console.log('\n' + title);
}

/* ---------- i18n ---------- */

section('i18n 中英切换');

eq('默认中文', I18n.getLang(), 'zh');
eq('中文原样返回', I18n.t('主页'), '主页');
eq('切到英文', I18n.setLang('en'), 'en');
eq('英文映射', I18n.t('主页'), 'Home');
eq('设置页映射', I18n.t('设置'), 'Settings');
eq('未知文案回退原文', I18n.t('不存在的文案'), '不存在的文案');
eq('参数替换', I18n.t('已选 {n} 步', { n: 3 }), '3 selected');
eq('翻译文本节点', I18n.translate(' 主页 '), ' Home ');
eq('未收录文本不翻译', I18n.translate('不存在的角色台词'), '不存在的角色台词');
eq('非法语言回退中文', I18n.setLang('fr'), 'zh');
eq('回退后中文生效', I18n.t('关于'), '关于');
eq('语言列表', I18n.LANGS, ['zh', 'en']);
eq('语言标签', I18n.LANG_LABEL.en, 'English');
check('英文词条数量充足', Object.keys(I18n.EN).length >= 120,
  '实际 ' + Object.keys(I18n.EN).length);

/* ---------- 角色包 ---------- */

section('角色包校验');

const builtinPack = CharacterPacks.parse(
  require('fs').readFileSync(path.join(ROOT, 'data', 'packs', 'characters.json'), 'utf8')
);
check('内置角色包可解析', builtinPack.ok === true, JSON.stringify(builtinPack.errors || builtinPack));
check('内置角色包至少 60 人', builtinPack.pack && builtinPack.pack.characters.length >= 60,
  String(builtinPack.pack && builtinPack.pack.characters.length));
eq('内置角色包版本标签', builtinPack.pack && builtinPack.pack.pack, 'builtin');

/* ---------- 角色包扩展字段（4.0 数据更新前向兼容） ---------- */

section('角色包扩展字段');

const extended = CharacterPacks.normalizeCharacter({
  id: 'test-main',
  name: '测试主C',
  rarity: 5,
  element: 'fusion',
  weapon: 'sword',
  roles: ['main', 'sub'],
  roleLabel: '主C / 副C',
  version: '4.0',
  tier: 'T0',
  systems: ['聚爆', '震谐'],
  aliases: ['测试C'],
  forms: ['常态', { name: '爆发' }],
  kit: { lib: '解放', resonance: '共鸣技能', variation: '变奏', outro: '延奏', core: '核心' }
});
check('roles 可替代 role 推导输出定位',
  extended.char && extended.char.role === 'output', JSON.stringify(extended.errors || extended));
eq('roles 保留', extended.char && extended.char.roles, ['main', 'sub']);
eq('roleLabel 保留', extended.char && extended.char.roleLabel, '主C / 副C');
eq('version / tier 保留', extended.char && [extended.char.version, extended.char.tier], ['4.0', 'T0']);
eq('systems / aliases 保留', extended.char && [extended.char.systems, extended.char.aliases],
  [['聚爆', '震谐'], ['测试C']]);
eq('forms 兼容对象写法', extended.char && extended.char.forms, ['常态', '爆发']);
eq('kit 支持新版字段', extended.char && extended.char.kit.resonance, '共鸣技能');

const supportOnly = CharacterPacks.normalizeCharacter({
  id: 'test-support', name: '测试辅助', rarity: 4, element: 'spectro', weapon: 'instrument',
  roles: ['healer', 'support']
});
check('纯 roles 辅助推导 buffer', supportOnly.char && supportOnly.char.role === 'buffer',
  JSON.stringify(supportOnly.errors || supportOnly));
check('roles 与 role 冲突时以 roles 为准',
  CharacterPacks.normalizeCharacter({
    id: 'test-conflict', name: '测试', rarity: 5, element: 'aero', weapon: 'sword',
    role: 'output', roles: ['support']
  }).char.role === 'buffer');
check('缺少 role 且缺少 roles 被拒',
  CharacterPacks.normalizeCharacter({
    id: 'test-bad', name: '测试', rarity: 5, element: 'aero', weapon: 'sword'
  }).errors.length > 0);
check('非法 roles 被忽略后仍可回退 role',
  CharacterPacks.normalizeCharacter({
    id: 'test-fallback', name: '测试', rarity: 5, element: 'aero', weapon: 'sword',
    role: 'buffer', roles: ['dps']
  }).char.role === 'buffer');

const goodPack = {
  format: 'wwcharacters',
  version: 1,
  pack: '测试包',
  dataVersion: '2026.12',
  gameVersion: '3.0',
  characters: [
    { id: 'test-a', name: '测试甲', rarity: 5, element: 'aero', weapon: 'sword', role: 'output',
      notes: ['快速协奏'], marks: ['风蚀'], resonanceCd: 8 },
    { id: 'test-b', name: '测试乙', rarity: 4, element: 'glacio', weapon: 'instrument', role: 'buffer' }
  ]
};

const normalized = CharacterPacks.normalizePack(goodPack);
check('合法角色包通过', normalized.ok === true, JSON.stringify(normalized.errors || normalized));
eq('包名保留', normalized.pack.pack, '测试包');
eq('角色数量', normalized.pack.characters.length, 2);
eq('数据版本保留', normalized.pack.dataVersion, '2026.12');
eq('角色备注保留', normalized.pack.characters[0].notes, ['快速协奏']);

check('format 不对被拒',
  CharacterPacks.normalizePack(Object.assign({}, goodPack, { format: 'x' })).ok === false);
check('version 不对被拒',
  CharacterPacks.normalizePack(Object.assign({}, goodPack, { version: 2 })).ok === false);
check('空角色列表被拒',
  CharacterPacks.normalizePack(Object.assign({}, goodPack, { characters: [] })).ok === false);
check('非法 id 被拒', CharacterPacks.normalizePack({
  ...goodPack,
  characters: [{ id: 'A Bad Id', name: 'x', rarity: 5, element: 'aero', weapon: 'sword', role: 'output' }]
}).ok === false);
check('非法属性被拒', CharacterPacks.normalizePack({
  ...goodPack,
  characters: [{ id: 'ok-id', name: 'x', rarity: 5, element: 'fire', weapon: 'sword', role: 'output' }]
}).ok === false);
check('非法稀有度被拒', CharacterPacks.normalizePack({
  ...goodPack,
  characters: [{ id: 'ok-id', name: 'x', rarity: 6, element: 'aero', weapon: 'sword', role: 'output' }]
}).ok === false);
check('重复 id 被拒', CharacterPacks.normalizePack({
  ...goodPack,
  characters: [goodPack.characters[0], goodPack.characters[0]]
}).ok === false);
check('空文本被拒', CharacterPacks.parse('').ok === false);
check('非法 JSON 被拒', CharacterPacks.parse('{').ok === false);

section('角色包 apply');

const registry = new Map();
global.CHARACTERS = [
  { id: 'test-a', name: '旧测试甲' }
];
global.registerCharacter = char => {
  registry.set(char.id, char);
  return char;
};

const applied = CharacterPacks.apply(goodPack);
check('应用成功', applied.ok === true, JSON.stringify(applied.errors));
eq('覆盖 1 个', applied.replaced, 1);
eq('新增 1 个', applied.added, 1);
eq('注册表记录 2 个', registry.size, 2);
eq('可见已加载包', CharacterPacks.list().length, 1);
eq('包内角色数', CharacterPacks.list()[0].count, 2);

CharacterPacks.reset();
eq('reset 清空列表', CharacterPacks.list().length, 0);

/* ---------- 汇总 ---------- */

console.log('\n' + '-'.repeat(56));
console.log(`i18n / 角色包单测: ${pass + fail} 项 · 通过 ${pass} · 失败 ${fail}`);
console.log('-'.repeat(56));
process.exit(fail ? 1 : 0);
