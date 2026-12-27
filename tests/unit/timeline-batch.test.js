#!/usr/bin/env node
/* ============================================================
 * 纯逻辑单测 · D2 批量操作（js/timeline.js）
 *
 * 覆盖: 多选删除 / 复制 / 跨段移动 / 启动轴拆分的
 *       顺序、指针、容量 199–200–201 边界、一次撤销、
 *       失败零副作用（选区 / 草稿写入 / 历史 / 重做保留）
 * 运行: node tests/unit/timeline-batch.test.js
 * 依赖: 仅 Node（用 vm 模拟浏览器全局）
 * ============================================================ */

'use strict';

const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.resolve(__dirname, '..', '..');
const SOURCE = fs.readFileSync(path.join(ROOT, 'js', 'timeline.js'), 'utf8');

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

/* ---------- 浏览器环境替身 ---------- */

const store = new Map();
let writes = 0;
let emits = 0;

class FakeCustomEvent {
  constructor(type, options) {
    this.type = type;
    this.detail = options && options.detail;
  }
}

const sandbox = {
  console,
  localStorage: {
    getItem: key => (store.has(key) ? store.get(key) : null),
    setItem: (key, value) => {
      writes += 1;
      store.set(key, String(value));
    }
  },
  document: {
    dispatchEvent() { return true; },
    querySelectorAll() { return []; }
  },
  CustomEvent: FakeCustomEvent,
  setTimeout: () => 0,
  clearTimeout: () => {},
  Storage: { saveDraft() { writes += 1; } },
  App: { getTeam: () => [] }
};

vm.createContext(sandbox);
vm.runInContext(SOURCE + '\n;globalThis.__Timeline = Timeline;', sandbox, {
  filename: 'js/timeline.js'
});

const T = sandbox.__Timeline;
if (!T) {
  console.error('无法载入 Timeline');
  process.exit(1);
}
T.onChange(change => {
  if (!change.viewOnly) emits += 1;
});

const skill = (charId, action, extra) => Object.assign({
  type: 'skill', charId, action: action || 'normal'
}, extra || {});
const note = text => ({ type: 'note', text });
const notes = n => Array.from({ length: n }, (_, i) => note('n' + i));
const clone = value => JSON.parse(JSON.stringify(value));

// 通用样例: 椿 / 散华 / 守岸人，启动 4 步，循环 10 步，循环第 8 步是椿 E
function sampleSteps() {
  return {
    startupSteps: ['normal', 'resonance', 'echo', 'ultimate']
      .map(action => skill('shorekeeper', action)),
    loopSteps: [
      { type: 'switch', to: 'shorekeeper' },
      skill('shorekeeper', 'resonance'),
      skill('shorekeeper', 'ultimate'),
      { type: 'switch', to: 'sanhua' },
      skill('sanhua', 'resonance'),
      skill('sanhua', 'ultimate'),
      { type: 'switch', to: 'camellya' },
      skill('camellya', 'resonance'),
      skill('camellya', 'echo'),
      skill('camellya', 'ultimate')
    ]
  };
}

function snapshot() {
  return {
    startup: clone(T.getStartupSteps()),
    loop: clone(T.getLoopSteps()),
    active: T.getActive(),
    cursorStartup: T.cursorIndex('startup'),
    cursorLoop: T.cursorIndex('loop'),
    selection: clone(T.getSelection()),
    canUndo: T.canUndo(),
    canRedo: T.canRedo()
  };
}

function sameState(a, b) {
  return JSON.stringify(a) === JSON.stringify(b);
}

// 构造「可重做」历史：追加一步后撤销，当前回到基准且 canRedo === true
function withRedo(base, active) {
  T.load(base, { active: active || 'loop' });
  T.appendStep(note('redo-marker'));
  T.undo();
}

/* ---------- 1. 通用样例: 切段多选重复动作 ---------- */

section('通用样例: 切段多选重复动作（复制）');

{
  const base = sampleSteps();
  T.load(base, { active: 'loop' });
  T.setCursor('loop', 5);
  // 启动轴守岸人 E、循环轴守岸人 E 与循环第 8 步椿 E：同类共鸣动作跨段混选
  T.toggleSelection('loop', 7);
  T.toggleSelection('startup', 1);
  T.toggleSelection('loop', 1);
  const before = snapshot();
  const beforeEmits = emits;
  const beforeWrites = writes;

  const copied = T.copySelected('startup');
  const startup = T.getStartupSteps();
  eq('复制返回 3', copied, 3);
  eq('启动轴 4 → 7 步，循环轴保持 10 步',
    [startup.length, T.getLoopSteps().length], [7, 10]);
  eq('复制顺序按段与原始索引：启动 1、循环 1、循环 7',
    startup.slice(4).map(s => s.charId + ':' + s.action),
    ['shorekeeper:resonance', 'shorekeeper:resonance', 'camellya:resonance']);
  check('复制生成全新 id 且不与原步骤共享引用',
    new Set(startup.slice(4).map(s => s.id)).size === 3 &&
    startup.slice(4).every(s => s.id) &&
    startup[4] !== T.getLoopSteps()[1] && startup[5] !== T.getLoopSteps()[1] &&
    startup[6] !== T.getLoopSteps()[7] && startup[6] !== startup[5]);
  check('复制不切段、清空选区、保留指针，一次撤销',
    T.getActive() === 'loop' && T.getSelection().length === 0 &&
    T.cursorIndex('loop') === 5 && T.canUndo() === true && T.canRedo() === false);
  eq('成功复制只广播一次轴变更且不直接写存储', [emits - beforeEmits, writes - beforeWrites], [1, 0]);

  T.undo();
  const undone = snapshot();
  check('撤销一次恢复两段原序列、编辑段与指针',
    JSON.stringify([undone.startup, undone.loop, undone.active, undone.cursorLoop]) ===
    JSON.stringify([base.startupSteps, base.loopSteps, 'loop', 5]) &&
    !T.canUndo(), JSON.stringify(undone));
  T.redo();
  eq('重做一次恢复完整复制结果',
    [T.getStartupSteps().map(s => s.charId + ':' + s.action).slice(4), T.getLoopSteps().length],
    [['shorekeeper:resonance', 'shorekeeper:resonance', 'camellya:resonance'], 10]);
  T.undo();
  check('重载后两段数据与操作前一致（序列化往返）', (() => {
    const data = { startupSteps: T.getStartupSteps(), loopSteps: T.getLoopSteps() };
    const round = JSON.parse(JSON.stringify(data));
    T.load(round, { active: 'loop' });
    return sameState(snapshot(), {
      startup: clone(base.startupSteps),
      loop: clone(base.loopSteps),
      active: 'loop',
      cursorStartup: -1,
      cursorLoop: -1,
      selection: [],
      canUndo: false,
      canRedo: false
    }) && T.getStartupSteps()[1].charId === 'shorekeeper' && T.getLoopSteps()[7].charId === 'camellya';
  })());
  check('复制失败不会发生（基准数据清洁）', before.startup.length === 4 && before.loop.length === 10);
}

section('通用样例: 切段多选重复动作（跨段移动）');

{
  const base = sampleSteps();
  T.load(base, { active: 'loop' });
  T.setCursor('startup', 2);
  T.setCursor('loop', 7);
  T.toggleSelection('loop', 7);
  T.toggleSelection('startup', 1);
  T.toggleSelection('loop', 1);
  const beforeEmits = emits;

  const moved = T.moveSelected('startup');
  eq('移动返回 3', moved, 3);
  eq('目标段按文档顺序追加：启动 1、循环 1、循环 7',
    T.getStartupSteps().map(s => s.charId + ':' + s.action),
    [
      'shorekeeper:normal', 'shorekeeper:echo', 'shorekeeper:ultimate',
      'shorekeeper:resonance', 'shorekeeper:resonance', 'camellya:resonance'
    ]);
  eq('来源段剩余 8 步且保持原顺序',
    T.getLoopSteps().map(s => s.type === 'switch' ? '→' + s.to : s.charId + ':' + s.action),
    [
      '→shorekeeper', 'shorekeeper:ultimate', '→sanhua', 'sanhua:resonance',
      'sanhua:ultimate', '→camellya', 'camellya:echo', 'camellya:ultimate'
    ]);
  check('移动切到目标段、清空选区、指针跟随原步骤',
    T.getActive() === 'startup' && T.getSelection().length === 0 &&
    T.cursorIndex('startup') === 1 && T.cursorIndex('loop') === -1 &&
    T.canUndo() === true && T.canRedo() === false,
    JSON.stringify({ active: T.getActive(), s: T.cursorIndex('startup'), l: T.cursorIndex('loop') }));
  eq('成功移动只广播一次轴变更', emits - beforeEmits, 1);

  T.undo();
  check('撤销一次恢复两段序列、编辑段与两段指针',
    JSON.stringify([T.getStartupSteps(), T.getLoopSteps(), T.getActive()]) ===
    JSON.stringify([base.startupSteps, base.loopSteps, 'loop']) &&
    T.cursorIndex('startup') === 2 && T.cursorIndex('loop') === 7 && !T.canUndo());
  T.redo();
  check('重做一次恢复移动结果与目标段编辑态',
    T.getActive() === 'startup' && T.getStartupSteps().length === 6 && T.getLoopSteps().length === 8 &&
    T.cursorIndex('startup') === 1 && T.cursorIndex('loop') === -1);
}

section('同段多选移动与同段复制');

{
  const base = sampleSteps();
  T.load(base, { active: 'loop' });
  T.setCursor('loop', 3);
  T.toggleSelection('loop', 1);
  T.toggleSelection('loop', 5);
  T.toggleSelection('loop', 7);
  eq('同段移动返回 3', T.moveSelected('loop'), 3);
  eq('同段选中步骤按原索引顺序移到段尾',
    T.getLoopSteps().map(s => s.type === 'switch' ? '→' + s.to : s.charId + ':' + s.action),
    [
      '→shorekeeper', 'shorekeeper:ultimate', '→sanhua', 'sanhua:resonance',
      '→camellya', 'camellya:echo', 'camellya:ultimate',
      'shorekeeper:resonance', 'sanhua:ultimate', 'camellya:resonance'
    ]);
  check('同段移动不改变总步数、编辑段和未选中指针',
    T.getLoopSteps().length === 10 && T.getActive() === 'loop' &&
    T.cursorIndex('loop') === 2 && T.canUndo());
  T.undo();
  check('撤销一次恢复同段原顺序与指针',
    JSON.stringify(T.getLoopSteps()) === JSON.stringify(base.loopSteps) &&
    T.cursorIndex('loop') === 3 && !T.canUndo());

  T.load(base, { active: 'loop' });
  T.toggleSelection('loop', 0);
  T.toggleSelection('loop', 8);
  T.toggleSelection('loop', 1);
  eq('同段复制返回 3', T.copySelected('loop'), 3);
  eq('同段复制按索引追加副本（保留原件）',
    T.getLoopSteps().slice(10).map(s => s.type === 'switch' ? '→' + s.to : s.charId + ':' + s.action),
    ['→shorekeeper', 'shorekeeper:resonance', 'camellya:echo']);
  check('同段复制后循环轴 13 步，一次撤销恢复 10 步', (() => {
    const ok = T.getLoopSteps().length === 13 && T.getActive() === 'loop';
    T.undo();
    return ok && T.getLoopSteps().length === 10 &&
      JSON.stringify(T.getLoopSteps()) === JSON.stringify(base.loopSteps) && !T.canUndo();
  })());
}

/* ---------- 2. 多选批量删除 ---------- */

section('多选批量删除（跨段、重复动作、指针与一次撤销）');

{
  const base = sampleSteps();
  T.load(base, { active: 'loop' });
  T.setCursor('loop', 5);
  T.toggleSelection('startup', 1);
  T.toggleSelection('loop', 2);
  T.toggleSelection('loop', 7);
  const beforeEmits = emits;

  eq('批量删除返回 3', T.removeSelected(), 3);
  eq('两段各删除所选索引',
    [T.getStartupSteps().length, T.getLoopSteps().length], [3, 8]);
  check('保留未选中的重复动作，顺序不变',
    T.getStartupSteps().map(s => s.action).join() === 'normal,echo,ultimate' &&
    T.getLoopSteps()[1].type === 'skill' && T.getLoopSteps()[1].charId === 'shorekeeper' &&
    T.getLoopSteps().at(-1).action === 'ultimate');
  check('批量删除清空选区、保持编辑段、未选中指针前移',
    T.getSelection().length === 0 && T.getActive() === 'loop' && T.cursorIndex('loop') === 4 &&
    T.cursorIndex('startup') === -1);
  eq('成功删除只广播一次', emits - beforeEmits, 1);
  T.undo();
  check('一次撤销恢复两段、指针和编辑段',
    JSON.stringify([T.getStartupSteps(), T.getLoopSteps(), T.getActive()]) ===
    JSON.stringify([base.startupSteps, base.loopSteps, 'loop']) && T.cursorIndex('loop') === 5 &&
    !T.canUndo());
  T.redo();
  check('重做恢复删除结果', T.getStartupSteps().length === 3 && T.getLoopSteps().length === 8 &&
    T.cursorIndex('loop') === 4);

  T.load(base, { active: 'loop' });
  T.setCursor('loop', 7);
  T.toggleSelection('loop', 7);
  T.removeSelected();
  check('删除当前指针步骤后指针落为无效选择', T.cursorIndex('loop') === -1);
  T.undo();
  check('撤销后指针回到原步骤', T.cursorIndex('loop') === 7);

  T.load(base);
  const before = snapshot();
  const e0 = emits;
  eq('无选区删除返回 0', T.removeSelected(), 0);
  check('无选区删除不改状态、不广播、不产生历史',
    sameState(snapshot(), before) && emits === e0 && !T.canUndo());
}

/* ---------- 3. 容量边界 199 / 200 / 201 ---------- */

section('容量边界: 拆分启动轴到循环轴（最终 199 / 200 / 201 步）');

for (const target of [199, 200, 201]) {
  const base = {
    startupSteps: [skill('camellya', 'resonance'), skill('sanhua', 'echo')],
    loopSteps: notes(target - 2)
  };
  withRedo(base, 'startup');
  T.toggleSelection('startup', 1);
  const before = snapshot();
  const beforeEmits = emits;
  const beforeWrites = writes;
  const result = T.splitStartupAt(0);

  if (target <= T.MAX_STEPS) {
    check(`${target}: 拆分完整成功，循环轴 ${target} 步`,
      result.ok === true && result.moved === 2 && T.getLoopSteps().length === target &&
      T.getStartupSteps().length === 0 && T.getLoopSteps()[0].action === 'resonance' &&
      T.getLoopSteps()[1].action === 'echo' && T.getActive() === 'loop' &&
      T.getSelection().length === 0 && T.canUndo());
    eq(`${target}: 拆分只广播一次且不写存储`, [emits - beforeEmits, writes - beforeWrites], [1, 0]);
    T.undo();
    check(`${target}: 撤销一次恢复两段与编辑段（保留原有重做历史）`,
      JSON.stringify([T.getStartupSteps(), T.getLoopSteps(), T.getActive()]) ===
      JSON.stringify([base.startupSteps, base.loopSteps, 'startup']) && T.canRedo());
  } else {
    eq('201: 整批拒绝并报告超出 1 步', result, { ok: false, moved: 0, overflow: 1 });
    check('201: 两段、编辑段、单选、多选、撤销/重做状态全部不变',
      sameState(snapshot(), before) && before.canRedo === true);
    eq('201: 不广播轴变更、不写草稿', [emits - beforeEmits, writes - beforeWrites], [0, 0]);
    check('201: 原有重做历史仍可使用',
      T.redo() === true && T.getLoopSteps().length === target - 2 &&
      T.getStartupSteps().length === 3 &&
      T.getStartupSteps().at(-1).text === 'redo-marker');
  }
}

section('容量边界: 复制所选到另一段（最终 199 / 200 / 201 步）');

for (const target of [199, 200, 201]) {
  const base = {
    startupSteps: notes(target - 2),
    loopSteps: [skill('camellya', 'resonance'), skill('camellya', 'resonance'), note('tail')]
  };
  withRedo(base, 'loop');
  T.toggleSelection('loop', 0);
  T.toggleSelection('loop', 1);
  const before = snapshot();
  const beforeEmits = emits;
  const beforeWrites = writes;
  const copied = T.copySelected('startup');

  if (target <= T.MAX_STEPS) {
    check(`${target}: 复制完整成功，启动轴追加两步`,
      copied === 2 && T.getStartupSteps().length === target &&
      T.getStartupSteps().slice(-2).every(s => s.charId === 'camellya' && s.action === 'resonance') &&
      T.getLoopSteps().length === 3 && T.getActive() === 'loop' &&
      T.getSelection().length === 0 && T.canUndo());
    eq(`${target}: 复制只广播一次且不写存储`, [emits - beforeEmits, writes - beforeWrites], [1, 0]);
    T.undo();
    check(`${target}: 撤销一次恢复两段与原有重做历史`,
      JSON.stringify([T.getStartupSteps(), T.getLoopSteps()]) ===
      JSON.stringify([base.startupSteps, base.loopSteps]) && T.canRedo());
  } else {
    eq('201: 复制整批拒绝，不产生前几步的部分复制', copied, 0);
    check('201: 未只复制前一步，两段序列完全不变',
      sameState(snapshot(), before) && T.getStartupSteps().length === 199 &&
      T.getStartupSteps().at(-1).text === 'n198' && T.getLoopSteps().length === 3);
    check('201: 编辑段、单选、多选、撤销/重做状态全部不变',
      before.active === 'loop' && before.selection.length === 2 && before.canRedo === true);
    eq('201: 不广播轴变更、不写草稿', [emits - beforeEmits, writes - beforeWrites], [0, 0]);
    check('201: 原有重做历史仍可使用',
      T.redo() === true && T.getLoopSteps().length === 4 &&
      T.getLoopSteps().at(-1).text === 'redo-marker');
  }
}

section('容量边界: 同段与跨段混选复制（按全部所选计数）');

{
  // 启动轴 198 + 混选 2 步（启动 1 + 循环 1）→ 200 完整成功
  const base = {
    startupSteps: notes(198),
    loopSteps: [note('L0'), skill('camellya', 'resonance')]
  };
  T.load(base, { active: 'loop' });
  T.toggleSelection('loop', 1);
  T.toggleSelection('startup', 3);
  eq('混选复制到 200 步成功返回 2', T.copySelected('startup'), 2);
  eq('同段与跨段各复制一步，按文档顺序追加',
    [T.getStartupSteps().length, T.getStartupSteps()[198].text, T.getStartupSteps()[199].action],
    [200, 'n3', 'resonance']);
  T.undo();
  eq('撤销恢复 198 步', [T.getStartupSteps().length, T.getLoopSteps().length], [198, 2]);

  // 启动轴 199 + 混选 2 步 → 201 必须整批拒绝（旧实现会先复制同段那一步）
  const full = {
    startupSteps: notes(199),
    loopSteps: [note('L0'), skill('camellya', 'resonance')]
  };
  withRedo(full, 'loop');
  T.toggleSelection('loop', 1);
  T.toggleSelection('startup', 3);
  const before = snapshot();
  const e0 = emits;
  const w0 = writes;
  eq('混选复制到 201 步整批拒绝', T.copySelected('startup'), 0);
  check('混选失败不部分复制、不切段、不丢选区指针与重做',
    sameState(snapshot(), before) && T.getStartupSteps().length === 199 &&
    T.getLoopSteps().length === 2 && emits === e0 && writes === w0 && T.canRedo());
  T.redo();
  eq('混选失败后重做仍可追加原标记步', T.getLoopSteps().length, 3);

  // 目标段已满 200：即使复制同段步骤也拒绝
  const max = { startupSteps: notes(200), loopSteps: [note('x')] };
  T.load(max, { active: 'startup' });
  T.toggleSelection('startup', 0);
  eq('满段同段复制拒绝', T.copySelected('startup'), 0);
  check('满段拒绝不改选区也不产生历史', T.getStartupSteps().length === 200 &&
    T.getSelection().length === 1 && !T.canUndo());
}

section('容量边界: 跨段移动（最终 199 / 200 / 201 步）');

for (const target of [199, 200, 201]) {
  const base = {
    startupSteps: notes(target - 1),
    loopSteps: [skill('camellya', 'resonance'), skill('camellya', 'resonance')]
  };
  withRedo(base, 'loop');
  T.setCursor('startup', target - 2);
  T.toggleSelection('loop', 0);
  const before = snapshot();
  const beforeEmits = emits;
  const beforeWrites = writes;
  const moved = T.moveSelected('startup');

  if (target <= T.MAX_STEPS) {
    check(`${target}: 跨段移动完整成功`,
      moved === 1 && T.getStartupSteps().length === target &&
      T.getStartupSteps().at(-1).charId === 'camellya' &&
      T.getLoopSteps().length === 1 && T.getLoopSteps()[0].charId === 'camellya' &&
      T.getActive() === 'startup' && T.getSelection().length === 0 && T.canUndo());
    eq(`${target}: 移动只广播一次且不写存储`, [emits - beforeEmits, writes - beforeWrites], [1, 0]);
    T.undo();
    check(`${target}: 撤销一次恢复两段、编辑段与原指针及重做历史`,
      JSON.stringify([T.getStartupSteps(), T.getLoopSteps(), T.getActive()]) ===
      JSON.stringify([base.startupSteps, base.loopSteps, 'loop']) &&
      T.cursorIndex('startup') === target - 2 && T.cursorIndex('loop') === -1 && T.canRedo());
  } else {
    eq('201: 移动整批拒绝', moved, 0);
    check('201: 不切段、不丢多选和指针，两段序列与历史不变',
      sameState(snapshot(), before) && T.getActive() === 'loop' &&
      T.getStartupSteps().length === 200 && T.getLoopSteps().length === 2 &&
      T.getSelection().length === 1 && T.cursorIndex('startup') === 199);
    eq('201: 不广播轴变更、不写草稿', [emits - beforeEmits, writes - beforeWrites], [0, 0]);
    check('201: 重做历史保留且可用',
      T.redo() === true && T.getLoopSteps().length === 3 &&
      T.getLoopSteps().at(-1).text === 'redo-marker');
  }
}

section('容量边界: 同段与跨段混选移动（只按跨段步数计容量）');

{
  // 启动轴 199 + 混选启动 1 步 + 循环 1 步 → 跨段 1 步 → 200 完整成功
  const base = {
    startupSteps: notes(199),
    loopSteps: [note('L0'), skill('camellya', 'resonance')]
  };
  T.load(base, { active: 'loop' });
  T.toggleSelection('loop', 1);
  T.toggleSelection('startup', 0);
  eq('混选移动到 200 步成功返回 2', T.moveSelected('startup'), 2);
  check('同段步骤按原顺序移到段尾，跨段步骤排在其后',
    T.getStartupSteps().length === 200 && T.getActive() === 'startup' &&
    T.getStartupSteps()[198].text === 'n0' &&
    T.getStartupSteps()[199].action === 'resonance' && T.getLoopSteps().length === 1);
  T.undo();
  eq('撤销恢复 199 + 2', [T.getStartupSteps().length, T.getLoopSteps().length], [199, 2]);

  // 启动轴 200 已满 + 混选启动 1 步 + 循环 1 步 → 201 整批拒绝，不切换编辑段
  const full = {
    startupSteps: notes(200),
    loopSteps: [note('L0'), skill('camellya', 'resonance')]
  };
  withRedo(full, 'loop');
  T.toggleSelection('loop', 1);
  T.toggleSelection('startup', 0);
  const before = snapshot();
  const e0 = emits;
  const w0 = writes;
  eq('混选移动到 201 步整批拒绝', T.moveSelected('startup'), 0);
  check('混选移动失败不切段、不失指针与多选、不改两段及重做',
    sameState(snapshot(), before) && T.getActive() === 'loop' &&
    T.getStartupSteps().length === 200 && T.getLoopSteps().length === 2 &&
    emits === e0 && writes === w0 && T.canRedo());
  T.redo();
  check('混选失败后重做仍可用', T.getLoopSteps().length === 3 &&
    T.getLoopSteps().at(-1).text === 'redo-marker');
}

section('复制与移动保留 v4 字段与步骤内容');

{
  const rich = skill('camellya', 'resonance', {
    duration: 1.2,
    hint: '等声骸结束',
    input: 'KeyT',
    inputs: ['KeyT', 'Mouse2'],
    anchor: 'burst',
    condition: 'ready',
    setVar: { name: 'phase', value: 2 },
    params: { duration: 1.3, hint: '参数提示', customNote: 'keep' }
  });
  const base = { startupSteps: [note('s')], loopSteps: [rich] };
  T.load(base, { active: 'loop' });
  T.toggleSelection('loop', 0);
  eq('复制返回 1', T.copySelected('startup'), 1);
  const copied = T.getStartupSteps()[1];
  check('复制保留时长、提示、按键、锚点、条件、变量等字段',
    copied.duration === 1.2 && copied.hint === '等声骸结束' &&
    copied.input === 'KeyT' && JSON.stringify(copied.inputs) === JSON.stringify(['KeyT', 'Mouse2']) &&
    copied.anchor === 'burst' && copied.condition === 'ready' &&
    copied.setVar.name === 'phase' && copied.params.hint === '参数提示' &&
    copied.params.customNote === 'keep' && copied.hint === '等声骸结束');
  copied.params.hint = 'changed';
  copied.inputs.push('KeyU');
  check('复制是深拷贝，修改副本不影响来源步骤',
    rich.params.hint === '参数提示' && rich.inputs.length === 2 && rich.hint === '等声骸结束');

  T.load(base, { active: 'loop' });
  T.toggleSelection('loop', 0);
  eq('移动返回 1', T.moveSelected('startup'), 1);
  const movedStep = T.getStartupSteps()[1];
  check('跨段移动保留原步骤内容与引用、不生成新 id',
    movedStep === rich && movedStep.duration === 1.2 && movedStep.hint === '等声骸结束' &&
    movedStep.params.hint === '参数提示' && movedStep.anchor === 'burst' &&
    movedStep.condition === 'ready' && movedStep.setVar.value === 2);
}

/* ---------- 4. 无效输入与兼容性 ---------- */

section('无效目标与空选区');

{
  const base = sampleSteps();
  withRedo(base, 'loop');
  T.toggleSelection('loop', 1);
  const before = snapshot();
  const e0 = emits;
  eq('未知目标段复制返回 0', T.copySelected('other'), 0);
  eq('未知目标段移动返回 0', T.moveSelected('other'), 0);
  eq('缺省目标移动返回 0', T.moveSelected(), 0);
  check('无效目标完全无副作用', sameState(snapshot(), before) && emits === e0 && T.canRedo());

  T.toggleSelection('loop', 1);
  const empty = snapshot();
  eq('无选区复制返回 0', T.copySelected('startup'), 0);
  eq('无选区移动返回 0', T.moveSelected('startup'), 0);
  check('无选区不改历史、不广播', sameState(snapshot(), empty) && emits === e0 + 0);
  check('旧接口返回类型保持为数字', typeof T.copySelected('startup') === 'number' &&
    typeof T.moveSelected('startup') === 'number' && typeof T.removeSelected() === 'number');
}

/* ---------- 汇总 ---------- */

console.log('\n' + '-'.repeat(56));
console.log(`timeline 批量操作单测: ${pass + fail} 项 · 通过 ${pass} · 失败 ${fail}`);
console.log('-'.repeat(56));
process.exit(fail ? 1 : 0);
