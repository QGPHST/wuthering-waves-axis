#!/usr/bin/env node
/* ============================================================
 * 纯逻辑单测 · js/recommend.js 组合评分边界
 *
 * 覆盖:
 *   空队伍 / 未知角色 / 已选角色排除 / 结果上限与排序 /
 *   理由去重与截断 / 三输出缺辅助 / 一键生成轴的时长与结构
 * 运行: node tests/unit/recommend.test.js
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

/* ---------- 载入纯逻辑模块 ---------- */

const sandbox = { console };
vm.createContext(sandbox);
[
  'data/constants.js',
  'data/mechanics.js',
  'data/characters.js',
  'data/character-kits.js',
  'data/character-index.js',
  'data/teams.js',
  'js/simulator.js',
  'js/team-library.js',
  'js/recommend.js'
].forEach(rel => {
  vm.runInContext(fs.readFileSync(path.join(ROOT, rel), 'utf8'), sandbox, { filename: rel });
});
vm.runInContext('globalThis.__R = Recommend; globalThis.__Sim = Simulator;', sandbox);

const R = sandbox.__R;
const Sim = sandbox.__Sim;

if (!R) {
  console.error('无法载入 Recommend');
  process.exit(1);
}

/* ---------- 1. 空队伍 ---------- */

section('空队伍 / 未知角色');

const empty = R.compute([]);
eq('空队伍返回 6 条', empty.length, 6);
check('评分降序', empty.every((item, i) => i === 0 || empty[i - 1].score >= item.score));
check('评分均为正', empty.every(item => item.score > 0));
check('每条都有理由', empty.every(item => item.reasons.length > 0));
check('理由不超过 4 条', empty.every(item => item.reasons.length <= 4));
check('未知角色按空队伍处理', R.compute(['nobody']).length === 6);

/* ---------- 2. 已选角色排除 / 结果上限 ---------- */

section('已选角色排除');

const team = ['yinlin', 'changli', 'jiyan'];
const picked = R.compute(team);
check('不推荐已选角色', picked.every(item => !team.includes(item.char.id)));
check('结果不超过 6 条', picked.length <= 6);
check('推荐项都是真实角色', picked.every(item => item.char && item.char.id));

const selectionReasons = picked.map(item => item.reasons.join('|'));
check('理由无重复词条',
  picked.every(item => new Set(item.reasons).size === item.reasons.length),
  selectionReasons.join(' / '));

/* ---------- 2.5 社区配队库 ---------- */

section('社区配队库联动');

const heartPair = R.compute(['xin', 'suoming']);
check('心 + 锁暝优先补守岸人 / 莉莉',
  heartPair.length > 0 && ['shorekeeper', 'lili'].includes(heartPair[0].char.id),
  heartPair.slice(0, 2).map(item => item.char.name).join(','));
check('补位理由带 T0 队伍',
  heartPair[0].reasons.some(reason => reason.includes('T0')) &&
  heartPair[0].reasons.some(reason => reason.includes('心锁')),
  heartPair[0].reasons.join('|'));

const icePair = R.compute(['feixue', 'luosela']);
check('绯雪 + 洛瑟菈优先补千咲 / 穗穗',
  icePair.length > 0 && ['chisa', 'suisui'].includes(icePair[0].char.id),
  icePair.slice(0, 2).map(item => item.char.name).join(','));

const aeroPair = R.compute(['cartethyia', 'ciaccona']);
check('卡提希娅 + 夏空推荐千咲 / 漂泊者·气动',
  aeroPair.slice(0, 3).some(item => ['chisa', 'rover-aero'].includes(item.char.id)),
  aeroPair.slice(0, 3).map(item => item.char.name).join(','));

const emptyCurated = R.compute([]);
check('空队伍初始推荐带梯队理由',
  emptyCurated.some(item => item.reasons.some(reason => /T[0-3]/.test(reason))),
  emptyCurated.map(item => item.reasons.join('|')).join(' / '));

/* ---------- 3. 缺辅助时补辅助 ---------- */

section('定位互补边界');

const threeOutputs = ['changli', 'jinhsi', 'camellya'];
const needBuffer = R.compute(threeOutputs);
check('三输出队伍仍有推荐', needBuffer.length > 0);

// 三输出时，辅助角色至少应出现在推荐池里（评分规则补辅助）
const allResults = R.compute(threeOutputs);
const bufferRecommended = allResults.some(item =>
  item.char.role === 'buffer' && item.reasons.some(reason => reason.includes('补辅助')));
check('缺辅助时辅助获得「补辅助」加分', bufferRecommended,
  allResults.map(item => item.char.name + ':' + item.char.role).join(','));

// 三辅助（buffer）时，输出角色应获得「补输出」
const threeBuffers = ['verina', 'baizhi', 'shorekeeper'];
const needOutput = R.compute(threeBuffers);
check('三辅助时输出获得「补输出」加分',
  needOutput.some(item => item.char.role === 'output' &&
    item.reasons.some(reason => reason.includes('补输出'))));

/* ---------- 4. 一键生成推荐轴 ---------- */

section('一键生成推荐轴');

eq('空队伍返回 null', R.generateRotation([]), null);
eq('未知角色返回 null', R.generateRotation(['nobody']), null);

const single = R.generateRotation(['yinlin']);
check('单人也能生成', !!single && Array.isArray(single.startupSteps) && Array.isArray(single.loopSteps));
check('生成步骤非空', single.startupSteps.length + single.loopSteps.length > 0);

const rotation = R.generateRotation(team);
check('三人队伍生成成功', !!rotation);
check('启动轴非空', rotation.startupSteps.length > 0);
check('循环轴非空', rotation.loopSteps.length > 0);

const startupTime = Sim.simulate(rotation.startupSteps, team).totalTime;
const loopTime = Sim.simulate(rotation.loopSteps, team).totalTime;
check('启动轴 ≤ 30 秒', startupTime <= 30, '实际 ' + startupTime);
check('循环轴 ≤ 30 秒', loopTime <= 30, '实际 ' + loopTime);

const lastStartup = rotation.startupSteps[rotation.startupSteps.length - 1];
const lastLoop = rotation.loopSteps[rotation.loopSteps.length - 1];
check('启动轴末步不是注释', lastStartup.type !== 'note');
check('循环轴末步不是注释', lastLoop.type !== 'note');
check('所有步骤类型合法',
  rotation.startupSteps.concat(rotation.loopSteps)
    .every(step => ['skill', 'switch', 'note'].includes(step.type)));
check('步骤角色都来自队伍',
  rotation.startupSteps.concat(rotation.loopSteps)
    .filter(step => step.type === 'skill')
    .every(step => team.includes(step.charId)));

// 生成器必须保留合计超过 30 秒、各段均合规的编排。
const presets = vm.runInContext('TEAM_ROWS.map(row => row[3])', sandbox);
const durations = presets.map(members => {
  const axis = R.generateRotation(members);
  return [axis.startupSteps, axis.loopSteps].map(list => Sim.simulate(list, members).totalTime);
});
check('所有预设队伍启动与循环各自符合上限', durations.length > 0 &&
  durations.every(pair => pair.every(sec => sec > 0 && sec <= 30)));
check('预设队伍有合计超过 30 秒的完整双段轴', durations.some(([a, b]) => a + b > 30));
console.log('预设队伍', durations.length, '合计超过 30 秒', durations.filter(([a, b]) => a + b > 30).length);

/* ---------- 汇总 ---------- */

console.log('\n' + '-'.repeat(56));
console.log(`recommend 单测: ${pass + fail} 项 · 通过 ${pass} · 失败 ${fail}`);
console.log('-'.repeat(56));
process.exit(fail ? 1 : 0);
