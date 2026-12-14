#!/usr/bin/env node
/* ============================================================
 * 纯逻辑单测 · js/share.js
 *
 * 覆盖: 双段（启动轴+循环轴）编解码 / 自定义按键 / 步骤提示 /
 *       重击阈值 / 注释推进 / 轴级播放设置 / v1 旧链接兼容
 * 运行: node tests/unit/share.test.js
 * ============================================================ */

'use strict';

const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.resolve(__dirname, '..', '..');
const SOURCE = fs.readFileSync(path.join(ROOT, 'js', 'share.js'), 'utf8');

/* ---------- 迷你断言 ---------- */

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

/* ---------- 载入被测模块 ---------- */

const sandbox = { console: { log: console.log, warn() {} }, btoa, atob };
vm.createContext(sandbox);
vm.runInContext(SOURCE + '\n;globalThis.__Share = Share;', sandbox, {
  filename: 'js/share.js'
});
const S = sandbox.__Share;

if (!S) {
  console.error('无法载入 Share');
  process.exit(1);
}

/* ---------- 1. 完整字段往返 ---------- */

section('哈希链接往返（双段）');

const axis = {
  team: ['yinlin', 'changli', 'jiyan'],
  startupSteps: [
    { type: 'skill', charId: 'yinlin', action: 'resonance', hint: '开场叠层' },
    { type: 'switch', to: 'changli' }
  ],
  loopSteps: [
    { type: 'skill', charId: 'yinlin', action: 'heavy', holdMs: 450, hint: '需先叠层' },
    { type: 'switch', to: 'changli', hint: '等变奏' },
    { type: 'note', text: '等冷却', advance: 'auto', hint: '看 CD' }
  ],
  settings: { timeoutSec: 5, ignoreMismatch: true, advanceOnMismatch: true }
};

const decoded = S.decodeAxis(S.encodeAxis(axis));
check('解码成功', !!decoded);
eq('启动轴步骤数量', decoded.startupSteps.length, 2);
eq('循环轴步骤数量', decoded.loopSteps.length, 3);
eq('启动轴 hint 保留', decoded.startupSteps[0].hint, '开场叠层');
eq('启动轴切人保留', decoded.startupSteps[1].to, 'changli');
eq('技能 hint 保留', decoded.loopSteps[0].hint, '需先叠层');
eq('重击 holdMs 保留', decoded.loopSteps[0].holdMs, 450);
eq('切人 hint 保留', decoded.loopSteps[1].hint, '等变奏');
eq('注释 auto 保留', decoded.loopSteps[2].advance, 'auto');
eq('注释 hint 保留', decoded.loopSteps[2].hint, '看 CD');
eq('轴级超时保留', decoded.settings.timeoutSec, 5);
eq('轴级宽松保留', decoded.settings.ignoreMismatch, true);
eq('轴级忽略并继续保留', decoded.settings.advanceOnMismatch, true);

const custom = S.decodeAxis(S.encodeAxis({
  team: ['yinlin'],
  startupSteps: [],
  loopSteps: [{ type: 'skill', charId: 'yinlin', action: 'resonance', input: 'KeyR' }]
}));
eq('自定义按键保留', custom.loopSteps[0].input, 'KeyR');

const jumped = S.decodeAxis(S.encodeAxis({
  team: ['yinlin'],
  startupSteps: [],
  loopSteps: [{ type: 'skill', charId: 'yinlin', action: 'jump', input: 'Space' }]
}));
eq('跳跃动作往返保留', jumped.loopSteps[0].action, 'jump');
eq('跳跃键位往返保留', jumped.loopSteps[0].input, 'Space');

// 兼容只传 steps 的旧调用: 全部进循环轴
const legacyCall = S.decodeAxis(S.encodeAxis({
  team: ['yinlin'],
  steps: [{ type: 'skill', charId: 'yinlin', action: 'resonance' }]
}));
eq('只传 steps 时进循环轴', legacyCall.loopSteps.length, 1);
eq('只传 steps 时启动轴为空', legacyCall.startupSteps.length, 0);

/* ---------- 2. 旧链接兼容 ---------- */

section('旧链接兼容（v1 单段）');

const oldPayload = btoa(unescape(encodeURIComponent(JSON.stringify({
  v: 1,
  t: ['yinlin', 'changli'],
  s: [['K', 0, 'E'], ['S', 1]]
}))));
const oldDecoded = S.decodeAxis(oldPayload);
check('旧链接可解码', !!oldDecoded);
eq('旧链接步骤数量', oldDecoded.loopSteps.length, 2);
eq('旧链接启动轴为空', oldDecoded.startupSteps.length, 0);
eq('旧链接没有 hint', oldDecoded.loopSteps[0].hint, undefined);
eq('旧链接没有轴级设置', oldDecoded.settings, {});

/* ---------- 3. 异常输入 ---------- */

section('异常输入');

eq('空串返回 null', S.decodeAxis(''), null);
eq('非 JSON base64 返回 null', S.decodeAxis(btoa('not json')), null);
eq('版本不符返回 null', S.decodeAxis(btoa(JSON.stringify({ v: 9, t: [], s: [] }))), null);

const url = S.buildShareUrl({ team: ['yinlin'], startupSteps: [], loopSteps: [] });
check('分享 URL 前缀', url.startsWith('wuthering-axis:'));

/* ---------- 汇总 ---------- */

console.log('\n' + '-'.repeat(56));
console.log('单测总计: ' + (pass + fail) + ' 项 · 通过 ' + pass + ' · 失败 ' + fail);
if (fail) {
  console.log('失败项:');
  failures.forEach(name => console.log('  - ' + name));
  console.log('-'.repeat(56));
  process.exitCode = 1;
} else {
  console.log('全部通过');
  console.log('-'.repeat(56));
}
