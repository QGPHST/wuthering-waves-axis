'use strict';

const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const path = require('node:path');
const AxisV4 = require('../../js/axis-v4.js');
const { normalizeSteps } = require('../../desktop/axis-runtime.js');
const context = vm.createContext({ AxisV4 });
for (const file of ['step-model', 'axis-file', 'practice']) {
  vm.runInContext(fs.readFileSync(path.join(__dirname, '../../js', file + '.js'), 'utf8'), context);
}
const { Practice, AxisFile } = vm.runInContext('({ Practice, AxisFile })', context);
let passed = 0;
function check(name, fn) {
  fn();
  passed++;
  console.log('  ✓ ' + name);
}
const axis = AxisFile.create({
  team: ['camellya', 'sanhua'],
  startupSteps: [{ type: 'switch', to: 'sanhua', duration: 0.5 }],
  variables: { stage: 'no' }, conditions: [{ name: 'ready', var: 'stage', op: 'eq', value: 'yes' }],
  loopCount: 2,
  loopSteps: [
    { type: 'skill', charId: 'sanhua', action: 'heavy', params: {
      condition: 'ready', setVar: { name: 'stage', value: 'bad' }, holdMs: 480 } },
    { type: 'switch', to: 'camellya', params: { setVar: { name: 'stage', value: 'yes' }, duration: 0 } },
    { type: 'skill', charId: 'camellya', action: 'dodge', condition: 'ready' },
    { type: 'note', text: '测试', input: 'F10', setVar: [{ name: 'stage', value: 'no' }] },
    { type: 'skill', charId: 'camellya', action: 'normal', condition: 'ready' }
  ]
});
check('启动与循环各自只播一次，原始索引、变量和步序保留', () => {
  const original = JSON.stringify(axis);
  assert.equal(Practice.plan(axis, 'startup').entries.length, 1);
  const loop = Practice.plan(axis, 'loop');
  assert.deepEqual(Array.from(loop.entries, e => e.index), [1, 2, 3]);
  assert.equal(loop.length, 5);
  assert.equal(loop.entries[0].ms, 100);
  assert.equal(JSON.stringify(axis), original);
});
check('空段和整段条件不满足时没有待播步骤', () => {
  assert.equal(Practice.plan(axis, 'loop').entries[1].step.action, 'dodge');
  const empty = { ...axis, startupSteps: [], loopSteps: [axis.loopSteps[0]] };
  for (const segment of ['startup', 'loop']) assert.equal(Practice.plan(empty, segment).entries.length, 0);
});
check('预览步骤与桌面状态机共享默认键、双键闪避、条件与自定义键', () => {
  const steps = axis.loopSteps;
  const desktop = normalizeSteps(structuredClone(steps), axis.team);
  assert.deepEqual(desktop[2].inputs, ['ShiftLeft', 'Mouse2']);
  assert.equal(desktop[0].holdMs, 480);
  steps.forEach((step, i) => {
    for (const key of ['input', 'inputs', 'condition', 'duration', 'holdMs']) {
      assert.deepEqual(structuredClone(step[key]), desktop[i][key]);
    }
  });
});
function setup() {
  let now = 0;
  let pending = null;
  const seen = [];
  const clock = {
    now: () => now,
    schedule(fn, ms) {
      assert.equal(pending, null);
      pending = { fn, ms };
      return 0;
    },
    cancel(id) { assert.equal(id, 0); pending = null; }
  };
  const player = Practice.player([{ ms: 500 }, { ms: 200 }], i => seen.push(i), () => seen.push('end'), clock);
  player.start();
  return { player, seen, pending: () => pending, advance(ms) { now += ms; }, fire() {
    const task = pending;
    pending = null;
    task.fn();
  } };
}
check('暂停只消耗已播时间，反复暂停继续无重复定时器', () => {
  const f = setup();
  f.advance(175);
  f.player.toggle();
  assert.equal(f.pending(), null);
  f.advance(10000);
  f.player.toggle();
  assert.equal(f.pending().ms, 325);
  f.advance(25);
  f.player.toggle();
  f.player.toggle();
  assert.equal(f.pending().ms, 300);
  f.fire();
  assert.equal(f.pending().ms, 200);
  f.fire();
  assert.deepEqual(f.seen, [0, 1, 'end']);
  assert.equal(f.pending(), null);
});
check('手动退出释放计时器，迟到回调不影响后续播放', () => {
  const f = setup();
  const task = f.pending();
  f.player.stop();
  task.fn();
  f.player.toggle();
  f.player.start();
  assert.equal(f.pending(), null);
  assert.deepEqual(f.seen, [0]);
});
console.log('跟练预览单测: ' + passed + ' 项 · 通过 ' + passed + ' · 失败 0');
