#!/usr/bin/env node
/* ============================================================
 * 纯逻辑单测 · E1 按键谱分组（js/timeline-keys.js）
 *
 * 覆盖: 出场顺序分组 / 重复出场 / 连续切人 / 连续普攻紧凑 /
 *       重击长按 / 双键闪避备选 / 自定义与容错键 / F10 /
 *       注释 / 空段 / 缺包 / 无效目标 / 原始索引与 v4 参数
 * 运行: node tests/unit/timeline-keys.test.js
 * ============================================================ */

'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const ROOT = path.resolve(__dirname, '..', '..');
const team = ['camellya', 'sanhua', 'shorekeeper'];
const sandbox = vm.createContext({});
for (const file of [
  'data/constants.js', 'data/mechanics.js', 'data/characters.js', 'data/character-kits.js',
  'data/character-index.js', 'js/axis-v4.js', 'js/step-model.js', 'js/axis-file.js',
  'js/simulator.js', 'js/timeline-keys.js'
]) {
  vm.runInContext(fs.readFileSync(path.join(ROOT, file), 'utf8'), sandbox, { filename: file });
}
const { TimelineKeys } = vm.runInContext('({ TimelineKeys })', sandbox);

const skill = (charId, action, extra) => Object.assign({
  type: 'skill', charId, action: action || 'normal'
}, extra || {});
const swap = (to, extra) => Object.assign({ type: 'switch', to }, extra || {});
const note = (text, extra) => Object.assign({ type: 'note', text }, extra || {});
const flat = model => model.groups.flatMap(group => group.steps);

const deepEqual = (actual, expected) => assert.deepEqual(structuredClone(actual), expected);

let passed = 0;
function check(name, fn) {
  fn();
  passed += 1;
  console.log('  \u2713 ' + name);
}

check('空段返回空分组；不虚构角色或步骤', () => {
  const model = TimelineKeys.project('loop', [], team);
  assert.equal(model.segment, 'loop');
  deepEqual(model.groups, []);
  assert.equal(model.totalSteps, 0);
});

check('通用样例循环轴按出场顺序分为守岸人 / 散华 / 椿三组，第 8 步为椿 E', () => {
  const loop = [
    swap('shorekeeper'), skill('shorekeeper', 'resonance'), skill('shorekeeper', 'ultimate'),
    swap('sanhua'), skill('sanhua', 'resonance'), skill('sanhua', 'ultimate'),
    swap('camellya'), skill('camellya', 'resonance'), skill('camellya', 'echo'),
    skill('camellya', 'ultimate')
  ];
  const model = TimelineKeys.project('loop', loop, team);
  deepEqual(model.charOrder, ['shorekeeper', 'sanhua', 'camellya']);
  deepEqual(model.groups.map(g => [g.name, g.slot, g.known, g.inTeam, g.missing]), [
    ['守岸人', 3, true, true, false],
    ['散华', 2, true, true, false],
    ['椿', 1, true, true, false]
  ]);
  deepEqual(model.groups.map(g => g.steps.map(e => e.index)), [[0, 1, 2], [3, 4, 5], [6, 7, 8, 9]]);
  deepEqual(flat(model).map(e => e.keyLabel), [
    '3', 'E', 'R', '2', 'E', 'R', '1', 'E', 'Q', 'R'
  ]);
  deepEqual(flat(model).map(e => e.label), [
    '切换', '共鸣', '解放', '切换', '共鸣', '解放', '切换', '共鸣', '声骸', '解放'
  ]);
  const eighth = model.groups[2].steps[1];
  assert.equal(eighth.index, 7);
  assert.equal(eighth.segment, 'loop');
  assert.equal(eighth.charId, 'camellya');
  assert.equal(eighth.action, 'resonance');
  assert.equal(eighth.keyLabel, 'E');
  assert.equal(eighth.fullLabel, '椿 · 共鸣');
});

check('启动轴无切人首步仍归入守岸人组，键位按默认解析', () => {
  const startup = ['normal', 'resonance', 'echo', 'ultimate'].map(a => skill('shorekeeper', a));
  const model = TimelineKeys.project('startup', startup, team);
  assert.equal(model.groups.length, 1);
  const g = model.groups[0];
  assert.equal(g.name, '守岸人');
  deepEqual(g.steps.map(e => e.index), [0, 1, 2, 3]);
  deepEqual(g.steps.map(e => e.keyLabel), ['LMB', 'E', 'Q', 'R']);
  deepEqual(g.steps.map(e => e.label), ['普攻', '共鸣', '声骸', '解放']);
  assert.ok(g.steps.every(e => e.segment === 'startup' && !e.isSwitch));
});

check('角色离场再回来新起一组；直接跨角色写技能也按实际角色分组', () => {
  const model = TimelineKeys.project('loop', [
    skill('camellya', 'normal'),
    swap('sanhua'), skill('sanhua', 'resonance'),
    swap('camellya'), skill('camellya', 'normal'),
    skill('shorekeeper', 'echo')
  ], team);
  deepEqual(model.charOrder, ['camellya', 'sanhua', 'camellya', 'shorekeeper']);
  deepEqual(model.groups.map(g => g.steps.map(e => e.index)), [[0], [1, 2], [3, 4], [5]]);
});

check('连续切人各自成组并保留独立步骤，切人键归目标角色', () => {
  const model = TimelineKeys.project('loop', [
    swap('sanhua', { input: 'KeyG' }), swap('camellya'), swap('shorekeeper')
  ], team);
  deepEqual(model.charOrder, ['sanhua', 'camellya', 'shorekeeper']);
  deepEqual(model.groups.map(g => g.steps.map(e => e.index)), [[0], [1], [2]]);
  deepEqual(flat(model).map(e => e.keyLabel), ['G', '1', '3']);
  assert.ok(flat(model).every(e => e.isSwitch && e.action === 'switch' && e.label === '切换'));
});

check('注释不改变在场角色；段首与纯注释段有独立注释组', () => {
  const leading = TimelineKeys.project('loop', [note('前置'), skill('camellya', 'normal')], team);
  assert.equal(leading.groups.length, 2);
  assert.equal(leading.groups[0].isNote, true);
  assert.equal(leading.groups[0].charId, null);
  assert.equal(leading.groups[0].name, '注释');
  deepEqual(leading.groups[0].steps.map(e => e.index), [0]);
  assert.equal(leading.groups[1].charId, 'camellya');
  deepEqual(leading.groups[1].steps.map(e => e.index), [1]);

  const between = TimelineKeys.project('loop', [
    swap('sanhua'), note('等 E 冷却'), skill('sanhua', 'resonance'), note(''),
    skill('sanhua', 'ultimate')
  ], team);
  assert.equal(between.groups.length, 1);
  deepEqual(between.groups[0].steps.map(e => e.index), [0, 1, 2, 3, 4]);
  const middle = between.groups[0].steps[1];
  assert.equal(middle.isNote, true);
  assert.equal(middle.label, '等 E 冷却');
  deepEqual(middle.keys, []);
  assert.equal(middle.fullLabel, '等 E 冷却');

  const only = TimelineKeys.project('loop', [note('A'), note('B')], team);
  assert.equal(only.groups.length, 1);
  assert.equal(only.groups[0].isNote, true);
  deepEqual(only.groups[0].steps.map(e => e.index), [0, 1]);

  const change = TimelineKeys.project('loop', [
    skill('camellya', 'normal'), note('转场'), skill('sanhua', 'normal')
  ], team);
  deepEqual(change.charOrder, ['camellya', 'sanhua']);
  deepEqual(change.groups.map(g => g.steps.map(e => e.index)), [[0, 1], [2]]);
});

check('连续普攻保留每一步并用 compact 标记后续步骤，重击会打断紧凑段', () => {
  const normals = Array.from({ length: 4 }, () => skill('camellya', 'normal'));
  const run = TimelineKeys.project('loop', normals, team);
  assert.equal(run.groups.length, 1);
  deepEqual(run.groups[0].steps.map(e => e.index), [0, 1, 2, 3]);
  deepEqual(run.groups[0].steps.map(e => e.compact), [false, true, true, true]);
  assert.ok(run.groups[0].steps.every(e => e.label === '普攻' && e.keyLabel === 'LMB'));

  const mixed = TimelineKeys.project('loop', [
    skill('camellya', 'normal'), skill('camellya', 'normal'),
    skill('camellya', 'heavy'), skill('camellya', 'normal'), skill('camellya', 'normal')
  ], team);
  deepEqual(mixed.groups[0].steps.map(e => e.compact), [false, true, false, false, true]);
  assert.equal(mixed.groups[0].steps[2].heavy, true);
});

check('重击长按、双键闪避备选、容错键、自定义键与 F10 正确展示为独立步骤', () => {
  const model = TimelineKeys.project('loop', [
    skill('camellya', 'heavy', { holdMs: 350 }),
    skill('camellya', 'dodge'),
    skill('camellya', 'resonance', { input: 'KeyT' }),
    skill('camellya', 'resonance', { inputs: ['KeyT', 'F10'] }),
    skill('camellya', 'resonance', { params: { input: 'F10', hint: '手动确认' } }),
    skill('camellya', 'assist'),
    swap('sanhua', { input: 'KeyG' })
  ], team);
  const steps = flat(model);
  const heavy = steps[0];
  assert.equal(heavy.label, '重击');
  assert.equal(heavy.heavy, true);
  assert.equal(heavy.holdMs, 350);
  assert.equal(heavy.keyLabel, 'LMB');
  assert.equal(heavy.duration, 0.3);

  const dodge = steps[1];
  assert.equal(dodge.label, '闪避');
  assert.equal(dodge.keyLabel, 'Shift / RMB');
  deepEqual(dodge.keys, ['Shift', 'RMB']);
  assert.equal(dodge.index, 1);
  assert.equal(steps.filter(e => e.action === 'dodge').length, 1);

  const custom = steps[2];
  assert.equal(custom.keyLabel, 'T');
  deepEqual(custom.keys, ['T']);
  const extra = steps[3];
  assert.equal(extra.keyLabel, 'T / F10');
  deepEqual(extra.keys, ['T', 'F10']);
  const manual = steps[4];
  assert.equal(manual.keyLabel, 'F10');
  deepEqual(manual.keys, ['F10']);
  const assist = steps[5];
  assert.equal(assist.action, 'assist');
  deepEqual(assist.keys, []);
  assert.equal(assist.keyLabel, '');
  const customSwitch = steps[6];
  assert.equal(customSwitch.label, '切换');
  assert.equal(customSwitch.keyLabel, 'G');
  assert.equal(customSwitch.charId, 'sanhua');
});

check('缺包、队外与无效目标保持步骤与原始索引，缺图/缺名可回退', () => {
  const model = TimelineKeys.project('loop', [
    swap('ghost-x'), skill('ghost-x', 'resonance'),
    swap(''), skill('yinlin', 'resonance'),
    { type: 'skill', action: 'normal' }
  ], ['camellya', 'ghost-x']);

  const ghost = model.groups[0];
  assert.equal(ghost.charId, 'ghost-x');
  assert.equal(ghost.name, 'ghost-x');
  assert.equal(ghost.missing, true);
  assert.equal(ghost.inTeam, true);
  deepEqual(ghost.steps.map(e => e.index), [0, 1]);
  assert.ok(ghost.steps.every(e => e.missing));

  const empty = model.groups[1];
  assert.equal(empty.charId, '');
  assert.equal(empty.name, '未指定角色');
  assert.equal(empty.missing, false);
  assert.equal(empty.inTeam, false);
  assert.equal(empty.steps[0].index, 2);

  const out = model.groups[2];
  assert.equal(out.charId, 'yinlin');
  assert.equal(out.name, '吟霖');
  assert.equal(out.known, true);
  assert.equal(out.inTeam, false);
  assert.equal(out.missing, false);
  assert.equal(out.steps[0].index, 3);

  const noTarget = model.groups[3];
  assert.equal(noTarget.charId, '');
  assert.equal(noTarget.steps[0].index, 4);
  deepEqual(flat(model).map(e => e.index), [0, 1, 2, 3, 4]);
});

check('keyLabel 解析可注入自定义映射，keys 拆分备选键', () => {
  const model = TimelineKeys.project('loop', [
    skill('camellya', 'normal'), swap('sanhua'), skill('camellya', 'dodge')
  ], team, { keyLabel: (step, t) => step.type === 'switch' ? 'G' : (step.action === 'dodge' ? 'Shift / RMB' : 'K') });
  deepEqual(flat(model).map(e => e.keyLabel), ['K', 'G', 'Shift / RMB']);
  deepEqual(flat(model).map(e => e.keys), [['K'], ['G'], ['Shift', 'RMB']]);
});

check('只读投影：不修改步骤对象、原数组与 v4 字段', () => {
  const steps = [
    skill('camellya', 'resonance', {
      hint: '等声骸', duration: 1.4,
      params: { input: 'KeyT', hint: '参数批注', duration: 1.4 },
      anchor: 'burst', condition: 'ready'
    }),
    note('等待'),
    swap('sanhua')
  ];
  const before = JSON.stringify(steps);
  const frozen = steps.map(item => Object.freeze(item));
  const model = TimelineKeys.project('loop', frozen, team);
  assert.equal(JSON.stringify(steps), before);
  assert.equal(model.groups[0].steps[0].keyLabel, 'T');
  assert.equal(model.groups[0].steps[0].duration, 1.4);
  assert.equal(model.groups[0].steps[1].label, '等待');
  assert.equal(model.groups[1].steps[0].index, 2);
});

check('200 步长轴：交替角色不合并、连续普攻保持 200 个独立索引', () => {
  const alternating = Array.from({ length: 200 }, (_, i) =>
    skill(i % 2 ? 'sanhua' : 'camellya', 'normal'));
  const many = TimelineKeys.project('loop', alternating, team);
  assert.equal(many.groups.length, 200);
  assert.equal(many.groups[199].charId, 'sanhua');
  deepEqual(many.groups[199].steps.map(e => e.index), [199]);
  assert.equal(flat(many).length, 200);

  const same = Array.from({ length: 200 }, () => skill('camellya', 'normal'));
  const run = TimelineKeys.project('loop', same, team);
  assert.equal(run.groups.length, 1);
  assert.equal(run.groups[0].steps.length, 200);
  deepEqual(run.groups[0].steps.map(e => e.index), Array.from({ length: 200 }, (_, i) => i));
  assert.equal(run.groups[0].steps.filter(e => e.compact).length, 199);
  assert.equal(run.groups[0].steps[199].index, 199);
});

console.log('\n' + '-'.repeat(56));
console.log(`按键谱分组单测: ${passed} 项 · 通过 ${passed} · 失败 0`);
console.log('-'.repeat(56));
