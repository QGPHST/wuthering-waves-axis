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
const RecordIpc = require('./ipc/record-ipc');
const { expectedInputs, isInput } = require('./runtime/keymap');

const { createPadController } = require('./gamepad/controller');

function createRuntimeController({ Settings, Windows, sendToOverlay, service, inputBroker,
  platform = process.platform, arch = process.arch }) {
  let pad;
  let runtime = null;
  let mouseSwitchCache = null;
  let lease = null;
  let practiceConsumer = null;

  let serial = 0;
  let localPending = 0, localUnknown = false, observation = 0, previousEvidence = '', brokerGeneration = 0;
  const issued = new WeakMap();
  let retired = false;
  function observeRelease({ purpose } = {}) {
    if (purpose !== 'practice') return null;
    let remote = null;
    try { remote = inputBroker?.observeRelease?.({ purpose }); } catch { /* Unknown backend. */ }
    const valid = remote?.purpose === purpose && remote?.scope === 'broker-js' &&
      Number.isSafeInteger(remote.generation) && remote.generation >= 0 &&
      Number.isSafeInteger(remote.observation) && remote.observation >= 0 &&
      remote.sessionId === (serial || null) && remote.generation === brokerGeneration &&
      ['idle','active','draining','released','unknown'].includes(remote.state);
    const uncertain = !valid || localUnknown || remote.state === 'unknown';
    const busy = !!lease && !lease.terminal;
    const state = localPending ? 'draining' : uncertain ? 'unknown' : busy ? 'active' : remote.state;
    const count = key => valid && Number.isSafeInteger(remote[key]) && remote[key] >= 0 ? remote[key] : null;
    const counts = { owners: busy ? 1 : count('owners'), pending: localPending || count('pending'),
      connections:count('connections'), subscriptions:count('subscriptions'), timers:count('timers') };
    let currentRelease = false;
    try { currentRelease = valid && inputBroker.isCurrentRelease?.(remote, { purpose }) === true; } catch { /* Unknown. */ }
    const released = !uncertain && !busy && !localPending && currentRelease && remote.released === true &&
      Object.values(counts).every(n => n === 0);
    const signature = JSON.stringify([serial,state,counts,remote?.generation,remote?.observation,remote?.backend,remote?.reason,released,localUnknown]);
    if (signature !== previousEvidence) { observation++; previousEvidence = signature; }
    const snapshot = Object.freeze({ purpose, sessionId:serial || null,generation:serial,observation,state,
      scope:'runtime-practice-js',backend:valid ? remote.backend : 'unknown',released,globalReleased:false,
      ...counts,reason:uncertain ? 'uncertain-broker-release' : localPending ? 'runtime-close-pending' : remote.reason });
    issued.set(snapshot, { observation, serial });
    return snapshot;
  }
  function isCurrentRelease(snapshot, { purpose } = {}) {
    if (purpose !== 'practice') return false;
    const entry = snapshot && issued.get(snapshot), now = observeRelease({ purpose });
    return !retired && !!entry && entry.serial === serial && entry.observation === now.observation &&
      snapshot.released === true && now.released === true;
  }
  function stopLease(current) {
    const stop = current?.stop;
    if (!stop) return;
    current.stop = null;
    localPending++;
    try {
      const result = stop();
      if (result && typeof result.then === 'function') {
        localUnknown = true;
        Promise.resolve(result).catch(() => {});
      }
    } catch { localUnknown = true; }
    finally { localPending--; }
  }
  let compatibility = { state: 'idle', reason: '' };
  const supportsGameInput = platform === 'win32' && arch === 'x64' && !!inputBroker;
  const useGameInput = () => supportsGameInput && Settings.get().inputFollow?.gameCompatibility === true;
  const recordActive = () => Recorder.status().recording ||
    (typeof RecordIpc.isActive === 'function' && RecordIpc.isActive());

  function inputFollowStatus() {
    const saved = Settings.get().inputFollow || {};
    const monitor = InputMonitor.status();
    const requested = !!saved.enabled;
    const gamepad = pad.status();
    const gameCompatibility = useGameInput();
    const gameMode = gameCompatibility && gamepad.source !== 'gamepad';
    const keyboardAvailable = monitor.canStart ?? monitor.available;
    const available = (gameMode ? !!inputBroker : keyboardAvailable) ||
      (gamepad.source !== 'keyboard' && (gamepad.source === 'gamepad' || gamepad.active));
    const ready = compatibility.state === 'ready' || compatibility.state === 'noEvents';
    return {
      requested, gameCompatibility,
      active: requested && available && (!runtime || runtime.mode === 'input'),
      available, gamepad, keyboardAvailable, keyboardReady: !gameMode && monitor.running,
      keyboardReason: gameMode ? '' : monitor.reason || '',
      running: (gameMode ? ready : monitor.running) || gamepad.active,
      backend: gameMode ? (gamepad.active ? 'Raw Input + SDL3' : 'Raw Input') :
        (gamepad.active ? 'SDL3' : monitor.backend),
      error: gameMode ? compatibility.reason : monitor.error,
      compatibility: gameMode ? compatibility.state : 'off',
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
    if (lease && useGameInput()) syncMonitor();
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

  function releaseGameInput() {
    const current = lease;
    lease = null;
    compatibility = { state: 'idle', reason: '' };
    if (current) {
      runtime.resetKeyboardInputs();
      stopLease(current);
    }
  }

  function syncGameInput() {
    const includeMousePosition = currentMouseSwitch().enabled;
    const codes = [...new Set([
      ...runtime.startupSteps.flatMap(expectedInputs), ...runtime.loopSteps.flatMap(expectedInputs),
      runtime.keymap.note, ...(includeMousePosition ? ['Mouse0'] : [])
    ].filter(isInput))].sort();
    const key = JSON.stringify([includeMousePosition, codes]);
    if (lease?.key === key || localPending) return;
    releaseGameInput();
    if (localPending) return;
    try { if (inputBroker?.observeRelease?.({ purpose: 'practice' })?.state === 'draining') return; }
    catch { localUnknown = true; return; }
    InputMonitor.stop();
    const current = { key, stop: null, id: ++serial, ready: false, terminal: false };
    lease = current;

    function state(next, reason = '', terminal = false) {
      if (lease !== current || current.terminal) return;
      const ready = next === 'ready' || next === 'noEvents';
      if (current.ready && !ready) runtime.resetKeyboardInputs();
      current.ready = ready;
      current.terminal = terminal;
      if (terminal) {
        runtime.resetKeyboardInputs();
        stopLease(current);
      }
      if (compatibility.state === next && compatibility.reason === reason) return;
      compatibility = { state: next, reason };
      sendToOverlay('axis:monitor', inputFollowStatus());
      const message = ({
        needsElevation: '游戏权限高于当前应用。键鼠跟练未开始。请完全退出 WWAxis 后重新启动并确认 Windows 授权。',
        unknown: '无法确认鸣潮的权限。键鼠跟练未开始，请确认游戏已启动后重试。',
        unsupported: '当前环境无法使用鸣潮兼容跟练。可返回设置使用普通跟练。',
        backendError: '鸣潮兼容跟练未能读取键鼠输入。请停止后重试，或切回普通跟练。',
        disconnected: '鸣潮兼容跟练的键鼠连接已中断。请停止后重试。',
        waitingFocus: '请切回鸣潮窗口以继续键鼠跟练。'
      })[next];
      if (message) sendToOverlay('axis:warning', { kind: 'keyboard-compatibility', message });
    }

    try {
      const permission = inputBroker?.preflight({ purpose: 'practice' }) || { status: 'unsupported' };
      if (permission.status !== 'compatible') {
        state(permission.status || 'unknown', permission.reason, true);
        return;
      }
      state('starting');
      localPending++;
      let stop;
      try { stop = inputBroker.start({
        purpose: 'practice', sessionId: current.id, codes, targetId: permission.targetId,
        win: Windows.getOverlayWindow?.(), includeMousePosition,
        onEvent(event) {
          if (lease !== current || !current.ready || recordActive()) return;
          if (runtime.state !== 'running') return;
          pad.keyboard(event, detectTeamClick(event));
        },
        onFocus(focused) {
          if (!focused) state('waitingFocus');
        },
        onError() { state('backendError', '', true); },
        onState(status) {
          state(status.state, status.reason, status.state === 'backendError' || status.state === 'disconnected');
        }
      }); } finally { localPending--; }
      if (typeof stop !== 'function') throw new Error('Invalid input subscription');
      try {
        const proof = inputBroker?.observeRelease?.({ purpose: 'practice' });
        if (proof?.sessionId === current.id && Number.isSafeInteger(proof.generation)) brokerGeneration = proof.generation;
      } catch { localUnknown = true; }
      current.stop = stop;
      if (lease !== current || current.terminal) stopLease(current);
    } catch {
      state('backendError', '', true);
    }
  }

  function syncMonitor() {
    practiceConsumer = null;
    if (!runtime || retired) return;
    // 录制生命周期（准备 / 倒计时 / 录制）由 record-ipc 独占输入监听
    if (recordActive()) {
      releaseGameInput();
      return;
    }
    const active = runtime.mode === 'input' &&
      (runtime.state === 'running' || runtime.state === 'armed');

    const source = pad.sync(active);
    if (!active) {
      releaseGameInput();
      InputMonitor.stop();
      return;
    }
    if (useGameInput() && source !== 'gamepad') {
      syncGameInput();
      return;
    }
    releaseGameInput();
    // Gamepad-only uses the existing hook only for an explicit manual confirmation.
    if (source === 'gamepad' && runtime.steps[runtime.index]?.type !== 'note') {
      InputMonitor.stop();
      return;
    }
    const consume = event => {
      if (practiceConsumer !== consume || recordActive()) return;
      const slot = detectTeamClick(event);
      if (practiceConsumer === consume) pad.keyboard(event, slot);
    };
    practiceConsumer = consume;
    if (InputMonitor.start(consume) || practiceConsumer !== consume) return;
    practiceConsumer = null;
    if (source !== 'gamepad' && !pad.status().active) {
      runtime.setMode('timed');
      sendToOverlay('axis:monitor', inputFollowStatus());
    }
  }

  function applyInputFollow(requested) {
    const want = !!requested;
    const available = useGameInput() || pad.status().source !== 'keyboard' || InputMonitor.available();

    runtime.setMode(want && available ? 'input' : 'timed');
    if (!recordActive()) {
      if (!want || !available) {
        practiceConsumer = null;
        releaseGameInput();
        InputMonitor.stop();
      }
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
      recording: recordActive });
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

    // 录制持有输入监听时，播放命令不能把状态机推进到 armed / running。
    if (recordActive()) return Object.assign({}, runtime.snapshot(), { monitor: inputFollowStatus() });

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
    observeRelease,
    isCurrentRelease,
    dispose: () => {
      retired = true;
      const owned = practiceConsumer !== null;
      practiceConsumer = null;
      if (owned && !recordActive()) InputMonitor.stop();
      releaseGameInput();
      pad?.dispose();
      if (runtime) runtime.dispose();
    }
  };
}

module.exports = { createRuntimeController };
