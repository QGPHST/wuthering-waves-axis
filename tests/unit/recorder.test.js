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
eq('初始未选角色', initial.slot, 0);
check('提示先按 1 / 2 / 3 选择角色', initial.hint.includes('1 / 2 / 3'), initial.hint);

clock = 1500;
down('KeyE');
up('KeyE');
eq('未选角色时技能被忽略', Recorder.status().count, 0);
check('未选角色时保留提示', Recorder.status().hint.includes('1 / 2 / 3'));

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

section('record IPC 编排');

const registerRecordIpc = require(path.resolve(__dirname, '..', '..', 'desktop', 'ipc', 'record-ipc.js'));

function createHarness(options) {
  const opt = options || {};
  const handlers = {};
  const calls = {
    show: 0, hide: 0, editing: [], monitorStart: 0, monitorStop: 0,
    overlay: [], done: [], focus: 0, runtimeStop: 0
  };
  const monitor = {
    running: false,
    available: () => opt.available !== false,
    status: () => ({ running: monitor.running }),
    start(onEvent) {
      monitor.running = true;
      monitor.feed = onEvent;
      calls.monitorStart += 1;
      return opt.monitorStartOk !== false;
    },
    stop() {
      monitor.running = false;
      calls.monitorStop += 1;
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
  const windows = {
    getStatus: () => ({
      visible: !!opt.overlayVisible,
      editing: false,
      interactive: !!opt.interactive
    }),
    showOverlay: () => { calls.show += 1; return true; },
    hideOverlay: () => { calls.hide += 1; return true; },
    setEditing: value => calls.editing.push(value),
    getCurrentAxis: () => ({}),
    getMainWindow: () => mainWindow
  };
  const settings = {
    get: () => ({
      keymap: DEFAULT_KEYMAP,
      play: { heavyHoldMs: 300 }
    })
  };
  registerRecordIpc({
    ipcMain: { handle: (channel, fn) => { handlers[channel] = fn; } },
    Settings: settings,
    Windows: windows,
    InputMonitor: monitor,
    runtime,
    sendToOverlay: (channel, payload) => calls.overlay.push({ channel, payload })
  });
  return { handlers, calls, monitor, runtime };
}

// 正常开始 → 记录 → 停止 → 回传主窗口
Recorder.cancel();
const h1 = createHarness({ runtimeState: 'running' });
const started = h1.handlers['record:start'](null, { team: ['char_a', 'char_b', 'char_c'], startSlot: 2 });
check('IPC 开始记录成功', started.ok === true, JSON.stringify(started));
eq('开始前先停播放状态机', h1.calls.runtimeStop, 1);
eq('录制时打开悬浮窗', h1.calls.show, 1);
eq('录制时悬浮窗切到锁定态', h1.calls.editing[h1.calls.editing.length - 1], false);
eq('启动只读监听', h1.calls.monitorStart, 1);
check('推送录制中状态', h1.calls.overlay.some(item => item.channel === 'record:state' && item.payload.recording === true));

clock = 2000;
h1.monitor.feed({ type: 'keydown', code: 'KeyE' });
h1.monitor.feed({ type: 'keyup', code: 'KeyE' });
clock = 2400;
h1.monitor.feed({ type: 'keydown', code: 'Mouse0' });
h1.monitor.feed({ type: 'keyup', code: 'Mouse0' });

const stopResult = h1.handlers['record:stop']();
check('IPC 停止返回步骤', stopResult.ok === true && stopResult.steps.length === 2, JSON.stringify(stopResult));
eq('停止后关闭只读监听', h1.calls.monitorStop >= 1, true);
eq('停止后收起临时悬浮窗', h1.calls.hide, 1);
eq('停止后主窗口获得焦点', h1.calls.focus, 1);
const donePush = h1.calls.done.find(item => item.channel === 'record:done');
check('向主窗口推送录制结果',
  !!donePush && donePush.payload.steps.length === 2, JSON.stringify(donePush));

// 取消：不生成结果
Recorder.cancel();
const h2 = createHarness();
h2.handlers['record:start'](null, { team: ['char_a', 'char_b', 'char_c'], startSlot: 1 });
h2.handlers['record:cancel']();
eq('取消后停止监听', h2.monitor.running, false);
eq('取消后收起悬浮窗', h2.calls.hide, 1);
eq('取消不推送 record:done', h2.calls.done.length, 0);

// 监听不可用 / 空队伍 / 监听启动失败
const h3 = createHarness({ available: false });
const unavailable = h3.handlers['record:start'](null, { team: ['char_a', null, null] });
eq('原生监听不可用时拒绝', unavailable.ok, false);
eq('原生监听不可用时不开悬浮窗', h3.calls.show, 0);

const h4 = createHarness();
const emptyTeam = h4.handlers['record:start'](null, { team: [null, null, null] });
eq('空队伍拒绝开始', emptyTeam.ok, false);
eq('空队伍失败后收起悬浮窗', h4.calls.hide, 1);

const h5 = createHarness({ monitorStartOk: false });
const failed = h5.handlers['record:start'](null, { team: ['char_a', null, null] });
eq('监听启动失败时回滚', failed.ok, false);
eq('监听启动失败后收起悬浮窗', h5.calls.hide, 1);

// 已打开悬浮窗时结束录制只还原编辑态，不隐藏
Recorder.cancel();
const h6 = createHarness({ overlayVisible: true });
h6.handlers['record:start'](null, { team: ['char_a', null, null], startSlot: 1 });
h6.handlers['record:stop']();
eq('原本开着的悬浮窗不被隐藏', h6.calls.hide, 0);
eq('还原悬浮窗编辑态', h6.calls.editing[h6.calls.editing.length - 1], false);

// 鼠标悬停在悬浮窗控制区时的点击不写入轴，键盘仍记录
Recorder.cancel();
const h7 = createHarness({ interactive: true });
h7.handlers['record:start'](null, { team: ['char_a', null, null], startSlot: 1 });
h7.monitor.feed({ type: 'mousedown', code: 'Mouse0' });
h7.monitor.feed({ type: 'mouseup', code: 'Mouse0' });
h7.monitor.feed({ type: 'keydown', code: 'KeyE' });
h7.monitor.feed({ type: 'keyup', code: 'KeyE' });
const interactiveStop = h7.handlers['record:stop']();
eq('悬浮窗控制区点击不写入轴', interactiveStop.steps.length, 1);
eq('控制区悬停时键盘仍记录', interactiveStop.steps[0].action, 'resonance');

console.log('\n' + '-'.repeat(56));
console.log(`录制状态机: ${pass + fail} 项 · 通过 ${pass} · 失败 ${fail}`);
console.log('-'.repeat(56));
process.exit(fail ? 1 : 0);
