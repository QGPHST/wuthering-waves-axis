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

/* ---------- 1.5 v3: 完整 v4 元数据与逐步骤字段 ---------- */

section('v3 分享负载');

const v3 = S.decodeAxis(S.encodeAxis({
  team: ['yinlin'],
  startupSteps: [],
  loopSteps: [
    {
      type: 'skill', charId: 'yinlin', action: 'resonance',
      duration: 1.25, anchor: 'a1', condition: 'c1', setVar: [{ name: 'x', value: 1 }],
      hint: 'h', holdMs: 300
    },
    { type: 'note', text: 'n', advance: 'auto', hint: 'nh' }
  ],
  variables: { x: 2 },
  conditions: [{ name: 'c1', var: 'x', op: 'eq', value: 2 }],
  loopCount: 4,
  loop: false,
  settings: { scale: 0.5, pointerRatio: 0.3 }
}));
check('v3 负载可解码', !!v3);
eq('循环开关 false 保留', v3.loop, false);
eq('变量保留', v3.variables, { x: 2 });
eq('条件保留', v3.conditions, [{ name: 'c1', var: 'x', op: 'eq', value: 2 }]);
eq('循环轮数保留', v3.loopCount, 4);
eq('步骤时长保留', v3.loopSteps[0].duration, 1.25);
eq('锚点保留', v3.loopSteps[0].anchor, 'a1');
eq('步骤条件保留', v3.loopSteps[0].condition, 'c1');
eq('设置变量保留', v3.loopSteps[0].setVar, [{ name: 'x', value: 1 }]);
eq('缩放设置保留', v3.settings.scale, 0.5);
eq('指针比例设置保留', v3.settings.pointerRatio, 0.3);
const outside = S.decodeAxis(S.encodeAxis({
  team: ['yinlin', 'custom-test', 'jiyan'],
  startupSteps: [{ type: 'skill', action: 'echo', charId: 'other-pack', hint: '队外' }],
  loopSteps: [{ type: 'switch', to: 'custom-test' },
    { type: 'skill', action: 'resonance', charId: 'other-pack', duration: 1.2 }]
}));
eq('队外缺包角色 ID 与提示在启动段保持对齐', outside.startupSteps[0],
  { type: 'skill', charId: 'other-pack', action: 'echo', hint: '队外' });
eq('循环段队外技能保留原始 ID，队内切人仍使用原槽位', outside.loopSteps, [
  { type: 'switch', to: 'custom-test' },
  { type: 'skill', charId: 'other-pack', action: 'resonance', duration: 1.2 }
]);

const v2Json = JSON.stringify({ v: 2, t: ['yinlin'], u: [], s: [['K', 0, 'E']] });
const v2 = S.decodeAxis(btoa(unescape(encodeURIComponent(v2Json))));
check('v2 旧链接可解码', !!v2);
eq('v2 不含变量', v2.variables, undefined);
eq('v2 不含循环轮数', v2.loopCount, undefined);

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

/* ---------- 2.5 专属招式 variant ---------- */

section('同按键多图标 variant 编解码');
const variantAxis = {
  team: ['zani', 'sanhua', 'shorekeeper'],
  startupSteps: [],
  loopSteps: [
    { type: 'skill', charId: 'zani', action: 'normal', variant: 'enhanced-normal1' },
    { type: 'skill', charId: 'zani', action: 'ultimate', variant: 'ultimate2', hint: '开大二段' }
  ]
};
const variantDecoded = S.decodeAxis(S.encodeAxis(variantAxis));
check('variants 解码成功', !!variantDecoded);
eq('variant 往返保留', variantDecoded.loopSteps[0].variant, 'enhanced-normal1');
eq('第二个 variant 往返保留', variantDecoded.loopSteps[1].variant, 'ultimate2');
eq('variant 与 hint 同时保留', variantDecoded.loopSteps[1].hint, '开大二段');

// 图标风格随链接保存；紧凑步骤下标 4 的形态键作为附加字段被丢弃时的兜底
const styled = S.decodeAxis(S.encodeAxis({
  team: ['yinlin'], startupSteps: [], loopSteps: [], iconStyle: 'action'
}));
eq('图标风格 action 往返保留', styled.iconStyle, 'action');
const plainStyle = S.decodeAxis(S.encodeAxis({ team: ['yinlin'], startupSteps: [], loopSteps: [] }));
eq('未指定图标风格时不写入字段', plainStyle.iconStyle, undefined);
const badStylePayload = btoa(JSON.stringify({ v: 3, t: [], u: [], s: [], i: 'weird' }));
eq('非法图标风格被忽略', S.decodeAxis(badStylePayload).iconStyle, undefined);

const inlineVariant = S.decodeAxis(btoa(JSON.stringify({
  v: 3, t: ['zani'], u: [], s: [['K', 0, 'n', null, 'enhanced-normal1']]
})));
eq('附加字段缺失时从紧凑步骤恢复 variant', inlineVariant.loopSteps[0].variant, 'enhanced-normal1');
const inlineWithKey = S.decodeAxis(btoa(JSON.stringify({
  v: 3, t: ['zani'], u: [], s: [['K', 0, 'n', 'KeyE', 'enhanced-normal1']]
})));
eq('紧凑步骤同时保留输入键与 variant',
  [inlineWithKey.loopSteps[0].input, inlineWithKey.loopSteps[0].variant], ['KeyE', 'enhanced-normal1']);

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
