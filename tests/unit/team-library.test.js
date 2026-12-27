#!/usr/bin/env node
/* ============================================================
 * 纯逻辑单测 · data/teams.js + js/team-library.js
 *
 * 覆盖:
 *   配队库规模 / 梯队分布 / 成员去重
 *   角色查询 / 组合查询 / 补位候选 / 最佳队伍
 *   引用未实装角色时自动标记不可用（前向兼容）
 * 运行: node tests/unit/team-library.test.js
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

function eq(name, actual, expected) {
  check(name, JSON.stringify(actual) === JSON.stringify(expected),
    '期望 ' + JSON.stringify(expected) + '，实际 ' + JSON.stringify(actual));
}

function section(title) {
  console.log('\n' + title);
}

/* ---------- 载入 ---------- */

const sandbox = { console };
vm.createContext(sandbox);
[
  'data/constants.js',
  'data/mechanics.js',
  'data/characters.js',
  'data/character-kits.js',
  'data/character-index.js',
  'data/teams.js',
  'js/team-library.js'
].forEach(rel => {
  vm.runInContext(fs.readFileSync(path.join(ROOT, rel), 'utf8'), sandbox, { filename: rel });
});
vm.runInContext(
  'globalThis.__T = TeamLibrary; globalThis.__ROWS = TEAM_ROWS; globalThis.__CHARS = CHARACTERS;',
  sandbox
);

const T = sandbox.__T;
const ROWS = sandbox.__ROWS || [];
const CHARS = sandbox.__CHARS || [];

if (!T) {
  console.error('无法载入 TeamLibrary');
  process.exit(1);
}

/* ---------- 数据规模 ---------- */

section('配队库数据');

eq('原始行数', ROWS.length, 126);
eq('解析后队伍数', T.all().length, 126);
eq('梯队分布', T.stats().byTier, { T0: 13, 'T0.5': 25, T1: 23, T2: 18, T3: 47 });

const badMembers = T.all().filter(team =>
  team.memberIds.length !== 3 || new Set(team.memberIds).size !== 3);
eq('每队 3 个不重复成员', badMembers.length, 0);

const badTier = T.all().filter(team => !T.TIERS.includes(team.tier));
eq('梯队取值合法', badTier.length, 0);

const badStar = T.all().filter(team => !Number.isFinite(team.star) || team.star < 0 || team.star > 5);
eq('适配度星级在 0–5', badStar.length, 0);

const names = T.all().map(team => team.name);
eq('队伍名唯一', new Set(names).size, names.length);

/* ---------- 前向兼容 ---------- */

section('未实装角色');

const stats = T.stats();
check('可用队伍 + 不可用队伍 = 总数',
  stats.available + stats.unavailable === stats.total,
  JSON.stringify(stats));
check('缺失成员都不是当前角色',
  stats.missingMembers.every(id => !CHARS.some(c => c.id === id)),
  JSON.stringify(stats.missingMembers));
check('不可用队伍不参与候选',
  T.candidates([stats.missingMembers[0] || 'nobody']).length === 0,
  JSON.stringify(stats.missingMembers));
check('仍可按角色查到未实装队伍的原始数据',
  !stats.missingMembers.length || T.byCharacter(stats.missingMembers[0]).length > 0,
  JSON.stringify(stats.missingMembers));

/* ---------- 查询 ---------- */

section('队伍查询');

const xinTeams = T.byCharacter('xin').map(team => team.name);
check('心可查到心锁守 / 心锁莉',
  xinTeams.includes('心锁守') && xinTeams.includes('心锁莉'),
  xinTeams.join(','));

const heartPair = T.containingAll(['xin', 'suoming']);
check('心 + 锁暝可查到成队',
  heartPair.some(team => team.name === '心锁守') &&
  heartPair.some(team => team.name === '心锁莉'),
  heartPair.map(team => team.name).join(','));

const heartCands = T.candidates(['xin', 'suoming']);
check('心 + 锁暝补位优先守岸人 / 莉莉',
  heartCands.length >= 2 &&
  ['shorekeeper', 'lili'].includes(heartCands[0].id) &&
  ['shorekeeper', 'lili'].includes(heartCands[1].id),
  JSON.stringify(heartCands.slice(0, 3)));
check('补位理由带 T0 队伍',
  heartCands[0].best.tier === 'T0',
  heartCands[0].best && heartCands[0].best.name);

const feixueCands = T.candidates(['feixue', 'luosela']).map(item => item.id);
check('绯雪 + 洛瑟菈补位千咲 / 穗穗',
  feixueCands.includes('chisa') && feixueCands.includes('suisui'),
  feixueCands.join(','));

const cartCands = T.candidates(['cartethyia', 'ciaccona']);
check('卡提希娅 + 夏空可补千咲（T0.5）',
  cartCands.some(item => item.id === 'chisa' && item.best.tier === 'T0.5'),
  JSON.stringify(cartCands.slice(0, 3)));

eq('空选择不返回候选', T.candidates([]), []);
check('单角色可查最佳队伍', !!T.bestFor('xin') && T.bestFor('xin').tier === 'T0');
check('未知角色无候选', T.candidates(['nobody']).length === 0);

const ranked = T.rankedCharacters();
check('空队伍初始排序包含 T0 角色',
  ranked.length > 0 && ranked[0].best.tier === 'T0',
  ranked[0] && ranked[0].best && ranked[0].best.name);

eq('T0 队伍数', T.byTier('T0').length, 13);
check('梯队排序 T0 在 T1 前', T.tierRank('T0') < T.tierRank('T1'));

const annaTeams = T.byCharacter('anna').map(team => team.name);
check('安娜可查到 4.0 补录队伍，含爱安露 / 锁安露 / 安娜露莫',
  annaTeams.includes('爱安露') && annaTeams.includes('锁安露') && annaTeams.includes('安娜露莫'),
  annaTeams.join(','));
check('露希尔最佳队伍为 T0 爱安露，安娜 + 爱弥斯补位优先露希尔',
  T.bestFor('lucielle') && T.bestFor('lucielle').tier === 'T0' &&
  (T.candidates(['aemeath', 'anna'])[0] || {}).id === 'lucielle',
  JSON.stringify(T.candidates(['aemeath', 'anna']).slice(0, 3)));
check('4.0 新角色全部队伍可用',
  T.all().filter(team => team.memberIds.some(id => ['anna', 'lucielle'].includes(id)))
    .every(team => team.available !== false),
  T.stats().missingMembers.join(','));

/* ---------- 汇总 ---------- */

console.log('\n' + '-'.repeat(56));
console.log(`team-library 单测: ${pass + fail} 项 · 通过 ${pass} · 失败 ${fail}`);
console.log('-'.repeat(56));
process.exit(fail ? 1 : 0);
