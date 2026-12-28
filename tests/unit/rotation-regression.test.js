#!/usr/bin/env node
/* ============================================================
 * 推荐轴 E · 统一集成回归
 *
 * 覆盖:
 *   模板只读 / 重复生成稳定 / 导出不含报告 / 报告字段与统计
 *   分段规划（启动与循环各自选择多次出场手法）
 *   selectedUses 实际模板接线（未使用短版不影响评分；折枝/菲比/唯一主C/另一位主C）
 *   冷却缺口 canUseFiller（留场、再入场、条件不足、未核实、超时、轮内冲突、试算隔离）
 *   报告准确性（受控 6 排 3 合规、conditional 来源与去重）
 *   动态回归（实际角色库/预设动态计数 + 按队伍 ID 的历史基线 + 三种受控场景）
 *   三支重点队伍逐动作一致、导出再导入与报告数字
 * 运行: node tests/unit/rotation-regression.test.js
 * ============================================================ */

'use strict';

const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.resolve(__dirname, '..', '..');
const BASELINE_PATH = path.join(ROOT, 'tests', 'unit', 'fixtures', 'rotation-baseline.json');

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

/* ---------- 载入：与 index.html 相同的依赖顺序 ---------- */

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
  'js/recommend.js',
  'js/rotation-report.js'
].forEach(rel => {
  vm.runInContext(fs.readFileSync(path.join(ROOT, rel), 'utf8'), sandbox, { filename: rel });
});

const R = vm.runInContext('Recommend', sandbox);
const Sim = vm.runInContext('Simulator', sandbox);
const Warnings = vm.runInContext('StepWarnings', sandbox);
const Operations = vm.runInContext('RotationOperations', sandbox);
const Ops = vm.runInContext('CharacterOperations', sandbox);
const Report = vm.runInContext('RotationReport', sandbox);
const AxisFile = vm.runInContext('AxisFile', sandbox);
const CHAR_IDS = vm.runInContext('Object.keys(CharacterOperations)', sandbox);
const PRESETS = vm.runInContext('TEAM_ROWS.map(row => row[3])', sandbox);
const EPS = 1e-6;
const LIMIT = 30 + EPS;
// 历史对照值：仅用于打印变化，不作为算法目标或硬断言
const HISTORIC = { characters: 27, presets: 126, presetWaits: 97, presetMaxWait: 8.3,
  triplesOk: 2690, fixedOrder: 195, mainHandoff: 40 };

if (!R || !Sim || !Warnings || !Operations || !Report) {
  console.error('无法载入推荐轴模块');
  process.exit(1);
}

/* ---------- 工具 ---------- */

function switches(steps) {
  return steps.filter(step => step.type === 'switch').map(step => step.to);
}

function signature(step) {
  return { action: step.action, variant: step.variant || '', input: step.input || '',
    holdMs: step.holdMs || 0, hint: step.hint || '' };
}

function actionsOf(steps, id) {
  return steps.filter(step => step.type === 'skill' && step.charId === id);
}

function legalSwitches(startup, loop, team) {
  const all = [...startup, ...loop, ...loop];
  let active;
  for (const step of all) {
    if (step.type === 'switch') {
      if (active === step.to || !team.includes(step.to)) return false;
      active = step.to;
    } else if (step.type === 'skill' && team.length > 1 && step.charId !== active) {
      return false;
    }
  }
  return true;
}

function cooldownWarnings(startup, loop, team) {
  return Warnings.analyze(startup, [...loop, ...loop], team).warnings.filter(w => w.type === 'cooldown');
}

function classify(error) {
  if (!error) return 'ok';
  if (error.includes('固定换人顺序')) return 'fixed-order';
  if (error.includes('切入主C') || error.includes('固定交接')) return 'main-handoff';
  if (error.includes('过渡')) return 'no-transition';
  if (error.includes('冷却')) return 'cooldown';
  if (error.includes('30秒')) return 'over-30';
  return 'unknown';
}

// 无序组合的稳定标识：与角色库顺序、用户选人顺序无关
function teamKey(team) {
  return [...team].sort().join('+');
}

// 预设保留用户选择顺序，标识统一用 + 连接，必须与基线文件一致
function presetKey(members) {
  return members.join('+');
}

// 按本段实际会使用的已核实模板展开动作；返回 null 表示该段走通用回退
function templateFor(id, phase, team) {
  const ops = { ids: team, phase };
  const multi = Operations.operationFor(id, ops, 'multi-visit');
  if (multi) {
    return multi.visits.flatMap(visit => visit.groups.flatMap(group =>
      Array.from({ length: group.repeat || 1 }, () => group.actions))).flat();
  }
  const basic = Operations.operationFor(id, ops);
  if (!basic) return null;
  return basic.groups.flatMap(group =>
    Array.from({ length: group.repeat || 1 }, () => group.actions)).flat();
}

function matchStep(step, want) {
  return step.action === want.action && (step.variant || '') === (want.variant || '') &&
    (step.input || '') === (want.input || '') && (step.holdMs || 0) === (want.holdMs || 0) &&
    (!want.hint || (step.hint || '').includes(want.hint));
}

// 核心模板必须原样连续出现；已核实的过渡 / 补充手法可以追加在后面
function containsTemplate(actual, expected) {
  if (!expected.length) return true;
  for (let start = 0; start + expected.length <= actual.length; start += 1) {
    if (expected.every((want, index) => matchStep(actual[start + index], want))) return true;
  }
  return false;
}

// 成功队伍的统一体检：切人、出场、时长、连续两轮冷却、逐角色核心动作
function auditTeam(team, result) {
  const issues = [];
  if (result.error) return issues;
  const startup = result.startupSteps;
  const loop = result.loopSteps;
  if (!result.report) issues.push('缺少报告');
  if (!legalSwitches(startup, loop, team)) issues.push('非法切人');
  if (team.some(id => !startup.some(step => step.charId === id) ||
      !loop.some(step => step.charId === id))) issues.push('缺少角色出场');
  if (Sim.simulate(startup, team).totalTime > LIMIT ||
      Sim.simulate(loop, team).totalTime > LIMIT) issues.push('超过30秒');
  if (cooldownWarnings(startup, loop, team).length) issues.push('冷却冲突');
  for (const phase of ['startup', 'loop']) {
    const list = phase === 'startup' ? startup : loop;
    for (const id of team) {
      const expected = templateFor(id, phase, team);
      if (expected && !containsTemplate(actionsOf(list, id), expected)) {
        issues.push(phase + ' ' + id + ' 核心动作缺失或被替换');
      }
    }
  }
  return issues;
}

function combosOf(ids) {
  const teams = [];
  for (let i = 0; i < ids.length; i += 1) {
    teams.push([ids[i]]);
    for (let j = i + 1; j < ids.length; j += 1) {
      teams.push([ids[i], ids[j]]);
      for (let k = j + 1; k < ids.length; k += 1) teams.push([ids[i], ids[j], ids[k]]);
    }
  }
  return teams;
}

// 按队伍 ID 与历史基线比对；基线只读，测试不会写回
function compareWithBaseline(baseline, teams) {
  const knownOk = new Set(baseline.ok);
  const knownFail = baseline.fail || {};
  const regressions = [];
  const recovered = [];
  const classChanged = [];
  const stats = { ok: 0, fail: 0, classes: {} };
  teams.forEach(team => {
    const key = teamKey(team);
    const result = R.generateRotation(team);
    const kind = classify(result.error);
    stats.classes[kind] = (stats.classes[kind] || 0) + 1;
    if (kind === 'ok') {
      stats.ok += 1;
      if (knownFail[key]) recovered.push(key);
      const issues = auditTeam(team, result);
      if (issues.length) regressions.push(key + ' :: ' + issues.join('、'));
      return;
    }
    stats.fail += 1;
    if (knownOk.has(key)) {
      regressions.push(key + ' :: ' + kind + ' :: ' + result.error);
      if (result.startupSteps.length || result.loopSteps.length) {
        regressions.push(key + ' :: 失败时返回了残缺步骤');
      }
    } else if (knownFail[key] && knownFail[key] !== kind && kind !== 'unknown') {
      classChanged.push(key + ' :: ' + knownFail[key] + ' → ' + kind);
    }
  });
  return { regressions, recovered, classChanged, stats };
}

// 预设等待逐队对照：允许减少（补充手法等改进），新增或增加才算回归
function comparePresetWaits(baselineWaits, currentWaits) {
  const regressions = [];
  const improvements = [];
  const missing = [];
  Object.keys(baselineWaits || {}).forEach(key => {
    if (!currentWaits || !Object.prototype.hasOwnProperty.call(currentWaits, key)) {
      missing.push(key);
      return;
    }
    const before = baselineWaits[key];
    const now = currentWaits[key];
    if (now > before + EPS) regressions.push({ team: key, before, now });
    else if (now < before - EPS) improvements.push({ team: key, before, now });
  });
  return { regressions, improvements, missing, matched: Object.keys(baselineWaits || {}).length - missing.length };
}

/* ---------- 1. 模板只读 / 重复稳定 / 导出隔离 ---------- */

section('模板只读、重复生成与导出隔离');

const baselineText = fs.readFileSync(BASELINE_PATH, 'utf8');
const baseline = JSON.parse(baselineText);
const snapshot = JSON.stringify(Ops);
const keyTeam = ['carlotta', 'zhezhi', 'shorekeeper'];
const first = R.generateRotation(keyTeam);
const second = R.generateRotation(keyTeam);
check('珂莱塔/折枝/守岸人生成成功', !first.error, first.error);
check('重复生成结果完全一致', JSON.stringify(first) === JSON.stringify(second));
check('生成不改写操作模板', JSON.stringify(Ops) === snapshot);
check('基线文件只读（未被测试改写）', fs.readFileSync(BASELINE_PATH, 'utf8') === baselineText);

const report = first.report;
const REPORT_KEYS = ['score', 'breakdown', 'strategy', 'order', 'startupTime', 'loopTime', 'wait',
  'shortIds', 'transitionIds', 'fillerIds', 'fallbackIds', 'compressed', 'savedSeconds',
  'omittedGroups', 'legacyTrimmed', 'candidates', 'validCandidates', 'conditional'];
check('成功返回 startupSteps / loopSteps / report', Array.isArray(first.startupSteps) &&
  Array.isArray(first.loopSteps) && !!report);
eq('报告字段齐全', REPORT_KEYS.filter(key => !(key in report)), []);
const breakdownSum = Object.values(report.breakdown).reduce((sum, value) => sum + value, 0);
check('总分等于分项合计', Math.abs(report.score - breakdownSum) < 0.05,
  report.score + ' vs ' + breakdownSum);
check('报告时长为模拟估算', Math.abs(report.startupTime - Sim.simulate(first.startupSteps, keyTeam).totalTime) <= 0.05 &&
  Math.abs(report.loopTime - Sim.simulate(first.loopSteps, keyTeam).totalTime) <= 0.05,
  JSON.stringify([report.startupTime, report.loopTime]));
eq('报告出场顺序来自最终候选且保留重复', report.order, switches(first.loopSteps));
check('压缩统计来自最终候选', report.compressed > 0 && report.savedSeconds > 0 &&
  report.legacyTrimmed === 0 && report.omittedGroups === 0,
  JSON.stringify([report.compressed, report.savedSeconds, report.omittedGroups, report.legacyTrimmed]));
const exported = AxisFile.create({ team: keyTeam, ...first });
check('轴文件不含 report 字段', !('report' in exported) && !JSON.stringify(exported).includes('"report"'));
check('导入旧轴仍然可用', AxisFile.parse(AxisFile.serialize(exported)).ok);
const normalized = Report.normalize(report, {
  startupSteps: first.startupSteps, loopSteps: first.loopSteps, teamIds: keyTeam
});
check('报告可被界面规范化', !!normalized && normalized.order.length === report.order.length &&
  normalized.score === report.score);

/* ---------- 2. 分段规划 ---------- */

section('分段规划：启动与循环各自选择多次出场手法');

const sanhuaSaved = JSON.stringify(Ops.sanhua);
const sanhuaBasic = {
  id: 'sanhua-basic-fixture', phase: 'both', kind: 'basic',
  entryConditions: ['intro'], exitConditions: [], status: 'verified',
  groups: [{ optional: false, repeat: 1, actions: [{ action: 'resonance', hint: '基础手法' }] }]
};
const sanhuaMulti = {
  id: 'sanhua-multi-fixture', phase: 'both', kind: 'multi-visit',
  entryConditions: ['intro'], exitConditions: [], status: 'verified',
  visits: [
    { entryConditions: ['switch'], groups: [{ optional: false, repeat: 1,
      actions: [{ action: 'normal', hint: '第一次登场' }] }] },
    { entryConditions: ['switch'], groups: [{ optional: false, repeat: 1,
      actions: [{ action: 'heavy', hint: '第二次登场' }] }] }
  ]
};
const phaseHints = (list, id) => actionsOf(list, id).map(step => step.hint);

Ops.sanhua.sequences = [Object.assign({}, sanhuaBasic, { phase: 'startup' }),
  Object.assign({}, sanhuaMulti, { phase: 'loop' })];
const splitA = R.generateRotation(['verina', 'sanhua', 'jiyan']);
check('启动 basic / 循环多次出场：生成成功', !splitA.error, splitA.error);
eq('启动段使用基础手法', phaseHints(splitA.startupSteps || [], 'sanhua'), ['基础手法']);
eq('循环段使用两次专属登场', phaseHints(splitA.loopSteps || [], 'sanhua'), ['第一次登场', '第二次登场']);
check('分段手法未被降级为通用回退', splitA.report && !splitA.report.fallbackIds.includes('sanhua'));
check('分段 A 启动接循环与循环回卷合法', !splitA.error &&
  legalSwitches(splitA.startupSteps, splitA.loopSteps, ['verina', 'sanhua', 'jiyan']) &&
  cooldownWarnings(splitA.startupSteps, splitA.loopSteps, ['verina', 'sanhua', 'jiyan']).length === 0);

Ops.sanhua.sequences = [Object.assign({}, sanhuaMulti, { phase: 'startup' }),
  Object.assign({}, sanhuaBasic, { phase: 'loop' })];
const splitB = R.generateRotation(['verina', 'sanhua', 'jiyan']);
check('启动多次出场 / 循环 basic：生成成功', !splitB.error, splitB.error);
eq('启动段使用两次专属登场', phaseHints(splitB.startupSteps || [], 'sanhua'), ['第一次登场', '第二次登场']);
eq('循环段使用基础手法', phaseHints(splitB.loopSteps || [], 'sanhua'), ['基础手法']);
check('反向分段同样未降级', splitB.report && !splitB.report.fallbackIds.includes('sanhua'));
check('分段 B 启动接循环与循环回卷合法', !splitB.error &&
  legalSwitches(splitB.startupSteps, splitB.loopSteps, ['verina', 'sanhua', 'jiyan']) &&
  cooldownWarnings(splitB.startupSteps, splitB.loopSteps, ['verina', 'sanhua', 'jiyan']).length === 0);

Ops.sanhua.sequences = JSON.parse(sanhuaSaved).sequences;
check('分段夹具有用后还原模板', JSON.stringify(Ops.sanhua) === sanhuaSaved);

/* ---------- 3. selectedUses 实际模板接线 ---------- */

section('selectedUses：只使用最终选中的模板');

const wiringTeam = ['verina', 'sanhua', 'jiyan'];
const wiringBase = R.generateRotation(wiringTeam);
const wiringKey = JSON.stringify({
  order: wiringBase.report.order, score: wiringBase.report.score,
  candidates: wiringBase.report.candidates, validCandidates: wiringBase.report.validCandidates,
  breakdown: wiringBase.report.breakdown
});
Ops.sanhua.sequences.push({
  id: 'sanhua-short-unused', phase: 'both', kind: 'short',
  entryConditions: ['switch'], exitConditions: ['switch'], exitTarget: 'main-output', status: 'verified',
  groups: [{ optional: false, repeat: 1, actions: [{ action: 'normal', hint: '未选短版' }] }]
});
const wiringAfter = R.generateRotation(wiringTeam);
eq('新增未使用短版后评分与顺序不变', JSON.stringify({
  order: wiringAfter.report.order, score: wiringAfter.report.score,
  candidates: wiringAfter.report.candidates, validCandidates: wiringAfter.report.validCandidates,
  breakdown: wiringAfter.report.breakdown
}), wiringKey);
check('未使用短版不进入报告与实际步骤', wiringAfter.report.shortIds.length === 0 &&
  !wiringAfter.startupSteps.concat(wiringAfter.loopSteps).some(step => step.hint === '未选短版'));
Ops.sanhua.sequences.pop();
check('selectedUses 夹具有用后还原模板', JSON.stringify(Ops.sanhua) === sanhuaSaved);

// 折枝：第 1 次登场不要求交接，第 2 次交给主C
const zhezhiAxis = R.generateRotation(keyTeam);
check('折枝两次登场按实际模板判定交接', !zhezhiAxis.error &&
  zhezhiAxis.report.strategy === '固定交接' &&
  switches(zhezhiAxis.loopSteps).filter(id => id === 'zhezhi').length === 2,
  zhezhiAxis.error);
// 菲比：唯一主C是自己时保留候选并提示主C未确认
const phoebeAxis = R.generateRotation(['phoebe', 'sanhua', 'verina']);
check('唯一主C时保留候选并写入待确认条件', !phoebeAxis.error &&
  phoebeAxis.report.conditional.some(text => text.includes('主C未确认')), phoebeAxis.error);
check('菲比只有第 2 次登场要求交接',
  phoebeAxis.report.conditional.some(text => text.includes('第2次登场')) &&
  !phoebeAxis.report.conditional.some(text => text.includes('第1次登场')),
  JSON.stringify(phoebeAxis.report.conditional));
const zhezhiNoMain = R.generateRotation(['zhezhi', 'verina', 'sanhua']);
check('折枝只有第 2 次登场要求交接',
  !zhezhiNoMain.error &&
  zhezhiNoMain.report.conditional.some(text => text.includes('第2次登场')) &&
  !zhezhiNoMain.report.conditional.some(text => text.includes('第1次登场')),
  zhezhiNoMain.error || JSON.stringify(zhezhiNoMain.report.conditional));
// 菲比 + 另一位主C：第二次登场必须交接
const phoebeMain = R.generateRotation(['zani', 'phoebe', 'rover-spectro']);
const phoebeSwitches = phoebeMain.error ? [] : switches(phoebeMain.loopSteps);
const phoebeSecond = phoebeSwitches.indexOf('phoebe', phoebeSwitches.indexOf('phoebe') + 1);
check('存在另一位主C时第二次登场完成交接', !phoebeMain.error &&
  phoebeSecond >= 0 && phoebeSwitches[phoebeSecond + 1] === 'zani',
  phoebeMain.error || phoebeSwitches.join('>'));
check('真实交接冲突仍然被拦截', classify(R.generateRotation(['zhezhi', 'roccia', 'zani']).error) === 'main-handoff');

/* ---------- 4. 冷却缺口与 canUseFiller ---------- */

section('冷却缺口：canUseFiller 场景与试算隔离');

const fillerTeam = ['verina', 'sanhua', 'encore'];
const fillerBase = R.generateRotation(fillerTeam);
const fillerBaseJson = JSON.stringify(fillerBase);
check('基准队伍有自动等待', !fillerBase.error && fillerBase.report.wait > 0,
  JSON.stringify([fillerBase.error, fillerBase.report && fillerBase.report.wait]));
const encoreSaved = JSON.stringify(Ops.encore);
const useFiller = fixture => {
  Ops.encore.sequences.push(Object.assign({
    id: 'encore-filler-fixture', phase: 'both', kind: 'filler', status: 'verified'
  }, fixture));
  const axis = R.generateRotation(fillerTeam);
  Ops.encore.sequences.pop();
  return axis;
};

const introFill = useFiller({
  placement: 'before-loop', entryConditions: ['intro'],
  groups: [{ optional: false, repeat: 1, actions: [{ action: 'normal', hint: '留场补时' }] }]
});
check('带入场要求的留场 filler 被拒用', introFill.report.fillerIds.length === 0 &&
  introFill.report.wait === fillerBase.report.wait &&
  !introFill.startupSteps.some(step => step.hint === '留场补时'), JSON.stringify(introFill.report.fillerIds));

const stayFill = useFiller({
  placement: 'before-loop', entryConditions: [],
  groups: [{ optional: false, repeat: 1, actions: [{ action: 'normal', hint: '留场补时' }] }]
});
check('无入场要求的留场 filler 可用并缩短等待', stayFill.report.fillerIds.includes('encore') &&
  stayFill.report.wait < fillerBase.report.wait && stayFill.report.wait > 0,
  JSON.stringify([stayFill.report.fillerIds, stayFill.report.wait]));

const draftFill = useFiller({
  placement: 'before-loop', entryConditions: [], status: 'draft',
  groups: [{ optional: false, repeat: 1, actions: [{ action: 'normal', hint: '未核实补时' }] }]
});
check('未核实的 filler 不被使用', draftFill.report.fillerIds.length === 0 &&
  draftFill.report.wait === fillerBase.report.wait);

// 同阶段多条补充手法：第一条条件不满足时继续尝试第二条
const encoreBeforeMulti = JSON.stringify(Ops.encore);
Ops.encore.sequences.push(
  { id: 'encore-filler-blocked', phase: 'both', kind: 'filler', status: 'verified',
    placement: 'before-loop', entryConditions: ['ultimate'],
    groups: [{ optional: false, repeat: 1, actions: [{ action: 'normal', hint: '条件不满足' }] }] },
  { id: 'encore-filler-legal', phase: 'both', kind: 'filler', status: 'verified',
    placement: 'before-loop', entryConditions: [],
    groups: [{ optional: false, repeat: 1, actions: [{ action: 'normal', hint: '第二条补时' }] }] }
);
const multiFill = R.generateRotation(fillerTeam);
Ops.encore.sequences = JSON.parse(encoreBeforeMulti).sequences;
check('第一条不可用时改用第二条合法补充手法', multiFill.report.fillerIds.includes('encore') &&
  multiFill.startupSteps.some(step => step.hint === '第二条补时') &&
  !multiFill.startupSteps.some(step => step.hint === '条件不满足') &&
  multiFill.report.wait < fillerBase.report.wait,
  JSON.stringify([multiFill.report.fillerIds, multiFill.report.wait]));
check('多条补充手法夹具用后还原模板', JSON.stringify(Ops.encore) === encoreSaved);

// 两条均合法、补时长度不同：录入顺序不应影响最终等待
const fillerFixture = (key, repeat) => ({
  id: 'encore-filler-' + key, phase: 'both', kind: 'filler', status: 'verified',
  placement: 'before-loop', entryConditions: [],
  groups: [{ optional: false, repeat, actions: [{ action: 'normal', hint: '补时' + key }] }]
});
const shortFill = fillerFixture('short', 1);
const longFill = fillerFixture('long', 4);
const fillOrder = order => {
  const saved = JSON.stringify(Ops.encore);
  Ops.encore.sequences = JSON.parse(saved).sequences.concat(order);
  const axis = R.generateRotation(fillerTeam);
  Ops.encore.sequences = JSON.parse(saved).sequences;
  return axis.error ? null : axis.report.wait;
};
const waitShortFirst = fillOrder([shortFill, longFill]);
const waitLongFirst = fillOrder([longFill, shortFill]);
check('两条合法补充手法的结果与录入顺序无关', waitShortFirst !== null &&
  waitShortFirst === waitLongFirst && waitShortFirst < fillerBase.report.wait,
  JSON.stringify([waitShortFirst, waitLongFirst, fillerBase.report.wait]));
check('顺序无关夹具用后还原模板', JSON.stringify(Ops.encore) === encoreSaved);

const timeoutFill = useFiller({
  placement: 'before-loop', entryConditions: [],
  groups: [{ optional: false, repeat: 60, actions: [{ action: 'resonance', hint: '超时补时' }] }]
});
check('补时导致超时时放弃且原候选不变', timeoutFill.report.fillerIds.length === 0 &&
  JSON.stringify(timeoutFill) === fillerBaseJson, JSON.stringify(timeoutFill.report.wait));

const conflictFill = useFiller({
  placement: 'before-loop', entryConditions: [],
  groups: [{ optional: false, repeat: 1, actions: [{ action: 'ultimate', hint: '冲突补时' }] }]
});
check('补时引发轮内冷却冲突时放弃且原候选不变', conflictFill.report.fillerIds.length === 0 &&
  JSON.stringify(conflictFill) === fillerBaseJson, JSON.stringify(conflictFill.report.wait));

check('filler 夹具有用后还原模板', JSON.stringify(Ops.encore) === encoreSaved);

// 合法再入场：缺口角色已离场且循环首尾允许切回
const reentryTeam = ['verina', 'encore', 'changli'];
const reentryBase = R.generateRotation(reentryTeam);
const verinaSaved = JSON.stringify(Ops.verina);
Ops.verina.sequences.push({
  id: 'verina-reentry-fixture', phase: 'both', kind: 'filler',
  placement: 'after-loop', allowReentry: true, entryConditions: ['switch'], status: 'verified',
  groups: [{ optional: false, repeat: 1, actions: [{ action: 'normal', hint: '再入场补时' }] }]
});
const reentryAxis = R.generateRotation(reentryTeam);
Ops.verina.sequences.pop();
check('合法再入场 filler 被采用并缩短等待', !reentryAxis.error &&
  reentryAxis.report.fillerIds.includes('verina') &&
  reentryAxis.report.wait < reentryBase.report.wait &&
  reentryAxis.loopSteps.some(step => step.hint === '再入场补时') &&
  switches(reentryAxis.loopSteps).slice(-1)[0] === 'verina',
  JSON.stringify([reentryBase.error, reentryAxis.error, reentryAxis.report && reentryAxis.report.fillerIds]));
check('再入场后连续两轮切人合法且无冷却冲突', !reentryAxis.error &&
  legalSwitches(reentryAxis.startupSteps, reentryAxis.loopSteps, reentryTeam) &&
  cooldownWarnings(reentryAxis.startupSteps, reentryAxis.loopSteps, reentryTeam).length === 0);
check('再入场夹具有用后还原模板', JSON.stringify(Ops.verina) === verinaSaved);

/* ---------- 5. 报告准确性 ---------- */

section('报告准确性：候选统计与待确认条件');

const lingyangSaved = Ops.lingyang;
Ops.lingyang = {
  charId: 'lingyang', name: '凌阳',
  sequences: [{
    id: 'lingyang-multi-fixture', phase: 'both', kind: 'multi-visit',
    entryConditions: ['intro'], exitConditions: [], status: 'verified',
    visits: [
      { entryConditions: ['switch'], groups: [{ optional: false, repeat: 1,
        actions: [{ action: 'normal', hint: '第一次' }] }] },
      { entryConditions: ['switch'], exitTarget: 'main-output', groups: [{ optional: false, repeat: 1,
        actions: [{ action: 'resonance', hint: '第二次' }] }] }
    ]
  }]
};
const controlled = R.generateRotation(['lingyang', 'verina', 'jiyan']);
check('受控样例生成成功', !controlled.error, controlled.error);
eq('报告候选统计为 3/6', controlled.report && [controlled.report.candidates, controlled.report.validCandidates], [6, 3]);
const controlledOrder = controlled.report && controlled.report.order.join('>');
const controlledShuffled = R.generateRotation(['jiyan', 'lingyang', 'verina']);
check('受控样例顺序稳定', controlledShuffled.report &&
  controlledShuffled.report.order.join('>') === controlledOrder,
  JSON.stringify([controlledOrder, controlledShuffled.report && controlledShuffled.report.order]));
Ops.lingyang = lingyangSaved;
check('受控夹具有用后还原模板', Ops.lingyang === lingyangSaved);

const conditional = report.conditional;
check('待确认条件非空且去重', Array.isArray(conditional) && conditional.length > 0 &&
  new Set(conditional).size === conditional.length, JSON.stringify(conditional));
check('待确认条件包含变奏入场', conditional.some(text => text.includes('变奏')));
check('待确认条件包含主C未确认来源', phoebeAxis.report.conditional.some(text => text.includes('主C未确认')));
const cantarellaAxis = R.generateRotation(['cantarella', 'sanhua', 'jiyan']);
check('待确认条件包含协奏满切人', !cantarellaAxis.error &&
  cantarellaAxis.report.conditional.some(text => text.includes('协奏满后切人')),
  cantarellaAxis.error);
const conditionalNormalized = normalized && normalized.conditional;
check('待确认条件兼容界面规范化', Array.isArray(conditionalNormalized) &&
  conditionalNormalized.length >= conditional.length &&
  new Set(conditionalNormalized).size === conditionalNormalized.length,
  JSON.stringify(conditionalNormalized && conditionalNormalized.length));

/* ---------- 6. 动态回归与历史基线 ---------- */

section('动态回归：实际角色库 / 预设 / 逐队基线');

const n = CHAR_IDS.length;
const allTeams = combosOf(CHAR_IDS);
eq('样本数由角色数动态计算', allTeams.length,
  n + (n * (n - 1)) / 2 + (n * (n - 1) * (n - 2)) / 6);
// 角色库和预设从数据动态计算；新增允许，移除视为回归
const baselineChars = Array.isArray(baseline.characterIds) ? baseline.characterIds : [];
const removedChars = baselineChars.filter(id => !CHAR_IDS.includes(id));
check('没有移除历史已录入角色', removedChars.length === 0, removedChars.join(','));
check('角色库允许新增（数量动态计算）', n >= baseline.counts.characters,
  n + ' / 基线 ' + baseline.counts.characters);
const baselineOkSet = new Set(baseline.ok);
const currentTeamKeys = new Set(allTeams.map(teamKey));
const missingTeams = baseline.ok.filter(key => !currentTeamKeys.has(key));
check('基线成功队伍仍可枚举（角色未被移除）', missingTeams.length === 0,
  missingTeams.slice(0, 5).join(' | '));
const presetKeys = new Set(PRESETS.map(members => presetKey(members)));
const removedPresets = baseline.presets.filter(key => !presetKeys.has(key));
check('历史预设未被删除', removedPresets.length === 0, removedPresets.slice(0, 5).join(' | '));
const knownFail = baseline.fail || {};
const newTeamCount = allTeams.filter(team => {
  const key = teamKey(team);
  return !baselineOkSet.has(key) && !knownFail[key];
}).length;
console.log('  预设数量', PRESETS.length, '角色数量', n, '新增未记录队伍', newTeamCount);

// 无序组合与角色库/选人顺序无关：反转同一组角色仍命中同一条基线
const baselineSample = baseline.ok.slice().sort()[0];
if (baselineSample) {
  const sampleTeam = baselineSample.split('+');
  const reversed = baselineSample.split('+').reverse();
  const direct = R.generateRotation(sampleTeam);
  const flipped = R.generateRotation(reversed);
  check('同一组角色反转选人顺序仍对应同一基线标识',
    teamKey(sampleTeam) === teamKey(reversed) &&
    classify(direct.error) === classify(flipped.error) &&
    classify(flipped.error) === 'ok', baselineSample);
}

const full = compareWithBaseline(baseline, allTeams);
check('没有历史成功队伍退化（含核心动作/切人/超时/冷却）', full.regressions.length === 0,
  full.regressions.slice(0, 8).join(' | '));
check('没有未归类的失败原因', !full.stats.classes.unknown, JSON.stringify(full.stats.classes));
check('失败时不返回残缺步骤', !full.regressions.some(item => item.includes('残缺步骤')),
  full.regressions.filter(item => item.includes('残缺步骤')).slice(0, 5).join(' | '));
check('成功数不低于基线（允许旧失败恢复与新增角色）', full.stats.ok >= baseline.ok.length,
  JSON.stringify([full.stats.ok, baseline.ok.length]));
console.log('  当前统计', JSON.stringify(full.stats), '恢复成功', full.recovered.length);
console.log('  历史对照（仅参考）', JSON.stringify(HISTORIC));

// 场景 1：新增一位隔离测试角色，旧基线不被误判为退化
const isolated = {
  charId: 'lingyang', name: '凌阳',
  sequences: ['startup', 'loop'].map(phase => ({
    id: 'lingyang-' + phase + '-fixture', phase, kind: 'basic',
    entryConditions: ['switch'], exitConditions: [], status: 'verified',
    groups: [{ optional: false, repeat: 1, actions: [{ action: 'resonance' }] }]
  }))
};
Ops.lingyang = isolated;
const enlarged = combosOf(Object.keys(Ops));
check('新增隔离角色后样本数按公式增长', enlarged.length > allTeams.length &&
  enlarged.length === (n + 1) + ((n + 1) * n) / 2 + ((n + 1) * n * (n - 1)) / 6,
  JSON.stringify([allTeams.length, enlarged.length]));
const isolatedRun = compareWithBaseline(baseline, [['lingyang', 'verina'], ['lingyang', 'verina', 'jiyan']]);
check('新增角色的队伍不被误判为历史退化', isolatedRun.regressions.length === 0 &&
  isolatedRun.stats.ok === 2, JSON.stringify(isolatedRun));
Ops.lingyang = lingyangSaved;

// 场景 2：旧失败转成功
const recoveredTeam = ['verina', 'jinhsi'];
check('所选队伍在基线中记录为旧失败', baseline.fail[teamKey(recoveredTeam)] === 'no-transition');
Ops.verina.sequences.push({
  id: 'verina-transition-fixture', phase: 'both', kind: 'transition',
  entryConditions: ['switch'], exitConditions: [], status: 'verified',
  groups: [{ optional: false, repeat: 1, actions: [{ action: 'normal', hint: '过渡补位' }] }]
});
const recovered = compareWithBaseline(baseline, [recoveredTeam]);
check('旧失败在补齐过渡后转为成功', recovered.recovered.includes(teamKey(recoveredTeam)) &&
  recovered.regressions.length === 0, JSON.stringify(recovered));
const recoveredAxis = R.generateRotation(recoveredTeam);
check('旧失败转成功记录过渡角色与实际动作', recoveredAxis.report.transitionIds.includes('verina') &&
  actionsOf(recoveredAxis.startupSteps, 'verina').some(step => step.hint === '过渡补位'),
  JSON.stringify(recoveredAxis.report.transitionIds));
check('旧失败转成功不写回基线', fs.readFileSync(BASELINE_PATH, 'utf8') === baselineText);
Ops.verina.sequences.pop();

// 场景 3：故意制造退化，逐队原因必须报出
const brokenTeam = ['verina', 'sanhua', 'jiyan'];
const verinaBasic = Ops.verina.sequences.find(seq => seq.phase === 'startup' && seq.kind === 'basic');
const savedRepeat = verinaBasic.groups[1].repeat;
verinaBasic.groups[1].repeat = 200;
const overBudget = compareWithBaseline(baseline, [brokenTeam]);
check('故意超时会被逐队报出', overBudget.regressions.some(item =>
  item.startsWith(teamKey(brokenTeam)) && item.includes('over-30')),
  JSON.stringify(overBudget.regressions));
Ops.verina.sequences.push({
  id: 'verina-short-fixture', phase: 'startup', kind: 'short',
  entryConditions: ['switch'], exitConditions: [], status: 'verified',
  groups: [{ optional: false, repeat: 1, actions: [{ action: 'resonance', hint: '短版收尾' }] }]
});
const shortened = compareWithBaseline(baseline, [brokenTeam]);
check('核心动作被短版替换会被逐队报出', shortened.regressions.some(item =>
  item.startsWith(teamKey(brokenTeam)) && item.includes('核心动作')),
  JSON.stringify(shortened.regressions));
Ops.verina.sequences.pop();
verinaBasic.groups[1].repeat = savedRepeat;
check('退化夹具有用后还原模板', JSON.stringify(Ops.verina) === verinaSaved);

/* ---------- 7. 全部预设（动态） ---------- */

section('全部预设：动态统计与逐队体检');

let presetWait = 0;
let presetMaxWait = 0;
const presetProblems = [];
const presetWaits = new Map();
PRESETS.forEach(members => {
  const axis = R.generateRotation(members);
  const label = members.join('/');
  if (axis.error) {
    presetProblems.push(label + ' :: ' + classify(axis.error) + ' :: ' + axis.error);
    return;
  }
  const issues = auditTeam(members, axis);
  if (issues.length) presetProblems.push(label + ' :: ' + issues.join('、'));
  presetWaits.set(presetKey(members), axis.report.wait);
  if (axis.report.wait > 0) {
    presetWait += 1;
    presetMaxWait = Math.max(presetMaxWait, axis.report.wait);
  }
});
check('全部预设生成且通过体检', presetProblems.length === 0, presetProblems.slice(0, 5).join(' | '));
// 逐队对照历史等待：减少允许（补充手法等改进），新增或增加必须报出具体队伍
const waitBaseline = (baseline.presetWaits && baseline.presetWaits.teams) || {};
const currentWaits = {};
presetWaits.forEach((value, key) => { currentWaits[key] = value; });
const waitCheck = comparePresetWaits(waitBaseline, currentWaits);
// 标识必须与基线完全一致：分隔符或格式不一致时不允许静默跳过
check('历史预设等待记录全部参与比较', waitCheck.missing.length === 0 &&
  waitCheck.matched === Object.keys(waitBaseline).length &&
  Object.keys(waitBaseline).length === baseline.presets.length,
  '未匹配 ' + waitCheck.missing.length + '：' + waitCheck.missing.slice(0, 5).join(' | '));
const waitRegressions = waitCheck.regressions.map(item =>
  item.team + ' ' + item.before + '→' + item.now + 's');
const waitImprovements = waitCheck.improvements.map(item =>
  item.team + ' ' + item.before + '→' + item.now + 's');
check('历史预设没有新增或增加自动等待', waitRegressions.length === 0,
  waitRegressions.slice(0, 8).join(' | '));
const syntheticWaits = comparePresetWaits(
  { 'a+b': 0.1, 'c+d': 0, 'e+f': 2 },
  { 'a+b': 0, 'c+d': 0.1, 'e+f': 1 });
check('等待减少允许、新增等待报出具体队伍', syntheticWaits.improvements.length === 2 &&
  syntheticWaits.regressions.length === 1 && syntheticWaits.regressions[0].team === 'c+d' &&
  syntheticWaits.missing.length === 0, JSON.stringify(syntheticWaits));
// 用真实预设标识人为增减等待，确认比较函数确实生效
const realWaitKey = Object.keys(waitBaseline).find(key => waitBaseline[key] > 0);
if (realWaitKey) {
  const base = waitBaseline[realWaitKey];
  const increased = comparePresetWaits({ [realWaitKey]: base }, { [realWaitKey]: base + 1 });
  const decreased = comparePresetWaits({ [realWaitKey]: base }, { [realWaitKey]: Math.max(0, base - 0.1) });
  check('真实预设标识新增等待会被报出', increased.regressions.length === 1 &&
    increased.regressions[0].team === realWaitKey && increased.missing.length === 0,
    JSON.stringify(increased));
  check('真实预设标识等待减少被允许', decreased.regressions.length === 0 &&
    decreased.improvements.length === 1 && decreased.improvements[0].team === realWaitKey,
    JSON.stringify(decreased));
  const mutated = Object.assign({}, currentWaits);
  mutated[realWaitKey] = base + 1;
  const detected = comparePresetWaits(waitBaseline, mutated);
  check('全部真实预设中单队增加等待会被定位', detected.regressions.length === 1 &&
    detected.regressions[0].team === realWaitKey && detected.missing.length === 0,
    JSON.stringify(detected.regressions));
} else {
  check('存在可用的真实预设等待记录', false, '基线没有等待大于 0 的预设');
}
console.log('  预设自动等待', presetWait, '最长', presetMaxWait,
  '减少', waitImprovements.length, waitImprovements.slice(0, 4).join('、'),
  '（基线', (baseline.presetWaits && baseline.presetWaits.count),
  '/', (baseline.presetWaits && baseline.presetWaits.max),
  '；历史参考', HISTORIC.presetWaits, '/', HISTORIC.presetMaxWait, '）');

/* ---------- 8. 三支重点队伍 ---------- */

section('三支重点队伍：逐动作、时长、导出与报告');

for (const members of [
  ['carlotta', 'zhezhi', 'shorekeeper'],
  ['augusta', 'motefei', 'shorekeeper'],
  ['augusta', 'iuno', 'shorekeeper']
]) {
  const label = members.join('/');
  const axis = R.generateRotation(members);
  check(label + ' 生成成功', !axis.error, axis.error);
  if (axis.error) continue;
  for (const phase of ['startup', 'loop']) {
    const list = axis[phase + 'Steps'];
    for (const id of members) {
      const expected = templateFor(id, phase, members);
      if (!expected) continue;
      eq(label + ' ' + phase + ' ' + id + ' 逐动作一致',
        actionsOf(list, id).map(signature), expected.map(signature));
    }
    check(label + ' ' + phase + ' 两段各自不超过30秒',
      Sim.simulate(list, members).totalTime <= LIMIT,
      String(Sim.simulate(list, members).totalTime));
    check(label + ' ' + phase + ' 连续两轮无冷却冲突',
      cooldownWarnings(axis.startupSteps, axis.loopSteps, members).length === 0);
    const saved = AxisFile.parse(AxisFile.serialize(AxisFile.create({ team: members, ...axis })));
    const restored = saved.ok ? saved.axis[phase + 'Steps'] : null;
    // 未显式录入的按键会由 AxisFile 按动作补默认键，往返比较动作/形态/长按/提示，并单独核对显式按键
    const roundSig = step => [step.type, step.to || step.charId || '', step.action || '',
      step.variant || '', step.holdMs || 0, step.hint || ''];
    check(label + ' ' + phase + ' 导出再导入动作一致', !!restored &&
      JSON.stringify(restored.map(roundSig)) === JSON.stringify(list.map(roundSig)) &&
      list.every((step, index) => !step.input || restored[index].input === step.input),
      saved.error || '');
  }
  if (members.includes('augusta')) {
    const opening = axis.startupSteps[0];
    check(label + ' 保留奥古斯塔开局 4 秒等待',
      opening?.type === 'note' && opening.advance === 'auto' && opening.duration === 4 &&
      axis.report.wait === 0, JSON.stringify(opening));
  }
  check(label + ' 报告数字与模拟一致',
    Math.abs(axis.report.startupTime - Sim.simulate(axis.startupSteps, members).totalTime) <= 0.05 &&
    Math.abs(axis.report.loopTime - Sim.simulate(axis.loopSteps, members).totalTime) <= 0.05 &&
    axis.report.candidates >= axis.report.validCandidates && axis.report.validCandidates > 0,
    JSON.stringify([axis.report.startupTime, axis.report.loopTime]));
}

/* ---------- 9. 缺数据角色 ---------- */

section('缺数据：退回通用展开并如实记录');

const legacyAxis = R.generateRotation(['lingyang', 'zhezhi', 'shorekeeper']);
check('缺操作资料的角色仍可生成', !legacyAxis.error, legacyAxis.error);
check('缺资料角色记录到回退名单并保留动作',
  legacyAxis.report.fallbackIds.includes('lingyang') &&
  actionsOf(legacyAxis.startupSteps, 'lingyang').length === 4 &&
  actionsOf(legacyAxis.loopSteps, 'lingyang').length === 6,
  JSON.stringify(actionsOf(legacyAxis.loopSteps, 'lingyang').map(step => step.action)));

/* ---------- 汇总 ---------- */

console.log('\n' + '-'.repeat(56));
console.log(`rotation-regression 单测: ${pass + fail} 项 · 通过 ${pass} · 失败 ${fail}`);
console.log('-'.repeat(56));
process.exit(fail ? 1 : 0);
