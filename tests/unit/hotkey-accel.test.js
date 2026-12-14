#!/usr/bin/env node
/* ============================================================
 * 纯逻辑单测 · js/hotkey-accel.js
 *
 * 覆盖悬浮窗快捷键的捕获 / 规范化 / 支持范围:
 *   - F1–F24 可单键使用
 *   - 其他按键必须带 Ctrl / Alt / Shift / Super，避免抢游戏单键
 *   - 纯修饰键返回 pending，界面继续等待
 *
 * 运行: node tests/unit/hotkey-accel.test.js
 * ============================================================ */

'use strict';

const path = require('path');

const ROOT = path.resolve(__dirname, '..', '..');
const HotkeyAccel = require(path.join(ROOT, 'js', 'hotkey-accel.js'));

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

/* ---------- 默认值 / 规范化 ---------- */

section('默认值与规范化');

eq('默认快捷键 F7', HotkeyAccel.DEFAULT, 'F7');
eq('F7 原样保留', HotkeyAccel.normalize('F7'), 'F7');
eq('小写功能键变大写', HotkeyAccel.normalize('f7'), 'F7');
eq('小写修饰键规范化', HotkeyAccel.normalize('ctrl+f6'), 'Ctrl+F6');
eq('修饰键按固定顺序排列', HotkeyAccel.normalize('Shift+Ctrl+F6'), 'Ctrl+Shift+F6');
eq('Meta 别名转 Super', HotkeyAccel.normalize('Meta+F6'), 'Super+F6');
eq('重复修饰键去重', HotkeyAccel.normalize('Ctrl+Control+F6'), 'Ctrl+F6');
eq('字母键转大写', HotkeyAccel.normalize('alt+e'), 'Alt+E');
eq('空字符串返回空', HotkeyAccel.normalize(''), '');
eq('只有修饰键返回空', HotkeyAccel.normalize('Ctrl+Shift'), '');
eq('非字符串返回空', HotkeyAccel.normalize(null), '');

/* ---------- 支持范围 ---------- */

section('支持范围');

check('F1 可单键', HotkeyAccel.isSupported('F1'));
check('F12 可单键', HotkeyAccel.isSupported('F12'));
check('F24 可单键', HotkeyAccel.isSupported('F24'));
check('Ctrl+F6 可用', HotkeyAccel.isSupported('Ctrl+F6'));
check('Alt+Up 可用', HotkeyAccel.isSupported('Alt+Up'));
check('Ctrl+Shift+E 可用', HotkeyAccel.isSupported('Ctrl+Shift+E'));
check('Super+Space 可用', HotkeyAccel.isSupported('Super+Space'));
check('小写写法也判定可用', HotkeyAccel.isSupported('ctrl+f6'));
check('裸字母不可用', HotkeyAccel.isSupported('A') === false);
check('裸数字不可用', HotkeyAccel.isSupported('1') === false);
check('裸特殊键不可用', HotkeyAccel.isSupported('Space') === false);
check('只有修饰键不可用', HotkeyAccel.isSupported('Ctrl') === false);
check('F0 不可用', HotkeyAccel.isSupported('F0') === false);
check('F25 不可用', HotkeyAccel.isSupported('F25') === false);
check('空值不可用', HotkeyAccel.isSupported('') === false);

/* ---------- 键盘事件转换 ---------- */

section('键盘事件转换');

eq('功能键直接可用', HotkeyAccel.fromEvent({ key: 'F6' }), { ok: true, accel: 'F6' });
eq('Ctrl+F6', HotkeyAccel.fromEvent({ key: 'F6', ctrlKey: true }),
  { ok: true, accel: 'Ctrl+F6' });
eq('Shift+F6', HotkeyAccel.fromEvent({ key: 'F6', shiftKey: true }),
  { ok: true, accel: 'Shift+F6' });
eq('四修饰键顺序', HotkeyAccel.fromEvent({
  key: 'F6', ctrlKey: true, altKey: true, shiftKey: true, metaKey: true
}), { ok: true, accel: 'Ctrl+Alt+Shift+Super+F6' });
eq('Ctrl+E', HotkeyAccel.fromEvent({ key: 'e', ctrlKey: true }),
  { ok: true, accel: 'Ctrl+E' });
eq('Alt+方向键', HotkeyAccel.fromEvent({ key: 'ArrowUp', altKey: true }),
  { ok: true, accel: 'Alt+Up' });
eq('Ctrl+空格', HotkeyAccel.fromEvent({ key: ' ', ctrlKey: true }),
  { ok: true, accel: 'Ctrl+Space' });
eq('Shift+数字（符号 key）按 code 还原', HotkeyAccel.fromEvent({
  key: '!', code: 'Digit1', shiftKey: true
}), { ok: true, accel: 'Shift+1' });
eq('Ctrl+Esc', HotkeyAccel.fromEvent({ key: 'Escape', ctrlKey: true }),
  { ok: true, accel: 'Ctrl+Esc' });

check('裸字母被拒', HotkeyAccel.fromEvent({ key: 'e' }).ok === false);
check('裸空格被拒', HotkeyAccel.fromEvent({ key: ' ' }).ok === false);
check('裸方向键被拒', HotkeyAccel.fromEvent({ key: 'ArrowUp' }).ok === false);
check('无效事件被拒', HotkeyAccel.fromEvent(null).ok === false);
check('缺少 key 被拒', HotkeyAccel.fromEvent({}).ok === false);

check('单独按 Ctrl 等待后续按键',
  HotkeyAccel.fromEvent({ key: 'Control', ctrlKey: true }).pending === true);
check('单独按 Shift 等待后续按键',
  HotkeyAccel.fromEvent({ key: 'Shift', shiftKey: true }).pending === true);
check('单独按 Meta 等待后续按键',
  HotkeyAccel.fromEvent({ key: 'Meta', metaKey: true }).pending === true);
check('等待态不返回错误',
  HotkeyAccel.fromEvent({ key: 'Control', ctrlKey: true }).ok !== true);

/* ---------- 展示文案 ---------- */

section('展示文案');

eq('标签原样展示', HotkeyAccel.label('Ctrl+F6'), 'Ctrl+F6');
eq('标签规范化', HotkeyAccel.label('ctrl+f6'), 'Ctrl+F6');
eq('空快捷键显示未设置', HotkeyAccel.label(''), '未设置');

/* ---------- 汇总 ---------- */

console.log('\n' + '-'.repeat(56));
console.log(`hotkey-accel 单测: ${pass + fail} 项 · 通过 ${pass} · 失败 ${fail}`);
console.log('-'.repeat(56));
process.exit(fail ? 1 : 0);
