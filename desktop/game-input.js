'use strict';

// 仅用于用户选中的鸣潮前台录制。原生接口留在主进程，不提供任意按键查询 IPC。
const { loadKoffi } = require('./gamepad/native');
const { isInput } = require('./runtime/keymap');
const Raw = require('./game-raw-input');
const { isGameWindow } = require('./game-permission');

const VK = {
  Mouse0: 1, Mouse1: 4, Mouse2: 2, Mouse3: 5, Mouse4: 6,
  Space: 32, Tab: 9, Enter: 13, Escape: 27,
  ShiftLeft: 160, ShiftRight: 161, ControlLeft: 162, ControlRight: 163,
  AltLeft: 164, AltRight: 165
};
const MOD = { Ctrl: 17, Shift: 16, Alt: 18 };

function virtualKey(code) {
  if (/^Key[A-Z]$/.test(code) || /^Digit\d$/.test(code)) return code.charCodeAt(code.length - 1);
  if (/^Numpad\d$/.test(code)) return 96 + Number(code.slice(6));
  if (/^F\d+$/.test(code)) return 111 + Number(code.slice(1));
  return VK[code];
}

function windowsReader(win, stats, focusedCheck, includeMousePosition) {
  if (process.platform !== 'win32') throw new Error('Windows only');
  const { koffi } = loadKoffi();
  const lib = koffi.load('user32.dll');
  const foreground = lib.func('uintptr_t GetForegroundWindow()');
  const readClass = lib.func('int GetClassNameW(uintptr_t, void *, int)');
  const readTitle = lib.func('int GetWindowTextW(uintptr_t, void *, int)');
  const state = lib.func('short GetAsyncKeyState(int)');
  const physicalPoint = includeMousePosition ? lib.func('int GetPhysicalCursorPos(void *)') : null;
  const buf = Buffer.alloc(132);
  const read = (fn, handle) => {
    const count = fn(handle, buf, 66);
    return count > 0 && count <= 64 ? buf.toString('utf16le', 0, count * 2) : null;
  };
  return {
    subscribe: (receive, fail) => Raw.subscribe(lib, win, receive, fail, stats),
    focused() {
      if (focusedCheck) return focusedCheck(); // Already verifies HWND, game window and process identity.
      const handle = foreground();
      if (!handle) return false;
      const name = read(readClass, handle);
      return name === 'UnrealWindow' && isGameWindow(name, read(readTitle, handle));
    },
    down: vk => state(vk) < 0,
    point() {
      if (!physicalPoint) return null;
      const point = Buffer.alloc(8);
      return physicalPoint(point) ? { x: point.readInt32LE(0), y: point.readInt32LE(4) } : null;
    }
  };
}

let inputGeneration = 0;
function start({ codes, onEvent, onFocus, onError, win, stats, focusedCheck, includeMousePosition,
  releaseOnModifierUp = false, reader = windowsReader(win, stats, focusedCheck, includeMousePosition),
  schedule = setInterval, unschedule = clearInterval, closeNow = Date.now, closeTimeoutMs = 5000 }) {
  const generation = ++inputGeneration;
  const bindings = codes.filter(isInput).map(code => {
    const parts = code.split('+');
    const key = parts.pop();
    return { code, vk: virtualKey(key), modifier: MOD[parts[0]],
      prefix: key.startsWith('Mouse') ? 'mouse' : 'key', held: false, sent: false };
  });
  let focused = false, stopped = false, rawFailed = false, current = null;
  let timer, timerActive = null, timerInstalled = false, timerCancelled = false;
  let callbacksInFlight = 0, observation = 0, previous = '', subGeneration = 0;
  let refreshing = false;
  const subscriptions = [], failures = [];
  function time() { try { const n = closeNow(); return Number.isFinite(n) && n >= 0 ? n : null; } catch { return null; } }
  function note(stage, reason) { failures.push({ stage, reason }); }
  function inFlight(fn) {
    callbacksInFlight++;
    try { return fn(); } finally { callbacksInFlight--; }
  }
  const valid = token => !stopped && focused && current === token && !token.invalid;
  const byKey = new Map(), mods = new Set(), modifiers = new Set();
  for (const b of bindings) {
    if (!byKey.has(b.vk)) byKey.set(b.vk, []);
    byKey.get(b.vk).push(b);
    if (b.modifier) mods.add(b.modifier);
  }
  function deadline(token) {
    if (token.state !== 'closing') return false;
    const n = time();
    if (token.state !== 'closing') return false;
    if (n === null || token.deadline === null) {
      token.state = 'unknown'; token.reason = 'clock-unavailable'; return false;
    }
    // A reversal can stay above the start time. Never revive an invalidated close.
    if (n < token.lastTime) {
      token.state = 'unknown'; token.reason = 'clock-rollback'; return false;
    }
    token.lastTime = n;
    if (n >= token.deadline) {
      token.state = 'timeout'; token.reason = 'close-timeout'; note('subscription', 'close-timeout'); return false;
    }
    return true;
  }
  function rawSnapshot(token) {
    if (!token.off) return null;
    try {
      const observe = token.off.observeClose;
      if (typeof observe !== 'function') return null;
      const raw = Reflect.apply(observe, token.off, []);
      if (!raw || raw.scope !== 'raw-js' || raw.globalReleased !== false ||
          !['active','closing','closed','unknown','failed','timeout'].includes(raw.state) ||
          typeof raw.complete !== 'boolean' || !Number.isSafeInteger(raw.pending) || raw.pending < 0 ||
          !Number.isSafeInteger(raw.callbacksInFlight) || raw.callbacksInFlight < 0 ||
          !Number.isSafeInteger(raw.generation) || raw.generation < 1 || !Number.isSafeInteger(raw.observation) || raw.observation < 0 ||
          !['stopRequested','dispatchStopped','registrationAcquired','hookAcquired'].every(k => typeof raw[k] === 'boolean') ||
          !['registrationRemoved','hookDetached'].every(k => raw[k] === null || typeof raw[k] === 'boolean') ||
          !Array.isArray(raw.failures) || raw.failures.some(f => !f || typeof f.stage !== 'string' || typeof f.reason !== 'string') ||
          (token.raw?.generation != null && (token.raw.generation !== raw.generation || token.raw.observation > raw.observation)) ||
          raw.complete !== (raw.state === 'closed') ||
          (raw.complete && (!raw.stopRequested || !raw.dispatchStopped || raw.pending !== 0 || raw.callbacksInFlight !== 0 ||
            (raw.registrationAcquired ? raw.registrationRemoved !== true : raw.registrationRemoved !== null) ||
            (raw.hookAcquired ? raw.hookDetached !== true : raw.hookDetached !== null) || raw.failures.length !== 0))) throw Error('invalid');
      // Copy only public, validated fields (no opaque reader-owned references).
      const number = v => Number.isSafeInteger(v) && v >= 0 ? v : null;
      const bool = v => typeof v === 'boolean' ? v : null;
      return {scope:'raw-js',generation:number(raw.generation),observation:number(raw.observation),
        state:raw.state,complete:raw.complete,globalReleased:false,stopRequested:bool(raw.stopRequested),
        dispatchStopped:bool(raw.dispatchStopped),pending:raw.pending,callbacksInFlight:raw.callbacksInFlight,
        registrationAcquired:bool(raw.registrationAcquired),registrationRemoved:bool(raw.registrationRemoved),
        hookAcquired:bool(raw.hookAcquired),hookDetached:bool(raw.hookDetached),
        failures:Array.isArray(raw.failures) ? raw.failures.map(() => ({stage:'raw',reason:'backend-reported-failure'})) : []};
    } catch { return {state:'unknown',complete:false}; }
  }
  function settle(token, result) {
    token.waiting = false;
    if (!deadline(token)) return;
    const raw = rawSnapshot(token);
    token.raw = raw;
    // Even a getter that returns no observer can re-enter or cross the deadline.
    if (!deadline(token)) {
      if (raw && (raw.state === 'closing' || raw.pending > 0 || raw.callbacksInFlight > 0)) {
        token.waiting = true; token.rawWaiting = true;
      }
      return;
    }
    if (raw) {
      if (raw.complete && raw.state === 'closed' && raw.pending === 0 && raw.callbacksInFlight === 0 &&
          raw.stopRequested === true && raw.dispatchStopped === true) {
        token.state = 'closed'; token.reason = 'raw-close-observed';
      } else if (raw.state === 'closing') {
        token.waiting = true; token.rawWaiting = true;
      } else {
        token.state = raw.state === 'failed' ? 'failed' : raw.state === 'timeout' ? 'timeout' : 'unknown';
        token.reason = 'raw-close-not-confirmed';
        if (raw.pending > 0 || raw.callbacksInFlight > 0) { token.waiting = true; token.rawWaiting = true; }
      }
    } else if (result === true) { token.state = 'closed'; token.reason = 'explicit-local-ack'; }
    else if (result === false) { token.state = 'failed'; token.reason = 'off-false'; note('subscription','off-false'); }
    else { token.state = 'unknown'; token.reason = 'off-unobserved'; }
  }
  function closeOff(token) {
    if (token.called || typeof token.off !== 'function') return;
    token.called = true;
    let result;
    try { result = inFlight(() => token.off()); }
    catch (err) {
      token.waiting = false; if (token.state === 'closing') { token.state = 'failed'; token.reason = 'off-threw'; }
      token.raw = rawSnapshot(token); note('subscription','off-threw'); throw err;
    }
    let then;
    try { then = result != null && result.then; }
    catch { token.waiting = false; if (token.state === 'closing') { token.state = 'failed'; token.reason = 'then-access-failed'; } note('subscription','then-access-failed'); return; }
    if (typeof then === 'function') {
      token.waiting = true;
      // Assimilate with the already-read then; the returned promise always has
      // both handlers, including when the reader throws synchronously.
      new Promise((resolve,reject) => then.call(result,resolve,reject)).then(
        value => settle(token,value),
        () => { token.waiting = false; if (deadline(token)) {
          token.state = 'failed'; token.reason = 'off-rejected'; note('subscription','off-rejected');
        } }
      ).catch(() => { token.waiting = false; if (token.state === 'closing') {
        token.state = 'failed'; token.reason = 'close-observation-error'; note('subscription','close-observation-error');
      }});
    } else settle(token,result);
  }
  function release() {
    const token = current;
    current = null; modifiers.clear();
    if (!token) return;
    token.invalid = true; token.state = 'closing';
    const started = time();
    token.lastTime = started;
    token.deadline = started !== null && Number.isSafeInteger(closeTimeoutMs) && closeTimeoutMs > 0 &&
      started <= Number.MAX_SAFE_INTEGER - closeTimeoutMs ? started + closeTimeoutMs : null;
    token.waiting = token.installing;
    if (!token.installing) closeOff(token);
  }
  function edge(vk, held, token) {
    const raw = !!token, live = () => raw ? valid(token) && !token.installing : !stopped && focused && !current;
    if (!live()) return;
    const mod = vk >= 160 && vk <= 165 ? [16, 17, 18][(vk - 160) >> 1] : 0;
    const matches = byKey.get(vk);
    if (!matches && !mods.has(mod)) {
      if (stats && held) stats.unbound++;
      return;
    }
    if (raw) {
      const active = reader.focused();
      if (!live()) return;
      if (!active) {
        if (stats) stats.lostFocus++;
        focused = false;
        release();
        if (!stopped && !focused && !current) onFocus(false, '');
        return;
      }
    }
    if (mods.has(mod)) { if (held) modifiers.add(vk); else modifiers.delete(vk); }
    if (releaseOnModifierUp && mod && !held && ![160 + (mod - 16) * 2, 161 + (mod - 16) * 2].some(key => modifiers.has(key))) {
      for (const b of bindings) {
        if (b.sent && b.held && b.modifier === mod) {
          b.sent = false;
          onEvent({ type:b.prefix + 'up', code:b.code });
          if (!live()) return;
        }
      }
    }
    if (!matches) return;
    if (raw && stats && held && matches[0].held) stats.repeats++;
    let selected;
    if (held) {
      selected = matches.find(b => b.modifier && (raw
        ? modifiers.has(160 + (b.modifier - 16) * 2) || modifiers.has(161 + (b.modifier - 16) * 2)
        : reader.down(b.modifier))) || matches.find(b => !b.modifier);
      if (!live()) return;
    }
    for (const b of matches) {
      if (!live()) return;
      if (b.held === held) continue;
      b.held = held;
      if (held) b.sent = selected === b;
      if (!b.sent) continue;
      const event = { type:b.prefix + (held ? 'down' : 'up'), code:b.code };
      if (held && includeMousePosition && b.vk === 1 && typeof reader.point === 'function') {
        const point = reader.point();
        if (!live()) return;
        if (point) Object.assign(event, point);
      }
      if (!held) b.sent = false;
      onEvent(event);
    }
  }
  function fallback(token) {
    if (!valid(token)) return;
    rawFailed = true; focused = false;
    release();
    if (!stopped && !focused && !current) onFocus(false, '');
  }
  function subscribe() {
    const token = {generation:++subGeneration,state:'active',reason:'',installing:true,waiting:false,invalid:false,
      off:null,called:false,raw:null};
    subscriptions.push(token);current = token;
    let off;
    try {
      off = reader.subscribe((vk,down) => inFlight(() => edge(vk,down,token)),
        () => inFlight(() => fallback(token)));
    } catch {
      if (valid(token)) { current = null; rawFailed = true; }
      token.invalid = true; token.installing = false; token.waiting = false;
      token.state = 'failed'; token.reason = 'subscribe-threw'; note('subscription','subscribe-threw');
      return;
    }
    token.installing = false;
    token.off = typeof off === 'function' ? off : null;
    if (!token.off) {
      if (current === token) current = null;
      token.invalid = true; token.waiting = false;
      token.state = 'unknown'; token.reason = 'subscribe-no-disposer';
      return;
    }
    if (!valid(token)) closeOff(token);
  }
  function runTick() {
    if (stopped) return;
    try {
      const active = reader.focused();
      if (stopped) return;
      if (active !== focused) {
        focused = active; release();
        if (stopped || focused !== active || current) return;
        if (active) {
          for (const b of bindings) {
            const held = reader.down(b.vk);
            if (stopped) return;
            b.held = held; b.sent = false;
          }
          if (reader.subscribe && !rawFailed) subscribe();
        }
        if (!stopped && focused === active) onFocus(active, active ? (current ? 'raw' : 'poll') : '');
        return;
      }
      if (!active || stopped || current) return;
      if (releaseOnModifierUp) {
        for (const b of bindings) {
          if (b.sent && b.held && b.modifier) {
            const held = reader.down(b.modifier);
            if (stopped) return;
            if (!held) { b.sent = false; onEvent({type:b.prefix + 'up',code:b.code}); if (stopped) return; }
          }
        }
      }
      for (const vk of byKey.keys()) {
        const held = reader.down(vk);
        if (stopped) return;
        edge(vk,held,null);
        if (stopped) return;
      }
    } catch {
      // A callback may already have stopped this session before throwing.
      // closeOff/cancelTimer retain cleanup failures in the local snapshot.
      if (!stopped) {
        stop();
        onError();
      }
    }
  }
  function cancelTimer() {
    if (!timerInstalled || timerCancelled) return;
    timerCancelled = true;
    try { const r = unschedule(timer); timerActive = r === false ? null : false; }
    catch (err) { timerActive = null; note('timer','cancel-threw'); throw err; }
  }
  function stop() {
    if (stopped) return;
    stopped = true;
    let failed = false, error;
    try { cancelTimer(); } catch (err) { failed = true; error = err; }
    try { release(); } catch (err) { if (!failed) { failed = true; error = err; } }
    if (failed) throw error;
  }
  function freeze(value) {
    if (value && typeof value === 'object' && !Object.isFrozen(value)) {
      for (const child of Object.values(value)) freeze(child);
      Object.freeze(value);
    }
    return value;
  }
  function refreshSubscriptions() {
    for (const token of subscriptions) {
      if (token.state === 'closing' && token.waiting && deadline(token) && token.rawWaiting) settle(token,undefined);
      if (token.state !== 'closing' && token.rawWaiting && token.waiting) {
        token.raw = rawSnapshot(token);
        if (token.raw?.state !== 'closing' && token.raw?.pending === 0 && token.raw?.callbacksInFlight === 0) token.waiting = false;
      }
    }
  }
  function observeClose() {
    // Nested reads report the in-progress state without polling the reader again.
    if (!refreshing) {
      refreshing = true;
      try { refreshSubscriptions(); } finally { refreshing = false; }
    }
    const pending = subscriptions.filter(t => t.state === 'closing' || t.waiting || t.installing).length;
    const states = subscriptions.map(t => t.state);
    const state = !stopped ? 'active' : states.includes('failed') || failures.some(f => f.reason.endsWith('threw')) ? 'failed' :
      states.includes('timeout') ? 'timeout' : pending || callbacksInFlight ? 'closing' :
      states.some(s => s !== 'closed') || timerActive !== false ? 'unknown' : 'closed';
    const data = {scope:'input-js',generation,state,stopRequested:stopped,dispatchStopped:stopped,
      callbacksInFlight,pending,complete:state === 'closed',globalReleased:false,timerActive,
      subscriptions:subscriptions.map(t => ({generation:t.generation,state:t.state,complete:t.state==='closed',
        raw:t.raw ? {...t.raw,failures:t.raw.failures?.map(f=>({...f})) ?? []} : null,reason:t.reason})),
      failures:failures.map(f=>({...f}))};
    const next = JSON.stringify(data); if (next !== previous) { previous = next; observation++; }
    return freeze({...data,observation});
  }
  Object.defineProperty(stop,'observeClose',{value:observeClose});
  timer = schedule(() => inFlight(runTick),8);
  timerInstalled = true; timerActive = true;
  if (stopped) cancelTimer();
  return stop;
}

module.exports = { start, isGameWindow };
