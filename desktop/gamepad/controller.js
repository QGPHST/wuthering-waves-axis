'use strict';
const GamepadRecording = require('../gamepad-recording');
const Model = require('../../js/gamepad-settings-model');
const { createActions, hint, actionId } = require('./actions');
const { expectedInputs, matchesInput } = require('../runtime/keymap');

function checkedProfile(prev, patch) {
  const invalid = () => { throw new Error('手柄设置无效'); };
  if (!patch || typeof patch !== 'object' || Array.isArray(patch)) invalid();
  for (const [key, value] of Object.entries(patch)) {
    if (!Object.hasOwn(Model.DEFAULTS, key) || typeof value !== typeof Model.DEFAULTS[key]) invalid();
    if (key === 'bindings') {
      if (!value || Array.isArray(value)) invalid();
      for (const [id, code] of Object.entries(value)) {
        if (!Object.hasOwn(Model.DEFAULT_BINDINGS, id)) invalid();
        if (id === 'switch' && (!Array.isArray(code) || code.length !== 3)) invalid();
        for (const item of id === 'switch' ? code : [code]) {
          if (typeof item !== 'string' || item.length > 16) invalid();
        }
      }
    }
  }
  const raw = { ...prev, ...patch, bindings: { ...prev.bindings, ...patch.bindings } };
  if (!Model.validate(raw).ok || !Model.DEVICE_MODES.includes(raw.device)) invalid();
  return Model.normalize(raw);
}

function createPadController({ service, Settings, Windows, runtime, recording, sendToOverlay }) {
  let profile = Model.normalize(Settings.get().inputFollow?.gamepad);
  let selected = '', devices = [], family = '', testing = false, active = false;
  let source = '', disconnected = false, actions = null, generation = 0;
  let lastBusy = '', lastDisplay = '', wasArmed = false;
  const recent = new Map();
  const pressed = new Set();
  const playing = () => ['running', 'armed'].includes(runtime.state);
  const busy = () => playing() || recording();
  const display = () => source ? source !== 'keyboard' : ['gamepad', 'mixed'].includes(profile.source);
  const padHint = (step, team) => display() ? hint(step, team, profile, family || profile.device) : null;
  Windows.setPadHint?.(padHint);
  runtime.padHint = step => padHint(step, runtime.team);

  function refreshDisplay(force = false) {
    const key = display() ? Model.resolveLegend(profile.legend, family || profile.device) : '';
    if (force || lastDisplay !== key) {
      lastDisplay = key;
      Windows.refreshAxis?.();
    }
  }
  function push(data) {
    const win = Windows.getMainWindow?.();
    if (win && !win.isDestroyed() && !win.webContents.isLoading()) win.webContents.send('gamepad:state', data);
  }
  function state() {
    const status = service.status();
    return { settings: profile, devices, selectedId: selected, available: status.available !== false,
      reason: status.message || '', playing: playing(), recording: recording(), disconnected, testing,
      pressed: testing ? [...pressed] : [] };
  }
  function displayState() {
    const current = service.status();
    const target = devices.find(d => selected ? d.sessionId === selected :
      profile.device === 'auto' || d.family === profile.device);
    return { settings: profile, available: current.available !== false,
      family: current.device?.family || target?.family || profile.device };
  }
  function rescan() {
    devices = service.list();
    if (selected) disconnected = !devices.some(d => d.sessionId === selected);
    else if (devices.length) disconnected = false;
    push(displayState());
    return state();
  }
  function release() {
    generation++;
    actions?.reset();
    actions = null;
    if (active || testing || !selected) service.stop(testing || !!selected);
    active = testing = false;
    pressed.clear();
    recent.clear();
  }
  function stopTest() {
    if (testing) release();
    return state();
  }
  function closePanel() {
    stopTest();
    if (!active && !selected) service.stop();
  }
  function duplicate(id, origin, at) {
    if (source !== 'mixed' || !id) return false;
    const last = recent.get(id);
    if (last && last.origin !== origin && Math.abs(at - last.at) <= 90) {
      recent.delete(id);
      return true;
    }
    recent.set(id, { origin, at });
    return false;
  }
  function keyboard(event, slot) {
    if (source === 'gamepad' && runtime.steps[runtime.index]?.type !== 'note') return;
    if (source === 'mixed' && event.type.endsWith('down')) {
      const current = runtime.steps[runtime.index];
      const id = slot ? 'switch' + slot : current && matchesInput(expectedInputs(current), event)
        ? actionId(current, runtime.team) : '';
      if (duplicate(id, 'keyboard', performance.now())) return;
    }
    if (slot) runtime.feedTeamSwitch(slot);
    else runtime.feed(event);
  }
  function onAction(e) {
    if (!active) return;
    const id = e.slot ? 'switch' + e.slot : e.action;
    if (recording()) {
      if (e.type !== 'down' || !duplicate(id, 'gamepad', e.at)) GamepadRecording.feed(e);
      return;
    }
    if (e.type === 'cancel' || runtime.state !== 'running') return;
    const current = runtime.steps[runtime.index];
    const target = current && runtime.padHint(current)?.binding === e.binding ? actionId(current, runtime.team) : id;
    if (e.type === 'down' && duplicate(target, 'gamepad', e.at)) return;
    runtime.feed({ type: 'pad-' + e.type, code: 'pad:' + e.binding, padBinding: e.binding, padElapsed: e.elapsed });
  }
  function onEvent(e) {
    if (e.type === 'devices') {
      devices = e.devices;
      if (testing) push({ devices });
    } else if (e.type === 'disconnect' || e.type === 'unavailable') {
      disconnected = true;
      if (active && recording()) {
        GamepadRecording.disconnect(e.at);
        actions?.reset();
        recent.clear();
        sendToOverlay('axis:warning', { kind: 'gamepad', message: '手柄已断开，请重新连接后继续' });
      } else if (active) {
        runtime.pause();
        sendToOverlay('axis:warning', { kind: 'gamepad', message: '手柄已断开，请重新连接后继续' });
      }
      stopTest();
      push({ disconnected: true, testing: false, pressed: [], triggers: { lt: 0, rt: 0 } });
    } else if (testing && Model.CODES.includes(e.code)) {
      if (e.type === 'down') pressed.add(e.code);
      if (e.type === 'up') pressed.delete(e.code);
      if (e.type === 'analog') push({ triggers: { [e.code]: e.value } });
      else push({ events: [{ type: e.type, code: e.code, value: e.value }], pressed: [...pressed] });
    } else if (active && (recording() || runtime.state === 'running')) {
      if (disconnected && e.type === 'down') {
        disconnected = false;
        push({ disconnected: false });
        sendToOverlay('axis:warning', { kind: 'gamepad', recovered: true, message: '手柄已重新连接，可以继续' });
      }
      actions.feed(e);
    }
  }
  function open(testMode) {
    const token = ++generation;
    const { press, release: threshold, device } = profile;
    const result = service.start({ press, release: threshold, device: selected || device, testMode }, event => {
      // SDL callbacks run inside a poll. Finish the native iteration before closing any handles.
      queueMicrotask(() => { if (generation === token) onEvent(event); });
    });
    if (!result.ok || !result.device) {
      generation++;
      service.stop(!!selected);
      return false;
    }
    disconnected = false;
    family = result.device.family;
    devices = result.devices;
    push(displayState());
    return true;
  }
  function startTest() {
    if (busy() || active) throw new Error('播放或录制中无法测试');
    if (!testing && !open(true)) throw new Error('请检查手柄连接或重新选择设备');
    testing = true;
    return state();
  }
  function selectDevice(id) {
    if (busy() || testing || typeof id !== 'string') throw new Error('当前无法切换手柄');
    const device = devices.find(d => d.sessionId === id);
    if (id && !device) throw new Error('设备已断开');
    selected = id;
    family = device?.family || '';
    push(displayState());
    disconnected = false;
    refreshDisplay();
    return state();
  }
  function save(patch) {
    if (busy()) throw new Error('请暂停播放或录制后修改手柄');
    const next = checkedProfile(profile, patch);
    Settings.patchChecked({ inputFollow: { gamepad: next } });
    profile = next;
    if (testing && ('press' in patch || 'release' in patch)) {
      const result = service.start({ press: next.press, release: next.release, testMode: true });
      if (!result.ok) stopTest();
    }
    source = '';
    refreshDisplay(true);
    push(displayState());
    // 空闲时只保存设置，不重启输入监听 / 停止 SDL；下一次播放会按新来源重新同步。
    return state();
  }
  function sync(run) {
    const flag = [playing(), recording()].join('/');
    if (lastBusy !== flag) {
      if (recording() || lastBusy.endsWith('/true')) source = '';
      lastBusy = flag;
      if (busy()) stopTest();
      push({ playing: playing(), recording: recording(), testing });
    }
    if (!run) {
      if (source || active) {
        release();
        runtime.resetInputs();
        if (runtime.state !== 'paused') source = '';
      }
      return 'keyboard';
    }
    if (active || source === 'keyboard' && runtime.state !== 'paused') {
      if (wasArmed && runtime.state === 'running') actions?.reset();
      wasArmed = runtime.state === 'armed';
      return source;
    }
    const wanted = source || profile.source;
    wasArmed = runtime.state === 'armed';
    source = wanted;
    if (wanted !== 'keyboard') {
      active = open(false);
      if (active) {
        actions = createActions(profile, onAction);
        if (wanted === 'auto') source = 'gamepad';
      } else if (wanted === 'gamepad') {
        disconnected = true;
        queueMicrotask(() => {
          if (!active && !recording() && playing() && source === 'gamepad') {
            runtime.pause();
            sendToOverlay('axis:warning', { kind: 'gamepad', message: '手柄不可用，请重新检测或切换到键鼠' });
          }
        });
      } else source = 'keyboard';
    }
    refreshDisplay();
    return source;
  }
  return { displayState, rescan, save, startTest, stopTest, selectDevice, closePanel, sync, keyboard,
    duplicateKeyboard: id => duplicate(id, 'keyboard', performance.now()),
    status: () => ({ source: source || profile.source, active, disconnected }),
    dispose() { release(); service.dispose(); } };
}

module.exports = { createPadController, checkedProfile };
