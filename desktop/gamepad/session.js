'use strict';

// Single selected-device handle + baseline + edge tracking for the gamepad service.

const Parse = require('./parse');
const { codedError, publicDescriptor } = require('./options');

function createDeviceSession(sdl) {
  let handle = null;
  let selected = null;
  let tracker = null;
  let lastAnalogAt = -Infinity;

  function getSelected() {
    return selected;
  }

  function getDescriptor() {
    return selected ? selected.descriptor : null;
  }

  function isOpen() {
    return !!(handle && selected);
  }

  function getSignature() {
    return selected ? selected.signature : null;
  }

  function isConnected() {
    if (!handle) return false;
    return !!sdl.isConnected(handle);
  }

  function refresh(desc) {
    if (selected) selected.descriptor = publicDescriptor(desc);
  }

  function readSnapshot(activeHandle) {
    const buttons = new Array(Parse.BUTTON_CODES.length);
    for (let i = 0; i < buttons.length; i += 1) {
      buttons[i] = !!sdl.readButton(activeHandle, i);
    }
    return {
      buttons,
      triggers: {
        lt: sdl.readAxis(activeHandle, Parse.TRIGGER_AXES.lt),
        rt: sdl.readAxis(activeHandle, Parse.TRIGGER_AXES.rt)
      }
    };
  }

  function closeHandleOnly() {
    if (handle) {
      try {
        if (sdl && typeof sdl.close === 'function') sdl.close(handle);
      } catch (err) {
        // Closing a lost handle is best effort.
      }
    }
    handle = null;
    tracker = null;
  }

  function close() {
    closeHandleOnly();
    selected = null;
    lastAnalogAt = -Infinity;
  }

  function open(desc, press, release) {
    let newHandle = null;
    try {
      newHandle = sdl.open(desc.rawId);
    } catch (err) {
      throw err && err.code ? err : codedError('open_failed', '打开手柄失败');
    }
    if (!newHandle) throw codedError('open_failed', '打开手柄失败');
    handle = newHandle;
    try {
      const inputState = Parse.createInputState({ press, release });
      inputState.baseline(readSnapshot(handle));
      tracker = inputState;
      selected = {
        rawId: desc.rawId,
        descriptor: publicDescriptor(desc),
        signature: desc.signature
      };
      lastAnalogAt = -Infinity;
    } catch (err) {
      closeHandleOnly();
      selected = null;
      throw err && err.code ? err : codedError('runtime_error', '手柄基线采样失败');
    }
  }

  function rebaseline(press, release) {
    if (!handle) return;
    const inputState = Parse.createInputState({ press, release });
    inputState.baseline(readSnapshot(handle));
    tracker = inputState;
    lastAnalogAt = -Infinity;
  }

  function update() {
    const snapshot = readSnapshot(handle);
    return tracker.update(snapshot);
  }

  function analogDue(at, intervalMs) {
    return Parse.isAnalogDue(lastAnalogAt, at, intervalMs);
  }

  function markAnalog(at) {
    lastAnalogAt = at;
  }

  return {
    getSelected,
    getDescriptor,
    isOpen,
    isConnected,
    getSignature,
    refresh,
    closeHandleOnly,
    close,
    open,
    rebaseline,
    update,
    analogDue,
    markAnalog
  };
}

module.exports = { createDeviceSession };
