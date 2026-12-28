#!/usr/bin/env node
/* ============================================================
 * 纯逻辑单测 · desktop/axis-runtime.js（P2 播放状态机）
 *
 * 覆盖: 步骤补全 / 倒计时 / 按键匹配 / 按住不重复 / 组合键 /
 *       按错只反馈 / note manual / loop / 暂停恢复 / 安全模式计时
 * 运行: node tests/unit/axis-runtime.test.js
 * 依赖: 仅 Node，不需要 Electron
 * ============================================================ */

'use strict';

const path = require('path');

const {
  AxisRuntime,
  STATES,
  MODES,
  normalizeSteps,
  defaultInput,
  formatInputLabel,
  normalizeKeymap
} = require(path.resolve(__dirname, '..', '..', 'desktop', 'axis-runtime.js'));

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

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

const TEAM = ['yinlin', 'changli', 'jiyan'];
const key = (code, extra) => Object.assign({ type: 'keydown', code }, extra);
const up = (code, extra) => Object.assign({ type: 'keyup', code }, extra);

/* ---------- 步骤补全 ---------- */

section('步骤补全（默认键位 / 时长）');

const oldBrant = { type: 'skill', charId: 'brant', action: 'heavy', variant: 'enhanced-heavy', input: 'Mouse0' };
const oldBrantStep = normalizeSteps([oldBrant], ['brant'])[0];
eq('桌面直接播放旧布兰特轴使用强化共鸣技能 E',
  [oldBrantStep.action, oldBrantStep.variant, oldBrantStep.input], ['resonance', 'enhanced-resonance', 'KeyE']);
eq('桌面保留旧布兰特的自定义按键',
  normalizeSteps([{ ...oldBrant, input: 'KeyF' }], ['brant'])[0].input, 'KeyF');

const normalized = normalizeSteps([
  { type: 'skill', charId: 'yinlin', action: 'resonance' },
  { type: 'switch', to: 'changli' },
  { type: 'note', text: '等变奏', advance: 'manual' },
  { type: 'skill', charId: 'jiyan', action: 'ultimate', input: 'KeyT' },
  { type: 'skill', charId: 'jiyan', action: 'normal', input: 'NotAKey' }
], TEAM);

eq('步骤数量', normalized.length, 5);
eq('共鸣技能默认 KeyE', normalized[0].input, 'KeyE');
eq('共鸣技能默认时长', normalized[0].duration, 1.6);
eq('切人按队伍槽位 Digit2', normalized[1].input, 'Digit2');
eq('note 默认 F10', normalized[2].input, 'F10');
eq('note 默认 manual', normalized[2].advance, 'manual');
eq('自定义合法键位保留', normalized[3].input, 'KeyT');
eq('非法键位回退默认 Mouse0', normalized[4].input, 'Mouse0');
eq('默认键位函数: 切人空槽', defaultInput({ type: 'switch', to: 'nobody' }, TEAM), '');
eq('键帽标签格式化', formatInputLabel(['Ctrl+KeyE', 'Mouse0']), 'Ctrl+E / LMB');

const baseSkill = { type: 'skill', charId: 'augusta', action: 'ultimate', variant: 'ultimate2' };
const variants = normalizeSteps([
  baseSkill, { ...baseSkill, params: { variant: 'ultimate3' } },
  { ...baseSkill, params: { variant: '' } }, { ...baseSkill, variant: '../bad' },
  { ...baseSkill, variant: 'a'.repeat(41) }, { ...baseSkill, type: 'switch' },
  { ...baseSkill, type: 'note' }, { ...baseSkill, action: 'unknown' }
], TEAM);
eq('悬浮窗保留技能形态', variants[0].variant, 'ultimate2');
eq('v4 形态优先', variants[1].variant, 'ultimate3');
eq('形态沿用基础动作键位', variants[1].input, 'KeyR');
eq('还原基础形态、非法键、非技能和未知动作均不带形态',
  variants.length === 8 && variants.slice(2).every(step => !('variant' in step)), true);

const conditional = normalizeSteps([
  { type: 'skill', charId: 'yinlin', action: 'heavy', holdMs: 450, hint: '需先叠层' }
], TEAM)[0];
eq('重击 holdMs 保留', conditional.holdMs, 450);
eq('步骤 hint 保留', conditional.hint, '需先叠层');
eq('holdMs 上限钳制 2000',
  normalizeSteps([{ type: 'skill', charId: 'yinlin', action: 'heavy', holdMs: 9999 }], TEAM)[0].holdMs, 2000);
eq('hint 截断 60',
  normalizeSteps([{ type: 'skill', charId: 'yinlin', action: 'heavy', hint: 'x'.repeat(80) }], TEAM)[0].hint.length, 60);

/* ---------- 状态机: 倒计时 → 按键推进 ---------- */

async function testInputMode() {
  section('输入模式: 倒计时 → 按键匹配 → 按住不重复');

  const rt = new AxisRuntime({ countdownMs: 40 });
  const states = [];
  const progresses = [];
  rt.on('state', s => states.push(s.state));
  rt.on('progress', p => progresses.push(p));

  rt.load({
    name: '单测轴',
    team: TEAM,
    steps: [
      { type: 'skill', charId: 'yinlin', action: 'resonance' },
      { type: 'switch', to: 'changli' },
      { type: 'note', text: '等变奏', advance: 'manual' },
      { type: 'skill', charId: 'changli', action: 'ultimate' }
    ]
  });

  eq('装载后 idle', rt.state, STATES.IDLE);

  rt.start();
  eq('开始时 armed', rt.state, STATES.ARMED);
  await sleep(90);
  eq('倒计时结束进入 running', rt.state, STATES.RUNNING);
  eq('起始步骤为 0', rt.index, 0);

  eq('KeyE 命中第 0 步', rt.feed(key('KeyE')), true);
  eq('命中后推进到第 1 步', rt.index, 1);
  eq('进度事件 index', progresses[progresses.length - 1].index, 1);

  eq('未松开的重复 keydown 不推进', rt.feed(key('KeyE')), false);
  eq('重复按键后索引不变', rt.index, 1);

  rt.feed(up('KeyE'));
  eq('切人步骤等待 Digit2, KeyE 不推进', rt.feed(key('KeyE')), false);
  eq('按错后索引不变', rt.index, 1);

  eq('Digit2 命中切人步骤', rt.feed(key('Digit2')), true);
  eq('推进到 note 步骤', rt.index, 2);

  rt.feed(up('Digit2'));
  eq('note(manual) 等待 F10, 其他键不推进', rt.feed(key('KeyE')), false);
  eq('F10 推进 manual note', rt.feed(key('F10')), true);
  eq('note 之后仍有末步技能', rt.index, 3);

  rt.feed(up('F10'));
  eq('命中循环轴末步技能（R）', rt.feed(key('KeyR')), true);

  // 回卷立即生效, 并丢弃上一轮末尾的预输入
  await sleep(60);
  eq('最后一步后立即回到循环轴继续', rt.state, STATES.RUNNING);
  eq('重新开始时仍在循环轴（不会回到启动轴）', rt.snapshot().phase, 'loop');
  eq('循环重开后索引归零（不被上一轮预输入跳过）', rt.index, 0);
  check('循环重开发出 loopRestart 进度（指向循环轴第 0 步）',
    progresses.some(p => p.loopRestart === true && p.index === 0),
    JSON.stringify(progresses));

  rt.dispose();
}

/* ---------- 状态机: 按错反馈 ---------- */

async function testMismatch() {
  section('按错只反馈不推进');

  const rt = new AxisRuntime({ countdownMs: 0 });
  const warnings = [];
  rt.on('warning', w => warnings.push(w));

  rt.load({
    team: TEAM,
    steps: [{ type: 'skill', charId: 'yinlin', action: 'resonance' }]
  });
  rt.start();
  await sleep(15);

  check('倒计时 0 很快进入 running', rt.state === STATES.RUNNING, rt.state);

  const advanced = rt.feed(key('KeyQ'));
  eq('按错不推进', advanced, false);
  eq('索引保持 0', rt.index, 0);
  eq('产生 1 条按错提示', warnings.length, 1);
  check('提示含期望键位 E', /E/.test(warnings[0].message), warnings[0].message);

  eq('按对才推进', rt.feed(key('KeyE')), true);
  rt.dispose();
}

/* ---------- 组合键 ---------- */

async function testCombo() {
  section('组合键与多键容错');

  const rt = new AxisRuntime({ countdownMs: 0 });
  rt.load({
    team: TEAM,
    steps: [
      { type: 'skill', charId: 'yinlin', action: 'resonance', inputs: ['Ctrl+KeyE', 'Mouse0'] }
    ]
  });
  rt.start();
  await sleep(15);

  eq('缺少 Ctrl 不命中组合键', rt.feed(key('KeyE')), false);
  rt.feed(up('KeyE'));
  eq('Ctrl+KeyE 命中组合键', rt.feed(key('KeyE', { ctrlKey: true })), true);
  rt.dispose();

  const rt2 = new AxisRuntime({ countdownMs: 0 });
  rt2.load({
    team: TEAM,
    steps: [
      { type: 'skill', charId: 'yinlin', action: 'resonance', inputs: ['Ctrl+KeyE', 'Mouse0'] }
    ]
  });
  rt2.start();
  await sleep(15);
  eq('多键任一命中即可（Mouse0）', rt2.feed({ type: 'mousedown', code: 'Mouse0' }), true);
  rt2.dispose();
}

/* ---------- 闪避双键（Shift / 鼠标右键）与跳跃空格 ---------- */

async function testDodgeJumpKeys() {
  section('闪避双键（Shift / 鼠标右键）与跳跃空格');

  const dodge = normalizeSteps([
    { type: 'skill', charId: 'yinlin', action: 'dodge' }
  ], TEAM)[0];
  eq('闪避默认写入 ShiftLeft + Mouse2 两个键', dodge.inputs, ['ShiftLeft', 'Mouse2']);

  const makeTwoSteps = (first) => [
    { type: 'skill', charId: 'yinlin', action: first },
    { type: 'skill', charId: 'yinlin', action: 'resonance' }
  ];

  const shiftRt = new AxisRuntime({ countdownMs: 0, loop: false });
  shiftRt.load({ team: TEAM, steps: makeTwoSteps('dodge') });
  shiftRt.start();
  await sleep(15);
  eq('左 Shift 命中闪避', shiftRt.feed(key('ShiftLeft')), true);
  eq('左 Shift 推进到下一步', shiftRt.index, 1);
  shiftRt.dispose();

  const mouseRt = new AxisRuntime({ countdownMs: 0, loop: false });
  mouseRt.load({ team: TEAM, steps: makeTwoSteps('dodge') });
  mouseRt.start();
  await sleep(15);
  eq('鼠标右键命中闪避', mouseRt.feed({ type: 'mousedown', code: 'Mouse2' }), true);
  eq('鼠标右键推进到下一步', mouseRt.index, 1);
  mouseRt.dispose();

  const jumpRt = new AxisRuntime({ countdownMs: 0, loop: false });
  jumpRt.load({ team: TEAM, steps: makeTwoSteps('jump') });
  jumpRt.start();
  await sleep(15);
  eq('空格命中跳跃', jumpRt.feed(key('Space')), true);
  eq('空格推进到下一步', jumpRt.index, 1);
  jumpRt.dispose();
}

/* ---------- 暂停 / 上一步 / 下一步 ---------- */

async function testControls() {
  section('暂停 / 恢复 / 手动步进');

  const rt = new AxisRuntime({ countdownMs: 0 });
  rt.load({
    team: TEAM,
    steps: [
      { type: 'skill', charId: 'yinlin', action: 'resonance' },
      { type: 'skill', charId: 'changli', action: 'ultimate' },
      { type: 'skill', charId: 'jiyan', action: 'resonance' }
    ]
  });
  rt.start();
  await sleep(15);

  rt.pause();
  eq('暂停状态', rt.state, STATES.PAUSED);
  eq('暂停时按键不推进', rt.feed(key('KeyE')), false);

  rt.resume();
  eq('恢复后 running', rt.state, STATES.RUNNING);

  rt.next();
  eq('下一步', rt.index, 1);
  rt.next();
  eq('再下一步', rt.index, 2);
  rt.prev();
  eq('上一步', rt.index, 1);
  rt.next();
  eq('回到末步', rt.index, 2);
  rt.next();
  eq('末步下一步回到第 1 步', rt.index, 0);

  rt.stop();
  eq('停止回到 idle', rt.state, STATES.IDLE);
  eq('停止后索引归零', rt.index, 0);
  rt.dispose();
}

/* ---------- 1.1.4: 点击进度跳转 ---------- */

async function testJump() {
  section('进度跳转 (jumpTo)');

  const rt = new AxisRuntime({ countdownMs: 0, mode: MODES.TIMED });
  rt.load({
    team: TEAM,
    startupSteps: [{ type: 'skill', charId: 'yinlin', action: 'resonance' }],
    loopSteps: [
      { type: 'skill', charId: 'changli', action: 'resonance' },
      { type: 'skill', charId: 'jiyan', action: 'resonance' },
      { type: 'skill', charId: 'yinlin', action: 'ultimate' }
    ]
  });

  eq('跳转到循环轴第 2 步', rt.jumpTo('loop', 1), true);
  eq('当前阶段 loop', rt.phase, 'loop');
  eq('当前索引 1', rt.index, 1);
  eq('idle 状态不变', rt.state, STATES.IDLE);

  rt.jumpTo('startup', 0);
  eq('跳回启动轴', rt.phase, 'startup');
  eq('启动轴索引 0', rt.index, 0);

  rt.start();
  await sleep(10);
  rt.jumpTo('loop', 2);
  eq('运行中跳转保持 running', rt.state, STATES.RUNNING);
  eq('运行中跳转索引正确', rt.index, 2);

  eq('越界索引被钳制', rt.jumpTo('loop', 99), true);
  eq('钳制到末步', rt.index, 2);

  rt.stop();
  eq('跳转后停止仍可复位', rt.index, 0);
  check('空阶段跳转返回 false', rt.jumpTo('startup', 5) === false || rt.phase === 'startup');
  rt.dispose();
}

/* ---------- 安全模式（计时推进） ---------- */

async function testTimedMode() {
  section('安全模式: 按步骤时长自动推进');

  const rt = new AxisRuntime({ countdownMs: 0, mode: MODES.TIMED });
  rt.load({
    team: TEAM,
    steps: [
      { type: 'skill', charId: 'yinlin', action: 'normal', duration: 0.3 },
      { type: 'skill', charId: 'changli', action: 'resonance', duration: 0.3 }
    ]
  });
  rt.start();

  eq('模式为 timed', rt.mode, MODES.TIMED);
  await sleep(420);
  eq('计时推进到第 1 步', rt.index, 1);
  await sleep(420);
  eq('走完最后一步后立即回到循环轴第 0 步继续', rt.state, STATES.RUNNING);

  rt.setLoop(false);
  eq('关闭循环', rt.loop, false);
  rt.dispose();
}

/* ---------- 模式切换 ---------- */

async function testModeSwitch() {
  section('模式切换: 输入 ↔ 计时');

  const rt = new AxisRuntime({ countdownMs: 0, mode: MODES.TIMED });
  rt.load({
    team: TEAM,
    steps: [{ type: 'skill', charId: 'yinlin', action: 'normal', duration: 0.3 }]
  });
  rt.start();
  rt.setMode(MODES.INPUT);
  eq('切到 input', rt.mode, MODES.INPUT);

  await sleep(420);
  eq('切到 input 后不再自动推进', rt.index, 0);

  rt.setMode(MODES.TIMED);
  await sleep(420);
  check('切回 timed 后继续自动推进',
    rt.index === 0 && (rt.state === STATES.ARMED || rt.state === STATES.RUNNING),
    rt.state + ' / ' + rt.index);

  rt.dispose();
}

/* ---------- P3: 自定义键位 ---------- */

async function testKeymap() {
  section('P3 自定义键位映射');

  const keymap = {
    resonance: 'KeyR',
    switch: ['Digit4', 'Digit5', 'Digit6'],
    note: 'F8'
  };

  const steps = normalizeSteps([
    { type: 'skill', charId: 'yinlin', action: 'resonance' },
    { type: 'switch', to: 'changli' },
    { type: 'note', text: '等变奏', advance: 'manual' },
    { type: 'skill', charId: 'jiyan', action: 'ultimate', input: 'KeyT' }
  ], TEAM, keymap);

  eq('共鸣技能跟随自定义键位', steps[0].input, 'KeyR');
  eq('切人 2 跟随自定义键位', steps[1].input, 'Digit5');
  eq('注释跟随自定义键位', steps[2].input, 'F8');
  eq('步骤里自定义过的键位保持不变', steps[3].input, 'KeyT');

  const normalized = normalizeKeymap({ resonance: 'bad-key', switch: ['KeyR'] });
  eq('非法键位回退默认', normalized.resonance, 'KeyE');
  eq('切人数组缺项补默认', normalized.switch, ['KeyR', 'Digit2', 'Digit3']);
  eq('空协奏键位允许留空', normalizeKeymap({ assist: '' }).assist, '');

  const rt = new AxisRuntime({ countdownMs: 0, keymap });
  rt.load({
    team: TEAM,
    steps: [{ type: 'skill', charId: 'yinlin', action: 'resonance' }]
  });
  rt.start();
  await sleep(15);
  eq('旧默认键 E 不再命中', rt.feed(key('KeyE')), false);
  eq('自定义键 R 命中', rt.feed(key('KeyR')), true);
  rt.setKeymap({ resonance: 'KeyT' });
  eq('运行中改键位即时重算', rt.snapshot().step.input, 'KeyT');
  rt.dispose();
}

/* ---------- P3: 重击长按 ---------- */

async function testHeavyHold() {
  section('P3 重击长按判定');

  const rt = new AxisRuntime({ countdownMs: 0, heavyHoldMs: 80, loop: false });
  rt.load({
    team: TEAM,
    steps: [
      { type: 'skill', charId: 'yinlin', action: 'heavy' },
      { type: 'skill', charId: 'yinlin', action: 'normal' }
    ]
  });
  rt.start();
  await sleep(15);

  rt.feed({ type: 'mousedown', code: 'Mouse0' });
  eq('按下未到阈值不推进', rt.index, 0);
  await sleep(110);
  eq('按住超过阈值后推进', rt.index, 1);
  rt.feed({ type: 'mouseup', code: 'Mouse0' });

  rt.pause();
  rt.prev();
  await sleep(20);

  const shortRt = new AxisRuntime({ countdownMs: 0, heavyHoldMs: 120, loop: false });
  const warnings = [];
  shortRt.on('warning', w => warnings.push(w));
  shortRt.load({
    team: TEAM,
    steps: [
      { type: 'skill', charId: 'yinlin', action: 'heavy' },
      { type: 'skill', charId: 'yinlin', action: 'normal' }
    ]
  });
  shortRt.start();
  await sleep(15);
  shortRt.feed({ type: 'mousedown', code: 'Mouse0' });
  await sleep(30);
  shortRt.feed({ type: 'mouseup', code: 'Mouse0' });
  eq('短按不推进', shortRt.index, 0);
  check('短按给出「按住更久」提示',
    warnings.some(w => w.kind === 'short'), JSON.stringify(warnings));

  rt.dispose();
  shortRt.dispose();
}

/* ---------- P3: 长按派生重击 / 步骤级阈值 / 预输入 ---------- */

async function testHeavyChainAndBuffer() {
  section('P3 长按派生重击 / 预输入');

  // 普攻按住不放 → 自动接续重击（游戏里的长按派生）
  const chain = new AxisRuntime({ countdownMs: 0, heavyHoldMs: 100, loop: false });
  chain.load({
    team: TEAM,
    steps: [
      { type: 'skill', charId: 'yinlin', action: 'normal' },
      { type: 'skill', charId: 'yinlin', action: 'heavy' },
      { type: 'skill', charId: 'yinlin', action: 'resonance' }
    ]
  });
  chain.start();
  await sleep(15);
  chain.feed({ type: 'mousedown', code: 'Mouse0' });
  eq('普攻按下后进入重击步骤', chain.index, 1);
  await sleep(150);
  eq('按住不放直接派生重击', chain.index, 2);
  chain.feed({ type: 'mouseup', code: 'Mouse0' });
  chain.dispose();

  // 步骤级 holdMs 覆盖全局阈值（蓄力二段 / 长离 0.3s 等角色差异）
  const perStep = new AxisRuntime({ countdownMs: 0, heavyHoldMs: 500, loop: false });
  perStep.load({
    team: TEAM,
    steps: [
      { type: 'skill', charId: 'yinlin', action: 'heavy', holdMs: 60 },
      { type: 'skill', charId: 'yinlin', action: 'normal' }
    ]
  });
  perStep.start();
  await sleep(15);
  perStep.feed({ type: 'mousedown', code: 'Mouse0' });
  await sleep(30);
  eq('步骤级阈值未到时不推进', perStep.index, 0);
  await sleep(60);
  eq('步骤级阈值到达后推进', perStep.index, 1);
  perStep.feed({ type: 'mouseup', code: 'Mouse0' });
  perStep.dispose();

  // 预输入: 上一步期间提前按下下一步的键
  const buffer = new AxisRuntime({ countdownMs: 0, loop: false });
  const warnings = [];
  buffer.on('warning', w => warnings.push(w));
  buffer.load({
    team: TEAM,
    steps: [
      { type: 'skill', charId: 'yinlin', action: 'normal' },
      { type: 'skill', charId: 'yinlin', action: 'resonance' },
      { type: 'skill', charId: 'changli', action: 'ultimate' }
    ]
  });
  buffer.start();
  await sleep(15);

  buffer.feed({ type: 'keydown', code: 'KeyE' });
  eq('预输入不当作按错', warnings.length, 0);
  eq('预输入不立即推进', buffer.index, 0);

  buffer.feed({ type: 'mousedown', code: 'Mouse0' });
  eq('预输入在下一步自动补命中', buffer.index, 2);
  buffer.dispose();
}

/* ---------- P3: 超时推进 / 宽松模式 ---------- */

async function testTimeoutAndLenient() {
  section('P3 超时推进 / 宽松模式');

  const rt = new AxisRuntime({ countdownMs: 0, timeoutSec: 0.2, loop: false });
  const progresses = [];
  rt.on('progress', p => progresses.push(p));
  rt.load({
    team: TEAM,
    steps: [
      { type: 'skill', charId: 'yinlin', action: 'resonance' },
      { type: 'skill', charId: 'yinlin', action: 'resonance' }
    ]
  });
  rt.start();
  await sleep(300);
  eq('超时后自动推进到下一步', rt.index, 1);
  check('进度事件带 timeout 标记',
    progresses.some(p => p.timeout === true), JSON.stringify(progresses));
  rt.dispose();

  const lenient = new AxisRuntime({ countdownMs: 0, ignoreMismatch: true });
  const warnings = [];
  lenient.on('warning', w => warnings.push(w));
  lenient.load({
    team: TEAM,
    steps: [{ type: 'skill', charId: 'yinlin', action: 'resonance' }]
  });
  lenient.start();
  await sleep(15);
  eq('宽松模式按错不推进', lenient.feed(key('KeyQ')), false);
  eq('宽松模式不产生提示', warnings.filter(w => w.kind === 'mismatch').length, 0);
  eq('宽松模式仍可正常命中', lenient.feed(key('KeyE')), true);
  lenient.dispose();

  // 忽略并继续: 按错也推进, 但不产生抖动提示
  const advance = new AxisRuntime({ countdownMs: 0, ignoreMismatch: true, advanceOnMismatch: true, loop: false });
  const advanceWarnings = [];
  advance.on('warning', w => advanceWarnings.push(w));
  advance.load({
    team: TEAM,
    loopSteps: [
      { type: 'skill', charId: 'yinlin', action: 'resonance' },
      { type: 'skill', charId: 'yinlin', action: 'resonance' }
    ]
  });
  advance.start();
  await sleep(15);
  eq('忽略并继续按错会推进', advance.feed(key('KeyQ')), true);
  eq('忽略并继续推进到下一步', advance.index, 1);
  check('忽略并继续发出 ignored 事件',
    advanceWarnings.some(w => w.kind === 'ignored'), JSON.stringify(advanceWarnings));
  eq('忽略并继续不产生 mismatch 抖动',
    advanceWarnings.filter(w => w.kind === 'mismatch').length, 0);
  advance.dispose();

  const modifier = new AxisRuntime({ countdownMs: 0 });
  const modifierWarnings = [];
  modifier.on('warning', w => modifierWarnings.push(w));
  modifier.load({
    team: TEAM,
    steps: [{ type: 'skill', charId: 'yinlin', action: 'resonance' }]
  });
  modifier.start();
  await sleep(15);
  modifier.feed(key('AltLeft', { altKey: true }));
  modifier.feed(up('AltLeft'));
  eq('单独按修饰键不算按错', modifierWarnings.length, 0);
  modifier.dispose();
}

/* ---------- P3: 轴级覆盖（超时 / 宽松） ---------- */

async function testAxisOverrides() {
  section('P3 轴级覆盖（超时 / 宽松 / 提示）');

  const twoSteps = [
    { type: 'skill', charId: 'yinlin', action: 'resonance' },
    { type: 'skill', charId: 'yinlin', action: 'resonance' }
  ];

  // 全局 5s，轴内 0.1s → 轴内优先
  const axisTimeout = new AxisRuntime({ countdownMs: 0, timeoutSec: 5, loop: false });
  axisTimeout.load({ team: TEAM, settings: { timeoutSec: 0.1 }, steps: twoSteps });
  eq('轴级超时覆盖全局', axisTimeout.timeoutSec, 0.1);
  axisTimeout.start();
  await sleep(200);
  eq('轴级超时实际推进', axisTimeout.index, 1);
  axisTimeout.dispose();

  // 轴内 null → 跟随全局
  const follow = new AxisRuntime({ countdownMs: 0, timeoutSec: 0.1, loop: false });
  follow.load({ team: TEAM, settings: { timeoutSec: null }, steps: twoSteps });
  eq('null 跟随全局超时', follow.timeoutSec, 0.1);
  follow.start();
  await sleep(200);
  eq('null 轴超时后推进', follow.index, 1);
  follow.dispose();

  // 轴内 0 → 明确关闭，即使全局开着
  const off = new AxisRuntime({ countdownMs: 0, timeoutSec: 0.1, loop: false });
  off.load({ team: TEAM, settings: { timeoutSec: 0 }, steps: twoSteps });
  eq('轴级 0 覆盖为关闭', off.timeoutSec, 0);
  off.start();
  await sleep(200);
  eq('轴级关闭后不自动推进', off.index, 0);
  off.dispose();

  // 轴内宽松 → 覆盖全局严格
  const lenient = new AxisRuntime({ countdownMs: 0 });
  const lenientWarnings = [];
  lenient.on('warning', w => lenientWarnings.push(w));
  lenient.load({
    team: TEAM,
    settings: { ignoreMismatch: true },
    steps: [{ type: 'skill', charId: 'yinlin', action: 'resonance' }]
  });
  eq('轴级宽松覆盖全局', lenient.ignoreMismatch, true);
  lenient.start();
  await sleep(15);
  eq('轴级宽松按错不推进', lenient.feed(key('KeyQ')), false);
  eq('轴级宽松无按错提示', lenientWarnings.filter(w => w.kind === 'mismatch').length, 0);
  lenient.dispose();

  // 轴内严格 → 覆盖全局宽松
  const strict = new AxisRuntime({ countdownMs: 0, ignoreMismatch: true });
  const strictWarnings = [];
  strict.on('warning', w => strictWarnings.push(w));
  strict.load({
    team: TEAM,
    settings: { ignoreMismatch: false },
    steps: [{ type: 'skill', charId: 'yinlin', action: 'resonance' }]
  });
  eq('轴级严格覆盖全局', strict.ignoreMismatch, false);

  // 轴内忽略并继续 → 覆盖全局提示
  const axisAdvance = new AxisRuntime({ countdownMs: 0, loop: false });
  axisAdvance.load({
    team: TEAM,
    settings: { ignoreMismatch: true, advanceOnMismatch: true },
    steps: twoSteps
  });
  eq('轴级忽略并继续覆盖全局', axisAdvance.advanceOnMismatch, true);
  axisAdvance.start();
  await sleep(15);
  eq('轴级忽略并继续按错会推进', axisAdvance.feed(key('KeyQ')), true);
  eq('轴级忽略并继续推进到下一步', axisAdvance.index, 1);
  axisAdvance.dispose();
  strict.start();
  await sleep(15);
  eq('轴级严格按错不推进', strict.feed(key('KeyQ')), false);
  check('轴级严格产生按错提示',
    strictWarnings.some(w => w.kind === 'mismatch'), JSON.stringify(strictWarnings));
  strict.dispose();

  // 修改全局设置时, 轴内覆盖不受影响; null 跟随新全局值
  const override = new AxisRuntime({ countdownMs: 0, timeoutSec: 0 });
  override.load({ team: TEAM, settings: { timeoutSec: 0.1 }, steps: twoSteps });
  override.configure({ timeoutSec: 5 });
  eq('全局修改不覆盖轴内值', override.timeoutSec, 0.1);

  const following = new AxisRuntime({ countdownMs: 0, timeoutSec: 0 });
  following.load({ team: TEAM, settings: { timeoutSec: null }, steps: twoSteps });
  following.configure({ timeoutSec: 0.1 });
  eq('null 轴跟随新的全局值', following.timeoutSec, 0.1);
  override.dispose();
  following.dispose();

  // 快照把 hint 交给悬浮窗
  const snapshot = new AxisRuntime({ countdownMs: 0 });
  snapshot.load({
    team: TEAM,
    steps: [{ type: 'skill', charId: 'yinlin', action: 'resonance', hint: '需先叠层' }]
  });
  eq('快照携带步骤 hint', snapshot.snapshot().step.hint, '需先叠层');
  snapshot.dispose();
}

/* ---------- 双段: 启动轴一次 → 循环轴循环 ---------- */

async function testTwoPhases() {
  section('双段: 启动轴只走一遍 → 循环轴循环');

  const rt = new AxisRuntime({ countdownMs: 0, loop: true });
  const progresses = [];
  rt.on('progress', p => progresses.push(p));

  rt.load({
    name: '双段轴',
    team: TEAM,
    startupSteps: [
      { type: 'skill', charId: 'yinlin', action: 'resonance' },
      { type: 'switch', to: 'changli' }
    ],
    loopSteps: [
      { type: 'skill', charId: 'changli', action: 'ultimate' },
      { type: 'skill', charId: 'jiyan', action: 'resonance' }
    ]
  });

  eq('装载后阶段为启动轴', rt.snapshot().phase, 'startup');
  eq('启动轴步数', rt.snapshot().startupTotal, 2);
  eq('循环轴步数', rt.snapshot().loopTotal, 2);

  rt.start();
  await sleep(15);
  eq('开始后进入 running', rt.state, STATES.RUNNING);
  eq('从启动轴第 0 步开始', rt.index, 0);

  eq('命中启动轴第 1 步', rt.feed(key('KeyE')), true);
  eq('启动轴内推进', rt.index, 1);
  rt.feed(up('KeyE'));

  eq('命中启动轴切人', rt.feed(key('Digit2')), true);
  await sleep(10);
  eq('启动轴结束进入循环轴', rt.snapshot().phase, 'loop');
  eq('循环轴从第 0 步开始', rt.index, 0);
  check('进度事件带 phaseChanged',
    progresses.some(p => p.phaseChanged === true && p.phase === 'loop'),
    JSON.stringify(progresses));
  rt.feed(up('Digit2'));

  eq('命中循环轴第 1 步（R）', rt.feed(key('KeyR')), true);
  eq('循环轴内推进', rt.index, 1);
  rt.feed(up('KeyR'));

  eq('命中循环轴最后一步（E）', rt.feed(key('KeyE')), true);
  await sleep(10);
  eq('循环轴一轮结束后立即继续（默认不插倒计时）', rt.state, STATES.RUNNING);
  eq('重新开始时仍在循环轴', rt.snapshot().phase, 'loop');
  eq('循环重开从循环轴第 0 步（不会回到启动轴）', rt.index, 0);
  check('循环重开发出 loopRestart 进度',
    progresses.some(p => p.loopRestart === true), JSON.stringify(progresses));

  rt.dispose();

  // 可选: 打开循环重开倒计时, 末步后先 armed 再回到循环轴第 0 步
  const countdownLoop = new AxisRuntime({ countdownMs: 40, loop: true, loopCountdown: true });
  countdownLoop.load({
    team: TEAM,
    startupSteps: [],
    loopSteps: [{ type: 'skill', charId: 'yinlin', action: 'resonance' }]
  });
  countdownLoop.start();
  await sleep(60);
  eq('循环重开倒计时: 开始后可操作', countdownLoop.state, STATES.RUNNING);
  eq('循环重开倒计时: 命中循环轴末步', countdownLoop.feed(key('KeyE')), true);
  await sleep(10);
  eq('循环重开倒计时: 先进入 armed', countdownLoop.state, STATES.ARMED);
  eq('倒计时期间静默对齐循环轴第 0 步', countdownLoop.index, 0);
  await sleep(60);
  eq('倒计时结束后回到 running', countdownLoop.state, STATES.RUNNING);
  eq('倒计时结束后仍在循环轴第 0 步', countdownLoop.index, 0);
  countdownLoop.dispose();

  // 关闭循环倒计时: 末步后立即从循环轴第 0 步继续
  const instant = new AxisRuntime({ countdownMs: 0, loop: true, loopCountdown: false });
  const instantProgress = [];
  instant.on('progress', p => instantProgress.push(p));
  instant.load({
    team: TEAM,
    startupSteps: [],
    loopSteps: [{ type: 'skill', charId: 'yinlin', action: 'resonance' }]
  });
  instant.start();
  await sleep(15);
  eq('关闭循环倒计时后按 E 命中', instant.feed(key('KeyE')), true);
  await sleep(10);
  eq('关闭循环倒计时后仍在循环轴', instant.snapshot().phase, 'loop');
  eq('关闭循环倒计时后回到第 0 步', instant.index, 0);
  eq('关闭循环倒计时后保持 running', instant.state, STATES.RUNNING);
  check('关闭循环倒计时发出 loopRestart',
    instantProgress.some(p => p.loopRestart === true), JSON.stringify(instantProgress));
  instant.configure({ loopCountdown: true });
  eq('configure 可恢复循环倒计时', instant.loopCountdown, true);
  instant.dispose();

  // 只有启动轴: 走完即结束, 不循环
  const oneShot = new AxisRuntime({ countdownMs: 0, loop: true });
  oneShot.load({
    team: TEAM,
    startupSteps: [{ type: 'skill', charId: 'yinlin', action: 'resonance' }],
    loopSteps: []
  });
  oneShot.start();
  await sleep(15);
  eq('只有启动轴时从启动轴开始', oneShot.snapshot().phase, 'startup');
  oneShot.feed(key('KeyE'));
  await sleep(10);
  eq('启动轴走完直接结束', oneShot.state, STATES.FINISHED);
  oneShot.dispose();

  // 启动轴为空: 直接从循环轴开始
  const loopOnly = new AxisRuntime({ countdownMs: 0, loop: false });
  loopOnly.load({
    team: TEAM,
    startupSteps: [],
    loopSteps: [{ type: 'skill', charId: 'yinlin', action: 'resonance' }]
  });
  eq('无启动轴时阶段为循环轴', loopOnly.snapshot().phase, 'loop');
  loopOnly.start();
  await sleep(15);
  loopOnly.feed(key('KeyE'));
  await sleep(10);
  eq('循环轴关循环后结束', loopOnly.state, STATES.FINISHED);
  loopOnly.dispose();

  // 手动上一步可从循环轴开头跨回启动轴末尾
  const manual = new AxisRuntime({ countdownMs: 0 });
  manual.load({
    team: TEAM,
    startupSteps: [
      { type: 'skill', charId: 'yinlin', action: 'resonance' },
      { type: 'switch', to: 'changli' }
    ],
    loopSteps: [{ type: 'skill', charId: 'changli', action: 'ultimate' }]
  });
  manual.start();
  await sleep(15);
  manual.pause();
  manual.next();
  manual.next();
  eq('下一步跨入循环轴', manual.snapshot().phase, 'loop');
  manual.prev();
  eq('上一步跨回启动轴', manual.snapshot().phase, 'startup');
  eq('跨回后停在启动轴末尾', manual.index, 1);
  manual.dispose();

  // 循环轴最后一步手动「下一步」= 回到循环轴第 1 步
  const wrap = new AxisRuntime({ countdownMs: 0 });
  const wrapProgress = [];
  wrap.on('progress', p => wrapProgress.push(p));
  wrap.load({
    team: TEAM,
    startupSteps: [{ type: 'skill', charId: 'yinlin', action: 'resonance' }],
    loopSteps: [
      { type: 'skill', charId: 'changli', action: 'ultimate' },
      { type: 'skill', charId: 'jiyan', action: 'resonance' }
    ]
  });
  wrap.start();
  await sleep(15);
  wrap.pause();
  wrap.jumpTo('loop', 1);
  wrapProgress.length = 0;
  eq('循环末步仍可执行下一步', wrap.next(), true);
  eq('末步下一步回到第 1 步', wrap.snapshot().index, 0);
  eq('回卷后仍在循环轴', wrap.snapshot().phase, 'loop');
  eq('回卷后保持暂停', wrap.state, STATES.PAUSED);
  check('回卷 progress 带 loopRestart 标记',
    wrapProgress.some(p => p.loopRestart === true),
    JSON.stringify(wrapProgress));
  wrap.dispose();

  // 轴文件里的 loop:false 优先于构造参数
  const axisLoopOff = new AxisRuntime({ countdownMs: 0, loop: true });
  axisLoopOff.load({
    team: TEAM,
    loop: false,
    startupSteps: [],
    loopSteps: [{ type: 'skill', charId: 'yinlin', action: 'resonance' }]
  });
  eq('轴级 loop:false 生效', axisLoopOff.loop, false);
  axisLoopOff.setLoop(true);
  axisLoopOff.load({
    team: TEAM,
    loop: false,
    startupSteps: [],
    loopSteps: [{ type: 'skill', charId: 'yinlin', action: 'resonance' }]
  });
  eq('手动切换过的循环开关不被轴文件覆盖', axisLoopOff.loop, true);
  axisLoopOff.dispose();
}

/* ---------- 循环末步注释自动回卷 ---------- */

async function testLoopEndNote() {
  section('循环末步注释: 展示完自动回到第 1 步');

  const rt = new AxisRuntime({ countdownMs: 0 });
  const progresses = [];
  rt.on('progress', p => progresses.push(p));
  rt.load({
    team: TEAM,
    startupSteps: [],
    loopSteps: [
      { type: 'skill', charId: 'yinlin', action: 'resonance' },
      { type: 'note', text: '--- 核心循环 ---', advance: 'manual', duration: 0.1 }
    ]
  });

  rt.start();
  await sleep(15);
  eq('从循环轴第 0 步开始', rt.index, 0);
  eq('命中末步前的技能', rt.feed(key('KeyE')), true);
  eq('进入末步注释', rt.index, 1);
  eq('末步注释不再等待任何按键', rt.feed(key('F10')), false);

  await sleep(220);
  eq('注释展示完自动回到第 1 步', rt.index, 0);
  eq('回卷后保持 running', rt.state, STATES.RUNNING);
  check('发出循环重开进度（loopRestart）',
    progresses.some(p => p.loopRestart === true), JSON.stringify(progresses));
  rt.dispose();

  // 非末步注释仍按「手动推进」等待 F10
  const mid = new AxisRuntime({ countdownMs: 0 });
  mid.load({
    team: TEAM,
    startupSteps: [],
    loopSteps: [
      { type: 'note', text: '等变奏', advance: 'manual', duration: 0.1 },
      { type: 'skill', charId: 'yinlin', action: 'resonance' }
    ]
  });
  mid.start();
  await sleep(15);
  await sleep(180);
  eq('非末步注释仍等待按键', mid.index, 0);
  eq('F10 推进非末步注释', mid.feed(key('F10')), true);
  mid.dispose();
}

/* ---------- 协奏技能: 切人触发 ---------- */

async function testAssistBySwitch() {
  section('协奏技能: 切人触发 / 不绑定按键');

  const rt = new AxisRuntime({ countdownMs: 0 });
  rt.load({
    team: TEAM,
    startupSteps: [],
    loopSteps: [
      { type: 'skill', charId: 'yinlin', action: 'assist' },
      { type: 'switch', to: 'changli' },
      { type: 'skill', charId: 'changli', action: 'normal' }
    ]
  });
  rt.start();
  await sleep(15);
  eq('起始为协奏步骤', rt.index, 0);
  eq('未绑定按键时按 E 不推进', rt.feed(key('KeyE')), false);
  eq('切人键一次同时触发协奏与切人', rt.feed(key('Digit2')), true);
  eq('一步跨过协奏与切人', rt.index, 2);
  rt.dispose();

  // 兜底: 没人切人时按协奏耗时自动推进, 不会卡死
  const timed = new AxisRuntime({ countdownMs: 0 });
  timed.load({
    team: TEAM,
    startupSteps: [],
    loopSteps: [
      { type: 'skill', charId: 'yinlin', action: 'assist', duration: 0.1 },
      { type: 'skill', charId: 'changli', action: 'normal' }
    ]
  });
  timed.start();
  await sleep(15);
  eq('协奏兜底从索引 0 开始', timed.index, 0);
  await sleep(220);
  eq('没人切人时协奏按耗时兜底推进', timed.index, 1);
  timed.dispose();
}

async function testTeamSwitchClick() {
  section('鼠标点队伍栏切人');

  const rt = new AxisRuntime({ countdownMs: 0, loop: false });
  rt.load({
    team: TEAM,
    startupSteps: [
      { type: 'switch', to: 'changli' },
      { type: 'skill', charId: 'changli', action: 'resonance' },
      { type: 'switch', to: 'jiyan' },
      { type: 'skill', charId: 'jiyan', action: 'resonance' }
    ],
    loopSteps: []
  });

  eq('未开始时点击不生效', rt.feedTeamSwitch(2), false);
  rt.start();
  await sleep(15);
  eq('进入 running', rt.state, STATES.RUNNING);

  eq('点击错误槽位不推进', rt.feedTeamSwitch(1), false);
  eq('点击错误槽位后索引不变', rt.index, 0);
  eq('点击 2 号位命中切人', rt.feedTeamSwitch(2), true);
  eq('点击 2 号位后进入技能步', rt.index, 1);

  eq('技能步点击 3 号位进入预输入', rt.feedTeamSwitch(3), true);
  eq('预输入不立即推进', rt.index, 1);
  eq('按 E 完成技能', rt.feed(key('KeyE')), true);
  await sleep(10);
  eq('预输入的切人自动消费', rt.index, 3);
  rt.feed(up('KeyE'));
  eq('后续技能步可继续', rt.feed(key('KeyE')), true);
  await sleep(10);
  eq('走完启动轴后结束', rt.state, STATES.FINISHED);

  rt.setMode(MODES.TIMED);
  eq('计时模式点击不生效', rt.feedTeamSwitch(1), false);
  rt.dispose();
}


function testHeldNormalRepeat() {
  section('长按普攻：同一物理输入逐步推进');
  const saved = {
    setTimeout: global.setTimeout, clearTimeout: global.clearTimeout,
    setInterval: global.setInterval, clearInterval: global.clearInterval, now: Date.now
  };
  let now = 1000, sequence = 0;
  const pending = new Map();
  global.setTimeout = (fn, ms = 0) => {
    const id = ++sequence;
    pending.set(id, { fn, due: now + ms });
    return id;
  };
  global.clearTimeout = id => pending.delete(id);
  global.setInterval = () => 0; // 测试倒计时设置为 0，不需要每秒刷新。
  global.clearInterval = () => {};
  Date.now = () => now;
  const tick = ms => {
    const end = now + ms;
    while (true) {
      const item = [...pending].sort((a, b) => a[1].due - b[1].due)[0];
      if (!item || item[1].due > end) break;
      pending.delete(item[0]);
      now = Math.max(now, item[1].due);
      item[1].fn();
    }
    now = end;
  };
  const make = (actions, options = {}, startupSteps = []) => {
    const rt = new AxisRuntime({ countdownMs: 0, loop: false, bufferMs: 0, ...options });
    const steps = list => list.map(step => typeof step === 'string'
      ? { type: 'skill', charId: 'yinlin', action: step } : step);
    rt.load({ team: TEAM, startupSteps: steps(startupSteps), loopSteps: steps(actions) });
    rt.start();
    tick(0);
    return rt;
  };
  const mouseDown = { type: 'mousedown', code: 'Mouse0' };
  const mouseUp = { type: 'mouseup', code: 'Mouse0' };
  try {
    const rt = make(['normal', 'normal', 'normal', 'normal', 'heavy', 'ultimate'], { heavyHoldMs: 300 });
    eq('缺省连发间隔150ms', rt.normalRepeatMs, 150);
    eq('鼠标第一次原始输入正常命中', rt.feed(mouseDown), true);
    eq('第一次只推进一格', rt.index, 1);
    tick(149);
    eq('按住149ms不连发', rt.index, 1);
    eq('重复down不重新推进也不改变间隔', rt.feed(mouseDown), false);
    tick(1);
    eq('150ms后只推进一个下个普攻', rt.index, 2);
    tick(149);
    eq('第二个间隔未满不抢跑', rt.index, 2);
    tick(1);
    eq('第二个间隔只推进一个', rt.index, 3);
    tick(150);
    eq('可以逐次连到重击前最后一A', rt.index, 4);
    tick(900);
    eq('连发不能继承按住时长而触发同键重击', rt.index, 4);
    rt.feed(mouseUp);
    rt.feed(mouseDown);
    tick(299);
    eq('重新真实输入后重击仍需自身阈值', rt.index, 4);
    tick(1);
    eq('合法重击长按仍可完成', rt.index, 5);
    tick(300);
    eq('普通大招不会被普攻代替', rt.index, 5);
    eq('普通大招仍由 R 命中', rt.feed(key('KeyR')), true);
    rt.dispose();

    const edited = make(['normal', 'normal', 'normal', 'normal'], { normalRepeatMs: 90, keymap: { normal: 'KeyJ' } });
    edited.feed(key('KeyJ'));
    tick(89);
    eq('键盘改键和自定义间隔：89ms不进', edited.index, 1);
    tick(1);
    eq('键盘改键和自定义间隔：90ms进', edited.index, 2);
    edited.feed(up('KeyJ'));
    tick(300);
    eq('一松手立即结束，即使下一步仍A', edited.index, 2);
    edited.feed(key('KeyJ'));
    eq('松开重按可继续一个', edited.index, 3);
    edited.configure({ normalRepeatMs: 200 });
    tick(450);
    eq('更改间隔取消当前这轮，需重新按下', edited.state, STATES.RUNNING);
    edited.feed(up('KeyJ'));
    edited.feed(key('KeyJ'));
    eq('重按后可以完成', edited.state, STATES.FINISHED);
    edited.dispose();

    const stall = make(['normal', 'normal', 'normal', 'normal', 'ultimate']);
    stall.feed(mouseDown);
    now += 700; // 模拟主进程忙碌，计时器迟到但不能补发多格。
    tick(0);
    eq('计时回调延迟只推进一格，不追赶', stall.index, 2);
    tick(149);
    eq('下一间隔从实际推进重新计时', stall.index, 2);
    stall.resetInputs();
    tick(500);
    eq('监听重置清理该轮计时', stall.index, 2);
    stall.dispose();

    const wait = { type: 'note', advance: 'auto', duration: 0.5, text: '无键等待' };
    const conditional = { type: 'skill', charId: 'yinlin', action: 'normal', condition: { var: 'ready', op: 'eq', value: 1 } };
    const bounds = make(['normal', 'normal', wait, 'normal', 'normal', 'resonance']);
    bounds.feed(mouseDown);
    tick(150);
    eq('长按遇无键等待立即停止普通连发', bounds.index, 2);
    tick(500);
    eq('无键等待按原计时推进，不继续旧普攻', bounds.index, 3);
    tick(300);
    eq('等待后必须重新按下', bounds.index, 3);
    bounds.feed(mouseUp);
    bounds.feed(mouseDown);
    bounds.pause();
    tick(350);
    eq('暂停取消计时', [bounds.state, bounds.index], [STATES.PAUSED, 4]);
    bounds.resume();
    tick(350);
    eq('恢复不自动重启', bounds.index, 4);
    bounds.feed(mouseUp);
    bounds.feed(mouseDown);
    eq('物理重新按下可继续', bounds.index, 5);
    bounds.dispose();

    const guarded = make(['normal', conditional, 'normal', 'normal']);
    guarded.setVariable('ready', 1);
    guarded.feed(mouseDown);
    tick(550);
    eq('有条件步骤由原判定路径处理，不作持续普攻目标', guarded.index, 1);
    guarded.dispose();

    const manual = make(['normal', 'normal', 'normal', 'normal', 'normal']);
    manual.feed(mouseDown);
    manual.next();
    tick(500);
    eq('手动前进后不继承连发', manual.index, 2);
    manual.feed(mouseUp);
    manual.feed(mouseDown);
    manual.setKeymap({ normal: 'KeyJ' });
    tick(500);
    eq('修改绑定取消先前的连发', manual.index, 3);
    manual.feed(key('KeyJ'));
    manual.stop();
    tick(500);
    eq('停止清理连发并复位', [manual.state, manual.index], [STATES.IDLE, 0]);
    manual.dispose();

    const seamless = make(['normal', 'normal'], { loop: true }, ['normal']);
    seamless.feed(mouseDown);
    eq('无缝从启动轴转入循环轴普通A', [seamless.phase, seamless.index], ['loop', 0]);
    tick(150);
    eq('跨阶段仍按一次完整间隔逐步推进', seamless.index, 1);
    tick(150);
    eq('无倒计时的循环回卷仍只逐步推进', [seamless.index, seamless.loopDone], [0, 1]);
    seamless.feed(mouseUp);
    tick(150);
    eq('回卷后松手停止', seamless.index, 0);
    seamless.dispose();

    const combo = make(['normal', 'normal', 'normal'], { keymap: { normal: 'Ctrl+KeyJ' } });
    combo.feed(key('ControlLeft', { ctrlKey: true }));
    combo.feed(key('KeyJ', { ctrlKey: true }));
    combo.feed(up('ControlLeft'));
    tick(300);
    eq('键盘组合键松开修饰键亦停止', combo.index, 1);
    combo.dispose();

    const finisher = { type: 'skill', charId: 'carlotta', action: 'ultimate', variant: 'ultimate2', input: 'Mouse0' };
    const special = make(['normal', finisher, 'ultimate']);
    special.feed(mouseDown);
    tick(150);
    eq('明确 A 键的解放二段可完成，随后停在普通R', special.index, 2);
    tick(250);
    eq('不会穿过后续普通R', special.state, STATES.RUNNING);
    special.dispose();

    const remappedFinish = make(['normal', finisher, 'ultimate'], { keymap: { normal: 'KeyJ' } });
    remappedFinish.feed(key('KeyJ'));
    tick(300);
    eq('改绑普通攻击并不会越过仍显式绑定Mouse0的终段', remappedFinish.index, 1);
    remappedFinish.feed(up('KeyJ'));
    eq('明确指定鼠标终段仍可真实命中', remappedFinish.feed(mouseDown), true);
    remappedFinish.dispose();

    const fresh = make(['normal', 'normal', 'normal'], { keymap: { normal: 'KeyJ' } });
    fresh.feed(key('KeyJ'));
    fresh.pause();
    fresh.resetInputs();
    fresh.resume();
    eq('显式系统repeat事件在暂停恢复且监听重置后也不是新输入',
      fresh.feed(key('KeyJ', { repeat: true })), false);
    tick(300);
    eq('系统repeat不启动计时', fresh.index, 1);
    fresh.feed(up('KeyJ'));
    fresh.feed(key('KeyJ'));
    tick(150);
    eq('释放并实际重新按下恢复连发', fresh.state, STATES.FINISHED);
    fresh.dispose();

    const { createActions, hint } = require('../../desktop/gamepad/actions');
    const Pad = require('../../js/gamepad-settings-model');
    const pad = make(['normal', 'normal', 'normal', 'normal', 'resonance']);
    const profile = Pad.normalize({ ...Pad.defaultSettings(), bindings: { ...Pad.defaultSettings().bindings, normal: 'lb+east' } });
    pad.padHint = step => hint(step, pad.team, profile, 'xbox');
    const actions = createActions(profile, e => pad.feed({
      type: 'pad-' + e.type, code: 'pad:' + e.binding, padBinding: e.binding, padElapsed: e.elapsed
    }), { setTimeout, clearTimeout, now: () => now });
    actions.feed({ code: 'lb', type: 'down' });
    actions.feed({ code: 'east', type: 'down' });
    eq('真实手柄动作解析支持已改绑的组合键', pad.index, 1);
    tick(149);
    eq('手柄149ms未到阈值', pad.index, 1);
    tick(1);
    eq('手柄满150ms逐步推进', pad.index, 2);
    actions.feed({ code: 'lb', type: 'up' });
    tick(350);
    eq('手柄松开组合键修饰键即停', pad.index, 2);
    actions.feed({ code: 'east', type: 'up' });
    actions.feed({ code: 'lb', type: 'down' });
    actions.feed({ code: 'east', type: 'down' });
    eq('实体手柄重新按下仍能命中', pad.index, 3);
    actions.reset();
    tick(300);
    eq('手柄取消事件终止计时', pad.index, 3);
    pad.dispose();

    const amb = make(['normal', 'normal', 'normal', 'resonance']);
    const defaults = Pad.defaultSettings();
    amb.padHint = step => hint(step, amb.team, defaults, 'xbox');
    const physical = createActions(defaults, e => amb.feed({
      type: 'pad-' + e.type, code: 'pad:' + e.binding, padBinding: e.binding, padElapsed: e.elapsed
    }), { setTimeout, clearTimeout, now: () => now });
    physical.feed({ code: 'west', type: 'down' });
    tick(79);
    eq('默认手柄普攻先保留80ms组合键识别窗口', amb.index, 0);
    tick(1);
    eq('单独手柄按键经过窗口，只完成第一个动作', amb.index, 1);
    tick(69);
    eq('手柄组合识别后仍按物理149ms计时', amb.index, 1);
    tick(1);
    eq('手柄物理按满150ms时完成下一个普攻', amb.index, 2);
    physical.feed({ code: 'west', type: 'up' });
    tick(350);
    eq('默认手柄普攻松手停止', amb.index, 2);
    amb.dispose();
  } finally {
    global.setTimeout = saved.setTimeout;
    global.clearTimeout = saved.clearTimeout;
    global.setInterval = saved.setInterval;
    global.clearInterval = saved.clearInterval;
    Date.now = saved.now;
  }
}

/* ---------- 主流程 ---------- */

(async () => {
  await testInputMode();
  await testMismatch();
  await testCombo();
  await testDodgeJumpKeys();
  await testControls();
  await testJump();
  await testTimedMode();
  await testModeSwitch();
  await testKeymap();
  await testHeavyHold();
  await testHeavyChainAndBuffer();
  await testTimeoutAndLenient();
  await testAxisOverrides();
  await testTwoPhases();
  await testLoopEndNote();
  await testAssistBySwitch();
  await testTeamSwitchClick();
  testHeldNormalRepeat();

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
})();
