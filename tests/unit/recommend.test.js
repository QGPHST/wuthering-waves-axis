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
// 预设数量从数据动态读取（历史对照为 126 支），不把队伍数量写死成算法目标。
const presets = vm.runInContext('TEAM_ROWS.map(row => row[3])', sandbox);
const presetAxes = presets.map(members => [members, R.generateRotation(members)]);
const blockedPresets = presetAxes.filter(([, axis]) => axis.error);
check('全部预设都能生成', presetAxes.length > 0 && blockedPresets.length === 0,
  '预设 ' + presetAxes.length + ' 支，失败 ' + blockedPresets.map(([members]) => members.join('/')).slice(0, 5).join(' | '));
const warnings = vm.runInContext('StepWarnings', sandbox);
function hasValidSwitches(steps, ids) {
  let active;
  for (const step of steps) {
    if (step.type === 'switch') {
      if (active === step.to || !ids.includes(step.to)) return false;
      active = step.to;
    }
    if (step.type === 'skill' && step.charId !== active) return false;
  }
  return true;
}
for (const [members, axis] of presetAxes) {
  const { startupSteps: a, loopSteps: l } = axis;
  const label = members.join('/');
  check(label + ' 启动和连续两轮循环的切人合法', !axis.error && hasValidSwitches([...a, ...l, ...l], members));
  check(label + ' 无共鸣解放冷却冲突', !axis.error &&
    !warnings.analyze(a, [...l, ...l], members).warnings.some(w => w.type === 'cooldown'));
}
function compacted(team, result = R.generateRotation(team)) {
  // RotationTiming 以 0.1 秒精度判定，浮点尾差不算超时
  const within = list => Sim.simulate(list, team).totalTime <= 30 + 1e-6;
  return !result.error && [result.startupSteps, result.loopSteps].every(list =>
    within(list) && team.every(id => list.some(s => s.charId === id))) &&
    [...result.startupSteps, ...result.loopSteps].some(s => s.type !== 'note' && Number.isFinite(s.duration));
}
// 以原库展开结果逐角色核对，间隔调整不能少按一次或换掉专属分支。
const operations = vm.runInContext('CharacterOperations', sandbox);
for (const members of [
  ['augusta', 'iuno', 'shorekeeper'], ['augusta', 'motefei', 'shorekeeper'],
  ['carlotta', 'zhezhi', 'shorekeeper'], ['verina', 'zhezhi', 'augusta'],
  ['xiangliyao', 'camellya', 'augusta']
]) {
  const label = members.join('/');
  const axis = R.generateRotation(members);
  check(label + ' 优先缩短默认间隔', compacted(members, axis));
  for (const phase of ['startup', 'loop']) {
    const list = axis[phase + 'Steps'];
    if (members.includes('augusta') && phase === 'startup') {
      check(label + ' 保留开局等待', list[0]?.duration === 4 && list[0].advance === 'auto');
    }
    for (const id of members) {
      const seq = operations[id]?.sequences.find(s => s.phase === phase);
      if (!seq) continue;
      const signature = s => [s.action, s.variant || '', s.input || '', s.holdMs || 0];
      const expected = (seq.visits || [seq]).flatMap(v => v.groups.flatMap(g =>
        Array.from({ length: g.repeat }, () => g.actions.map(signature)).flat()));
      const actual = list.filter(s => s.charId === id);
      eq(label + ' ' + phase + ' ' + id + ' 完整手法', actual.map(signature), expected);
      check(label + ' ' + phase + ' ' + id + ' 长按间隔保持不变',
        actual.every(s => !(s.holdMs || s.hint?.includes('长按')) || s.duration == null));
    }
  }
}
const durations = presetAxes.filter(([, axis]) => !axis.error).map(([members, axis]) =>
  [axis.startupSteps, axis.loopSteps].map(list => Sim.simulate(list, members).totalTime));
check('全部预设轴两段均在 30 秒内', durations.length === presetAxes.length &&
  durations.every(pair => pair.every(sec => sec > 0 && sec <= 30)),
  durations.length + '/' + presetAxes.length);
check('预设队伍有合计超过 30 秒的完整双段轴', durations.some(([a, b]) => a + b > 30));


const verinaTeam = ['verina', 'sanhua', 'jiyan'];
const withVerina = R.generateRotation(verinaTeam);
const verinaActions = steps => steps.filter(s => s.type === 'skill' && s.charId === 'verina')
  .map(s => s.action);
eq('维里奈启动动作保持原图顺序', verinaActions(withVerina.startupSteps),
  ['normal', 'normal', 'normal', 'ultimate', 'resonance', 'jump', 'normal', 'echo']);
eq('维里奈循环动作保持原图顺序', verinaActions(withVerina.loopSteps),
  ['ultimate', 'resonance', 'jump', 'normal', 'echo']);
check('启动普通切入，循环标记条件化变奏', withVerina.startupSteps.some(s =>
  s.type === 'switch' && s.to === 'verina' && !s.hint) && withVerina.loopSteps.some(s =>
  s.type === 'switch' && s.to === 'verina' && s.hint === '变奏入场（需协奏就绪）'));
check('单人队不假设可变奏入场', !R.generateRotation(['verina']).loopSteps.some(s => s.hint));
const verinaTimes = [withVerina.startupSteps, withVerina.loopSteps]
  .map(steps => Sim.simulate(steps, verinaTeam).totalTime);
check('维里奈样例每段 ≤ 30 秒', verinaTimes.every(t => t <= 30));
console.log('维里奈样例各段时长', verinaTimes);

const encoreTeam = ['verina', 'encore', 'sanhua'];
const withEncore = R.generateRotation(encoreTeam);
const expectedEncore = ['echo', 'ultimate', 'resonance:enhanced-resonance',
  ...Array(8).fill('normal'), 'resonance:enhanced-resonance', ...Array(4).fill('normal')];
for (const phase of ['startupSteps', 'loopSteps']) {
  const steps = withEncore[phase];
  const entryIndex = steps.findIndex(s => s.type === 'switch' && s.to === 'encore');
  const actions = steps.slice(entryIndex + 1, entryIndex + 1 + expectedEncore.length);
  check('Encore ' + phase + ': conditional intro entry', entryIndex >= 0 &&
    steps[entryIndex].hint === '变奏入场（需协奏就绪）');
  eq('Encore ' + phase + ': exact contiguous sequence and variants',
    actions.map(s => s.type === 'skill' && s.charId === 'encore' &&
      (s.variant ? s.action + ':' + s.variant : s.action)), expectedEncore);
  check('Encore ' + phase + ': no extra actions',
    steps.filter(s => s.type === 'skill' && s.charId === 'encore').length === expectedEncore.length);
  check('Encore ' + phase + ': <=30 seconds', Sim.simulate(steps, encoreTeam).totalTime <= 30);
}
check('Encore solo does not assume intro', ['startupSteps', 'loopSteps'].every(phase =>
  R.generateRotation(['encore'])[phase].every(s => s.type !== 'switch' || !s.hint)));


const batchTeam = ['yangyang', 'sanhua', 'encore'];
const batch = R.generateRotation(batchTeam);
const tail = R.generateRotation(['yangyang', 'encore', 'sanhua']);
const skills = (steps, id) => steps.filter(step => step.type === 'skill' && step.charId === id);
for (const phase of ['startupSteps', 'loopSteps']) {
  const steps = batch[phase];
  const yang = skills(steps, 'yangyang');
  const san = skills(steps, 'sanhua');
  eq(phase + ': Yangyang exact actions', yang.map(s => s.action),
    ['normal', 'ultimate', 'resonance', 'heavy', 'normal', 'heavy', 'normal', 'echo']);
  eq(phase + ': Sanhua exact actions', san.map(s => s.action), ['resonance', 'ultimate', 'heavy']);
  check(phase + ': action hints are preserved', yang[0]?.hint === '1A落地' &&
    san[2]?.hint === '重击破冰' && !yang[0]?.variant && !san[2]?.variant);
  check(phase + ': conditional intros', ['yangyang', 'sanhua'].every(id =>
    steps.some(s => s.type === 'switch' && s.to === id && s.hint === '变奏入场（需协奏就绪）')));
  const afterSanhua = steps[steps.indexOf(san[2]) + 1];
  check(phase + ': Sanhua switches to Encore', afterSanhua?.type === 'switch' && afterSanhua.to === 'encore');
  const last = tail[phase].at(-1);
  check(phase + ': Sanhua hands off to Encore regardless of selection order',
    last?.charId === 'encore' && tail.loopSteps.find(s => s.type === 'switch')?.to === 'yangyang' &&
    tail[phase].filter(s => s.to).map(s => s.to).join() === batchTeam.join());
  const timing = Sim.simulate(steps, batchTeam);
  check(phase + ': batch <=30 seconds', timing.totalTime > 0 && timing.totalTime <= 30);
  console.log(phase, timing.totalTime, steps.map((s, i) => s.type === 'switch'
    ? [s.to, timing.snapshots[i].variationFull] : [s.charId, s.variant || s.action, s.hint || '']));
}
eq('Yangyang alternative stays on the second heavy group', vm.runInContext(
  'CharacterOperations.yangyang.sequences.map(s => s.groups.map(g => (g.alternatives || []).map(a => a.actions.map(x => x.action))))',
  sandbox), [[[], [], [], [['jump', 'normal']], []], [[], [], [], [['jump', 'normal']], []]]);


const jiyanTeam = ['verina', 'jiyan', 'sanhua'];
const jiyanAxis = R.generateRotation(jiyanTeam);
const jiyanTail = R.generateRotation(['verina', 'sanhua', 'jiyan']);
const expectedJiyan = ['echo', 'ultimate', ...Array(9).fill('normal')];
for (const phase of ['startupSteps', 'loopSteps']) {
  const steps = jiyanAxis[phase];
  const entry = steps.findIndex(s => s.type === 'switch' && s.to === 'jiyan');
  const actions = steps.slice(entry + 1, entry + 1 + expectedJiyan.length);
  const next = steps[entry + 1 + expectedJiyan.length];
  check(phase + ': Jiyan conditional intro', entry >= 0 &&
    steps[entry].hint === '变奏入场（需协奏就绪）');
  eq(phase + ': Jiyan exact uninterrupted actions',
    actions.map(s => s.type === 'skill' && s.charId === 'jiyan' && s.action), expectedJiyan);
  check(phase + ': Jiyan no extra steps or variants',
    skills(steps, 'jiyan').length === expectedJiyan.length &&
    actions.every(s => !s.variant) && actions.slice(2).every(s => s.hint === '解放后平A'));
  // C 的延奏评分以最大适配为先：维里奈→忌炎强于散华→忌炎，因此散华收尾（P0 的固定副C→主C顺序不再强制）
  eq(phase + ': Jiyan order follows the strongest outro chain',
    steps.filter(s => s.type === 'switch').map(s => s.to), ['verina', 'jiyan', 'sanhua']);
  check(phase + ': Jiyan hands off to Sanhua', next?.type === 'switch' && next.to === 'sanhua');
  const last = jiyanTail[phase].at(-1);
  check(phase + ': Sanhua closes the loop and wraps back to Verina', last?.charId === 'sanhua' &&
    jiyanTail.loopSteps.find(s => s.type === 'switch')?.to === 'verina');
  const sim = Sim.simulate(steps, jiyanTeam);
  check(phase + ': Jiyan team <=30 seconds', sim.totalTime > 0 && sim.totalTime <= 30);
  const ult = sim.snapshots[entry + 2];
  const end = sim.snapshots[entry + expectedJiyan.length];
  if (entry >= 0 && ult && end) console.log(phase, 'Jiyan sample', {
    total: sim.totalTime, variationFull: sim.snapshots[entry].variationFull,
    ultStartToLastHit: end.end - ult.start, ultEndToLastHit: end.end - ult.end
  });
}


const yinlinTeam = ['verina', 'yinlin', 'jiyan'];
const yinlinAxis = R.generateRotation(yinlinTeam);
const expectedYinlin = ['resonance', 'ultimate', 'resonance', 'normal', 'normal', 'normal', 'heavy', 'echo'];
// 历史已录入角色不得移除；新增角色允许扩大名单（数量从数据动态读取）
const reviewedCharacters = ['augusta', 'brant', 'camellya', 'cantarella', 'carlotta', 'cartethyia', 'changli', 'chisa', 'ciaccona', 'encore', 'galbrena', 'iuno', 'jinhsi', 'jiyan', 'lupa', 'phoebe', 'phrolova', 'qiuyuan', 'roccia', 'sanhua', 'shorekeeper', 'verina', 'xiangliyao', 'yangyang', 'yinlin', 'zani', 'zhezhi'];
const operationIds = vm.runInContext('Object.keys(CharacterOperations).sort()', sandbox);
check('历史已录入角色全部保留且允许新增',
  reviewedCharacters.every(id => operationIds.includes(id)) && operationIds.length >= reviewedCharacters.length,
  '缺少 ' + reviewedCharacters.filter(id => !operationIds.includes(id)).join(',') +
  '；当前 ' + operationIds.length + ' 位');
const yinlinIcon = vm.runInContext("resolveSkillIcon('yinlin', 'heavy')", sandbox);
eq('Yinlin heavy uses the normal character icon', yinlinIcon, 'assets/skills/yinlin/normal.png');
check('Yinlin normal icon asset exists', fs.existsSync(path.join(ROOT, yinlinIcon)));
for (const phase of ['startupSteps', 'loopSteps']) {
  const steps = yinlinAxis[phase];
  const entry = steps.findIndex(s => s.type === 'switch' && s.to === 'yinlin');
  const actions = steps.slice(entry + 1, entry + 1 + expectedYinlin.length);
  check(phase + ': Yinlin conditional intro', entry >= 0 &&
    steps[entry].hint === '变奏入场（需协奏就绪）');
  eq(phase + ': Yinlin exact uninterrupted actions',
    actions.map(s => s.type === 'skill' && s.charId === 'yinlin' && s.action), expectedYinlin);
  check(phase + ': Yinlin keeps action hints and no invented variants',
    actions[2]?.hint === '二段技能' && actions[6]?.hint === '强化重击' &&
    actions.every(s => !s.variant));
  check(phase + ': Yinlin has no extra actions',
    skills(steps, 'yinlin').length === expectedYinlin.length);
  const sim = Sim.simulate(steps, yinlinTeam);
  check(phase + ': Yinlin team <=30 seconds', sim.totalTime > 0 && sim.totalTime <= 30);
  if (entry >= 0) console.log(phase, 'Yinlin sample', {
    total: sim.totalTime, variationFull: sim.snapshots[entry].variationFull
  });
}

const jinhsiTeam = ['verina', 'jinhsi', 'yinlin'];
const jinhsiAxis = R.generateRotation(jinhsiTeam);
const jinhsiAttacks = ['resonance', ...Array(4).fill('normal')];
for (const phase of ['startupSteps', 'loopSteps']) {
  const steps = jinhsiAxis[phase];
  const switchOrder = steps.filter(s => s.type === 'switch');
  eq(phase + ': Jinhsi alternating order', switchOrder.map(s => s.to),
    ['verina', 'jinhsi', 'yinlin', 'jinhsi']);
  const visits = switchOrder.filter(s => s.to === 'jinhsi');
  check(phase + ': both Jinhsi entries mark conditional intro',
    visits.every(s => s.hint === '变奏入场（需协奏就绪）'));
  const [first, second] = visits.map(s => steps.indexOf(s));
  const firstMoves = steps.slice(first + 1, steps.indexOf(switchOrder[2]));
  const secondMoves = steps.slice(second + 1);
  eq(phase + ': Jinhsi opening visit actions', firstMoves.map(s => s.action),
    ['ultimate', ...jinhsiAttacks, 'echo', 'resonance']);
  eq(phase + ': Jinhsi second visit actions', secondMoves.map(s => s.action),
    [...jinhsiAttacks, 'resonance']);
  check(phase + ': conditional ultimate and enhanced skill labels retained',
    firstMoves[0].hint.includes('能量就绪') &&
    [firstMoves.at(-1), secondMoves.at(-1)].every(s => s.hint.includes('强化技能')));
  for (const visit of [firstMoves, secondMoves]) {
    const skillVariants = visit.filter(s => s.action === 'resonance').map(s => s.variant);
    eq(phase + ': Jinhsi verified skill variant order', skillVariants,
      ['enhanced-resonance1', 'enhanced-resonance3']);
    for (const variant of skillVariants) {
      const icon = vm.runInContext('resolveSkillIcon("jinhsi", "resonance", ' +
        JSON.stringify(variant) + ')', sandbox);
      check(phase + ': Jinhsi rendered icon ' + variant,
        icon === 'assets/skills/jinhsi/' + variant + '.png' && fs.existsSync(path.join(ROOT, icon)));
    }
  }
  const sim = Sim.simulate(steps, jinhsiTeam);
  check(phase + ': Jinhsi team <=30 seconds', sim.totalTime > 0 && sim.totalTime <= 30);
  console.log(phase, 'Jinhsi sample', {
    total: sim.totalTime, variationFull: [first, second].map(i => sim.snapshots[i].variationFull)
  });
}
const repeatedBuddy = R.generateRotation(['verina', 'jinhsi']);
check('Two-person Jinhsi blocks repeated Verina liberation',
  repeatedBuddy.error?.includes('冷却') && !repeatedBuddy.startupSteps.length && !repeatedBuddy.loopSteps.length);
check('Solo Jinhsi uses the ordinary non-intro fallback', ['startupSteps', 'loopSteps'].every(phase =>
  !R.generateRotation(['jinhsi'])[phase].some(s => s.hint?.includes('协奏就绪'))));
const savedSections = vm.runInContext('CharacterOperations.jinhsi.sequences', sandbox);
try {
  const normals = savedSections[0].visits[0].groups.find(group => group.repeat === 4);
  normals.repeat = 80;
  const curtailed = R.generateRotation(jinhsiTeam);
  check('Over budget omits Jinhsi optional ultimate before core actions', !curtailed.error &&
    skills(curtailed.startupSteps, 'jinhsi').filter(s => s.action === 'normal').length === 84 &&
    !skills(curtailed.startupSteps, 'jinhsi').some(s => s.action === 'ultimate') &&
    Sim.simulate(curtailed.startupSteps, jinhsiTeam).totalTime <= 30);
  normals.repeat = 200;
  const blocked = R.generateRotation(jinhsiTeam);
  check('Core over budget explicitly blocks editor replacement', !!blocked.error &&
    !blocked.startupSteps.length && !blocked.loopSteps.length);
} finally {
  savedSections[0].visits[0].groups.find(group => group.actions[0].raw === '4A').repeat = 4;
}


const changliTeam = ['verina', 'changli', 'sanhua'];
const changliAxis = R.generateRotation(changliTeam);
const changliMoves = {
  startupSteps: [['resonance', 'normal'],
    ['normal', 'resonance', 'echo', 'normal', 'resonance', 'normal', 'heavy', 'ultimate', 'heavy']],
  loopSteps: [['normal', 'resonance', 'normal'],
    ['normal', 'resonance', 'echo', 'normal', 'heavy', 'ultimate', 'heavy']]
};
for (const phase of Object.keys(changliMoves)) {
  const steps = changliAxis[phase];
  const switches = steps.filter(s => s.type === 'switch');
  // C 的延奏评分让散华先出场（长离→散华延奏优于长离→维里奈），维里奈收尾
  eq(phase + ': Changli leads and switches to each teammate', switches.map(s => s.to),
    ['changli', 'sanhua', 'changli', 'verina']);
  const entry = [switches[0], switches[2]].map(s => steps.indexOf(s));
  eq(phase + ': Changli exact visits and immediate handoff',
    entry.map((i, visit) => steps.slice(i + 1, steps.indexOf(switches[visit * 2 + 1]))
      .map(s => s.type === 'skill' && s.charId === 'changli' && !s.variant && s.action)),
    changliMoves[phase]);
  eq(phase + ': Changli conditional intros',
    entry.map(i => steps[i].hint || ''), [
      phase === 'startupSteps' ? '' : '变奏入场（需协奏就绪）', '变奏入场（需协奏就绪）'
    ]);
  const timing = Sim.simulate(steps, changliTeam);
  check(phase + ': Changli team <=30 seconds', timing.totalTime > 0 && timing.totalTime <= 30);
  console.log(phase, 'Changli sample', {
    total: timing.totalTime, variationFull: entry.map(i => timing.snapshots[i].variationFull)
  });
}
for (const phase of Object.keys(changliMoves)) {
  const repeated = R.generateRotation(['changli', 'verina']);
  check(phase + ': repeated teammate cooldown cannot overwrite axis', repeated.error?.includes('冷却') && !repeated[phase].length);
  const duo = R.generateRotation(['jinhsi', 'changli']);
  eq(phase + ': Two multi-visit characters can alternate in a duo',
    duo[phase].filter(s => s.type === 'switch').map(s => s.to),
    ['changli', 'jinhsi', 'changli', 'jinhsi']);
  eq(phase + ': Alternating duo preserves both complete templates',
    ['changli', 'jinhsi'].map(id => skills(duo[phase], id).length),
    [changliMoves[phase].flat().length, 14]);
  check(phase + ': Solo Changli does not assume intro readiness',
    !R.generateRotation(['changli'])[phase].some(s => s.hint?.includes('协奏就绪')));
}
for (const id of ['verina', 'shorekeeper', 'encore']) {
  const team = ['jinhsi', id, 'changli'];
  const combined = R.generateRotation(team);
  for (const phase of Object.keys(changliMoves)) {
    const steps = combined[phase];
    eq(phase + ': Combined multi-visit order with ' + id, steps.filter(s => s.type === 'switch').map(s => s.to),
      ['changli', 'jinhsi', id, 'changli', 'jinhsi']);
    eq(phase + ': Combined Changli core unchanged with ' + id,
      skills(steps, 'changli').map(s => s.action), changliMoves[phase].flat());
    const jMoves = skills(steps, 'jinhsi').map(s => s.action);
    const expected = [...jinhsiAttacks, 'echo', 'resonance', ...jinhsiAttacks, 'resonance'];
    eq(phase + ': Combined Jinhsi core unchanged with ' + id, jMoves.filter(a => a !== 'ultimate'), expected);
    check(phase + ': Combined optional ultimate only at first Jinhsi visit',
      !jMoves.includes('ultimate') || jMoves[0] === 'ultimate' && jMoves.filter(a => a === 'ultimate').length === 1);
    check(phase + ': Combined third character has actions', skills(steps, id).length > 0);
    check(phase + ': Combined team within 30 seconds', Sim.simulate(steps, team).totalTime <= 30);
  }
}
const combinedEncore = R.generateRotation(['jinhsi', 'encore', 'changli']);
check('Combined Encore startup shortens intervals and retains Jinhsi optional ultimate',
  skills(combinedEncore.startupSteps, 'jinhsi').some(s => s.action === 'ultimate') &&
  skills(combinedEncore.startupSteps, 'encore').length === 16);
const changliOpening = vm.runInContext('CharacterOperations.changli.sequences[0].visits[0].groups[0]', sandbox);
const openingRepeat = changliOpening.repeat;
try {
  changliOpening.repeat = 200;
  const blocked = R.generateRotation(changliTeam);
  check('Changli core over budget preserves the editor axis',
    blocked.error?.includes('30秒') && !blocked.startupSteps.length && !blocked.loopSteps.length);
  const combinedBlocked = R.generateRotation(['jinhsi', 'verina', 'changli']);
  check('Combined core over budget preserves the editor axis', combinedBlocked.error?.includes('30秒') &&
    !combinedBlocked.startupSteps.length && !combinedBlocked.loopSteps.length);
} finally {
  changliOpening.repeat = openingRepeat;
}


const yaoTeam = ['verina', 'yinlin', 'xiangliyao'];
const yaoRotation = R.generateRotation(yaoTeam);
const yaoMoves = ['heavy', 'resonance', 'ultimate', 'resonance', 'normal',
  'enhanced-resonance2', 'normal', 'normal', 'normal', 'enhanced-resonance2',
  'resonance', 'normal', 'enhanced-resonance2'];
for (const phase of ['startupSteps', 'loopSteps']) {
  const steps = yaoRotation[phase];
  const moves = skills(steps, 'xiangliyao');
  eq(phase + ': Xiangli Yao exact sequence', moves.map(s => s.variant || s.action), yaoMoves);
  check(phase + ': All six skills use their confirmed icon assets', moves.filter(s => s.action === 'resonance')
    .every(s => {
      const icon = vm.runInContext('resolveSkillIcon("xiangliyao", "resonance", ' +
        JSON.stringify(s.variant || null) + ')', sandbox);
      return icon === 'assets/skills/xiangliyao/' + (s.variant || 'resonance') + '.png' &&
        fs.existsSync(path.join(ROOT, icon));
    }));
  const entry = steps.findIndex(s => s.type === 'switch' && s.to === 'xiangliyao');
  check(phase + ': Xiangli Yao intro conditional; no extra switch', entry >= 0 &&
    steps[entry].hint?.includes('协奏就绪') &&
    steps.filter(s => s.type === 'switch' && s.to === 'xiangliyao').length === 1);
  check(phase + ': Solo Xiangli Yao uses fallback',
    !R.generateRotation(['xiangliyao'])[phase].some(s => s.variant === 'enhanced-resonance2' ||
      s.hint?.includes('协奏就绪')));
  const sim = Sim.simulate(steps, yaoTeam);
  check(phase + ': Xiangli Yao team within 30 seconds', sim.totalTime <= 30);
  const ultimate = steps.indexOf(moves.find(s => s.action === 'ultimate'));
  const last = steps.indexOf(moves.at(-1));
  console.log(phase + ': Xiangli Yao sample', {
    total: sim.totalTime, variationFull: sim.snapshots[entry].variationFull,
    fromUltimate: sim.snapshots[last].end - sim.snapshots[ultimate].start
  });
}
const zhezhiMoves = {
  startupSteps: [['ultimate', 'normal', 'normal', 'normal'],
    ['resonance', 'normal', ...Array(3).fill('enhanced-resonance')]],
  loopSteps: [['ultimate'], ['resonance', 'normal', ...Array(3).fill('enhanced-resonance')]]
};
const zhezhiTeam = ['feixue', 'zhezhi', 'verina'];
const zhezhiRotation = R.generateRotation(zhezhiTeam);
const zhezhiIcon = vm.runInContext("resolveSkillIcon('zhezhi','resonance','enhanced-resonance')", sandbox);
eq('Zhezhi enhanced icon', zhezhiIcon, 'assets/skills/zhezhi/enhanced-resonance.png');
check('Zhezhi enhanced icon file exists', fs.existsSync(path.join(ROOT, zhezhiIcon)));
for (const phase of Object.keys(zhezhiMoves)) {
  const steps = zhezhiRotation[phase];
  const switches = steps.filter(s => s.type === 'switch');
  eq(phase + ': Zhezhi opens and hands off to a confirmed main', switches.map(s => s.to),
    ['zhezhi', 'verina', 'zhezhi', 'feixue']);
  const entries = [switches[0], switches[2]].map(s => steps.indexOf(s));
  eq(phase + ': Zhezhi exact moves across both visits', entries.map((i, visit) =>
    steps.slice(i + 1, steps.indexOf(switches[visit * 2 + 1]))
      .map(s => s.type === 'skill' && s.charId === 'zhezhi' && (s.variant || s.action))), zhezhiMoves[phase]);
  eq(phase + ': Zhezhi intro conditions', entries.map(i => Boolean(steps[i].hint?.includes('协奏就绪'))),
    [phase === 'loopSteps', true]);
  const sim = Sim.simulate(steps, zhezhiTeam);
  check(phase + ': Zhezhi team within 30 seconds', sim.totalTime > 0 && sim.totalTime <= 30);
  console.log(phase + ': Zhezhi sample', {
    total: sim.totalTime, variationFull: entries.map(i => sim.snapshots[i].variationFull)
  });
  const noMain = R.generateRotation(['zhezhi', 'verina', 'sanhua'])[phase];
  check(phase + ': A sub-output is not mislabeled as main',
    noMain.filter(s => s.type === 'switch').at(-1).hint?.includes('主C未确认'));
  const duo = R.generateRotation(['zhezhi','carlotta'])[phase];
  eq(phase + ': Zhezhi duo reuses the only teammate', duo.filter(s => s.type === 'switch').map(s => s.to),
    ['zhezhi','carlotta','zhezhi','carlotta']);
  check(phase + ': Solo Zhezhi does not assume intro readiness',
    !R.generateRotation(['zhezhi'])[phase].some(s => s.hint?.includes('协奏就绪')));
  const team = ['jinhsi','zhezhi','verina'];
  const mixed = R.generateRotation(team)[phase];
  eq(phase + ': Both paired templates keep two visits and the third teammate',
    mixed.filter(s => s.type === 'switch').map(s => s.to), ['zhezhi','jinhsi','verina','zhezhi','jinhsi']);
  eq(phase + ': Paired Zhezhi core unchanged', skills(mixed,'zhezhi').map(s => s.variant || s.action),
    zhezhiMoves[phase].flat());
  const twoMain = R.generateRotation(['jinhsi','zhezhi','feixue'])[phase];
  eq(phase + ': Paired main still gets the handoff in a two-main team',
    twoMain.filter(s => s.type === 'switch').map(s => s.to), ['zhezhi','jinhsi','feixue','zhezhi','jinhsi']);
  const mixedSim = Sim.simulate(mixed, team);
  check(phase + ': Paired Zhezhi within 30 seconds', mixedSim.totalTime > 0 && mixedSim.totalTime <= 30);
  console.log(phase + ': Zhezhi/Jinhsi sample', mixedSim.totalTime);
}
for (const team of [['zhezhi','changli','verina'], ['zhezhi','changli','jinhsi']]) {
  const conflict = R.generateRotation(team);
  check('Conflicting fixed openings cannot overwrite the axis', conflict.error?.includes('顺序') &&
    !conflict.startupSteps.length && !conflict.loopSteps.length);
}
const zhezhiOpening = vm.runInContext('CharacterOperations.zhezhi.sequences[0].visits[0].groups[0]', sandbox);
const originalZhezhiRepeat = zhezhiOpening.repeat;
try {
  zhezhiOpening.repeat = 200;
  const blocked = R.generateRotation(zhezhiTeam);
  check('Over-budget Zhezhi core cannot overwrite the axis', blocked.error?.includes('30秒') &&
    !blocked.startupSteps.length && !blocked.loopSteps.length);
} finally {
  zhezhiOpening.repeat = originalZhezhiRepeat;
}


const shoreMoves = ['normal','normal','normal','resonance','normal','heavy','ultimate',
  'normal','normal','normal','echo'];
const shoreIcon = vm.runInContext("resolveSkillIcon('shorekeeper','heavy')", sandbox);
eq('Shorekeeper heavy uses a real normal icon', shoreIcon, 'assets/skills/shorekeeper/normal.png');
check('Shorekeeper icon exists', fs.existsSync(path.join(ROOT, shoreIcon)));
for (const phase of ['startupSteps','loopSteps']) {
  for (const [team, order, next] of [
    // 评分改为 C 的延奏优先后的实际顺序；next 为守岸人声骸之后接上的角色
    [['shorekeeper','sanhua','jiyan'], ['shorekeeper','jiyan','sanhua'], 'jiyan'],
    [['yangyang','shorekeeper','encore'], ['yangyang','shorekeeper','encore'], 'encore'],
    [['changli','yangyang','shorekeeper'], ['changli','shorekeeper','changli','yangyang'], 'changli'],
    [['changli','jinhsi','shorekeeper'], ['changli','jinhsi','shorekeeper','changli','jinhsi'], 'changli'],
    [['shorekeeper'], [], null]
  ]) {
    const steps = R.generateRotation(team)[phase];
    const label = phase + ' / ' + team.join('+');
    eq(label + ': switch order', steps.filter(s => s.type === 'switch').map(s => s.to), order);
    const moves = skills(steps,'shorekeeper');
    eq(label + ': exact Shorekeeper actions', moves.map(s => s.action), shoreMoves);
    check(label + ': no intro or variants; concerto hint on final 3A only',
      !steps.find(s => s.type === 'switch' && s.to === 'shorekeeper')?.hint &&
      moves.every((s,i) => !s.variant && Boolean(s.hint?.includes('需确认实际就绪')) === (i >= 7 && i <= 9)));
    const exit = steps.indexOf(moves.at(-1)) + 1;
    check(label + ': echo hands off or ends the segment', next ?
      steps[exit]?.type === 'switch' && steps[exit].to === next : steps[exit] === undefined);
    const sim = Sim.simulate(steps,team);
    check(label + ': segment within 30 seconds', sim.totalTime > 0 && sim.totalTime <= 30);
  }
}
const reviewedConflict = R.generateRotation(['encore','yinlin','xiangliyao']);
check('30.7s reviewed core fits using shorter intervals', compacted(['encore','yinlin','xiangliyao'], reviewedConflict));

const camellyaMoves = [
  ['resonance','normal','normal','normal'],
  ['resonance','ultimate','normal','normal','normal','resonance','resonance',
    'normal','normal','normal','normal','normal','resonance','echo']
];
const camellyaIcon = vm.runInContext("resolveSkillIcon('camellya','resonance','enhanced-resonance1')", sandbox);
const camellyaBaseIcon = vm.runInContext("resolveSkillIcon('camellya','resonance')", sandbox);
eq('Camellya Ephemeral icon', camellyaIcon, 'assets/skills/camellya/enhanced-resonance1.png');
eq('Camellya ordinary skill icon', camellyaBaseIcon, 'assets/skills/camellya/resonance.png');
check('Both Camellya skill assets exist', [camellyaIcon,camellyaBaseIcon].every(icon => fs.existsSync(path.join(ROOT,icon))));
for (const [team, order] of [
  [['shorekeeper','sanhua','camellya'], ['shorekeeper','camellya','sanhua','camellya']],
  [['shorekeeper','jinhsi','camellya'], ['shorekeeper','jinhsi','camellya','jinhsi','camellya']],
  [['changli','sanhua','camellya'], ['changli','camellya','sanhua','changli','camellya']],
  [['zhezhi','camellya'], ['zhezhi','camellya','zhezhi','camellya']]
]) {
  const result = R.generateRotation(team);
  for (const phase of ['startupSteps','loopSteps']) {
    const steps = result[phase], label = phase + ' / ' + team.join('+');
    eq(label + ': order', steps.filter(s => s.type === 'switch').map(s => s.to), order);
    const entries = steps.flatMap((s,i) => s.type === 'switch' && s.to === 'camellya' ? [i] : []);
    const visits = entries.map(i => steps.slice(i + 1).slice(0,
      steps.slice(i + 1).findIndex(s => s.type === 'switch') < 0 ? undefined :
      steps.slice(i + 1).findIndex(s => s.type === 'switch')));
    eq(label + ': exact Camellya moves grouping 3/3/5', visits.map(v => v.map(s => s.action)), camellyaMoves);
    check(label + ': both entries conditional, one Ephemeral variant, remaining skills standard',
      entries.every(i => steps[i].hint?.includes('需协奏就绪')) &&
      visits.flat().every((s,i) => i === 9 ? s.variant === 'enhanced-resonance1' && s.hint === '一日花' : !s.variant));
    const duration = Sim.simulate(steps,team).totalTime;
    check(label + ': within 30s', duration > 0 && duration <= 30);
    if (team.includes('jinhsi')) {
      check(label + ': both Jinhsi visits and Shorekeeper core kept; optional liberation retained',
        skills(steps,'jinhsi').filter(s => s.action === 'normal').length === 8 &&
        skills(steps,'jinhsi').filter(s => s.action === 'echo').length === 1 &&
        skills(steps,'jinhsi').some(s => s.action === 'ultimate') &&
        skills(steps,'shorekeeper').length === 11);
    }
  }
}
const incompatible = R.generateRotation(['jinhsi','camellya']);
check('Incompatible visits preserve prior axis', incompatible.error?.includes('固定换人顺序') &&
  !incompatible.startupSteps.length && !incompatible.loopSteps.length);
for (const ids of [['jinhsi','camellya','encore'], ['zhezhi','camellya','verina']]) {
  check(ids.join('+') + ': compact intervals preserve both visits', compacted(ids));
}

section('Carlotta two visits, alternate input, and Zhezhi handoff');
const carlottaActions = [
  ['resonance', null], ['resonance', 'resonance2'],
  ['resonance', null], ['resonance', 'resonance2'], ['heavy', null], ['ultimate', null],
  ...Array.from({length: 4}, () => ['normal', 'ultimate-normal']),
  ['ultimate', 'ultimate2']
];
const carlottaPair = ['verina', 'carlotta', 'sanhua'];
const phaseKeys = ['startupSteps', 'loopSteps'];
for (const [members, order] of [
  [carlottaPair, ['carlotta','verina','carlotta','sanhua']],
  [['carlotta','zhezhi'], ['zhezhi','carlotta','zhezhi','carlotta']],
  [['carlotta','zhezhi','baizhi'], ['zhezhi','carlotta','baizhi','zhezhi','carlotta']],
  [['carlotta','zhezhi','buling'], ['zhezhi','carlotta','buling','zhezhi','carlotta']]
]) {
  const result = R.generateRotation(members);
  for (const phase of phaseKeys) {
    const steps = result[phase];
    const label = members.join('+') + ' ' + phase;
    eq(label + ': exact handoff order', steps.filter(s => s.type === 'switch').map(s => s.to), order);
    eq(label + ': exact skills including two-pass E and four A + liberation finisher',
      skills(steps, 'carlotta').map(s => [s.action, s.variant || null]), carlottaActions);
    const entries = steps.filter(s => s.type === 'switch' && s.to === 'carlotta');
    check(label + ': first plain switch, then conditional intro', entries.length === 2 &&
      !entries[0].hint && entries[1].hint?.includes('需协奏就绪'));
    const finisher = skills(steps, 'carlotta').at(-1);
    check(label + ': fifth click uses left mouse button directly', finisher?.input === 'Mouse0' &&
      finisher?.hint?.includes('第5次平A'));
    check(label + ': satisfies phase time cap', Sim.simulate(steps, members).totalTime <= 30);
  }
}
const axisFile = vm.runInContext('AxisFile', sandbox);
const desktopAxis = require('../../desktop/axis-runtime');
const carlottaResult = R.generateRotation(carlottaPair);
const uploadedAxis = axisFile.parse(axisFile.serialize(axisFile.create({team: carlottaPair, ...carlottaResult})));
check('Carlotta v4 export/import succeeds', uploadedAxis.ok);
for (const phase of phaseKeys) {
  const moves = skills(uploadedAxis.axis?.[phase] || [], 'carlotta');
  const finisher = moves.find(s => s.variant === 'ultimate2');
  check(phase + ': v4 round trip preserves R for liberation and LMB for the finisher',
    moves.find(s => s.action === 'ultimate' && !s.variant)?.input === 'KeyR' &&
    finisher?.action === 'ultimate' && finisher?.input === 'Mouse0' &&
    finisher?.hint?.includes('第5次平A') && axisFile.formatInputLabel(finisher.input) === 'LMB');
  const runtimeStep = desktopAxis.normalizeStep(finisher, carlottaPair, desktopAxis.DEFAULT_KEYMAP);
  const expectedInputs = desktopAxis.expectedInputs(runtimeStep);
  check(phase + ': desktop playback expects Mouse0 and does not accept KeyR for liberation 2',
    runtimeStep?.variant === 'ultimate2' && desktopAxis.matchesInput(expectedInputs, {code:'Mouse0'}) &&
    !desktopAxis.matchesInput(expectedInputs, {code:'KeyR'}));
}
for (const [action, variant, asset] of [
  ['resonance', '', 'resonance'], ['resonance', 'resonance2', 'resonance2'],
  ['normal', 'ultimate-normal', 'ultimate-normal'], ['ultimate', 'ultimate2', 'ultimate2']
]) {
  const icon = vm.runInContext('resolveSkillIcon(...' + JSON.stringify(['carlotta',action,variant]) + ')', sandbox);
  check('Carlotta ' + asset + ' icon resolves to its supplied asset',
    icon === 'assets/skills/carlotta/' + asset + '.png' && fs.existsSync(path.join(ROOT, icon)));
}


section('Roccia reviewed attacks and immediate main-output handoff');
const rocciaMoves = [
  ['normal', null], ['ultimate', null], ['resonance', null],
  ...Array.from({length: 3}, () => ['normal', 'jump-attack-normal']), ['echo', null]
];
const rocciaPlain = ['jiyan','shorekeeper','roccia'];
for (const [members, order] of [
  [rocciaPlain, ['shorekeeper','roccia','jiyan']],
  [['shorekeeper','roccia','camellya'], ['shorekeeper','camellya','roccia','camellya']],
  [['shorekeeper','carlotta','roccia'], ['carlotta','roccia','carlotta','shorekeeper']],
  [['jinhsi','changli','roccia'], ['changli','jinhsi','roccia','changli','jinhsi']],
  [['roccia','sanhua'], ['roccia','sanhua']]
]) {
  const result = R.generateRotation(members);
  for (const phase of phaseKeys) {
    const steps = result[phase], label = members.join('+') + ' ' + phase;
    eq(label + ': hands off without altering other visits', steps.filter(s => s.type === 'switch').map(s => s.to), order);
    const moves = skills(steps, 'roccia');
    eq(label + ': exact 4 A, no separate jump or added actions',
      moves.map(s => [s.action, s.variant || null]), rocciaMoves);
    const entry = steps.find(s => s.type === 'switch' && s.to === 'roccia');
    const next = steps[steps.indexOf(moves.at(-1)) + 1];
    const roles = next?.to && vm.runInContext('getChar(' + JSON.stringify(next.to) + ').roles', sandbox);
    check(label + ': conditional intro and immediate main C or honest fallback',
      entry?.hint?.includes('需协奏就绪') && next?.type === 'switch' &&
      (members.includes('shorekeeper') || members.includes('changli') ?
        roles?.includes('main') : next.hint?.includes('主C未确认')));
    check(label + ': within 30s', Sim.simulate(steps,members).totalTime <= 30);
  }
}
const rocciaAxis = axisFile.parse(axisFile.serialize(axisFile.create({
  team: rocciaPlain, ...R.generateRotation(rocciaPlain)
})));
check('Roccia normal attack inputs survive axis round trip', rocciaAxis.ok &&
  phaseKeys.every(phase => {
    const actions = skills(rocciaAxis.axis[phase], 'roccia').filter(s => s.action === 'normal');
    return actions.length === 4 && actions.every(s => s.input === 'Mouse0' &&
      desktopAxis.matchesInput(desktopAxis.expectedInputs(
        desktopAxis.normalizeStep(s, rocciaPlain,desktopAxis.DEFAULT_KEYMAP)
      ), {code:'Mouse0'}));
  }));
for (const [variant, key] of [['','normal'],['jump-attack-normal','jump-attack-normal']]) {
  const icon = vm.runInContext('resolveSkillIcon(...' + JSON.stringify(['roccia','normal',variant]) + ')', sandbox);
  check('Roccia '+key+' resolves to supplied PNG', icon === 'assets/skills/roccia/'+key+'.png' &&
    fs.existsSync(path.join(ROOT,icon)));
}
const rocciaOver = R.generateRotation(['zhezhi','carlotta','roccia']);
check('Roccia / Zhezhi / Carlotta fits without losing core moves',
  compacted(['zhezhi','carlotta','roccia'], rocciaOver) && skills(rocciaOver.loopSteps, 'roccia').length === rocciaMoves.length);

section('Phoebe support-form double visit');
const phoebeMoves = ['resonance','ultimate','resonance','normal','normal','normal',
  'heavy','normal','normal','normal','heavy','echo'];
for (const [members, order] of [
  [['phoebe','shorekeeper','jiyan'], ['phoebe','shorekeeper','phoebe','jiyan']],
  [['phoebe','shorekeeper','jinhsi'], ['phoebe','jinhsi','shorekeeper','phoebe','jinhsi']],
  [['phoebe','shorekeeper','camellya'], ['phoebe','camellya','shorekeeper','phoebe','camellya']],
  [['phoebe','verina','carlotta'], ['phoebe','carlotta','verina','phoebe','carlotta']],
  [['phoebe','carlotta'], ['phoebe','carlotta','phoebe','carlotta']],
  [['phoebe','sanhua','verina'], ['phoebe','sanhua','phoebe','verina']]
]) {
  const axis = R.generateRotation(members);
  for (const phase of phaseKeys) {
    const steps = axis[phase], moves = skills(steps, 'phoebe'), label = members.join('/')+' '+phase;
    eq(label+' handoff order', steps.filter(s => s.type === 'switch').map(s => s.to), order);
    eq(label+' reviewed inputs', moves.map(s => s.action), phoebeMoves);
    check(label+' ordinary entries and shared basic skill icon',
      steps.filter(s => s.type === 'switch' && s.to === 'phoebe').every(s => !s.hint?.includes('变奏')) &&
      moves.filter(s => s.action === 'resonance').every(s => !s.variant));
    check(label+' first hold is advisory only', moves[0]?.input === 'KeyE' &&
      moves[0].hint === '长按技能（辅助形态）' && moves[0].holdMs === undefined && !moves[2]?.hint);
    const handoff = steps[steps.indexOf(moves.at(-1)) + 1];
    check(label+' verified handoff or uncertainty hint', handoff?.to === order.at(-1) &&
      (!members.includes('sanhua') || handoff.hint?.includes('主C未确认')));
    check(label+' within 30 seconds', Sim.simulate(steps,members).totalTime <= 30);
  }
}
const phoebeSolo = R.generateRotation(['phoebe']);
check('Phoebe solo uses legacy rather than an impossible double visit', !phoebeSolo.error &&
  phaseKeys.every(phase => phoebeSolo[phase].length &&
    phoebeSolo[phase].every(s => s.type !== 'switch' && !s.hint?.includes('辅助形态'))));
check('Phoebe / Zhezhi first-visit conflict preserves original axis',
  !!R.generateRotation(['phoebe','zhezhi']).error && !R.generateRotation(['phoebe','zhezhi']).startupSteps.length);
check('Phoebe / Encore / Carlotta uses compact timing', compacted(['phoebe','encore','carlotta']));
check('Phoebe cannot force a second Sanhua liberation', R.generateRotation(['phoebe','sanhua']).error?.includes('冷却'));
const phoebeTeam = ['phoebe','shorekeeper','jiyan'];
const phoebeAxis = axisFile.parse(axisFile.serialize(axisFile.create({
  team: phoebeTeam, ...R.generateRotation(phoebeTeam)
})));
check('Phoebe support first skill input and advisory hint survive v4 round trip', phoebeAxis.ok &&
  phaseKeys.every(phase => {
    const first = skills(phoebeAxis.axis[phase], 'phoebe')[0];
    return first?.input === 'KeyE' && first.hint === '长按技能（辅助形态）' && !(first.holdMs > 0) &&
      desktopAxis.matchesInput(desktopAxis.expectedInputs(
        desktopAxis.normalizeStep(first,phoebeTeam,desktopAxis.DEFAULT_KEYMAP)
      ), {code:'KeyE'});
  }));
const phoebeIcon = vm.runInContext("resolveSkillIcon('phoebe','resonance')",sandbox);
check('Both Phoebe skill steps resolve to the supplied base PNG', phoebeIcon === 'assets/skills/phoebe/resonance.png' &&
  fs.existsSync(path.join(ROOT,phoebeIcon)));


/* ---------- 布兰特：强化共鸣技能分类与两阶段手法 ---------- */

const brantIcon = vm.runInContext("resolveSkillIcon('brant','resonance','enhanced-resonance')", sandbox);
eq('Brant enhanced resonance icon uses the renamed asset', brantIcon, 'assets/skills/brant/enhanced-resonance.png');
check('Brant PNG exists without a duplicate under the old name', fs.existsSync(path.join(ROOT, brantIcon)) &&
  !fs.existsSync(path.join(ROOT, 'assets/skills/brant/enhanced-heavy.png')));
eq('Brant canonical menu only contains resonance variants', vm.runInContext(
  "getCharacterExtraIcons('brant').map(x => [x.key, x.action])", sandbox),
  [['resonance2', 'resonance'], ['enhanced-resonance', 'resonance']]);
eq('Brant legacy variant resolves to the canonical E skill', vm.runInContext(
  "getExtraSkillIcon('brant','enhanced-heavy').key", sandbox), 'enhanced-resonance');

for (const members of [['shorekeeper','sanhua','brant'], ['shorekeeper','jinhsi','brant']]) {
  const generated = R.generateRotation(members);
  const times = [];
  const variation = [];
  for (const phase of phaseKeys) {
    const steps = generated[phase];
    const moves = skills(steps, 'brant');
    const label = members.join('/')+' '+phase;
    const entry = steps.findIndex(s => s.type === 'switch' && s.to === 'brant');
    eq(label+' exact action order (1A + heavy + 3A)', moves.map(s => s.action),
      ['ultimate','normal','heavy','normal','normal','normal','resonance']);
    check(label+' conditional intro and no invented heavy duration',
      entry >= 0 && steps[entry].hint?.includes('需协奏就绪') && !moves[2]?.holdMs);
    check(label+' final skill renders in resonance and plays on E',
      moves.at(-1)?.variant === 'enhanced-resonance' && moves.at(-1)?.input === 'KeyE' &&
      desktopAxis.matchesInput(desktopAxis.expectedInputs(
        desktopAxis.normalizeStep(moves.at(-1), members, desktopAxis.DEFAULT_KEYMAP)
      ), {code:'KeyE'}));
    const simulation = Sim.simulate(steps, members);
    times.push(simulation.totalTime);
    variation.push(simulation.snapshots[entry]?.variationFull);
    check(label+' within 30 seconds', simulation.totalTime <= 30);
  }
  console.log('Brant sample', members.join('/'), times, 'variationFull', variation);
}

section('Cantarella reviewed exits and skill variants');
const cantarellaMoves = ['resonance','ultimate','echo','heavy','resonance','normal','normal','normal','resonance','normal','normal'];
for (const members of [['cantarella','sanhua','jiyan'], ['cantarella','roccia','camellya']]) {
  const axis = R.generateRotation(members);
  check(members.join('/')+' generates without losing core moves', !axis.error);
  if (axis.error) {
    console.log('Cantarella sample', members.join('/'), axis.error);
    continue;
  }
  const totals = [], concerto = [];
  for (const phase of phaseKeys) {
    const steps = axis[phase], moves = skills(steps,'cantarella');
    const label = members.join('/')+' '+phase;
    eq(label+' exact input sequence', moves.map(s => s.action), cantarellaMoves);
    eq(label+' three distinct resonance icons', moves.filter(s => s.action === 'resonance')
      .map(s => s.variant || null), [null,'resonance2','enhanced-resonance']);
    const entry = steps.findIndex(s => s.type === 'switch' && s.to === 'cantarella');
    const exit = steps.indexOf(moves.at(-1)) + 1;
    check(label+' entry and post-concerto switch retain both hints',
      steps[entry]?.hint?.includes('变奏') && moves.at(-1)?.hint === '协奏满后切人（实际需确认）' &&
      steps[exit]?.type === 'switch' && steps[exit].to !== 'cantarella' &&
      steps[exit].hint?.includes('协奏满后切人') && steps[exit].hint?.includes('变奏'));
    const simulation = Sim.simulate(steps,members);
    totals.push(simulation.totalTime);
    concerto.push([simulation.snapshots[entry]?.variationFull,simulation.snapshots[exit]?.variationFull]);
    check(label+' within 30 seconds', simulation.totalTime <= 30);
  }
  console.log('Cantarella sample', members.join('/'), totals, 'variationFull [entry,exit]', concerto);
}
for (const key of ['resonance','resonance2','enhanced-resonance']) {
  const icon = vm.runInContext('resolveSkillIcon(...' + JSON.stringify(
    ['cantarella','resonance',key === 'resonance' ? null : key]) + ')', sandbox);
  check('Cantarella '+key+' resolves to its real PNG',
    icon === 'assets/skills/cantarella/'+key+'.png' && fs.existsSync(path.join(ROOT,icon)));
}
const cantarellaTeam = ['cantarella','sanhua','jiyan'];
const cantarellaAxis = axisFile.parse(axisFile.serialize(axisFile.create({
  team: cantarellaTeam, ...R.generateRotation(cantarellaTeam)
})));
check('Cantarella exit and next entry advisory hints survive v4 round trip', cantarellaAxis.ok &&
  phaseKeys.every(phase => {
    const steps = cantarellaAxis.axis[phase], last = skills(steps, 'cantarella').at(-1);
    return last?.hint === '协奏满后切人（实际需确认）' && steps[steps.indexOf(last) + 1]?.hint?.includes('协奏满后切人');
  }));


section('Zani: each third A is a Finale and the last burst is on R');
const zaniTeam = ['zani','phoebe','shorekeeper'];
const zaniAxis = R.generateRotation(zaniTeam);
const zaniSaved = axisFile.parse(axisFile.serialize(axisFile.create({ team: zaniTeam, ...zaniAxis })));
check('Zani supported Phoebe handoff generates and round trips', !zaniAxis.error && zaniSaved.ok);
for (const phase of phaseKeys) {
  const steps = zaniAxis[phase], moves = skills(steps, 'zani');
  const entry = steps.findIndex(step => step.type === 'switch' && step.to === 'zani');
  eq(phase+' Zani exact sequence and repeated 2A + Finale variants', moves.map(({action,variant}) => [action,variant || null]), [
    ['resonance',null], ['normal',null], ['resonance','enhanced-resonance'], ['ultimate',null],
    ['normal','enhanced-normal1'], ['normal','enhanced-normal1'], ['normal','heavy-finale'],
    ['normal','enhanced-normal1'], ['normal','enhanced-normal1'], ['normal','heavy-finale'],
    ['echo',null], ['ultimate','ultimate2']
  ]);
  check(phase+' Phoebe support handoff and Zani concerto condition',
    steps[entry-1]?.action === 'echo' && steps[entry-1]?.charId === 'phoebe' &&
    steps[entry]?.hint?.includes('变奏入场') && steps[entry].hint.includes('队友协奏满后切入'));
  const simulation = Sim.simulate(steps,zaniTeam);
  check(phase+' Zani team stays within 30 seconds', !zaniAxis.error && simulation.totalTime <= 30);
  console.log('Zani sample', phase, simulation.totalTime, 'variationFull', simulation.snapshots[entry]?.variationFull);
  const restored = skills(zaniSaved.axis?.[phase] || [], 'zani');
  const keyFor = s => desktopAxis.expectedInputs(desktopAxis.normalizeStep(s, zaniTeam, desktopAxis.DEFAULT_KEYMAP));
  eq(phase+' Zani v4 preserves seven A inputs, two R inputs and the saved variants',
    restored.filter(s => s.action === 'normal' || s.action === 'ultimate').map(s => [
      s.variant || null, s.input,
      desktopAxis.matchesInput(keyFor(s), {code:s.action === 'normal' ? 'Mouse0' : 'KeyR'}),
      desktopAxis.matchesInput(keyFor(s), {code:s.action === 'normal' ? 'KeyR' : 'Mouse0'})
    ]), [
      [null,'Mouse0',true,false], [null,'KeyR',true,false],
      ['enhanced-normal1','Mouse0',true,false], ['enhanced-normal1','Mouse0',true,false], ['heavy-finale','Mouse0',true,false],
      ['enhanced-normal1','Mouse0',true,false], ['enhanced-normal1','Mouse0',true,false], ['heavy-finale','Mouse0',true,false],
      ['ultimate2','KeyR',true,false]
    ]);
  check(phase+' Zani entry hint survives v4 round trip',
    zaniSaved.axis?.[phase]?.find(s => s.type === 'switch' && s.to === 'zani')?.hint?.includes('队友协奏满后切入'));
}
for (const [action,variant] of [
  ['normal','enhanced-normal1'], ['normal','heavy-finale'],
  ['resonance','enhanced-resonance'], ['ultimate','ultimate2']
]) {
  const icon = vm.runInContext('resolveSkillIcon(...' + JSON.stringify(['zani',action,variant]) + ')',sandbox);
  check('Zani '+variant+' resolves to its real PNG',
    icon === 'assets/skills/zani/'+variant+'.png' && fs.existsSync(path.join(ROOT, icon)));
}


section('Ciaccona: ground A, Space jump, aerial A and long press');
for (const members of [['shorekeeper','jiyan','ciaccona'], ['shorekeeper','jinhsi','ciaccona']]) {
  const axis = R.generateRotation(members);
  const saved = axisFile.parse(axisFile.serialize(axisFile.create({team: members, ...axis})));
  const main = members[1];
  check('Ciaccona generates and saves with '+main, !axis.error && saved.ok);
  for (const phase of phaseKeys) {
    const steps = axis[phase], moves = skills(steps, 'ciaccona');
    eq(phase+' exact Ciaccona inputs '+main, moves.map(s => s.action), [
      'normal','normal','jump','normal','normal','normal','heavy','resonance','echo','ultimate'
    ]);
    const entry = steps.findIndex(s => s.type === 'switch' && s.to === 'ciaccona');
    const exit = steps[steps.indexOf(moves.at(-1))+1];
    check(phase+' Ciaccona entry is conditional and burst hands off to '+main,
      steps[entry]?.hint?.includes('协奏就绪') && exit?.type === 'switch' && exit.to === main);
    const restored = skills(saved.axis?.[phase] || [], 'ciaccona');
    const keyFor = s => desktopAxis.expectedInputs(desktopAxis.normalizeStep(s, members, desktopAxis.DEFAULT_KEYMAP));
    const matches = (s, code) => desktopAxis.matchesInput(keyFor(s), {code});
    check(phase+' jump and untimed long press survive v4 and desktop keys '+main,
      restored[2]?.input === 'Space' && matches(restored[2], 'Space') && !matches(restored[2], 'Mouse0') &&
      restored[6]?.input === 'Mouse0' && matches(restored[6], 'Mouse0') &&
      restored[6]?.hint?.includes('长按普攻') && !restored[6].holdMs);
    const sim = Sim.simulate(steps,members);
    check(phase+' Ciaccona team within 30 seconds '+main, sim.totalTime <= 30);
    console.log('Ciaccona sample',main,phase,sim.totalTime,'variationFull',sim.snapshots[entry]?.variationFull);
  }
}
const ciacconaNoMain = R.generateRotation(['ciaccona','shorekeeper','sanhua']);
check('Ciaccona unknown main is advisory', !ciacconaNoMain.error && phaseKeys.every(phase =>
  ciacconaNoMain[phase].some(step => step.hint?.includes('主C未确认'))));
const doubleBasicHandoff = R.generateRotation(['ciaccona','roccia','jiyan']);
check('Two immediate handoffs cannot silently share a single main visit',
  doubleBasicHandoff.error?.includes('切入主C') && phaseKeys.every(phase => !doubleBasicHandoff[phase].length));
for (const [action,key] of [['normal','normal'],['heavy','normal'],['resonance','resonance'],['echo','echo'],['ultimate','ultimate']]) {
  const icon = vm.runInContext('resolveSkillIcon(...' + JSON.stringify(['ciaccona',action]) + ')',sandbox);
  check('Ciaccona '+action+' resolves to its real PNG',
    icon === 'assets/skills/ciaccona/'+key+'.png' && fs.existsSync(path.join(ROOT,icon)));
}

section('Cartethyia: ten attacks and two distinct burst stages');
const cartethyiaTeam = ['cartethyia','ciaccona','shorekeeper'];
const cartethyiaAxis = R.generateRotation(cartethyiaTeam);
const cartethyiaSaved = axisFile.parse(axisFile.serialize(axisFile.create({team: cartethyiaTeam, ...cartethyiaAxis})));
check('Cartethyia wind team generates and round trips', !cartethyiaAxis.error && cartethyiaSaved.ok);
const cartethyiaMoves = [
  'normal','normal','normal','resonance','normal','ultimate','resonance:enhanced-resonance1',
  'normal','normal','resonance:enhanced-resonance2','normal','normal','normal','normal','ultimate:ultimate2'
];
for (const phase of phaseKeys) {
  const steps = cartethyiaAxis[phase], moves = skills(steps,'cartethyia');
  eq(phase+' Cartethyia exact actions and variants', moves.map(s => s.action+(s.variant ? ':'+s.variant : '')), cartethyiaMoves);
  const entry = steps.findIndex(s => s.type === 'switch' && s.to === 'cartethyia');
  check(phase+' Cartethyia entry after Ciaccona burst keeps concerto condition', entry > 0 &&
    steps[entry-1].charId === 'ciaccona' && steps[entry-1].action === 'ultimate' &&
    steps[entry].hint?.includes('协奏就绪'));
  const restored = skills(cartethyiaSaved.axis?.[phase] || [],'cartethyia');
  eq(phase+' Cartethyia preserves all variants on v4 round trip', restored.map(s => s.action+(s.variant ? ':'+s.variant : '')), cartethyiaMoves);
  check(phase+' Cartethyia buttons match on desktop', restored.length === 15 &&
    restored.every(s => {
      const code = {normal:'Mouse0',resonance:'KeyE',ultimate:'KeyR'}[s.action];
      const keys = desktopAxis.expectedInputs(desktopAxis.normalizeStep(s,cartethyiaTeam,desktopAxis.DEFAULT_KEYMAP));
      return s.input === code && desktopAxis.matchesInput(keys,{code}) &&
        !desktopAxis.matchesInput(keys,{code:code === 'Mouse0' ? 'KeyR' : 'Mouse0'});
    }));
  const sim = Sim.simulate(steps,cartethyiaTeam);
  check(phase+' Cartethyia example respects the 30 second limit', sim.totalTime > 0 && sim.totalTime <= 30);
  const firstBurst = sim.snapshots[steps.indexOf(moves[5])];
  const lastBurst = sim.snapshots[steps.indexOf(moves.at(-1))];
  console.log('Cartethyia sample',phase,sim.totalTime,'variationFull',sim.snapshots[entry]?.variationFull,
    'burstStartGap',Number((lastBurst.start-firstBurst.start).toFixed(1)));
}
for (const [action,variant,key] of [
  ['normal',null,'normal'],['resonance',null,'resonance'],['ultimate',null,'ultimate'],
  ['resonance','enhanced-resonance1','enhanced-resonance1'],
  ['resonance','enhanced-resonance2','enhanced-resonance2'],['ultimate','ultimate2','ultimate2']
]) {
  const icon = vm.runInContext('resolveSkillIcon(...' + JSON.stringify(['cartethyia',action,variant]) + ')',sandbox);
  check('Cartethyia '+key+' resolves to its real PNG', icon === 'assets/skills/cartethyia/'+key+'.png' &&
    fs.existsSync(path.join(ROOT,icon)));
}

section('Lupa: two skills, burst, six attacks and enhanced skill 2');
const lupaMoves = ['resonance','resonance:resonance2','ultimate',
  ...Array(6).fill('normal'),'resonance:enhanced-resonance2'];
const lupaSignature = moves => moves.map(s => s.action+(s.variant ? ':'+s.variant : ''));
for (const members of [['shorekeeper','sanhua','lupa'], ['verina','changli','lupa'], ['lupa']]) {
  const label = members.join('+');
  const axis = R.generateRotation(members);
  const saved = axisFile.parse(axisFile.serialize(axisFile.create({team:members,...axis})));
  check('Lupa generates and saves '+label, !axis.error && saved.ok);
  for (const phase of phaseKeys) {
    const steps = axis[phase], moves = skills(steps,'lupa');
    eq(phase+' Lupa exact actions '+label, lupaSignature(moves),lupaMoves);
    const entry = steps.findIndex(s => s.type === 'switch' && s.to === 'lupa');
    check(phase+' Lupa ordinary entry '+label, members.length === 1 ? entry < 0 :
      entry >= 0 && !steps[entry].hint?.includes('变奏'));
    const restored = skills(saved.axis?.[phase] || [],'lupa');
    eq(phase+' Lupa v4 variants '+label,lupaSignature(restored),lupaMoves);
    check(phase+' Lupa desktop buttons '+label, restored.length === 10 && restored.every(s => {
      const code = {normal:'Mouse0',resonance:'KeyE',ultimate:'KeyR'}[s.action];
      const keys = desktopAxis.expectedInputs(desktopAxis.normalizeStep(s,members,desktopAxis.DEFAULT_KEYMAP));
      return s.input === code && desktopAxis.matchesInput(keys,{code}) &&
        !desktopAxis.matchesInput(keys,{code:code === 'Mouse0' ? 'KeyR' : 'Mouse0'});
    }));
    const sim = Sim.simulate(steps,members);
    check(phase+' Lupa team within 30 seconds '+label, sim.totalTime > 0 && sim.totalTime <= 30);
    console.log('Lupa sample',label,phase,sim.totalTime,'variationFull',sim.snapshots[entry]?.variationFull);
  }
}
for (const [action,variant,key] of [
  ['resonance',null,'resonance'],['resonance','resonance2','resonance2'],
  ['ultimate',null,'ultimate'],['normal',null,'normal'],
  ['resonance','enhanced-resonance2','enhanced-resonance2']
]) {
  const icon = vm.runInContext('resolveSkillIcon(...' + JSON.stringify(['lupa',action,variant]) + ')',sandbox);
  check('Lupa '+key+' resolves to its real PNG',icon === 'assets/skills/lupa/'+key+'.png' &&
    fs.existsSync(path.join(ROOT,icon)));
}




section('Phrolova: distinct opener and sole second-stage burst');
const phrolovaSignature = moves => moves.map(s => s.action+(s.variant ? ':'+s.variant : ''));
for (const members of [['cantarella','roccia','phrolova'], ['shorekeeper','phrolova','camellya'], ['phrolova']]) {
  const label = members.join('+');
  const axis = R.generateRotation(members);
  const saved = axisFile.parse(axisFile.serialize(axisFile.create({team:members,...axis})));
  check('Phrolova generates and saves '+label, !axis.error && saved.ok);
  for (const phase of phaseKeys) {
    const ordinary = phase === 'startupSteps' ? 3 : 1;
    const expected = [...Array(ordinary).fill('normal'),'normal:enhanced-normal',
      'echo','resonance','normal:enhanced-normal',...Array(3).fill('normal'),
      'normal:enhanced-normal','heavy','ultimate:ultimate2'];
    const steps = axis[phase], moves = skills(steps,'phrolova');
    eq(phase+' Phrolova exact actions '+label,phrolovaSignature(moves),expected);
    const entry = steps.findIndex(s => s.type === 'switch' && s.to === 'phrolova');
    check(phase+' Phrolova ordinary entry '+label,members.length === 1 ? entry < 0 :
      entry >= 0 && !steps[entry].hint?.includes('\u53d8\u594f'));
    if (members.includes('roccia')) {
      const rocciaExit = steps.findIndex(s => s.charId === 'roccia' && s.action === 'echo');
      check(phase+' Roccia hands off to Phrolova',rocciaExit >= 0 && entry === rocciaExit+1);
    }
    const restored = skills(saved.axis?.[phase] || [],'phrolova');
    eq(phase+' Phrolova v4 actions '+label,phrolovaSignature(restored),expected);
    check(phase+' Phrolova desktop inputs '+label,restored.length === expected.length && restored.every(s => {
      const code = {normal:'Mouse0',heavy:'Mouse0',echo:'KeyQ',resonance:'KeyE',ultimate:'KeyR'}[s.action];
      const keys = desktopAxis.expectedInputs(desktopAxis.normalizeStep(s,members,desktopAxis.DEFAULT_KEYMAP));
      return s.input === code && desktopAxis.matchesInput(keys,{code}) &&
        !desktopAxis.matchesInput(keys,{code:code === 'Mouse0' ? 'KeyR' : 'Mouse0'});
    }));
    const sim = Sim.simulate(steps,members);
    check(phase+' Phrolova within budget '+label,sim.totalTime > 0 && sim.totalTime <= 30);
    console.log('Phrolova sample',label,phase,sim.totalTime,'variationFull',sim.snapshots[entry]?.variationFull);
  }
}
for (const [action,variant,key] of [
  ['normal',null,'normal'],['normal','enhanced-normal','enhanced-normal'],['heavy',null,'normal'],
  ['resonance',null,'resonance'],['echo',null,'echo'],['ultimate','ultimate2','ultimate2']
]) {
  const icon = vm.runInContext('resolveSkillIcon(...' + JSON.stringify(['phrolova',action,variant]) + ')',sandbox);
  check('Phrolova '+action+' '+key+' resolves to the actual PNG',
    icon === 'assets/skills/phrolova/'+key+'.png' && fs.existsSync(path.join(ROOT,icon)));
}


section('Augusta: four-second keyless startup and three-stage burst');
const augExpected = ['heavy:enhanced-heavy','resonance','heavy:enhanced-heavy','ultimate',
  'resonance:resonance2','resonance:resonance3','resonance:enhanced-resonance3','ultimate:ultimate2',
  ...Array(8).fill('normal:ultimate-normal'),'ultimate:ultimate3','echo'];
for (const members of [['augusta','sanhua'],['augusta','baizhi','motefei'],['augusta','shorekeeper','sanhua'],['augusta','shorekeeper','jinhsi']]) {
  const axis = R.generateRotation(members);
  if (axis.error) {
    check('Augusta preserves original on overflow',members.includes('shorekeeper') &&
      axis.startupSteps.length === 0 && axis.loopSteps.length === 0 && axis.error.includes('30'));
    continue;
  }
  const saved = axisFile.parse(axisFile.serialize(axisFile.create({team:members,...axis})));
  check('Augusta axis exports and imports',saved.ok);
  for (const phase of phaseKeys) {
    const steps = axis[phase], restored = saved.axis[phase], startup = phase === 'startupSteps';
    const moves = skills(steps,'augusta'), imported = skills(restored,'augusta');
    eq(phase+' Augusta exact actions',phrolovaSignature(moves),augExpected);
    eq(phase+' Augusta imported actions',phrolovaSignature(imported),augExpected);
    const notes = steps.filter(s => s.type === 'note' && s.duration === 4);
    check(phase+' Augusta wait only at startup start',startup ? notes.length === 1 && notes[0] === steps[0] : notes.length === 0);
    if (startup) {
      const savedWait = restored[0];
      check('Augusta imported wait remains 4 seconds, auto, without a key',savedWait.type === 'note' &&
        savedWait.duration === 4 && savedWait.advance === 'auto' && !savedWait.input && !savedWait.inputs &&
        desktopAxis.expectedInputs(desktopAxis.normalizeStep(savedWait,members,desktopAxis.DEFAULT_KEYMAP)).length === 0);
    }
    check(phase+' Augusta releases and long R are hints without invented holdMs',
      [moves[0],moves[2]].every(s => s.hint?.includes('\u677e\u624b') && !s.holdMs) &&
      moves[7].hint?.includes('\u957f\u6309') && !moves[7].holdMs);
    const entry = steps.findIndex(s => s.type === 'switch' && s.to === 'augusta');
    check(phase+' Augusta intro condition',entry >= 0 && steps[entry].hint?.includes('\u53d8\u594f'));
    const end = steps.indexOf(moves.at(-1));
    const handoff = steps[end+1] || axis.loopSteps.find(s => s.type === 'switch');
    check(phase+' Augusta leaves after echo',handoff?.type === 'switch' && handoff.to !== 'augusta');
    check(phase+' Augusta desktop inputs',imported.length === augExpected.length && imported.every(s => {
      const code = s.variant === 'ultimate3' ? 'Mouse0' :
        {normal:'Mouse0',heavy:'Mouse0',echo:'KeyQ',resonance:'KeyE',ultimate:'KeyR'}[s.action];
      const keys = desktopAxis.expectedInputs(desktopAxis.normalizeStep(s,members,desktopAxis.DEFAULT_KEYMAP));
      return s.input === code && desktopAxis.matchesInput(keys,{code}) &&
        !desktopAxis.matchesInput(keys,{code:code === 'Mouse0' ? 'KeyR' : 'Mouse0'});
    }));
    const sim = Sim.simulate(steps,members);
    check(phase+' Augusta within budget',sim.totalTime > 0 && sim.totalTime <= 30);
    console.log('Augusta sample',members.join('+'),phase,sim.totalTime,'variationFull',sim.snapshots[entry]?.variationFull);
  }
}
for (const [entry,label] of [['resonance2','\u5f3a\u5316\u5171\u9e23\u6280\u80fd1'],
  ['resonance3','\u5f3a\u5316\u5171\u9e23\u6280\u80fd2'],['enhanced-resonance3','\u5f3a\u5316\u5171\u9e23\u6280\u80fd3']]) {
  const extra = vm.runInContext('getExtraSkillIcon(...' + JSON.stringify(['augusta',entry]) + ')',sandbox);
  check('Augusta E icon and label '+entry,extra?.action === 'resonance' && extra.label === label &&
    extra.src === 'assets/skills/augusta/'+entry+'.png' && fs.existsSync(path.join(ROOT,extra.src)));
}
for (const [action,variant,key] of [['heavy','enhanced-heavy','enhanced-heavy'],
  ['resonance',null,'resonance'],['ultimate',null,'ultimate'],['ultimate','ultimate2','ultimate2'],
  ['normal','ultimate-normal','ultimate-normal'],['ultimate','ultimate3','ultimate3'],['echo',null,'echo']]) {
  const icon = vm.runInContext('resolveSkillIcon(...' + JSON.stringify(['augusta',action,variant]) + ')',sandbox);
  check('Augusta '+key+' real PNG',icon === 'assets/skills/augusta/'+key+'.png' && fs.existsSync(path.join(ROOT,icon)));
}


const waitRuntime = {state:'running',mode:'listen',timeoutSec:1,
  _clearHold() {}, _skipUnmetCondition() {return false;}, _current() {return {type:'note',advance:'auto',duration:4};},
  _maybeChainHeld() {}, _consumeBuffer() {}, _advance(matched,meta) {this.advanced = matched && meta.auto;}};
let scheduled;
const realSetTimeout = global.setTimeout;
try {
  global.setTimeout = (fn, ms) => {
    if (!scheduled) scheduled = {fn,ms};
    else scheduled.secondTimer = ms;
    return 0;
  };
  const engine = require('../../desktop/runtime/engine');
  waitRuntime.state = require('../../desktop/runtime/states').STATES.RUNNING;
  waitRuntime._isPassiveStep = engine._isPassiveStep;
  engine._scheduleStep.call(waitRuntime);
} finally { global.setTimeout = realSetTimeout; }
check('Augusta keyless wait schedules exactly 4000ms despite short input timeout',
  scheduled?.ms === 4000 && !scheduled.secondTimer && !waitRuntime.advanced);
scheduled?.fn();
check('Augusta wait advances automatically without input',waitRuntime.advanced === true);


section('Iuno: sub-DPS form change uses Space');
const iunoExpected = ['resonance:resonance2', 'echo', 'resonance:form-switch1', 'ultimate',
  'resonance:enhanced-resonance', 'normal', 'normal', 'normal',
  'resonance:enhanced-resonance', 'heavy:enhanced-heavy'];
const iunoCodes = ['KeyE', 'KeyQ', 'Space', 'KeyR', 'KeyE', 'Mouse0', 'Mouse0', 'Mouse0', 'KeyE', 'Mouse0'];
for (const [members, seconds] of [
  [['shorekeeper', 'iuno', 'jiyan'], 22.6], [['shorekeeper', 'iuno', 'jinhsi'], 29.3]
]) {
  const axis = R.generateRotation(members);
  const saved = axisFile.parse(axisFile.serialize(axisFile.create({team:members, ...axis})));
  check('Iuno v4 exports and imports ' + members.join('+'), saved.ok);
  for (const phase of phaseKeys) {
    const steps = axis[phase], moves = skills(steps, 'iuno');
    const imported = skills(saved.axis?.[phase] || [], 'iuno');
    eq(phase + ' Iuno exact actions', phrolovaSignature(moves), iunoExpected);
    eq(phase + ' Iuno v4 actions', phrolovaSignature(imported), iunoExpected);
    eq(phase + ' Iuno v4 inputs', imported.map(s => s.input), iunoCodes);
    check(phase + ' Iuno desktop inputs', imported.length === iunoCodes.length && imported.every((s, index) => {
      const code = iunoCodes[index];
      const keys = desktopAxis.expectedInputs(desktopAxis.normalizeStep(s, members, desktopAxis.DEFAULT_KEYMAP));
      return desktopAxis.matchesInput(keys, {code}) &&
        !desktopAxis.matchesInput(keys, {code: code === 'KeyE' ? 'Space' : 'KeyE'});
    }));
    check(phase + ' Iuno form and hold hints survive round trip',
      imported[2]?.hint?.includes('\u8df3\u8dc3') && imported.at(-1)?.hint?.includes('\u957f\u6309') &&
      !imported.at(-1)?.holdMs);
    const entry = steps.findIndex(s => s.type === 'switch' && s.to === 'iuno');
    check(phase + ' Iuno intro condition', entry >= 0 && steps[entry].hint?.includes('\u53d8\u594f'));
    const sim = Sim.simulate(steps, members);
    check(phase + ' Iuno estimated duration', Math.abs(sim.totalTime - (phase === 'loopSteps' ? Math.max(seconds, 25) : seconds)) < 1e-8);
    console.log('Iuno sample', members.join('+'), phase, sim.totalTime, 'variationFull', sim.snapshots[entry]?.variationFull);
  }
}
for (const [action, variant] of [['resonance', 'resonance2'], ['resonance', 'form-switch1'],
  ['resonance', 'enhanced-resonance'], ['heavy', 'enhanced-heavy']]) {
  const icon = vm.runInContext('resolveSkillIcon(...' + JSON.stringify(['iuno', action, variant]) + ')', sandbox);
  check('Iuno ' + variant + ' real PNG', icon === 'assets/skills/iuno/' + variant + '.png' &&
    fs.existsSync(path.join(ROOT, icon)));
}
const iunoSolo = R.generateRotation(['iuno']);
check('Iuno solo does not invent an intro switch', phaseKeys.every(phase =>
  iunoSolo[phase].every(s => s.type !== 'switch' && s.variant !== 'form-switch1')));
check('Iuno reviewed sequence is explicitly sub-DPS', vm.runInContext(
  "CharacterOperations.iuno.sequences.every(s => s.form === 'sub' && s.formLabel === '\u526fC')", sandbox));

section('Galbrena: one heavy input and separate normal/enhanced attacks');
const galbExpected = ['heavy','normal','normal','normal','echo','resonance:enhanced-resonance',
  'ultimate',...Array(5).fill('normal:enhanced-normal')];
const galbKeys = ['Mouse0','Mouse0','Mouse0','Mouse0','KeyQ','KeyE','KeyR',...Array(5).fill('Mouse0')];
for (const members of [['shorekeeper','galbrena','sanhua'],['shorekeeper','galbrena','jinhsi']]) {
  const axis = R.generateRotation(members);
  check('Galbrena creates both phases '+members.join('+'), !axis.error);
  if (axis.error) { console.log(axis.error); continue; }
  const saved = axisFile.parse(axisFile.serialize(axisFile.create({team:members,...axis})));
  check('Galbrena v4 round trip',saved.ok);
  for (const phase of phaseKeys) {
    const steps = axis[phase], moves = skills(steps,'galbrena');
    const restored = skills(saved.axis?.[phase] || [],'galbrena');
    eq(phase+' Galbrena exact actions', phrolovaSignature(moves),galbExpected);
    eq(phase+' Galbrena v4 actions', phrolovaSignature(restored),galbExpected);
    eq(phase+' Galbrena v4 inputs', restored.map(s=>s.input),galbKeys);
    check(phase+' Galbrena heavy has three-shot hint but no invented hold',restored[0]?.hint?.includes('\u6253\u4e09\u67aa') && !restored[0]?.holdMs);
    check(phase+' Galbrena desktop input matching',restored.length===galbKeys.length && restored.every((s,i)=>{
      const keys=desktopAxis.expectedInputs(desktopAxis.normalizeStep(s,members,desktopAxis.DEFAULT_KEYMAP));
      return desktopAxis.matchesInput(keys,{code:galbKeys[i]}) &&
        !desktopAxis.matchesInput(keys,{code:galbKeys[i]==='Mouse0'?'KeyR':'Mouse0'});
    }));
    const entries=steps.flatMap((s,i)=>s.type==='switch'&&s.to==='galbrena'?[i]:[]);
    check(phase+' Galbrena leads and only second visit needs intro',entries.length===2 && entries[0]===steps.findIndex(s => s.type === 'switch') &&
      !steps[entries[0]].hint?.includes('\u53d8\u594f') && steps[entries[1]].hint?.includes('\u53d8\u594f') &&
      steps.slice(entries[0]+1,steps.findIndex((s,i)=>i>entries[0]&&s.type==='switch')).length===1 &&
      steps.slice(entries[0]+1,entries[1]).some(s=>s.type==='switch'&&s.to!=='galbrena'));
    const sim=Sim.simulate(steps,members);
    check(phase+' Galbrena budget',sim.totalTime>0&&sim.totalTime<=30);
    console.log('Galbrena sample',members.join('+'),phase,sim.totalTime,'variationFull',entries.map(i=>sim.snapshots[i]?.variationFull));
  }
}
for(const [action,variant,key] of [['heavy',null,'normal'],['normal',null,'normal'],
  ['normal','enhanced-normal','enhanced-normal'],['resonance','enhanced-resonance','enhanced-resonance'],
  ['echo',null,'echo'],['ultimate',null,'ultimate']]){
  const icon=vm.runInContext('resolveSkillIcon(...'+JSON.stringify(['galbrena',action,variant])+')',sandbox);
  check('Galbrena '+action+' '+key+' real PNG',icon==='assets/skills/galbrena/'+key+'.png' && fs.existsSync(path.join(ROOT,icon)));
}
const galbSolo=R.generateRotation(['galbrena']);
check('Galbrena solo uses fallback and no fake switch',phaseKeys.every(p=>
  galbSolo[p].every(s=>s.type!=='switch'&&!s.variant)));
const galbConflict=R.generateRotation(['galbrena','changli','shorekeeper']);
check('Galbrena and Changli both require first visit, so original axis is retained',
  !!galbConflict.error && !galbConflict.startupSteps.length && !galbConflict.loopSteps.length);

section('Qiuyuan: five special normal inputs and manual hold hint');
const qiuyuanActions = ['resonance', 'ultimate', 'normal:special-normal', 'normal:special-normal',
  'echo', 'normal:special-normal', 'normal:special-normal', 'normal:special-normal'];
const qiuyuanKeys = ['KeyE', 'KeyR', 'Mouse0', 'Mouse0', 'KeyQ', 'Mouse0', 'Mouse0', 'Mouse0'];
for (const members of [['shorekeeper','qiuyuan','phrolova'], ['shorekeeper','qiuyuan','galbrena']]) {
  const axis = R.generateRotation(members);
  const saved = axisFile.parse(axisFile.serialize(axisFile.create({team: members, ...axis})));
  check('Qiuyuan v4 exports and imports ' + members.join('+'), !axis.error && saved.ok);
  for (const phase of phaseKeys) {
    const steps = axis[phase];
    const restored = skills(saved.axis?.[phase] || [], 'qiuyuan');
    eq(phase + ' Qiuyuan exact actions', phrolovaSignature(skills(steps, 'qiuyuan')), qiuyuanActions);
    eq(phase + ' Qiuyuan v4 actions', phrolovaSignature(restored), qiuyuanActions);
    eq(phase + ' Qiuyuan v4 keys', restored.map(s => s.input), qiuyuanKeys);
    check(phase + ' Qiuyuan hold is a hint only', restored[0]?.hint?.includes('\u957f\u6309') && !restored[0]?.holdMs);
    check(phase + ' Qiuyuan desktop key matching', restored.length === qiuyuanKeys.length && restored.every((s,i) => {
      const keys = desktopAxis.expectedInputs(desktopAxis.normalizeStep(s,members,desktopAxis.DEFAULT_KEYMAP));
      return desktopAxis.matchesInput(keys,{code:qiuyuanKeys[i]}) &&
        !desktopAxis.matchesInput(keys,{code:qiuyuanKeys[i]==='Mouse0'?'KeyR':'Mouse0'});
    }));
    const entry = steps.findIndex(s => s.type === 'switch' && s.to === 'qiuyuan');
    check(phase + ' Qiuyuan intro condition', entry >= 0 && steps[entry].hint?.includes('\u53d8\u594f'));
    const sim = Sim.simulate(steps,members);
    check(phase + ' Qiuyuan budget', sim.totalTime > 0 && sim.totalTime <= 30);
    console.log('Qiuyuan sample', members.join('+'), phase, sim.totalTime, 'variationFull', sim.snapshots[entry]?.variationFull);
  }
}
for (const [action,variant,key] of [['resonance',null,'resonance'],['normal','special-normal','special-normal'],
  ['echo',null,'echo'],['ultimate',null,'ultimate']]) {
  const icon = vm.runInContext('resolveSkillIcon(...' + JSON.stringify(['qiuyuan',action,variant]) + ')', sandbox);
  check('Qiuyuan ' + key + ' real PNG', icon === 'assets/skills/qiuyuan/' + key + '.png' &&
    fs.existsSync(path.join(ROOT, icon)));
}


section('Chisa: five basic attacks and a single enhanced finisher');
const chisaActions = ['resonance', 'ultimate', 'normal', 'normal', 'normal',
  'echo', 'resonance', 'normal', 'normal', 'normal:enhanced-normal'];
const chisaKeys = ['KeyE','KeyR','Mouse0','Mouse0','Mouse0','KeyQ','KeyE','Mouse0','Mouse0','Mouse0'];
let chisaTail;
for (const members of [['shorekeeper','chisa','phrolova'], ['shorekeeper','chisa','camellya']]) {
  const axis = R.generateRotation(members);
  check('Chisa generates ' + members.join('+'), !axis.error);
  const saved = axisFile.parse(axisFile.serialize(axisFile.create({team: members, ...axis})));
  check('Chisa v4 round trip', saved.ok);
  for (const phase of phaseKeys) {
    const steps = axis[phase], restored = skills(saved.axis?.[phase] || [], 'chisa');
    eq(phase + ' Chisa generated sequence', phrolovaSignature(skills(steps,'chisa')), chisaActions);
    eq(phase + ' Chisa v4 sequence', phrolovaSignature(restored), chisaActions);
    eq(phase + ' Chisa keyboard/mouse keys', restored.map(s => s.input), chisaKeys);
    check(phase + ' Chisa tap E hint', restored[6]?.hint?.includes('\u70b9\u6309') && !restored[6]?.holdMs);
    check(phase + ' Chisa desktop input matching', restored.every((s,i) =>
      desktopAxis.matchesInput(desktopAxis.expectedInputs(
        desktopAxis.normalizeStep(s,members,desktopAxis.DEFAULT_KEYMAP)), {code:chisaKeys[i]})));
    const entry = steps.findIndex(s => s.type === 'switch' && s.to === 'chisa');
    check(phase + ' Chisa intro condition', entry >= 0 && steps[entry].hint?.includes('\u53d8\u594f'));
    const sim = Sim.simulate(steps,members);
    check(phase + ' Chisa budget', sim.totalTime > 0 && sim.totalTime <= 30);
    console.log('Chisa sample',members.join('+'),phase,sim.totalTime,'variationFull',sim.snapshots[entry]?.variationFull);
    if (restored.length === 10) chisaTail = restored.slice(-3);
  }
}
for (const [action,variant,key] of [['normal',null,'normal'],['normal','enhanced-normal','enhanced-normal'],
  ['resonance',null,'resonance'],['echo',null,'echo'],['ultimate',null,'ultimate']]) {
  const icon = vm.runInContext('resolveSkillIcon(...' + JSON.stringify(['chisa',action,variant]) + ')',sandbox);
  check('Chisa ' + key + ' real PNG', icon === 'assets/skills/chisa/' + key + '.png' &&
    fs.existsSync(path.join(ROOT,icon)));
}

if (chisaTail) {
  const rt = new desktopAxis.AxisRuntime({countdownMs:0, loop:false});
  const originalSet = global.setTimeout, originalClear = global.clearTimeout;
  const pending = new Map();
  let now = 0, serial = 0;
  const tick = ms => {
    const target = now + ms;
    for (;;) {
      const next = [...pending.entries()].sort((a,b) => a[1].at - b[1].at)[0];
      if (!next || next[1].at > target) break;
      pending.delete(next[0]);
      now = next[1].at;
      next[1].fn();
    }
    now = target;
  };
  try {
    global.setTimeout = (fn, ms) => { pending.set(++serial,{fn,at:now + ms}); return serial; };
    global.clearTimeout = id => pending.delete(id);
    rt.load({team:['chisa'],loopSteps:chisaTail});
    rt.start();
    tick(0);
    rt.feed({type:'mousedown',code:'Mouse0'});
    eq('Chisa held attack hits first tap immediately',rt.index,1);
    tick(149);
    eq('Chisa held attack waits 150ms',rt.index,1);
    tick(1);
    eq('Chisa advances one step to enhanced attack',rt.index,2);
    eq('Chisa keeps enhanced icon during held attack',rt.steps[rt.index].variant,'enhanced-normal');
    tick(149);
    check('Chisa enhanced attack is not fired early',rt.state === desktopAxis.STATES.RUNNING);
    tick(1);
    check('Chisa enhanced attack advances on next hold interval',rt.state === desktopAxis.STATES.FINISHED);
    rt.feed({type:'mouseup',code:'Mouse0'});
  } finally {
    rt.dispose();
    global.setTimeout = originalSet;
    global.clearTimeout = originalClear;
  }
}



/* ---------- 汇总 ---------- */

console.log('\n' + '-'.repeat(56));
console.log(`recommend 单测: ${pass + fail} 项 · 通过 ${pass} · 失败 ${fail}`);
console.log('-'.repeat(56));
process.exit(fail ? 1 : 0);
