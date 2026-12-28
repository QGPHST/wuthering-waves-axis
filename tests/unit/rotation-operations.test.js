#!/usr/bin/env node
/* ============================================================
 * 纯逻辑单测 · js/rotation-operations.js
 *
 * 覆盖:
 *   全部已录入角色的选择与展开兼容 / 阶段与 priority 排序 /
 *   待确认与未知条件排除 / 可选组与 keep / 短版与开局等待 /
 *   多次出场专属 visit、过渡、补充手法 / 重复大招安全失败 /
 *   模板不可变
 * 运行: node tests/unit/rotation-operations.test.js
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
  const a = JSON.stringify(actual === undefined ? null : actual);
  const e = JSON.stringify(expected === undefined ? null : expected);
  check(name, a === e, '期望 ' + e + '，实际 ' + a);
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
  'js/rotation-operations.js'
].forEach(rel => {
  vm.runInContext(fs.readFileSync(path.join(ROOT, rel), 'utf8'), sandbox, { filename: rel });
});
vm.runInContext('globalThis.__Ops = RotationOperations;', sandbox);
vm.runInContext('globalThis.__deepFreeze = function deep(value) {' +
  ' if (!value || typeof value !== "object" || Object.isFrozen(value)) return value;' +
  ' Object.freeze(value); Object.keys(value).forEach(function (key) { deep(value[key]); });' +
  ' return value; };', sandbox);
vm.runInContext('globalThis.__addFixture = function (spec) {' +
  ' CharacterOperations[spec.id] = { charId: spec.id, name: spec.name, sources: [],' +
  ' sequences: spec.sequences, questions: [] }; };', sandbox);

const Ops = sandbox.__Ops;
const CharOps = vm.runInContext('CharacterOperations', sandbox);
const isInput = vm.runInContext('AxisFile.isInput', sandbox);
const char = id => vm.runInContext('getChar(' + JSON.stringify(id) + ')', sandbox);
const teamChars = ids => ids.map(id => char(id) || { id, name: id, roles: [] });

function newOps(phase, ids, extra) {
  const raw = Object.assign({ shortIds: [], ultimateReady: false }, extra || {}, { phase, ids });
  return vm.runInContext('(function (spec) {' +
    ' var set = function (value) { return new Set(Array.isArray(value) ? value : []); };' +
    ' return { ids: spec.ids, phase: spec.phase, shortIds: set(spec.shortIds),' +
    ' keep: set([]), optional: [], uses: [], error: null,' +
    ' ultimateReady: spec.ultimateReady === true }; })(' + JSON.stringify(raw) + ')', sandbox);
}

function expand(id, phase, source, ids, extra) {
  const ctx = newOps(phase, ids || [id, 'verina'], extra);
  const steps = [];
  Ops.appendOperation(steps, char(id) || { id, name: id }, source, ctx);
  return { ctx, steps };
}

function build(ids, phase, leadId, extra) {
  const ctx = newOps(phase, ids, extra);
  const chars = teamChars(ids);
  const steps = Ops.buildInterleaved(chars, chars.find(c => c.id === leadId), ctx, (list, buddy, loop) => {
    list.push({ type: 'skill', charId: buddy.id, action: 'echo' });
    list.push({ type: 'skill', charId: buddy.id, action: loop ? 'assist' : 'jump' });
  });
  return { ctx, steps };
}

const actions = steps => steps.filter(s => s.type === 'skill')
  .map(s => s.action + (s.variant ? ':' + s.variant : ''));
const switches = steps => steps.filter(s => s.type === 'switch').map(s => s.to);

function visitsOf(steps, id) {
  const out = [];
  let current = null;
  steps.forEach(step => {
    if (step.type === 'switch') {
      current = step.to === id ? [] : null;
      if (current) out.push(current);
    } else if (current && step.charId === id) {
      current.push(step);
    }
  });
  return out;
}

function expectedOperation(id, phase, kind, size) {
  if (kind === 'multi-visit' && size < 2) return null;
  const hit = (CharOps[id].sequences || []).find(seq => (seq.kind || 'basic') === kind &&
    seq.phase === phase && seq.status === 'verified' &&
    (seq.entryConditions || []).every(condition => condition === 'switch' ||
      (condition === 'intro' && size > 1)));
  return hit ? hit.id : null;
}

// 独立按模板字段构造期望步骤，避免用被测实现验证自己。
function referenceSteps(id, source) {
  const out = [];
  (source.groups || []).forEach(group => {
    const repeat = Number.isInteger(group.repeat) && group.repeat > 0 ? group.repeat : 1;
    for (let rep = 0; rep < repeat; rep++) {
      (group.actions || []).forEach(action => {
        const step = { type: 'skill', charId: id, action: action.action };
        if (Number.isFinite(action.duration)) step.duration = action.duration;
        if (action.variant) step.variant = action.variant;
        if (isInput(action.input)) step.input = action.input;
        if (Number.isFinite(action.holdMs)) step.holdMs = action.holdMs;
        if (typeof action.hint === 'string' && action.hint) step.hint = action.hint;
        out.push(step);
      });
    }
  });
  return out;
}

/* ---------- 1. 全部已录入角色 ---------- */

section('全部已录入角色: 选择与展开兼容 P0');

const realIds = vm.runInContext('Object.keys(CharacterOperations)', sandbox);
const originalSnapshotExpr = 'JSON.stringify(' + JSON.stringify(realIds) +
  '.map(function (id) { return CharacterOperations[id]; }))';
const originalSnapshot = vm.runInContext(originalSnapshotExpr, sandbox);
const selectionIssues = [];
const expansionIssues = [];
let basicFound = 0;
let multiFound = 0;

for (const id of realIds) {
  for (const phase of ['startup', 'loop']) {
    for (const kind of ['basic', 'multi-visit']) {
      const partner = id === 'verina' ? 'sanhua' : 'verina';
      const duo = Ops.operationFor(id, newOps(phase, [id, partner]), kind);
      const solo = Ops.operationFor(id, newOps(phase, [id]), kind);
      if ((duo ? duo.id : null) !== expectedOperation(id, phase, kind, 2)) {
        selectionIssues.push(id + '/' + phase + '/' + kind + '/duo=' + (duo ? duo.id : 'null'));
      }
      if ((solo ? solo.id : null) !== expectedOperation(id, phase, kind, 1)) {
        selectionIssues.push(id + '/' + phase + '/' + kind + '/solo=' + (solo ? solo.id : 'null'));
      }
      if (duo) {
        if (kind === 'basic') basicFound += 1;
        else multiFound += 1;
      }
      const sources = duo && (kind === 'multi-visit' ? duo.visits : [duo]);
      if (!Array.isArray(sources)) continue;
      sources.forEach((source, index) => {
        const { steps } = expand(id, phase, source, [id, partner]);
        if (JSON.stringify(steps) !== JSON.stringify(referenceSteps(id, source))) {
          expansionIssues.push(id + '/' + phase + '/' + kind + '/' + index);
        }
      });
    }
  }
}

check('全部角色基础/多次出场选择与 P0 规则一致', selectionIssues.length === 0,
  selectionIssues.slice(0, 8).join(', '));
check('确实选中基础手法与多次出场手法', basicFound > 0 && multiFound > 0,
  'basic=' + basicFound + ' multi=' + multiFound);
check('全部展开结果逐字段一致（动作/形态/按键/长按/提示/时长）', expansionIssues.length === 0,
  expansionIssues.slice(0, 8).join(', '));

const firstExpansion = expand('verina', 'startup', Ops.operationFor('verina', newOps('startup', ['verina', 'sanhua']))).steps;
const secondExpansion = expand('verina', 'startup', Ops.operationFor('verina', newOps('startup', ['verina', 'sanhua']))).steps;
check('每次展开生成独立步骤对象', firstExpansion[0] !== secondExpansion[0] &&
  JSON.stringify(firstExpansion) === JSON.stringify(secondExpansion));

/* ---------- 2. 原角色代表手法 ---------- */

section('原角色代表手法');

eq('维里奈启动动作顺序',
  actions(expand('verina', 'startup', Ops.operationFor('verina', newOps('startup', ['verina', 'sanhua']))).steps),
  ['normal', 'normal', 'normal', 'ultimate', 'resonance', 'jump', 'normal', 'echo']);
eq('维里奈循环动作顺序',
  actions(expand('verina', 'loop', Ops.operationFor('verina', newOps('loop', ['verina', 'sanhua']))).steps),
  ['ultimate', 'resonance', 'jump', 'normal', 'echo']);
eq('安可启动动作顺序',
  actions(expand('encore', 'startup', Ops.operationFor('encore', newOps('startup', ['encore', 'verina']))).steps),
  ['echo', 'ultimate', 'resonance:enhanced-resonance',
    ...Array(8).fill('normal'), 'resonance:enhanced-resonance', ...Array(4).fill('normal')]);

const sanhuaSteps = expand('sanhua', 'startup',
  Ops.operationFor('sanhua', newOps('startup', ['sanhua', 'verina']))).steps;
check('散华保留重击破冰提示且不额外编造形态',
  sanhuaSteps[2].action === 'heavy' && sanhuaSteps[2].hint === '重击破冰' && !sanhuaSteps[2].variant);
const yinlinSteps = expand('yinlin', 'startup',
  Ops.operationFor('yinlin', newOps('startup', ['yinlin', 'verina']))).steps;
check('吟霖保留二段技能与强化重击提示',
  yinlinSteps[2].hint === '二段技能' && yinlinSteps[6].hint === '强化重击');

const changli = Ops.operationFor('changli', newOps('startup', ['changli', 'verina', 'sanhua']), 'multi-visit');
eq('长离启动两段专属 visit',
  changli.visits.map(visit => actions(expand('changli', 'startup', visit, ['changli', 'verina', 'sanhua']).steps)),
  [['resonance', 'normal'],
    ['normal', 'resonance', 'echo', 'normal', 'resonance', 'normal', 'heavy', 'ultimate', 'heavy']]);
const changliLoopSeq = Ops.operationFor('changli', newOps('loop', ['changli', 'verina', 'sanhua']), 'multi-visit');
eq('长离循环两段专属 visit',
  changliLoopSeq.visits.map(visit => actions(expand('changli', 'loop', visit, ['changli', 'verina', 'sanhua']).steps)),
  [['normal', 'resonance', 'normal'],
    ['normal', 'resonance', 'echo', 'normal', 'heavy', 'ultimate', 'heavy']]);

const zhezhi = Ops.operationFor('zhezhi', newOps('loop', ['zhezhi', 'carlotta']), 'multi-visit');
eq('折枝循环两段专属 visit',
  zhezhi.visits.map(visit => actions(expand('zhezhi', 'loop', visit, ['zhezhi', 'carlotta']).steps)),
  [['ultimate'],
    ['resonance', 'normal', 'resonance:enhanced-resonance',
      'resonance:enhanced-resonance', 'resonance:enhanced-resonance']]);
eq('折枝指定交接主C', zhezhi.exitTarget, 'main-output');

const jinhsiCtx = newOps('loop', ['jinhsi', 'verina', 'sanhua']);
const jinhsi = Ops.operationFor('jinhsi', jinhsiCtx, 'multi-visit');
const jinhsiFirst = [];
Ops.appendOperation(jinhsiFirst, char('jinhsi'), jinhsi.visits[0], jinhsiCtx);
const optionalUltimate = jinhsiFirst.find(step => step.action === 'ultimate');
check('今汐首段可选解放进入 optional 且不受 keep 保护',
  Boolean(optionalUltimate) && !jinhsiCtx.keep.has(optionalUltimate) &&
  jinhsiCtx.optional.some(unit => unit.includes(optionalUltimate)));
check('今汐核心动作全部受 keep 保护',
  jinhsiFirst.filter(step => step !== optionalUltimate).every(step => jinhsiCtx.keep.has(step)));
eq('今汐第二次 visit 不含声骸',
  actions(expand('jinhsi', 'loop', jinhsi.visits[1], ['jinhsi', 'verina', 'sanhua']).steps),
  ['resonance:enhanced-resonance1', 'normal', 'normal', 'normal', 'normal',
    'resonance:enhanced-resonance3']);

const carlotta = Ops.operationFor('carlotta', newOps('startup', ['carlotta', 'verina']), 'multi-visit');
const carlottaSecond = expand('carlotta', 'startup', carlotta.visits[1], ['carlotta', 'verina']).steps;
eq('珂莱塔第二次 visit 动作与形态', actions(carlottaSecond),
  ['resonance', 'resonance:resonance2', 'heavy', 'ultimate',
    'normal:ultimate-normal', 'normal:ultimate-normal', 'normal:ultimate-normal',
    'normal:ultimate-normal', 'ultimate:ultimate2']);
check('珂莱塔第五次平A保留左键与提示', carlottaSecond.at(-1).input === 'Mouse0' &&
  carlottaSecond.at(-1).hint.includes('第5次平A'));
check('珂莱塔首段不假设变奏入场',
  !expand('carlotta', 'startup', carlotta.visits[0], ['carlotta', 'verina']).steps[0].hint);

const augusta = Ops.operationFor('augusta', newOps('startup', ['augusta', 'sanhua']));
check('奥古斯塔保留 4 秒开局等待',
  augusta.prelude?.[0]?.duration === 4 && augusta.prelude[0].advance === 'auto');
const augustaSteps = expand('augusta', 'startup', augusta, ['augusta', 'sanhua']).steps;
check('奥古斯塔保留长按二段解放输入与提示',
  augustaSteps[7].variant === 'ultimate2' && augustaSteps[7].input === 'KeyR' &&
  augustaSteps[7].hint.includes('长按'));
eq('奥古斯塔三个强化技能形态',
  augustaSteps.filter(step => step.action === 'resonance').map(step => step.variant),
  [null, 'resonance2', 'resonance3', 'enhanced-resonance3']);

const phoebe = Ops.operationFor('phoebe', newOps('startup', ['phoebe', 'shorekeeper', 'jiyan']), 'multi-visit');
const phoebeFirst = expand('phoebe', 'startup', phoebe.visits[0],
  ['phoebe', 'shorekeeper', 'jiyan']).steps;
check('菲比长按技能保留按键与提示且不编造 holdMs',
  phoebeFirst[0].input === 'KeyE' && phoebeFirst[0].hint === '长按技能（辅助形态）' &&
  phoebeFirst[0].holdMs === undefined);
const iunoSteps = expand('iuno', 'loop', Ops.operationFor('iuno', newOps('loop', ['iuno', 'verina']))).steps;
check('尤诺跳跃切换形态使用 Space', iunoSteps[2].input === 'Space' &&
  iunoSteps[2].variant === 'form-switch1');

const galbrena = Ops.operationFor('galbrena', newOps('startup', ['galbrena', 'verina']), 'multi-visit');
eq('嘉贝莉娜两次出场专属手法',
  galbrena.visits.map(visit => actions(expand('galbrena', 'startup', visit, ['galbrena', 'verina']).steps)),
  [['heavy'],
    ['normal', 'normal', 'normal', 'echo', 'resonance:enhanced-resonance', 'ultimate',
      'normal:enhanced-normal', 'normal:enhanced-normal', 'normal:enhanced-normal',
      'normal:enhanced-normal', 'normal:enhanced-normal']]);

/* ---------- 3. 测试夹具 ---------- */

section('夹具: 阶段 / priority / 条件 / 短版 / 多次出场');

const act = (name, extra) => Object.assign({ raw: name, action: name, variant: null, holdMs: null }, extra || {});
const grp = (items, optional, repeat) => ({
  optional: Boolean(optional),
  repeat: repeat || 1,
  actions: items.map(item => (typeof item === 'string' ? act(item) : item))
});
const seq = (id, phase, kind, groups, extra) => Object.assign({
  id, phase, kind, entryConditions: ['switch'], exitConditions: [], status: 'verified', groups
}, extra || {});
const visit = (groups, entryConditions) => ({ entryConditions: entryConditions || ['intro'], groups });

function addFixture(id, name, sequences) {
  vm.runInContext('__addFixture(' + JSON.stringify({ id, name, sequences }) + ')', sandbox);
}

addFixture('fixture-default', '测试默认值', [{
  id: 'default-basic', phase: 'both', kind: 'basic', status: 'verified',
  groups: [{ repeat: 1, actions: [act('normal')] }]
}]);
addFixture('fixture-priority', '测试优先级', [
  seq('p-low', 'startup', 'basic', [grp(['echo'])], { priority: 0 }),
  seq('p-high', 'startup', 'basic', [grp(['echo'])], { priority: 5 }),
  seq('p-high2', 'startup', 'basic', [grp(['echo'])], { priority: 5 }),
  seq('p-both', 'both', 'basic', [grp(['echo'])], { priority: 9 })
]);
addFixture('fixture-phases', '测试阶段', [
  seq('ph-exact', 'startup', 'basic', [grp(['echo'])], { priority: 0 }),
  seq('ph-both', 'both', 'basic', [grp(['echo'])], { priority: 99 })
]);
addFixture('fixture-guards', '测试排除', [
  seq('g-pending', 'startup', 'basic', [grp(['echo'])], { status: 'pending', priority: 100 }),
  seq('g-unknown', 'startup', 'basic', [grp(['echo'])], { entryConditions: ['energy-full'], priority: 90 }),
  seq('g-ultimate', 'startup', 'basic', [grp(['echo'])], { requiresUltimate: true, priority: 80 }),
  seq('g-ok', 'startup', 'basic', [grp(['echo'])], { priority: 0 })
]);
addFixture('fixture-entry-ultimate', '测试解放入场', [
  seq('e-ultimate', 'startup', 'basic', [grp(['echo'])], { entryConditions: ['ultimate'] })
]);
addFixture('fixture-optional', '测试可选组', [
  seq('opt-core', 'startup', 'basic', [
    grp(['normal'], false, 2),
    grp(['ultimate'], true),
    grp(['resonance'])
  ])
]);
addFixture('fixture-short', '测试短版', [
  seq('short-basic', 'both', 'basic', [grp(['normal']), grp(['ultimate'])], {
    prelude: [{ type: 'note', text: '开局等待2秒', advance: 'auto', duration: 2 }],
    exitTarget: 'main-output'
  }),
  seq('short-short', 'both', 'short', [grp(['normal'])], { priority: 5 })
]);
addFixture('fixture-lead', '测试主出场', [
  seq('lead-2', 'both', 'multi-visit', [], {
    visits: [
      visit([grp(['normal'])], ['switch']),
      visit([grp([act('resonance', { variant: 'resonance2' })])], ['intro'])
    ]
  })
]);
addFixture('fixture-buddy-ultimate', '测试重复大招', [
  seq('bu-basic', 'both', 'basic', [grp(['ultimate'])])
]);
addFixture('fixture-buddy-transition', '测试过渡', [
  seq('bt-basic', 'both', 'basic', [grp(['ultimate'])]),
  seq('bt-transition', 'both', 'transition', [grp(['normal']), grp(['echo'])])
]);
addFixture('fixture-buddy-filler', '测试补充', [
  seq('bf-basic', 'both', 'basic', [grp(['ultimate'])]),
  seq('bf-before', 'both', 'filler', [grp(['normal'])],
    { placement: 'before-loop', allowReentry: true, priority: 10 }),
  seq('bf-reentry', 'both', 'filler', [grp(['normal']), grp(['resonance'])],
    { allowReentry: true, priority: 5 }),
  seq('bf-no-reentry', 'both', 'filler', [grp(['normal'])], { allowReentry: false, priority: 20 })
]);
addFixture('fixture-buddy-beforeloop', '测试仅留场', [
  seq('bb-basic', 'both', 'basic', [grp(['ultimate'])]),
  seq('bb-before', 'both', 'filler', [grp(['normal'])],
    { placement: 'before-loop', allowReentry: true })
]);
addFixture('fixture-multi-buddy', '测试短板多次', [
  seq('mb-multi', 'both', 'multi-visit', [], { visits: [visit([grp(['normal'])], ['switch'])] }),
  seq('mb-basic', 'both', 'basic', [grp(['ultimate'])]),
  seq('mb-transition', 'both', 'transition', [grp(['echo'])])
]);
addFixture('fixture-cond-lead', '测试条件不满足', [
  seq('cl-multi', 'both', 'multi-visit', [], {
    visits: [
      visit([grp(['normal'])], ['switch']),
      visit([grp(['normal'])], ['energy-full'])
    ]
  })
]);
addFixture('fixture-phase-sb-lm', '启动基础循环多次', [
  seq('pbs-basic', 'startup', 'basic', [grp(['normal'])], { entryConditions: ['intro'] }),
  seq('pbs-multi', 'loop', 'multi-visit', [], {
    visits: [
      visit([grp(['normal'])], ['intro']),
      visit([grp(['resonance'])], ['intro'])
    ]
  })
]);
addFixture('fixture-phase-sm-lb', '启动多次循环基础', [
  seq('psm-multi', 'startup', 'multi-visit', [], {
    visits: [
      visit([grp(['normal'])], ['switch']),
      visit([grp(['resonance'])], ['intro'])
    ]
  }),
  seq('psm-basic', 'loop', 'basic', [grp(['normal'])], { entryConditions: ['intro'] })
]);
addFixture('fixture-handoff-twice', '两次交接不同', [
  seq('ht-multi', 'both', 'multi-visit', [], {
    visits: [
      Object.assign(visit([grp(['normal'])], ['switch']), { exitTarget: 'main-output' }),
      visit([grp(['resonance'])], ['intro'])
    ]
  })
]);
addFixture('fixture-short-inherit', '短版继承条件', [
  seq('si-basic', 'both', 'basic', [grp(['normal']), grp(['ultimate'])], {
    entryConditions: ['intro'],
    exitConditions: ['concerto-full'],
    exitTarget: 'main-output',
    entryHint: '需协奏就绪',
    requiresUltimate: true,
    prelude: [{ type: 'note', text: '开局等待3秒', advance: 'auto', duration: 3 }]
  }),
  { id: 'si-short', phase: 'both', kind: 'short', status: 'verified', groups: [grp(['normal'])] }
]);
addFixture('fixture-filler-rules', '补充手法规则', [
  seq('fr-basic', 'both', 'basic', [grp(['normal'])]),
  seq('fr-stay-ok', 'both', 'filler', [grp(['normal'])],
    { placement: 'before-loop', entryConditions: [] }),
  seq('fr-stay-intro', 'both', 'filler', [grp(['normal'])],
    { placement: 'before-loop', entryConditions: ['intro'] }),
  seq('fr-stay-switch', 'both', 'filler', [grp(['normal'])],
    { placement: 'before-loop', entryConditions: ['switch'] }),
  seq('fr-stay-ultimate', 'both', 'filler', [grp(['normal'])],
    { placement: 'before-loop', entryConditions: [], requiresUltimate: true }),
  seq('fr-reentry-ok', 'both', 'filler', [grp(['normal'])],
    { allowReentry: true, entryConditions: ['intro'] }),
  seq('fr-reentry-switch', 'both', 'filler', [grp(['normal'])],
    { allowReentry: true, entryConditions: ['switch'], priority: 40 }),
  seq('fr-reentry-no-flag', 'both', 'filler', [grp(['normal'])],
    { entryConditions: ['switch'], priority: 60 }),
  seq('fr-reentry-before', 'both', 'filler', [grp(['normal'])],
    { allowReentry: true, placement: 'before-loop', entryConditions: ['switch'], priority: 70 }),
  seq('fr-reentry-ultimate', 'both', 'filler', [grp(['normal'])],
    { allowReentry: true, entryConditions: ['ultimate'], priority: 30 }),
  seq('fr-reentry-unknown', 'both', 'filler', [grp(['normal'])],
    { allowReentry: true, entryConditions: ['energy-full'], priority: 85 }),
  seq('fr-startup-only', 'startup', 'filler', [grp(['normal'])],
    { placement: 'before-loop', entryConditions: [], priority: 90 }),
  seq('fr-pending', 'both', 'filler', [grp(['normal'])],
    { allowReentry: true, status: 'pending', priority: 80 })
]);

const fixtureIds = vm.runInContext('Object.keys(CharacterOperations)', sandbox)
  .filter(id => realIds.indexOf(id) < 0);
const fixtureSnapshotExpr = 'JSON.stringify(' + JSON.stringify(fixtureIds) +
  '.map(function (id) { return CharacterOperations[id]; }))';
const fixtureSnapshot = vm.runInContext(fixtureSnapshotExpr, sandbox);
vm.runInContext('Object.keys(CharacterOperations).forEach(function (id) {' +
  ' __deepFreeze(CharacterOperations[id]); })', sandbox);

const defaultCtx = newOps('startup', ['fixture-default']);
const defaultSeq = Ops.operationFor('fixture-default', defaultCtx);
eq('缺少入场条件时按 switch 默认语义可选用', defaultSeq?.id, 'default-basic');
const defaultSteps = [];
Ops.appendOperation(defaultSteps, { id: 'fixture-default' }, defaultSeq, defaultCtx);
check('缺少 optional 时按核心动作保护',
  defaultCtx.keep.has(defaultSteps[0]) && defaultCtx.optional.length === 0);

eq('精确阶段优先于 both（即使 both 的 priority 更高）',
  Ops.operationFor('fixture-priority', newOps('startup', ['fixture-priority', 'verina'])).id, 'p-high');
eq('同 priority 平分时保持模板顺序',
  Ops.operationFor('fixture-phases', newOps('startup', ['fixture-phases', 'verina'])).id, 'ph-exact');
eq('无精确阶段时回退 both',
  Ops.operationFor('fixture-priority', newOps('loop', ['fixture-priority', 'verina'])).id, 'p-both');
eq('待确认与未知入场条件被排除',
  Ops.operationFor('fixture-guards', newOps('startup', ['fixture-guards', 'verina'])).id, 'g-ok');
eq('requiresUltimate 在解放可用时可选用',
  Ops.operationFor('fixture-guards',
    newOps('startup', ['fixture-guards', 'verina'], { ultimateReady: true })).id, 'g-ultimate');
const guardKeepCtx = newOps('startup', ['fixture-guards', 'verina']);
guardKeepCtx.keep.add({ type: 'skill', charId: 'fixture-guards', action: 'ultimate' });
eq('keep 中已有的解放不能证明冷却结束或就绪',
  Ops.operationFor('fixture-guards', guardKeepCtx).id, 'g-ok');
eq('ultimate 入场条件不能由已有解放步骤满足',
  Ops.operationFor('fixture-entry-ultimate',
    (() => {
      const ctx = newOps('startup', ['fixture-entry-ultimate', 'verina']);
      ctx.keep.add({ type: 'skill', charId: 'fixture-entry-ultimate', action: 'ultimate' });
      return ctx;
    })()), null);
eq('ultimate 入场条件未满足时不选用',
  Ops.operationFor('fixture-entry-ultimate', newOps('startup', ['fixture-entry-ultimate', 'verina'])), null);
eq('ultimate 入场条件满足时才选用',
  Ops.operationFor('fixture-entry-ultimate',
    newOps('startup', ['fixture-entry-ultimate', 'verina'], { ultimateReady: true })).id, 'e-ultimate');

const optCtx = newOps('startup', ['fixture-optional', 'verina']);
const optSteps = [];
Ops.appendOperation(optSteps, { id: 'fixture-optional', name: '测试可选组' },
  Ops.operationFor('fixture-optional', optCtx), optCtx);
eq('可选组仍按模板顺序展开', actions(optSteps), ['normal', 'normal', 'ultimate', 'resonance']);
check('核心动作进入 keep',
  optCtx.keep.size === 3 && optSteps.filter(step => step.action !== 'ultimate')
    .every(step => optCtx.keep.has(step)));
check('可选组整组记录到 optional 且不保护',
  optCtx.optional.length === 1 && optCtx.optional[0].length === 1 &&
  optCtx.optional[0][0] === optSteps[2] && !optCtx.keep.has(optSteps[2]));
eq('每次展开记录 uses 有效条件',
  optCtx.uses, [{
    charId: 'fixture-optional', phase: 'startup', kind: 'basic', id: 'opt-core',
    visitNumber: 1, entryConditions: ['switch'], exitTarget: null,
    exitConditions: [], placement: null
  }]);

eq('未标记 short 的段落使用完整手法',
  Ops.operationFor('fixture-short', newOps('startup', ['fixture-short', 'verina'])).id, 'short-basic');
const shortStartup = Ops.operationFor('fixture-short',
  newOps('startup', ['fixture-short', 'verina'], { shortIds: ['fixture-short'] }));
eq('仅超时段落选择短版', shortStartup.id, 'short-short');
check('短版继承基础手法开局等待', shortStartup.prelude?.[0]?.duration === 2);
check('短版保留指定交接字段', shortStartup.exitTarget === 'main-output');
check('短版返回独立副本且不修改模板',
  vm.runInContext('(function (selected) {' +
    ' return selected !== CharacterOperations["fixture-short"].sequences[1] &&' +
    ' CharacterOperations["fixture-short"].sequences[1].prelude === undefined; })', sandbox)(shortStartup));
eq('另一段不受 short 标记影响',
  Ops.operationFor('fixture-short', newOps('loop', ['fixture-short', 'verina'])).id, 'short-basic');
eq('显式请求 short 时同样继承开局等待',
  Ops.operationFor('fixture-short',
    newOps('loop', ['fixture-short', 'verina'], { shortIds: ['fixture-short'] }), 'short')
    .prelude?.[0]?.duration, 2);

/* ---------- 4. 多次出场夹具 ---------- */

section('多次出场: 专属 visit / 过渡 / 补充 / 安全失败');

const lead = 'fixture-lead';
const duplicate = build([lead, 'fixture-buddy-ultimate'], 'loop', lead);
check('无过渡时第二次登场安全失败',
  duplicate.steps === null && /过渡/.test(duplicate.ctx.error) && /冷却/.test(duplicate.ctx.error),
  duplicate.ctx.error);

const transition = build([lead, 'fixture-buddy-transition'], 'loop', lead);
check('已核实过渡手法可完成第二次登场', Array.isArray(transition.steps));
eq('第二次登场使用过渡而非整套大招',
  transition.ctx.uses.filter(use => use.charId === 'fixture-buddy-transition')
    .map(use => use.kind + ':' + use.id),
  ['basic:bt-basic', 'transition:bt-transition']);
eq('过渡动作按模板展开',
  actions(transition.steps.filter(step => step.charId === 'fixture-buddy-transition')),
  ['ultimate', 'normal', 'echo']);

const filler = build([lead, 'fixture-buddy-filler'], 'loop', lead);
eq('再次切入选允许再入场的补充手法',
  filler.ctx.uses.filter(use => use.charId === 'fixture-buddy-filler')
    .map(use => use.kind + ':' + use.id),
  ['basic:bf-basic', 'filler:bf-reentry']);
check('before-loop 与禁止再入场的补充手法不被选用',
  !filler.ctx.uses.some(use => use.id === 'bf-before' || use.id === 'bf-no-reentry'));
const beforeLoop = build([lead, 'fixture-buddy-beforeloop'], 'loop', lead);
check('before-loop 补充手法不能用于再次切入',
  beforeLoop.steps === null && /过渡/.test(beforeLoop.ctx.error));

const shortMulti = build([lead, 'fixture-multi-buddy'], 'loop', lead);
eq('多次出场角色第二次登场不重复整套含大招手法',
  shortMulti.ctx.uses.filter(use => use.charId === 'fixture-multi-buddy')
    .map(use => use.kind + ':' + use.id),
  ['multi-visit:mb-multi', 'transition:mb-transition']);
check('基础含大招手法没有被重复展开',
  !shortMulti.ctx.uses.some(use => use.charId === 'fixture-multi-buddy' && use.kind === 'basic'));

const conditional = build(['fixture-cond-lead', 'fixture-buddy-transition'], 'loop', 'fixture-cond-lead');
check('未知资源条件不会被视为已满足',
  conditional.steps === null && /入场条件/.test(conditional.ctx.error), conditional.ctx.error);

const legacyLoop = build([lead, 'rover-aero', 'verina'], 'loop', lead);
check('无手法角色首次登场走默认展开回调',
  legacyLoop.steps !== null && actions(legacyLoop.steps.filter(step => step.charId === 'rover-aero'))
    .join(',') === 'echo,assist');
const legacyStartup = build([lead, 'rover-aero', 'verina'], 'startup', lead);
check('默认展开回调按阶段选择动作',
  actions(legacyStartup.steps.filter(step => step.charId === 'rover-aero')).join(',') === 'echo,jump');
const legacyRepeat = build([lead, 'rover-aero'], 'loop', lead);
check('默认展开不能替代再次切入的合法衔接',
  legacyRepeat.steps === null && /过渡/.test(legacyRepeat.ctx.error));

/* ---------- 5. 阶段隔离与实际 uses ---------- */

section('阶段隔离与实际 uses');

const sbStart = select(['fixture-phase-sb-lm', 'verina'], 'startup');
check('启动 basic 不会因循环有多次出场而选中多次出场',
  sbStart.multi === null && sbStart.error === null, sbStart.error);
eq('循环 multi-visit 只在循环阶段选中',
  select(['fixture-phase-sb-lm', 'verina'], 'loop').multi?.id, 'fixture-phase-sb-lm');
eq('启动阶段查询不到循环多次出场',
  Ops.operationFor('fixture-phase-sb-lm',
    newOps('startup', ['fixture-phase-sb-lm', 'verina']), 'multi-visit'), null);
const sbBuildStart = build(['fixture-phase-sb-lm', 'fixture-buddy-transition'],
  'startup', 'fixture-phase-sb-lm');
check('启动段展开不会借用循环多次出场',
  sbBuildStart.steps === null && /多次出场/.test(sbBuildStart.ctx.error), sbBuildStart.ctx.error);
const sbBuildLoop = build(['fixture-phase-sb-lm', 'fixture-buddy-transition'],
  'loop', 'fixture-phase-sb-lm');
check('循环段使用本段多次出场', Array.isArray(sbBuildLoop.steps));

const smStart = select(['fixture-phase-sm-lb', 'verina'], 'startup');
eq('启动多次出场只在启动阶段选中', smStart.multi?.id, 'fixture-phase-sm-lb');
const smLoop = select(['fixture-phase-sm-lb', 'verina'], 'loop');
check('循环 basic 不会因启动有多次出场而选中多次出场',
  smLoop.multi === null && smLoop.error === null, smLoop.error);
const smBuildStart = build(['fixture-phase-sm-lb', 'fixture-buddy-transition'],
  'startup', 'fixture-phase-sm-lb');
check('启动段使用本段多次出场', Array.isArray(smBuildStart.steps));
const smBuildLoop = build(['fixture-phase-sm-lb', 'fixture-buddy-transition'],
  'loop', 'fixture-phase-sm-lb');
check('循环段展开不会借用启动多次出场',
  smBuildLoop.steps === null && /多次出场/.test(smBuildLoop.ctx.error), smBuildLoop.ctx.error);

const basicCtx = newOps('startup', ['verina', 'sanhua']);
const basicSteps = [];
Ops.appendOperation(basicSteps, char('verina'), Ops.operationFor('verina', basicCtx), basicCtx);
eq('基础手法 uses 记录完整有效条件', basicCtx.uses[0], {
  charId: 'verina', phase: 'startup', kind: 'basic', id: 'verina-startup-default',
  visitNumber: 1, entryConditions: ['switch'], exitTarget: null,
  exitConditions: [], placement: null
});

const zhezhiUses = build(['zhezhi', 'carlotta'], 'startup', 'zhezhi').ctx.uses
  .filter(use => use.charId === 'zhezhi');
eq('折枝两次登场记录有效入场与交接条件', zhezhiUses.map(use => ({
  visitNumber: use.visitNumber,
  entryConditions: use.entryConditions,
  exitTarget: use.exitTarget,
  exitConditions: use.exitConditions,
  placement: use.placement
})), [
  { visitNumber: 1, entryConditions: ['switch'], exitTarget: null,
    exitConditions: ['switch'], placement: 'lead-first' },
  { visitNumber: 2, entryConditions: ['intro'], exitTarget: 'main-output',
    exitConditions: ['switch'], placement: 'lead-first' }
]);

const phoebeUses = build(['phoebe', 'shorekeeper', 'jiyan'], 'startup', 'phoebe').ctx.uses
  .filter(use => use.charId === 'phoebe');
eq('菲比首次登场不误触发末次交接',
  phoebeUses.map(use => [use.visitNumber, use.exitTarget]), [[1, null], [2, 'main-output']]);
check('菲比两次登场入场条件有效',
  phoebeUses.every(use => JSON.stringify(use.entryConditions) === JSON.stringify(['switch'])));

const jinhsiUses = build(['verina', 'jinhsi', 'sanhua'], 'startup', 'jinhsi').ctx.uses
  .filter(use => use.charId === 'jinhsi');
eq('今汐两次登场的有效条件与登场次数', jinhsiUses.map(use => ({
  kind: use.kind, visitNumber: use.visitNumber,
  entryConditions: use.entryConditions, exitTarget: use.exitTarget,
  exitConditions: use.exitConditions
})), [
  { kind: 'multi-visit', visitNumber: 1, entryConditions: ['intro'],
    exitTarget: null, exitConditions: [] },
  { kind: 'multi-visit', visitNumber: 2, entryConditions: ['intro'],
    exitTarget: null, exitConditions: [] }
]);

const handoffTwice = build(['fixture-handoff-twice', 'fixture-buddy-transition'],
  'loop', 'fixture-handoff-twice');
eq('同一角色两次交接按各次明确要求记录',
  handoffTwice.ctx.uses.filter(use => use.charId === 'fixture-handoff-twice')
    .map(use => use.exitTarget),
  ['main-output', null]);

const siCtx = newOps('startup', ['fixture-short-inherit', 'verina'],
  { shortIds: ['fixture-short-inherit'], ultimateReady: true });
const siSeq = Ops.operationFor('fixture-short-inherit', siCtx);
const siSteps = [];
Ops.appendOperation(siSteps, { id: 'fixture-short-inherit' }, siSeq, siCtx);
check('短版继承必要入场条件、交接、开局等待与解放条件',
  siSeq.entryConditions?.[0] === 'intro' && siSeq.exitConditions?.[0] === 'concerto-full' &&
  siSeq.exitTarget === 'main-output' && siSeq.prelude?.[0]?.duration === 3 &&
  siSeq.requiresUltimate === true && siSeq.entryHint === '需协奏就绪');
eq('短版 uses 记录继承后的有效条件', siCtx.uses[0], {
  charId: 'fixture-short-inherit', phase: 'startup', kind: 'short', id: 'si-short',
  visitNumber: 1, entryConditions: ['intro'], exitTarget: 'main-output',
  exitConditions: ['concerto-full'], placement: null
});
eq('短版继承 requiresUltimate 后仍需解放就绪',
  Ops.operationFor('fixture-short-inherit',
    newOps('startup', ['fixture-short-inherit', 'verina'],
      { shortIds: ['fixture-short-inherit'] })), null);

const stayCfg = newOps('loop', ['fixture-filler-rules', 'verina']);
const frBasic = CharOps['fixture-filler-rules'].sequences.find(entry => entry.id === 'fr-basic');
const frStay = CharOps['fixture-filler-rules'].sequences.find(entry => entry.id === 'fr-stay-ok');
const frReentry = CharOps['fixture-filler-rules'].sequences.find(entry => entry.id === 'fr-reentry-ok');
const staySteps = [];
Ops.appendOperation(staySteps, { id: 'fixture-filler-rules' }, frBasic, stayCfg,
  { kind: 'basic', id: 'fr-basic' });
Ops.appendOperation(staySteps, { id: 'fixture-filler-rules' }, frStay, stayCfg,
  { kind: 'filler', id: 'fr-stay-ok', mode: 'stay' });
Ops.appendOperation(staySteps, { id: 'fixture-filler-rules' }, frStay, stayCfg,
  { kind: 'filler', id: 'fr-stay-ok', mode: 'stay' });
Ops.appendOperation(staySteps, { id: 'fixture-filler-rules' }, frReentry, stayCfg,
  { kind: 'filler', id: 'fr-reentry-ok', mode: 'reentry' });
eq('留场补时不增加登场次数，重新切入才增加',
  stayCfg.uses.map(use => [use.kind, use.visitNumber]),
  [['basic', 1], ['filler', 1], ['filler', 1], ['filler', 2]]);
eq('留场补时的有效入场条件为空', stayCfg.uses[1].entryConditions, []);
check('留场补时保留 placement', stayCfg.uses[1].placement === 'before-loop');

/* ---------- 6. canUseFiller ---------- */

section('canUseFiller: 留场与重新切入');

const fillerOf = id => CharOps['fixture-filler-rules'].sequences.find(entry => entry.id === id);
const stayContext = over => Object.assign({
  mode: 'stay', activeId: 'fixture-filler-rules', charId: 'fixture-filler-rules',
  ids: ['fixture-filler-rules', 'verina'], phase: 'startup', ultimateReady: false
}, over || {});
const reentryContext = over => Object.assign({
  mode: 'reentry', activeId: 'verina', charId: 'fixture-filler-rules',
  ids: ['fixture-filler-rules', 'verina'], phase: 'startup', ultimateReady: false
}, over || {});

const stayOk = Ops.canUseFiller(fillerOf('fr-stay-ok'), stayContext());
check('无入场要求的 before-loop 补充手法可以留场', stayOk.ok === true, stayOk.reason);
const stayIntro = Ops.canUseFiller(fillerOf('fr-stay-intro'), stayContext());
check('需要变奏入场的补充手法不能原地留场',
  stayIntro.ok === false && /入场|变奏|切入/.test(stayIntro.reason), stayIntro.reason);
const staySwitch = Ops.canUseFiller(fillerOf('fr-stay-switch'), stayContext());
check('需要普通切入的补充手法不能原地留场',
  staySwitch.ok === false && /入场|切入/.test(staySwitch.reason), staySwitch.reason);
const stayOther = Ops.canUseFiller(fillerOf('fr-stay-ok'), stayContext({ activeId: 'verina' }));
check('非当前站场角色不能留场补时', stayOther.ok === false);
const stayUltimate = Ops.canUseFiller(fillerOf('fr-stay-ultimate'), stayContext());
check('留场补充手法需要解放就绪时不能凭已有解放判断',
  stayUltimate.ok === false && /解放/.test(stayUltimate.reason), stayUltimate.reason);
check('解放明确就绪后允许留场补充',
  Ops.canUseFiller(fillerOf('fr-stay-ultimate'), stayContext({ ultimateReady: true })).ok === true);
check('阶段不匹配的补充手法被拒用',
  Ops.canUseFiller(fillerOf('fr-startup-only'), stayContext({ phase: 'loop' })).ok === false);
check('未核实补充手法被拒用',
  Ops.canUseFiller(fillerOf('fr-pending'), reentryContext()).ok === false);
check('非补充手法被拒用', Ops.canUseFiller(fillerOf('fr-basic'), stayContext()).ok === false);
check('缺少上下文被拒用', Ops.canUseFiller(fillerOf('fr-stay-ok'), null).ok === false);

check('显式 allowReentry 的补充手法可再次切入',
  Ops.canUseFiller(fillerOf('fr-reentry-ok'), reentryContext()).ok === true);
check('需要普通切入的补充手法可以在离场后切回',
  Ops.canUseFiller(fillerOf('fr-reentry-switch'), reentryContext()).ok === true);
check('未声明 allowReentry 时不能再次切入',
  Ops.canUseFiller(fillerOf('fr-reentry-no-flag'), reentryContext()).ok === false);
check('before-loop 补充手法不能用于再次切入',
  Ops.canUseFiller(fillerOf('fr-reentry-before'), reentryContext()).ok === false);
check('角色仍在场时不能按再次切入处理',
  Ops.canUseFiller(fillerOf('fr-reentry-ok'),
    reentryContext({ activeId: 'fixture-filler-rules' })).ok === false);
check('需要解放的再次切入在未确认时被拒用',
  Ops.canUseFiller(fillerOf('fr-reentry-ultimate'), reentryContext()).ok === false);
check('解放明确就绪后允许再次切入',
  Ops.canUseFiller(fillerOf('fr-reentry-ultimate'),
    reentryContext({ ultimateReady: true })).ok === true);
const reentryUnknown = Ops.canUseFiller(fillerOf('fr-reentry-unknown'), reentryContext());
check('未知资源条件不会被当成已满足',
  reentryUnknown.ok === false && /无法确认|energy-full/.test(reentryUnknown.reason),
  reentryUnknown.reason);
check('角色不在队伍中时不能切回',
  Ops.canUseFiller(fillerOf('fr-reentry-ok'),
    reentryContext({ charId: 'sanhua' })).ok === false);

/* ---------- 7. 真实角色多次出场 ---------- */

section('真实角色多次出场、交错与交接');

const jinhsiRun = build(['verina', 'jinhsi', 'sanhua'], 'startup', 'jinhsi');
eq('今汐队交替出场顺序', switches(jinhsiRun.steps), ['verina', 'jinhsi', 'sanhua', 'jinhsi']);
eq('今汐两次登场的动作保持专属分段', visitsOf(jinhsiRun.steps, 'jinhsi').map(actions),
  [['ultimate', 'resonance:enhanced-resonance1', 'normal', 'normal', 'normal', 'normal',
    'echo', 'resonance:enhanced-resonance3'],
    ['resonance:enhanced-resonance1', 'normal', 'normal', 'normal', 'normal',
      'resonance:enhanced-resonance3']]);
eq('按角色分别记录登场次数',
  ['verina', 'jinhsi', 'sanhua'].map(id => jinhsiRun.ctx.uses.filter(use => use.charId === id).length),
  [1, 2, 1]);
check('今汐两次变奏入场提示保留',
  jinhsiRun.steps.filter(step => step.type === 'switch' && step.to === 'jinhsi')
    .every(step => step.hint === '变奏入场（需协奏就绪）'));
check('今汐可选解放整组进入 optional', jinhsiRun.ctx.optional.length === 1);

const changliStart = build(['changli', 'verina', 'sanhua'], 'startup', 'changli');
eq('长离固定首出', switches(changliStart.steps), ['changli', 'verina', 'changli', 'sanhua']);
eq('长离启动两段专属动作', visitsOf(changliStart.steps, 'changli').map(actions),
  [['resonance', 'normal'],
    ['normal', 'resonance', 'echo', 'normal', 'resonance', 'normal', 'heavy', 'ultimate', 'heavy']]);
eq('长离启动首段普通切入、次段变奏提示',
  changliStart.steps.filter(step => step.type === 'switch' && step.to === 'changli')
    .map(step => step.hint || ''),
  ['', '变奏入场（需协奏就绪）']);
const changliLoop = build(['changli', 'verina', 'sanhua'], 'loop', 'changli');
eq('长离循环两段专属动作', visitsOf(changliLoop.steps, 'changli').map(actions),
  [['normal', 'resonance', 'normal'],
    ['normal', 'resonance', 'echo', 'normal', 'heavy', 'ultimate', 'heavy']]);
check('长离循环两次变奏提示',
  changliLoop.steps.filter(step => step.type === 'switch' && step.to === 'changli')
    .every(step => step.hint === '变奏入场（需协奏就绪）'));

const zhezhiRun = build(['zhezhi', 'carlotta'], 'loop', 'zhezhi');
eq('折枝与珂莱塔双多次交错顺序', switches(zhezhiRun.steps),
  ['zhezhi', 'carlotta', 'zhezhi', 'carlotta']);
eq('折枝两段专属动作', visitsOf(zhezhiRun.steps, 'zhezhi').map(actions),
  [['ultimate'],
    ['resonance', 'normal', 'resonance:enhanced-resonance',
      'resonance:enhanced-resonance', 'resonance:enhanced-resonance']]);
eq('珂莱塔首段普通切入、次段变奏',
  zhezhiRun.steps.filter(step => step.type === 'switch' && step.to === 'carlotta')
    .map(step => Boolean(step.hint)),
  [false, true]);
check('指定交接主C时不出现未确认提示',
  !zhezhiRun.steps.some(step => step.hint?.includes('主C未确认')));
const zhezhiNoMain = build(['zhezhi', 'verina', 'sanhua'], 'startup', 'zhezhi');
check('缺少主C时保留未确认提示',
  zhezhiNoMain.steps.filter(step => step.type === 'switch').at(-1).hint?.includes('主C未确认'));

const mixed = build(['jinhsi', 'camellya', 'verina'], 'loop', 'jinhsi');
eq('两位多次出场角色与第三位队员交错', switches(mixed.steps),
  ['verina', 'jinhsi', 'camellya', 'jinhsi', 'camellya']);
eq('交错时两套多次出场手法动作数保持',
  ['jinhsi', 'camellya'].map(id =>
    mixed.steps.filter(step => step.charId === id && step.type === 'skill').length),
  [14, 18]);

const galbrenaRun = build(['galbrena', 'verina', 'sanhua'], 'startup', 'galbrena');
eq('固定首出保持在第一步', switches(galbrenaRun.steps)[0], 'galbrena');
const galbrenaEntries = galbrenaRun.steps
  .filter(step => step.type === 'switch' && step.to === 'galbrena');
check('嘉贝莉娜首段普通切入、次段变奏',
  !galbrenaEntries[0].hint && galbrenaEntries[1].hint === '变奏入场（需协奏就绪）');
check('嘉贝莉娜打三枪输入保留',
  galbrenaRun.steps.find(step => step.charId === 'galbrena' && step.action === 'heavy')
    ?.input === 'Mouse0');

const repeated = build(['verina', 'jinhsi'], 'loop', 'jinhsi');
check('真实角色无过渡时安全失败并给出原因',
  repeated.steps === null && /过渡/.test(repeated.ctx.error) && /冷却/.test(repeated.ctx.error),
  repeated.ctx.error);

/* ---------- 6. selectMulti ---------- */

section('多次出场选择与旧限制');

function select(ids, phase) {
  const ctx = newOps(phase || 'startup', ids);
  return Object.assign(Ops.selectMulti(teamChars(ids), ctx), { ctx });
}

eq('单个多次出场角色直接当选', select(['verina', 'jinhsi', 'sanhua']).multi?.id, 'jinhsi');
eq('固定首出角色优先成为主出场', select(['jinhsi', 'changli']).multi?.id, 'changli');
eq('双多次角色交错不报错', select(['jinhsi', 'changli']).error, null);
const twoLead = select(['phoebe', 'zhezhi']);
check('两个固定首出角色无法同时安排',
  twoLead.multi === null && /顺序/.test(twoLead.error) && /顺序/.test(twoLead.ctx.error));
const twoPlain = select(['jinhsi', 'camellya']);
check('两人队两位非固定首出多次角色被拒绝',
  twoPlain.multi === null && /顺序/.test(twoPlain.error));
eq('三人队两位多次角色仍可取第一位',
  select(['jinhsi', 'camellya', 'verina']).multi?.id, 'jinhsi');
eq('珂莱塔与折枝保留指定交接', select(['carlotta', 'zhezhi']).multi?.id, 'zhezhi');
const noMulti = select(['verina', 'sanhua']);
check('无多次出场角色返回空选择', noMulti.multi === null && noMulti.error === null);
const missing = Ops.selectMulti(teamChars(['verina']), null);
check('缺少上下文返回错误而不抛异常',
  missing.multi === null && typeof missing.error === 'string' && missing.error.length > 0);

/* ---------- 7. 模板不可变 ---------- */

section('模板不可变');

const repeatA = build(['zhezhi', 'carlotta'], 'startup', 'zhezhi');
const repeatB = build(['zhezhi', 'carlotta'], 'startup', 'zhezhi');
eq('重复生成的步骤完全一致', JSON.stringify(repeatA.steps), JSON.stringify(repeatB.steps));
eq('重复生成的 uses 完全一致', JSON.stringify(repeatA.ctx.uses), JSON.stringify(repeatB.ctx.uses));
check('重复生成不共享可变步骤对象', repeatA.steps[0] !== repeatB.steps[0]);

eq('真实角色模板在全部操作后保持不变',
  vm.runInContext(originalSnapshotExpr, sandbox), originalSnapshot);
eq('夹具模板在全部操作后保持不变',
  vm.runInContext(fixtureSnapshotExpr, sandbox), fixtureSnapshot);

/* ---------- 汇总 ---------- */

console.log('\n' + '-'.repeat(56));
console.log(`rotation-operations 单测: ${pass + fail} 项 · 通过 ${pass} · 失败 ${fail}`);
console.log('-'.repeat(56));
process.exit(fail ? 1 : 0);
