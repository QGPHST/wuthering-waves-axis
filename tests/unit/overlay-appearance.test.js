#!/usr/bin/env node
/* ============================================================
 * 纯逻辑单测 · js/overlay-appearance.js
 *
 * 覆盖悬浮窗「玩家自定义外观」的配置契约:
 *   - 默认值（字号 1 / 空颜色 = 跟随默认 / 卡片尺寸 0 = 跟随默认）
 *   - 数值钳制（字号 0.85–1.25 / 圆角 6–14 / 高度 60–88）
 *   - 颜色只接受 #rrggbb，非法值回落默认
 *   - 局部 patch 会与已有配置深合并
 *   - apply() 只写 CSS 变量，未自定义时移除变量
 *
 * 运行: node tests/unit/overlay-appearance.test.js
 * ============================================================ */

'use strict';

const path = require('path');

const ROOT = path.resolve(__dirname, '..', '..');
const Appearance = require(path.join(ROOT, 'js', 'overlay-appearance.js'));
const View = require(path.join(ROOT, 'overlay', 'view.js'));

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

/* ---------- 默认值 ---------- */

section('默认值');

eq('默认字号倍率 1', Appearance.DEFAULTS.fontScale, 1);
eq('默认强调色留空（跟随 CSS）', Appearance.DEFAULTS.accent, '');
eq('默认 HUD 色留空（跟随 CSS）', Appearance.DEFAULTS.hud, '');
eq('默认卡片圆角 0（跟随 CSS）', Appearance.DEFAULTS.cardRadius, 0);
eq('默认卡片高度 0（跟随 CSS）', Appearance.DEFAULTS.cardHeight, 0);
eq('非法输入回落默认值', Appearance.sanitize(null), Appearance.DEFAULTS);

/* ---------- 数值钳制 ---------- */

section('数值钳制');

eq('字号低于下限钳制为 0.85', Appearance.sanitize({ fontScale: 0.5 }).fontScale, 0.85);
eq('字号高于上限钳制为 1.25', Appearance.sanitize({ fontScale: 2 }).fontScale, 1.25);
eq('字号保留两位小数', Appearance.sanitize({ fontScale: 1.126 }).fontScale, 1.13);
eq('圆角低于下限钳制为 6', Appearance.sanitize({ cardRadius: 2 }).cardRadius, 6);
eq('圆角高于上限钳制为 14', Appearance.sanitize({ cardRadius: 30 }).cardRadius, 14);
eq('圆角 0 表示跟随默认', Appearance.sanitize({ cardRadius: 0 }).cardRadius, 0);
eq('卡片高度低于下限钳制为 60', Appearance.sanitize({ cardHeight: 20 }).cardHeight, 60);
eq('卡片高度高于上限钳制为 88', Appearance.sanitize({ cardHeight: 200 }).cardHeight, 88);

/* ---------- 颜色 ---------- */

section('颜色校验');

eq('合法强调色转小写', Appearance.sanitize({ accent: '#FFCC00' }).accent, '#ffcc00');
eq('非法强调色回落空（跟随默认）', Appearance.sanitize({ accent: 'red' }).accent, '');
eq('合法 HUD 色转小写', Appearance.sanitize({ hud: '#3EE7FF' }).hud, '#3ee7ff');
eq('非法 HUD 色回落空', Appearance.sanitize({ hud: '#fff' }).hud, '');

/* ---------- 深合并 ---------- */

section('局部 patch 深合并');

const base = Appearance.sanitize({ fontScale: 1.1, accent: '#ffcc00' });
eq('局部 patch 保留其他字段', Appearance.sanitize({ hud: '#00ff88' }, base),
  { fontScale: 1.1, accent: '#ffcc00', hud: '#00ff88', cardRadius: 0, cardHeight: 0 });
eq('局部重置只影响目标字段', Appearance.sanitize({ accent: '' }, base).fontScale, 1.1);

/* ---------- apply 写变量 ---------- */

section('apply 写 CSS 变量');

function fakeRoot() {
  const props = {};
  return {
    props,
    style: {
      setProperty(name, value) { props[name] = value; },
      removeProperty(name) { delete props[name]; }
    }
  };
}

const root = fakeRoot();
Appearance.apply({ fontScale: 1.15, accent: '#FFCC00', cardRadius: 12, cardHeight: 80 }, root);
eq('写入字号倍率', root.props['--fs-scale'], '1.15');
eq('写入强调色（小写）', root.props['--accent'], '#ffcc00');
eq('写入卡片圆角（px）', root.props['--card-radius'], '12px');
eq('写入卡片高度（px）', root.props['--card-height'], '80px');

const resetRoot = fakeRoot();
Appearance.apply({ fontScale: 1, accent: '', hud: '', cardRadius: 0, cardHeight: 0 }, resetRoot);
eq('重置时移除颜色变量', resetRoot.props['--accent'], undefined);
eq('重置时移除卡片尺寸变量', resetRoot.props['--card-radius'], undefined);
eq('字号倍率始终写入', resetRoot.props['--fs-scale'], '1');

check('不传 root 时只校验不报错',
  Appearance.apply({ fontScale: 1.1 }).fontScale === 1.1);

/* ---------- 悬浮窗视图模型（O1–O3） ---------- */

section('可见步数与布局');

eq('完整布局常规宽度 8 格', View.trackVisibleCount(980), 8);
eq('完整布局 860 宽 7 格', View.trackVisibleCount(860), 7);
eq('完整布局 700 宽 6 格', View.trackVisibleCount(700), 6);
eq('完整布局 560 宽 5 格', View.trackVisibleCount(560), 5);
eq('完整布局 490 宽 4 格', View.trackVisibleCount(490), 4);
eq('聚焦常规宽度预告后三', View.focusAheadCount(980), 3);
eq('聚焦中等宽度预告两步', View.focusAheadCount(700), 2);
eq('聚焦窄窗保留两步预告', View.focusAheadCount(560), 2);
eq('聚焦最窄档只保留一步预告', View.focusAheadCount(500), 1);
eq('极简默认 3 历史 + 当前 + 12 预告 = 16 个操作',
  [View.countsFor(980, 'mini').history, View.countsFor(980, 'mini').ahead,
    View.countsFor(980, 'mini').visible], [3, 12, 16]);
eq('极简中窄窗 2 历史 + 当前 + 8 预告', View.countsFor(700, 'mini').visible, 11);
eq('极简窄窗 2 历史 + 当前 + 7 预告', View.countsFor(560, 'mini').visible, 10);
eq('countsFor 完整布局返回可见数', View.countsFor(700, 'track'),
  { layout: 'track', ahead: 5, history: 0, visible: 6, density: 6 });
eq('countsFor 聚焦返回预告数', View.countsFor(700, 'focus'),
  { layout: 'focus', ahead: 2, history: 0, visible: 3, density: 1 });

section('步骤摘要与切人预告');

const chars = {
  camellya: { id: 'camellya', name: '椿' },
  sanhua: { id: 'sanhua', name: '散华' },
  shorekeeper: { id: 'shorekeeper', name: '守岸人' }
};
const lookup = id => chars[id] || null;
const heavy = View.describeStep({ type: 'skill', charId: 'sanhua', action: 'heavy' }, lookup);
eq('重击动作带长按提示', [heavy.name, heavy.actionKey, heavy.isHeavy], ['散华', 'heavy', true]);
eq('重击动作文案', heavy.action, '重击 · 长按');
eq('切人摘要使用目标角色', View.describeStep({ type: 'switch', to: 'camellya' }, lookup),
  { kind: 'switch', avatarId: 'camellya', name: '椿', action: '切入', actionKey: 'switch', glyph: '椿', isHeavy: false });
eq('注释步骤摘要', View.describeStep({ type: 'note', text: '等变奏条' }, lookup).name, '注释');
eq('空步骤待机', View.describeStep(null, lookup).name, '待机');
eq('缺角色技能回退动作简称', View.describeStep({ type: 'skill', charId: 'ghost', action: 'resonance' }, lookup),
  { kind: 'skill', avatarId: 'ghost', name: 'ghost', action: '共鸣技能', actionKey: 'resonance', glyph: '技', isHeavy: false });

const protoGroup = '3AAEQHR2AEHR1EQAHAARAAH2AEAHA1AH';
const actions = { A: 'normal', E: 'resonance', Q: 'echo', H: 'heavy', R: 'ultimate' };
const team = ['camellya', 'sanhua', 'shorekeeper'];
let curChar = team[0];
const loopSteps = [...protoGroup].map(ch => {
  if (/\d/.test(ch)) {
    curChar = team[Number(ch) - 1];
    return { type: 'switch', to: curChar };
  }
  return { type: 'skill', charId: curChar, action: actions[ch] };
});
eq('原型字符串生成 32 步真实步骤', loopSteps.length, 32);
eq('第 12 步为散华共鸣解放', [loopSteps[11].charId, loopSteps[11].action], ['sanhua', 'ultimate']);
eq('第 13 步切椿', [loopSteps[12].type, loopSteps[12].to], ['switch', 'camellya']);
eq('第 32 步为重击', [loopSteps[31].charId, loopSteps[31].action], ['camellya', 'heavy']);

const axis = {
  team,
  startupSteps: [{ type: 'switch', to: 'shorekeeper' }],
  loopSteps
};
const nextSwitch = View.findNextSwitch(axis, 'loop', 11, true, 7);
eq('第 12 步临近切人预告第 13 步切椿', [nextSwitch.stepsAhead, nextSwitch.nextRound, nextSwitch.step.to], [1, false, 'camellya']);
const crossSwitch = View.findNextSwitch(axis, 'loop', 31, true, 7);
eq('第 32 步预告下一轮切守岸人', [crossSwitch.stepsAhead, crossSwitch.nextRound, crossSwitch.step.to], [1, true, 'shorekeeper']);
eq('关闭循环时末步不预告下一轮', View.findNextSwitch({ ...axis, loop: false }, 'loop', 31, false, 7), null);
const preview = View.upcoming(axis, 'loop', 31, true, 4);
eq('跨轮预告副本顺序', preview.map(item => [item.index, item.nextRound, item.step.type]),
  [[0, true, 'switch'], [1, true, 'skill'], [2, true, 'skill'], [3, true, 'skill']]);
eq('跨轮预告不修改真实步骤索引', [axis.loopSteps.length, loopSteps[0].type], [32, 'switch']);
const seq = View.upcoming({ team, startupSteps: [{ type: 'skill', charId: 'a', action: 'normal' }], loopSteps: [{ type: 'switch', to: 'b' }] }, 'startup', 0, true, 3);
eq('启动轴 → 循环轴预告顺序', seq.map(item => [item.phase, item.index, item.nextRound]),
  [['loop', 0, false], ['loop', 0, true], ['loop', 0, true]]);

section('段内进度');

eq('段内进度比例', View.segmentProgress(axis, 'loop', 11), { index: 11, total: 32, ratio: 12 / 32 });
eq('段内进度文案', View.phaseProgressLabel(axis, 'loop', 31), '32 / 32');
eq('空段进度为 0', View.segmentProgress({ startupSteps: [], loopSteps: [] }, 'loop', 0), { index: 0, total: 0, ratio: 0 });

/* ---------- 汇总 ---------- */

console.log('\n' + '-'.repeat(48));
console.log(`overlay-appearance 单测: ${pass + fail} 项 · 通过 ${pass} · 失败 ${fail}`);
console.log('-'.repeat(48));
process.exit(fail ? 1 : 0);
