#!/usr/bin/env node
/* ============================================================
 * 角色抽屉纯逻辑单测（1.1.0 C1）
 *
 * 覆盖: 搜索 / 筛选 / 空槽选人 / 替换 / 槽位交换的纯计算。
 * 运行: node tests/unit/character-drawer.test.js
 * ============================================================ */

'use strict';

const path = require('path');
const Model = require(path.join(__dirname, '..', '..', 'js', 'character-drawer-model.js'));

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

const chars = [
  { id: 'camellya', name: '椿', rarity: 5, weapon: 'sword', roles: ['main'], search_names: ['椿', 'chun'] },
  { id: 'sanhua', name: '散华', rarity: 4, weapon: 'sword', roles: ['sub', 'support'], search_names: ['散华', 'sanhua'] },
  { id: 'shorekeeper', name: '守岸人', rarity: 5, weapon: 'instrument', roles: ['support', 'healer'], search_names: ['守岸人', 'shorekeeper'] },
  { id: 'verina', name: '维里奈', rarity: 5, weapon: 'instrument', roles: ['healer'], search_names: ['维里奈', 'weina'] },
  { id: 'unknown', name: '未知', rarity: 4, weapon: 'sword' }
];

console.log('\n角色抽屉 · 搜索与筛选');
check('空查询返回全部角色', Model.filterCharacters(chars).length === 5);
check('按中文名搜索', Model.filterCharacters(chars, { keyword: '守岸' }).map(c => c.id).join() === 'shorekeeper');
check('按 id / 别名不区分大小写', Model.filterCharacters(chars, { keyword: 'SHORE' }).length === 1 &&
  Model.filterCharacters(chars, { keyword: 'chun' }).map(c => c.id).join() === 'camellya');
check('查询前后空白被忽略', Model.filterCharacters(chars, { keyword: '  椿  ' }).map(c => c.id).join() === 'camellya');
check('按定位筛选 main', Model.filterCharacters(chars, { filters: { role: 'main' } }).map(c => c.id).join() === 'camellya');
check('按定位筛选 辅助', Model.filterCharacters(chars, { filters: { role: 'support' } }).map(c => c.id).join() === 'sanhua,shorekeeper');
check('按武器筛选 instrument', Model.filterCharacters(chars, { filters: { weapon: 'instrument' } }).length === 2);
check('按稀有度筛选 4 星', Model.filterCharacters(chars, { filters: { rarity: '4' } }).map(c => c.id).join() === 'sanhua,unknown');
check('搜索与筛选叠加', Model.filterCharacters(chars, { keyword: '守岸', filters: { rarity: '5', weapon: 'instrument' } }).length === 1);
check('缺 roles 字段不会误入选定定位', Model.filterCharacters(chars, { filters: { role: 'healer' } }).every(c => c.id !== 'unknown'));
check('缺字段角色仍可被空查询搜索', Model.filterCharacters([null, chars[4]], { keyword: '' }).length === 1);
check('无匹配返回空数组', Model.filterCharacters(chars, { keyword: '不存在' }).length === 0);
check('筛选计数只统计已选条件', Model.activeFilterCount({ role: 'main', weapon: '', rarity: '5' }) === 2 &&
  Model.activeFilterCount(null) === 0);

console.log('\n角色抽屉 · 槽位规划');
check('空队伍首个空槽是 0', Model.firstEmptySlot([]) === 0);
check('两人队伍首个空槽是 2', Model.firstEmptySlot(['a', 'b']) === 2);
check('满队伍没有空槽', Model.firstEmptySlot(['a', 'b', 'c']) === -1);
check('空槽选人返回 add 并定位槽位', (() => {
  const plan = Model.planSelect(['a'], 1, 'b');
  return plan.ok && plan.action === 'add' && plan.slot === 1;
})());
check('满队伍空槽选人仍是 add（补位）', (() => {
  const plan = Model.planSelect(['a', 'b'], 2, 'c');
  return plan.ok && plan.action === 'add' && plan.slot === 2;
})());
check('部分编成替换已有槽位返回 replace', (() => {
  const plan = Model.planSelect(['a', 'b'], 1, 'c');
  return plan.ok && plan.action === 'replace' && plan.slot === 1;
})());
check('满队伍替换已有槽位返回 replace', (() => {
  const plan = Model.planSelect(['a', 'b', 'c'], 0, 'd');
  return plan.ok && plan.action === 'replace' && plan.slot === 0;
})());
check('选中当前槽位角色无操作', (() => {
  const plan = Model.planSelect(['a', 'b'], 1, 'b');
  return !plan.ok && plan.reason === 'same';
})());
check('选中已在其它槽位的角色被拒绝', (() => {
  const plan = Model.planSelect(['a', 'b'], 0, 'b');
  return !plan.ok && plan.reason === 'in-team' && plan.slot === 1;
})());
check('无目标槽且队伍已满拒绝加入', (() => {
  const plan = Model.planSelect(['a', 'b', 'c'], -1, 'd');
  return !plan.ok && plan.reason === 'full';
})());
check('无目标槽且未满返回追加槽位', (() => {
  const plan = Model.planSelect(['a'], -1, 'b');
  return plan.ok && plan.action === 'add' && plan.slot === 1;
})());
check('无效角色 id 被拒绝', !Model.planSelect([], 0, '').ok);

console.log('\n角色抽屉 · 槽位交换');
check('交换两个已选槽位返回新数组', (() => {
  const team = ['a', 'b', 'c'];
  const plan = Model.planSwap(team, 0, 2);
  return plan.ok && plan.team.join() === 'c,b,a' && team.join() === 'a,b,c';
})());
check('部分编成交换两人', (() => {
  const plan = Model.planSwap(['a', 'b'], 0, 1);
  return plan.ok && plan.team.join() === 'b,a';
})());
check('同一槽位不交换', (() => {
  const plan = Model.planSwap(['a', 'b'], 1, 1);
  return !plan.ok && plan.reason === 'same';
})());
check('空槽不能参与交换', (() => {
  const plan = Model.planSwap(['a'], 0, 1);
  return !plan.ok && plan.reason === 'empty';
})());
check('越界槽位被拒绝', !Model.planSwap(['a', 'b'], 0, 3).ok && !Model.planSwap(['a', 'b'], -1, 0).ok);

console.log('\n' + '-'.repeat(48));
console.log(`角色抽屉单测: ${pass + fail} 项 · 通过 ${pass} · 失败 ${fail}`);
console.log('-'.repeat(48));
process.exit(fail ? 1 : 0);
