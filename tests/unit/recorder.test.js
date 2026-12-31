#!/usr/bin/env node
/* ============================================================
 * 纯逻辑单测 · 操作录制状态机（desktop/recorder.js）
 *
 * 覆盖「悬浮窗记录玩家操作并生成轴」的核心规则:
 *   起始角色选择 / 切人链 / 长按重击 / 自定义键位 / 时长 / 上限
 *
 * 运行: node tests/unit/recorder.test.js
 * ============================================================ */

'use strict';

const path = require('path');

const Recorder = require(path.resolve(__dirname, '..', '..', 'desktop', 'recorder.js'));
const { DEFAULT_KEYMAP } = require(path.resolve(__dirname, '..', '..', 'desktop', 'runtime', 'keymap.js'));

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

/* ---------- 测试辅助 ---------- */

let clock = 1000;
const now = () => clock;

let doneResult = null;
let stateLog = [];

function reset() {
  Recorder.cancel();
  clock = 1000;
  doneResult = null;
  stateLog = [];
}

function begin(options) {
  reset();
  return Recorder.start(Object.assign({
    team: ['char_a', 'char_b', 'char_c'],
    keymap: DEFAULT_KEYMAP,
    now,
    onDone: result => { doneResult = result; },
    onState: state => { stateLog.push(state); }
  }, options || {}));
}

const down = code => Recorder.feed({ type: 'keydown', code });
const up = code => Recorder.feed({ type: 'keyup', code });

/* ---------- 启动参数 ---------- */

section('启动参数');

eq('空队伍拒绝启动', Recorder.start({ team: [], now }).ok, false);
eq('空队伍错误信息', Recorder.start({ team: [null, null, null], now }).error, '当前队伍是空的，请先选择角色');

begin({ team: ['char_a', null, null], startSlot: 2 });
eq('起始号位没有角色时拒绝', Recorder.status().recording, false);

reset();
check('合法队伍可以启动', Recorder.start({ team: ['char_a', 'char_b', 'char_c'], now }).ok === true);

reset();
check('重复启动会被拒绝', (() => {
  Recorder.start({ team: ['char_a', 'char_b', 'char_c'], now });
  return Recorder.start({ team: ['char_a', 'char_b', 'char_c'], now }).ok === false;
})());

/* ---------- 起始角色 ---------- */

section('起始角色');

begin();
const initial = Recorder.status();
check('初始状态为记录中', initial.recording === true);
eq('默认从第一个有效号位开始', initial.slot, 1);
eq('默认起始角色正确', initial.charId, 'char_a');
eq('默认模式提示为空', initial.hint, '');
clock = 1500;
down('KeyE');
up('KeyE');
eq('默认有效号位下技能直接可记录', Recorder.status().count, 1);

begin({ team: [null, 'char_b', 'char_c'] });
eq('1 号位为空时默认 2 号位', Recorder.status().slot, 2);
eq('默认 2 号位角色正确', Recorder.status().charId, 'char_b');

begin({ team: [null, null, 'char_c'] });
eq('仅 3 号位有角色时默认 3 号位', Recorder.status().slot, 3);
eq('默认 3 号位角色正确', Recorder.status().charId, 'char_c');

begin({ startSlot: 0 });
const waiting = Recorder.status();
eq('显式等待首次切人时未选角色', waiting.slot, 0);
eq('等待首次切人提示语义明确', waiting.hint, '请先按 1 / 2 / 3 选择起始角色，选择前的技能操作不会写入轴');
clock = 1500;
down('KeyE');
up('KeyE');
eq('未选角色时技能被忽略', Recorder.status().count, 0);
check('未选角色时保留提示', Recorder.status().hint.includes('1 / 2 / 3'));
eq('未选角色技能计入诊断', Recorder.status().diagnostics.ignoredNoSlot, 1);

clock = 2000;
down('Digit3');
const picked = Recorder.status();
eq('首次切人键选中 3 号位', picked.slot, 3);
eq('选中起始角色不记步骤', picked.count, 0);
eq('当前角色为 3 号位成员', picked.charId, 'char_c');

clock = 2500;
down('KeyE');
const firstSkill = Recorder.status();
eq('选人后技能归到起始角色', firstSkill.count, 1);
eq('技能角色正确', firstSkill.recent[0].charId, 'char_c');
eq('技能动作正确', firstSkill.recent[0].action, 'resonance');

begin({ startSlot: 2 });
eq('显式起始号位立即生效', Recorder.status().slot, 2);
eq('显式起始号位角色正确', Recorder.status().charId, 'char_b');

eq('resolveStartSlot 默认首个有效号位', Recorder.resolveStartSlot(['a', null, 'c']), 1);
eq('resolveStartSlot 跳过空号位', Recorder.resolveStartSlot([null, 'b', 'c']), 2);
eq('resolveStartSlot 保留显式 0', Recorder.resolveStartSlot(['a'], 0), 0);

/* ---------- 切人链 ---------- */

section('切人链');

begin({ startSlot: 3 });
clock = 2000;
down('KeyE');
clock = 3500;
down('Digit2');
const chain = Recorder.status();
eq('切人记录为一条 switch', chain.count, 2);
eq('切人目标正确', chain.recent[1].to, 'char_b');
eq('切人步骤未结束时不计时长', chain.recent[1].duration, null);
eq('前一步技能时长按到切人时刻', chain.recent[0].duration, 1.5);
eq('切人后当前角色更新', chain.charId, 'char_b');

clock = 4000;
down('KeyQ');
eq('切人步骤按到下一次输入的间隔计时', Recorder.status().recent[1].duration, 0.5);
eq('切人后技能归到新角色', Recorder.status().recent[2].charId, 'char_b');
eq('切人后技能动作正确', Recorder.status().recent[2].action, 'echo');

clock = 4500;
down('Digit2');
eq('切到当前号位不记步骤', Recorder.status().count, 3);
eq('切到当前号位不改变角色', Recorder.status().slot, 2);

clock = 5000;
down('Digit1');
eq('切到 1 号位记录 switch', Recorder.status().recent[3].to, 'char_a');
eq('当前角色切到 1 号位', Recorder.status().charId, 'char_a');

begin({ team: ['char_a', null, 'char_c'] });
clock = 1500;
down('Digit2');
eq('切到空号位不记录', Recorder.status().count, 0);
check('切到空号位给出提示', Recorder.status().hint.includes('2'), Recorder.status().hint);

/* ---------- 长按重击 ---------- */

section('长按重击');

begin({ startSlot: 1, heavyHoldMs: 300 });
clock = 2000;
down('Mouse0');
clock = 2100;
up('Mouse0');
eq('短按记普攻', Recorder.status().recent[0].action, 'normal');

clock = 3000;
down('Mouse0');
clock = 3500;
up('Mouse0');
eq('长按超过阈值改判重击', Recorder.status().recent[1].action, 'heavy');

clock = 4000;
down('Mouse0');
clock = 5000;
const stopped = Recorder.stop('manual');
eq('结束时仍按住的长按也判重击', stopped.steps[2].action, 'heavy');

/* ---------- 鼠标按键 ---------- */

section('鼠标按键');

begin({ startSlot: 1, heavyHoldMs: 300 });
clock = 2000;
Recorder.feed({ type: 'mousedown', code: 'Mouse0' });
clock = 2100;
Recorder.feed({ type: 'mouseup', code: 'Mouse0' });
eq('鼠标左键短按记普攻', Recorder.status().recent[0].action, 'normal');

clock = 3000;
Recorder.feed({ type: 'mousedown', code: 'Mouse0' });
clock = 3600;
Recorder.feed({ type: 'mouseup', code: 'Mouse0' });
eq('鼠标左键长按记重击', Recorder.status().recent[1].action, 'heavy');

clock = 4000;
Recorder.feed({ type: 'mousedown', code: 'Mouse2' });
clock = 4200;
Recorder.feed({ type: 'mouseup', code: 'Mouse2' });
eq('鼠标右键记闪避', Recorder.status().recent[2].action, 'dodge');
eq('鼠标操作全部进入录制轴', Recorder.status().count, 3);

clock = 5000;
const mouseStopped = Recorder.stop('manual');
eq('鼠标操作时长按间隔计时', mouseStopped.steps.map(s => s.duration), [1, 1, 1]);

/* ---------- 通用动作 ---------- */

section('通用动作');

begin({ startSlot: 1 });
clock = 2000;
down('Space');
up('Space');
eq('空格记为跳跃', Recorder.status().recent[0].action, 'jump');
eq('跳跃只记一步', Recorder.status().count, 1);

/* ---------- 自定义键位 ---------- */

section('自定义键位');

begin({
  startSlot: 1,
  keymap: { normal: 'KeyJ', heavy: 'KeyK', resonance: 'KeyF', echo: 'KeyQ', ultimate: 'KeyR', assist: '', switch: ['Digit1', 'Digit2', 'Digit3'], note: 'F10' }
});
clock = 2000;
down('KeyJ');
clock = 2200;
down('KeyK');
eq('自定义普攻键生效', Recorder.status().recent[0].action, 'normal');
eq('独立重击键直接记重击', Recorder.status().recent[1].action, 'heavy');

clock = 2400;
down('KeyE');
eq('被改走的旧键不再触发', Recorder.status().count, 2);

clock = 2600;
down('KeyF');
eq('新共鸣键生效', Recorder.status().recent[2].action, 'resonance');

/* ---------- 时长与过滤 ---------- */

section('时长与过滤');

begin({ startSlot: 1 });
clock = 2000;
down('KeyE');
up('KeyE');
clock = 2050;
down('KeyQ');
up('KeyQ');
eq('过快输入按最短 0.1s 计', Recorder.status().recent[0].duration, 0.1);

clock = 3000;
down('KeyR');
up('KeyR');
clock = 103000;
down('KeyQ');
up('KeyQ');
eq('超长间隔按上限 60s 计', Recorder.status().recent[2].duration, 60);

begin({ startSlot: 1 });
clock = 2000;
down('KeyE');
down('KeyE');
down('KeyE');
eq('长按自动重复只记一次', Recorder.status().count, 1);
up('KeyE');
clock = 2500;
down('KeyE');
eq('松开后可再次记录', Recorder.status().count, 2);

clock = 2600;
down('F10');
eq('F10 不进入录制轴', Recorder.status().count, 2);

clock = 2700;
down('ShiftLeft');
eq('Shift 记为闪避', Recorder.status().recent[2].action, 'dodge');

/* ---------- 状态快照 ---------- */

section('状态快照');

begin({ startSlot: 1 });
for (let i = 0; i < 12; i += 1) {
  clock = 2000 + i * 200;
  down('KeyE');
  up('KeyE');
}
eq('总数统计完整', Recorder.status().count, 12);
eq('recent 只保留最近 8 步', Recorder.status().recent.length, 8);
eq('最近一步动作正确', Recorder.status().recent[7].action, 'resonance');

/* ---------- 结束 / 取消 / 上限 ---------- */

section('结束与取消');

begin({ startSlot: 1 });
clock = 2000;
down('KeyE');
clock = 3000;
const done = Recorder.stop('manual');
check('stop 返回 ok', done.ok === true);
eq('stop 返回步骤数', done.steps.length, 1);
eq('stop 收尾时长', done.steps[0].duration, 1);
eq('stop 触发一次 onDone', doneResult && doneResult.count, 1);
eq('stop 后状态为未记录', Recorder.status().recording, false);

begin({ startSlot: 1 });
clock = 2000;
down('KeyE');
Recorder.cancel();
eq('cancel 不触发 onDone', doneResult, null);
eq('cancel 后状态为空', Recorder.status().count, 0);
eq('cancel 后无法再 stop', Recorder.stop('manual').ok, false);

begin({ startSlot: 1 });
clock = 2000;
down('KeyE');
clock = 2600;
down('F9');
eq('F9 直接停止录制', doneResult && doneResult.reason, 'hotkey');
eq('F9 停止后保留已录步骤', doneResult && doneResult.count, 1);
check('F9 本身不写进轴', doneResult.steps.length === 1);
eq('F9 前的步骤保留', doneResult.steps[0].action, 'resonance');
eq('F9 停止后状态为未记录', Recorder.status().recording, false);

begin({ startSlot: 1 });
for (let i = 0; i < Recorder.MAX_STEPS; i += 1) {
  clock = 2000 + i * 100;
  down('KeyE');
  up('KeyE');
}
check('达到步骤上限自动结束', doneResult && doneResult.reason === 'limit', doneResult && doneResult.reason);
eq('上限步骤数正确', doneResult && doneResult.count, Recorder.MAX_STEPS);
eq('上限后状态为未记录', Recorder.status().recording, false);

/* ---------- record-ipc 编排 ---------- */

section('record IPC 生命周期编排');

const registerRecordIpc = require(path.resolve(__dirname, '..', '..', 'desktop', 'ipc', 'record-ipc.js'));

function createTimer() {
  let seq = 0;
  const tasks = new Map();
  return {
    setTimeout(fn, ms) {
      const id = ++seq;
      tasks.set(id, { fn, ms });
      return id;
    },
    clearTimeout(id) { tasks.delete(id); },
    runNext() {
      const first = [...tasks.entries()][0];
      if (!first) return false;
      tasks.delete(first[0]);
      first[1].fn();
      return true;
    },
    pending() { return tasks.size; }
  };
}

function createHarness(options) {
  const opt = options || {};
  const handlers = {};
  const calls = {
    show: 0, hide: 0, editing: [], monitorStart: 0, monitorStop: 0,
    overlay: [], done: [], focus: 0, runtimeStop: 0, flush: 0,
    interactive: [], compact: 0
  };
  let overlayVisible = !!opt.overlayVisible;
  let overlayEditing = !!opt.overlayEditing;
  let overlayInteractive = !!opt.interactive;
  let closedHook = null;
  const monitorState = {
    available: opt.available !== false,
    startOk: opt.monitorStartOk !== false
  };
  const monitor = {
    running: false,
    feed: null,
    available: () => monitorState.available,
    status: () => ({ running: monitor.running }),
    start(onEvent) {
      calls.monitorStart += 1;
      if (!monitorState.startOk) return false;
      monitor.running = true;
      monitor.feed = onEvent;
      return true;
    },
    stop() {
      if (monitor.running) calls.monitorStop += 1;
      monitor.running = false;
      monitor.feed = null;
    }
  };
  const runtime = {
    state: opt.runtimeState || 'idle',
    stop() { calls.runtimeStop += 1; this.state = 'idle'; }
  };
  const mainWindow = {
    isDestroyed: () => false,
    isMinimized: () => false,
    show() {},
    focus() { calls.focus += 1; },
    webContents: {
      isLoading: () => false,
      send(channel, payload) { calls.done.push({ channel, payload }); }
    }
  };
  mainWindow.webContents.mainFrame = {};
  const overlayContents = { mainFrame: {} };
  const windows = {
    getStatus: () => ({
      visible: overlayVisible,
      editing: overlayEditing,
      compact: false,
      interactive: overlayInteractive
    }),
    showOverlay: () => {
      calls.show += 1;
      overlayVisible = true;
      return true;
    },
    hideOverlay: () => { calls.hide += 1; overlayVisible = false; return true; },
    setEditing: value => {
      calls.editing.push(!!value);
      overlayEditing = !!value;
      overlayInteractive = false;
    },
    setInteractive: value => {
      calls.interactive.push(!!value);
      overlayInteractive = !!value;
      return true;
    },
    setCompact: () => { calls.compact += 1; return true; },
    flushOverlayBounds: () => { calls.flush += 1; return true; },
    getCurrentAxis: () => ({}),
    getMainWindow: () => mainWindow,
    getOverlayWindow: () => ({ ...opt.getOverlayWindow?.(), webContents: overlayContents }),
    setOverlayClosedHook: fn => { closedHook = fn; }
  };
  const baseSettings = {
    keymap: DEFAULT_KEYMAP,
    play: { heavyHoldMs: 300 },
    inputFollow: { gamepad: { source: opt.source || 'keyboard' } }
  };
  const settings = { get: () => Object.assign({}, baseSettings, opt.settings || {}) };
  const ctx = {
    ipcMain: { handle: (channel, fn) => { handlers[channel] = (_, arg) => {
      const sender = channel === 'record:prepare' ? mainWindow.webContents : overlayContents;
      const event = { sender, senderFrame: sender.mainFrame };
      if (channel === 'record:prepare' || channel === 'record:status') return fn(event, arg);
      return fn(event, handlers['record:status']().sessionId, arg);
    }; } },
    Settings: settings,
    Windows: windows,
    InputMonitor: monitor,
    runtime,
    sendToOverlay: (channel, payload) => calls.overlay.push({ channel, payload }),
    recordOptions: { countdownMs: opt.countdownMs === undefined ? 0 : opt.countdownMs },
    recordNow: now,
    getCursorPoint: opt.getCursorPoint
  };
  if (opt.timer) {
    ctx.setTimeoutFn = opt.timer.setTimeout;
    ctx.clearTimeoutFn = opt.timer.clearTimeout;
  }
  if (opt.pad) ctx.pad = opt.pad;
  registerRecordIpc(ctx);
  return {
    handlers, calls, monitor, monitorState, runtime, windows, timer: opt.timer,
    closeOverlayWindow: () => { if (closedHook) closedHook(); }
  };
}

const recordStates = harness => harness.calls.overlay
  .filter(item => item.channel === 'record:state')
  .map(item => item.payload);
const doneEvents = harness => harness.calls.done.filter(item => item.channel === 'record:done');

// A. 准备阶段：不启动录制、不累计时长、可调整、可取消、可重复打开
Recorder.cancel();
clock = 1000;
const p = createHarness({ runtimeState: 'running' });
const prep = p.handlers['record:prepare'](null, { team: [null, 'char_b', 'char_c'] });
check('prepare 返回准备状态', prep.ok === true && prep.status.phase === 'preparing' &&
  prep.status.preparing === true && prep.status.recording === false, JSON.stringify(prep.status));
eq('prepare 默认第一个有效号位', prep.status.startSlot, 2);
eq('prepare 不启动 Recorder', Recorder.status().recording, false);
eq('prepare 不累计时长', prep.status.elapsedMs, 0);
eq('prepare 不记录步骤', prep.status.count, 0);
eq('prepare 不启动输入监听', p.calls.monitorStart, 0);
eq('prepare 先停止播放状态机', p.calls.runtimeStop, 1);
eq('prepare 打开可调整悬浮窗', p.calls.editing[p.calls.editing.length - 1], true);
check('prepare 打开悬浮窗', p.calls.show >= 1);
check('prepare 推送 preparing 状态',
  recordStates(p).some(s => s.phase === 'preparing' && s.recording === false));
eq('prepare 阶段禁止 stop', p.handlers['record:stop']().ok, false);
const prepAgain = p.handlers['record:prepare'](null, { team: [null, 'char_b', 'char_c'], startSlot: 2 });
check('重复打开复用同一会话', prepAgain.ok === true && prepAgain.reused === true &&
  prepAgain.sessionId === prep.sessionId && prepAgain.status.phase === 'preparing');
eq('重复打开不启动监听', p.calls.monitorStart, 0);

// 准备阶段选择起始角色：禁止空号位，可切换等待首次切人
const slotEmpty = p.handlers['record:select-slot'](null, 1);
check('准备阶段不能选择空号位', slotEmpty.ok === false && /没有角色/.test(slotEmpty.error), slotEmpty.error);
const slotWait = p.handlers['record:select-slot'](null, 0);
check('准备阶段可切换等待首次切人', slotWait.ok === true &&
  slotWait.status.startSlot === 0 && slotWait.status.charId === '');
const slot3 = p.handlers['record:select-slot'](null, 3);
check('准备阶段可改选 3 号位', slot3.ok === true && slot3.status.startSlot === 3 &&
  slot3.status.charId === 'char_c');
const cancelPrep = p.handlers['record:cancel']();
check('准备阶段可取消', cancelPrep.ok === true && cancelPrep.previousPhase === 'preparing');
eq('取消准备后收起悬浮窗', p.calls.hide, 1);
eq('取消准备不推送 record:done', doneEvents(p).length, 0);
eq('取消准备后回到空闲', p.handlers['record:status']().phase, 'idle');

// 原本可见的悬浮窗：取消 / 停止只还原编辑态，不隐藏
Recorder.cancel();
const pv = createHarness({ overlayVisible: true, overlayEditing: true });
pv.handlers['record:prepare'](null, { team: ['char_a', null, null], startSlot: 1 });
pv.handlers['record:cancel']();
eq('原本可见的悬浮窗取消准备不隐藏', pv.calls.hide, 0);
eq('取消准备还原编辑态', pv.calls.editing[pv.calls.editing.length - 1], true);

// 准备阶段替换队伍：复用窗口与原始状态，重新创建会话
const pv2 = createHarness({ overlayVisible: true, overlayEditing: true });
const firstPrep = pv2.handlers['record:prepare'](null, { team: ['char_a', null, null], startSlot: 1 });
const secondPrep = pv2.handlers['record:prepare'](null, { team: ['char_b', 'char_c', null], startSlot: 2 });
check('准备阶段切换队伍仍不产生并发会话',
  secondPrep.ok === true && secondPrep.sessionId !== firstPrep.sessionId &&
  pv2.handlers['record:status']().sessionId === secondPrep.sessionId);
pv2.handlers['record:cancel']();
eq('替换会话后仍恢复原编辑态', pv2.calls.editing[pv2.calls.editing.length - 1], true);

// B. 倒计时与正式开始
Recorder.cancel();
clock = 1000;
const timer = createTimer();
const h1 = createHarness({ runtimeState: 'running', timer, countdownMs: 3000 });
const prepH1 = h1.handlers['record:prepare'](null, {
  team: ['char_a', 'char_b', 'char_c'], startSlot: 2
});
const countdownStart = h1.handlers['record:start']();
check('点击开始进入倒计时', countdownStart.ok === true &&
  countdownStart.status.phase === 'countdown' && countdownStart.status.countdown === 3,
  JSON.stringify(countdownStart.status));
eq('倒计时阶段 Recorder 尚未开始', Recorder.status().recording, false);
eq('倒计时阶段不启动输入监听', h1.calls.monitorStart, 0);
eq('倒计时阶段锁定悬浮窗', h1.calls.editing[h1.calls.editing.length - 1], false);
check('倒计时阶段重复开始被拒绝', h1.handlers['record:start']().ok === false);
eq('倒计时不计入录制时长', h1.handlers['record:status']().elapsedMs, 0);
check('倒计时数字递减', timer.runNext() && h1.handlers['record:status']().countdown === 2);
check('倒计时继续递减', timer.runNext() && h1.handlers['record:status']().countdown === 1);
eq('倒计时结束前仍不启动监听', h1.calls.monitorStart, 0);
timer.runNext();
check('倒计时结束后正式录制', Recorder.status().recording === true &&
  h1.handlers['record:status']().phase === 'recording');
eq('正式录制启动只读监听', h1.calls.monitorStart, 1);
eq('倒计时定时器已清理', timer.pending(), 0);
eq('开始录制时锁定并穿透', h1.calls.editing[h1.calls.editing.length - 1], false);
check('录制中按钮触发停止重复开始被拒绝', h1.handlers['record:start']().ok === false);
eq('录制前刷新位置/尺寸', h1.calls.flush >= 1, true);
const phases = recordStates(h1).map(s => s.phase + (s.countdown || ''));
check('状态按 preparing → countdown 3/2/1 → recording 流转',
  phases.includes('preparing') && phases.filter(x => x.startsWith('countdown')).join(',') ===
  'countdown3,countdown2,countdown1' && phases.includes('recording'), phases.join(','));

clock = 2000;
h1.monitor.feed({ type: 'keydown', code: 'KeyE' });
h1.monitor.feed({ type: 'keyup', code: 'KeyE' });
clock = 2400;
h1.monitor.feed({ type: 'mousedown', code: 'Mouse0' });
h1.monitor.feed({ type: 'mouseup', code: 'Mouse0' });

const stopResult = h1.handlers['record:stop']();
check('IPC 停止返回步骤', stopResult.ok === true && stopResult.steps.length === 2,
  JSON.stringify(stopResult));
eq('停止后关闭只读监听', h1.calls.monitorStop >= 1, true);
eq('停止后收起临时悬浮窗', h1.calls.hide, 1);
eq('停止后主窗口获得焦点', h1.calls.focus, 1);
const donePush = doneEvents(h1)[0];
check('向主窗口推送录制结果',
  !!donePush && donePush.payload.steps.length === 2, JSON.stringify(donePush));
eq('停止后回到空闲', h1.handlers['record:status']().phase, 'idle');
check('重复停止被拒绝', h1.handlers['record:stop']().ok === false);
eq('重复停止不重复推送结果', doneEvents(h1).length, 1);
check('生命周期包含 stopping → idle 推送',
  recordStates(h1).some(s => s.phase === 'stopping') &&
  recordStates(h1).at(-1).phase === 'idle');
check('prepare 会话 ID 正确', prepH1.sessionId > 0);

// 倒计时中取消：清理定时器与锁定，不推送结果
Recorder.cancel();
const timer2 = createTimer();
const hc = createHarness({ timer: timer2, countdownMs: 3000 });
hc.handlers['record:prepare'](null, { team: ['char_a', null, null], startSlot: 1 });
hc.handlers['record:start']();
const cancelCountdown = hc.handlers['record:cancel']();
check('倒计时中可取消', cancelCountdown.ok === true && cancelCountdown.previousPhase === 'countdown');
eq('取消倒计时清理定时器', timer2.pending(), 0);
eq('取消倒计时未启动监听', hc.calls.monitorStart, 0);
eq('取消倒计时后 Recorder 未启动', Recorder.status().recording, false);
eq('取消倒计时收起悬浮窗', hc.calls.hide, 1);
eq('取消倒计时不推送 record:done', doneEvents(hc).length, 0);
eq('取消倒计时后状态空闲', hc.handlers['record:status']().phase, 'idle');
const afterCancel = hc.handlers['record:prepare'](null, { team: ['char_a', null, null], startSlot: 1 });
check('取消后可以再次正常准备', afterCancel.ok === true &&
  afterCancel.sessionId !== countdownStart.sessionId);
hc.handlers['record:cancel']();

// C. 等待首次切人模式语义
Recorder.cancel();
clock = 1000;
const hw = createHarness({ countdownMs: 0 });
hw.handlers['record:prepare'](null, { team: ['char_a', 'char_b', 'char_c'], startSlot: 0 });
hw.handlers['record:start']();
hw.monitor.feed({ type: 'keydown', code: 'KeyE' });
hw.monitor.feed({ type: 'keyup', code: 'KeyE' });
eq('等待首次切人模式下技能暂不记录', hw.handlers['record:status']().count, 0);
check('等待首次切人提示明确',
  hw.handlers['record:status']().hint.includes('选择前的技能操作不会写入轴'));
clock = 1500;
hw.monitor.feed({ type: 'keydown', code: 'Digit2' });
hw.monitor.feed({ type: 'keyup', code: 'Digit2' });
clock = 1800;
hw.monitor.feed({ type: 'keydown', code: 'KeyE' });
hw.monitor.feed({ type: 'keyup', code: 'KeyE' });
const waitStop = hw.handlers['record:stop']();
check('首次切人后技能归到所选角色',
  waitStop.steps.length === 1 && waitStop.steps[0].charId === 'char_b' &&
  waitStop.steps[0].action === 'resonance', JSON.stringify(waitStop.steps));

// 默认有效号位模式：点击开始后直接按 E/Q/R/鼠标即可记录第一步
Recorder.cancel();
const hd = createHarness({ countdownMs: 0 });
const dp = hd.handlers['record:prepare'](null, { team: [null, 'char_b', 'char_c'] });
check('默认有效角色模式选择首个有效号位', dp.status.startSlot === 2);
hd.handlers['record:start']();
clock = 2000;
hd.monitor.feed({ type: 'keydown', code: 'KeyE' });
hd.monitor.feed({ type: 'keyup', code: 'KeyE' });
clock = 2200;
hd.monitor.feed({ type: 'mousedown', code: 'Mouse0' });
hd.monitor.feed({ type: 'mouseup', code: 'Mouse0' });
const defaultStop = hd.handlers['record:stop']();
check('默认有效号位可直接记录技能与鼠标',
  defaultStop.ok === true && defaultStop.steps.length === 2 &&
  defaultStop.steps[0].charId === 'char_b' &&
  defaultStop.steps[1].action === 'normal', JSON.stringify(defaultStop.steps));

// D. 异常与恢复
const hEmpty = createHarness();
const emptyTeam = hEmpty.handlers['record:prepare'](null, { team: [null, null, null] });
eq('空队伍拒绝准备', emptyTeam.ok, false);
eq('空队伍失败不开悬浮窗', hEmpty.calls.show, 0);
const badSlot = hEmpty.handlers['record:prepare'](null, { team: ['char_a', null, null], startSlot: 2 });
check('空号位拒绝准备', badSlot.ok === false && /没有角色/.test(badSlot.error), badSlot.error);

const h3 = createHarness({ available: false });
const unavailable = h3.handlers['record:prepare'](null, { team: ['char_a', null, null] });
eq('原生监听不可用时拒绝准备', unavailable.ok, false);
eq('原生监听不可用时不开悬浮窗', h3.calls.show, 0);

Recorder.cancel();
const timer3 = createTimer();
const hf = createHarness({ countdownMs: 3000, timer: timer3, monitorStartOk: false });
hf.handlers['record:prepare'](null, { team: ['char_a', null, null], startSlot: 1 });
hf.handlers['record:start']();
timer3.runNext();
timer3.runNext();
timer3.runNext();
const failedState = hf.handlers['record:status']();
check('监听启动失败回到准备态并提示',
  failedState.phase === 'preparing' && failedState.recording === false &&
  /监听/.test(failedState.error), JSON.stringify(failedState));
eq('监听启动失败不残留监听', hf.monitor.running, false);
eq('监听启动失败不推送结果', doneEvents(hf).length, 0);
eq('监听启动失败恢复可调整态', hf.calls.editing[hf.calls.editing.length - 1], true);
hf.monitorState.startOk = true;
const retryStart = hf.handlers['record:start']();
check('监听恢复后重新进入倒计时', retryStart.ok === true &&
  hf.handlers['record:status']().phase === 'countdown');
timer3.runNext();
timer3.runNext();
timer3.runNext();
check('重试倒计时结束后开始录制', hf.handlers['record:status']().phase === 'recording' &&
  hf.monitor.running === true);
clock = 2000;
hf.monitor.feed({ type: 'keydown', code: 'KeyE' });
const retryStop = hf.handlers['record:stop']();
check('重试录制可正常生成步骤', retryStop.ok === true && retryStop.steps.length === 1);

// 输入监听失败（同步 0 倒计时路径）
Recorder.cancel();
const h5 = createHarness({ monitorStartOk: false, countdownMs: 0 });
h5.handlers['record:prepare'](null, { team: ['char_a', null, null], startSlot: 1 });
const failedStart = h5.handlers['record:start']();
check('监听启动失败回滚', failedStart.ok === false && /监听/.test(failedStart.error), failedStart.error);
eq('监听启动失败后仍可取消准备', h5.handlers['record:cancel']().ok, true);

// 原本可见悬浮窗：录制结束后还原编辑态，不隐藏
Recorder.cancel();
const h6 = createHarness({ overlayVisible: true, overlayEditing: true, countdownMs: 0 });
h6.handlers['record:prepare'](null, { team: ['char_a', null, null], startSlot: 1 });
h6.handlers['record:start']();
h6.handlers['record:stop']();
eq('原本开着的悬浮窗不被隐藏', h6.calls.hide, 0);
eq('还原悬浮窗编辑态', h6.calls.editing[h6.calls.editing.length - 1], true);
eq('停止后位置/尺寸落盘', h6.calls.flush >= 1, true);

// 9. 鼠标穿透优化：仅成对过滤悬浮窗按钮点击，不吞已记录的释放事件
Recorder.cancel();
clock = 1000;
let hmBoundsCalls = 0;
const hmWindow = {
  isDestroyed: () => false,
  getBounds() {
    hmBoundsCalls += 1;
    return { x: 100, y: 100, width: 400, height: 100 };
  }
};
const hm = createHarness({
  countdownMs: 0,
  getOverlayWindow: () => hmWindow,
  getCursorPoint: () => ({ x: 200, y: 140 })
});
hm.handlers['record:prepare'](null, { team: ['char_a', null, null], startSlot: 1 });
hm.handlers['record:start']();
hm.windows.setInteractive(true);
hm.monitor.feed({ type: 'mousedown', code: 'Mouse0' });
hm.monitor.feed({ type: 'mouseup', code: 'Mouse0' });
hm.monitor.feed({ type: 'keydown', code: 'KeyE' });
hm.monitor.feed({ type: 'keyup', code: 'KeyE' });
const interactiveStop = hm.handlers['record:stop']();
eq('悬浮窗控制区点击不写入轴', interactiveStop.steps.length, 1);
eq('控制区悬停时键盘仍记录', interactiveStop.steps[0].action, 'resonance');
const hmDiag = hm.handlers['record:status']().diagnostics;
eq('记录未成对悬浮窗点击诊断', hmDiag.mouseDownSuppressed, 1);
check('正常 BrowserWindow 方法形式 isDestroyed 会真正执行坐标检查并抑制按钮点击',
  hmBoundsCalls === 2 && hmDiag.windowBoundsChecks === 2 &&
  hmDiag.staleInteractiveReset === 0, JSON.stringify({ hmBoundsCalls, diag: hmDiag }));

Recorder.cancel();
clock = 1000;
const holdHarness = createHarness({
  countdownMs: 0,
  getOverlayWindow: () => ({
    isDestroyed: () => false,
    getBounds: () => ({ x: 100, y: 100, width: 400, height: 100 })
  }),
  getCursorPoint: () => ({ x: 200, y: 140 })
});
holdHarness.handlers['record:prepare'](null, { team: ['char_a', null, null], startSlot: 1 });
holdHarness.handlers['record:start']();
clock = 2000;
holdHarness.monitor.feed({ type: 'mousedown', code: 'Mouse0' });
clock = 2400;
holdHarness.windows.setInteractive(true);
holdHarness.monitor.feed({ type: 'mouseup', code: 'Mouse0' });
const holdDiag = holdHarness.handlers['record:status']().diagnostics;
check('游戏区域按下、悬浮窗区域释放仍送入录制器并判重击',
  holdHarness.handlers['record:status']().recent.length === 1 &&
  holdHarness.handlers['record:status']().recent[0].action === 'heavy' &&
  holdDiag.mouseUpPassedAfterRecorded === 1,
  JSON.stringify({ recent: holdHarness.handlers['record:status']().recent, diag: holdDiag }));
const heldRelease = holdHarness.handlers['record:stop']();
check('已记录按下的释放不被悬浮窗悬停吞掉，仍判重击',
  heldRelease.steps.length === 1 && heldRelease.steps[0].action === 'heavy',
  JSON.stringify(heldRelease.steps));

// interactive 残留 + 鼠标已离开窗口（模拟 mouseleave 未触发）：首次鼠标按下即复位并正常记录
Recorder.cancel();
clock = 1000;
let staleBoundsCalls = 0;
const staleCursor = createHarness({
  countdownMs: 0,
  getOverlayWindow: () => ({
    isDestroyed: () => false,
    getBounds() {
      staleBoundsCalls += 1;
      return { x: 100, y: 100, width: 200, height: 100 };
    }
  }),
  getCursorPoint: () => ({ x: 900, y: 700 })
});
staleCursor.handlers['record:prepare'](null, { team: ['char_a', null, null], startSlot: 1 });
staleCursor.handlers['record:start']();
staleCursor.windows.setInteractive(true);
clock = 2000;
staleCursor.monitor.feed({ type: 'mousedown', code: 'Mouse0' });
staleCursor.monitor.feed({ type: 'mouseup', code: 'Mouse0' });
const staleMid = staleCursor.handlers['record:status']();
check('游标已离开悬浮窗时真正执行坐标检查并在首次按下复位',
  staleBoundsCalls === 1 && staleMid.diagnostics.windowBoundsChecks === 1 &&
  staleMid.diagnostics.staleInteractiveReset === 1 &&
  staleMid.diagnostics.mouseDownSuppressed === 0 && staleMid.count === 1 &&
  staleMid.recent[0].action === 'normal' && staleCursor.windows.getStatus().interactive === false,
  JSON.stringify({ staleBoundsCalls, diag: staleMid.diagnostics, count: staleMid.count }));
staleMid && staleCursor.monitor.feed({ type: 'keydown', code: 'KeyE' });
staleCursor.monitor.feed({ type: 'keyup', code: 'KeyE' });
const staleStop = staleCursor.handlers['record:stop']();
check('interactive 残留误伤键盘输入被避免且后续鼠标继续正常记录',
  staleStop.steps.length === 2 && staleStop.steps[0].action === 'normal' &&
  staleStop.steps[1].action === 'resonance' &&
  staleCursor.handlers['record:status']().diagnostics.staleInteractiveReset === 1,
  JSON.stringify(staleStop.steps));

// 已销毁窗口（isDestroyed() 返回 true）：不能信任残留交互态，也不读取已销毁窗口边界
Recorder.cancel();
clock = 1000;
let destroyedBoundsCalls = 0;
const destroyedHarness = createHarness({
  countdownMs: 0,
  getOverlayWindow: () => ({
    isDestroyed: () => true,
    getBounds() {
      destroyedBoundsCalls += 1;
      return { x: 0, y: 0, width: 10, height: 10 };
    }
  }),
  getCursorPoint: () => ({ x: 1, y: 1 })
});
destroyedHarness.handlers['record:prepare'](null, { team: ['char_a', null, null], startSlot: 1 });
destroyedHarness.handlers['record:start']();
destroyedHarness.windows.setInteractive(true);
destroyedHarness.monitor.feed({ type: 'mousedown', code: 'Mouse0' });
destroyedHarness.monitor.feed({ type: 'mouseup', code: 'Mouse0' });
const destroyedDiag = destroyedHarness.handlers['record:status']().diagnostics;
const destroyedStop = destroyedHarness.handlers['record:stop']();
check('已销毁窗口自动复位 interactive 并允许记录',
  destroyedBoundsCalls === 0 && destroyedDiag.windowBoundsChecks === 0 &&
  destroyedDiag.staleInteractiveReset === 1 && destroyedDiag.mouseDownSuppressed === 0 &&
  destroyedStop.steps.length === 1 && destroyedStop.steps[0].action === 'normal' &&
  destroyedHarness.windows.getStatus().interactive === false,
  JSON.stringify({ destroyedBoundsCalls, diag: destroyedDiag, steps: destroyedStop.steps }));

// 缺少标准 isDestroyed 方法的对象同样按不可信窗口处理，不绕过真实 Electron 行为
Recorder.cancel();
const malformedHarness = createHarness({
  countdownMs: 0,
  getOverlayWindow: () => ({ isDestroyed: false, getBounds: () => ({ x: 0, y: 0, width: 100, height: 100 }) }),
  getCursorPoint: () => ({ x: 10, y: 10 })
});
malformedHarness.handlers['record:prepare'](null, { team: ['char_a', null, null], startSlot: 1 });
malformedHarness.handlers['record:start']();
malformedHarness.windows.setInteractive(true);
malformedHarness.monitor.feed({ type: 'mousedown', code: 'Mouse0' });
malformedHarness.monitor.feed({ type: 'mouseup', code: 'Mouse0' });
const malformedDiag = malformedHarness.handlers['record:status']().diagnostics;
malformedHarness.handlers['record:cancel']();
check('isDestroyed 非方法时不信任交互态并复位',
  malformedDiag.staleInteractiveReset === 1 && malformedDiag.windowBoundsChecks === 0,
  JSON.stringify(malformedDiag));

// 10. 旧会话异步回调不得污染新会话
Recorder.cancel();
clock = 1000;
const hs = createHarness({ countdownMs: 0 });
hs.handlers['record:prepare'](null, { team: ['char_a', null, null], startSlot: 1 });
hs.handlers['record:start']();
const oldFeed = hs.monitor.feed;
hs.handlers['record:stop']();
hs.handlers['record:prepare'](null, { team: ['char_a', null, null], startSlot: 1 });
hs.handlers['record:start']();
oldFeed({ type: 'keydown', code: 'KeyE' });
eq('旧会话回调不写入新会话', hs.handlers['record:status']().count, 0);
eq('旧会话回调计入诊断', hs.handlers['record:status']().diagnostics.droppedStaleSession, 1);
clock = 2000;
hs.monitor.feed({ type: 'keydown', code: 'KeyE' });
eq('新会话正常记录', hs.handlers['record:status']().count, 1);
hs.handlers['record:cancel']();

// 悬浮窗关闭 / 切换轴触发 abortSession
Recorder.cancel();
const ha = createHarness({ countdownMs: 0 });
ha.handlers['record:prepare'](null, { team: ['char_a', null, null], startSlot: 1 });
eq('abortSession 可中止准备会话', registerRecordIpc.abortSession(), true);
eq('abortSession 后回到空闲', ha.handlers['record:status']().phase, 'idle');
eq('abortSession 空闲时返回 false', registerRecordIpc.abortSession(), false);
ha.handlers['record:prepare'](null, { team: ['char_a', null, null], startSlot: 1 });
ha.handlers['record:start']();
ha.closeOverlayWindow();
check('悬浮窗销毁时自动取消录制', ha.handlers['record:status']().phase === 'idle' &&
  ha.monitor.running === false && doneEvents(ha).length === 0);

// 自定义键位与 F9 停止经 record-ipc 生效
Recorder.cancel();
clock = 1000;
const hk = createHarness({
  countdownMs: 0,
  settings: {
    keymap: {
      normal: 'KeyJ', heavy: 'KeyK', resonance: 'KeyF', echo: 'KeyQ',
      ultimate: 'KeyR', assist: '', switch: ['Digit1', 'Digit2', 'Digit3'], note: 'F10'
    }
  }
});
hk.handlers['record:prepare'](null, { team: ['char_a', 'char_b', null], startSlot: 1 });
hk.handlers['record:start']();
clock = 2000;
hk.monitor.feed({ type: 'keydown', code: 'KeyJ' });
hk.monitor.feed({ type: 'keyup', code: 'KeyJ' });
clock = 2200;
hk.monitor.feed({ type: 'keydown', code: 'KeyK' });
hk.monitor.feed({ type: 'keyup', code: 'KeyK' });
clock = 2400;
hk.monitor.feed({ type: 'keydown', code: 'KeyF' });
hk.monitor.feed({ type: 'keyup', code: 'KeyF' });
clock = 2600;
hk.monitor.feed({ type: 'keydown', code: 'KeyE' });
hk.monitor.feed({ type: 'keyup', code: 'KeyE' });
eq('自定义键位经 record-ipc 生效且旧键不触发', hk.handlers['record:status']().count, 3);
eq('自定义普攻映射正确', hk.handlers['record:status']().recent[0].action, 'normal');
eq('自定义独立重击键映射正确', hk.handlers['record:status']().recent[1].action, 'heavy');
eq('自定义共鸣键映射正确', hk.handlers['record:status']().recent[2].action, 'resonance');
clock = 3000;
hk.monitor.feed({ type: 'keydown', code: 'F9' });
const hotkeyDone = doneEvents(hk)[0];
check('F9 经录制输入回调停止并生成轴',
  hotkeyDone && hotkeyDone.payload.reason === 'hotkey' &&
  hotkeyDone.payload.steps.length === 3 &&
  hk.handlers['record:status']().phase === 'idle' &&
  hk.monitor.running === false, JSON.stringify(hotkeyDone));
check('F9 停止后悬浮窗状态回到空闲',
  recordStates(hk).at(-1).phase === 'idle');

section('Windows 鸣潮前台兼容录制');
{
  const { decode, counters } = require('../../desktop/game-raw-input');
  const stats = counters();
  const packet = Buffer.alloc(64);
  const events = [];
  const edge = (vk, held) => events.push([vk, held]);
  packet.writeUInt32LE(48, 4);
  packet.writeUInt16LE(1 | 2 | 4 | 8, 28);
  decode(packet, 48, edge, stats);
  eq('原始鼠标按钮按下与释放', events, [[1,true],[1,false],[2,true],[2,false]]);
  events.length = 0;
  packet.writeUInt16LE(0, 28);
  decode(packet, 48, edge, stats);
  decode(packet, 15, edge, stats);
  eq('诊断区分鼠标包、按钮包和无效包', [stats.mouse, stats.buttons, stats.invalid], [2, 1, 1]);
  eq('移动和不完整消息忽略', events.length, 0);
  packet.writeUInt32LE(1);
  packet.writeUInt32LE(40, 4);
  packet.writeUInt16LE(69, 30);
  decode(packet, 40, edge, stats);
  eq('键盘消息独立计数', stats.keyboard, 1);
  packet.writeUInt16LE(1, 26);
  decode(packet, 40, edge);
  packet.writeUInt16LE(16, 30);
  packet.writeUInt16LE(0x36, 24);
  decode(packet, 40, edge);
  eq('原始键盘消息区分 E 按下、释放及右 Shift', events, [[69,true],[69,false],[161,false]]);
}
const gameInput = require('../../desktop/game-input');
{
  let tick, receive, failRaw, mode;
  let active = true, off = 0, down = false;
  const stats = require('../../desktop/game-raw-input').counters();
  const events = [];
  const stop = gameInput.start({
    codes: ['KeyE'], stats, onEvent: e => events.push(e.type),
    reader: {
      focused: () => active, down: () => down,
      subscribe(fn, fail) { receive = fn; failRaw = fail; return () => off++; }
    },
    schedule: fn => { tick = fn; }, unschedule() {},
    onFocus: (_, value) => { mode = value; }, onError() { throw new Error('unexpected'); }
  });
  tick();
  receive(65, true);
  receive(69, true); receive(69, true); tick(); receive(69, false);
  eq('原始输入只接收绑定键，短按完整且不与轮询重复', events, ['keydown','keyup']);
  active = false;
  receive(69, true);
  tick();
  eq('失焦立即拒绝按键并移除注册', [off, events.length], [1, 2]);
  eq('诊断分别计数未绑定、重复按下与失焦', [stats.unbound, stats.repeats, stats.lostFocus], [1, 1, 1]);
  active = true;
  tick(); failRaw(); tick();
  down = true; tick();
  stop();
  eq('读取失败释放原始输入并恢复轮询', [off, mode, events.length], [2,'poll',3]);
}
check('中英窗口标题兼容末尾空格', ['鸣潮  ', '鳴潮', 'Wuthering Waves'].every(
  title => gameInput.isGameWindow('UnrealWindow', title)));
check('排除其他游戏和同名普通窗口', !gameInput.isGameWindow('UnrealWindow', 'other') &&
  !gameInput.isGameWindow('other', '鸣潮'));
const padOnlyCompat = createHarness({ source: 'gamepad' });
eq('纯手柄不静默切换为键鼠', padOnlyCompat.handlers['record:prepare'](null,
  { team: ['a'], gameInput: true }).ok, false);
{
  let tick;
  let focus = false;
  let stopped = 0;
  let errors = 0;
  const pressed = new Set();
  const queried = new Set();
  const reader = {
    focused: () => focus,
    down(vk) { queried.add(vk); return pressed.has(vk); }
  };
  Recorder.start({ team: ['a', 'b'], startSlot: 1, now, keymap: {
    resonance: 'KeyT', ultimate: 'Ctrl+KeyR', echo: 'Mouse4', switch: ['Digit1', 'Numpad2']
  } });
  const stop = gameInput.start({
    codes: Recorder.recordingBindings(), reader,
    onEvent: Recorder.feed,
    onFocus: active => { if (!active) Recorder.resetKeyboard(); },
    onError: () => { errors++; },
    schedule: fn => { tick = fn; return 7; },
    unschedule: id => { if (id === 7) stopped++; }
  });
  tick();
  eq('其他窗口前台时不查询按键', queried.size, 0);
  focus = true;
  tick();
  eq('只查询绑定的操作及停止键，旧键位和无关按键不读取',
    [...queried].sort((a,b) => a-b), [1, 2, 6, 32, 49, 51, 82, 84, 98, 120, 160, 161]);
  function press(...keys) {
    keys.forEach(key => pressed.add(key));
    tick(); tick();
    pressed.clear();
    tick();
  }
  press(84);
  press(6);
  press(98);
  press(82);
  press(17, 82);
  eq('自定义技能、侧键、小键盘切人和组合键，按住不重复',
    Recorder.status().recent.map(item => item.action || item.type), ['resonance','echo','switch','ultimate']);
  pressed.add(84);
  tick();
  focus = false;
  tick();
  pressed.clear();
  focus = true;
  tick();
  press(84);
  eq('失焦后不再卡键', Recorder.status().count, 6);
  reader.focused = () => { throw new Error('unavailable'); };
  tick(); tick(); stop();
  eq('读取失败时停止定时器且只提示一次', [stopped, errors], [1, 1]);
  Recorder.cancel();
}

console.log('\n' + '-'.repeat(56));
console.log(`录制状态机: ${pass + fail} 项 · 通过 ${pass} · 失败 ${fail}`);
console.log('-'.repeat(56));
process.exit(fail ? 1 : 0);
