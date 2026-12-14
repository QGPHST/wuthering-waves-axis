#!/usr/bin/env node
/* ============================================================
 * 纯逻辑单测 · data/character-kits.js 角色机制数据
 *
 * 覆盖: 角色覆盖完整性 / 字段非空 / 无多余 id / 属性修正回归 / 共鸣技能 CD
 * 运行: node tests/unit/character-kits.test.js
 * 依赖: 仅 Node，不需要 Electron
 * ============================================================ */

'use strict';

const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.resolve(__dirname, '..', '..');

let pass = 0;
let fail = 0;
const failures = [];

function check(name, cond, detail) {
  if (cond) {
    pass += 1;
    console.log('  ✓ ' + name);
  } else {
    fail += 1;
    failures.push(name + (detail ? ' :: ' + detail : ''));
    console.log('  ✗ ' + name + (detail ? ' :: ' + detail : ''));
  }
}

function eq(name, actual, expected) {
  check(name, actual === expected, 'actual=' + JSON.stringify(actual));
}

/* ---------- 加载浏览器全局脚本 ---------- */

const sandbox = {};
vm.createContext(sandbox);
vm.runInContext(fs.readFileSync(path.join(ROOT, 'data', 'constants.js'), 'utf8'), sandbox);
vm.runInContext(fs.readFileSync(path.join(ROOT, 'data', 'mechanics.js'), 'utf8'), sandbox);
vm.runInContext(fs.readFileSync(path.join(ROOT, 'data', 'characters.js'), 'utf8'), sandbox);
vm.runInContext(fs.readFileSync(path.join(ROOT, 'data', 'character-kits.js'), 'utf8'), sandbox);
vm.runInContext(fs.readFileSync(path.join(ROOT, 'data', 'character-index.js'), 'utf8'), sandbox);
const { FIVE_STAR, FOUR_STAR, CHARACTER_KITS, CHARACTERS } = vm.runInContext(
  '({ FIVE_STAR, FOUR_STAR, CHARACTER_KITS, CHARACTERS })', sandbox
);

const all = [...FIVE_STAR, ...FOUR_STAR];

console.log('\n角色与机制数据');
check('五星角色至少 48 个', FIVE_STAR.length >= 48, 'actual=' + FIVE_STAR.length);
check('四星角色至少 12 个', FOUR_STAR.length >= 12, 'actual=' + FOUR_STAR.length);
check('角色总数至少 60', all.length >= 60, 'actual=' + all.length);
eq('角色 id 无重复', new Set(all.map(c => c.id)).size, all.length);

const missing = all.filter(c => !CHARACTER_KITS[c.id]).map(c => c.name);
eq('每个角色都有机制数据', missing.length, 0);
if (missing.length) console.log('    缺失: ' + missing.join('、'));

const ids = new Set(all.map(c => c.id));
const extra = Object.keys(CHARACTER_KITS).filter(id => !ids.has(id));
eq('机制数据没有多余 id', extra.length, 0);
if (extra.length) console.log('    多余: ' + extra.join('、'));

console.log('\n字段完整性');
const noRes = Object.entries(CHARACTER_KITS)
  .filter(([, kit]) => typeof kit.resonance !== 'string' || !kit.resonance.trim())
  .map(([id]) => id);
eq('每条都有共鸣技能说明', noRes.length, 0);
if (noRes.length) console.log('    缺共鸣技能: ' + noRes.join('、'));

const noOutro = Object.entries(CHARACTER_KITS)
  .filter(([, kit]) => typeof kit.outro !== 'string' || !kit.outro.trim())
  .map(([id]) => id);
eq('每条都有延奏说明', noOutro.length, 0);
if (noOutro.length) console.log('    缺延奏: ' + noOutro.join('、'));

const noCore = Object.entries(CHARACTER_KITS)
  .filter(([, kit]) => typeof kit.core !== 'string' || !kit.core.trim())
  .map(([id]) => id);
eq('每条都有核心机制', noCore.length, 0);

const tooLong = Object.entries(CHARACTER_KITS)
  .filter(([, kit]) => [kit.resonance, kit.lib, kit.outro, kit.core].some(v => typeof v === 'string' && v.length > 160))
  .map(([id]) => id);
eq('单条说明不超过 160 字（避免详情面板撑爆）', tooLong.length, 0);
if (tooLong.length) console.log('    过长: ' + tooLong.join('、'));

console.log('\n属性修正回归');
const map = {};
all.forEach(c => { map[c.id] = c; });
eq('景燃为热熔', map.jingran.element, 'fusion');
eq('菲比为衍射', map.phoebe.element, 'spectro');
eq('景燃仍在五星列表', map.jingran.rarity, 5);

console.log('\n属性分布');
const byElement = {};
all.forEach(c => { byElement[c.element] = (byElement[c.element] || 0) + 1; });
const elementTotal = Object.values(byElement).reduce((a, b) => a + b, 0);
eq('属性计数合计等于角色总数', elementTotal, all.length);
check('六个属性都有角色', Object.keys(byElement).length === 6,
  JSON.stringify(byElement));

console.log('\n共鸣技能冷却');
const cdMap = {};
all.forEach(c => { cdMap[c.id] = c; });
const withCd = all.filter(c => Number.isFinite(c.resonanceCd));
check('已收录共鸣技能 CD 的角色至少 17 个', withCd.length >= 17,
  'actual=' + withCd.length);
const badCd = withCd.filter(c => c.resonanceCd < 0 || c.resonanceCd > 60).map(c => c.name);
eq('CD 数值都在 0-60 秒之间', badCd.length, 0);
if (badCd.length) console.log('    越界: ' + badCd.join('、'));
eq('忌炎 E CD = 7s', cdMap.jiyan.resonanceCd, 7);
eq('白芷 E CD = 16s', cdMap.baizhi.resonanceCd, 16);
eq('凌阳 E CD = 0s（无冷却，需连段替换强化版）', cdMap.lingyang.resonanceCd, 0);
eq('漂泊者·衍射 E CD = 6s', cdMap['rover-spectro'].resonanceCd, 6);
eq('吟霖 E CD = 12s', cdMap.yinlin.resonanceCd, 12);

const charMap = {};
CHARACTERS.forEach(c => { charMap[c.id] = c; });
eq('CD 已写入 skills.resonance.cd', charMap.jiyan.skills.resonance.cd, 7);
eq('CD 同步到 rotation.cooldown.resonance', charMap.baizhi.rotation.cooldown.resonance, 16);
eq('灯灯 E CD = 1s（E 为形态切换）', charMap.dengdeng.skills.resonance.cd, 1);
eq('秧秧·玄翎 E CD = 0s（剑式切换）', charMap['yangyang-xuanling'].skills.resonance.cd, 0);
eq('0s CD 的技能卡显示「CD 0s」', charMap['yangyang-xuanling'].skills.resonance.cdLabel, 'CD 0s');
const noCd = vm.runInContext(`registerCharacter({
  id: 'test-no-cd', name: '测试无CD', rarity: 4, element: 'aero', weapon: 'sword'
})`, sandbox);
eq('文档未收录的角色回落默认 10s', noCd.skills.resonance.cd, 10);
eq('未收录角色不写 resonanceCd 字段', noCd.resonanceCd === undefined, true);
eq('忌炎 R CD 写入 skills.ultimate.cd', charMap.jiyan.skills.ultimate.cd, 16);
eq('R CD 同步到 rotation.cooldown.ultimate', charMap.baizhi.rotation.cooldown.ultimate, 25);
eq('协奏技能不再显示固定 CD', charMap.jiyan.skills.assist.cd, 0);
eq('协奏技能文案为切人触发', charMap.jiyan.skills.assist.cdLabel, '切人触发');
eq('状态触发的 R 显示状态触发', charMap.phrolova.skills.ultimate.cdLabel, '状态触发');

console.log('\n扩展字段（4.0 数据档案）');
const rolesOnly = vm.runInContext(`registerCharacter({
  id: 'test-roles-only', name: '测试角色', rarity: 5, element: 'fusion', weapon: 'sword',
  roles: ['sub', 'support'], systems: ['聚爆'], aliases: ['测试别名']
})`, sandbox);
check('只写 roles 也能补全 role', rolesOnly.role === 'output', 'actual=' + rolesOnly.role);
check('roles 推导展示文案', rolesOnly.role_label === '副C / 辅助', 'actual=' + rolesOnly.role_label);
check('systemTags 合并 systems', rolesOnly.systemTags.includes('聚爆'));
check('search_names 包含别名', rolesOnly.search_names.includes('测试别名'));

console.log('\n--------------------------------------------------------');
console.log('单测总计: ' + (pass + fail) + ' 项 · 通过 ' + pass + ' · 失败 ' + fail);
if (fail) {
  console.log('失败项:');
  failures.forEach(f => console.log('  - ' + f));
  process.exit(1);
}
console.log('全部通过');
console.log('--------------------------------------------------------');
