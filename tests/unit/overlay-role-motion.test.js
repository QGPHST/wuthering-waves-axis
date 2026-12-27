#!/usr/bin/env node
/* ============================================================
 * 纯逻辑单测 · 悬浮窗角色分段配色与动画时序（O7）
 *
 * 覆盖:
 *   六属性色 / 两名与三名同属性角色 / 相同队伍稳定 / 未知角色回退
 *   连续角色分组 / 切人归属 / 重复角色分段 / 注释与协奏 / 跨段与跨轮
 *   色框左右边界求交 / 极简容量与历史额度 / 动态动画时长 / 金色热值
 *
 * 运行: node tests/unit/overlay-role-motion.test.js
 * ============================================================ */

'use strict';

const path = require('path');

const ROOT = path.resolve(__dirname, '..', '..');
const Colors = require(path.join(ROOT, 'overlay', 'role-colors.js'));
const Segments = require(path.join(ROOT, 'overlay', 'role-segments.js'));
const View = require(path.join(ROOT, 'overlay', 'view.js'));

const ELEMENT_COLOR = {
  aero: '#7ed957', electro: '#4a9eff', fusion: '#ff6b35',
  glacio: '#00d4ff', havoc: '#a855f7', spectro: '#eed25e',
  neutral: '#9090a0'
};

const TEAM = ['xin', 'suoming', 'lili'];
const ELEMENTS = { xin: 'electro', suoming: 'electro', lili: 'spectro' };
const CHARS = Object.keys(ELEMENTS).reduce((out, id) => {
  out[id] = { id, name: id, element: ELEMENTS[id] };
  return out;
}, {});
const lookup = id => CHARS[id] || null;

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
  const same = Object.is(actual, expected) || JSON.stringify(actual) === JSON.stringify(expected);
  check(name, same, '期望 ' + JSON.stringify(expected) + '，实际 ' + JSON.stringify(actual));
}

function section(title) {
  console.log('\n' + title);
}

function step(extra) {
  return Object.assign({ type: 'skill', charId: 'xin', action: 'normal' }, extra || {});
}

/* ---------- 1. 属性色与同属性冲突 ---------- */

section('1. 属性色与同属性角色');

const six = ['aero', 'electro', 'fusion', 'glacio', 'havoc', 'spectro'].map((element, i) => {
  return Colors.assign(['c' + i], () => ({ element }), ELEMENT_COLOR).byId['c' + i];
});
eq('六种属性直接使用 data/constants.js 的属性色', six,
  ['#7ed957', '#4a9eff', '#ff6b35', '#00d4ff', '#a855f7', '#eed25e']);

const duo = Colors.assign(['xin', 'suoming'], lookup, ELEMENT_COLOR);
check('两名导电角色: 第一名保留属性色，第二名使用角色代表色',
  duo.byId.xin === '#4a9eff' && duo.byId.suoming === '#ff8079' &&
  Colors.distance(duo.byId.xin, duo.byId.suoming) >= Colors.MIN_DISTANCE,
  JSON.stringify(duo.byId));

const trio = Colors.assign(['a', 'b', 'c'], id => ({ element: 'electro' }), ELEMENT_COLOR);
const trioColors = [trio.byId.a, trio.byId.b, trio.byId.c];
const trioDistinct = new Set(trioColors.map(color => color.toLowerCase())).size === 3;
check('三名同属性角色颜色互不相同且都远离其他属性色',
  trioDistinct && trioColors[0] === '#4a9eff' &&
  trioColors.slice(1).every(color => Colors.farEnough(color, ['#4a9eff', '#eed25e']) ||
    Colors.distance(color, '#4a9eff') > 46),
  JSON.stringify(trioColors));

const mixed = Colors.assign(['a', 'b', 'c', 'd'], id => ({
  element: id === 'd' ? 'spectro' : 'electro'
}), ELEMENT_COLOR);
check('备用色不会与另一名队员的原始属性色冲突',
  mixed.byId.d === '#eed25e' &&
  Colors.distance(mixed.byId.b, mixed.byId.d) >= Colors.MIN_DISTANCE &&
  Colors.distance(mixed.byId.c, mixed.byId.d) >= Colors.MIN_DISTANCE,
  JSON.stringify(mixed.byId));

const again = Colors.assign(TEAM, lookup, ELEMENT_COLOR);
const stableTeam = Colors.assign(TEAM, lookup, ELEMENT_COLOR);
eq('相同队伍、相同槽位颜色分配稳定', again.byId, stableTeam.byId);

const unknown = Colors.assign(['missing'], () => null, ELEMENT_COLOR);
eq('未知角色回退中性色', Colors.colorOf(unknown, 'missing'), ELEMENT_COLOR.neutral);

/* ---------- 2. 连续角色分组 ---------- */

section('2. 连续角色分组');

const axis = {
  team: TEAM,
  startupSteps: [
    step({ charId: 'xin' }),
    step({ type: 'switch', to: 'suoming' })
  ],
  loopSteps: [
    step({ charId: 'suoming', action: 'resonance' }),
    step({ charId: 'suoming', action: 'normal' }),
    step({ type: 'note', text: '等变奏条' }),
    step({ charId: 'suoming', action: 'echo' }),
    step({ type: 'switch', to: 'lili' }),
    step({ charId: 'lili', action: 'assist' }),
    step({ charId: 'lili', action: 'ultimate' })
  ]
};
const colorMap = Colors.assign(TEAM, lookup, ELEMENT_COLOR);
const segments = Segments.buildSegments(axis, {
  ghosts: 2,
  neutral: ELEMENT_COLOR.neutral,
  colorOf: id => colorMap.byId[id] || ELEMENT_COLOR.neutral
});

eq('连续片段数量: 启动 2 + 循环 4 + 预告 1', segments.length, 7);
eq('启动段内切人归入目标角色',
  [segments[0].roleId, segments[1].roleId, segments[1].startGi], ['xin', 'suoming', 1]);
check('同角色连续技能共用一个色框',
  segments[2].roleId === 'suoming' && segments[2].startGi === 2 && segments[2].endGi === 3,
  JSON.stringify(segments[2]));
check('注释独立成中性片段且不并入其他角色',
  segments[3].kind === 'note' && segments[3].roleId === '' &&
  segments[3].color === ELEMENT_COLOR.neutral && segments[3].startGi === 4,
  JSON.stringify(segments[3]));
check('注释后同角色重新起段',
  segments[4].roleId === 'suoming' && segments[4].startGi === 5, JSON.stringify(segments[4]));
check('切人后的角色操作归入新角色',
  segments[5].roleId === 'lili' && segments[5].startGi === 6 && segments[5].endGi === 8,
  JSON.stringify(segments[5]));
check('启动段与循环段不跨段合并',
  segments[1].phase === 'startup' && segments[2].phase === 'loop' &&
  segments[1].endGi === 1 && segments[2].startGi === 2,
  JSON.stringify([segments[1], segments[2]]));
check('循环末步与下一轮预告独立成段，不跨轮合并',
  segments[6].ghost === true && segments[6].startGi === 9 && segments[6].endGi === 10 &&
  segments[5].ghost === false && segments[5].endGi === 8,
  JSON.stringify(segments[6]));

const assistGroup = Segments.buildSegments({
  team: ['xin'],
  startupSteps: [],
  loopSteps: [step({ charId: 'xin', action: 'assist' }), step({ charId: 'xin', action: 'normal' })]
}, { colorOf: () => '#4a9eff' });
check('协奏步骤按现有业务语义归入其 charId',
  assistGroup.length === 1 && assistGroup[0].roleId === 'xin' && assistGroup[0].endGi === 1,
  JSON.stringify(assistGroup));

const unknownGroup = Segments.buildSegments({
  team: [],
  startupSteps: [],
  loopSteps: [step({ charId: 'ghost-char' })]
}, { neutral: '#9090a0', colorOf: () => '' });
eq('未知角色使用中性色', unknownGroup[0].color, '#9090a0');

/* ---------- 3. 色框可视范围 ---------- */

section('3. 色框左右边界');

const shrinkLeft = Segments.frameRect(-80, 40, 0, 500);
check('左侧离开视口: 左边界贴合显示区，宽度收缩',
  shrinkLeft.left === 0 && shrinkLeft.width === 40 && shrinkLeft.clippedLeft === true,
  JSON.stringify(shrinkLeft));
const shrinkRight = Segments.frameRect(460, 620, 0, 500);
check('右侧进入视口: 右边界贴合显示区，宽度收缩',
  shrinkRight.left === 460 && shrinkRight.width === 40 && shrinkRight.clippedRight === true,
  JSON.stringify(shrinkRight));
const outside = Segments.frameRect(-220, -40, 0, 500);
check('完全离开视口不可见', outside.visible === false && outside.width === 0, JSON.stringify(outside));
const inside = Segments.frameRect(120, 300, 0, 500);
check('完整片段不裁切', inside.visible && inside.width === 180 &&
  !inside.clippedLeft && !inside.clippedRight, JSON.stringify(inside));

/* ---------- 4. 极简容量 ---------- */

section('4. 极简历史与预告容量');

const wide = View.miniPlan(980);
const narrow = View.miniPlan(562);
check('常规宽度约 16 个操作（3 历史 + 当前 + 12 预告）',
  wide.total === 16 && wide.history === 3 && wide.ahead === 12, JSON.stringify(wide));
check('窄窗约 10 个操作（2 历史 + 当前 + 7 预告）',
  narrow.total === 10 && narrow.history === 2 && narrow.ahead === 7, JSON.stringify(narrow));
const early = View.miniPlan(980, 0);
check('轴开始时没有历史，用剩余额度增加后续预告',
  early.history === 0 && early.ahead === 15 && early.ahead >= wide.ahead,
  JSON.stringify(early));
const mid = View.miniPlan(980, 1);
check('只有一步历史时只显示一步历史', mid.history === 1 && mid.ahead === 14, JSON.stringify(mid));
check('countsFor 极简返回历史 / 预告 / 总数',
  View.countsFor(980, 'mini').history === 3 &&
  View.countsFor(980, 'mini').ahead === 12 &&
  View.countsFor(980, 'mini').visible === 16,
  JSON.stringify(View.countsFor(980, 'mini')));

/* ---------- 5. 动态动画时长 ---------- */

section('5. 动态动画时长');

const expected = [
  [1500, 220], [1000, 220], [500, 220], [400, 180], [300, 135],
  [200, 90], [140, 63], [100, 45], [50, 38]
];
expected.forEach(pair => {
  eq('间隔 ' + pair[0] + 'ms → 动画 ' + pair[1] + 'ms',
    Segments.animationDuration(pair[0]), pair[1]);
});
eq('没有间隔数据时使用默认滑动时长',
  Segments.animationDuration(0), Segments.DEFAULT_SLIDE_MS);
check('动画时长单调且不超过上限',
  Segments.animationDuration(80) < Segments.animationDuration(120) &&
  Segments.animationDuration(160) <= Segments.MAX_SLIDE_MS,
  [Segments.animationDuration(80), Segments.animationDuration(120)].join(' / '));

eq('滑动中点两侧键帽各半金', [Segments.hotFor(0, 0.5), Segments.hotFor(1, 0.5)], [0.5, 0.5]);
eq('落位后只有当前步为金色', [Segments.hotFor(0, 1), Segments.hotFor(1, 1), Segments.hotFor(2, 1)], [0, 1, 0]);
eq('距离两步的步骤不参与金色', Segments.hotFor(0, 2), 0);

console.log('\n' + '-'.repeat(56));
console.log('角色分段配色 / 动画时序单测: ' + (pass + fail) + ' 项 · 通过 ' + pass + ' · 失败 ' + fail);
if (fail) {
  console.log('失败项:');
  failures.forEach(name => console.log('  - ' + name));
  process.exit(1);
}
console.log('全部通过');
