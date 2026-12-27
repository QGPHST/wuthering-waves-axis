#!/usr/bin/env node
/* 三人分轨纯逻辑测试。加载正式角色表、模拟器与 Timeline，无需浏览器。 */
'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const vm = require('node:vm');

const team = Object.freeze(['camellya', 'sanhua', 'shorekeeper']);
const [camellya, sanhua, shorekeeper] = team;
const sandbox = vm.createContext({ App: { getTeam: () => team } });
for (const file of [
  'data/constants.js', 'data/mechanics.js', 'data/characters.js', 'data/character-kits.js',
  'data/character-index.js', 'js/simulator.js', 'js/timeline-lanes.js', 'js/timeline.js'
]) {
  const url = pathToFileURL(path.resolve(__dirname, '../..', file));
  vm.runInContext(fs.readFileSync(url, 'utf8'), sandbox, { filename: url.href });
}
const { Timeline, TimelineLanes, Simulator, CHARACTER_MAP } = vm.runInContext('({ Timeline, TimelineLanes, Simulator, CHARACTER_MAP })', sandbox);
const skill = (charId, action = 'normal') => ({ type: 'skill', charId, action });
const swap = to => ({ type: 'switch', to });
const note = { type: 'note', text: '等待' };
const startupSteps = ['normal', 'resonance', 'echo', 'ultimate'].map(action => skill(shorekeeper, action));
const loopSteps = [
  swap(shorekeeper), skill(shorekeeper, 'resonance'), skill(shorekeeper, 'ultimate'),
  swap(sanhua), skill(sanhua, 'resonance'), skill(sanhua, 'ultimate'),
  swap(camellya), skill(camellya, 'resonance'), skill(camellya, 'echo'), skill(camellya, 'ultimate')
];

let passed = 0;
function check(name, fn) {
  fn();
  passed++;
  console.log('  ✓ ' + name);
}

// 跨 vm 比较时只转换原型，不把 undefined 或非有限值静默转成 null。
function equal(actual, expected) {
  assert.deepEqual(structuredClone(actual), expected);
}

check('空段保留槽位，空队没有虚构的角色或步骤', () => {
  Timeline.load({});
  equal(Timeline.getLanes('loop', []), {
    segment: 'loop', rows: [], columns: [], links: [], notes: [], unassigned: [], totalTime: 0
  });
  equal(Timeline.getLanes('startup', [sanhua]).rows,
    [{ slot: 1, charId: sanhua, missing: false, indices: [] }]);
  assert.throws(() => Timeline.getLanes('other'), /未知轴段/);
});

check('单人连续普攻和重复引用各占一列，零耗时步骤也有原索引', () => {
  const attack = skill(camellya);
  Timeline.load({ loopSteps: [attack, attack, { ...attack, duration: 0 }, attack] });
  const p = Timeline.getLanes('loop', [camellya]);
  equal(p.rows[0].indices, [0, 1, 2, 3]);
  equal(p.columns.map(c => [c.index, c.start]), [[0, 0], [1, 0.2], [2, 0.4], [3, 0.4]]);
  equal(p.links.map(l => l.type), ['continue', 'continue', 'continue']);
});

check('双人按槽位归行，注释独立计时，切人连接到目标角色', () => {
  Timeline.load({ loopSteps: [
    skill(camellya), { ...note, to: sanhua }, { ...swap(sanhua), charId: camellya }, skill(sanhua)
  ] });
  const p = Timeline.getLanes('loop', [sanhua, camellya]);
  equal(p.rows.map(r => r.indices), [[2, 3], [0]]);
  equal(p.notes, [1]);
  equal(p.columns.map(c => c.row), [1, null, 0, 0]);
  assert.equal(p.columns[2].start, 0.7);
  equal(p.links, [{ from: 0, to: 2, type: 'switch' }, { from: 2, to: 3, type: 'continue' }]);
});

check('三人样例的两段分别从零开始，循环第八步对应椿的 E', () => {
  Timeline.load({ startupSteps, loopSteps });
  const startup = Timeline.getLanes('startup');
  const loop = Timeline.getLanes();
  assert.equal(loop.segment, 'loop');
  equal(startup.rows.map(r => r.indices), [[], [], [0, 1, 2, 3]]);
  equal(loop.rows.map(r => r.indices), [[6, 7, 8, 9], [3, 4, 5], [0, 1, 2]]);
  equal(loop.links.filter(l => l.type === 'switch').map(l => [l.from, l.to]), [[2, 3], [5, 6]]);
  equal([startup.columns[0].start, loop.columns[0].start], [0, 0]);
  const eighth = loop.columns[7];
  equal([eighth.index, eighth.charId, eighth.row, loopSteps[eighth.index].action], [7, camellya, 0, 'resonance']);
  assert.ok(Math.abs(eighth.start - 10.3) < 1e-9);
});

check('连续切人分别保留，直接跨角色写入技能不补切人线', () => {
  Timeline.load({ startupSteps: [swap(sanhua), swap(camellya), skill(sanhua), skill(sanhua)] });
  const p = Timeline.getLanes();
  equal(p.columns.map(c => c.type), ['switch', 'switch', 'skill', 'skill']);
  equal(p.links, [{ from: 0, to: 1, type: 'switch' }, { from: 2, to: 3, type: 'continue' }]);
});

check('缺包仍保留原 ID 与槽位，补回后复用相同步骤', () => {
  const id = 'test-lanes-character';
  const members = [camellya, null, id];
  Timeline.load({ loopSteps: [swap(id), skill(id)] });
  equal(Timeline.getLanes('loop', members).rows[2], { slot: 3, charId: id, missing: true, indices: [0, 1] });
  CHARACTER_MAP[id] = { id };
  equal(Timeline.getLanes('loop', members).rows[2], { slot: 3, charId: id, missing: false, indices: [0, 1] });
  delete CHARACTER_MAP[id];
});

check('队外角色与无效目标不挤占现有行，也不跨过未知动作连线', () => {
  Timeline.load({ loopSteps: [skill(sanhua), swap('unknown'), skill(sanhua), skill(camellya), swap('')] });
  const p = Timeline.getLanes('loop', [sanhua]);
  equal(p.unassigned, [1, 3, 4]);
  equal(p.columns.map(c => c.charId), [sanhua, 'unknown', sanhua, camellya, '']);
  equal(p.rows[0].indices, [0, 2]);
  equal(p.links, []);
});

check('默认耗时、自定义耗时及上下限与模拟快照一致', () => {
  const steps = [skill(camellya, 'heavy'), { ...note, duration: -1 }, { ...swap(sanhua), duration: 0.75 },
    { ...skill(sanhua), duration: 99 }, skill(sanhua, 'jump'), skill(sanhua, 'dodge')];
  Timeline.load({ loopSteps: steps });
  const sim = Simulator.simulate(steps, team);
  const p = Timeline.getLanes();
  equal(p.columns.map(c => c.duration), [0.3, 0, 0.75, 60, 0.3, 0.3]);
  equal(p.columns.map(c => c.start), structuredClone(sim.snapshots.map(s => s.start)));
  assert.equal(p.totalTime, sim.totalTime);
});

check('满段与超长旧草稿不被截断，逐列对应原始索引', () => {
  for (const count of [200, 201]) {
    const steps = Array.from({ length: count }, (_, i) => skill(team[i % 3]));
    Timeline.load({ loopSteps: steps });
    const p = Timeline.getLanes();
    assert.equal(p.columns.length, count);
    p.columns.forEach((c, i) => equal([c.index, c.row], [i, i % 3]));
  }
});

check('改时长、撤销和重做后重新计算后续起点，不串段', () => {
  Timeline.load({ startupSteps, loopSteps });
  const before = Timeline.getLanes();
  Timeline.setSteps(loopSteps.map((s, i) => i === 7 ? { ...s, duration: 3.6 } : s));
  const after = Timeline.getLanes();
  assert.ok(Math.abs(after.columns[8].start - before.columns[8].start - 2) < 1e-9);
  Timeline.undo();
  assert.deepEqual(Timeline.getLanes(), before);
  Timeline.redo();
  assert.deepEqual(Timeline.getLanes(), after);
  equal(Timeline.getStartupSteps(), startupSteps);
});

check('只读投影保留双段原对象、选区、重做历史和 v4 字段，不触发变更', () => {
  const custom = Object.freeze({
    ...skill(camellya, 'dodge'), inputs: Object.freeze(['ShiftLeft', 'Mouse2']),
    anchor: 'evade', condition: 'ready', hint: '闪避'
  });
  const start = Object.freeze([custom, Object.freeze({ ...note })]);
  Timeline.load({ startupSteps: start, loopSteps }, { active: 'startup' });
  const initial = Timeline.getLanes();
  assert.equal(Timeline.getStartupSteps()[0], custom);
  Timeline.appendStep(note);
  Timeline.undo();
  Timeline.toggleSelection('startup', 0);
  const original = Timeline.getAllSteps();
  const snapshot = structuredClone(original);
  let changes = 0;
  Timeline.onChange(() => changes++);
  Timeline.getLanes('loop');
  const view = Timeline.getLanes();
  assert.deepEqual(view, initial);
  view.rows[0].indices.length = 0;
  view.columns[0].duration = 42;
  equal(Timeline.getAllSteps(), snapshot);
  Timeline.getAllSteps().forEach((s, i) => assert.equal(s, original[i]));
  equal(Timeline.getSelection(), [{ segment: 'startup', index: 0 }]);
  assert.equal(Timeline.getActive(), 'startup');
  assert.ok(Timeline.canRedo() && !Timeline.canUndo());
  assert.equal(changes, 0);
});

check('D1 时长改写同步 v4 参数、起点与指针，不修改原对象', () => {
  const params = Object.freeze({ duration: 1.2, input: 'KeyT', hint: '等待', condition: 'ready', anchor: 'first' });
  const first = Object.freeze({ ...skill(camellya, 'resonance'), duration: 4, params });
  Timeline.load({ startupSteps, loopSteps: [first, note] });
  Timeline.setCursor('loop', 0);
  assert.equal(Timeline.getLanes().columns[1].start, 1.2);
  assert.equal(Timeline.setStepDuration('loop', 0, 2.36), true);
  const after = Timeline.getSteps()[0];
  assert.equal(after.duration, 2.4);
  equal(after.params, { ...params, duration: 2.4 });
  assert.equal(Timeline.getLanes().columns[1].start, 2.4);
  assert.equal(Timeline.cursorIndex(), 0);
  assert.equal(Timeline.undo(), true);
  assert.equal(Timeline.canUndo(), false);
  equal(Timeline.getSteps(), [first, note]);
  assert.equal(Timeline.redo(), true);
  assert.equal(Timeline.cursorIndex(), 0);
  equal(Timeline.getStartupSteps(), startupSteps);
});

check('D1 越界、无变化和原位拖动不写轴、不影响重做或多选', () => {
  Timeline.load({ startupSteps, loopSteps });
  Timeline.setCursor('loop', 7);
  Timeline.setStepDuration('loop', 7, 4);
  Timeline.undo();
  Timeline.toggleSelection('loop', 2);
  let changes = 0;
  Timeline.onChange(() => changes++);
  for (const value of [-1, 0, 0.09, 1.6, 1.61, 60.01, NaN, Infinity, '5']) {
    assert.equal(Timeline.setStepDuration('loop', 7, value), false);
  }
  assert.equal(Timeline.setStepDuration('other', 7, 2), false);
  assert.equal(Timeline.setStepDuration('loop', 10, 2), false);
  for (const gap of [7, 8, -1, 11, 1.2, NaN]) assert.equal(Timeline.moveStep(7, gap), false);
  assert.equal(Timeline.removeStep(NaN), null);
  assert.equal(changes, 0);
  assert.equal(Timeline.cursorIndex(), 7);
  equal(Timeline.getSelection(), [{ segment: 'loop', index: 2 }]);
  equal(Timeline.getLoopSteps(), loopSteps);
  assert.ok(Timeline.canRedo() && !Timeline.canUndo());
});

check('D1 回到已有指针的段后无需重新选择，撤销仍定位编辑段', () => {
  Timeline.load({ startupSteps, loopSteps });
  Timeline.setActive('startup');
  Timeline.setCursor('startup', 2);
  Timeline.setActive('loop');
  Timeline.setCursor('loop', 7);
  Timeline.setActive('startup');
  assert.ok(!Timeline.canUndo());
  assert.ok(Timeline.setStepDuration('startup', 2, 0.8));
  assert.ok(Timeline.undo());
  assert.equal(Timeline.getActive(), 'startup');
  assert.equal(Timeline.cursorIndex(), 2);
  assert.equal(Timeline.cursorIndex('loop'), 7);
  equal(Timeline.getStartupSteps(), startupSteps);
});

check('D1 相同动作重排可独立撤销，指针按实际落点恢复', () => {
  Timeline.load({ loopSteps: [skill(camellya), skill(camellya), skill(camellya)] });
  Timeline.setCursor('loop', 0);
  assert.ok(Timeline.moveStep(0, 3));
  assert.equal(Timeline.cursorIndex(), 2);
  assert.ok(Timeline.undo() && !Timeline.canUndo());
  assert.equal(Timeline.cursorIndex(), 0);
  assert.ok(Timeline.redo() && !Timeline.canRedo());
  assert.equal(Timeline.cursorIndex(), 2);
});

check('D1 删除当前步骤优先后继，末步回退，空段指针复位', () => {
  Timeline.load({ startupSteps, loopSteps: [note, swap(sanhua), skill(camellya)] });
  Timeline.setCursor('loop', 1);
  Timeline.removeStep(1);
  assert.equal(Timeline.cursorIndex(), 1);
  assert.equal(Timeline.getSteps()[1].charId, camellya);
  Timeline.removeStep(1);
  assert.equal(Timeline.cursorIndex(), 0);
  Timeline.removeStep(0);
  assert.equal(Timeline.cursorIndex(), -1);
  for (const index of [0, 1, 1]) {
    assert.ok(Timeline.undo());
    assert.equal(Timeline.cursorIndex(), index);
  }
  assert.equal(Timeline.canUndo(), false);
  equal(Timeline.getStartupSteps(), startupSteps);
});

check('分轨起点由前一步调整，段首固定，允许左右微调和边界钳制', () => {
  const { columns } = TimelineLanes.project('loop', loopSteps, team);
  assert.equal(TimelineLanes.shiftStart(columns, 0, 2), null);
  assert.equal(columns[2].start, 2.1);
  for (const [ticks, duration, start] of [[-2, 1.4, 1.9], [-3, 1.3, 1.8], [2, 1.8, 2.3], [-90, 0.1, 0.6], [700, 60, 60.5]]) {
    const next = TimelineLanes.shiftStart(columns, 2, ticks);
    assert.equal(next.duration, duration);
    assert.equal((columns[2].start + next.delta).toFixed(1), start.toFixed(1));
  }
  assert.equal(columns[1].duration, 1.6);
});

check('拖回原处保留导入精度，0 秒前步向左不反向增时', () => {
  const columns = [{ duration: 0 }, { duration: 1.25 }, { duration: 2 }];
  assert.equal(TimelineLanes.shiftStart(columns, 1, -1).duration, 0);
  assert.equal(TimelineLanes.shiftStart(columns, 1, 1).duration, 0.1);
  assert.equal(TimelineLanes.shiftStart(columns, 2, 0).duration, 1.25);
});

console.log(`三人分轨单测: ${passed} 项 · 通过 ${passed} · 失败 0`);
