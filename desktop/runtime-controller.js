/* ============================================================
 * 运行时控制器 · 播放状态机 / 输入跟随 / 鼠标切人
 *
 * 从 desktop/main.js 抽出的装配逻辑，主进程入口只负责生命周期。
 * ============================================================ */

const { screen } = require('electron');
const InputMonitor = require('./input-monitor');
const Recorder = require('./recorder');
const TeamSlot = require('./team-slot');
const { AxisRuntime } = require('./axis-runtime');

const { createPadController } = require('./gamepad/controller');

function createRuntimeController({ Settings, Windows, sendToOverlay, service }) {
  let pad;
  let runtime = null;
  let mouseSwitchCache = null;

  function inputFollowStatus() {
    const saved = Settings.get().inputFollow || {};
    const monitor = InputMonitor.status();
    const requested = !!saved.enabled;
    const gamepad = pad.status();
    const available = monitor.available || gamepad.source !== 'keyboard';
    return {
      requested,
      active: requested && available,
      available, gamepad,
      running: monitor.running || gamepad.active,
      backend: gamepad.active ? 'SDL3' : monitor.backend,
      error: monitor.error,
      mouseSwitch: currentMouseSwitch(),
      mode: runtime ? runtime.mode : 'timed'
    };
  }

  function currentMouseSwitch() {
    if (!mouseSwitchCache) {
      mouseSwitchCache = TeamSlot.normalizeMouseSwitch(
        (Settings.get().inputFollow || {}).mouseSwitch
      );
    }
    return mouseSwitchCache;
  }

  function saveMouseSwitch(patch) {
    const next = TeamSlot.normalizeMouseSwitch(Object.assign({}, currentMouseSwitch(), patch || {}));
    Settings.patch({ inputFollow: { mouseSwitch: next } });
    mouseSwitchCache = next;
    return next;
  }

  function toDipPoint(event) {
    const raw = { x: Math.round(event.x), y: Math.round(event.y) };
    if (!Number.isFinite(raw.x) || !Number.isFinite(raw.y)) return null;
    try {
      if (typeof screen.screenToDipPoint === 'function') {
        const point = screen.screenToDipPoint(raw);
        if (point && Number.isFinite(point.x) && Number.isFinite(point.y)) return point;
      }
    } catch (err) { /* 老版本 Electron 没有该 API */ }
    return raw;
  }

  function detectTeamClick(event) {
    const config = currentMouseSwitch();
    if (!config.enabled) return 0;
    if (!event || event.type !== 'mousedown' || event.code !== 'Mouse0') return 0;

    const point = toDipPoint(event);
    if (!point) return 0;

    let display = null;
    try {
      display = screen.getDisplayNearestPoint(point);
    } catch (err) { /* 忽略 */ }
    if (!display || !display.bounds) return 0;
    return TeamSlot.detectTeamSlot(point, display.bounds, config);
  }

  function syncMonitor() {
    if (!runtime) return;
    // 录制期间由 record-ipc 独占只读监听，播放状态切换不得停止它
    if (Recorder.status().recording) return;
    const active = runtime.mode === 'input' &&
      (runtime.state === 'running' || runtime.state === 'armed');

    const source = pad.sync(active);
    if (!active) {
      InputMonitor.stop();
      return;
    }
    // Gamepad-only uses the existing hook only for an explicit manual confirmation.
    if (source === 'gamepad' && runtime.steps[runtime.index]?.type !== 'note') {
      InputMonitor.stop();
      return;
    }
    if (!InputMonitor.start(event => pad.keyboard(event, detectTeamClick(event))) &&
        source !== 'gamepad' && !pad.status().active) {
      runtime.setMode('timed');
      sendToOverlay('axis:monitor', inputFollowStatus());
    }
  }

  function applyInputFollow(requested) {
    const want = !!requested;
    const available = pad.status().source !== 'keyboard' || InputMonitor.available();

    runtime.setMode(want && available ? 'input' : 'timed');
    if (!Recorder.status().recording) {
      if (!want || !available) InputMonitor.stop();
      else syncMonitor();
    }

    const status = inputFollowStatus();
    sendToOverlay('axis:monitor', status);
    return status;
  }

  function initRuntime() {
    const saved = Settings.get();
    runtime = new AxisRuntime(Object.assign({
      countdownMs: 3000,
      keymap: saved.keymap
    }, saved.play || {}));

    pad = createPadController({ service: service || require('./gamepad/service').createGamepadService(),
      Settings, Windows, runtime, sendToOverlay,
      recording: () => Recorder.status().recording });
    runtime.on('state', snapshot => {
      syncMonitor();
      sendToOverlay('axis:state', Object.assign({}, snapshot, {
        monitor: inputFollowStatus()
      }));
    });
    runtime.on('progress', payload => sendToOverlay('axis:progress', payload));
    runtime.on('countdown', payload => sendToOverlay('axis:countdown', payload));
    runtime.on('warning', payload => sendToOverlay('axis:warning', payload));

    runtime.load(Windows.getCurrentAxis());
    applyInputFollow((Settings.get().inputFollow || {}).enabled);
  }

  function handleRuntimeControl(action, value) {
    if (!runtime) return null;

    switch (action) {
      case 'start':
        runtime.load(Windows.getCurrentAxis());
        runtime.start();
        break;
      case 'pause': runtime.pause(); break;
      case 'resume': runtime.resume(); break;
      case 'stop': runtime.stop(); break;
      case 'next': runtime.next(); break;
      case 'prev': runtime.prev(); break;
      case 'jump':
        if (value && typeof value === 'object') runtime.jumpTo(value.phase, value.index);
        break;
      case 'anchor':
        if (typeof value === 'string') runtime.jumpToAnchor(value);
        break;
      case 'set-var':
        if (value && typeof value === 'object') runtime.setVariable(value.name, value.value);
        break;
      case 'restart': {
        const wasState = runtime.state;
        const axis = Windows.getCurrentAxis();
        runtime.load(axis);
        runtime.start();
        // 倒计时中重启保持重新倒计时，不能先跳步把 armed 变成 paused
        if (wasState !== 'armed') {
          runtime.jumpTo(
            axis && axis.startupSteps && axis.startupSteps.length ? 'startup' : 'loop',
            0
          );
          if (wasState === 'running' && runtime.state === 'paused') runtime.resume();
        }
        break;
      }
      case 'set-loop': runtime.setLoop(!!value); break;
      default: break;
    }

    return Object.assign({}, runtime.snapshot(), { monitor: inputFollowStatus() });
  }

  return {
    initRuntime,
    handleRuntimeControl,
    inputFollowStatus,
    applyInputFollow,
    saveMouseSwitch,
    currentMouseSwitch,
    getRuntime: () => runtime,
    getPad: () => pad,
    dispose: () => {
      pad?.dispose();
      if (runtime) runtime.dispose();
    }
  };
}

module.exports = { createRuntimeController };
