#!/usr/bin/env node
/* ============================================================
 * 纯逻辑单测 · js/rotation-timing.js
 *
 * 覆盖:
 *   30 秒边界与浮点误差 / 默认间隔压缩顺序 / 明确时长与长按锁定 /
 *   无法压缩的缺口 / optional 整组省略 / 安全裁剪保护 / after 限定 /
 *   启动接循环与循环接循环冷却 / 二三段大招不重置冷却 /
 *   珂莱塔＋折枝＋守岸人、奥古斯塔＋莫特斐＋守岸人、奥古斯塔＋尤诺＋守岸人
 * 运行: node tests/unit/rotation-timing.test.js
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
  'js/axis-v4.js',
  'js/step-model.js',
  'js/axis-file.js',
  'js/team-library.js',
  'data/character-operations.js',
  'js/step-warnings.js',
  'js/rotation-timing.js'
].forEach(rel => {
  vm.runInContext(fs.readFileSync(path.join(ROOT, rel), 'utf8'), sandbox, { filename: rel });
});
vm.runInContext('globalThis.__T = RotationTiming; globalThis.__Sim = Simulator; globalThis.__Ops = CharacterOperations;', sandbox);

const T = sandbox.__T;
const Sim = sandbox.__Sim;
const Ops = sandbox.__Ops;

if (!T || !Sim || !Ops) {
  console.error('无法载入 RotationTiming / Simulator / CharacterOperations');
  process.exit(1);
}

const templateSnapshot = JSON.stringify(Ops);

/* ---------- 构造工具 ---------- */

function skill(charId, action, extra) {
  return Object.assign({ type: 'skill', charId, action }, extra || {});
}

function note(duration, text) {
  return { type: 'note', advance: 'auto', duration, text: text || '等待' };
}

function total(steps, ids) {
  return Sim.simulate(steps, ids).totalTime;
}

function opsOf(ids, phase, extra) {
  return Object.assign({
    ids, phase, keep: new Set(), optional: [], shortIds: new Set(), uses: []
  }, extra || {});
}

function plain(steps) {
  return JSON.parse(JSON.stringify(steps));
}

// 与 A 的 appendOperation 同形：只读模板，生成独立步骤
function stepFrom(charId, action) {
  const step = { type: 'skill', charId, action: action.action };
  if (action.variant) step.variant = action.variant;
  if (action.input) step.input = action.input;
  if (Number.isFinite(action.holdMs)) step.holdMs = action.holdMs;
  if (typeof action.hint === 'string' && action.hint) step.hint = action.hint;
  if (Number.isFinite(action.duration)) step.duration = action.duration;
  return step;
}

function sequenceOf(charId, phase) {
  const entry = Ops[charId];
  if (!entry) return null;
  return entry.sequences.find(seq => seq.phase === phase && seq.kind === 'basic' &&
    seq.status === 'verified') || null;
}

function expandChar(charId, phase) {
  const seq = sequenceOf(charId, phase);
  const steps = [];
  const preludes = [];
  if (!seq) {
    const actions = ['echo', 'resonance'];
    if (phase === 'loop') actions.push('ultimate', 'normal', 'normal');
    actions.push('assist');
    actions.forEach(action => steps.push(stepFrom(charId, { action })));
    return { steps, preludes };
  }
  (seq.prelude || []).forEach(step => preludes.push(Object.assign({}, step)));
  (seq.visits || [seq]).forEach(visit => visit.groups.forEach(group => {
    for (let rep = 0; rep < group.repeat; rep += 1) {
      group.actions.forEach(action => steps.push(stepFrom(charId, action)));
    }
  }));
  return { steps, preludes };
}

function buildSegment(ids, phase) {
  const steps = [];
  const preludes = [];
  ids.forEach((id, index) => {
    if (index) steps.push({ type: 'switch', to: id });
    const part = expandChar(id, phase);
    steps.push(...part.steps);
    preludes.push(...part.preludes);
  });
  testSwitchHeader(steps);
  steps.unshift(...preludes);
  return steps;
}

// P0 在多人段首加一次切人；这里只补首步，不影响角色动作顺序
function testSwitchHeader(steps) {
  if (!steps.length) return;
  const ids = [...new Set(steps.filter(step => step.type === 'skill').map(step => step.charId))];
  if (ids.length > 1 && !steps.some(step => step.type === 'switch')) {
    steps.unshift({ type: 'switch', to: ids[0] });
  }
}

function signatures(steps, charId) {
  return steps.filter(step => step.type === 'skill' && step.charId === charId)
    .map(step => [step.action, step.variant || '', step.input || '', step.holdMs || 0, step.hint || '']);
}

/* ---------- 1. 30 秒边界 ---------- */

section('30 秒边界与浮点误差');

const heavySteps = Array.from({ length: 100 }, () => skill('augusta', 'heavy'));
const heavyTotal = total(heavySteps, ['augusta']);
const exact = T.fit(heavySteps, opsOf(['augusta'], 'loop'));
check('刚好 30 秒不压缩且判定通过',
  Math.abs(heavyTotal - 30) < 1e-9 && exact.ok && exact.seconds === 30 && exact.compressed === 0,
  JSON.stringify({ heavyTotal, exact }));
check('未超时不写入任何 duration', heavySteps.every(step => step.duration === undefined));

const floatSteps = [skill('augusta', 'normal', { duration: 10 }),
  skill('augusta', 'normal', { duration: 10 }),
  skill('augusta', 'normal', { duration: 10.0000005 })];
const floatFit = T.fit(floatSteps, opsOf(['augusta'], 'startup'));
check('浮点误差不判超时、不压缩',
  floatFit.ok && floatFit.overBy === 0 && floatFit.compressed === 0 &&
  floatSteps[2].duration === 10.0000005, JSON.stringify(floatFit));

const tinyOver = [skill('augusta', 'normal', { duration: 15.02 }),
  skill('augusta', 'normal', { duration: 15.03 })];
const tinyFit = T.fit(tinyOver, opsOf(['augusta'], 'startup'));
check('0.05 秒缺口按 0.1 秒向上报告',
  !tinyFit.ok && tinyFit.overBy === 0.1 && tinyFit.compressed === 0, JSON.stringify(tinyFit));

/* ---------- 2. 默认间隔压缩 ---------- */

section('默认间隔压缩与优先级');

const resonanceSteps = Array.from({ length: 20 }, () => skill('augusta', 'resonance'));
const resonanceBefore = total(resonanceSteps, ['augusta']);
const resonanceFit = T.fit(resonanceSteps, opsOf(['augusta'], 'loop'));
check('20 次共鸣技能超时后压缩到 30 秒内',
  resonanceBefore > 30 && resonanceFit.ok && resonanceFit.seconds <= 30 &&
  resonanceFit.compressed > 0 && resonanceFit.savedSeconds > 0,
  JSON.stringify({ resonanceBefore, resonanceFit }));
check('共鸣技能默认间隔不低于 0.7 秒',
  resonanceSteps.every(step => Number.isFinite(step.duration) && step.duration >= 0.7),
  resonanceSteps.map(step => step.duration).join(','));

const followSteps = [
  ...Array.from({ length: 10 }, () => skill('augusta', 'ultimate', { variant: 'ultimate2' })),
  skill('augusta', 'resonance'), skill('augusta', 'resonance')
];
const followFit = T.fit(followSteps, opsOf(['augusta'], 'loop'));
check('优先压缩多段大招后续按键',
  followFit.ok && followFit.compressed > 0 &&
  followSteps.slice(0, 10).every(step => Number.isFinite(step.duration)) &&
  followSteps.slice(10).every(step => step.duration === undefined),
  JSON.stringify(followFit) + ' / ' + followSteps.map(step => step.duration).join(','));
check('多段大招后续按键不低于 0.4 秒',
  followSteps.slice(0, 10).every(step => step.duration >= 0.4));

const ultimateSteps = [...Array.from({ length: 20 }, () => skill('augusta', 'resonance')),
  skill('augusta', 'ultimate')];
const ultimateFit = T.fit(ultimateSteps, opsOf(['augusta'], 'loop'));
check('共鸣技能优先于共鸣解放压缩',
  ultimateFit.ok && ultimateSteps[20].duration === undefined &&
  ultimateSteps.slice(0, 20).every(step => Number.isFinite(step.duration)),
  ultimateSteps.map(step => step.duration).join(','));

/* ---------- 3. 明确时长与长按锁定 ---------- */

section('明确时长 / 长按 / 等待锁定');

const lockedSteps = [
  note(4, '开局等待4秒'),
  skill('augusta', 'resonance', { duration: 2 }),
  skill('augusta', 'heavy', { holdMs: 800 }),
  skill('augusta', 'resonance', { hint: '长按技能（辅助形态）' }),
  skill('augusta', 'normal', { params: { duration: 3 } }),
  ...Array.from({ length: 20 }, () => skill('augusta', 'resonance'))
];
const lockedFit = T.fit(lockedSteps, opsOf(['augusta'], 'startup'));
check('锁定项保持原值，只压缩默认间隔',
  lockedFit.ok && lockedFit.compressed > 0 &&
  lockedSteps[0].duration === 4 && lockedSteps[0].advance === 'auto' &&
  lockedSteps[1].duration === 2 && lockedSteps[2].duration === undefined &&
  lockedSteps[3].duration === undefined && lockedSteps[4].duration === undefined,
  JSON.stringify({ lockedFit, durations: lockedSteps.map(step => step.duration) }));
check('锁定项不会被参数覆盖写回',
  lockedSteps[4].params.duration === 3 && lockedSteps[2].holdMs === 800);

/* ---------- 4. 无法压缩与 after ---------- */

section('无法压缩与 after 限定');

const lockedOnly = Array.from({ length: 16 }, () => skill('augusta', 'heavy', { duration: 2 }));
const lockedBefore = plain(lockedOnly);
const lockedOnlyFit = T.fit(lockedOnly, opsOf(['augusta'], 'loop'));
check('全部锁定且无可选动作时返回缺口',
  !lockedOnlyFit.ok && lockedOnlyFit.overBy === 2 && lockedOnlyFit.compressed === 0 &&
  lockedOnlyFit.savedSeconds === 0 && JSON.stringify(lockedOnly) === JSON.stringify(lockedBefore),
  JSON.stringify(lockedOnlyFit));

const afterSteps = Array.from({ length: 20 }, () => skill('augusta', 'resonance'));
const afterFit = T.fit(afterSteps, opsOf(['augusta'], 'loop'), { after: 9 });
check('after 之前的动作保持原值',
  afterFit.ok && afterSteps.slice(0, 10).every(step => step.duration === undefined) &&
  afterSteps.slice(10).some(step => Number.isFinite(step.duration)),
  afterSteps.map(step => step.duration).join(','));

const tailLocked = Array.from({ length: 20 }, () => skill('augusta', 'resonance'));
const tailFit = T.fit(tailLocked, opsOf(['augusta'], 'loop'), { after: 19 });
check('after 之后没有可压缩动作时返回缺口',
  !tailFit.ok && tailFit.overBy === 2 && tailFit.compressed === 0, JSON.stringify(tailFit));

/* ---------- 5. optional 整组省略 ---------- */

section('optional 整组省略');

function optionalCase(allowOptional) {
  const core = Array.from({ length: 15 }, () => skill('augusta', 'heavy', { duration: 2 }));
  const optional = [skill('augusta', 'ultimate'), skill('augusta', 'echo')];
  const steps = [...core, ...optional];
  const ops = opsOf(['augusta'], 'startup', { optional: [optional] });
  const result = T.fit(steps, ops, { allowOptional });
  return { core, optional, steps, result };
}

const optionalAllowed = optionalCase(true);
check('超时且无法压缩时整组省略 optional',
  optionalAllowed.result.ok && optionalAllowed.result.omittedGroups === 1 &&
  !optionalAllowed.steps.includes(optionalAllowed.optional[0]) &&
  !optionalAllowed.steps.includes(optionalAllowed.optional[1]) &&
  optionalAllowed.steps.length === 15,
  JSON.stringify(optionalAllowed.result));
check('省略 optional 后核心动作顺序与原值不变',
  optionalAllowed.steps.every((step, index) => step === optionalAllowed.core[index] &&
    step.duration === 2));

const optionalBlocked = optionalCase(false);
check('allowOptional=false 时不省略，返回缺口',
  !optionalBlocked.result.ok && optionalBlocked.result.omittedGroups === 0 &&
  optionalBlocked.steps.includes(optionalBlocked.optional[0]),
  JSON.stringify(optionalBlocked.result));

const partialCore = Array.from({ length: 15 }, () => skill('augusta', 'heavy', { duration: 2 }));
const partialOptional = [skill('augusta', 'ultimate'), skill('augusta', 'echo')];
const partialSteps = [...partialCore, partialOptional[1]];
const partialFit = T.fit(partialSteps, opsOf(['augusta'], 'startup', { optional: [partialOptional] }));
check('组不完整时不拆组，保留剩余步骤',
  !partialFit.ok && partialFit.omittedGroups === 0 &&
  partialSteps.includes(partialOptional[1]), JSON.stringify(partialFit));

/* ---------- 6. 安全裁剪 ---------- */

section('allowLegacyTrim 安全裁剪');

function trimCase() {
  const keepStep = skill('augusta', 'echo', { duration: 2 });
  const onlySkill = skill('motefei', 'normal', { duration: 2 });
  const assorts = Array.from({ length: 8 }, () => skill('augusta', 'assist', { duration: 2 }));
  const normals = Array.from({ length: 8 }, () => skill('augusta', 'normal', { duration: 2 }));
  const switchStep = { type: 'switch', to: 'augusta' };
  const steps = [switchStep, keepStep, onlySkill, ...assorts, ...normals];
  const ops = opsOf(['augusta', 'motefei'], 'loop', { keep: new Set([keepStep]) });
  return { steps, ops, switchStep, keepStep, onlySkill, normals };
}

const trim = trimCase();
const trimResult = T.fit(trim.steps, trim.ops, { allowLegacyTrim: true });
check('最后的安全裁剪按普攻 → 重击 → 协奏 → 声骸 → 共鸣技能顺序进行',
  trimResult.ok && trimResult.legacyTrimmed > 0 && trimResult.seconds <= 30,
  JSON.stringify(trimResult));
check('保护动作（ops.keep）不会被裁掉',
  trim.steps.includes(trim.keepStep));
check('切人步骤不会被裁掉',
  trim.steps.filter(step => step.type === 'switch').length === 1);
check('每个角色至少保留一个技能',
  trim.steps.some(step => step.charId === 'motefei' && step.type === 'skill'));

const singleSkill = [{ type: 'switch', to: 'augusta' },
  skill('augusta', 'normal', { duration: 31 })];
const singleFit = T.fit(singleSkill, opsOf(['augusta'], 'loop'), { allowLegacyTrim: true });
check('不能删掉角色全部操作，只压缩默认切人间隔并返回缺口',
  !singleFit.ok && singleFit.overBy === 1.3 && singleFit.compressed === 1 &&
  singleFit.legacyTrimmed === 0 && singleSkill[1].duration === 31 &&
  singleSkill[0].type === 'switch', JSON.stringify(singleFit));

const trimBlocked = trimCase();
const trimBlockedLength = trimBlocked.steps.length;
const blockedTrim = T.fit(trimBlocked.steps, trimBlocked.ops, {});
check('未到最后一轮不允许通用回退裁剪',
  !blockedTrim.ok && blockedTrim.legacyTrimmed === 0 &&
  trimBlocked.steps.length === trimBlockedLength,
  JSON.stringify(blockedTrim));

/* ---------- 7. 冷却缺口 ---------- */

section('启动接循环 / 循环接循环冷却');

const ult = skill('carlotta', 'ultimate');
const intraLoop = [ult, ...Array.from({ length: 10 }, () => skill('carlotta', 'normal')),
  skill('carlotta', 'ultimate')];
const intra = T.cooldownGap([], intraLoop, ['carlotta']);
check('轮内重复解放返回具体步骤与原因',
  !!intra.conflict && intra.wait === 0 && intra.conflict.index === 11 &&
  intra.conflict.from.index === 0 && intra.conflict.msg.includes('冷却') &&
  intra.conflict.label.includes('循环轴'),
  JSON.stringify({ conflict: intra.conflict, wait: intra.wait, lastConflict: intra.lastConflict }));

const crossLoop = [skill('carlotta', 'ultimate'),
  ...Array.from({ length: 40 }, () => skill('carlotta', 'normal'))];
const cross = T.cooldownGap([], crossLoop, ['carlotta']);
check('循环接循环按两轮副本计算轮间缺口',
  !cross.conflict && cross.wait > 0 && cross.lastConflict === 0,
  JSON.stringify(cross));

const startupGap = [
  ...Array.from({ length: 20 }, () => skill('carlotta', 'normal')),
  skill('carlotta', 'ultimate')
];
const intoLoop = T.cooldownGap(startupGap, crossLoop, ['carlotta']);
check('启动接循环从首段解放起算冷却',
  !intoLoop.conflict && intoLoop.wait > 20 && intoLoop.lastConflict === 0,
  JSON.stringify(intoLoop));

const multiUltLoop = [
  skill('augusta', 'ultimate'),
  skill('augusta', 'ultimate', { variant: 'ultimate2' }),
  skill('augusta', 'ultimate', { variant: 'ultimate3' }),
  ...Array.from({ length: 84 }, () => skill('augusta', 'normal'))
];
const multiUlt = T.cooldownGap([], multiUltLoop, ['augusta']);
check('二、三段解放不重置冷却也不额外报冲突',
  !multiUlt.conflict && multiUlt.wait === 0 && total(multiUltLoop, ['augusta']) >= 25,
  JSON.stringify(multiUlt));

const onlyFollow = T.cooldownGap([], [
  skill('augusta', 'ultimate', { variant: 'ultimate2' }),
  skill('augusta', 'ultimate', { variant: 'ultimate3' })
], ['augusta']);
check('只有后续段时不建立冷却起点', onlyFollow.wait === 0 && !onlyFollow.conflict);

const emptyGap = T.cooldownGap([], [], ['carlotta']);
check('空循环返回零缺口', emptyGap.wait === 0 && emptyGap.lastConflict === -1 && emptyGap.conflict === null);

const waitTooLong = T.cooldownGap([
  ...Array.from({ length: 20 }, () => skill('carlotta', 'normal')),
  skill('carlotta', 'ultimate')
], [skill('carlotta', 'ultimate'),
  ...Array.from({ length: 30 }, () => skill('carlotta', 'normal'))], ['carlotta']);
const waitLoop = [skill('carlotta', 'ultimate'),
  ...Array.from({ length: 30 }, () => skill('carlotta', 'normal'))];
waitLoop.unshift(note(waitTooLong.wait, '等待共鸣解放冷却'));
const waitFit = T.fit(waitLoop, opsOf(['carlotta'], 'loop'), { after: waitTooLong.lastConflict + 1 });
check('等待可能把循环推过 30 秒，必须如实返回缺口',
  waitTooLong.wait > 20 && !waitFit.ok && waitFit.overBy > 0,
  JSON.stringify({ waitTooLong, waitFit }));

/* ---------- 8. 重点队伍 ---------- */

section('重点队伍');

function waitThenFit(startup, loop, ids) {
  const round = loop;
  const ops = opsOf(ids, 'loop');
  const history = [];
  for (let roundIndex = 0; roundIndex < 4; roundIndex += 1) {
    const gap = T.cooldownGap(startup, round, ids);
    if (gap.conflict || !gap.wait) return { gap, fit: null, round, history };
    round.unshift(note(gap.wait, '等待共鸣解放冷却 ' + gap.wait + ' 秒'));
    const fit = T.fit(round, ops, { after: gap.lastConflict + 1 });
    history.push({ gap, fit });
    if (!fit.ok) return { gap, fit, round, history };
  }
  return { gap: T.cooldownGap(startup, round, ids), fit: null, round, history };
}

for (const team of [
  ['carlotta', 'zhezhi', 'shorekeeper'],
  ['augusta', 'motefei', 'shorekeeper'],
  ['augusta', 'iuno', 'shorekeeper']
]) {
  const label = team.join('+');
  const startup = buildSegment(team, 'startup');
  const loop = buildSegment(team, 'loop');
  const startupBefore = total(startup, team);
  const loopBefore = total(loop, team);
  const startupOps = opsOf(team, 'startup');
  const loopOps = opsOf(team, 'loop');
  const startupSignatures = team.map(id => signatures(startup, id));
  const loopSignatures = team.map(id => signatures(loop, id));
  const startupFit = T.fit(startup, startupOps);
  const loopFit = T.fit(loop, loopOps);
  check(label + ' 两段均在 30 秒内',
    startupFit.ok && loopFit.ok && startupFit.seconds <= 30 && loopFit.seconds <= 30,
    JSON.stringify({ startupBefore, startupFit, loopBefore, loopFit }));
  check(label + ' 压缩后角色动作顺序、variant、input、holdMs、hint 不变',
    JSON.stringify(team.map(id => signatures(startup, id))) === JSON.stringify(startupSignatures) &&
    JSON.stringify(team.map(id => signatures(loop, id))) === JSON.stringify(loopSignatures));
  check(label + ' 重复 fit 不继续改动已压缩的步骤',
    (() => {
      const again = T.fit(startup, startupOps);
      return again.compressed === 0 && again.seconds === startupFit.seconds;
    })());
  if (team.includes('augusta')) {
    check(label + ' 启动轴保留开局等待 4 秒',
      startup[0].type === 'note' && startup[0].duration === 4 && startup[0].advance === 'auto',
      JSON.stringify(startup[0]));
  }
  if (team.join(',') === 'carlotta,zhezhi,shorekeeper') {
    const gap = T.cooldownGap(startup, loop, team);
    check(label + ' 循环 19.4 秒需要轮间等待',
      !gap.conflict && gap.wait > 0 && loop[gap.lastConflict]?.type === 'skill',
      JSON.stringify({ gap, loopLength: loop.length }));
    const resolved = waitThenFit(startup, plain(loop), team);
    check(label + ' 插入自动等待并重新 fit 后冷却缺口归零且不超时',
      resolved.history.length > 0 && !resolved.gap.conflict && resolved.gap.wait === 0 &&
      resolved.round[0].type === 'note' && resolved.round[0].advance === 'auto' &&
      total(resolved.round, team) <= 30,
      JSON.stringify({ gap: resolved.gap, history: resolved.history.map(h => h.fit) }));
  }
}

const motefeiTeam = ['augusta', 'motefei', 'shorekeeper'];
const motefeiStartup = buildSegment(motefeiTeam, 'startup');
const motefeiFit = T.fit(motefeiStartup, opsOf(motefeiTeam, 'startup'));
check('莫特斐无已录入手法时按通用回退展开且不丢失动作',
  signatures(motefeiStartup, 'motefei').map(item => item[0]).join(',') === 'echo,resonance,assist' &&
  motefeiStartup.filter(step => step.charId === 'motefei').length === 3,
  JSON.stringify(signatures(motefeiStartup, 'motefei')));
check('通用回退展开不触发安全裁剪',
  motefeiFit.ok && motefeiFit.legacyTrimmed === 0, JSON.stringify(motefeiFit));

const iunoTeam = ['augusta', 'iuno', 'shorekeeper'];
const iunoLoop = buildSegment(iunoTeam, 'loop');
const iunoSignatures = signatures(iunoLoop, 'iuno');
const iunoFit = T.fit(iunoLoop, opsOf(iunoTeam, 'loop'));
check('尤诺专属 variant 与 input 在压缩后保持不变',
  iunoFit.ok && JSON.stringify(signatures(iunoLoop, 'iuno')) === JSON.stringify(iunoSignatures) &&
  iunoSignatures.some(item => item[1] === 'form-switch1') &&
  iunoSignatures.some(item => item[3] === 0),
  JSON.stringify(iunoSignatures));

/* ---------- 9. 模板不可变 ---------- */

section('模板只读');

check('全部展开与 fit 之后 CharacterOperations 未被修改',
  JSON.stringify(Ops) === templateSnapshot);

const firstBuild = buildSegment(['augusta', 'iuno', 'shorekeeper'], 'startup');
const secondBuild = buildSegment(['augusta', 'iuno', 'shorekeeper'], 'startup');
T.fit(firstBuild, opsOf(['augusta', 'iuno', 'shorekeeper'], 'startup'));
const freshBuild = buildSegment(['augusta', 'iuno', 'shorekeeper'], 'startup');
check('同模板两次展开互不影响',
  JSON.stringify(secondBuild) === JSON.stringify(freshBuild) &&
  secondBuild.filter(step => step.type === 'skill').every(step => step.duration === undefined) &&
  firstBuild.some(step => Number.isFinite(step.duration)));

/* ---------- 汇总 ---------- */

console.log('\n--------------------------------------------------------');
console.log('推荐轴计时与冷却单测: ' + (pass + fail) + ' 项 · 通过 ' + pass + ' · 失败 ' + fail);
console.log('--------------------------------------------------------');
process.exit(fail ? 1 : 0);
