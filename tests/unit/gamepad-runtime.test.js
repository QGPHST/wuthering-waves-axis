'use strict';
const assert = require('node:assert/strict');
const Model = require('../../js/gamepad-settings-model');
const { createActions, hint } = require('../../desktop/gamepad/actions');
const { createPadController, checkedProfile } = require('../../desktop/gamepad/controller');
const { AxisRuntime } = require('../../desktop/axis-runtime');
let count = 0;
function equal(a, b) { assert.deepEqual(a, b); count++; }
const config = Model.defaultSettings();
const events = [];
let now = 0;
const timers = new Set();
const clock = { now: () => now, setTimeout(fn) { timers.add(fn); return fn; }, clearTimeout(fn) { timers.delete(fn); } };
const actions = createActions(config, e => events.push(e), clock);
function edge(code, type = 'down') { now += 5; actions.feed({ code, type }); }
for (const reverse of [false, true]) {
  events.length = 0;
  edge(reverse ? 'west' : 'lb');
  edge(reverse ? 'lb' : 'west');
  edge('west');
  edge('lb', 'up');
  edge('west', 'up');
  equal(events.map(e => e.type + e.action), ['downecho', 'upecho']);
  equal(events[0].pressId, events[1].pressId);
  equal(timers.size, 0);
}
events.length = 0;
edge('guide');
edge('west');
equal(events.length, 0);
actions.reset();
equal(timers.size, 0);
edge('down');
equal(events[0].slot, 3);
actions.reset();
equal(events[1].type, 'cancel');
equal(hint({ type: 'switch', to: 'a' }, ['b', 'a'], config, 'playstation').binding, 'right');
equal(hint({ type: 'note', advance: 'auto' }, [], config, 'xbox'), null);
equal(hint({ action: 'heavy' }, [], config, 'xbox').hold, true);
equal(checkedProfile(config, { legend: 'playstation' }).bindings.echo, 'lb+west');
for (const patch of [{ press: 0.1, release: 0.2 }, { bindings: { normal: 'guide' } },
  { bindings: { switch: ['up'] } }, { device: 'gp-1-x' }, { command: 'x' }, { source: 'invalid' }]) {
  assert.throws(() => checkedProfile(config, patch));
  count++;
}
for (const [charId, variant] of [['carlotta', 'ultimate2'], ['augusta', 'ultimate3']]) {
  const finisher = { type: 'skill', charId, action: 'ultimate', variant, input: 'Mouse0' };
  equal(hint(finisher, [], config, 'xbox').binding, config.bindings.normal);
  equal(hint({ ...finisher, input: 'KeyT' }, [], config, 'xbox').binding, config.bindings.ultimate);
  equal(hint({ ...finisher, holdMs: 300 }, [], config, 'xbox').binding, config.bindings.ultimate);
  equal(hint({ ...finisher, input: undefined, params: { variant, input: 'Mouse0' } }, [], config, 'xbox').binding, config.bindings.normal);
}
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
async function recordingIpc() {
  const Recorder = require('../../desktop/recorder');
  const bridge = require('../../desktop/gamepad-recording');
  const register = require('../../desktop/ipc/record-ipc');
  const handlers = {};
  let emit, key, connected = true, hook = true, result;
  const device = { sessionId: '1', family: 'xbox' };
  const service = {
    start(opts, cb) { emit = cb; return { ok: connected, device: connected ? device : null, devices: [device] }; },
    stop() {}, dispose() {}, status: () => ({}), list: () => [device]
  };
  const saved = { inputFollow: { gamepad: { source: 'gamepad' } } };
  const Settings = { get: () => saved, patchChecked(patch) { Object.assign(saved, patch); } };
  const Windows = {
    getStatus: () => ({ visible: false, editing: false, compact: false, interactive: false }),
    getCurrentAxis() {}, showOverlay() {}, hideOverlay() {}, setEditing() {},
    setInteractive() {}, flushOverlayBounds() {}, setCompact() {}, setOverlayClosedHook() {},
    getMainWindow: () => ({ isMinimized: () => false, isDestroyed: () => false, show() {}, focus() {},
      webContents: { isLoading: () => false, send(channel, value) { if (channel === 'record:done') result = value; } } })
  };
  const runtime = { state: 'idle', resetInputs() {} };
  const pad = createPadController({ service, runtime, Windows, Settings, changed() {}, sendToOverlay() {},
    recording: () => Recorder.status().recording });
  const sender = Windows.getMainWindow().webContents;
  sender.mainFrame = {};
  Windows.getMainWindow = () => ({ webContents: sender, isDestroyed: () => false, isMinimized: () => false, show() {}, focus() {} });
  const event = { sender, senderFrame: sender.mainFrame };
  register({ ipcMain: { handle(id, fn) { handlers[id] = fn; } }, Windows, Settings, runtime, pad,
    recordOptions: { countdownMs: 0 }, sendToOverlay() {},
    InputMonitor: { available: () => hook, start(cb) { key = cb; return true; },
      status: () => ({ running: !!key }), stop() { key = null; } } });
  const start = () => {
    const prep = handlers['record:prepare'](event, { team: ['a','b'], startSlot: 1 });
    if (!prep.ok) return prep;
    return handlers['record:start'](event, handlers['record:status']().sessionId);
  };
  const fire = async (code, type = 'down', at = performance.now()) => { emit({ type, code, at }); await Promise.resolve(); };
  const tap = async code => { await fire(code); await fire(code, 'up'); };
  const initial = start();
  equal(initial.ok, true);
  equal(initial.status.phase, 'recording');
  equal(Math.abs(initial.status.startedAt - Date.now()) < 5000, true);
  equal(bridge.isArmed(), true);
  key({ code: 'KeyE', type: 'keydown' });
  equal(Recorder.status().count, 0);
  await tap('right');
  await fire('lb'); await tap('west'); await fire('lb', 'up');
  await fire('west', 'down', performance.now() - 900);
  await fire('west', 'up');
  await fire('west');
  await fire(null, 'disconnect');
  equal(Recorder.status().recording, true);
  equal(pad.status().disconnected, true);
  await tap('north');
  equal(pad.status().disconnected, false);
  key({ type: 'keydown', code: 'F9' });
  equal(result.steps.map(s => s.action || s.type), ['switch','echo','heavy','resonance']);
  equal(result.steps[1].charId, 'b');
  equal(bridge.isArmed(), false);
  equal(pad.status().active, false);
  equal(key, null);
  connected = false;
  equal(start().ok, false);
  equal(Recorder.status().recording, false);
  connected = true;
  hook = false;
  equal(start().ok, true);
  await tap('north');
  equal(handlers['record:stop'](event, handlers['record:status']().sessionId).count, 1);
  hook = true;
  pad.save({ source: 'mixed', bindings: { heavy: 'east' } });
  equal(start().ok, true);
  await tap('north');
  key({ code: 'KeyE', type: 'keydown' });
  key({ code: 'KeyE', type: 'keyup' });
  equal(Recorder.status().count, 1);
  key({ code: 'Space', type: 'keydown' });
  await tap('south');
  equal(Recorder.status().count, 2);
  await fire('west', 'down', performance.now() - 900);
  await fire('west', 'up');
  equal(handlers['record:stop'](event, handlers['record:status']().sessionId).steps[2].action, 'normal');
  equal(start().ok, true);
  const stale = emit;
  handlers['record:cancel'](event, handlers['record:status']().sessionId);
  equal(bridge.isArmed(), false);
  equal(start().ok, true);
  stale({ code: 'north', type: 'down', at: performance.now() });
  await Promise.resolve();
  equal(Recorder.status().count, 0);
  register.abortSession();
  equal(pad.status().active, false);
  pad.dispose();
}
async function testNormalFinishers() {
  const rt = new AxisRuntime({ countdownMs: 0, loop: false, bufferMs: 0, normalRepeatMs: 150 });
  const device = { sessionId: 'gp-finisher', family: 'xbox' };
  let emit;
  const service = {
    start(opts, cb) { emit = cb; return { ok: true, device, devices: [device] }; },
    stop() {}, dispose() {}, status: () => ({}), list: () => [device]
  };
  const pad = createPadController({ service, runtime: rt, recording: () => false,
    Settings: { get: () => ({ inputFollow: { gamepad: { source: 'gamepad' } } }), patchChecked() {} },
    Windows: {}, sendToOverlay() {} });
  rt.on('state', () => pad.sync(['armed', 'running'].includes(rt.state)));
  const fire = async (code, type = 'down') => {
    emit({ type, code, at: performance.now() });
    await Promise.resolve();
  };
  const untilProgress = (predicate, timeout = 1500) => new Promise((resolve, reject) => {
    const fail = setTimeout(() => { rt.off('progress', listener); reject(new Error('步进未到达')); }, timeout);
    function listener(payload) {
      if (!predicate(payload)) return;
      clearTimeout(fail);
      rt.off('progress', listener);
      resolve();
    }
    rt.on('progress', listener);
  });
  for (const [charId, variant] of [['carlotta','ultimate2'], ['augusta','ultimate3']]) {
    rt.load({ team: [charId], steps: [
      { type: 'skill', charId, action: 'normal' },
      { type: 'skill', charId, action: 'ultimate', variant, input: 'Mouse0' },
      { type: 'skill', charId, action: 'ultimate' }
    ] });
    rt.start();
    await wait(20);
    const first = untilProgress(p => p.index === 1);
    const repeated = untilProgress(p => p.index === 2 && p.normalRepeat);
    await fire(config.bindings.normal);
    await first;
    equal(rt.snapshot().step.action, 'ultimate');
    equal(rt.snapshot().step.pad.binding, config.bindings.normal);
    await repeated;
    equal(rt.snapshot().step.pad.binding, config.bindings.ultimate);
    await wait(200);
    equal(rt.index, 2);
    equal(rt.state, 'running');
    await fire(config.bindings.normal, 'up');
    await fire(config.bindings.ultimate);
    await fire(config.bindings.ultimate, 'up');
    equal(rt.state, 'finished');
  }
  pad.dispose();
  rt.dispose();
}

async function run() {
  await recordingIpc();
  await testNormalFinishers();
  const rt = new AxisRuntime({ countdownMs: 0, loop: false, heavyHoldMs: 135, bufferMs: 0 });
  const device = { sessionId: 'gp-1-b', family: 'xbox' };
  let emit, connected = true, recording = false;
  const service = {
    start(opts, cb) {
      emit = cb;
      return { ok: true, device: connected ? device : null, devices: [device] };
    },
    stop() {}, dispose() {}, status: () => ({}), list: () => [device]
  };
  const pad = createPadController({ service, runtime: rt, recording: () => recording,
    Settings: { get: () => ({ inputFollow: { gamepad: { source: 'mixed' } } }), patchChecked() {} },
    Windows: {}, sendToOverlay() {}, changed() {} });
  rt.on('state', () => pad.sync(['armed', 'running'].includes(rt.state)));
  const fire = async (code, type = 'down') => { emit({ type, code, at: performance.now() }); await Promise.resolve(); };
  recording = true;
  assert.throws(() => pad.startTest()); count++;
  recording = false;
  pad.startTest();
  await fire('north');
  equal(pad.rescan().pressed, ['north']);
  rt.load({ team: ['a', 'b'], loopSteps: [
    { type: 'switch', to: 'b' },
    ...['resonance', 'resonance', 'heavy', 'echo', 'normal'].map(action => ({ action, type: 'skill', charId: 'b' }))
  ] });
  rt.start();
  await wait(25);
  equal(pad.rescan().testing, false);
  equal(rt.snapshot().step.pad.binding, 'right');
  await fire('right'); await fire('right', 'up');
  equal(rt.index, 1);
  await fire('north'); await fire('north', 'up');
  pad.keyboard({ type: 'keydown', code: 'KeyE' });
  pad.keyboard({ type: 'keyup', code: 'KeyE' });
  equal(rt.index, 2);
  await fire('north'); await fire('north', 'up');
  equal(rt.index, 3);
  await fire('west'); await fire('west', 'up');
  await wait(145);
  equal(rt.index, 3);
  await fire('west');
  await wait(165);
  equal(rt.index, 4);
  await fire('west', 'up');
  await fire('west'); await fire('lb');
  await fire('west', 'up'); await fire('lb', 'up');
  equal(rt.index, 5);
  await fire('west');
  await fire(null, 'disconnect');
  await wait(110);
  equal(rt.state, 'paused');
  equal(rt.index, 5);
  equal(rt._held.size, 0);
  equal(rt._recent.length, 0);
  pad.save({ source: 'gamepad' });
  connected = false;
  rt.resume();
  await wait(10);
  equal(rt.state, 'paused');
  connected = true;
  rt.resume();
  await fire('west'); await fire('west', 'up');
  equal(rt.state, 'finished');
  pad.dispose();
  rt.dispose();
  console.log('手柄运行时单测: ' + count + ' 项 · 通过 ' + count + ' · 失败 0');
}
run().catch(err => { console.error(err); process.exitCode = 1; });
