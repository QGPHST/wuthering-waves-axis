#!/usr/bin/env node
/* ============================================================
 * 纯逻辑单测 · js/rotation-strategies.js
 *
 * 覆盖:
 *   百分制分项边界与合计一致 / 延奏与顺序分差 / 双输出 /
 *   多次切入 / 多段爆发 / 固定交接 / 减少等待 / 同分稳定 /
 *   已验证专属配队优先 / 无数据回退 / 硬性冲突不计分
 * 运行: node tests/unit/rotation-strategies.test.js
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
  'js/axis-v4.js',
  'js/step-model.js',
  'js/axis-file.js',
  'js/team-library.js',
  'data/character-operations.js',
  'js/step-warnings.js',
  'js/rotation-operations.js',
  'js/rotation-timing.js',
  'js/rotation-strategies.js',
  'js/rotation-planner.js',
  'js/recommend.js'
].forEach(rel => {
  vm.runInContext(fs.readFileSync(path.join(ROOT, rel), 'utf8'), sandbox, { filename: rel });
});
vm.runInContext('globalThis.__R = Recommend; globalThis.__Sim = Simulator; ' +
  'globalThis.__Ops = CharacterOperations; globalThis.__RS = RotationStrategies;', sandbox);

const R = sandbox.__R;
const Sim = sandbox.__Sim;
const Ops = sandbox.__Ops;
const RS = sandbox.__RS;

if (!R || !RS) {
  console.error('无法载入 Recommend 或 RotationStrategies');
  process.exit(1);
}

/* ---------- 测试夹具: 使用真实角色操作模板构造独立候选 ---------- */

function pushAction(steps, charId, action) {
  const step = { type: 'skill', charId, action: action.action };
  if (Number.isFinite(action.duration)) step.duration = action.duration;
  if (action.variant) step.variant = action.variant;
  if (action.input) step.input = action.input;
  if (Number.isFinite(action.holdMs)) step.holdMs = action.holdMs;
  if (typeof action.hint === 'string' && action.hint) step.hint = action.hint;
  steps.push(step);
}

function basicSequence(charId, phase) {
  const op = Ops[charId];
  if (!op) return null;
  return op.sequences.find(seq => seq.status === 'verified' && seq.phase === phase && seq.kind === 'basic') || null;
}

function buildSegmentFrom(order, phase, override) {
  const steps = [];
  if (order.length > 1) steps.push({ type: 'switch', to: order[0] });
  order.forEach((id, index) => {
    if (index > 0) steps.push({ type: 'switch', to: id });
    const seq = (override && override[id]) || basicSequence(id, phase);
    if (!seq) throw new Error('缺少基础已核实模板: ' + id + ' ' + phase);
    seq.groups.forEach(group => {
      for (let repeat = 0; repeat < group.repeat; repeat++) {
        group.actions.forEach(action => pushAction(steps, id, action));
      }
    });
  });
  return steps;
}

function buildSegment(order, phase) {
  return buildSegmentFrom(order, phase, null);
}

function useEntry(charId, phase, seq, visitNumber, overrides) {
  const vn = visitNumber || 1;
  const isMulti = !!(seq && seq.kind === 'multi-visit' && Array.isArray(seq.visits));
  const visit = isMulti ? seq.visits[vn - 1] : null;
  const last = !isMulti || vn >= seq.visits.length;
  return Object.assign({
    charId: charId, phase: phase, kind: (seq && seq.kind) || 'basic', id: (seq && seq.id) || null,
    visitNumber: vn,
    entryConditions: clone((visit && visit.entryConditions) || (seq && seq.entryConditions) || []),
    exitTarget: (visit && visit.exitTarget) || (last && seq && seq.exitTarget) || null,
    exitConditions: clone((visit && visit.exitConditions) || (seq && seq.exitConditions) || []),
    placement: (visit && visit.placement) || (seq && seq.placement) || null
  }, overrides || {});
}

function basicUses(order) {
  return {
    startup: order.map(id => useEntry(id, 'startup', basicSequence(id, 'startup'), 1)),
    loop: order.map(id => useEntry(id, 'loop', basicSequence(id, 'loop'), 1))
  };
}

function firstSkillAction(id, phase, visitNumber) {
  const multi = Ops[id] && Ops[id].sequences.find(seq => seq.status === 'verified' &&
    seq.kind === 'multi-visit' && (seq.phase === phase || seq.phase === 'both'));
  const basic = basicSequence(id, phase);
  const groups = multi && Array.isArray(multi.visits) && multi.visits[visitNumber - 1]
    ? (multi.visits[visitNumber - 1].groups || [])
    : (((multi || basic) && (multi || basic).groups) || []);
  for (const group of groups) {
    for (const action of (group.actions || [])) {
      if (action.action !== 'ultimate') return action.action;
    }
  }
  return 'normal';
}

function buildVisitSegment(order, phase) {
  const steps = [];
  const counts = new Map();
  if (order.length > 1) steps.push({ type: 'switch', to: order[0] });
  order.forEach((id, index) => {
    if (index > 0) steps.push({ type: 'switch', to: id });
    const visit = (counts.get(id) || 0) + 1;
    counts.set(id, visit);
    steps.push({ type: 'skill', charId: id, action: firstSkillAction(id, phase, visit), duration: 0.1 });
  });
  return steps;
}

function usesForVisits(order, phase) {
  const counts = new Map();
  return order.map(id => {
    const visit = (counts.get(id) || 0) + 1;
    counts.set(id, visit);
    const multi = Ops[id] && Ops[id].sequences.find(seq => seq.status === 'verified' &&
      seq.kind === 'multi-visit' && (seq.phase === phase || seq.phase === 'both'));
    return useEntry(id, phase, multi || basicSequence(id, phase), visit);
  });
}

function buildVisitCandidate(startupOrder, loopOrder, extra) {
  const source = extra || {};
  const ids = source.ids || Array.from(new Set(startupOrder.concat(loopOrder)));
  const tail = Object.assign({}, source);
  delete tail.ids;
  return Object.assign({
    ids: ids,
    startupSteps: buildVisitSegment(startupOrder, 'startup'),
    loopSteps: buildVisitSegment(loopOrder, 'loop'),
    wait: 0,
    selectedUses: {
      startup: usesForVisits(startupOrder, 'startup'),
      loop: usesForVisits(loopOrder, 'loop')
    }
  }, tail);
}

function buildCandidate(order, extra) {
  return Object.assign({
    ids: order.slice(),
    startupSteps: buildSegment(order, 'startup'),
    loopSteps: buildSegment(order, 'loop'),
    wait: 0,
    selectedUses: basicUses(order)
  }, extra || {});
}

function candidateFromRotation(team, rotation, extra) {
  return Object.assign({
    ids: team.slice(),
    startupSteps: rotation.startupSteps,
    loopSteps: rotation.loopSteps,
    wait: 0
  }, extra || {});
}

function evaluate(candidate, overrides) {
  const args = Object.assign({
    ids: candidate.ids,
    startupSteps: candidate.startupSteps,
    loopSteps: candidate.loopSteps,
    wait: candidate.wait || 0,
    shortIds: new Set(),
    profileOf: null,
    multi: false,
    omittedGroups: 0,
    legacyIds: new Set(),
    selectedUses: candidate.selectedUses
  }, overrides || {});
  return RS.score(args);
}

function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

function assertBreakdown(label, result) {
  const keys = Object.keys(RS.WEIGHTS);
  eq(label + ': breakdown 字段顺序固定', Object.keys(result.breakdown), keys);
  let sum = 0;
  let inRange = true;
  keys.forEach(key => {
    const value = result.breakdown[key];
    sum += value;
    if (!(Number.isFinite(value) && value >= 0 && value <= RS.WEIGHTS[key])) inRange = false;
  });
  check(label + ': 各分项在区间内', inRange, JSON.stringify(result.breakdown));
  check(label + ': 总分等于分项合计', Math.abs(Math.round(sum * 10) - Math.round(result.score * 10)) <= 1e-9 &&
    result.score >= 0 && result.score <= 100, 'sum=' + sum + ' score=' + result.score);
  check(label + ': 可解释依据完整', keys.every(key => typeof result.reasons[key] === 'string' && result.reasons[key].length > 0) &&
    typeof result.strategy === 'string' && result.strategy.length > 0);
}

function timeOf(candidate) {
  return [candidate.startupSteps, candidate.loopSteps].map(steps => Sim.simulate(steps, candidate.ids).totalTime);
}

/* ---------- 1. 接口与分项边界 ---------- */

section('接口与百分制分项');
check('暴露 score / rank / select / registerTeamRotation / clearTeamRotations',
  ['score', 'rank', 'select', 'registerTeamRotation', 'clearTeamRotations'].every(key => typeof RS[key] === 'function'));
eq('权重定义', RS.WEIGHTS,
  { outro: 25, completeness: 25, order: 15, continuity: 15, uptime: 10, switches: 5, complexity: 5 });

const teamA = ['verina', 'sanhua', 'encore'];
const candidateA = buildCandidate(teamA);
const candidateB = buildCandidate(['sanhua', 'verina', 'encore']);
const candidateC = buildCandidate(['verina', 'encore', 'sanhua']);
check('真实模板候选均满足两段≤30秒（合成夹具）',
  [candidateA, candidateB, candidateC].every(c => timeOf(c).every(sec => sec <= 30)),
  JSON.stringify([timeOf(candidateA), timeOf(candidateB), timeOf(candidateC)]));

const snapshotBefore = clone({ startup: candidateA.startupSteps, loop: candidateA.loopSteps });
const scoreA = evaluate(candidateA);
const scoreB = evaluate(candidateB);
const scoreC = evaluate(candidateC);
assertBreakdown('维里奈/散华/安可 标准顺序', scoreA);
check('标准候选通过硬性检查', scoreA.eligible === true && scoreA.hardConflicts.length === 0);
eq('无特殊资料时使用常规接力策略', scoreA.strategy, '常规接力');
eq('评分不修改候选步骤', clone({ startup: candidateA.startupSteps, loop: candidateA.loopSteps }), snapshotBefore);

/* ---------- 2. 维里奈＋散华＋安可不同选人顺序 ---------- */

section('维里奈＋散华＋安可：不同选人顺序与真实候选分差');
check('辅助前置的选人顺序得分最高', scoreA.score > scoreB.score && scoreA.score > scoreC.score,
  JSON.stringify({ A: scoreA.score, B: scoreB.score, C: scoreC.score }));
check('顺序 A 的延奏适配高于顺序 B', scoreA.breakdown.outro > scoreB.breakdown.outro,
  scoreA.breakdown.outro + ' vs ' + scoreB.breakdown.outro);
check('顺序 A 的出场顺序分高于顺序 B/C',
  scoreA.breakdown.order > scoreB.breakdown.order && scoreA.breakdown.order > scoreC.breakdown.order,
  JSON.stringify({ A: scoreA.breakdown.order, B: scoreB.breakdown.order, C: scoreC.breakdown.order }));
check('顺序 A 满足辅助前置、副C→主C与主C收尾',
  scoreA.detail.features.bufferEarly === 1 && scoreA.detail.features.subToMain === 1 &&
  scoreA.detail.features.mainLast === 1);
check('顺序 B 的散华未直接交接到主C', scoreB.detail.features.subToMain === 0,
  JSON.stringify(scoreB.detail.features));
check('顺序 C 未把主C放在收尾', scoreC.detail.features.mainLast === 0,
  JSON.stringify(scoreC.detail.features));
console.log('  真实候选分差①：A(' + scoreA.score + ') - B(' + scoreB.score + ') = ' +
  (Math.round((scoreA.score - scoreB.score) * 10) / 10) + '；A 延奏 ' + scoreA.breakdown.outro +
  ' vs B ' + scoreB.breakdown.outro + '；A 顺序 ' + scoreA.breakdown.order + ' vs B ' + scoreB.breakdown.order);
console.log('  依据：A 输出三段延奏（维里奈全伤→散华、散华普攻→安可）且散华直接接安可；B 把散华放在队首导致散华→维里奈无适配且无副C→主C交接。');

const generatedA = R.generateRotation(teamA);
const generatedShuffled = R.generateRotation(['encore', 'verina', 'sanhua']);
check('不同选人输入顺序由规划器生成到同一真实候选',
  generatedA.startupSteps.filter(s => s.type === 'switch').map(s => s.to).join(',') ===
  generatedShuffled.startupSteps.filter(s => s.type === 'switch').map(s => s.to).join(','));
const genScoreA = evaluate({ ids: teamA, startupSteps: generatedA.startupSteps, loopSteps: generatedA.loopSteps });
const genScoreShuffled = evaluate({ ids: teamA, startupSteps: generatedShuffled.startupSteps, loopSteps: generatedShuffled.loopSteps });
eq('规划器同一候选重复评分稳定', genScoreA, genScoreShuffled);
assertBreakdown('规划器真实候选', genScoreA);

/* ---------- 3. 双输出 ---------- */

section('双输出策略影响候选选择');
const doubleOrder = ['verina', 'encore', 'jiyan'];
const doubleBest = buildCandidate(doubleOrder);
const doubleBad = buildCandidate(['encore', 'jiyan', 'verina']);
check('双输出真实模板候选均满足两段≤30秒', [doubleBest, doubleBad].every(c => timeOf(c).every(sec => sec <= 30)),
  JSON.stringify([timeOf(doubleBest), timeOf(doubleBad)]));
const doubleBestScore = evaluate(doubleBest);
const doubleBadScore = evaluate(doubleBad);
assertBreakdown('双输出-辅助前置', doubleBestScore);
assertBreakdown('双输出-辅助收尾', doubleBadScore);
eq('双输出候选使用双输出策略', doubleBestScore.strategy, '双输出');
eq('双输出候选策略键', doubleBestScore.strategyKey, 'double-output');
check('双输出辅助前置候选得分更高', doubleBestScore.score > doubleBadScore.score,
  doubleBestScore.score + ' vs ' + doubleBadScore.score);
check('双输出策略对辅助前置与收尾给出不同顺序分',
  doubleBestScore.breakdown.order > doubleBadScore.breakdown.order &&
  doubleBestScore.detail.features.bufferEarly === 1 && doubleBadScore.detail.features.bufferEarly === 0,
  JSON.stringify({ best: doubleBestScore.breakdown.order, bad: doubleBadScore.breakdown.order }));
const doublePick = RS.select([doubleBad, doubleBest], { ids: doubleOrder, profileOf: null, shortIds: new Set(), legacyIds: new Set() });
check('候选选择接口选中双输出最优候选', !!doublePick && doublePick.index === 1 && doublePick.evaluation.strategy === '双输出');
console.log('  真实候选分差②：双输出辅助前置(' + doubleBestScore.score + ') vs 辅助收尾(' +
  doubleBadScore.score + ') = ' + (Math.round((doubleBestScore.score - doubleBadScore.score) * 10) / 10) +
  '；顺序分 ' + doubleBestScore.breakdown.order + ' vs ' + doubleBadScore.breakdown.order +
  '；延奏分 ' + doubleBestScore.breakdown.outro + ' vs ' + doubleBadScore.breakdown.outro);
console.log('  依据：双输出策略同时检查两位输出是否都实际登场（outputCoverage）以及辅助是否先于输出；辅助收尾时维里奈吃不到前置增益且末位不是主C。');

/* ---------- 4. 多次切入 ---------- */

section('多次切入与两位多次登场');
const multiTeam = ['jinhsi', 'changli'];
const multiRotation = R.generateRotation(multiTeam);
check('两位多次登场角色存在真实候选', !multiRotation.error &&
  multiRotation.startupSteps.length > 0 && multiRotation.loopSteps.length > 0);
const multiCandidate = candidateFromRotation(multiTeam, multiRotation);
const multiScore = evaluate(multiCandidate);
assertBreakdown('晶汐＋长离多次切入', multiScore);
eq('两位多次登场使用多次切入策略', multiScore.strategy, '多次切入');
const multiSwitches = multiRotation.startupSteps.filter(s => s.type === 'switch').map(s => s.to);
check('两位角色均多次登场', multiSwitches.filter(id => id === 'jinhsi').length >= 2 &&
  multiSwitches.filter(id => id === 'changli').length >= 2, JSON.stringify(multiSwitches));
check('多次切入详情保留重复出场顺序',
  multiScore.detail.order.filter(id => id === 'jinhsi').length >= 2 &&
  multiScore.detail.order.filter(id => id === 'changli').length >= 2, JSON.stringify(multiScore.detail.order));
const multiPatternTeam = ['verina', 'changli', 'sanhua'];
const multiPatternRotation = R.generateRotation(multiPatternTeam);
check('维里奈＋长离＋散华存在真实多次切入候选', !multiPatternRotation.error &&
  multiPatternRotation.startupSteps.length > 0 && multiPatternRotation.loopSteps.length > 0,
  multiPatternRotation.error || 'empty');
const multiPattern = candidateFromRotation(multiPatternTeam, multiPatternRotation);
const multiPatternScore = evaluate(multiPattern);
assertBreakdown('维里奈＋长离＋散华多次切入', multiPatternScore);
eq('长离带短版队友仍识别多次切入', multiPatternScore.strategy, '多次切入');
check('多次切入策略在顺序分中重视循环同序与首出顺序',
  multiPatternScore.detail.features.patternSame === 1 && multiPatternScore.detail.multi === true &&
  multiPatternScore.detail.order[0] === 'changli',
  JSON.stringify({ features: multiPatternScore.detail.features, order: multiPatternScore.detail.order }));
const multiPick = RS.select([doubleBad, multiCandidate], { profileOf: null, shortIds: new Set(), legacyIds: new Set() });
check('独立候选接口可比较不同策略候选', !!multiPick && multiPick.candidate === multiCandidate &&
  multiPick.evaluation.strategy === '多次切入');

/* ---------- 5. 多段爆发 ---------- */

section('多段爆发策略');
const burstTeam = ['augusta', 'iuno', 'shorekeeper'];
const burstRotation = R.generateRotation(burstTeam);
if (!burstRotation.error && burstRotation.startupSteps.length) {
  const burstCandidate = candidateFromRotation(burstTeam, burstRotation);
  const burstScore = evaluate(burstCandidate);
  assertBreakdown('奥古斯塔＋尤诺＋守岸人', burstScore);
  eq('多段解放终结使用多段爆发策略', burstScore.strategy, '多段爆发');
  check('多段爆发识别并保留终结变体', burstRotation.startupSteps.some(s => s.action === 'ultimate' && s.variant === 'ultimate2') ||
    burstRotation.startupSteps.some(s => s.action === 'ultimate' && s.variant === 'ultimate3'));
  check('多段爆发分项解释包含多段终结', burstScore.reasons.order.includes('多段终结'),
    burstScore.reasons.order);
  const stripped = {
    ids: burstTeam.slice(),
    startupSteps: clone(burstCandidate.startupSteps).filter(s => !(s.action === 'ultimate' && s.variant)),
    loopSteps: clone(burstCandidate.loopSteps).filter(s => !(s.action === 'ultimate' && s.variant))
  };
  const strippedScore = evaluate(stripped);
  check('去掉多段终结后不再套用多段爆发策略', strippedScore.strategy !== '多段爆发', strippedScore.strategy);
} else {
  check('奥古斯塔＋尤诺＋守岸人存在真实候选', false, burstRotation.error || 'empty');
}

/* ---------- 6. 固定交接 ---------- */

section('固定交接与硬性冲突');
const fixedTeam = ['verina', 'roccia', 'encore'];
const fixedGood = buildCandidate(fixedTeam);
const fixedBad = buildCandidate(['verina', 'encore', 'roccia']);
check('固定交接真实模板候选满足两段≤30秒', [fixedGood, fixedBad].every(c => timeOf(c).every(sec => sec <= 30)),
  JSON.stringify([timeOf(fixedGood), timeOf(fixedBad)]));
const fixedGoodScore = evaluate(fixedGood);
assertBreakdown('固定交接-正确交接', fixedGoodScore);
eq('存在指定交接角色时采用固定交接策略', fixedGoodScore.strategy, '固定交接');
check('固定交接策略核实到落茜→安可',
  fixedGoodScore.detail.features.handoffTotal >= 2 &&
  fixedGoodScore.detail.features.handoffValid === fixedGoodScore.detail.features.handoffTotal,
  JSON.stringify(fixedGoodScore.detail.features));
const fixedBadScore = evaluate(fixedBad);
check('固定交接违规候选被硬性检查拦下，不能用其他分抵消',
  fixedBadScore.eligible === false && fixedBadScore.score === 0 &&
  fixedBadScore.hardConflicts.some(item => item.includes('未交接至主C')) &&
  Object.values(fixedBadScore.breakdown).every(value => value === 0),
  JSON.stringify({ eligible: fixedBadScore.eligible, score: fixedBadScore.score, conflicts: fixedBadScore.hardConflicts }));
const fixedRank = RS.rank([fixedBad, fixedGood], { ids: fixedTeam, profileOf: null, shortIds: new Set(), legacyIds: new Set() });
check('候选选择接口过滤硬性冲突并选中合法固定交接候选',
  fixedRank.length === 1 && fixedRank[0].candidate === fixedGood && fixedRank[0].evaluation.strategy === '固定交接');

/* ---------- 6.5 selectedUses 与多次登场 ---------- */

section('selectedUses 只读取实际选择：未选短版/过渡/备选不污染基础候选');
const handoffOrders = [
  ['verina', 'sanhua', 'jiyan'],
  ['sanhua', 'verina', 'jiyan'],
  ['verina', 'jiyan', 'sanhua'],
  ['jiyan', 'sanhua', 'verina']
];
const handoffCandidates = handoffOrders.map(order => buildCandidate(order));
const handoffDefaults = { profileOf: null, shortIds: new Set(), legacyIds: new Set() };
const handoffBaseline = handoffCandidates.map(candidate => evaluate(candidate));
const handoffBaselineRank = RS.rank(handoffCandidates, handoffDefaults).map(item => item.index).join(',');
const handoffSummary = result => JSON.stringify({
  eligible: result.eligible, score: result.score, breakdown: result.breakdown,
  strategy: result.strategy, hardConflicts: result.hardConflicts,
  handoff: result.detail.features
});
const handoffBaselineText = handoffBaseline.map(handoffSummary);
const originalSanhuaSequences = Ops.sanhua.sequences;
let unusedShortSequence = null;
try {
  unusedShortSequence = {
    id: 'synthetic-sanhua-loop-short-exit', phase: 'loop', kind: 'short', status: 'verified',
    entryConditions: ['switch'], exitConditions: ['switch'], exitTarget: 'main-output',
    groups: [{ optional: false, repeat: 1, actions: [{ action: 'normal' }] }]
  };
  const unusedTransition = {
    id: 'synthetic-sanhua-loop-transition-exit', phase: 'loop', kind: 'transition', status: 'verified',
    exitTarget: 'main-output',
    groups: [{ optional: false, repeat: 1, actions: [{ action: 'normal' }] }]
  };
  const unusedAltBasic = {
    id: 'synthetic-sanhua-loop-alt-basic-exit', phase: 'loop', kind: 'basic', status: 'verified',
    exitTarget: 'main-output', priority: -1,
    groups: [{ optional: false, repeat: 1, actions: [{ action: 'normal' }] }]
  };
  Ops.sanhua.sequences.push(unusedShortSequence, unusedTransition, unusedAltBasic);
  const handoffAfter = handoffCandidates.map(candidate => evaluate(candidate));
  const handoffAfterRank = RS.rank(handoffCandidates, handoffDefaults).map(item => item.index).join(',');
  check('未选择的短版/过渡/备选手法不改变基础候选资格、分项、总分与策略',
    handoffAfter.every((result, index) => handoffSummary(result) === handoffBaselineText[index]),
    JSON.stringify({ baseline: handoffBaselineText, after: handoffAfter.map(handoffSummary) }));
  check('未选择的短版/过渡/备选手法不改变基础候选排序',
    handoffAfterRank === handoffBaselineRank,
    handoffBaselineRank + ' vs ' + handoffAfterRank);

  const selectedShortWrong = buildCandidate(['verina', 'jiyan', 'sanhua']);
  selectedShortWrong.loopSteps = buildSegmentFrom(['verina', 'jiyan', 'sanhua'], 'loop',
    { sanhua: unusedShortSequence });
  Object.assign(selectedShortWrong.selectedUses.loop.find(use => use.charId === 'sanhua'), {
    kind: 'short', id: unusedShortSequence.id, exitTarget: 'main-output'
  });
  const selectedShortWrongScore = evaluate(selectedShortWrong);
  check('实际选用短版时其交接约束生效并淘汰末位错误交接',
    selectedShortWrongScore.eligible === false && selectedShortWrongScore.score === 0 &&
    selectedShortWrongScore.strategy === '固定交接' &&
    selectedShortWrongScore.hardConflicts.some(item => item.includes('loop sanhua 第1次登场未交接至主C')) &&
    Object.values(selectedShortWrongScore.breakdown).every(value => value === 0),
    JSON.stringify({ eligible: selectedShortWrongScore.eligible, conflicts: selectedShortWrongScore.hardConflicts }));

  const selectedShortGood = buildCandidate(['verina', 'sanhua', 'jiyan']);
  selectedShortGood.loopSteps = buildSegmentFrom(['verina', 'sanhua', 'jiyan'], 'loop',
    { sanhua: unusedShortSequence });
  Object.assign(selectedShortGood.selectedUses.loop.find(use => use.charId === 'sanhua'), {
    kind: 'short', id: unusedShortSequence.id, exitTarget: 'main-output'
  });
  const selectedShortGoodScore = evaluate(selectedShortGood);
  check('实际选用短版且正确交接时通过并采用固定交接策略',
    selectedShortGoodScore.eligible === true && selectedShortGoodScore.strategy === '固定交接' &&
    selectedShortGoodScore.detail.features.handoffTotal === 1 &&
    selectedShortGoodScore.detail.features.handoffValid === 1,
    JSON.stringify({ eligible: selectedShortGoodScore.eligible, features: selectedShortGoodScore.detail.features }));
} finally {
  Ops.sanhua.sequences = originalSanhuaSequences;
}
check('测试结束后恢复散华操作模板', Ops.sanhua.sequences === originalSanhuaSequences);

section('selectedUses 缺省、阶段隔离与有效条件');
const implicitCandidate = buildCandidate(['verina', 'encore', 'roccia']);
const withoutSelectedUses = clone(implicitCandidate);
delete withoutSelectedUses.selectedUses;
const omittedUsesScore = evaluate(withoutSelectedUses, { selectedUses: undefined });
const emptyUsesScore = evaluate(implicitCandidate, { selectedUses: { startup: [], loop: [] } });
check('未传 selectedUses 时旧调用不扫描角色模板猜测交接约束',
  omittedUsesScore.eligible === true && omittedUsesScore.detail.features.handoffTotal === 0 &&
  omittedUsesScore.strategy !== '固定交接',
  JSON.stringify({ eligible: omittedUsesScore.eligible, strategy: omittedUsesScore.strategy }));
check('显式空 selectedUses 同样不从操作库补推约束',
  emptyUsesScore.eligible === true && emptyUsesScore.detail.features.handoffTotal === 0 &&
  emptyUsesScore.score === omittedUsesScore.score &&
  JSON.stringify(emptyUsesScore.breakdown) === JSON.stringify(omittedUsesScore.breakdown),
  JSON.stringify({ omitted: omittedUsesScore.score, empty: emptyUsesScore.score }));

const phaseBase = buildCandidate(['jiyan', 'sanhua', 'verina']);
const startupExit = clone(phaseBase);
startupExit.selectedUses.startup.find(use => use.charId === 'sanhua').exitTarget = 'main-output';
const startupExitScore = evaluate(startupExit);
check('同一角色启动段约束只触发启动段冲突',
  startupExitScore.eligible === false &&
  startupExitScore.hardConflicts.some(item => item.includes('startup sanhua 第1次登场未交接至主C')) &&
  !startupExitScore.hardConflicts.some(item => item.includes('loop sanhua')),
  JSON.stringify(startupExitScore.hardConflicts));
const loopExit = clone(phaseBase);
loopExit.selectedUses.loop.find(use => use.charId === 'sanhua').exitTarget = 'main-output';
const loopExitScore = evaluate(loopExit);
check('同一角色循环段约束只触发循环段冲突',
  loopExitScore.eligible === false &&
  loopExitScore.hardConflicts.some(item => item.includes('loop sanhua 第1次登场未交接至主C')) &&
  !loopExitScore.hardConflicts.some(item => item.includes('startup sanhua')),
  JSON.stringify(loopExitScore.hardConflicts));

section('折枝/菲比多次登场按 visitNumber 检查与唯一主C例外');
const zhezhiValid = buildVisitCandidate(
  ['zhezhi', 'verina', 'zhezhi', 'carlotta'],
  ['zhezhi', 'verina', 'zhezhi', 'carlotta']);
const zhezhiValidScore = evaluate(zhezhiValid);
check('折枝仅第二次登场要求交接，首次登场后非主C不误报',
  zhezhiValidScore.eligible === true && zhezhiValidScore.strategy === '固定交接' &&
  zhezhiValidScore.detail.features.handoffTotal === 2 &&
  zhezhiValidScore.detail.features.handoffValid === 2 &&
  zhezhiValidScore.hardConflicts.length === 0,
  JSON.stringify({ eligible: zhezhiValidScore.eligible, features: zhezhiValidScore.detail.features }));

const zhezhiWrong = buildVisitCandidate(
  ['zhezhi', 'carlotta', 'zhezhi', 'verina'],
  ['zhezhi', 'carlotta', 'zhezhi', 'verina']);
const zhezhiWrongScore = evaluate(zhezhiWrong);
check('折枝第二次登场未交接至其他主C时淘汰，第一次登场不误判',
  zhezhiWrongScore.eligible === false && zhezhiWrongScore.score === 0 &&
  zhezhiWrongScore.hardConflicts.some(item => item.includes('startup zhezhi 第2次登场未交接至主C')) &&
  zhezhiWrongScore.hardConflicts.some(item => item.includes('loop zhezhi 第2次登场未交接至主C')) &&
  !zhezhiWrongScore.hardConflicts.some(item => item.includes('第1次登场')),
  JSON.stringify(zhezhiWrongScore.hardConflicts));

const zhezhiStartupWrap = buildVisitCandidate(
  ['verina', 'zhezhi', 'carlotta', 'zhezhi'],
  ['verina', 'carlotta', 'zhezhi', 'carlotta']);
const zhezhiStartupWrapScore = evaluate(zhezhiStartupWrap);
check('启动段末次折枝要求交接时检查循环段首位角色',
  zhezhiStartupWrapScore.eligible === false &&
  zhezhiStartupWrapScore.hardConflicts.some(item => item.includes('startup zhezhi 第2次登场未交接至主C')) &&
  !zhezhiStartupWrapScore.hardConflicts.some(item => item.includes('loop zhezhi')),
  JSON.stringify(zhezhiStartupWrapScore.hardConflicts));

const zhezhiLoopWrap = buildVisitCandidate(
  ['verina', 'carlotta', 'zhezhi', 'carlotta'],
  ['verina', 'zhezhi', 'carlotta', 'zhezhi']);
const zhezhiLoopWrapScore = evaluate(zhezhiLoopWrap);
check('循环段末次折枝要求交接时回卷检查循环段首位角色',
  zhezhiLoopWrapScore.eligible === false &&
  zhezhiLoopWrapScore.hardConflicts.some(item => item.includes('loop zhezhi 第2次登场未交接至主C')) &&
  !zhezhiLoopWrapScore.hardConflicts.some(item => item.includes('startup zhezhi')),
  JSON.stringify(zhezhiLoopWrapScore.hardConflicts));

const zhezhiNoExit = clone(zhezhiWrong);
['startup', 'loop'].forEach(phase => {
  zhezhiNoExit.selectedUses[phase].forEach(use => {
    if (use.charId === 'zhezhi') use.exitTarget = null;
  });
});
const zhezhiNoExitScore = evaluate(zhezhiNoExit);
check('selectedUses 显式有效条件优先：显式无要求时不触发固定交接',
  zhezhiNoExitScore.eligible === true && zhezhiNoExitScore.detail.features.handoffTotal === 0 &&
  zhezhiNoExitScore.strategy !== '固定交接',
  JSON.stringify({ eligible: zhezhiNoExitScore.eligible, strategy: zhezhiNoExitScore.strategy }));

const compactUses = {
  startup: zhezhiValid.selectedUses.startup.map(use => ({
    charId: use.charId, phase: use.phase, kind: use.kind, id: use.id
  })),
  loop: zhezhiValid.selectedUses.loop.map(use => ({
    charId: use.charId, phase: use.phase, kind: use.kind, id: use.id
  }))
};
const compactUsesScore = evaluate(zhezhiValid, { selectedUses: compactUses });
check('selectedUses 仅带实际选中模板 id 时按该模板逐次解析兼容旧 uses 形状',
  compactUsesScore.eligible === true && compactUsesScore.detail.features.handoffTotal === 2 &&
  compactUsesScore.detail.features.handoffValid === 2,
  JSON.stringify(compactUsesScore.detail.features));

const phoebeVisits = ['phoebe', 'verina', 'phoebe', 'sanhua'];
const phoebeSoloScore = evaluate(buildVisitCandidate(phoebeVisits, phoebeVisits));
check('唯一主C为菲比本人时保留候选并提示主C未确认',
  phoebeSoloScore.eligible === true && phoebeSoloScore.strategy === '固定交接' &&
  phoebeSoloScore.detail.features.handoffTotal === 2 &&
  phoebeSoloScore.detail.features.handoffValid === 0 &&
  Array.isArray(phoebeSoloScore.detail.pending) && phoebeSoloScore.detail.pending.length === 2 &&
  phoebeSoloScore.detail.pending.every(item => item.includes('主C未确认')) &&
  phoebeSoloScore.reasons.order.includes('主C未确认') && phoebeSoloScore.score > 0,
  JSON.stringify({ eligible: phoebeSoloScore.eligible, pending: phoebeSoloScore.detail.pending,
    features: phoebeSoloScore.detail.features }));

const phoebeOtherTeam = ['phoebe', 'verina', 'jiyan'];
const phoebeWrong = buildVisitCandidate(
  ['phoebe', 'verina', 'phoebe', 'verina'],
  ['phoebe', 'verina', 'phoebe', 'verina'], { ids: phoebeOtherTeam });
const phoebeWrongScore = evaluate(phoebeWrong);
check('队内有其他主C时菲比错误交接被淘汰',
  phoebeWrongScore.eligible === false && phoebeWrongScore.score === 0 &&
  phoebeWrongScore.hardConflicts.some(item => item.includes('startup phoebe 第2次登场未交接至主C')) &&
  phoebeWrongScore.hardConflicts.some(item => item.includes('loop phoebe 第2次登场未交接至主C')),
  JSON.stringify(phoebeWrongScore.hardConflicts));

const phoebeGood = buildVisitCandidate(
  ['phoebe', 'verina', 'phoebe', 'jiyan'],
  ['phoebe', 'verina', 'phoebe', 'jiyan'], { ids: phoebeOtherTeam });
const phoebeGoodScore = evaluate(phoebeGood);
check('队内有其他主C时菲比正确交接通过且不产生待确认提示',
  phoebeGoodScore.eligible === true && phoebeGoodScore.strategy === '固定交接' &&
  phoebeGoodScore.detail.features.handoffTotal === 2 &&
  phoebeGoodScore.detail.features.handoffValid === 2 &&
  phoebeGoodScore.detail.pending.length === 0,
  JSON.stringify({ eligible: phoebeGoodScore.eligible, features: phoebeGoodScore.detail.features }));

/* ---------- 7. 减少等待 ---------- */

section('等待时间影响评分与选择');
const waitZero = evaluate(candidateA, { wait: 0 });
const waitFour = evaluate(candidateA, { wait: 4 });
const waitEight = evaluate(candidateA, { wait: 8 });
check('减少等待提升连续性与有效操作占比',
  waitZero.score > waitFour.score && waitFour.score > waitEight.score &&
  waitZero.breakdown.continuity > waitFour.breakdown.continuity &&
  waitFour.breakdown.continuity > waitEight.breakdown.continuity &&
  waitZero.breakdown.uptime > waitFour.breakdown.uptime,
  JSON.stringify({ w0: waitZero.score, w4: waitFour.score, w8: waitEight.score }));
check('等待值记录在评分详情与依据中',
  waitFour.detail.wait === 4 && waitFour.reasons.continuity.includes('4.0s'),
  waitFour.reasons.continuity);
const waitPick = RS.select([
  Object.assign({}, candidateA, { wait: 8 }),
  Object.assign({}, candidateA, { wait: 0 })
], { ids: teamA, profileOf: null, shortIds: new Set(), legacyIds: new Set() });
check('候选选择接口优先选择等待更少的同方案', !!waitPick && waitPick.index === 1 &&
  waitPick.evaluation.detail.wait === 0);
const withWaitNote = clone(candidateA);
withWaitNote.loopSteps.unshift({ type: 'note', advance: 'auto', duration: 4, text: '等待共鸣解放冷却 4 秒' });
const waitNoteScore = evaluate(withWaitNote, { wait: 0 });
check('等待写在步骤中同样计入有效等待', Math.abs(waitNoteScore.detail.wait - 4) < 1e-9 &&
  Math.abs(waitNoteScore.breakdown.continuity - waitFour.breakdown.continuity) < 1e-9,
  JSON.stringify({ note: waitNoteScore.breakdown.continuity, param: waitFour.breakdown.continuity }));

/* ---------- 8. 同分稳定与候选选择排序 ---------- */

section('同分稳定与重复评分一致');
const duplicateA = buildCandidate(teamA);
const duplicateB = buildCandidate(teamA);
const dupScoreA = evaluate(duplicateA);
const dupScoreB = evaluate(duplicateB);
eq('相同候选评分完全一致', dupScoreA, dupScoreB);
const rankDefaults = { ids: teamA, profileOf: null, shortIds: new Set(), legacyIds: new Set() };
const rankedFirst = RS.rank([duplicateA, duplicateB], rankDefaults);
const rankedAgain = RS.rank([duplicateA, duplicateB], rankDefaults);
check('同分候选按输入顺序稳定排列', rankedFirst.length === 2 &&
  rankedFirst[0].index === 0 && rankedFirst[1].index === 1 &&
  rankedAgain.map(item => item.index).join(',') === rankedFirst.map(item => item.index).join(','));
const repeatedScores = Array.from({ length: 12 }, () => evaluate(candidateA).score);
check('重复评分无随机漂移', new Set(repeatedScores).size === 1, JSON.stringify(repeatedScores));
const withShort = evaluate(candidateA, { shortIds: new Set(['sanhua']) });
check('短版会降低手法完整度但不影响其他策略判别',
  withShort.breakdown.completeness < scoreA.breakdown.completeness &&
  withShort.strategy === '常规接力' && withShort.eligible === true,
  JSON.stringify({ normal: scoreA.breakdown.completeness, short: withShort.breakdown.completeness }));
const withOmitted = evaluate(candidateA, { omittedGroups: [{ name: 'optional' }], legacyIds: new Set(['sanhua']) });
check('省略可选组与回退模板降低完整度', withOmitted.breakdown.completeness < scoreA.breakdown.completeness);

/* ---------- 9. 已验证专属配队优先 / 扩展入口 / 无数据回退 ---------- */

section('已验证专属配队优先与无数据回退');
RS.clearTeamRotations();
const verifiedOrder = ['sanhua', 'verina', 'encore'];
const verifiedFixture = {
  id: 'synthetic-verified-team',
  name: '合成测试专属轴',
  members: teamA.slice(),
  order: verifiedOrder.slice(),
  verified: true,
  source: '合成测试资料（仅用于单元测试，不代表真实配队结论）'
};
const verifiedCandidate = buildCandidate(verifiedOrder);
const baselineOther = evaluate(candidateA, { teamRotations: [] });
const verifiedMatched = evaluate(verifiedCandidate, { teamRotations: [verifiedFixture] });
const verifiedMismatch = evaluate(candidateA, { teamRotations: [verifiedFixture] });
assertBreakdown('已验证专属配队匹配', verifiedMatched);
check('已验证整队资料顺序匹配时优先并给出可读策略',
  verifiedMatched.strategy.includes('已验证专属配队') && verifiedMatched.strategy.includes('合成测试专属轴') &&
  verifiedMatched.detail.verifiedMatch === true &&
  verifiedMatched.score > baselineOther.score && verifiedMatched.score > verifiedMismatch.score,
  JSON.stringify({ matched: verifiedMatched.score, mismatch: verifiedMismatch.score, baseline: baselineOther.score }));
check('顺序不符时标注已验证专属配队（顺序不符）并降权',
  verifiedMismatch.strategy === '已验证专属配队（顺序不符）' &&
  verifiedMismatch.detail.verifiedMatch === false &&
  verifiedMismatch.breakdown.order < verifiedMatched.breakdown.order,
  JSON.stringify({ strategy: verifiedMismatch.strategy, order: verifiedMismatch.breakdown.order }));
check('已验证整队资料依据写入解释', verifiedMatched.reasons.order.includes('合成测试资料'),
  verifiedMatched.reasons.order);
const verifiedPick = RS.select([candidateA, verifiedCandidate], {
  ids: teamA, profileOf: null, shortIds: new Set(), legacyIds: new Set(),
  teamRotations: [verifiedFixture]
});
check('候选选择接口优先选择已验证专属整队候选', !!verifiedPick && verifiedPick.index === 1 &&
  verifiedPick.evaluation.detail.verifiedMatch === true &&
  verifiedPick.evaluation.strategy.includes('已验证专属配队'));

check('缺少 verified 标记或来源的队伍资料不会被当作专属轴',
  RS.registerTeamRotation({ members: teamA, order: verifiedOrder, source: '仅名单' }) === null &&
  RS.registerTeamRotation({ members: teamA, order: verifiedOrder, verified: true }) === null);
const unverifiedData = evaluate(verifiedCandidate, { teamRotations: [{ members: teamA, order: verifiedOrder }] });
check('仅队伍名单不会推断人工核实专属轴',
  unverifiedData.strategy === '常规接力' && unverifiedData.detail.verifiedTeam === null,
  unverifiedData.strategy);
const registered = RS.registerTeamRotation(verifiedFixture);
check('扩展入口可注册已核实整队资料', !!registered && registered.id === verifiedFixture.id);
const viaRegistry = evaluate(verifiedCandidate);
check('注册后的整队资料参与评分', viaRegistry.strategy.includes('已验证专属配队') &&
  viaRegistry.detail.verifiedMatch === true);
RS.clearTeamRotations();
const afterClear = evaluate(verifiedCandidate);
eq('清除注册资料后回退通用策略', afterClear.strategy, '常规接力');
vm.runInContext('globalThis.TeamRotations = ' + JSON.stringify([verifiedFixture]) + ';', sandbox);
const viaGlobal = evaluate(verifiedCandidate);
check('全局 TeamRotations 数据扩展入口生效', viaGlobal.strategy.includes('已验证专属配队') &&
  viaGlobal.detail.verifiedMatch === true);
vm.runInContext('delete globalThis.TeamRotations;', sandbox);
eq('删除全局资料后再次回退通用策略', evaluate(verifiedCandidate).strategy, '常规接力');

const bareContext = vm.createContext({ console });
vm.runInContext(fs.readFileSync(path.join(ROOT, 'js/rotation-strategies.js'), 'utf8'), bareContext, {
  filename: 'js/rotation-strategies.js'
});
const bareScore = vm.runInContext(`RotationStrategies.score({
  ids: ['synthetic-a', 'synthetic-b'],
  startupSteps: [
    { type: 'switch', to: 'synthetic-a' }, { type: 'skill', charId: 'synthetic-a', action: 'normal' },
    { type: 'switch', to: 'synthetic-b' }, { type: 'skill', charId: 'synthetic-b', action: 'normal' }
  ],
  loopSteps: [
    { type: 'switch', to: 'synthetic-a' }, { type: 'skill', charId: 'synthetic-a', action: 'normal' },
    { type: 'switch', to: 'synthetic-b' }, { type: 'skill', charId: 'synthetic-b', action: 'normal' }
  ],
  shortIds: new Set(), legacyIds: new Set()
})`, bareContext);
check('无角色资料/模拟器/整队资料时安全回退为常规接力',
  bareScore.eligible === true && bareScore.strategy === '常规接力' &&
  bareScore.hardConflicts.length === 0 && Number.isFinite(bareScore.score) &&
  Object.keys(bareScore.breakdown).length === 7,
  JSON.stringify({ score: bareScore.score, strategy: bareScore.strategy, conflicts: bareScore.hardConflicts }));

const profileCalls = [];
const customProfile = c => {
  profileCalls.push(c.id);
  return { types: new Set(), outro: { elements: new Set(), types: new Set(), generic: false, utility: false } };
};
const customProfileScore = evaluate(candidateA, { profileOf: customProfile });
check('传入的 profileOf 被复用并实际影响延奏分',
  profileCalls.length > 0 && customProfileScore.breakdown.outro < scoreA.breakdown.outro,
  JSON.stringify({ calls: profileCalls.length, base: scoreA.breakdown.outro, custom: customProfileScore.breakdown.outro }));

/* ---------- 10. 其他硬性冲突防御 ---------- */

section('硬性冲突不计分防御');
const duplicateUltimate = clone(candidateA);
duplicateUltimate.loopSteps.push({ type: 'skill', charId: 'encore', action: 'ultimate' });
const duplicateScore = evaluate(duplicateUltimate);
check('同段重复共鸣解放直接判定硬性冲突且总分为零',
  duplicateScore.eligible === false && duplicateScore.score === 0 &&
  duplicateScore.hardConflicts.some(item => item.includes('重复共鸣解放')) &&
  Object.values(duplicateScore.breakdown).every(value => value === 0),
  JSON.stringify({ score: duplicateScore.score, conflicts: duplicateScore.hardConflicts }));

const overTime = clone(candidateA);
overTime.loopSteps.push({ type: 'skill', charId: 'encore', action: 'normal', duration: 40 });
const overTimeScore = evaluate(overTime);
check('估算超过30秒的候选直接判定硬性冲突且总分为零',
  overTimeScore.eligible === false && overTimeScore.score === 0 &&
  overTimeScore.hardConflicts.some(item => item.includes('超过30秒')),
  JSON.stringify({ score: overTimeScore.score, conflicts: overTimeScore.hardConflicts }));

/* ---------- 汇总 ---------- */

console.log('\n' + '-'.repeat(56));
console.log(`rotation-strategies 单测: ${pass + fail} 项 · 通过 ${pass} · 失败 ${fail}`);
console.log('-'.repeat(56));
process.exit(fail ? 1 : 0);