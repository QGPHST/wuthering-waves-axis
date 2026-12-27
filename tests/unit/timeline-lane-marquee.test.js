#!/usr/bin/env node
/* ============================================================
 * 纯逻辑单测 · 分轨鼠标框选几何与选区提交
 *
 * 覆盖:
 *   - 四方向 / 反向拖过起点 / 回缩 / 空框 / 边界仅触边不算命中
 *   - 跨行、未归行与注释额外行、重复动作分别计数
 *   - 同列不同行不互相命中、隐藏项跳过、200 步未挂载项可命中
 *   - Shift 并集去重与非法项过滤
 *   - Timeline.setSelection 校验 / 去重 / 排序 / 事件与绘制次数 / 无历史
 * 运行: node tests/unit/timeline-lane-marquee.test.js
 * ============================================================ */

'use strict';

const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.resolve(__dirname, '..', '..');

let pass = 0;
let fail = 0;
const failures = [];

function check(name, cond, detail) {
  if (cond) {
    pass += 1;
    console.log('  \u2713 ' + name);
  } else {
    fail += 1;
    failures.push(name);
    console.log('  \u2717 ' + name + (detail ? ' \u2192 ' + detail : ''));
  }
}

function eq(name, actual, expected) {
  const same = JSON.stringify(actual) === JSON.stringify(expected);
  check(name, same, '期望 ' + JSON.stringify(expected) + '，实际 ' + JSON.stringify(actual));
}

function section(title) {
  console.log('\n' + title);
}

/* ---------- 浏览器环境替身 ---------- */

const store = new Map();
let writes = 0;
let paints = 0;
const selectionEvents = [];
let changeEvents = 0;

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
    setItem: (key, value) => { writes += 1; store.set(key, String(value)); }
  },
  document: {
    dispatchEvent(event) {
      if (event && event.type === 'ww:selection-changed') selectionEvents.push(event.detail);
      return true;
    },
    querySelectorAll() { paints += 1; return []; }
  },
  CustomEvent: FakeCustomEvent,
  setTimeout: () => 0,
  clearTimeout: () => {},
  Storage: { saveDraft() { writes += 1; } },
  App: { getTeam: () => [] },
  WeakSet,
  Map,
  Set,
  Math,
  Number,
  Array,
  JSON,
  Object
};

vm.createContext(sandbox);
const timelineSrc = fs.readFileSync(path.join(ROOT, 'js', 'timeline.js'), 'utf8');
const marqueeSrc = fs.readFileSync(path.join(ROOT, 'js', 'timeline-lane-marquee.js'), 'utf8');
vm.runInContext(timelineSrc + '\n;globalThis.Timeline = Timeline;', sandbox, { filename: 'js/timeline.js' });
vm.runInContext(marqueeSrc + '\n;globalThis.Marquee = TimelineLaneMarquee;', sandbox, { filename: 'js/timeline-lane-marquee.js' });

const T = sandbox.Timeline;
const M = sandbox.Marquee;
if (!T || !M) {
  console.error('无法载入 Timeline 或 TimelineLaneMarquee');
  process.exit(1);
}
T.onChange(change => { if (!change.viewOnly) changeEvents += 1; });

const skill = (charId, action, extra) => Object.assign({ type: 'skill', charId, action: action || 'normal' }, extra || {});
const clone = value => JSON.parse(JSON.stringify(value));

function sampleSteps() {
  return {
    startupSteps: ['normal', 'resonance', 'echo', 'ultimate'].map(action => skill('shorekeeper', action)),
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

/* ---------- 合成参考场景布局 ----------
 * 队伍：心 / 爱弥斯 / 洛瑟菈；循环 10 列：
 *   0 未归行(莉莉 E)，1-3 心(切人/普攻/普攻)，4-9 未归行(切莉莉/普攻/重击/重击/Q/R)
 * 4 行（3 角色 + 未归行），行高 60，未归行卡片高 48。
 */
const REF_COLUMNS = [
  { index: 0, row: null },
  { index: 1, row: 0 },
  { index: 2, row: 0 },
  { index: 3, row: 0 },
  { index: 4, row: null },
  { index: 5, row: null },
  { index: 6, row: null },
  { index: 7, row: null },
  { index: 8, row: null },
  { index: 9, row: null }
];
const REF_LAYOUT = {
  columns: REF_COLUMNS,
  rowsCount: 4,
  ruler: 32,
  trackHeight: 272,
  colWidth: 90,
  regular: { w: 60, h: 60 },
  other: { w: 81, h: 48 }
};

function main() {
  section('1. 矩形归一化 / 交集 / 正面积判定');

  eq('四方向归一化（右下）', M.normalizeRect({ x: 10, y: 20 }, { x: 110, y: 80 }),
    { left: 10, top: 20, right: 110, bottom: 80, width: 100, height: 60 });
  eq('四方向归一化（左上）', M.normalizeRect({ x: 110, y: 80 }, { x: 10, y: 20 }),
    { left: 10, top: 20, right: 110, bottom: 80, width: 100, height: 60 });
  eq('反向拖过起点（右上 / 左下）',
    [M.normalizeRect({ x: 10, y: 80 }, { x: 110, y: 20 }), M.normalizeRect({ x: 110, y: 20 }, { x: 10, y: 80 })],
    [
      { left: 10, top: 20, right: 110, bottom: 80, width: 100, height: 60 },
      { left: 10, top: 20, right: 110, bottom: 80, width: 100, height: 60 }
    ]);
  eq('零位移矩形宽高为 0', M.normalizeRect({ x: 5, y: 5 }, { x: 5, y: 5 }),
    { left: 5, top: 5, right: 5, bottom: 5, width: 0, height: 0 });

  const a = { left: 0, top: 0, right: 10, bottom: 10 };
  check('正面积相交：重叠 / 包含 / 仅触边 / 分离',
    M.positiveIntersect(a, { left: 5, top: 5, right: 15, bottom: 15 }) &&
    M.positiveIntersect(a, { left: 2, top: 2, right: 4, bottom: 4 }) &&
    !M.positiveIntersect(a, { left: 10, top: 0, right: 20, bottom: 10 }) &&
    !M.positiveIntersect(a, { left: 10.01, top: 0, right: 20, bottom: 10 }) &&
    !M.positiveIntersect(a, { left: 0, top: 10, right: 10, bottom: 20 }) &&
    M.positiveIntersect(a, { left: 0, top: 9.99, right: 10, bottom: 20 }) &&
    !M.positiveIntersect(a, { left: 0, top: 0, right: 0, bottom: 10 }));

  const clipped = M.intersectRect({ left: 0, top: 0, right: 10, bottom: 10 }, { left: 5, top: 5, right: 20, bottom: 20 });
  eq('矩形交集', clipped, { left: 5, top: 5, right: 10, bottom: 10, width: 5, height: 5 });
  eq('无重叠交集返回 null', M.intersectRect({ left: 0, top: 0, right: 2, bottom: 2 }, { left: 5, top: 5, right: 9, bottom: 9 }), null);
  check('仅触边交集宽为 0 且不算正面积命中',
    (() => {
      const r = M.intersectRect({ left: 0, top: 0, right: 5, bottom: 5 }, { left: 5, top: 0, right: 9, bottom: 5 });
      return r && r.width === 0 && !M.positiveIntersect(r, { left: 5, top: 0, right: 9, bottom: 5 });
    })());

  section('2. 卡片主体矩形与命中（跨行 / 未归行 / 注释 / 边界）');

  const cards = M.layoutCards(REF_LAYOUT);
  eq('全部 10 列均生成卡片主体矩形（含未挂载项）', cards.length, 10);
  check('未归行 / 注释使用额外行与较矮矩形尺寸',
    cards[0].extra && cards[0].row === 3 && cards[0].rect.top === 218 && cards[0].rect.bottom === 266 &&
    cards[1].extra === false && cards[1].row === 0 && cards[1].rect.top === 32 && cards[1].rect.bottom === 92);

  const refRect = { left: 1, top: 200, right: 890, bottom: 268 };
  eq('参考场景：框住未归行 7 步，上方心 3 步不被选中',
    M.hitIndices(refRect, REF_LAYOUT), [0, 4, 5, 6, 7, 8, 9]);
  eq('同 x 范围只框上方角色行 → 仅命中 3 步',
    M.hitIndices({ left: 1, top: 30, right: 890, bottom: 95 }, REF_LAYOUT), [1, 2, 3]);
  eq('跨行全高选框 → 命中全部 10 步（每列独立判定）',
    M.hitIndices({ left: 1, top: 30, right: 890, bottom: 268 }, REF_LAYOUT), [0, 1, 2, 3, 4, 5, 6, 7, 8, 9]);
  eq('跨行仅覆盖第 2、3 列与额外行左侧 → 命中对应卡片',
    M.hitIndices({ left: 190, top: 30, right: 450, bottom: 268 }, REF_LAYOUT), [2, 3, 4]);

  // 回缩：从宽框缩到只覆盖第 5 列
  eq('回缩后只剩仍在框内的步骤',
    M.hitIndices({ left: 450, top: 200, right: 540, bottom: 268 }, REF_LAYOUT), [5]);
  // 四方向：反向起止点归一化后命中一致
  const forward = M.normalizeRect({ x: 1, y: 200 }, { x: 890, y: 268 });
  const backward = M.normalizeRect({ x: 890, y: 268 }, { x: 1, y: 200 });
  eq('反向拖过起点命中与正向一致',
    [M.hitIndices(forward, REF_LAYOUT), M.hitIndices(backward, REF_LAYOUT)],
    [[0, 4, 5, 6, 7, 8, 9], [0, 4, 5, 6, 7, 8, 9]]);

  // 边界：仅触边不算命中，进入 0.1px 才命中
  eq('选框右边仅触及卡片左边 → 不命中',
    M.hitIndices({ left: 100, top: 40, right: 105, bottom: 80 }, REF_LAYOUT), []);
  eq('选框右边进入卡片 0.1px → 命中',
    M.hitIndices({ left: 100, top: 40, right: 105.1, bottom: 80 }, REF_LAYOUT), [1]);
  eq('选框下边仅触及卡片上边 → 不命中',
    M.hitIndices({ left: 110, top: 0, right: 160, bottom: 32 }, REF_LAYOUT), []);
  eq('选框下边进入卡片 0.1px → 命中',
    M.hitIndices({ left: 110, top: 0, right: 160, bottom: 32.1 }, REF_LAYOUT), [1]);

  // 空框 / 仅触边 / 框外
  eq('空框（零宽高）不命中',
    [M.hitIndices({ left: 100, top: 100, right: 100, bottom: 200 }, REF_LAYOUT),
      M.hitIndices({ left: 100, top: 100, right: 200, bottom: 100 }, REF_LAYOUT)], [[], []]);
  eq('完全在轨道外的选框不命中',
    M.hitIndices({ left: -100, top: 0, right: -1, bottom: 300 }, REF_LAYOUT), []);

  // 重复动作（两次重击）各算一步；注释也在额外行可选中
  const dupLayout = Object.assign({}, REF_LAYOUT, {
    columns: [
      { index: 0, row: null, type: 'note' },
      { index: 1, row: null, type: 'skill' },
      { index: 2, row: null, type: 'skill' },
      { index: 3, row: null, type: 'skill' }
    ]
  });
  eq('注释与重复动作分别按列命中，不合并同动作步骤',
    M.hitIndices({ left: 0, top: 210, right: 400, bottom: 270 }, dupLayout), [0, 1, 2, 3]);

  // 跳过真正隐藏项
  eq('隐藏项不参与命中',
    M.hitIndices(refRect, REF_LAYOUT, { isHidden: index => index === 5 || index === 7 }), [0, 4, 6, 8, 9]);

  // 200 步虚拟轴：未挂载项仍按列 / 行 / 尺寸命中，末步可选中
  const longColumns = Array.from({ length: 200 }, (_, index) => ({ index, row: index % 2 }));
  const longLayout = {
    columns: longColumns,
    rowsCount: 2,
    ruler: 32,
    trackHeight: 152,
    colWidth: 20,
    regular: { w: 18, h: 18 },
    other: { w: 18, h: 18 }
  };
  const lastCard = M.layoutCards(longLayout)[199];
  eq('200 步虚拟轴末步未挂载时仍可按几何命中',
    M.hitIndices(lastCard.rect, longLayout), [199]);
  eq('200 步跨屏大框覆盖连续索引',
    M.hitIndices({ left: 3000, top: 0, right: 4000, bottom: 200 }, longLayout).slice(0, 3),
    [150, 151, 152]);

  section('3. Shift 追加与引用过滤');

  const base = [{ segment: 'startup', index: 1 }, { segment: 'loop', index: 1 }, { segment: 'loop', index: 2 }];
  eq('普通框选替换原选区',
    M.finalRefs(base, [1, 2], false, 'loop'), [{ segment: 'loop', index: 1 }, { segment: 'loop', index: 2 }]);
  eq('Shift 追加保留另一段原选项并去重排序',
    M.finalRefs(base, [2, 3], true, 'loop'),
    [{ segment: 'startup', index: 1 }, { segment: 'loop', index: 1 }, { segment: 'loop', index: 2 }, { segment: 'loop', index: 3 }]);
  eq('Shift 空框保留原选区', M.finalRefs(base, [], true, 'loop'),
    [{ segment: 'startup', index: 1 }, { segment: 'loop', index: 1 }, { segment: 'loop', index: 2 }]);
  eq('普通空框清空选区', M.finalRefs(base, [], false, 'loop'), []);
  eq('非法引用被过滤', M.finalRefs(
    [{ segment: 'bad', index: 1 }, { segment: 'loop', index: -1 }, { segment: 'loop', index: 1.5 }, null],
    [{ segment: 'loop', index: 2 }, null, 3], true, 'loop'),
    [{ segment: 'loop', index: 2 }, { segment: 'loop', index: 3 }]);

  section('4. Timeline.setSelection 事件 / 绘制 / 无历史');

  T.load(sampleSteps(), { active: 'loop' });
  selectionEvents.length = 0;
  paints = 0;
  writes = 0;
  changeEvents = 0;
  const revisionBefore = T.getRevision();
  const loopBefore = clone(T.getLoopSteps());
  const startupBefore = clone(T.getStartupSteps());

  const first = T.setSelection([
    { segment: 'loop', index: 7 },
    { segment: 'loop', index: 1 },
    { segment: 'loop', index: 7 },
    { segment: 'startup', index: 1 },
    { segment: 'loop', index: 99 },
    { segment: 'startup', index: -1 },
    { segment: 'bad', index: 0 },
    { segment: 'loop', index: 1.5 },
    null
  ]);
  eq('一次设置：校验、去重、按段与索引排序',
    first, [{ segment: 'startup', index: 1 }, { segment: 'loop', index: 1 }, { segment: 'loop', index: 7 }]);
  eq('实际变化只绘制一次、派发一次选区事件',
    [paints, selectionEvents.length, selectionEvents[0] && selectionEvents[0].selection],
    [1, 1, first]);

  const sameSetReordered = T.setSelection([
    { segment: 'loop', index: 7 }, { segment: 'startup', index: 1 }, { segment: 'loop', index: 1 }
  ]);
  eq('相同选区（不同顺序 / 重复项）不重复绘制或派发事件',
    [sameSetReordered.length, paints, selectionEvents.length], [3, 1, 1]);

  T.setSelection([{ segment: 'loop', index: 1 }]);
  eq('选区实际缩小再次派发一次', [T.getSelection(), paints, selectionEvents.length],
    [[{ segment: 'loop', index: 1 }], 2, 2]);

  T.setSelection([]);
  T.setSelection([]);
  eq('空选区清空一次，重复清空不派发',
    [T.getSelection().length, paints, selectionEvents.length], [0, 3, 3]);

  T.toggleSelection('loop', 2);
  T.setSelection([{ segment: 'loop', index: 2 }]);
  eq('与现有选区一致时不重复派发',
    [T.getSelection().length, paints, selectionEvents.length], [1, 4, 4]);

  check('仅改选区不写历史 / 草稿 / 步骤内容或触发轴变更',
    T.getRevision() === revisionBefore && writes === 0 && changeEvents === 0 &&
    JSON.stringify(T.getLoopSteps()) === JSON.stringify(loopBefore) &&
    JSON.stringify(T.getStartupSteps()) === JSON.stringify(startupBefore),
    JSON.stringify({ revision: T.getRevision(), writes, changeEvents }));
  check('选区事件均包含有效引用', selectionEvents.every(ev => ev && Array.isArray(ev.selection)));

  T.setSelection([{ segment: 'loop', index: 7 }, { segment: 'loop', index: 8 }]);
  const removed = T.removeSelected();
  eq('框选选区沿用批量删除，一次撤销可完整恢复',
    [removed, T.getLoopSteps().length, T.canUndo()], [2, 8, true]);
  T.undo();
  eq('撤销后恢复两段原步骤、清空选区',
    [JSON.stringify(T.getLoopSteps()), JSON.stringify(T.getStartupSteps()), T.getSelection().length],
    [JSON.stringify(loopBefore), JSON.stringify(startupBefore), 0]);
  T.redo();
  eq('重做再次删除，步骤计数一致', T.getLoopSteps().length, 8);
  T.undo();
  T.setSelection([{ segment: 'loop', index: 1 }, { segment: 'loop', index: 2 }]);
  const copied = T.copySelected('startup');
  eq('框选选区沿用批量复制与容量校验',
    [copied, T.getStartupSteps().length, T.getLoopSteps().length], [2, 6, 10]);
  T.undo();
  T.setSelection([{ segment: 'loop', index: 1 }, { segment: 'startup', index: 0 }]);
  const moved = T.moveSelected('startup');
  eq('框选选区沿用跨段移动',
    [moved, T.getStartupSteps().length, T.getLoopSteps().length], [2, 5, 9]);

  console.log('\n' + '-'.repeat(56));
  console.log('分轨框选几何与选区单测: ' + (pass + fail) + ' 项 · 通过 ' + pass + ' · 失败 ' + fail);
  if (fail) {
    console.log('失败项:');
    failures.forEach(name => console.log('  - ' + name));
    console.log('-'.repeat(56));
    process.exitCode = 1;
  } else {
    console.log('全部通过');
    console.log('-'.repeat(56));
  }
}

main();
