'use strict';

const assert = require('node:assert/strict');
const Module = require('node:module');
const { AxisRuntime } = require('../../desktop/axis-runtime');
const filename = require.resolve('../../desktop/runtime-controller');
let recordActive = false;
let conversions = 0;
let legacy = false;
const edges = [];
const originalLoad = Module._load;
let createRuntimeController;
try {
  Module._load = function (id, parent, ...rest) {
    if (parent?.filename === filename) {
      if (id === 'electron') return { screen: {
        screenToDipPoint({ x, y }) { conversions++; return { x: x / 2, y: y / 2 }; },
        getDisplayNearestPoint() { return { bounds: { x: 0, y: 0, width: 1000, height: 1000 } }; }
      } };
      if (id === './input-monitor') return {
        available: () => true, status: () => ({ available: true, running: legacy }),
        start: () => (legacy = true), stop: () => { legacy = false; }
      };
      if (id === './ipc/record-ipc') return { isActive: () => recordActive };
      if (id === './gamepad/controller') return { createPadController({ runtime, Settings }) {
        const source = () => Settings.get().inputFollow.source || 'keyboard';
        return { status: () => ({ source: source(), active: source() !== 'keyboard' }), sync: source, dispose() {},
          keyboard(event, slot) { edges.push({ event, slot }); if (slot) runtime.feedTeamSwitch(slot); else runtime.feed(event); } };
      } };
    }
    return originalLoad.call(this, id, parent, ...rest);
  };
  ({ createRuntimeController } = require(filename));
} finally {
  Module._load = originalLoad;
}

const defaults = {
  inputFollow: { enabled: true, gameCompatibility: true, mouseSwitch: { enabled: true } },
  play: { countdownMs: 0, normalRepeatMs: 150, heavyHoldMs: 300, loop: false }
};
const axis = { team: ['a', 'b'], loopSteps: [
  { type: 'skill', action: 'normal', charId: 'a', input: 'Ctrl+Mouse0' },
  { type: 'skill', action: 'normal', charId: 'a', input: 'Ctrl+Mouse0' },
  { type: 'skill', action: 'heavy', charId: 'a', input: 'Mouse3' },
  { type: 'note', text: 'confirm', input: 'F10' }
] };

function rig({ status = 'compatible', settings = structuredClone(defaults), syncError,
  platform = 'win32', arch = 'x64' } = {}) {
  const notices = [], callers = [];
  let stopped = 0;
  const controller = createRuntimeController({
    Settings: { get: () => settings, patch: next => Object.assign(settings.inputFollow, next.inputFollow) },
    Windows: { getCurrentAxis: () => axis, getOverlayWindow: () => ({}) },
    sendToOverlay: (topic, payload) => notices.push({ topic, payload }),
    service: {}, platform, arch,
    inputBroker: {
      preflight(opts) { assert.equal(opts.purpose, 'practice'); return { status, targetId: 123 }; },
      start(opts) {
        callers.push(opts);
        if (syncError) opts.onError();
        return () => { stopped++; };
      }
    }
  });
  controller.initRuntime();
  const runtime = controller.getRuntime();
  assert.ok(runtime instanceof AxisRuntime);
  return { callers, controller, runtime, notices, stopped: () => stopped };
}

{
  const r = rig();
  try {
    r.controller.handleRuntimeControl('start');
    assert.equal(r.callers.length, 1);
    r.runtime.restorePlaybackState('running');
    const wire = r.callers[0];
    assert.equal(wire.purpose, 'practice');
    assert.equal(wire.targetId, 123);
    assert.equal(wire.includeMousePosition, true);
    assert.ok(wire.codes.includes('Ctrl+Mouse0') && wire.codes.includes('Mouse3') && wire.codes.includes('F10'));
    assert.equal(legacy, false);
    wire.onState({ state: 'ready' });
    const down = { type: 'mousedown', code: 'Mouse0', ctrlKey: true, x: 50, y: 50 };
    wire.onEvent(down);
    assert.equal(edges.at(-1).event, down);
    assert.equal(conversions, 1);
    assert.equal(r.runtime.index, 1);
    assert.ok(r.runtime._normalRepeat);
    wire.onFocus(false);
    assert.equal(r.runtime._held.size, 0);
    assert.equal(r.runtime._normalRepeat, null);
    assert.equal(r.controller.inputFollowStatus().compatibility, 'waitingFocus');
    const edgeCount = edges.length;
    wire.onEvent(down);
    assert.equal(edges.length, edgeCount);
    wire.onState({ state: 'ready' });
    wire.onState({ state: 'disconnected' });
    assert.equal(r.stopped(), 1);
    assert.equal(r.runtime.mode, 'input');
    assert.equal(r.controller.inputFollowStatus().compatibility, 'disconnected');
    wire.onState({ state: 'ready' });
    wire.onEvent(down);
    assert.equal(edges.length, edgeCount);
    r.controller.handleRuntimeControl('stop');
    assert.equal(r.stopped(), 1);
  } finally { r.controller.dispose(); }
}

for (const status of ['needsElevation', 'unknown', 'unsupported']) {
  const r = rig({ status });
  try {
    r.controller.handleRuntimeControl('start');
    assert.equal(r.callers.length, 0);
    assert.equal(legacy, false);
    assert.equal(r.runtime.mode, 'input');
    assert.equal(r.controller.inputFollowStatus().compatibility, status);
    assert.ok(r.notices.some(item => item.topic === 'axis:warning'));
  } finally { r.controller.dispose(); }
}

{
  const r = rig({ syncError: true });
  try {
    r.controller.handleRuntimeControl('start');
    assert.equal(r.controller.inputFollowStatus().compatibility, 'backendError');
    assert.equal(r.stopped(), 1);
  } finally { r.controller.dispose(); }
}

{
  const r = rig();
  try {
    recordActive = true;
    r.controller.handleRuntimeControl('start');
    assert.equal(r.callers.length, 0);
    recordActive = false;
    r.controller.handleRuntimeControl('start');
    assert.equal(r.callers.length, 1);
    r.controller.handleRuntimeControl('pause');
    assert.equal(r.stopped(), 1);
    r.controller.handleRuntimeControl('resume');
    assert.equal(r.callers.length, 2);
  } finally { recordActive = false; r.controller.dispose(); }
}

for (const preference of [{ gameCompatibility: false }, { source: 'gamepad' }]) {
  const settings = { ...defaults, inputFollow: { ...defaults.inputFollow, ...preference } };
  const r = rig({ settings });
  try {
    r.controller.handleRuntimeControl('start');
    assert.equal(r.callers.length, 0);
    assert.equal(legacy, preference.gameCompatibility === false);
  } finally { r.controller.handleRuntimeControl('stop'); r.controller.dispose(); }
}

{
  const settings = structuredClone(defaults);
  settings.inputFollow.source = 'mixed';
  const r = rig({ settings });
  try {
    r.controller.handleRuntimeControl('start');
    r.runtime.restorePlaybackState('running');
    const wire = r.callers[0];
    wire.onState({ state: 'ready' });
    r.runtime.feed({ type: 'pad-down', code: 'pad:west', padBinding: 'west' });
    wire.onEvent({ type: 'mousedown', code: 'Mouse0', ctrlKey: true });
    assert.equal(r.runtime._held.has('Mouse0'), true);
    assert.equal(r.runtime._held.has('pad:west'), true);
    wire.onFocus(false);
    assert.equal(r.runtime._held.has('Mouse0'), false);
    assert.equal(r.runtime._held.has('pad:west'), true);
    assert.equal(r.controller.inputFollowStatus().backend, 'Raw Input + SDL3');
  } finally { r.controller.dispose(); }
}

{
  const r = rig();
  try {
    r.controller.handleRuntimeControl('start');
    r.runtime.restorePlaybackState('running');
    const wire = r.callers[0];
    wire.onState({ state: 'ready' });
    wire.onState({ state: 'noEvents', reason: 'waitingInput' });
    assert.equal(r.controller.inputFollowStatus().compatibility, 'noEvents');
    assert.equal(r.controller.inputFollowStatus().running, true);
    assert.equal(r.controller.inputFollowStatus().gameCompatibility, true);
    wire.onEvent({ type: 'mousedown', code: 'Mouse0', ctrlKey: true });
    assert.ok(r.runtime._normalRepeat);
    // 兼容后端提前释放组合键时可发逻辑 Mouse0-up；随后的物理 up 不会重启计时。
    wire.onEvent({ type: 'mouseup', code: 'Mouse0', ctrlKey: false });
    assert.equal(r.runtime._held.has('Mouse0'), false);
    assert.equal(r.runtime._normalRepeat, null);
    wire.onEvent({ type: 'mouseup', code: 'Mouse0' });
    assert.equal(r.runtime.index, 1);
  } finally { r.controller.dispose(); }
}

for (const environment of [{ platform: 'darwin' }, { platform: 'linux' }, { arch: 'arm64' }]) {
  const settings = structuredClone(defaults);
  const r = rig({ ...environment, settings });
  try {
    r.controller.handleRuntimeControl('start');
    assert.equal(r.callers.length, 0);
    assert.equal(legacy, true);
    assert.equal(r.controller.inputFollowStatus().compatibility, 'off');
    assert.equal(r.controller.inputFollowStatus().gameCompatibility, false);
    assert.equal(settings.inputFollow.gameCompatibility, true);
  } finally {
    r.controller.handleRuntimeControl('stop');
    r.controller.dispose();
  }
}

// Existing monitor snapshots are the only production input to this renderer model.
const vm = require('node:vm');
const fs = require('node:fs');
const view = vm.runInNewContext(
  fs.readFileSync(require.resolve('../../js/app-practice-permission'), 'utf8') + '\nAppPracticePermission'
);
const base = { requested: true, gameCompatibility: true, active: true, mode: 'input' };
for (const status of ['idle', 'starting', 'waitingFocus', 'ready', 'noEvents', 'needsElevation',
  'unknown', 'unsupported', 'backendError', 'disconnected']) {
  const result = view.describe({ ...base, compatibility: status });
  assert.equal(result.status, status);
  assert.equal(result.keyboardReady, ['ready', 'noEvents'].includes(status));
  assert.equal(result.warning, !['idle', 'starting', 'ready', 'noEvents'].includes(status));
}
assert.equal(view.describe({ ...base, requested: false, compatibility: 'needsElevation' }), null);
assert.equal(view.describe({ ...base, compatibility: 'off' }), null);
assert.equal(view.describe({ ...base, gamepad: { source: 'gamepad', active: true } }), null);
const mixed = view.describe({ ...base, compatibility: 'disconnected', gamepad: { source: 'mixed', active: true } });
assert.equal(mixed.keyboardReady, false);
assert.equal(mixed.gamepad, true);
assert.equal(view.describe({ ...base, error: 'compatible' }).keyboardReady, false);

// Test-only proposal: never imported by production and no system authorization.
function fakeConsent() {
  let ordinal = 0;
  let state = 'idle';
  let pending = null;
  return {
    request() {
      state = 'confirm';
      return { id: ++ordinal, message: '只读取鸣潮前台已绑定操作；停止跟练后辅助进程退出。' };
    },
    confirm(id) {
      if (id !== ordinal || state !== 'confirm') return false;
      state = 'waiting';
      pending = id;
      return true;
    },
    reply(id, outcome) {
      if (pending !== id || state !== 'waiting') return false;
      pending = null;
      state = outcome;
      return true;
    },
    end(outcome) { pending = null; state = outcome; },
    status: () => state
  };
}
const consent = fakeConsent();
const old = consent.request();
assert.match(old.message, /只读取.*前台.*停止.*退出/);
assert.equal(consent.status(), 'confirm');
assert.equal(consent.reply(old.id, 'ready'), false);
assert.equal(consent.confirm(old.id), true);
assert.equal(consent.status(), 'waiting');
consent.end('cancelled');
assert.equal(consent.reply(old.id, 'ready'), false);
assert.equal(consent.status(), 'cancelled');
for (const reason of ['denied', 'expired', 'ready']) {
  const current = consent.request();
  assert.equal(consent.confirm(current.id), true);
  assert.equal(consent.reply(old.id, 'ready'), false);
  assert.equal(consent.reply(current.id, reason), true);
  assert.equal(consent.status(), reason);
}
consent.end('disconnected');
assert.equal(consent.status(), 'disconnected');
assert.equal(consent.reply(old.id, 'ready'), false);
console.log('practice compatibility: passed (runtime, renderer states and mock consent)');
