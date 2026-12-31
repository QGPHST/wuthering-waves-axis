'use strict';

const assert = require('node:assert/strict');
const { test } = require('node:test');
const register = require('../../desktop/ipc/record-ipc');
const Recorder = require('../../desktop/recorder');

function rig(t, { mode = 'needsElevation', target = 10, allowed = true, helperReason, countdownMs = 0 } = {}) {
  let authorization = null;
  let stopped = 0;
  let released = 0;
  let starts = 0;
  let options = null;
  let task = null;
  let overlayClosed;
  let active = 0;
  let keymap = {};
  let grantValid = false;
  const handlers = new Map();
  const messages = [];
  const main = { mainFrame: {}, isLoading: () => false, send: (channel, data) => messages.push({ channel, data }) };
  const mainSender = { sender: main, senderFrame: main.mainFrame };
  const contents = { mainFrame: {} };
  const sender = { sender: contents, senderFrame: contents.mainFrame };
  const calls = [];
  register({
    ipcMain: { handle: (name, fn) => handlers.set(name, fn) },
    Windows: { showOverlay() {}, hideOverlay() {}, setEditing() {}, getCurrentAxis() {},
      setOverlayClosedHook: cb => { overlayClosed = cb; },
      getMainWindow: () => ({ webContents: main, isDestroyed: () => false,
        isMinimized: () => false, show() {}, focus() {} }),
      getOverlayWindow: () => ({ webContents: contents }) },
    Settings: { get: () => ({ keymap }) },
    InputMonitor: { available: () => false },
    sendToOverlay: (_channel, state) => calls.push(state),
    recordOptions: { countdownMs },
    setTimeoutFn: fn => { task = fn; return 1; },
    clearTimeoutFn: () => { task = null; },
    captureBroker: {
      preflight: () => ({ status: mode, targetId: target, canAuthorize: allowed, helperReason }),
      authorize(args) {
        return new Promise(resolve => { authorization = { args, resolve }; });
      },
      isAuthorized: () => grantValid,
      start(args) {
        starts++;
        active++;
        assert.equal(active, 1);
        options = args;
        return () => { stopped++; active--; };
      },
      release() { released++; grantValid = false; }
    }
  });
  const call = (key, ...args) => {
    if (['start', 'stop', 'cancel'].includes(key) && !args.length) args = [sender, calls.at(-1)?.sessionId];
    return handlers.get('record:' + key)(...args);
  };
  const prepare = (data = {}) => call('prepare', mainSender, { team: ['a'], gameInput: true, ...data });
  const prepared = prepare();
  t.after(() => register.abortSession());
  return { prepared, prepare, call, sender, messages, closeOverlay: () => overlayClosed(),
    get active() { return active; }, get scheduled() { return task; },
    get pending() { return authorization; }, get starts() { return starts; },
    get stopped() { return stopped; }, get released() { return released; },
    get options() { return options; }, setMode(value) { mode = value; }, setTarget(value) { target = value; },
    setKeymap(value) { keymap = value; }, setGrant(value) { grantValid = value; },
    tick() { const run = task; task = null; run?.(); } };
}

test('permission mismatch does not start capture or implicitly request authorization', t => {
  const h = rig(t, { allowed: false });
  assert.deepEqual(h.prepared.status.permission, { status: 'needsElevation', canAuthorize: false });
  assert.equal(h.prepared.status.permissionTarget, undefined);
  assert.equal(h.call('start').ok, false);
  assert.equal(h.starts, 0);
  assert.equal(h.pending, null);
  assert.equal(h.call('status').phase, 'preparing');
});

test('failed helper checks report only safe actionable hints; authorization and recording remain blocked', t => {
  for (const [helperReason, expected] of [
    ['raw-fs-unavailable', /真实安装归档/], ['archive-read-failed', /真实安装归档/],
    ['unsafe-parent-launch', /启动方式/], ['unprotected-install', /安装位置/],
    ['archive-digest-mismatch', /完整性验证失败/], ['native-unavailable', /无法验证/],
    ['C:\\Users\\tester\\secret', /当前版本没有可用/]
  ]) {
    const h = rig(t, { allowed: false, helperReason });
    const prep = h.prepared.status;
    assert.equal(prep.permission.status, 'needsElevation');
    assert.equal(prep.permission.canAuthorize, false);
    if (helperReason.startsWith('C:')) assert.equal(prep.permission.helperNotice, undefined);
    else assert.match(prep.permission.helperNotice, expected);
    const checked = h.call('probe', h.sender, prep.sessionId).status;
    assert.match(checked.error, expected);
    assert.ok(!JSON.stringify(checked).includes('secret'));
    assert.equal(h.call('start').ok, false);
    assert.equal(h.starts, 0);
    h.call('cancel');
  }
});

test('only the overlay main frame and current session may request approval; denial stays in setup', async t => {
  const h = rig(t);
  const { sessionId } = h.prepared;
  assert.equal((await h.call('authorize', { ...h.sender, senderFrame: {} }, sessionId)).ok, false);
  assert.equal((await h.call('authorize', h.sender, sessionId + 1)).ok, false);
  assert.equal(h.pending, null);
  const answer = h.call('authorize', h.sender, sessionId);
  assert.equal(h.call('status').authorizing, true);
  assert.equal((await h.call('authorize', h.sender, sessionId)).ok, false);
  assert.equal(h.call('start').ok, false);
  h.pending.resolve({ status: 'denied' });
  assert.equal((await answer).ok, false);
  assert.equal(h.call('status').phase, 'preparing');
  assert.equal(h.call('status').authorizing, false);
  assert.equal(h.starts, 0);
});

test('approval is session and target bound and late answers after cancel are discarded', async t => {
  const h = rig(t);
  const { sessionId } = h.prepared;
  let answer = h.call('authorize', h.sender, sessionId);
  h.setTarget(11);
  h.pending.resolve({ status: 'ready' });
  assert.equal((await answer).ok, false);
  assert.equal(h.call('status').authorized, false);
  answer = h.call('authorize', h.sender, sessionId);
  const pending = h.pending;
  assert.equal(h.call('cancel').ok, true);
  assert.equal(pending.args.signal.aborted, true);
  pending.resolve({ status: 'ready' });
  assert.equal((await answer).ok, false);
  assert.equal(h.call('status').phase, 'idle');
  assert.equal(h.starts, 0);
  assert.ok(h.released >= 2);
});

test('permission unknown, no input and helper disconnect remain different states', t => {
  const h = rig(t, { mode: 'unknown', target: null });
  assert.equal(h.prepared.status.permission.status, 'unknown');
  assert.equal(h.call('start').ok, false);
  assert.equal(h.call('status').permission.status, 'unknown');
  assert.equal(h.starts, 0);
  h.setMode('compatible');
  h.setTarget(10);
  assert.equal(h.call('probe', h.sender, h.prepared.sessionId).status.permission.status, 'compatible');
  assert.equal(h.call('start').ok, true);
  h.options.onState({ state: 'noEvents' });
  assert.equal(h.call('status').capture.state, 'noEvents');
  assert.equal(h.call('status').gameInputFailed, false);
  h.options.onState({ state: 'disconnected' });
  assert.equal(h.call('status').capture.state, 'disconnected');
  assert.equal(h.call('status').gameInputFailed, true);
  h.call('cancel');
  assert.equal(h.stopped, 1);
});

test('a prepared authorization expires without recording and must be renewed', async t => {
  const h = rig(t);
  const { sessionId } = h.prepared;
  let answer = h.call('authorize', h.sender, sessionId);
  h.setGrant(true);
  h.pending.resolve({ status: 'ready' });
  assert.equal((await answer).ok, true);
  h.pending.args.onExpired();
  assert.equal(h.call('status').authorized, false);
  assert.match(h.call('status').error, /授权已过期/);
  assert.equal(h.call('start').ok, false);
  answer = h.call('authorize', h.sender, sessionId);
  h.setGrant(true);
  h.pending.resolve({ status: 'ready' });
  assert.equal((await answer).ok, true);
  h.setKeymap({ resonance: 'KeyJ' });
  assert.equal(h.call('start').ok, false);
  assert.equal(h.call('status').authorized, false);
  assert.equal(h.starts, 0);
});

test('a changed game process aborts countdown before input capture starts', t => {
  const h = rig(t, { mode: 'compatible', countdownMs: 100 });
  assert.equal(h.call('start').status.phase, 'countdown');
  h.setTarget(11);
  h.tick();
  const state = h.call('status');
  assert.equal(state.phase, 'preparing');
  assert.equal(state.permission.status, 'unknown');
  assert.match(state.error, /进程在倒计时期间已变化/);
  assert.equal(h.starts, 0);
});

test('authorization never starts capture before Start; session passes the target and bound keys', async t => {
  const h = rig(t);
  const { sessionId } = h.prepared;
  const answer = h.call('authorize', h.sender, sessionId);
  h.setGrant(true);
  assert.deepEqual(h.pending.args.codes, Recorder.previewRecordingBindings({}));
  assert.equal(h.pending.args.targetId, 10);
  assert.equal(Recorder.status().recording, false);
  h.pending.resolve({ status: 'ready' });
  assert.equal((await answer).ok, true);
  assert.equal(h.starts, 0);
  assert.equal(h.call('start').ok, true);
  assert.equal(h.starts, 1);
  assert.equal(h.options.targetId, 10);
  assert.ok(h.options.codes.includes('F9'));
  assert.ok(!h.options.codes.includes('KeyZ'));
  h.call('cancel');
  assert.equal(h.stopped, 1);
});

test('reject missing, malformed, stale and subframe commands before changing state', t => {
  const h = rig(t, { mode: 'compatible' });
  const id = h.prepared.sessionId;
  for (const cmd of ['start', 'stop', 'cancel', 'select-slot']) {
    for (const bad of [undefined, null, '', 0, -1, String(id), id + 1, NaN, 1.5, Number.MAX_SAFE_INTEGER + 1]) {
      assert.equal(h.call(cmd, h.sender, bad, 1).ok, false);
    }
    assert.equal(h.call(cmd, { ...h.sender, senderFrame: {} }, id, 1).ok, false);
  }
  assert.equal(h.call('prepare', {}, { team: ['b'] }).ok, false);
  assert.equal(h.call('status').phase, 'preparing');
  assert.equal(h.starts, 0);
});

test('mock recording can finish, cancel or close repeatedly without leaking a timer or subscription', t => {
  const h = rig(t, { mode: 'compatible', countdownMs: 100 });
  let prepared = h.prepared;
  let previousId = 0;
  let previousInput;
  let completed = 0;
  let captures = 0;
  for (let i = 0; i < 60; i++) {
    const id = prepared.sessionId;
    assert.ok(id > previousId);
    assert.equal(h.call('start').status.phase, 'countdown');
    assert.equal(typeof h.scheduled, 'function');
    const staleTick = h.scheduled;
    if (i % 3 === 0) {
      assert.equal(h.call('cancel').ok, true);
      assert.equal(h.scheduled, null);
    } else {
      h.tick();
      assert.equal(h.call('status').phase, 'recording');
      assert.equal(h.active, 1);
      captures++;
      assert.equal(h.call('status').count, 0);
      previousInput?.onEvent({ type: 'keydown', code: 'KeyE' });
      assert.equal(h.call('status').count, 0);
      h.options.onEvent({ type: 'keydown', code: 'KeyE' });
      assert.equal(h.call('status').count, 1);
      previousInput = h.options;
      if (i % 3 === 1) {
        assert.equal(h.call('stop').ok, true);
        const { channel, data } = h.messages.at(-2);
        assert.equal(channel, 'record:done');
        assert.equal(data.sessionId, id);
        assert.equal(data.steps.length, 1);
        completed++;
      } else {
        h.closeOverlay();
      }
    }
    assert.equal(h.call('status').phase, 'idle');
    assert.equal(h.scheduled, null);
    assert.equal(h.active, 0);
    assert.equal(h.pending, null);
    assert.equal(Recorder.status().recording, false);
    assert.equal(h.messages.filter(m => m.channel === 'record:done').length, completed);
    assert.equal(h.released, i + 1);
    previousId = id;
    if (i < 59) {
      prepared = h.prepare();
      staleTick();
      assert.equal(h.call('status').phase, 'preparing');
      assert.equal(h.call('status').sessionId, prepared.sessionId);
      assert.equal(h.scheduled, null);
    }
  }
  assert.equal(h.starts, captures);
  assert.equal(h.stopped, captures);
  assert.equal(completed, 20);
});


test('reopening setup preserves its identity; changing team retires the pending setup', async t => {
  const h = rig(t);
  const idA = h.prepared.sessionId;
  const answerA = h.call('authorize', h.sender, idA);
  const requestA = h.pending;
  const reopened = h.prepare({ sessionId: idA, startSlot: 0 });
  assert.equal(reopened.reused, true);
  assert.equal(reopened.sessionId, idA);
  assert.equal(reopened.status.startSlot, 0);
  assert.equal(requestA.args.signal.aborted, false);

  const replacement = h.prepare({ team: ['b'] });
  const idB = replacement.sessionId;
  assert.ok(idB > idA);
  assert.equal(requestA.args.signal.aborted, true);
  const answerB = h.call('authorize', h.sender, idB);
  const requestB = h.pending;
  const releases = h.released;
  requestA.resolve({ status: 'ready' });
  assert.equal((await answerA).ok, false);
  assert.equal(h.call('status').sessionId, idB);
  assert.equal(h.call('status').authorizing, true);
  assert.equal(requestB.args.signal.aborted, false);
  assert.equal(h.released, releases);
  h.setGrant(true);
  requestB.resolve({ status: 'ready' });
  assert.equal((await answerB).ok, true);
  assert.equal(h.call('start').ok, true);
  assert.equal(h.options.sessionId, idB);
  assert.equal(h.call('cancel').ok, true);
});

