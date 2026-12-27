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
  anomalyRequiresUltimate, getChar, Simulator, CharacterModes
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

/* ---------- 锁暝不带电磁效应 ---------- */

console.log('\n锁暝异常效应');
const suoming = getChar('suoming');
eq('锁暝标记 noAnomaly', suoming.noAnomaly, true);
eq('锁暝 effects 为空', suoming.effects.length, 0);
eq('锁暝不在电磁施加者白名单', ANOMALY_APPLIERS.electro.includes('suoming'), false);
eq('锁暝不计入电磁异常持有者', names(holdersOf(['lili', 'xin', 'suoming'], 'electro')).join(), '心');
const suomingSim = Simulator.simulate([
  { type: 'skill', charId: 'suoming', action: 'resonance' },
  { type: 'skill', charId: 'suoming', action: 'normal' },
  { type: 'skill', charId: 'suoming', action: 'ultimate' }
], ['lili', 'xin', 'suoming']);
check('锁暝技能不叠电磁层数且无异常徽章',
  suomingSim.snapshots.every(s => !s.effect && s.stacks.electro === undefined) &&
  Object.keys(suomingSim.stacks).length === 0, JSON.stringify(suomingSim.stacks));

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

/* ---------- 轴级共鸣模态 ---------- */

const modes = api.CharacterModes;
const dual = ['xin', 'luosela', 'buling'];
const defaults = modes.normalize({ xin: 'invalid', fake: 'echo' }, dual);
eq('模态默认值按在队角色过滤', JSON.stringify(defaults), '{"xin":"concert","luosela":"glacio"}');
const skillSteps = dual.map(charId => ({ type: 'skill', charId, action: 'normal' }));
const dualSteps = skillSteps.concat(['xin', 'buling', 'xin', 'buling'].map(to => ({ type: 'switch', to })));
const firstMode = api.Simulator.simulate(dualSteps, dual, defaults);
const secondMode = api.Simulator.simulate(dualSteps, dual, { xin: 'electro', luosela: 'echo' });
eq('同奏不叠电磁，卜灵仍可独立叠加', firstMode.snapshots[0].effect == null && firstMode.snapshots[2].effect.next === 1, true);
eq('同奏仍会提示未放解放', firstMode.warnings.some(w => w.type === 'concert'), true);
eq('电磁只叠电磁，不提示同奏', secondMode.snapshots[0].effect.name === '电磁' &&
  !secondMode.warnings.some(w => w.type === 'concert'), true);
eq('声骸模式不叠霜渐', firstMode.snapshots[1].effect.name === '霜渐' && secondMode.snapshots[1].effect == null, true);
eq('角色资料与其他轴不受模态影响', api.getChar('xin').marks.includes('同奏') && !api.getChar('xin').noAnomaly, true);

for (const [id, choices] of Object.entries({
  aemeath: ['zhenxie', 'fusion'], denia: ['jixie', 'fusion'],
  lynas: ['zhenxie', 'jixie'], anna: ['hengxie', 'zhenxie']
})) {
  const char = getChar(id);
  const before = JSON.stringify(char);
  eq(char.name + '默认和可选模态', modes.list(id).map(item => item.id).join(), choices.join());
  eq(char.name + '不兼容值恢复默认', modes.normalize({ [id]: 'invalid' }, [id])[id], choices[0]);
  for (const mode of choices) {
    const projection = modes.effective(char, { [id]: mode });
    const mech = teamMechanics([projection]);
    const branches = ['zhenxie', 'jixie', 'hengxie'].filter(key => mech[key].length);
    eq(char.name + '只保留当前响应 ' + mode, branches.join(), mode === 'fusion' ? '' : mode);
    eq(char.name + '异常覆盖 ' + mode, mech.anomalies.fusion.holders.length, Number(mode === 'fusion'));
  }
  eq(char.name + '原始角色数据未变', JSON.stringify(char), before);
}
const pair = ['aemeath', 'denia'];
const simulatePair = (aemeath, denia) => api.Simulator.simulate(
  pair.map(charId => ({ type: 'skill', charId, action: 'normal' })), pair, { aemeath, denia });
const conflict = simulatePair('zhenxie', 'jixie');
eq('震谐与集谐冲突且不计聚爆', conflict.warnings.some(w => w.type === 'resonance') &&
  conflict.snapshots.every(s => !s.effect), true);
const mixed = simulatePair('fusion', 'jixie');
eq('选聚爆后只叠加爱弥斯的聚爆并解除冲突', mixed.snapshots[0].effect.next === 1 &&
  !mixed.snapshots[1].effect && !mixed.warnings.some(w => w.type === 'resonance'), true);
eq('双聚爆共享同一计数', simulatePair('fusion', 'fusion').snapshots[1].effect.next, 2);
eq('辅助响应不额外制造震谐集谐互斥', api.Simulator.simulate([], ['lynas', 'mornye', 'lucielle'],
  { lynas: 'jixie' }).warnings.some(w => w.type === 'resonance'), false);
eq('战斗变身和被动响应不显示共鸣模态开关',
  ['cartethyia', 'feixue', 'phoebe', 'mornye', 'lucielle'].every(id => !modes.list(id).length), true);

console.log('\n' + '-'.repeat(48));
console.log(`机制判定单测: ${pass + fail} 项 · 通过 ${pass} · 失败 ${fail}`);
if (fail) {
  console.log('存在失败项');
  process.exit(1);
}
console.log('全部通过');
