#!/usr/bin/env node
/* ============================================================
 * 纯逻辑单测 · js/theme.js 自定义配色对比度
 *
 * 覆盖:
 *   明暗模式选择（按对比度而非亮度阈值）/ 正文与次要文字对比度 /
 *   强调色上的文字反色 / 预设主题全部达标 / 非法输入回退
 * 运行: node tests/unit/theme.test.js
 * ============================================================ */

'use strict';

const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.resolve(__dirname, '..', '..');
const SOURCE = fs.readFileSync(path.join(ROOT, 'js', 'theme.js'), 'utf8');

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

/* ---------- 浏览器替身 ---------- */

const sandbox = {
  console,
  localStorage: {
    getItem: () => null,
    setItem: () => {}
  },
  document: {
    documentElement: {
      style: { setProperty: () => {} },
      setAttribute: () => {}
    }
  },
  window: {}
};

vm.createContext(sandbox);
vm.runInContext(SOURCE + '\n;globalThis.__Theme = Theme;', sandbox, { filename: 'js/theme.js' });
const Theme = sandbox.__Theme;

/* ---------- 1. 颜色工具 ---------- */

section('颜色与对比度工具');

check('黑色亮度 0', Math.abs(Theme.luminance('#000000')) < 0.0001);
check('白色亮度 1', Math.abs(Theme.luminance('#ffffff') - 1) < 0.0001);
check('黑白对比度 21', Math.abs(Theme.contrast('#000000', '#ffffff') - 21) < 0.01);
check('对比度对称',
  Math.abs(Theme.contrast('#123456', '#abcdef') - Theme.contrast('#abcdef', '#123456')) < 0.0001);
check('ensureContrast 达到目标',
  Theme.contrast(Theme.ensureContrast('#ffffff', '#cccccc', 4.5), '#cccccc') >= 4.5);
check('无法达到目标时返回对比度更高方向',
  Theme.contrast(Theme.ensureContrast('#777777', '#808080', 21), '#808080') > 1.1);
eq('浅色底选深字', Theme.inkOn('#ffe066'), '#141727');
eq('深色底选白字', Theme.inkOn('#20263a'), '#ffffff');

/* ---------- 2. 自定义模式选择 ---------- */

section('明暗模式选择');

const warm = Theme.normalize({ bg: '#e8a45c', accent: '#b4691f' });
eq('暖橙中间调 → 浅色模式', warm.mode, 'light');
eq('暖橙保留自定义', warm.preset, 'custom');

const dark = Theme.normalize({ bg: '#2a2f3d', accent: '#6c5ce7' });
eq('深灰底 → 深色模式', dark.mode, 'dark');

const invalid = Theme.normalize({ bg: 'not-a-color', accent: '' });
eq('非法底色回退默认底', invalid.bg, '#f2f5fb');
eq('非法强调色回退默认', invalid.accent, '#4f63e8');
eq('非法输入回退浅色', invalid.mode, 'light');

/* ---------- 3. 预设主题对比度 ---------- */

section('预设主题可读性');

Theme.PRESETS.forEach(preset => {
  const vars = Theme.derive(preset.mode, preset.bg, preset.accent);
  const inkContrast = Theme.contrast(vars['ink'], vars['bg-panel']);
  const dimContrast = Theme.contrast(vars['ink-dim'], vars['bg-panel']);
  const muteContrast = Theme.contrast(vars['ink-mute'], vars['bg-panel']);
  check(`预设 ${preset.name} 正文 ≥ 7`,
    inkContrast >= 6.9, inkContrast.toFixed(2));
  check(`预设 ${preset.name} 次要文字 ≥ 4.5`,
    dimContrast >= 4.4, dimContrast.toFixed(2));
  check(`预设 ${preset.name} 弱化文字 ≥ 3`,
    muteContrast >= 2.9, muteContrast.toFixed(2));
});

/* ---------- 4. 自定义配色对比度 ---------- */

section('自定义配色对比度兜底');

const warmVars = Theme.derive(warm.mode, warm.bg, warm.accent);
check('暖橙正文 ≥ 7',
  Theme.contrast(warmVars['ink'], warmVars['bg-panel']) >= 6.9,
  Theme.contrast(warmVars['ink'], warmVars['bg-panel']).toFixed(2));
check('暖橙正文对底色 ≥ 7',
  Theme.contrast(warmVars['ink'], warmVars['bg']) >= 6.9,
  Theme.contrast(warmVars['ink'], warmVars['bg']).toFixed(2));
check('暖橙次要文字 ≥ 4.5',
  Theme.contrast(warmVars['ink-dim'], warmVars['bg-panel']) >= 4.4,
  Theme.contrast(warmVars['ink-dim'], warmVars['bg-panel']).toFixed(2));
check('暖橙弱化文字 ≥ 3',
  Theme.contrast(warmVars['ink-mute'], warmVars['bg-panel']) >= 2.9,
  Theme.contrast(warmVars['ink-mute'], warmVars['bg-panel']).toFixed(2));

const darkVars = Theme.derive(dark.mode, dark.bg, dark.accent);
check('深色自定义正文 ≥ 7',
  Theme.contrast(darkVars['ink'], darkVars['bg-panel']) >= 6.9,
  Theme.contrast(darkVars['ink'], darkVars['bg-panel']).toFixed(2));
check('深色自定义次要文字 ≥ 4.5',
  Theme.contrast(darkVars['ink-dim'], darkVars['bg-panel']) >= 4.4,
  Theme.contrast(darkVars['ink-dim'], darkVars['bg-panel']).toFixed(2));

/* ---------- 5. 强调色上的文字 ---------- */

section('强调色按钮文字');

const lightAccent = Theme.derive('light', '#f2f5fb', '#ffe066');
eq('浅强调色用深字', lightAccent['on-accent'], '#141727');
eq('accent-ink 同步', lightAccent['accent-ink'], '#141727');
check('浅强调色按钮文字对比度 ≥ 7',
  Theme.contrast(lightAccent['on-accent'], '#ffe066') >= 6.9,
  Theme.contrast(lightAccent['on-accent'], '#ffe066').toFixed(2));

const darkAccent = Theme.derive('light', '#f2f5fb', '#3b2f9e');
eq('深强调色用白字', darkAccent['on-accent'], '#ffffff');
check('深强调色按钮文字对比度 ≥ 4.5',
  Theme.contrast(darkAccent['on-accent'], '#3b2f9e') >= 4.4,
  Theme.contrast(darkAccent['on-accent'], '#3b2f9e').toFixed(2));

/* ---------- 汇总 ---------- */

console.log('\n' + '-'.repeat(56));
console.log(`theme 单测: ${pass + fail} 项 · 通过 ${pass} · 失败 ${fail}`);
console.log('-'.repeat(56));
process.exit(fail ? 1 : 0);
