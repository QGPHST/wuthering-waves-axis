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

/* ---------- 汇总 ---------- */

console.log('\n' + '-'.repeat(48));
console.log(`overlay-appearance 单测: ${pass + fail} 项 · 通过 ${pass} · 失败 ${fail}`);
console.log('-'.repeat(48));
process.exit(fail ? 1 : 0);
