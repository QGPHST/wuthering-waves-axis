'use strict';

// Read-only gamepad background service. Keeps NO unconditional high-frequency timer:
// idle 250ms (no device / waiting reconnect), active 8ms (selected device), stopped after stop().

const Parse = require('./parse');
const Native = require('./native');
const {
  LIMITS,
  readableMessage,
  normalizeClock,
  normalizePollMs,
  normalizeStartCall
} = require('./options');
const { createDeviceSession } = require('./session');
const { pollAndEnumerate, createCatalog } = require('./catalog');

const DEFAULT_IDLE_POLL_MS = LIMITS.idlePollMs;
const DEFAULT_ACTIVE_POLL_MS = LIMITS.activePollMs;
const DEFAULT_ANALOG_INTERVAL_MS = LIMITS.analogIntervalMs;
const MIN_ANALOG_INTERVAL_MS = LIMITS.minAnalogMs;
const MAX_ANALOG_INTERVAL_MS = LIMITS.maxAnalogMs;

function createGamepadService(deps) {
  const source = deps && typeof deps === 'object' ? deps : {};
  const clock = normalizeClock(source.clock);
  const activePollMs = normalizePollMs(source.activePollMs, DEFAULT_ACTIVE_POLL_MS);
  const idlePollMs = normalizePollMs(source.idlePollMs, DEFAULT_IDLE_POLL_MS);
  const nativeOptions = source.native && typeof source.native === 'object' ? source.native : {};
  let loadNativeFn = typeof source.loadNative === 'function' ? source.loadNative : null;
  let sdl = source.sdl && typeof source.sdl === 'object' ? source.sdl : null;
  let session = null;
  let loadFailure = null;
  let initialized = false;
  let started = false;
  let disposed = false;
  let state = 'stopped';
  let emit = null;
  let timer = null;
  let requestedDevice = 'auto';
  let press = Parse.DEFAULT_PRESS;
  let release = Parse.DEFAULT_RELEASE;
  let testMode = false;
  let analogIntervalMs = DEFAULT_ANALOG_INTERVAL_MS;
  let awaitingReconnect = false;
  let lostSignature = null;
  let epoch = 0;
  let runtimeReason = null;
  let runtimeMessage = null;

  const catalog = createCatalog(() => session);
  if (sdl) session = createDeviceSession(sdl);

  function nowMs() {
    const value = Number(clock.now());
    return Number.isFinite(value) ? value : 0;
  }

  function clearTimer() {
    if (timer === null) return;
    const current = timer;
    timer = null;
    try {
      clock.clearTimeout(current);
    } catch (err) {
      // Timer cleanup is best effort.
    }
  }

  function emitSafe(event) {
    if (typeof emit !== 'function') return;
    try {
      emit(event);
    } catch (err) {
      // A broken UI listener must never break the read-only polling loop.
    }
  }

  function selectedDescriptor() {
    return session ? session.getDescriptor() : null;
  }

  function selectedId() {
    const desc = selectedDescriptor();
    return desc ? desc.sessionId : null;
  }

  function failureResult(code, message) {
    const desc = selectedDescriptor();
    return {
      ok: false,
      available: !!(sdl && (started || initialized)),
      state: disposed ? 'disposed' : (started ? state : 'unavailable'),
      device: desc ? Object.assign({}, desc) : null,
      devices: catalog.list(),
      selectedId: desc ? desc.sessionId : null,
      code,
      message
    };
  }

  function successResult() {
    const desc = selectedDescriptor();
    return {
      ok: true,
      available: true,
      state,
      device: desc ? Object.assign({}, desc) : null,
      devices: catalog.list(),
      selectedId: desc ? desc.sessionId : null,
      code: null,
      message: null
    };
  }

  function ensureSdl() {
    if (sdl) return { ok: true, sdl };
    if (loadFailure) return loadFailure;
    try {
      const result = loadNativeFn ? loadNativeFn(nativeOptions) : Native.createNativeSdl(nativeOptions);
      if (!result || result.ok !== true || !result.sdl) {
        loadFailure = {
          ok: false,
          code: (result && result.code) || 'sdl_unavailable',
          message: (result && result.message) || '手柄原生组件不可用'
        };
        return loadFailure;
      }
      sdl = result.sdl;
      session = createDeviceSession(sdl);
      return { ok: true, sdl };
    } catch (err) {
      loadFailure = {
        ok: false,
        code: (err && err.code) || 'sdl_unavailable',
        message: readableMessage(err, '手柄原生组件不可用')
      };
      return loadFailure;
    }
  }

  function ensureInitialized() {
    if (disposed) return { ok: false, code: 'disposed', message: '手柄服务已销毁' };
    const loaded = ensureSdl();
    if (!loaded.ok) return loaded;
    if (initialized) return { ok: true };
    let okInit;
    try {
      okInit = sdl.init();
    } catch (err) {
      return {
        ok: false,
        code: (err && err.code) || 'init_failed',
        message: readableMessage(err, '手柄子系统初始化失败')
      };
    }
    if (okInit === false) return { ok: false, code: 'init_failed', message: '手柄子系统初始化失败' };
    initialized = true;
    epoch = epoch >= 999999999 ? 1 : epoch + 1;
    if (session) session.close();
    catalog.reset();
    awaitingReconnect = false;
    lostSignature = null;
    return { ok: true };
  }

  function emitDevices(at, force) {
    if (typeof emit !== 'function') return;
    const selected = selectedId();
    const devices = catalog.takeChanged(selected, !!force);
    if (!devices) return;
    emitSafe({ type: 'devices', sessionId: selected, at, devices });
  }

  function openSelection(desc) {
    session.open(desc, press, release);
  }

  function degrade(err, at) {
    const code = err && err.code ? String(err.code) : 'runtime_error';
    const message = readableMessage(err, '手柄服务运行异常，已降级');
    clearTimer();
    if (session) session.close();
    awaitingReconnect = false;
    lostSignature = null;
    if (sdl && typeof sdl.quit === 'function') {
      try {
        sdl.quit();
      } catch (cleanupErr) {
        // Ignore SDL cleanup errors while degrading.
      }
    }
    initialized = false;
    started = false;
    state = 'unavailable';
    runtimeReason = code;
    runtimeMessage = message;
    const time = Number.isFinite(at) ? at : nowMs();
    emitSafe({ type: 'unavailable', sessionId: null, at: time, reason: code, message });
    emit = null;
  }

  function pickByPreference(descriptors, preference) {
    if (preference === 'auto') return descriptors.length ? descriptors[0] : null;
    if (Parse.FAMILIES.includes(preference)) {
      return descriptors.find(desc => desc.family === preference) || null;
    }
    return null;
  }

  function scheduleNext() {
    if (!started || disposed || timer !== null) return;
    const delay = session && session.isOpen() ? activePollMs : idlePollMs;
    timer = clock.setTimeout(() => {
      if (disposed || !started) return;
      timer = null;
      tick();
    }, delay);
  }

  function resetConfigDefaults() {
    press = Parse.DEFAULT_PRESS;
    release = Parse.DEFAULT_RELEASE;
    analogIntervalMs = DEFAULT_ANALOG_INTERVAL_MS;
    testMode = false;
    requestedDevice = 'auto';
  }

  function stop(keepCatalog = false) {
    if (disposed) return { ok: true, state: 'disposed' };
    clearTimer();
    if (session) session.close();
    awaitingReconnect = false;
    lostSignature = null;
    if (!keepCatalog && initialized && sdl && typeof sdl.quit === 'function') {
      try {
        sdl.quit();
      } catch (err) {
        // Ignore SDL shutdown errors on stop.
      }
    }
    if (!keepCatalog) initialized = false;
    started = false;
    state = 'stopped';
    emit = null;
    if (!keepCatalog) catalog.reset();
    runtimeReason = null;
    runtimeMessage = null;
    resetConfigDefaults();
    return { ok: true, state: 'stopped' };
  }

  function dispose() {
    if (disposed) return { ok: true, state: 'disposed' };
    stop();
    disposed = true;
    state = 'disposed';
    emit = null;
    session = null;
    sdl = null;
    loadNativeFn = null;
    loadFailure = null;
    return { ok: true, state: 'disposed' };
  }

  function status() {
    const active = !!(session && session.isOpen());
    const effectiveState = disposed ? 'disposed' : state;
    let available = null;
    if (disposed || effectiveState === 'unavailable') available = false;
    else if (sdl) available = true;
    else if (loadFailure) available = false;
    return {
      state: effectiveState,
      available,
      selectedId: selectedId(),
      device: selectedDescriptor() ? Object.assign({}, selectedDescriptor()) : null,
      deviceCount: catalog.size(),
      pollMode: timer !== null ? (active ? 'active' : 'idle') : 'stopped',
      activePollMs,
      idlePollMs,
      testMode,
      reason: runtimeReason || (loadFailure ? loadFailure.code : null),
      message: runtimeMessage || (loadFailure ? loadFailure.message : null)
    };
  }

  function list() {
    if (disposed) return [];
    if (started) return catalog.list();
    const init = ensureInitialized();
    if (!init.ok) return [];
    try {
      const descriptors = pollAndEnumerate(sdl, epoch);
      catalog.update(descriptors);
      catalog.setPreviousIds(descriptors.map(desc => desc.rawId));
      return catalog.list();
    } catch (err) {
      return [];
    }
  }

  function tick() {
    timer = null;
    if (!started || disposed) return;
    const at = nowMs();
    const priorIds = catalog.getPreviousIds();
    try {
      const descriptors = pollAndEnumerate(sdl, epoch);
      const ids = new Set(descriptors.map(desc => desc.rawId));
      catalog.update(descriptors);
      if (session && session.getSelected() && !session.isOpen()) session.close();
      if (session && session.isOpen()) {
        const selected = session.getSelected();
        const lost = !ids.has(selected.rawId) || !session.isConnected();
        if (lost) {
          lostSignature = selected.signature;
          const lostDescriptor = selected.descriptor;
          session.close();
          awaitingReconnect = true;
          emitSafe({ type: 'disconnect', sessionId: lostDescriptor.sessionId, at });
        }
      }
      if (!(session && session.getSelected())) {
        if (awaitingReconnect) {
          const fresh = descriptors.filter(desc => !priorIds.has(desc.rawId));
          const candidates = fresh.filter(desc => desc.signature === lostSignature);
          if (candidates.length === 1) {
            awaitingReconnect = false;
            lostSignature = null;
            openSelection(candidates[0]);
          }
        } else {
          const chosen = pickByPreference(descriptors, requestedDevice);
          if (chosen) openSelection(chosen);
        }
      }
      if (session && session.isOpen()) {
        state = 'active';
        const result = session.update();
        const activeId = selectedId();
        for (const edge of result.edges) {
          emitSafe({ type: edge.type, sessionId: activeId, at, code: edge.code, value: edge.value });
        }
        if (testMode && session.analogDue(at, analogIntervalMs)) {
          session.markAnalog(at);
          emitSafe({ type: 'analog', sessionId: activeId, at, code: 'lt', value: result.triggers.lt });
          emitSafe({ type: 'analog', sessionId: activeId, at, code: 'rt', value: result.triggers.rt });
        }
      } else {
        state = 'waiting';
      }
      emitDevices(at);
      catalog.setPreviousIds(ids);
    } catch (err) {
      degrade(err, at);
      return;
    }
    if (started && !disposed) scheduleNext();
  }

  function start(rawOptions, rawEmit) {
    if (disposed) return failureResult('disposed', '手柄服务已销毁');
    const parsed = normalizeStartCall(rawOptions, rawEmit, {
      press,
      release,
      analogIntervalMs,
      testMode
    });
    if (!parsed.ok) return failureResult(parsed.code, parsed.message);
    const {
      device: deviceOption,
      press: nextPress,
      release: nextRelease,
      analogIntervalMs: nextAnalog,
      testMode: nextTestMode,
      emitArg
    } = parsed;

    const init = ensureInitialized();
    if (!init.ok) {
      runtimeReason = init.code;
      runtimeMessage = init.message;
      state = 'unavailable';
      emit = typeof emitArg === 'function' ? emitArg : null;
      const at = nowMs();
      emitSafe({ type: 'unavailable', sessionId: null, at, reason: init.code, message: init.message });
      emit = null;
      return failureResult(init.code, init.message);
    }

    if (started) {
      let descriptors;
      try {
        descriptors = pollAndEnumerate(sdl, epoch);
      } catch (err) {
        degrade(err, nowMs());
        return failureResult(runtimeReason || 'runtime_error', runtimeMessage || '手柄服务运行异常');
      }
      const at = nowMs();
      catalog.update(descriptors);
      const explicitSession = deviceOption !== undefined
        && deviceOption !== 'auto'
        && !Parse.FAMILIES.includes(deviceOption);
      if (explicitSession && !descriptors.some(desc => desc.sessionId === deviceOption)) {
        return failureResult('device_not_found', '所选设备当前不可用');
      }
      const thresholdsChanged = nextPress !== press || nextRelease !== release;
      press = nextPress;
      release = nextRelease;
      analogIntervalMs = nextAnalog;
      testMode = nextTestMode;
      if (typeof emitArg === 'function') emit = emitArg;
      else if (emitArg === null) emit = null;

      let openedNew = false;
      const openTarget = target => {
        try {
          openSelection(target);
          openedNew = true;
          return null;
        } catch (err) {
          degrade(err, at);
          return failureResult(runtimeReason || 'open_failed', runtimeMessage || '打开手柄失败');
        }
      };

      if (deviceOption === 'auto' || Parse.FAMILIES.includes(deviceOption)) {
        requestedDevice = deviceOption;
        if (!(session && session.getSelected())) {
          awaitingReconnect = false;
          lostSignature = null;
          const chosen = pickByPreference(descriptors, deviceOption);
          if (chosen) {
            const failed = openTarget(chosen);
            if (failed) return failed;
          }
        } else if (Parse.FAMILIES.includes(deviceOption)
          && session.getDescriptor().family !== deviceOption) {
          const matching = descriptors.find(desc => desc.family === deviceOption);
          if (matching && matching.rawId !== session.getSelected().rawId) {
            session.close();
            awaitingReconnect = false;
            lostSignature = null;
            const failed = openTarget(matching);
            if (failed) return failed;
          }
        }
      } else if (deviceOption !== undefined) {
        const target = descriptors.find(desc => desc.sessionId === deviceOption);
        requestedDevice = deviceOption;
        awaitingReconnect = false;
        lostSignature = null;
        if (!(session && session.isOpen() && session.getSelected().rawId === target.rawId)) {
          session.close();
          const failed = openTarget(target);
          if (failed) return failed;
        }
      }

      if (thresholdsChanged && session.isOpen() && !openedNew) {
        try {
          session.rebaseline(press, release);
        } catch (err) {
          degrade(err, at);
          return failureResult(runtimeReason || 'runtime_error', runtimeMessage || '手柄服务运行异常');
        }
      }
      state = session.isOpen() ? 'active' : 'waiting';
      emitDevices(at);
      clearTimer();
      scheduleNext();
      return successResult();
    }

    press = nextPress;
    release = nextRelease;
    analogIntervalMs = nextAnalog;
    testMode = nextTestMode;
    emit = typeof emitArg === 'function' ? emitArg : null;
    requestedDevice = deviceOption === undefined ? 'auto' : deviceOption;
    started = true;
    state = 'waiting';
    runtimeReason = null;
    runtimeMessage = null;
    if (session) session.close();
    awaitingReconnect = false;
    lostSignature = null;
    const at = nowMs();
    let descriptors;
    try {
      descriptors = pollAndEnumerate(sdl, epoch);
    } catch (err) {
      degrade(err, at);
      return failureResult(runtimeReason || 'runtime_error', runtimeMessage || '手柄服务运行异常');
    }
    catalog.update(descriptors);
    if (requestedDevice !== 'auto' && !Parse.FAMILIES.includes(requestedDevice)) {
      const target = descriptors.find(desc => desc.sessionId === requestedDevice);
      if (!target) {
        stop();
        return failureResult('device_not_found', '所选设备当前不可用');
      }
      try {
        openSelection(target);
        state = 'active';
      } catch (err) {
        degrade(err, at);
        return failureResult(runtimeReason || 'open_failed', runtimeMessage || '打开手柄失败');
      }
    } else {
      const chosen = pickByPreference(descriptors, requestedDevice);
      if (chosen) {
        try {
          openSelection(chosen);
          state = 'active';
        } catch (err) {
          degrade(err, at);
          return failureResult(runtimeReason || 'open_failed', runtimeMessage || '打开手柄失败');
        }
      }
    }
    emitDevices(at, true);
    scheduleNext();
    return successResult();
  }

  return { list, start, stop, dispose, status };
}

module.exports = {
  DEFAULT_IDLE_POLL_MS,
  DEFAULT_ACTIVE_POLL_MS,
  DEFAULT_ANALOG_INTERVAL_MS,
  MIN_ANALOG_INTERVAL_MS,
  MAX_ANALOG_INTERVAL_MS,
  createGamepadService
};
