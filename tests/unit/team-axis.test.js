#!/usr/bin/env node
/* ============================================================
 * 纯逻辑单测 · 队伍轴快照（TeamAxis）
 *
 * 覆盖每队一份轴的存取边界:
 *   深拷贝隔离 / 空轴判定 / 缺字段归一化 / 步骤上限 / 设置白名单
 *
 * 运行: node tests/unit/team-axis.test.js
 * ============================================================ */

'use strict';

const path = require('path');

const TeamAxis = require(path.resolve(__dirname, '..', '..', 'js', 'team-axis.js'));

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

/* ---------- empty / isEmpty ---------- */

section('空轴');

const blank = TeamAxis.empty();
eq('empty 双段为空', [blank.startupSteps, blank.loopSteps], [[], []]);
eq('empty 无轴级设置', blank.settings, null);
eq('empty 无变量 / 条件 / 轮数', [blank.variables, blank.conditions, blank.loopCount], [{}, [], 0]);
check('empty 判定为空轴', TeamAxis.isEmpty(blank));
check('null 判定为空轴', TeamAxis.isEmpty(null));
check('非对象判定为空轴', TeamAxis.isEmpty('x') && TeamAxis.isEmpty(42));
check('只有启动步骤 → 非空', !TeamAxis.isEmpty({ startupSteps: [{ charId: 'a' }], loopSteps: [] }));
check('只有循环步骤 → 非空', !TeamAxis.isEmpty({ startupSteps: [], loopSteps: [{ charId: 'b' }] }));
check('缺段的轴按空段处理', TeamAxis.isEmpty({ loopSteps: [] }));
check('段不是数组按空段处理', TeamAxis.isEmpty({ startupSteps: 'bad', loopSteps: {} }));

/* ---------- snapshot: 深拷贝 ---------- */

section('snapshot 深拷贝');

const source = {
  startupSteps: [{ charId: 'yinlin', action: 'A', params: { hold: 1 } }],
  loopSteps: [{ charId: 'changli', action: 'B' }],
  settings: { timeoutSec: 12, ignoreMismatch: true, advanceOnMismatch: false },
  variables: { energy: 100 },
  conditions: [{ id: 'c1', expr: 'energy > 50' }],
  loop: false,
  loopCount: 4
};

const shot = TeamAxis.snapshot(source);
eq('启动步骤数量', shot.startupSteps.length, 1);
eq('循环步骤数量', shot.loopSteps.length, 1);
eq('设置被保留', shot.settings, { timeoutSec: 12, ignoreMismatch: true, advanceOnMismatch: false });
eq('变量被保留', shot.variables, { energy: 100 });
eq('条件被保留', shot.conditions, [{ id: 'c1', expr: 'energy > 50' }]);
eq('循环轮数被保留', shot.loopCount, 4);
eq('关闭循环被保留', shot.loop, false);
check('关闭循环的设置单独存在时也要保存', !TeamAxis.isEmpty({ loop: false }));

source.startupSteps[0].charId = 'mutated';
source.loopSteps[0].params = { hold: 9 };
source.variables.energy = 0;
source.conditions[0].expr = 'changed';
check('修改原启动步骤不影响快照', shot.startupSteps[0].charId === 'yinlin');
check('修改原循环步骤不影响快照', shot.loopSteps[0].params === undefined);
eq('修改原变量不影响快照', shot.variables.energy, 100);
eq('修改原条件不影响快照', shot.conditions[0].expr, 'energy > 50');
check('快照与源不是同一数组', shot.startupSteps !== source.startupSteps && shot.loopSteps !== source.loopSteps);

/* ---------- snapshot: 归一化 ---------- */

section('snapshot 归一化');

const dirty = TeamAxis.snapshot({
  startupSteps: Array.from({ length: TeamAxis.MAX_STEPS + 25 }, (_, i) => ({ index: i })),
  loopSteps: 'not-an-array',
  settings: { timeoutSec: '5', ignoreMismatch: 'yes', advanceOnMismatch: true, unknown: 1, extra: 'x' },
  variables: ['bad'],
  conditions: 'bad',
  loopCount: 'many'
});

eq('步骤截断到上限', dirty.startupSteps.length, TeamAxis.MAX_STEPS);
eq('启动步骤保留前 N 条', dirty.startupSteps[0], { index: 0 });
eq('非数组循环段归一为空', dirty.loopSteps, []);
eq('设置白名单只留合法字段', dirty.settings, { advanceOnMismatch: true });
eq('非法变量归一为空对象', dirty.variables, {});
eq('非法条件归一为空数组', dirty.conditions, []);
eq('非法轮数归一为 0', dirty.loopCount, 0);
check('snapshot 非对象返回 null', TeamAxis.snapshot(null) === null && TeamAxis.snapshot('x') === null);

const noSettings = TeamAxis.snapshot({
  startupSteps: [],
  loopSteps: [],
  settings: { timeoutSec: Infinity, ignoreMismatch: null }
});
eq('无合法设置时 settings 为 null', noSettings.settings, null);

/* ---------- normalize: 读取容错 ---------- */

section('normalize 读取容错');

eq('normalize(null) → 空轴', TeamAxis.normalize(null), TeamAxis.empty());
eq('normalize(字符串) → 空轴', TeamAxis.normalize('bad'), TeamAxis.empty());
eq('normalize(数组) → 空轴', TeamAxis.normalize([1, 2]), TeamAxis.empty());
eq('normalize 补齐缺失字段', TeamAxis.normalize({ startupSteps: [{ a: 1 }] }), {
  startupSteps: [{ a: 1 }],
  loopSteps: [],
  settings: null,
  variables: {},
  conditions: [],
  loop: true,
  loopCount: 0
});

/* ---------- 存取往返 ---------- */

section('存取往返');

const roundTrip = TeamAxis.normalize(JSON.parse(JSON.stringify(shot)));
eq('JSON 往返后启动步骤不丢', roundTrip.startupSteps, shot.startupSteps);
eq('JSON 往返后循环步骤不丢', roundTrip.loopSteps, shot.loopSteps);
eq('JSON 往返后设置不丢', roundTrip.settings, shot.settings);
eq('JSON 往返后轮数不丢', roundTrip.loopCount, shot.loopCount);
check('往返后仍判定为非空', !TeamAxis.isEmpty(roundTrip));

/* ---------- createStore: localStorage 存档层 ---------- */

section('存档层 createStore');

function fakeStorage(initial) {
  const map = Object.assign({}, initial);
  return {
    map,
    getItem: key => (key in map ? map[key] : null),
    setItem: (key, value) => { map[key] = String(value); },
    removeItem: key => { delete map[key]; }
  };
}

const KEY = 'wwaxis_test_team_axes';
const storage = fakeStorage();
const store = TeamAxis.createStore(storage, KEY);

check('未知队伍读到空轴', TeamAxis.isEmpty(store.get('ghost')));
eq('空 teamId 读到空轴', store.get(''), TeamAxis.empty());

store.set('t1', { startupSteps: [{ a: 1 }], loopSteps: [] });
eq('写入后读回启动步骤', store.get('t1').startupSteps, [{ a: 1 }]);
check('拒绝用超长轴覆盖原轴', !store.set('t1', {
  loopSteps: Array.from({ length: 201 }, () => ({ type: 'note' }))
}) && store.get('t1').startupSteps[0].a === 1);
check('写入后底层键已落盘', typeof storage.map[KEY] === 'string' && storage.map[KEY].includes('t1'));

store.set('t1', { startupSteps: [], loopSteps: [] });
check('写入空轴会删除该队伍的键', storage.map[KEY] === '{}');
check('删除后读回空轴', TeamAxis.isEmpty(store.get('t1')));

store.set('t2', { loopSteps: [{ b: 2 }] });
check('删除已存在的队伍返回 true', store.remove('t2') === true);
check('删除不存在的队伍返回 false', store.remove('t2') === false);

store.set('t3', { startupSteps: [{ c: 3 }] });
store.set('t4', { startupSteps: [{ d: 4 }] });
store.clear();
eq('clear 清空全部存档', store.loadAll(), {});

const broken = TeamAxis.createStore(fakeStorage({ [KEY]: 'not-json' }), KEY);
eq('损坏 JSON 回落空表', broken.loadAll(), {});
check('损坏 JSON 下写入仍可用', broken.set('t5', { startupSteps: [{ e: 5 }] }) === true);

const legacy = TeamAxis.createStore(fakeStorage({
  [KEY]: JSON.stringify({ old: { startupSteps: [{ f: 6 }] } })
}), KEY);
eq('旧存档缺字段被补齐', legacy.get('old').loopSteps, []);
eq('旧存档设置补 null', legacy.get('old').settings, null);

const noStorage = TeamAxis.createStore(null, KEY);
check('无 storage 时读为空轴', TeamAxis.isEmpty(noStorage.get('x')));
check('无 storage 时写入返回 false', noStorage.set('x', { startupSteps: [{ g: 7 }] }) === false);

const full = fakeStorage();
full.setItem = () => { throw new Error('quota'); };
const quotaStore = TeamAxis.createStore(full, KEY);
const rawWarn = console.warn;
console.warn = () => {};
const quotaResult = quotaStore.set('x', { startupSteps: [{ h: 8 }] });
console.warn = rawWarn;
check('写入异常返回 false 而不抛出', quotaResult === false);

console.log('\n' + '-'.repeat(56));
console.log(`队伍轴快照: ${pass + fail} 项 · 通过 ${pass} · 失败 ${fail}`);
console.log('-'.repeat(56));
process.exit(fail ? 1 : 0);
