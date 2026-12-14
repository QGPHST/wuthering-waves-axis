#!/usr/bin/env node
/* ============================================================
 * 纯逻辑单测 · data/mechanics.js 机制判定
 *
 * 机制面板 / 配队推荐 / 轴模拟现在共用 teamMechanics()，
 * 这里锁定它的判定口径，避免三个模块再次各写一套：
 *   - 异常效应只认白名单施加者（同属性但 noAnomaly 的角色不算）
 *   - 偏谐分支 / 同奏 / 骇破区分「标记」与「备注」两种来源
 *   - 白名单与角色数据必须互相自洽
 *
 * 运行: node tests/unit/mechanics.test.js
 * 依赖: 仅 Node，不需要 Electron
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
    console.log('  ✓ ' + name);
  } else {
    fail += 1;
    console.log('  ✗ ' + name + (detail ? ' :: ' + detail : ''));
  }
}

function eq(name, actual, expected) {
  check(name, actual === expected, 'actual=' + JSON.stringify(actual));
}

/* ---------- 加载浏览器全局脚本 ---------- */

const sandbox = {};
vm.createContext(sandbox);
['constants.js', 'mechanics.js', 'characters.js', 'character-kits.js', 'character-index.js']
  .forEach(file => vm.runInContext(
    fs.readFileSync(path.join(ROOT, 'data', file), 'utf8'), sandbox
  ));
// 轴模拟器与机制共用同一份判定（开大门槛 / 白名单 / 层数上限）
vm.runInContext(
  fs.readFileSync(path.join(ROOT, 'js', 'simulator.js'), 'utf8'), sandbox
);

const api = vm.runInContext(`({
  CHARACTERS, ANOMALY_APPLIERS, ANOMALY_EFFECTS, RESONANCE_BRANCHES,
  CONCERT_SYSTEM, HACK_SYSTEM, ANOMALY_AFTER_ULTIMATE,
  teamMechanics, charAnomalyEffect, charHasMark, charHasNote,
  anomalyRequiresUltimate, getChar, Simulator
})`, sandbox);

const { CHARACTERS, ANOMALY_APPLIERS, ANOMALY_EFFECTS, ANOMALY_AFTER_ULTIMATE,
  teamMechanics, charAnomalyEffect, anomalyRequiresUltimate, getChar, Simulator } = api;

const names = list => list.map(c => c.name);
const holdersOf = (ids, key) => teamMechanics(ids.map(getChar).filter(Boolean)).anomalies[key].holders;

/* ---------- 空队伍 ---------- */

console.log('\n空队伍');
const empty = teamMechanics([]);
eq('震谐为空', empty.zhenxie.length, 0);
eq('集谐为空', empty.jixie.length, 0);
eq('同奏持有者为空', empty.concert.holders.length, 0);
eq('同奏响应者为空', empty.concert.responders.length, 0);
eq('骇破为空', empty.hack.length, 0);
eq('异常覆盖表覆盖 6 种属性', Object.keys(empty.anomalies).length, Object.keys(ANOMALY_EFFECTS).length);

/* ---------- 异常效应白名单 ---------- */

console.log('\n异常效应覆盖');
eq('心（白名单）可施加电磁', names(holdersOf(['xin'], 'electro')).join('、'), '心');
eq('吟霖（同属性但不在白名单）不计覆盖', holdersOf(['yinlin'], 'electro').length, 0);
eq('奥古斯塔标记 noAnomaly 不计覆盖', holdersOf(['augusta'], 'electro').length, 0);
eq('卡提希娅挂风蚀', names(holdersOf(['cartethyia'], 'aero')).join('、'), '卡提希娅');
eq('菲比挂光噪', names(holdersOf(['phoebe'], 'spectro')).join('、'), '菲比');
eq('维里奈（治疗位）不施加光噪', holdersOf(['verina'], 'spectro').length, 0);
eq('赞妮挂光噪', names(holdersOf(['zani'], 'spectro')).join('、'), '赞妮');
eq('卜灵挂电磁', names(holdersOf(['buling'], 'electro')).join('、'), '卜灵');
eq('千咲挂虚湮', names(holdersOf(['chisa'], 'havoc')).join('、'), '千咲');
eq('今汐（衍射非施加者）不计光噪', holdersOf(['jinhsi'], 'spectro').length, 0);

eq('charAnomalyEffect(心) = 电磁', (charAnomalyEffect(getChar('xin')) || {}).name, '电磁');
eq('charAnomalyEffect(吟霖) = null', charAnomalyEffect(getChar('yinlin')), null);
eq('charAnomalyEffect(奥古斯塔) = null', charAnomalyEffect(getChar('augusta')), null);

/* ---------- 偏谐 / 同奏 / 骇破 ---------- */

console.log('\n偏谐 / 同奏 / 骇破');
const jixieTeam = teamMechanics([getChar('qingxiao')]);
eq('清宵（集谐响应）计入集谐', jixieTeam.jixie.length, 1);
eq('清宵不计入震谐', jixieTeam.zhenxie.length, 0);

const zhenxieTeam = teamMechanics([getChar('aemeath')]);
eq('爱弥斯（震谐响应）计入震谐', zhenxieTeam.zhenxie.length, 1);
eq('爱弥斯不计入集谐', zhenxieTeam.jixie.length, 0);

const bothTeam = teamMechanics([getChar('qingxiao'), getChar('aemeath')]);
check('震谐 + 集谐同时入队（互斥提示的数据来源）',
  bothTeam.zhenxie.length === 1 && bothTeam.jixie.length === 1);

const doublTeam = teamMechanics([getChar('mornye')]);
check('莫宁同时带两种响应标记',
  doublTeam.zhenxie.length === 1 && doublTeam.jixie.length === 1);

const concertTeam = teamMechanics([getChar('xin'), getChar('jinhsi')]);
eq('同奏持有者：心 + 今汐', concertTeam.concert.holders.length, 2);
eq('同奏响应者：今汐（备注「可响应同奏」）',
  names(concertTeam.concert.responders).join('、'), '今汐');
eq('吟霖不构成同奏', teamMechanics([getChar('yinlin')]).concert.holders.length, 0);

eq('丽贝卡（骇破标记 + 备注）计入骇破',
  names(teamMechanics([getChar('rebecca')]).hack).join('、'), '丽贝卡');
eq('露西计入骇破', teamMechanics([getChar('lucy')]).hack.length, 1);
eq('忌炎不计入骇破', teamMechanics([getChar('jiyan')]).hack.length, 0);

/* ---------- 数据自洽 ---------- */

console.log('\n数据自洽');
const applierIds = new Set();
Object.entries(ANOMALY_APPLIERS).forEach(([element, ids]) => {
  ids.forEach(id => applierIds.add(id));
  const wrong = ids.filter(id => {
    const c = getChar(id);
    return !c || c.element !== element;
  });
  eq('白名单 ' + element + ' 的角色存在且属性一致', wrong.length, 0);
});

const badEffects = CHARACTERS.filter(c => {
  const effect = charAnomalyEffect(c);
  return effect ? !(c.effects || []).includes(effect.name) : false;
});
eq('能施加异常的角色 effects 与判定一致', badEffects.length, 0);

const mismatch = CHARACTERS.filter(c => {
  const effect = charAnomalyEffect(c);
  const listed = applierIds.has(c.id);
  return !!effect !== listed;
});
eq('noAnomaly / effects 与白名单一致', mismatch.length, 0);
if (mismatch.length) console.log('    不一致: ' + mismatch.map(c => c.name).join('、'));

const covered = new Set();
CHARACTERS.forEach(c => { if (charAnomalyEffect(c)) covered.add(c.id); });
eq('可施加异常的角色数与白名单一致', covered.size, applierIds.size);

/* ---------- 开大门槛（千咲 / 夏空） ---------- */

console.log('\n异常效应开大门槛');

const gatedSim = Simulator.simulate([
  { type: 'skill', charId: 'chisa', action: 'resonance' },
  { type: 'skill', charId: 'chisa', action: 'ultimate' },
  { type: 'skill', charId: 'chisa', action: 'normal' },
  { type: 'skill', charId: 'ciaccona', action: 'resonance' },
  { type: 'skill', charId: 'ciaccona', action: 'ultimate' },
  { type: 'skill', charId: 'ciaccona', action: 'normal' },
  { type: 'skill', charId: 'yangyang-xuanling', action: 'resonance' }
], ['chisa', 'ciaccona', 'yangyang-xuanling']);

eq('千咲开大前共鸣技能不叠虚湮', gatedSim.snapshots[0].stacks.havoc, undefined);
eq('千咲开大前无效应徽章', gatedSim.snapshots[0].effect, null);
eq('千咲开大本身不叠虚湮', gatedSim.snapshots[1].stacks.havoc, undefined);
eq('千咲开大后普攻叠 1 层虚湮', gatedSim.snapshots[2].stacks.havoc, 1);
eq('夏空开大前共鸣技能不叠风蚀', gatedSim.snapshots[3].stacks.aero, undefined);
eq('夏空开大本身不叠风蚀', gatedSim.snapshots[4].stacks.aero, undefined);
eq('夏空开大后普攻叠 1 层风蚀', gatedSim.snapshots[5].stacks.aero, 1);
eq('秧秧·玄翎仍即时叠虚湮', gatedSim.snapshots[6].stacks.havoc, 3);
eq('开大门槛名单为千咲 / 夏空', ANOMALY_AFTER_ULTIMATE.join(','), 'chisa,ciaccona');
check('anomalyRequiresUltimate 只匹配千咲 / 夏空',
  anomalyRequiresUltimate(getChar('chisa')) &&
  anomalyRequiresUltimate(getChar('ciaccona')) &&
  !anomalyRequiresUltimate(getChar('yangyang-xuanling')) &&
  !anomalyRequiresUltimate(getChar('cartethyia')),
  '判定与名单不一致');

/* ---------- 汇总 ---------- */

console.log('\n' + '-'.repeat(48));
console.log(`机制判定单测: ${pass + fail} 项 · 通过 ${pass} · 失败 ${fail}`);
if (fail) {
  console.log('存在失败项');
  process.exit(1);
}
console.log('全部通过');
