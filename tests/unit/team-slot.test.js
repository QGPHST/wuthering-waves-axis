#!/usr/bin/env node
/* ============================================================
 * 纯逻辑单测 · desktop/team-slot.js
 *
 * 覆盖: 默认比例 / 配置钳制 / 三槽命中 / 多屏偏移 / 半径边界 / 关闭
 * 运行: node tests/unit/team-slot.test.js
 * ============================================================ */

'use strict';

const path = require('path');
const {
  DEFAULT_MOUSE_SWITCH,
  normalizeMouseSwitch,
  detectTeamSlot
} = require(path.resolve(__dirname, '..', '..', 'desktop', 'team-slot.js'));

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

const SCREEN = { x: 0, y: 0, width: 1920, height: 1080 };
const cfg = Object.assign({}, DEFAULT_MOUSE_SWITCH, { enabled: true });

section('配置归一化');
eq('默认关闭', normalizeMouseSwitch().enabled, false);
eq('横向位置下限 0.5', normalizeMouseSwitch({ x: 0.1 }).x, 0.5);
eq('横向位置上限 1', normalizeMouseSwitch({ x: 1.2 }).x, 1);
eq('纵向位置下限 0', normalizeMouseSwitch({ y: -1 }).y, 0);
eq('半径上限 0.15', normalizeMouseSwitch({ radius: 9 }).radius, 0.15);
eq('非法值回退默认', normalizeMouseSwitch({ x: 'a' }).x, DEFAULT_MOUSE_SWITCH.x);
check('三槽不会超出屏幕',
  (() => {
    const c = normalizeMouseSwitch({ y: 0.8, gap: 0.3 });
    return c.y + c.gap * 2 <= 0.98 + 1e-9;
  })());

section('默认 16:9 三槽命中');
const center = (slot) => ({
  x: SCREEN.width * cfg.x,
  y: SCREEN.height * (cfg.y + cfg.gap * (slot - 1))
});
eq('1 号位', detectTeamSlot(center(1), SCREEN, cfg), 1);
eq('2 号位', detectTeamSlot(center(2), SCREEN, cfg), 2);
eq('3 号位', detectTeamSlot(center(3), SCREEN, cfg), 3);
eq('槽位之间空白', detectTeamSlot({
  x: SCREEN.width * cfg.x - (Math.min(SCREEN.width, SCREEN.height) * cfg.radius) - 5,
  y: SCREEN.height * cfg.y
}, SCREEN, cfg), 0);
eq('屏幕左侧不命中', detectTeamSlot({ x: 100, y: 300 }, SCREEN, cfg), 0);

section('半径边界');
const radius = Math.min(SCREEN.width, SCREEN.height) * cfg.radius;
eq('半径内命中', detectTeamSlot({
  x: center(1).x + radius - 0.5,
  y: center(1).y
}, SCREEN, cfg), 1);
eq('半径外不命中', detectTeamSlot({
  x: center(1).x + radius + 1,
  y: center(1).y
}, SCREEN, cfg), 0);

section('多屏偏移 / 关闭 / 非法输入');
const secondary = { x: 1920, y: -200, width: 2560, height: 1440 };
const p2 = {
  x: secondary.x + secondary.width * cfg.x,
  y: secondary.y + secondary.height * (cfg.y + cfg.gap)
};
eq('副屏 2 号位', detectTeamSlot(p2, secondary, cfg), 2);
eq('关闭后不识别', detectTeamSlot(center(1), SCREEN,
  Object.assign({}, cfg, { enabled: false })), 0);
eq('无效 bounds', detectTeamSlot(center(1), { x: 0, y: 0, width: 0, height: 0 }, cfg), 0);
eq('无效点击坐标', detectTeamSlot({ x: NaN, y: 0 }, SCREEN, cfg), 0);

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
