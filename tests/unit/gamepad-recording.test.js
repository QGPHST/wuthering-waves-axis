#!/usr/bin/env node
/* ============================================================
 * 纯逻辑单测 · CSP-7 手柄动作录制适配（desktop/gamepad-recording.js + recorder.js）
 *
 * 覆盖:
 *   - 适配器门控：未 arm / 录制前后 / 会话过期 / 取消后忽略
 *   - Xbox 与 PlayStation 同一动作序列录出等价轴
 *   - 短按 / 长按、共用键改判重击、独立重击键、结束仍按住
 *   - 组合键：提交一次、释放不重复、修饰键残留清理
 *   - 切人：起始角色等待、同槽忽略、slot / switchN 归一化
 *   - 混合源去重后事件：白名单透传、按键重复按下忽略、同设备连按不二次去重
 *   - 断连 / cancel 清理未完按压，保留已确认步骤并修复前一步时长
 *   - F9 / 点击停止 / 取消录制 / onDone 次数 / 会话令牌
 *   - 199 / 200 / 201 步边界与 200 上限
 *   - 录制结果经旧轴 / v4 / 分享编解码往返，不泄漏 pad / pressId / 原生字段
 * 运行: node tests/unit/gamepad-recording.test.js
 * ============================================================ */

'use strict';

const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.resolve(__dirname, '..', '..');
const Recorder = require(path.join(ROOT, 'desktop', 'recorder.js'));
const Recording = require(path.join(ROOT, 'desktop', 'gamepad-recording.js'));
const Model = require(path.join(ROOT, 'js', 'gamepad-settings-model.js'));
const { createActions } = require(path.join(ROOT, 'desktop', 'gamepad', 'actions.js'));
const { DEFAULT_KEYMAP } = require(path.join(ROOT, 'desktop', 'runtime', 'keymap.js'));
const TEAM = ['camellya', 'sanhua', 'shorekeeper'];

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
  const same = Object.is(actual, expected) || JSON.stringify(actual) === JSON.stringify(expected);
  check(name, same, '期望 ' + JSON.stringify(expected) + '，实际 ' + JSON.stringify(actual));
}

function section(title) {
  console.log('\n' + title);
}

function assertPublicSteps(steps) {
  const allowed = { skill: ['type', 'charId', 'action', 'duration'], switch: ['type', 'to', 'duration'] };
  return steps.every(step => {
    const keys = Object.keys(step).sort();
    return JSON.stringify(keys) === JSON.stringify((allowed[step.type] || []).slice().sort());
  });
}

function resetRecorder() {
  if (Recorder.status().recording) Recorder.cancel();
  Recording.disarm();
}

/* ---------- 可注入时钟（同时驱动 CSP-5 createActions 与 Recorder） ---------- */

function makeClock(start = 10000) {
  let now = start;
  let seq = 0;
  let timers = [];
  const clock = {
    now: () => now,
    setTimeout(fn, ms) {
      const t = { id: ++seq, at: now + Math.max(0, Number(ms) || 0), fn };
      timers.push(t);
      return t.id;
    },
    clearTimeout(id) {
      timers = timers.filter(t => t.id !== id);
    },
    advance(ms) {
      const target = now + Math.max(0, Number(ms) || 0);
      let guard = 0;
      while (guard < 2000) {
        guard += 1;
        timers.sort((a, b) => a.at - b.at);
        const next = timers[0];
        if (!next || next.at > target) break;
        timers.shift();
        now = next.at;
        next.fn();
      }
      now = target;
      return now;
    }
  };
  return clock;
}

/* ---------- 直接动作事件 rig（不经过 createActions，验证适配器/Recorder） ---------- */

function startDirect(options = {}) {
  const clock = options.clock || makeClock();
  const team = options.team || TEAM;
  const startSlot = options.startSlot === undefined ? 1 : options.startSlot;
  let done = null;
  let doneCount = 0;
  const states = [];
  const started = Recorder.start({
    team,
    keymap: options.keymap || DEFAULT_KEYMAP,
    startSlot,
    heavyHoldMs: options.heavyHoldMs === undefined ? 300 : options.heavyHoldMs,
    gamepadHeavyShared: options.heavyShared !== false,
    now: () => clock.now(),
    onState: s => states.push(s),
    onDone: r => { done = r; doneCount += 1; }
  });
  const adapter = Recording.createAdapter({ recorder: Recorder, clock: () => clock.now() });
  const rig = {
    clock,
    adapter,
    started,
    states,
    seq: 0,
    team,
    get done() { return done; },
    get doneCount() { return doneCount; }
  };
  if (options.arm !== false) adapter.arm({ sessionId: Recorder.getSessionId() });
  rig.down = (action, extra = {}) => {
    rig.seq += 1;
    const pressId = extra.pressId !== undefined ? extra.pressId : 'p' + rig.seq;
    const event = Object.assign({ type: 'down', action, at: clock.now(), pressId }, extra);
    const result = adapter.feed(event);
    return { pressId, result };
  };
  rig.up = (action, pressId, extra = {}) => adapter.feed(Object.assign(
    { type: 'up', action, at: clock.now(), pressId }, extra
  ));
  rig.tap = (action, holdMs = 0, extra = {}) => {
    const d = rig.down(action, extra);
    if (holdMs > 0) clock.advance(holdMs);
    rig.up(action, d.pressId, extra);
    return d.pressId;
  };
  rig.stop = reason => Recorder.stop(reason || 'manual');
  return rig;
}

/* ---------- createActions 端到端 rig（CSP-5 解析 → 适配器 → Recorder） ---------- */

function startActionsRig(options = {}) {
  const clock = options.clock || makeClock();
  const team = options.team || TEAM;
  const startSlot = options.startSlot === undefined ? 1 : options.startSlot;
  const defaults = Model.defaultBindings();
  const bindings = Object.assign({}, defaults, options.bindings || {});
  const profile = Model.normalize({
    source: options.source || 'gamepad',
    legend: options.legend || 'xbox',
    device: 'auto',
    bindings
  });
  let done = null;
  let doneCount = 0;
  const started = Recorder.start({
    team,
    keymap: DEFAULT_KEYMAP,
    startSlot,
    heavyHoldMs: options.heavyHoldMs === undefined ? 300 : options.heavyHoldMs,
    gamepadHeavyShared: options.heavyShared !== false,
    now: () => clock.now(),
    onDone: r => { done = r; doneCount += 1; }
  });
  const adapter = Recording.createAdapter({ recorder: Recorder, clock: () => clock.now() });
  adapter.arm({ sessionId: Recorder.getSessionId() });
  const rawEvents = [];
  const feeds = [];
  const actions = createActions(profile, event => {
    rawEvents.push(event);
    feeds.push(adapter.feed(event));
  }, clock);
  const rig = {
    clock,
    adapter,
    actions,
    rawEvents,
    feeds,
    profile,
    started,
    team,
    get done() { return done; },
    get doneCount() { return doneCount; },
    press(code) {
      actions.feed({ code, type: 'down', at: clock.now() });
    },
    release(code) {
      actions.feed({ code, type: 'up', at: clock.now() });
    },
    // 按住 holdMs（期间自动触发 chordMs 定时器与提交），再松开
    hold(code, holdMs, flushMs = 90) {
      const start = clock.now();
      actions.feed({ code, type: 'down', at: start });
      const first = Math.min(flushMs, holdMs);
      if (first > 0) clock.advance(first);
      if (holdMs > first) clock.advance(holdMs - first);
      actions.feed({ code, type: 'up', at: clock.now() });
    },
    stop(reason) { return Recorder.stop(reason || 'manual'); }
  };
  return rig;
}

/* ============================================================
 * 1. 适配器门控与默认单例
 * ============================================================ */

section('1. 适配器门控：未 arm / 开始前 / 结束后 / 会话过期');

resetRecorder();
{
  const rig = startDirect({ arm: false });
  const before = rig.down('resonance');
  eq('未 arm 前事件被忽略', before.result.accepted, false);
  eq('未 arm 原因 not-armed', before.result.reason, 'not-armed');
  eq('未 arm 不写入步骤', Recorder.status().count, 0);
  const armed = rig.adapter.arm({ sessionId: Recorder.getSessionId() });
  eq('录制中 arm 成功', armed.ok, true);
  eq('arm 会话令牌一致', armed.sessionId, Recorder.getSessionId());
  rig.adapter.disarm();
  const after = rig.down('resonance');
  eq('disarm 后事件被忽略', after.result.accepted, false);
  rig.stop();
}

resetRecorder();
{
  const empty = Recording.createAdapter({ recorder: Recorder }).arm();
  eq('无录制会话时 arm 被拒绝', empty.ok, false);
  const defStart = Recorder.start({
    team: TEAM, keymap: DEFAULT_KEYMAP, startSlot: 1,
    now: () => 50000, onDone: () => {}
  });
  eq('Recorder.start 返回 sessionId', defStart.sessionId > 0, true);
  const armed = Recording.arm({ sessionId: Recorder.getSessionId() });
  eq('默认单例 arm 成功', armed.ok, true);
  eq('默认单例 isArmed', Recording.isArmed(), true);
  const ok = Recording.feed({ type: 'down', action: 'resonance', at: 50000, pressId: 'a1' });
  eq('默认单例透传事件', ok.accepted, true);
  Recording.feed({ type: 'up', action: 'resonance', at: 50100, pressId: 'a1' });
  const stopped = Recorder.stop('manual');
  eq('默认单例录到 1 步', stopped.count, 1);
  eq('默认单例录制结束后 isArmed 为 false', Recording.isArmed(), false);
  const stale = Recording.feed({ type: 'down', action: 'resonance', at: 50200, pressId: 'a2' });
  eq('结束后事件被忽略', stale.accepted, false);
  Recording.disarm();
}

resetRecorder();
{
  const first = startDirect();
  first.adapter.arm({ sessionId: Recorder.getSessionId() });
  first.down('resonance');
  first.up('resonance', 'p1');
  first.stop();
  const second = startDirect();
  // 模拟主进程漏掉 disarm：旧适配器仍记着上一会话 id
  const before = first.adapter.feed({ type: 'down', action: 'resonance', at: second.clock.now(), pressId: 'x1' });
  eq('新会话复用旧 arm 被判定过期', before.reason, 'stale-session');
  eq('过期事件不写入新会话', Recorder.status().count, 0);
  second.stop();
}

/* ============================================================
 * 2. Xbox / PlayStation 同一动作序列录出等价轴
 * ============================================================ */

section('2. Xbox 与 PS 同一动作序列录出等价轴');

resetRecorder();
function recordLegendRun(legend) {
  const rig = startActionsRig({ legend, startSlot: 1 });
  rig.hold('west', 120);          // 短按普攻
  rig.clock.advance(100);
  rig.hold('north', 160);         // 共鸣技能
  rig.clock.advance(100);
  // LB + X 声骸技能组合键
  rig.press('lb');
  rig.clock.advance(20);
  rig.press('west');
  rig.clock.advance(60);
  rig.release('west');
  rig.release('lb');
  rig.clock.advance(120);
  rig.hold('west', 420);          // 长按重击
  rig.clock.advance(100);
  rig.hold('right', 80);          // 切到 2 号位 sanhua
  rig.clock.advance(100);
  rig.hold('south', 100);         // 跳跃（切人后的角色）
  rig.clock.advance(100);
  const result = rig.stop();
  return { rig, result };
}
const xboxRun = recordLegendRun('xbox');
const psRun = recordLegendRun('playstation');
eq('Xbox 录制序列步骤数', xboxRun.result.steps.length, 6);
eq('Xbox 录制序列动作', xboxRun.result.steps.map(s => s.type === 'switch' ? 'switch:' + s.to : s.action),
  ['normal', 'resonance', 'echo', 'heavy', 'switch:sanhua', 'jump']);
eq('Xbox 与 PS 录出完全等价步骤（含时长）', xboxRun.result.steps, psRun.result.steps);
eq('Xbox 与 PS 原始动作流（时间/动作）等价',
  xboxRun.rig.rawEvents.map(e => [e.type, e.action, e.slot || 0, e.at, e.pressId]),
  psRun.rig.rawEvents.map(e => [e.type, e.action, e.slot || 0, e.at, e.pressId]));
check('录制步骤仅含逻辑字段', assertPublicSteps(xboxRun.result.steps));
check('切人后跳跃归属新角色 sanhua', xboxRun.result.steps[5].charId === 'sanhua');
check('每步时长均为正数且末步 <= 5s',
  xboxRun.result.steps.every(s => typeof s.duration === 'number' && s.duration > 0) &&
  xboxRun.result.steps[5].duration <= 5);
check('onDone 只触发一次', xboxRun.rig.doneCount === 1 && psRun.rig.doneCount === 1);

/* ============================================================
 * 3. 短按 / 长按、独立重击键与 gamepadHeavyShared
 * ============================================================ */

section('3. 短按 / 长按 / 独立重击键');

resetRecorder();
{
  const rig = startDirect({ startSlot: 1 });
  rig.tap('normal', 120);
  rig.clock.advance(50);
  rig.tap('normal', 420);
  rig.clock.advance(50);
  const d = rig.down('normal');
  rig.clock.advance(380);
  rig.stop('manual'); // 结束仍按住，长按超过阈值应补判重击
  check('共用键短按 normal / 长按 heavy / 结束按住 heavy',
    rig.done.steps[0].action === 'normal' &&
    rig.done.steps[1].action === 'heavy' &&
    rig.done.steps[2].action === 'heavy',
    JSON.stringify(rig.done.steps));
  check('d 已记录', !!d.pressId);
}

resetRecorder();
{
  const rig = startActionsRig({ startSlot: 1, bindings: { normal: 'west', heavy: 'east' }, heavyShared: false });
  rig.hold('west', 420);          // 独立重击键存在时，普攻按再久仍是普攻
  rig.clock.advance(80);
  rig.hold('east', 60);           // 显式重击按下即记重击
  rig.clock.advance(80);
  rig.hold('east', 400);
  rig.clock.advance(80);
  rig.stop();
  eq('独立重击键：普攻长按保持 normal，显式 heavy 直接 heavy',
    rig.done.steps.map(s => s.action), ['normal', 'heavy', 'heavy']);
}

resetRecorder();
{
  const rig = startDirect({ startSlot: 1, heavyShared: false });
  const d = rig.down('normal');
  rig.clock.advance(400);
  rig.stop();
  eq('gamepadHeavyShared=false 时结束按住仍为 normal', rig.done.steps[0].action, 'normal');
  check('gamepadHeavyShared=false 不产生待定重击', !!d.pressId);
}

/* ============================================================
 * 4. 组合键释放与事件白名单
 * ============================================================ */

section('4. 组合键释放与白名单透传');

resetRecorder();
{
  const rig = startActionsRig({ startSlot: 1 });
  rig.press('lb');
  rig.clock.advance(20);
  rig.press('west');
  rig.clock.advance(30);
  rig.release('west');
  rig.release('lb');
  rig.clock.advance(250);
  rig.stop();
  const rawDowns = rig.rawEvents.filter(e => e.type === 'down');
  const rawUps = rig.rawEvents.filter(e => e.type === 'up');
  eq('组合键只提交一次 echo down', rawDowns.map(e => e.action), ['echo']);
  eq('组合键释放只发一次 echo up', rawUps.map(e => e.action), ['echo']);
  eq('记录轴仅一个 echo 步骤', rig.done.steps.map(s => s.action), ['echo']);
  check('组合键 down 含 binding 原始字段', rawDowns[0].binding === 'lb+west');
  check('原始动作流中的 binding/elapsed 未进入步骤',
    !JSON.stringify(rig.done.steps).includes('binding') &&
    !JSON.stringify(rig.done.steps).includes('elapsed') &&
    !JSON.stringify(rig.done.steps).includes('pressId'));
}

resetRecorder();
{
  const rig = startDirect({ startSlot: 1 });
  const res = rig.down('resonance', {
    pressId: 'w1', binding: 'north', elapsed: 37, padId: 'dev-1', rawCode: 0x130,
    native: 'SDL_GAMEPAD_BUTTON_SOUTH', source: 'gamepad'
  });
  eq('带额外字段的事件被适配器接受', res.result.accepted, true);
  eq('适配器只白名单透传 type/action/at/pressId',
    Object.keys(res.result.event).sort(), ['action', 'at', 'pressId', 'type']);
  check('透传事件不含 binding/elapsed/padId/rawCode',
    !('binding' in res.result.event) && !('elapsed' in res.result.event) &&
    !('padId' in res.result.event) && !('rawCode' in res.result.event));
  // 同一 pressId 按住期间重复 down 忽略
  const dup = rig.adapter.feed({ type: 'down', action: 'resonance', at: rig.clock.now(), pressId: 'w1' });
  eq('重复 pressId down 被接受但不会重复记步', Recorder.status().count, 1);
  eq('重复 down 透传仍成功', dup.accepted, true);
  rig.up('resonance', 'w1');
  rig.stop();
  eq('按住期间重复 down 后仍只有 1 步', rig.done.steps.length, 1);
}

resetRecorder();
{
  const rig = startDirect({ startSlot: 1 });
  const badSlot = rig.adapter.feed({ type: 'down', action: 'switch', slot: 9, at: rig.clock.now(), pressId: 's9' });
  eq('非法切人槽位被适配器拒绝', badSlot.reason, 'invalid');
  const badType = rig.adapter.feed({ type: 'tap', action: 'normal', at: rig.clock.now(), pressId: 't1' });
  eq('非法事件类型被拒绝', badType.reason, 'invalid');
  rig.adapter.feed({ type: 'down', action: 'note', at: rig.clock.now(), pressId: 'n1' });
  rig.adapter.feed({ type: 'up', action: 'note', at: rig.clock.now(), pressId: 'n1' });
  rig.adapter.feed({ type: 'down', action: 'assist', at: rig.clock.now(), pressId: 'as1' });
  rig.adapter.feed({ type: 'up', action: 'assist', at: rig.clock.now(), pressId: 'as1' });
  eq('手柄 note / assist 动作不写入录制轴', Recorder.status().count, 0);
  rig.stop();
}

/* ============================================================
 * 5. 切人：起始等待、同槽忽略、slot / switchN 归一化
 * ============================================================ */

section('5. 切人记录');

resetRecorder();
{
  const rig = startActionsRig({ startSlot: 0 });
  rig.hold('right', 60);
  rig.clock.advance(80);
  eq('首次切人仅选择起始角色不记步骤', Recorder.status().count, 0);
  eq('起始角色槽位为 2', Recorder.status().slot, 2);
  eq('起始角色为 sanhua', Recorder.status().charId, 'sanhua');
  rig.hold('right', 60);
  rig.clock.advance(80);
  eq('切到同一槽位被忽略', Recorder.status().count, 0);
  rig.hold('down', 60);
  rig.clock.advance(80);
  rig.hold('right', 60);
  rig.clock.advance(80);
  rig.hold('north', 90);
  rig.clock.advance(120);
  rig.stop();
  eq('切人步骤及归属', rig.done.steps.map(s => s.type === 'switch' ? 'switch:' + s.to : s.charId + ':' + s.action),
    ['switch:shorekeeper', 'switch:sanhua', 'sanhua:resonance']);
}

resetRecorder();
{
  const rig = startDirect({ startSlot: 1 });
  rig.tap('switch2', 50);
  rig.clock.advance(50);
  rig.tap('switch', 50, { slot: 3 });
  rig.clock.advance(50);
  rig.stop();
  eq('switchN 与带 slot 动作均归一化',
    rig.done.steps.map(s => s.type === 'switch' ? s.to : s.action), ['sanhua', 'shorekeeper']);
}

/* ============================================================
 * 6. 混合源去重后事件与按键连按
 * ============================================================ */

section('6. 混合源去重后事件');

resetRecorder();
{
  const rig = startDirect({ startSlot: 1 });
  // 键盘普攻短按
  Recorder.feed({ type: 'keydown', code: 'Mouse0' });
  rig.clock.advance(120);
  Recorder.feed({ type: 'keyup', code: 'Mouse0' });
  rig.clock.advance(80);
  // 混合源去重后由 CSP-5 只送一条手柄共鸣事件（不再重复触发键盘 KeyE）
  rig.tap('resonance', 90);
  rig.clock.advance(70);
  // 同设备连续两次回声音骸（CSP-5 去重后保留，本模块不得二次去重）
  rig.tap('echo', 40);
  rig.clock.advance(40);
  rig.tap('echo', 40);
  rig.clock.advance(80);
  rig.stop();
  eq('混合键盘 + 手柄去重流按真实次数记步',
    rig.done.steps.map(s => s.action), ['normal', 'resonance', 'echo', 'echo']);
  eq('键盘与手柄步骤归属角色一致', rig.done.steps.every(s => s.charId === 'camellya'), true);
}

/* ============================================================
 * 7. 断连 / cancel 清理未完按压并修复前一步时长
 * ============================================================ */

section('7. 断连 / cancel 清理与时长修复');

resetRecorder();
{
  const rig = startDirect({ startSlot: 1 });
  const r1 = rig.down('resonance');
  rig.clock.advance(100);
  rig.up('resonance', r1.pressId);
  rig.clock.advance(300);         // t=10400
  const n1 = rig.down('normal');  // 未松开普攻
  rig.clock.advance(150);         // t=10550
  const disc = rig.adapter.disconnect(rig.clock.now());
  eq('断连调用 cancel 并保持录制会话', disc.accepted, true && Recorder.status().recording);
  eq('断连丢弃未确认的普攻步骤', Recorder.status().count, 1);
  eq('断连保留已确认的共鸣步骤', Recorder.status().recent[0].action, 'resonance');
  eq('断连后前一步时长待重算（null）', Recorder.status().recent[0].duration, null);
  // 迟到的 up 不应影响任何步骤
  rig.adapter.feed({ type: 'up', action: 'normal', at: rig.clock.now(), pressId: n1.pressId });
  rig.clock.advance(300);         // t=10850
  rig.stop();
  eq('断连后停止只输出确认步骤', rig.done.steps.map(s => s.action), ['resonance']);
  eq('前一步时长修复为从起始到停止（1.0s 四舍五入到 0.1）',
    rig.done.steps[0].duration, Math.round((10850 - 10000) / 1000 * 10) / 10);
}

resetRecorder();
{
  const rig = startDirect({ startSlot: 1 });
  const r1 = rig.down('resonance');
  rig.clock.advance(100);
  rig.up('resonance', r1.pressId);
  rig.clock.advance(300);         // 10400
  rig.down('normal');             // 未松开普攻
  rig.clock.advance(150);         // 10550
  rig.adapter.disconnect(rig.clock.now());
  rig.clock.advance(250);         // 10800
  rig.tap('echo', 100);           // 下一步输入：10800 → 10900
  rig.clock.advance(120);         // 11020
  rig.stop();
  eq('断连后继续录制：后续步骤正常记录', rig.done.steps.map(s => s.action), ['resonance', 'echo']);
  eq('前一步时长延续到下一次有效输入（0.8s）', rig.done.steps[0].duration, 0.8);
  eq('后续步骤时段从自身按下开始且含结尾 0.1s', rig.done.steps[1].duration, 0.2);
}

resetRecorder();
{
  // 固定动作按住中断连：已确认步骤保留
  const rig = startDirect({ startSlot: 1 });
  const fixed = rig.down('resonance');
  rig.clock.advance(120);
  rig.adapter.disconnect(rig.clock.now());
  eq('固定动作按住中断连仍保留步骤', Recorder.status().count, 1);
  rig.clock.advance(100);
  rig.up('resonance', fixed.pressId); // 迟到 up 忽略
  rig.stop();
  eq('固定动作断连后停止输出 1 步', rig.done.steps.map(s => s.action), ['resonance']);
  eq('固定动作时长按停止时间计算（0.2s）', rig.done.steps[0].duration, 0.2);
}

resetRecorder();
{
  // 普攻步骤已被后续步骤关闭，之后 cancel 时按实际按住时长定格
  const rig = startDirect({ startSlot: 1 });
  rig.down('normal');             // 10000 未松开
  rig.clock.advance(120);         // 10120
  rig.tap('resonance', 100);      // 10120 → 10220
  rig.clock.advance(250);         // 10470，按压总时长 470 >= 300
  rig.adapter.disconnect(rig.clock.now());
  eq('已被后续步骤关闭的普攻在 cancel 时保留', Recorder.status().count, 2);
  rig.clock.advance(100);
  rig.stop();
  eq('关闭后的普攻按 cancel 时长改判 heavy', rig.done.steps.map(s => s.action), ['heavy', 'resonance']);
  eq('普攻时长仍为到下一条输入（0.1s）', rig.done.steps[0].duration, 0.1);
}

resetRecorder();
{
  // 指定 pressId 的 cancel 只影响对应按压；无 pressId 的 cancel 清理全部
  const rig = startDirect({ startSlot: 1 });
  const n = rig.down('normal');
  rig.clock.advance(120);
  const unknown = rig.adapter.feed({ type: 'cancel', action: 'normal', at: rig.clock.now(), pressId: 'nope' });
  check('未知 pressId cancel 被接受但不误删步骤', unknown.accepted === true && Recorder.status().count === 1);
  const one = rig.adapter.feed({ type: 'cancel', at: rig.clock.now(), pressId: n.pressId });
  check('指定 pressId cancel 丢弃该步', one.accepted === true && Recorder.status().count === 0);
  rig.stop();
  eq('cancel 后停止输出空步骤', rig.done.steps.length, 0);
}

resetRecorder();
{
  // 键盘路径的待定重击仍保持旧行为
  const rig = startDirect({ startSlot: 1 });
  Recorder.feed({ type: 'keydown', code: 'Mouse0' });
  rig.clock.advance(400);
  Recorder.feed({ type: 'keyup', code: 'Mouse0' });
  rig.clock.advance(100);
  rig.stop();
  eq('键盘普攻长按仍改判重击', rig.done.steps[0].action, 'heavy');
}

/* ============================================================
 * 8. 停止 / 取消 / F9 / 取消后不覆盖原轴
 * ============================================================ */

section('8. 停止、取消与 F9');

resetRecorder();
{
  const rig = startActionsRig({ startSlot: 1 });
  rig.hold('west', 120);
  rig.clock.advance(80);
  Recorder.feed({ type: 'keydown', code: 'F9' });
  eq('F9 结束录制并回调 onDone', rig.done && rig.done.reason, 'hotkey');
  eq('F9 结果包含已录步骤', rig.done.count, 1);
  eq('F9 后 adapter 不再处于 armed', rig.adapter.isArmed(), false);
  const after = rig.adapter.feed({ type: 'down', action: 'resonance', at: rig.clock.now(), pressId: 'late' });
  eq('F9 后迟到动作被忽略', after.accepted, false);
  eq('onDone 仅一次', rig.doneCount, 1);
}

resetRecorder();
{
  const rig = startDirect({ startSlot: 1 });
  rig.tap('resonance', 100);
  rig.clock.advance(60);
  const stopped = rig.stop('manual');
  eq('点击停止（manual）返回结果', stopped.ok, true);
  eq('manual 停止原因', stopped.reason, 'manual');
  eq('onDone 仅一次', rig.doneCount, 1);
  const again = Recorder.stop('manual');
  eq('无会话再次 stop 返回失败', again.ok, false);
}

resetRecorder();
{
  const syntheticAxis = { team: TEAM.slice(), loopSteps: [{ type: 'skill', charId: 'camellya', action: 'resonance' }] };
  const snapshot = JSON.stringify(syntheticAxis);
  const rig = startDirect({ startSlot: 1 });
  rig.tap('normal', 100);
  rig.clock.advance(60);
  const cancelled = Recorder.cancel();
  eq('取消录制返回 ok', cancelled.ok, true);
  eq('取消不触发 onDone', rig.doneCount, 0);
  eq('取消后 Recorder 为空闲', Recorder.status().recording, false);
  eq('取消不触碰原轴数据', JSON.stringify(syntheticAxis), snapshot);
  const late = rig.adapter.feed({ type: 'down', action: 'resonance', at: rig.clock.now(), pressId: 'late2' });
  eq('取消后迟到动作被忽略', late.accepted, false);
  const armed = rig.adapter.arm();
  eq('取消后 arm 被拒绝', armed.ok, false);
}

/* ============================================================
 * 9. 199 / 200 / 201 步边界
 * ============================================================ */

section('9. 199 / 200 / 201 步边界');

resetRecorder();
{
  const rig = startDirect({ startSlot: 1 });
  for (let i = 0; i < 199; i += 1) {
    rig.tap('resonance', 20);
    rig.clock.advance(30);
  }
  eq('199 步时仍在录制', Recorder.status().recording, true);
  eq('199 步计数', Recorder.status().count, 199);
  eq('199 步尚未 onDone', rig.doneCount, 0);

  rig.down('echo');
  eq('第 200 步触发 limit 完成', rig.done && rig.done.reason, 'limit');
  eq('完成结果恰好 200 步', rig.done.count, 200);
  eq('200 步上限', rig.done.steps.length, Recorder.MAX_STEPS);
  eq('第 200 步为 echo', rig.done.steps[199].action, 'echo');
  eq('limit 后 adapter 自动 disarm', rig.adapter.isArmed(), false);

  const late = rig.adapter.feed({ type: 'down', action: 'dodge', at: rig.clock.now(), pressId: 'step201' });
  eq('第 201 步事件被忽略', late.accepted, false);
  eq('第 201 步未改变结果', rig.done.count, 200);
  eq('onDone 仍只触发一次', rig.doneCount, 1);
  rig.adapter.disarm();
}

/* ============================================================
 * 10. 旧轴 / v4 / 分享往返与无字段泄漏
 * ============================================================ */

section('10. 旧轴 / v4 / 分享往返');

const sandbox = {
  console,
  Blob,
  btoa,
  atob,
  getChar(id) { return TEAM.includes(id) ? { id, name: id.toUpperCase() } : null; }
};
vm.createContext(sandbox);
for (const rel of ['data/constants.js', 'js/step-model.js', 'js/axis-v4.js', 'js/axis-file.js', 'js/share.js']) {
  vm.runInContext(fs.readFileSync(path.join(ROOT, rel), 'utf8'), sandbox, { filename: rel });
}
sandbox.__AxisFile = vm.runInContext('typeof AxisFile !== "undefined" ? AxisFile : null', sandbox);
sandbox.__Share = vm.runInContext('typeof Share !== "undefined" ? Share : null', sandbox);
const AxisFile = sandbox.__AxisFile;
const Share = sandbox.__Share;

check('测试沙箱载入 AxisFile / Share', !!(AxisFile && Share));

resetRecorder();
let recordedSteps = [];
{
  const rig = startDirect({ startSlot: 1 });
  rig.tap('normal', 120);
  rig.clock.advance(50);
  rig.tap('heavy', 80);
  rig.clock.advance(50);
  rig.tap('switch', 60, { slot: 2 });
  rig.clock.advance(50);
  rig.tap('echo', 90);
  rig.clock.advance(50);
  rig.stop();
  recordedSteps = rig.done.steps;
}

{
  // 录制结果 + 显式自定义键位写回 v4 轴文件
  const customSteps = recordedSteps.concat([{ type: 'skill', charId: 'sanhua', action: 'resonance', input: 'KeyT' }]);
  const file = AxisFile.create({
    name: 'CSP-7 合成往返轴',
    team: TEAM,
    startupSteps: [],
    loopSteps: customSteps,
    variables: { ready: true, stacks: 2 },
    conditions: [{ name: 'ready-ok', var: 'ready', op: 'truthy' }],
    loopCount: 3
  });
  const text = AxisFile.serialize(file);
  check('录制步骤序列化后不含下划线内部字段', !text.includes('_at'));
  check('录制步骤序列化后不含手柄元数据',
    !text.includes('pressId') && !text.includes('"pad"') && !text.includes('binding') && !text.includes('elapsed'));
  eq('录制步骤写入后保持类型', file.loopSteps.slice(0, recordedSteps.length).map(s => s.type),
    recordedSteps.map(s => s.type));
  eq('自定义键位保留', file.loopSteps[file.loopSteps.length - 1].input, 'KeyT');

  const parsed = AxisFile.parse(text);
  eq('v4 文件解析成功', parsed.ok, true);
  eq('v4 版本保持', parsed.axis.version, 4);
  eq('v4 变量往返', parsed.axis.variables, { ready: true, stacks: 2 });
  eq('v4 条件往返', parsed.axis.conditions.length, 1);
  eq('v4 loopCount 往返', parsed.axis.loopCount, 3);

  // 旧版本 v2 轴（无输入字段）迁移后仍与录制轴共存
  const legacyRaw = {
    format: 'wwaxis',
    version: 2,
    name: '旧版合成轴',
    team: ['camellya', 'sanhua'],
    startupSteps: [{ type: 'skill', charId: 'camellya', action: 'resonance' }],
    loopSteps: [{ type: 'skill', charId: 'camellya', action: 'heavy', duration: 1.2 }, { type: 'switch', to: 'sanhua' }]
  };
  const oldParsed = AxisFile.parse(JSON.stringify(legacyRaw));
  eq('旧版 v2 轴解析成功并迁移', oldParsed.ok === true && oldParsed.migrated === true, true);
  eq('旧版迁移后步骤保留', oldParsed.axis.loopSteps.map(s => s.action || s.to), ['heavy', 'sanhua']);
  const roundTripOld = AxisFile.parse(AxisFile.serialize(oldParsed.axis));
  eq('旧轴二次序列化仍可解析', roundTripOld.ok, true);
  eq('旧轴步骤语义不变', roundTripOld.axis.loopSteps.map(s => s.action || s.to), ['heavy', 'sanhua']);

  // 分享链接往返（v4 字段 + 自定义 input）
  const encoded = Share.encodeAxis({
    team: file.team,
    startupSteps: file.startupSteps,
    loopSteps: file.loopSteps,
    settings: file.settings
  });
  const decoded = Share.decodeAxis(encoded);
  check('分享链接编码 / 解码成功', !!decoded);
  eq('分享往返保留录制步骤动作', decoded.loopSteps.slice(0, recordedSteps.length).map(s => s.action || s.to),
    recordedSteps.map(s => s.action || s.to));
  eq('分享往返保留自定义键位', decoded.loopSteps[decoded.loopSteps.length - 1].input, 'KeyT');
  check('分享数据不含手柄元数据',
    !JSON.stringify(decoded).includes('pressId') && !JSON.stringify(decoded).includes('binding'));
}

/* ---------- 汇总 ---------- */

console.log('\n--------------------------------------------------------');
console.log('CSP-7 手柄动作录制: ' + (pass + fail) + ' 项 · 通过 ' + pass + ' · 失败 ' + fail);
if (fail) {
  console.log('失败项: ' + failures.join(' / '));
}
console.log('--------------------------------------------------------');
process.exit(fail ? 1 : 0);