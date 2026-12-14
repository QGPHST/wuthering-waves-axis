#!/usr/bin/env node
/* ============================================================
 * 纯逻辑单测 · desktop/overlay-position.js
 *
 * 覆盖: 比例归一化 / 分辨率变化恢复 / 工作区钳制 / 旧配置回退
 * 运行: node tests/unit/overlay-position.test.js
 * ============================================================ */

'use strict';

const path = require('path');
const {
  normalizePosition,
  clampToWorkArea,
  resolvePosition
} = require(path.resolve(__dirname, '..', '..', 'desktop', 'overlay-position.js'));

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
  const same = Object.is(actual, expected) ||
    JSON.stringify(actual) === JSON.stringify(expected);
  check(name, same, '期望 ' + JSON.stringify(expected) + '，实际 ' + JSON.stringify(actual));
}

function section(title) {
  console.log('\n' + title);
}

const WA = { x: 0, y: 0, width: 1920, height: 1080 };
const SIZE = { width: 980, height: 200 };

section('归一化');
const n = normalizePosition(960, 100, WA);
check('rx ≈ 0.5', Math.abs(n.rx - 0.5) < 1e-9, JSON.stringify(n));
check('ry ≈ 0.0926', Math.abs(n.ry - 100 / 1080) < 1e-9, JSON.stringify(n));
eq('无效工作区返回 null', normalizePosition(0, 0, { width: 0, height: 0 }), null);

section('同分辨率精确恢复');
eq('按比例回到原位置',
  resolvePosition({ x: 480, y: 100, rx: 0.25, ry: 100 / 1080 }, WA, SIZE.width, SIZE.height),
  { x: 480, y: 100 });

section('分辨率变化按比例恢复');
const saved = { x: 480, y: 100, rx: 0.25, ry: 100 / 1080 };
const bigger = { x: 0, y: 0, width: 2560, height: 1440 };
eq('2560×1440 等比例位置',
  resolvePosition(saved, bigger, SIZE.width, SIZE.height),
  { x: 640, y: 133 });

section('不同原点 / 工作区');
const left = { x: -1920, y: 0, width: 1920, height: 1080 };
eq('左侧副屏按比例恢复',
  resolvePosition({ rx: 0.25, ry: 0.5 }, left, SIZE.width, SIZE.height),
  { x: -1440, y: 540 });

section('边界钳制');
eq('超出右下角拉回',
  clampToWorkArea(5000, 5000, 980, 200, WA),
  { x: 940, y: 880 });
eq('窗口比工作区还大时贴左上',
  clampToWorkArea(100, 100, 3000, 2000, WA),
  { x: 0, y: 0 });

section('旧配置回退');
eq('没有 rx/ry 时使用 x/y',
  resolvePosition({ x: 300, y: 200 }, WA, SIZE.width, SIZE.height),
  { x: 300, y: 200 });
eq('完全没有位置时返回 null',
  resolvePosition({}, WA, SIZE.width, SIZE.height), null);
eq('无效尺寸返回 null',
  resolvePosition({ x: 10, y: 10 }, WA, 0, 0), null);

console.log('\n' + '-'.repeat(56));
console.log('单测总计: ' + (pass + fail) + ' 项 · 通过 ' + pass + ' · 失败 ' + fail);
if (fail) {
  console.log('失败项:');
  failures.forEach(name => console.log('  - ' + name));
} else {
  console.log('全部通过');
}
console.log('-'.repeat(56));
process.exit(fail ? 1 : 0);
