'use strict';

// Windows x64。仅在用户启动兼容录制且鸣潮位于前台时注册。
// 不使用 NOLEGACY / CAPTUREMOUSE，不改变游戏所接收的输入。
const WM_INPUT = 0xff;
const HEADER = 24;
const DEVICE = 16;
const BUTTONS = [1, 2, 4, 5, 6];
const owners = new WeakMap();
let registrationOwner = null, nextGeneration = 0;

function decode(packet, size, edge, stats) {
  if (size < HEADER || size > packet.length || packet.readUInt32LE(4) !== size) {
    if (stats) stats.invalid++;
    return;
  }
  const type = packet.readUInt32LE(0);
  if (type === 1 && size >= HEADER + 16) {
    if (stats) stats.keyboard++;
    const flags = packet.readUInt16LE(HEADER + 2);
    let vk = packet.readUInt16LE(HEADER + 6);
    if (vk === 16) vk = packet.readUInt16LE(HEADER) === 0x36 ? 161 : 160;
    if (vk === 17) vk = flags & 2 ? 163 : 162;
    if (vk === 18) vk = flags & 2 ? 165 : 164;
    if (vk && vk < 255) edge(vk, !(flags & 1));
  } else if (type === 0 && size >= HEADER + 24) {
    if (stats) stats.mouse++;
    const flags = packet.readUInt16LE(HEADER + 4);
    if (!(flags & 1023)) return;
    if (stats) stats.buttons++;
    BUTTONS.forEach((vk, i) => {
      if (flags & (1 << (i * 2))) edge(vk, true);
      if (flags & (2 << (i * 2))) edge(vk, false);
    });
  } else if (stats) stats.invalid++;
}

function counters() {
  return { messages: 0, readErrors: 0, invalid: 0, keyboard: 0, mouse: 0, buttons: 0,
    unbound: 0, lostFocus: 0, repeats: 0, exceptions: 0 };
}

function subscribe(lib, win, receive, failed, stats) {
  if (process.arch !== 'x64' || !win || registrationOwner || owners.has(win) ||
      win.isDestroyed() || win.isWindowMessageHooked(WM_INPUT)) return null;
  const register = lib.func('int RegisterRawInputDevices(void *, uint32_t, uint32_t)');
  const list = lib.func('uint32_t GetRegisteredRawInputDevices(void *, void *, uint32_t)');
  const read = lib.func('uint32_t GetRawInputData(uintptr_t, uint32_t, void *, void *, uint32_t)');
  const handle = win.getNativeWindowHandle().readBigUInt64LE();
  const length = Buffer.alloc(4);
  const packet = Buffer.alloc(64);
  const target = Buffer.alloc(2 * DEVICE);
  const remove = Buffer.alloc(2 * DEVICE);
  const existing = Buffer.alloc(32 * DEVICE);
  function available() {
    length.writeUInt32LE(32);
    const count = list(existing, length, DEVICE);
    if (count > 32) return false;
    for (let i = 0; i < count * DEVICE; i += DEVICE) {
      if (existing.readUInt16LE(i) === 1 && [2, 6].includes(existing.readUInt16LE(i + 2))) return false;
    }
    return true;
  }
  for (const i of [0, DEVICE]) {
    target.writeUInt16LE(1, i);
    target.writeUInt16LE(i ? 6 : 2, i + 2);
    target.writeUInt32LE(0x100, i + 4); // RIDEV_INPUTSINK
    target.writeBigUInt64LE(handle, i + 8);
    target.copy(remove, i, i, i + 4);
    remove.writeUInt32LE(1, i + 4); // RIDEV_REMOVE requires a null target
  }
  if (!available() || registrationOwner || owners.has(win)) return null;
  const owner = Object.freeze({});
  owners.set(win, owner);
  registrationOwner = owner;
  const generation = ++nextGeneration;
  let observation = 0, live = false, stopRequested = false, callbacksInFlight = 0, pending = 0;
  let registrationAcquired = false, registrationRemoved = null, hookAcquired = false, hookDetached = null;
  let hookObserved = false;
  const failures = [];
  const changed = () => { observation++; };
  const owns = () => owners.get(win) === owner && registrationOwner === owner;
  function record(stage, reason) {
    failures.push(Object.freeze({ stage, reason }));
    changed();
  }
  function observeClose() {
    const known = (!registrationAcquired || registrationRemoved === true) &&
      (!hookAcquired || hookDetached === true);
    const hasFailure = registrationRemoved === false || hookDetached === false;
    const complete = stopRequested && !live && callbacksInFlight === 0 && pending === 0 && known && !hasFailure;
    const state = !stopRequested ? 'active' : hasFailure ? 'failed' :
      callbacksInFlight || pending ? 'closing' : complete ? 'closed' : 'unknown';
    return Object.freeze({ scope: 'raw-js', generation, observation, state, stopRequested,
      dispatchStopped: !live, callbacksInFlight, pending, complete, globalReleased: false,
      failures: Object.freeze([...failures]), registrationAcquired, registrationRemoved, hookAcquired, hookDetached });
  }
  function dispose() {
    if (stopRequested) return;
    stopRequested = true;
    live = false;
    pending = Number(registrationAcquired) + Number(hookAcquired);
    changed();
    let firstError, hasError = false;
    function retain(err) {
      if (!hasError) { firstError = err; hasError = true; }
    }
    if (registrationAcquired) {
      try {
        if (!owns()) record('registration', 'owner-unknown');
        else {
          const result = register(remove, 2, DEVICE);
          if (typeof result === 'number' && Number.isFinite(result)) {
            registrationRemoved = result !== 0;
            if (!registrationRemoved) record('registration', 'remove-returned-zero');
          } else record('registration', 'remove-result-unknown');
        }
      } catch (err) {
        registrationRemoved = false;
        record('registration', 'remove-threw');
        retain(err);
      } finally { pending--; changed(); }
    }
    if (hookAcquired) {
      try {
        if (!owns()) record('hook', 'owner-unknown');
        else if (win.isDestroyed()) record('hook', 'window-destroyed');
        else {
          let beforeHook = null;
          try { beforeHook = win.isWindowMessageHooked(WM_INPUT); }
          catch { /* Observation failure does not skip the acquired hook's cleanup. */ }
          if (hookObserved && beforeHook === false) record('hook', 'owner-hook-no-longer-observed');
          else {
            // A boolean lookup cannot identify a third-party replacement.
            // The module owner token only proves ownership within this module.
            win.unhookWindowMessage(WM_INPUT);
            try {
              if (hookObserved && beforeHook === true && !win.isDestroyed() &&
                  win.isWindowMessageHooked(WM_INPUT) === false) hookDetached = true;
              else record('hook', 'detach-unconfirmed');
            } catch { record('hook', 'detach-unobservable'); }
          }
        }
      } catch (err) {
        hookDetached = false;
        record('hook', 'unhook-threw');
        retain(err);
      } finally { pending--; changed(); }
    }
    if (owners.get(win) === owner) owners.delete(win);
    if (registrationOwner === owner) registrationOwner = null;
    if (hasError) throw firstError;
  }
  Object.defineProperty(dispose, 'observeClose', { value: observeClose });
  function current() { return live && owns(); }
  function handleMessage(_w, lParam) {
    if (!current()) return;
    callbacksInFlight++; changed();
    try {
      if (stats) stats.messages++;
      try {
        length.writeUInt32LE(packet.length);
        const size = read(lParam.readBigUInt64LE(), 0x10000003, packet, length, HEADER);
        if (!current()) return;
        if (size === 0xffffffff) {
          if (stats) stats.readErrors++;
          return failed();
        }
        decode(packet, size, (vk, down) => { if (current()) receive(vk, down); }, stats);
      } catch {
        if (stats) stats.exceptions++;
        if (current()) failed();
      }
    } finally { callbacksInFlight--; changed(); }
  }
  try {
    win.hookWindowMessage(WM_INPUT, handleMessage);
    hookAcquired = true; changed();
    try { hookObserved = win.isWindowMessageHooked(WM_INPUT) === true; }
    catch { /* A successful call alone is not an observable hook identity. */ }
    registrationAcquired = !!register(target, 2, DEVICE);
    live = registrationAcquired; changed();
  } catch (err) {
    // A later cleanup error must not replace the original initialization error.
    try { dispose(); } catch { /* No disposer is returned for a failed start. */ }
    throw err;
  }
  if (!live) { dispose(); return null; }
  return dispose;
}

module.exports = { subscribe, decode, counters };






