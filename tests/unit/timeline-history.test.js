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
const SKILLS_MODEL_SOURCE = fs.readFileSync(path.join(ROOT, 'js', 'skills-panel-model.js'), 'utf8');
const STEP_VARIANT_SOURCE = fs.readFileSync(path.join(ROOT, 'js', 'step-variant.js'), 'utf8');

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

// 与 data/constants.js 归一化后的结构一致（含 rawAction），仅用于单测合成角色
const EXTRA_ICONS = {
  augusta: [
    { key: 'enhanced-heavy', label: '强化重击', action: 'heavy', rawAction: 'heavy', src: 'assets/skills/augusta/enhanced-heavy.png' },
    { key: 'resonance2', label: '共鸣技能二段', action: 'resonance', rawAction: 'resonance', src: 'assets/skills/augusta/resonance2.png' },
    { key: 'resonance3', label: '共鸣技能三段', action: 'resonance', rawAction: 'resonance', src: 'assets/skills/augusta/resonance3.png' },
    { key: 'ultimate2', label: '共鸣解放二段', action: 'ultimate', rawAction: 'ultimate', src: 'assets/skills/augusta/ultimate2.png' },
    { key: 'ultimate3', label: '共鸣解放三段', action: 'ultimate', rawAction: 'ultimate', src: 'assets/skills/augusta/ultimate3.png' }
  ],
  zani: [
    { key: 'enhanced-normal1', label: '强化普攻1', action: 'normal', rawAction: 'normal', src: 'assets/skills/zani/enhanced-normal1.png' },
    { key: 'enhanced-normal2', label: '强化普攻2', action: 'normal', rawAction: 'normal', src: 'assets/skills/zani/enhanced-normal2.png' },
    { key: 'enhanced-resonance', label: '强化共鸣技能', action: 'resonance', rawAction: 'resonance', src: 'assets/skills/zani/enhanced-resonance.png' },
    { key: 'ultimate2', label: '共鸣解放二段', action: 'ultimate', rawAction: 'ultimate', src: 'assets/skills/zani/ultimate2.png' },
    { key: 'heavy-finale', label: '重斩·终夜', action: 'normal', rawAction: 'normal', src: 'assets/skills/zani/heavy-finale.png' }
  ]
};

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
  App: { getTeam: () => [] },
  getCharacterExtraIcons: id => (EXTRA_ICONS[id] || []).map(item => Object.assign({}, item))
};

vm.createContext(sandbox);
vm.runInContext([
  SKILLS_MODEL_SOURCE,
  STEP_VARIANT_SOURCE,
  SOURCE,
  ';globalThis.__Timeline = Timeline; globalThis.__StepVariant = StepVariant;'
].join('\n'), sandbox, { filename: 'js/timeline.js' });

const T = sandbox.__Timeline;
const StepVariant = sandbox.__StepVariant;

if (!T || !StepVariant) {
  console.error('无法载入 Timeline / StepVariant');
  process.exit(1);
}

const changeEvents = [];
T.onChange(payload => changeEvents.push(payload));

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

section('分轨单步指针');
const repeated = [skill('yinlin'), skill('yinlin'), skill('yinlin')];
T.load({ startupSteps: [skill('jiyan')], loopSteps: repeated });
T.setCursor('loop', 1);
T.setActive('startup');
T.setCursor('startup', 0);
T.setActive('loop');
check('分别记忆两段指针，不产生多选或历史', T.cursorIndex() === 1 && T.cursorIndex('startup') === 0 &&
  !T.getSelection().length && !T.canUndo());
T.moveStep(1, 3);
eq('重复技能重排后指向原步骤', T.cursorIndex(), 2);
T.removeStep(0);
eq('删除前序步骤后指针前移', T.cursorIndex(), 1);
T.undo();
eq('撤销恢复指针', T.cursorIndex(), 2);
T.redo();
eq('重做恢复指针', T.cursorIndex(), 1);
T.setSteps([skill('jiyan'), skill('changli')]);
check('整段替换仅清除该段旧指针', T.cursorIndex() === -1 && T.cursorIndex('startup') === 0);
T.load({ startupSteps: [skill('jiyan')], loopSteps: repeated });
check('载入新轴清除两段指针', T.cursorIndex() === -1 && T.cursorIndex('startup') === -1);

// 恢复时间轴比例，避免影响后续断言
T.setPxPerSec(40);

/* ---------- 9. 技能形态原地替换 ---------- */

section('技能形态原地替换 setStepVariant');

const docId0 = T.getDocumentId();
T.load({ startupSteps: [], loopSteps: [] });
check('加载文档递增 getDocumentId', T.getDocumentId() === docId0 + 1);
T.clear();
check('清空文档递增 getDocumentId', T.getDocumentId() === docId0 + 2);

const baseStep = () => ({
  type: 'skill', id: 'l0', charId: 'augusta', action: 'ultimate', duration: 2.8,
  input: 'KeyR', hint: '开大', holdMs: 120, anchor: 'burst', setVar: 'energy', custom: 'keep',
  condition: { charId: 'augusta', action: 'resonance' }
});
const baseLoop = () => [
  baseStep(),
  { type: 'skill', id: 'l1', charId: 'augusta', action: 'ultimate', variant: 'ultimate2', duration: 2.8 },
  { type: 'note', id: 'l2', text: 'wait' },
  { type: 'skill', id: 'l3', charId: 'zani', action: 'resonance', hint: '顶层',
    params: { duration: 1.6, hint: '强化', variant: 'enhanced-resonance' } },
  { type: 'skill', id: 'l4', charId: 'zani', action: 'normal', variant: 'enhanced-normal1',
    params: { duration: 0.2, variant: 'enhanced-normal2' } },
  { type: 'skill', id: 'l5', charId: 'zani', action: 'normal', params: { duration: 0.2 } }
];
const baseStartup = () => [{ type: 'skill', id: 's0', charId: 'augusta', action: 'resonance', duration: 1.6 }];
const loadMain = () => T.load({ startupSteps: baseStartup(), loopSteps: baseLoop() }, { active: 'loop' });

loadMain();
const orig0 = T.getLoopSteps();
T.setCursor('loop', 0);
T.toggleSelection('loop', 0);
T.toggleSelection('loop', 2);
const rev0 = T.getRevision();
changeEvents.length = 0;
const r1 = T.setStepVariant('loop', 0, 'ultimate3', {
  expectedStep: orig0[0], expectedDocumentId: T.getDocumentId()
});
const after1 = T.getLoopSteps();
check('基础形态可原地替换为三段并返回 changed',
  r1.ok === true && r1.changed === true && after1[0].variant === 'ultimate3' && after1[0] !== orig0[0]);
const expected0 = Object.assign({}, orig0[0], { variant: 'ultimate3' });
check('替换只变更 variant，步骤 ID / 角色 / 动作 / 键位 / 时长 / 提示 / 扩展字段与其余步骤不变',
  JSON.stringify(after1[0]) === JSON.stringify(expected0) &&
  JSON.stringify(after1.slice(1)) === JSON.stringify(orig0.slice(1)) &&
  JSON.stringify(T.getStartupSteps()) === JSON.stringify(baseStartup()) &&
  orig0[0].variant === undefined && after1[0].duration === 2.8 && after1[0].input === 'KeyR' &&
  after1[0].holdMs === 120 && after1[0].anchor === 'burst' && after1[0].setVar === 'energy' &&
  after1[0].custom === 'keep' && !Object.prototype.hasOwnProperty.call(after1[0], 'params'));
check('替换保留原对象、当前段、指针与多选选区',
  T.getActive() === 'loop' && T.cursorIndex('loop') === 0 &&
  T.getSelection().map(ref => ref.segment + ':' + ref.index).join() === 'loop:0,loop:2');
check('有效替换只产生一次非视图变更通知与一次内容版本',
  changeEvents.length === 1 && changeEvents[0].viewOnly === false && changeEvents[0].active === 'loop' &&
  T.getRevision() === rev0 + 1);
T.undo();
const undone0 = T.getLoopSteps();
check('撤销一次恢复原形态与全部字段', JSON.stringify(undone0) === JSON.stringify(orig0) &&
  !Object.prototype.hasOwnProperty.call(undone0[0], 'variant') && T.cursorIndex('loop') === 0);
T.redo();
check('重做一次恢复新形态', T.getLoopSteps()[0].variant === 'ultimate3' && T.cursorIndex('loop') === 0);

const stateAfterRedo = JSON.stringify(T.getLoopSteps());
changeEvents.length = 0;
const revNoop = T.getRevision();
const noop = T.setStepVariant('loop', 0, 'ultimate3');
check('重复选择当前形态不写历史、不通知、不递增版本',
  noop.ok === true && noop.changed === false && JSON.stringify(T.getLoopSteps()) === stateAfterRedo &&
  changeEvents.length === 0 && T.getRevision() === revNoop);
const badCases = [
  T.setStepVariant('loop', 2, 'ultimate2'),
  T.setStepVariant('loop', 0, 'enhanced-resonance'),
  T.setStepVariant('loop', 0, 'UP'),
  T.setStepVariant('loop', 0, 3),
  T.setStepVariant('loop', 99, 'ultimate2'),
  T.setStepVariant('other', 0, 'ultimate2'),
  T.setStepVariant('loop', 0, '', { expectedStep: orig0[0], expectedDocumentId: T.getDocumentId() }),
  T.setStepVariant('loop', 0, '', { expectedDocumentId: T.getDocumentId() + 1 })
];
check('注释 / 跨角色形态 / 非法键 / 越界 / 过期步骤与文档均安全拒绝且零副作用',
  badCases[0].ok === false && badCases[0].reason === 'target' &&
  badCases[1].reason === 'variant' && badCases[2].reason === 'variant' && badCases[3].reason === 'variant' &&
  badCases[4].reason === 'index' && badCases[5].reason === 'index' &&
  badCases[6].reason === 'stale' && badCases[7].reason === 'stale' &&
  JSON.stringify(T.getLoopSteps()) === stateAfterRedo && changeEvents.length === 0 && T.getRevision() === revNoop);

T.undo();
const redoBefore = T.canRedo();
const revNoRedo = T.getRevision();
changeEvents.length = 0;
const undoState = JSON.stringify(T.getLoopSteps());
const sameBase = T.setStepVariant('loop', 0, '');
const invalidWhileUndo = T.setStepVariant('loop', 0, 'non-existent');
check('当前形态点击 / 非法形态不丢重做栈、不写轴',
  redoBefore === true && sameBase.ok === true && sameBase.changed === false &&
  invalidWhileUndo.ok === false && T.canRedo() === true &&
  JSON.stringify(T.getLoopSteps()) === undoState && changeEvents.length === 0 &&
  T.getRevision() === revNoRedo);
T.redo();

// 仅有 params.variant / 顶层与嵌套同时存在 / 旧版扁平步骤
loadMain();
const menu3 = StepVariant.menu(T.getLoopSteps()[3]);
check('仅有 params.variant 的 v4 步骤识别为当前形态',
  menu3 && menu3.action === 'resonance' && menu3.currentVariant === 'enhanced-resonance' &&
  menu3.options.map(o => o.kind + ':' + (o.key || '')).join() === 'base:,variant:enhanced-resonance');
const orig3 = T.getLoopSteps()[3];
const r3 = T.setStepVariant('loop', 3, '');
const after3 = T.getLoopSteps()[3];
check('仅有 params.variant 的步骤切回基础删除嵌套形态并保留其余参数',
  r3.ok && r3.changed && !Object.prototype.hasOwnProperty.call(after3, 'variant') &&
  after3.params && !Object.prototype.hasOwnProperty.call(after3.params, 'variant') &&
  after3.params.duration === 1.6 && after3.params.hint === '强化' && after3.hint === '顶层' &&
  after3.id === 'l3' && orig3.params.variant === 'enhanced-resonance');
const r3b = T.setStepVariant('loop', 3, 'enhanced-resonance');
const after3b = T.getLoopSteps()[3];
check('基础形态恢复为变体时克隆 params 并同步顶层与 params.variant',
  r3b.ok && r3b.changed && after3b.variant === 'enhanced-resonance' &&
  after3b.params.variant === 'enhanced-resonance' && after3b.params.duration === 1.6 && after3b.id === 'l3');
T.undo();
check('撤销一次回到无 variant 残留的基础形态',
  !Object.prototype.hasOwnProperty.call(T.getLoopSteps()[3], 'variant') &&
  !Object.prototype.hasOwnProperty.call(T.getLoopSteps()[3].params, 'variant'));

const menu4 = StepVariant.menu(T.getLoopSteps()[4]);
check('顶层与 params 同时存在时按 params 优先识别当前形态',
  menu4 && menu4.currentVariant === 'enhanced-normal2' && menu4.options.length === 4);
const orig4 = T.getLoopSteps()[4];
const r4 = T.setStepVariant('loop', 4, '');
const after4 = T.getLoopSteps()[4];
check('切回基础同时清除顶层与 params 的 variant 且其余数据不变',
  r4.ok && r4.changed && !Object.prototype.hasOwnProperty.call(after4, 'variant') &&
  after4.params && !Object.prototype.hasOwnProperty.call(after4.params, 'variant') &&
  after4.params.duration === 0.2 && after4.id === 'l4' &&
  orig4.variant === 'enhanced-normal1' && orig4.params.variant === 'enhanced-normal2');

loadMain();
const menu1 = StepVariant.menu(T.getLoopSteps()[1]);
const r1b = T.setStepVariant('loop', 1, 'ultimate3');
const after1b = T.getLoopSteps()[1];
check('旧版扁平步骤识别当前形态，替换仅更新顶层 variant 不新增 params',
  menu1.currentVariant === 'ultimate2' && r1b.changed && after1b.variant === 'ultimate3' &&
  !Object.prototype.hasOwnProperty.call(after1b, 'params') && after1b.id === 'l1');

loadMain();
const menu5 = StepVariant.menu(T.getLoopSteps()[5]);
const baseNoop5 = T.setStepVariant('loop', 5, '');
check('无 variant 字段的步骤点击基础形态为 no-op',
  menu5.currentVariant === '' && baseNoop5.ok === true && baseNoop5.changed === false &&
  JSON.stringify(T.getLoopSteps()[5]) === JSON.stringify(baseLoop()[5]));
const r5 = T.setStepVariant('loop', 5, 'heavy-finale');
const after5 = T.getLoopSteps()[5];
check('v4 params 步骤写入形态时同步顶层与 params，且保留原 params 键',
  r5.changed && after5.variant === 'heavy-finale' && after5.params.variant === 'heavy-finale' &&
  after5.params.duration === 0.2 && r5.step.id === 'l5');
T.undo();
check('撤销一次移除新写入的顶层与 params.variant',
  !Object.prototype.hasOwnProperty.call(T.getLoopSteps()[5], 'variant') &&
  !Object.prototype.hasOwnProperty.call(T.getLoopSteps()[5].params, 'variant') &&
  T.getLoopSteps()[5].params.duration === 0.2);

// 多选、非当前编辑段与 200 步满段
const multiSteps = [
  { type: 'skill', id: 'm0', charId: 'augusta', action: 'ultimate' },
  { type: 'skill', id: 'm1', charId: 'augusta', action: 'ultimate', variant: 'ultimate2' },
  { type: 'skill', id: 'm2', charId: 'augusta', action: 'ultimate' }
];
T.load({
  startupSteps: [{ type: 'skill', id: 'st0', charId: 'augusta', action: 'resonance', variant: 'resonance2' }],
  loopSteps: multiSteps
}, { active: 'loop' });
T.setCursor('loop', 0);
T.toggleSelection('loop', 0); T.toggleSelection('loop', 1); T.toggleSelection('loop', 2);
changeEvents.length = 0;
const rm = T.setStepVariant('loop', 1, 'ultimate3');
const afterMulti = T.getLoopSteps();
check('多选时只改右键目标项，其他所选与指针保持',
  rm.ok && rm.changed && afterMulti.map(s => s.variant || '').join() === ',ultimate3,' &&
  afterMulti.map(s => s.id).join() === 'm0,m1,m2' &&
  T.cursorIndex('loop') === 0 &&
  T.getSelection().map(r => r.segment + ':' + r.index).join() === 'loop:0,loop:1,loop:2' &&
  changeEvents.length === 1);
const rs = T.setStepVariant('startup', 0, 'resonance3');
check('非当前编辑段的目标也可替换且不切换当前段与指针',
  rs.ok && rs.changed && T.getStartupSteps()[0].variant === 'resonance3' && T.getActive() === 'loop' &&
  T.cursorIndex('loop') === 0 && afterMulti.map(s => s.variant || '').join() === ',ultimate3,');

const fullSteps = Array.from({ length: 199 }, (_, i) => ({ type: 'note', id: 'n' + i, text: String(i) }));
fullSteps.push({ type: 'skill', id: 'last', charId: 'augusta', action: 'ultimate', duration: 2.8 });
T.load({ startupSteps: [], loopSteps: fullSteps }, { active: 'loop' });
T.setCursor('loop', 199);
T.toggleSelection('loop', 199);
changeEvents.length = 0;
const revFull = T.getRevision();
const rFull = T.setStepVariant('loop', 199, 'ultimate3');
check('200 步满段可替换虚拟末步且不触发容量拒绝',
  rFull.ok && rFull.changed && T.getLoopSteps().length === 200 &&
  T.getLoopSteps()[199].variant === 'ultimate3' && T.getLoopSteps()[199].id === 'last' &&
  T.cursorIndex('loop') === 199 && T.getSelection().length === 1 &&
  changeEvents.length === 1 && T.getRevision() === revFull + 1);
T.undo();
check('满段撤销一次恢复末步原形态并保持 200 步', T.getLoopSteps().length === 200 &&
  !Object.prototype.hasOwnProperty.call(T.getLoopSteps()[199], 'variant') && T.cursorIndex('loop') === 199);

// 打开后目标被删除 / 重排 / 换轴 / 注册失效
T.load({
  startupSteps: [],
  loopSteps: [
    { type: 'skill', id: 'a', charId: 'augusta', action: 'ultimate' },
    { type: 'skill', id: 'b', charId: 'augusta', action: 'ultimate' }
  ]
}, { active: 'loop' });
const openedStep = T.getLoopSteps()[0];
const openedDoc = T.getDocumentId();
T.removeStep(0);
changeEvents.length = 0;
const afterDelete = T.setStepVariant('loop', 0, 'ultimate3', {
  expectedStep: openedStep, expectedDocumentId: openedDoc
});
check('菜单打开后目标被删除，同索引新步骤不会被误改',
  afterDelete.ok === false && afterDelete.reason === 'stale' &&
  T.getLoopSteps()[0].id === 'b' && !Object.prototype.hasOwnProperty.call(T.getLoopSteps()[0], 'variant') &&
  changeEvents.length === 0);

T.load({
  startupSteps: [],
  loopSteps: [
    { type: 'skill', id: 'x', charId: 'augusta', action: 'ultimate' },
    { type: 'skill', id: 'y', charId: 'augusta', action: 'ultimate' }
  ]
}, { active: 'loop' });
const xStep = T.getLoopSteps()[0];
T.moveStep(0, 2);
const afterMove = T.setStepVariant('loop', 0, 'ultimate3', { expectedStep: xStep });
check('重排后旧步骤引用被拒绝，不改写同索引新步骤',
  afterMove.ok === false && afterMove.reason === 'stale' &&
  T.getLoopSteps()[0].id === 'y' && !Object.prototype.hasOwnProperty.call(T.getLoopSteps()[0], 'variant'));

T.load({
  startupSteps: [],
  loopSteps: [{ type: 'skill', id: 'c', charId: 'augusta', action: 'ultimate' }]
}, { active: 'loop' });
changeEvents.length = 0;
const afterReload = T.setStepVariant('loop', 0, 'ultimate2', {
  expectedStep: openedStep, expectedDocumentId: openedDoc
});
check('换轴后文档标识变化，旧上下文替换被拒绝',
  afterReload.ok === false && afterReload.reason === 'stale' &&
  T.getLoopSteps()[0].id === 'c' && changeEvents.length === 0);

T.load({
  startupSteps: [],
  loopSteps: [{ type: 'skill', id: 'z', charId: 'augusta', action: 'ultimate' }]
}, { active: 'loop' });
const stepZ = T.getLoopSteps()[0];
const savedExtras = EXTRA_ICONS.augusta;
EXTRA_ICONS.augusta = [];
const removedMenu = T.setStepVariant('loop', 0, 'ultimate2', { expectedStep: stepZ });
EXTRA_ICONS.augusta = savedExtras;
check('提交前复核候选：形态注册失效时安全取消',
  removedMenu.ok === false && removedMenu.reason === 'target' &&
  T.getLoopSteps()[0].id === 'z' && !Object.prototype.hasOwnProperty.call(T.getLoopSteps()[0], 'variant'));

/* ---------- 10. 多选批量原地修改 updateSelected ---------- */

section('多选批量原地修改 updateSelected');

const batchBase = () => T.load({
  startupSteps: [
    { type: 'skill', id: 's0', charId: 'augusta', action: 'resonance', duration: 1.6 },
    { type: 'skill', id: 's1', charId: 'sanhua', action: 'resonance', duration: 1.6 }
  ],
  loopSteps: [
    { type: 'skill', id: 'l0', charId: 'augusta', action: 'ultimate', duration: 2.8 },
    { type: 'skill', id: 'l1', charId: 'augusta', action: 'ultimate', duration: 2.8, params: { duration: 2.8 } },
    { type: 'note', id: 'l2', text: 'wait', duration: 0.5 },
    { type: 'skill', id: 'l3', charId: 'zani', action: 'normal', duration: 0.2 }
  ]
}, { active: 'loop' });

batchBase();
T.setCursor('loop', 1);
T.setSelection([{ segment: 'loop', index: 0 }, { segment: 'loop', index: 1 }, { segment: 'startup', index: 0 }]);
const beforeBatch = JSON.stringify([T.getStartupSteps(), T.getLoopSteps()]);
const revBefore = T.getRevision();
changeEvents.length = 0;
const batchRes = T.updateSelected((step, ref) => Object.assign({}, step, { hint: '批量-' + ref.segment }));
const afterBatch = { startup: T.getStartupSteps(), loop: T.getLoopSteps() };
check('跨段批量更新选中步骤并保留选区 / 指针 / 其余步骤不变',
  batchRes.ok && batchRes.changed && batchRes.count === 3 &&
  afterBatch.startup[0].hint === '批量-startup' && afterBatch.startup[1].hint === undefined &&
  afterBatch.loop[0].hint === '批量-loop' && afterBatch.loop[1].hint === '批量-loop' &&
  afterBatch.loop[2].hint === undefined && afterBatch.loop[3].hint === undefined &&
  T.getActive() === 'loop' && T.cursorIndex('loop') === 1 &&
  T.getSelection().map(ref => ref.segment + ':' + ref.index).join() === 'startup:0,loop:0,loop:1');
check('批量更新只记一次撤销与一次非视图通知',
  T.canUndo() && T.getRevision() === revBefore + 1 && changeEvents.length === 1 &&
  changeEvents[0].viewOnly === false);
T.undo();
check('撤销一次恢复全部选中步骤原内容',
  JSON.stringify([T.getStartupSteps(), T.getLoopSteps()]) === beforeBatch);
T.redo();
check('重做一次整批恢复', T.getStartupSteps()[0].hint === '批量-startup' &&
  T.getLoopSteps()[0].hint === '批量-loop' && T.getLoopSteps()[1].hint === '批量-loop');

batchBase();
T.setSelection([{ segment: 'loop', index: 0 }, { segment: 'loop', index: 1 }]);
const revNoop2 = T.getRevision();
const undoNoop2 = T.canUndo();
changeEvents.length = 0;
const sameRes = T.updateSelected(step => step);
check('全部返回原对象时不写历史、不通知、不递增版本',
  sameRes.ok && !sameRes.changed && sameRes.count === 0 &&
  T.canUndo() === undoNoop2 && T.getRevision() === revNoop2 && changeEvents.length === 0);

const revReject = T.getRevision();
const beforeReject = JSON.stringify(T.getLoopSteps());
changeEvents.length = 0;
const rejectRes = T.updateSelected((step, ref) => ref.index === 1 ? false : Object.assign({}, step, { hint: '不应写入' }));
check('任一步返回 false 整批原子取消，无部分写入与副作用',
  rejectRes.ok === false && rejectRes.reason === 'target' &&
  JSON.stringify(T.getLoopSteps()) === beforeReject &&
  T.getRevision() === revReject && changeEvents.length === 0 && T.canUndo() === false);

T.clearSelection();
const emptyRes = T.updateSelected(step => step);
T.setSelection([{ segment: 'loop', index: 0 }]);
const staleRes = T.updateSelected(step => step, { expectedDocumentId: T.getDocumentId() + 1 });
const badUpdater = T.updateSelected(null);
check('空选区 / 过期文档 / 非法更新器均安全拒绝',
  emptyRes.ok === false && emptyRes.reason === 'empty' &&
  staleRes.ok === false && staleRes.reason === 'stale' &&
  badUpdater.ok === false && badUpdater.reason === 'updater');

/* ---------- 汇总 ---------- */

console.log('\n' + '-'.repeat(56));
console.log(`timeline 单测: ${pass + fail} 项 · 通过 ${pass} · 失败 ${fail}`);
console.log('-'.repeat(56));
process.exit(fail ? 1 : 0);
