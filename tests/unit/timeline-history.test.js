#!/usr/bin/env node
/* ============================================================
 * 纯逻辑单测 · js/timeline.js（1.1.2 编辑体验）
 *
 * 覆盖: 撤销 / 重做、历史上限、批量删除、跨段复制 / 移动、
 *       追加上限、时间轴比例持久化
 * 运行: node tests/unit/timeline-history.test.js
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
    setItem: (key, value) => store.set(key, String(value))
  },
  document: {
    dispatchEvent() { return true; },
    querySelectorAll() { return []; }
  },
  CustomEvent: FakeCustomEvent,
  // 不执行定时器: 自动保存回调在本测试里没有意义
  setTimeout: () => 0,
  clearTimeout: () => {},
  Storage: { saveDraft() {} },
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

const skill = (charId, action) => ({ type: 'skill', charId, action: action || 'normal' });

/* ---------- 1. 撤销 / 重做 ---------- */

section('撤销 / 重做');
T.load({ startupSteps: [], loopSteps: [] }, { active: 'loop' });

check('初始不可撤销', T.canUndo() === false);
T.appendStep(skill('yinlin'));
T.appendStep(skill('changli'));
eq('追加两步', T.getLoopSteps().length, 2);
check('追加后可撤销', T.canUndo() === true);

T.undo();
eq('撤销一步 → 1 步', T.getLoopSteps().length, 1);
T.undo();
eq('撤销两步 → 0 步', T.getLoopSteps().length, 0);
check('回到初始后不可继续撤销', T.canUndo() === false);

T.redo();
eq('重做一步 → 1 步', T.getLoopSteps().length, 1);
T.redo();
eq('重做两步 → 2 步', T.getLoopSteps().length, 2);
check('没有更多可重做', T.canRedo() === false);

// 撤销后产生新分支 → 重做栈清空
T.undo();
T.appendStep(skill('jiyan'));
check('新操作后重做栈清空', T.canRedo() === false);

/* ---------- 2. 历史上限 ---------- */

section('历史上限（50 步）');
T.load({ startupSteps: [], loopSteps: [] });
for (let i = 0; i < 70; i += 1) T.appendStep(skill('yinlin'));
let undone = 0;
while (T.undo()) undone += 1;
check('最多可撤销 50 步', undone === 50, '实际 ' + undone);

/* ---------- 3. 批量删除 ---------- */

section('多选批量删除');
T.load({ startupSteps: [], loopSteps: [] });
['yinlin', 'changli', 'jiyan', 'yinlin'].forEach(id => T.appendStep(skill(id)));
T.toggleSelection('loop', 0);
T.toggleSelection('loop', 2);
eq('选中 2 步', T.getSelection().length, 2);

const removed = T.removeSelected();
eq('删除所选返回 2', removed, 2);
eq('剩余 2 步', T.getLoopSteps().length, 2);
eq('剩余角色顺序', T.getLoopSteps().map(s => s.charId), ['changli', 'yinlin']);
check('删除后清空选择', T.getSelection().length === 0);

T.undo();
eq('一次撤销恢复全部删除', T.getLoopSteps().length, 4);

/* ---------- 4. 跨段复制 / 移动 ---------- */

section('跨段复制 / 移动');
T.load({ startupSteps: [], loopSteps: [] }, { active: 'loop' });
T.appendStep(skill('yinlin'));
T.appendStep(skill('changli'));

T.toggleSelection('loop', 0);
T.toggleSelection('loop', 1);
eq('复制返回数量', T.copySelected('startup'), 2);
eq('启动轴新增 2 步', T.getStartupSteps().length, 2);
eq('循环轴保持 2 步', T.getLoopSteps().length, 2);
check('复制生成新步骤 id', T.getStartupSteps()[0].id !== T.getLoopSteps()[0].id);

T.undo();
eq('撤销复制 → 启动轴清空', T.getStartupSteps().length, 0);

T.toggleSelection('loop', 0);
eq('移动返回数量', T.moveSelected('startup'), 1);
eq('移动后循环轴 1 步', T.getLoopSteps().length, 1);
eq('移动后启动轴 1 步', T.getStartupSteps().length, 1);
eq('移动后编辑段切到目标段', T.getActive(), 'startup');

T.undo();
eq('撤销移动 → 循环轴恢复 2 步', T.getLoopSteps().length, 2);

/* ---------- 5. 选择与清空 ---------- */

section('选择状态与清空');
T.load({ startupSteps: [skill('yinlin')], loopSteps: [skill('changli')] });
T.toggleSelection('startup', 0);
eq('切换选择可取消', T.toggleSelection('startup', 0).length, 0);

T.toggleSelection('loop', 0);
T.clear();
eq('清空后选择为空', T.getSelection().length, 0);
eq('清空后两段都为空', [T.getStartupSteps().length, T.getLoopSteps().length], [0, 0]);
check('清空可撤销', T.canUndo() === true);
T.undo();
eq('撤销清空恢复两段', [T.getStartupSteps().length, T.getLoopSteps().length], [1, 1]);

/* ---------- 6. 追加上限 ---------- */

section('追加上限');
T.load({ startupSteps: [], loopSteps: [] });
for (let i = 0; i < T.MAX_STEPS; i += 1) T.appendStep(skill('yinlin'));
eq('appendSafe 达上限返回 null', T.appendSafe(skill('yinlin')), null);
eq('上限后步数不变', T.getLoopSteps().length, T.MAX_STEPS);

/* ---------- 7. 时间轴比例 ---------- */

section('时间轴比例');
eq('默认 40px/s', T.getPxPerSec(), 40);
eq('下限钳制', T.setPxPerSec(5), 20);
eq('上限钳制', T.setPxPerSec(500), 120);
eq('设置已持久化', store.get('wwaxis_timeline_pps'), '120');

/* ---------- 8. 启动轴 / 循环轴拆分 ---------- */

section('从某步拆分启动轴 / 循环轴');

T.load({
  startupSteps: [skill('yinlin'), skill('changli'), skill('jiyan'), skill('yinlin')],
  loopSteps: [skill('changli')]
}, { active: 'startup' });

const split = T.splitStartupAt(2);
check('拆分成功', split.ok === true);
eq('拆走 2 步', split.moved, 2);
eq('启动轴保留前 2 步', T.getStartupSteps().map(s => s.charId), ['yinlin', 'changli']);
eq('拆出的步骤排在循环轴最前', T.getLoopSteps().map(s => s.charId), ['jiyan', 'yinlin', 'changli']);
eq('拆分后自动切到循环轴', T.getActive(), 'loop');

T.undo();
eq('一次撤销恢复拆分', [T.getStartupSteps().length, T.getLoopSteps().length], [4, 1]);

const all = T.splitStartupAt(0);
check('从第 0 步拆（全部转循环）有效', all.ok === true);
eq('启动轴清空', T.getStartupSteps().length, 0);
eq('循环轴接收全部步骤', T.getLoopSteps().length, 5);

T.load({ startupSteps: [skill('yinlin')], loopSteps: [] });
check('越界拆分被拒绝', T.splitStartupAt(1).ok === false);
check('负数拆分被拒绝', T.splitStartupAt(-1).ok === false);
check('非整数拆分被拒绝', T.splitStartupAt('x').ok === false);
check('空启动轴拆分被拒绝', (() => {
  T.load({ startupSteps: [], loopSteps: [] });
  return T.splitStartupAt(0).ok === false;
})());

for (const total of [199, 200, 201]) {
  const startupSteps = [skill('yinlin'), skill('changli')];
  const loopSteps = Array.from({ length: total - 2 }, (_, i) => ({ type: 'note', text: String(i) }));
  T.load({ startupSteps, loopSteps }, { active: 'startup' });
  T.toggleSelection('startup', 0);
  const result = T.splitStartupAt(0);
  if (total <= T.MAX_STEPS) {
    check(`拆分到 ${total} 步保留全部步骤和顺序`, result.ok &&
      JSON.stringify(T.getLoopSteps()) === JSON.stringify([...startupSteps, ...loopSteps]));
    T.undo();
    eq(`撤销 ${total} 步拆分后恢复两段`, [T.getStartupSteps(), T.getLoopSteps()], [startupSteps, loopSteps]);
  } else {
    eq('拆分到 201 步提示超出 1 步', result, { ok: false, moved: 0, overflow: 1 });
    eq('超限不改变任一段', [T.getStartupSteps(), T.getLoopSteps()], [startupSteps, loopSteps]);
    check('超限不改变历史、选中项和编辑段', !T.canUndo() && T.getSelection().length === 1 &&
      T.getActive() === 'startup');
  }
}

// 恢复时间轴比例，避免影响后续断言
T.setPxPerSec(40);

/* ---------- 汇总 ---------- */

console.log('\n' + '-'.repeat(56));
console.log(`timeline 单测: ${pass + fail} 项 · 通过 ${pass} · 失败 ${fail}`);
console.log('-'.repeat(56));
process.exit(fail ? 1 : 0);
