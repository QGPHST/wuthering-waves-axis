#!/usr/bin/env node
/* ============================================================
 * 数据校验 · data/characters.js + data/character-kits.js
 *
 * 目的: 改角色数据后一条命令发现问题（本地 / CI 均可跑）
 *   - id 唯一、名称非空
 *   - 属性 / 武器 / 定位取值在白名单内
 *   - 星级只允许 4 / 5，五星数量为 48
 *   - resonanceCd / ultimateCd 若填写必须是 0–60 的数字
 *   - 机制的 CD 标签若填写必须是非空字符串
 *   - 机制数据覆盖全部角色，字段非空，无多余 id
 *   - 尤诺 / 守岸人保持「无对应异常效应」标记
 * 运行: node tests/unit/data-validate.test.js
 * ============================================================ */

'use strict';

const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.resolve(__dirname, '..', '..');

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

function section(title) {
  console.log('\n' + title);
}

/* ---------- 载入数据 ---------- */

const sandbox = {
  console,
  localStorage: { getItem: () => null, setItem: () => {} }
};
vm.createContext(sandbox);

const charactersSrc = fs.readFileSync(path.join(ROOT, 'data', 'characters.js'), 'utf8');
const kitsSrc = fs.readFileSync(path.join(ROOT, 'data', 'character-kits.js'), 'utf8');

vm.runInContext(
  charactersSrc + '\n;globalThis.__CHARS = FIVE_STAR.concat(FOUR_STAR);',
  sandbox,
  { filename: 'data/characters.js' }
);
vm.runInContext(
  kitsSrc + '\n;globalThis.__ROWS = CHARACTER_KIT_ROWS;globalThis.__KITS = CHARACTER_KITS;',
  sandbox,
  { filename: 'data/character-kits.js' }
);

const CHARS = sandbox.__CHARS || [];
const ROWS = sandbox.__ROWS || [];
const KITS = sandbox.__KITS || {};

const ELEMENTS = ['aero', 'electro', 'fusion', 'glacio', 'havoc', 'spectro'];
const WEAPONS = ['longblade', 'gauntlet', 'sword', 'pistol', 'instrument'];
const ROLES = ['output', 'buffer'];

/* ---------- 角色基础信息 ---------- */

section('角色基础信息');
check('角色总数至少 60', CHARS.length >= 60, '实际 ' + CHARS.length);

const ids = CHARS.map(c => c.id);
const dupIds = ids.filter((id, i) => ids.indexOf(id) !== i);
check('角色 id 唯一', dupIds.length === 0, '重复: ' + [...new Set(dupIds)].join(', '));
check('角色名非空', CHARS.every(c => typeof c.name === 'string' && c.name.trim().length > 0));

check('星级只有 4 / 5', CHARS.every(c => c.rarity === 4 || c.rarity === 5),
  CHARS.filter(c => c.rarity !== 4 && c.rarity !== 5).map(c => c.id).join(', '));
check('五星数量至少 48', CHARS.filter(c => c.rarity === 5).length >= 48,
  String(CHARS.filter(c => c.rarity === 5).length));
check('五星 + 四星 = 角色总数',
  CHARS.filter(c => c.rarity === 5).length + CHARS.filter(c => c.rarity === 4).length === CHARS.length);

const badElement = CHARS.filter(c => !ELEMENTS.includes(c.element)).map(c => c.id);
check('属性取值合法', badElement.length === 0, badElement.join(', '));

const badWeapon = CHARS.filter(c => !WEAPONS.includes(c.weapon)).map(c => c.id);
check('武器取值合法', badWeapon.length === 0, badWeapon.join(', '));

const badRole = CHARS.filter(c => !ROLES.includes(c.role)).map(c => c.id);
check('定位取值合法', badRole.length === 0, badRole.join(', '));

const ROLE_TAGS = ['main', 'sub', 'support', 'healer'];
const badRoles = CHARS.filter(c => c.roles !== undefined &&
  (!Array.isArray(c.roles) || c.roles.some(tag => !ROLE_TAGS.includes(tag))));
check('roles 只使用 main / sub / support / healer', badRoles.length === 0,
  badRoles.map(c => c.id).join(', '));
check('扩展字段为字符串数组',
  CHARS.every(c => c.systems === undefined || (Array.isArray(c.systems) &&
    c.systems.every(item => typeof item === 'string'))) &&
  CHARS.every(c => c.aliases === undefined || (Array.isArray(c.aliases) &&
    c.aliases.every(item => typeof item === 'string'))));

/* ---------- 共鸣技能 CD ---------- */

section('共鸣技能 CD');
const badCd = CHARS.filter(c => c.resonanceCd !== undefined &&
  (!Number.isFinite(c.resonanceCd) || c.resonanceCd < 0 || c.resonanceCd > 30));
check('resonanceCd 为 0–30 秒（0 = 无冷却）', badCd.length === 0, badCd.map(c => c.id).join(', '));
check('已收录部分角色 E CD（其余回落 10s）', CHARS.filter(c => c.resonanceCd !== undefined).length >= 17,
  String(CHARS.filter(c => c.resonanceCd !== undefined).length));
const badUltCd = CHARS.filter(c => c.ultimateCd !== undefined &&
  (!Number.isFinite(c.ultimateCd) || c.ultimateCd < 0 || c.ultimateCd > 60));
check('ultimateCd 为 0–60 秒（0 = 状态触发 / 无固定 CD）', badUltCd.length === 0, badUltCd.map(c => c.id).join(', '));
check('已收录 R CD 的角色至少 60 个', CHARS.filter(c => c.ultimateCd !== undefined).length >= 60,
  String(CHARS.filter(c => c.ultimateCd !== undefined).length));
const badCdLabel = CHARS.filter(c =>
  (c.resonanceCdLabel !== undefined && (!String(c.resonanceCdLabel).trim() || String(c.resonanceCdLabel).length > 20)) ||
  (c.ultimateCdLabel !== undefined && (!String(c.ultimateCdLabel).trim() || String(c.ultimateCdLabel).length > 20)));
check('CD 标签为 1–20 字字符串', badCdLabel.length === 0, badCdLabel.map(c => c.id).join(', '));

/* ---------- 异常效应白名单 ---------- */

section('异常效应');
const iuno = CHARS.find(c => c.id === 'iuno');
const shorekeeper = CHARS.find(c => c.id === 'shorekeeper');
check('尤诺标记无风蚀效应', !!iuno && iuno.noAnomaly === true);
check('守岸人标记无光噪效应', !!shorekeeper && shorekeeper.noAnomaly === true);

const verina = CHARS.find(c => c.id === 'verina');
check('维里奈不再标记光噪 / 光噪异常', !!verina &&
  !(verina.marks || []).includes('光噪') &&
  !(verina.notes || []).some(note => String(note).includes('光噪')));
const galbrena = CHARS.find(c => c.id === 'galbrena');
check('嘉贝莉娜备注写入声骸技能伤害', !!galbrena &&
  (galbrena.notes || []).includes('声骸技能伤害'));

const badMarks = CHARS.filter(c => c.marks !== undefined &&
  (!Array.isArray(c.marks) || c.marks.length === 0 || c.marks.some(m => !String(m).trim())));
check('marks 为非空字符串数组', badMarks.length === 0, badMarks.map(c => c.id).join(', '));

/* ---------- 机制数据 ---------- */

section('机制数据');
check('机制行数覆盖全部角色', ROWS.length === CHARS.length, '行数 ' + ROWS.length);

const kitIds = Object.keys(KITS);
check('机制 id 与角色 id 完全一致',
  kitIds.length === ids.length && ids.every(id => kitIds.includes(id)),
  '缺少: ' + ids.filter(id => !kitIds.includes(id)).join(', '));

const badFields = kitIds.filter(id => {
  const kit = KITS[id];
  return !kit || ['resonance', 'lib', 'outro', 'core'].some(key =>
    typeof kit[key] !== 'string' || kit[key].trim().length === 0);
});
check('机制四字段（共鸣技能 / 解放 / 延奏 / 核心）均非空', badFields.length === 0, badFields.join(', '));

const badRow = ROWS.filter(row => !Array.isArray(row) || row.length !== 4 ||
  row.some(cell => typeof cell !== 'string'));
check('机制行格式为 [id, lib, outro, core]', badRow.length === 0, String(badRow.length));

/* ---------- 汇总 ---------- */

console.log('\n' + '-'.repeat(56));
console.log(`数据校验: ${pass + fail} 项 · 通过 ${pass} · 失败 ${fail}`);
console.log('-'.repeat(56));
process.exit(fail ? 1 : 0);
