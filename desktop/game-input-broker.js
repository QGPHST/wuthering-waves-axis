'use strict';

// A single local capture lease; prepared elevation cannot collect inputs and
// must match the exact approved target and binding list when recording starts.
const GameInput = require('./game-input');
const Permission = require('./game-permission');
const { createHelperProvider, normalizeCodes } = require('./recording-helper-transport');
const { isInput, splitSpec } = require('./runtime/keymap');
const { performance } = require('node:perf_hooks');

const PROTOCOL_VERSION = 1;
const STATES = new Set(['compatible', 'needsElevation', 'unknown', 'unsupported']);
const PURPOSES = new Set(['recording', 'practice']);
const HELPER_REASONS = new Set([
  'helper-unavailable', 'unprotected-install', 'unprotected-runtime', 'unsafe-parent-launch',
  'raw-fs-unavailable', 'archive-read-failed', 'archive-digest-mismatch', 'parent-read-failed',
  'parent-digest-mismatch', 'helper-read-failed', 'helper-digest-mismatch', 'helper-lock-failed',
  'manifest-size', 'manifest-invalid', 'manifest-read-failed', 'native-unavailable',
  'program-files-unavailable', 'runtime-size', 'helper-size', 'helper-check-failed'
]);
const MAX_BINDINGS = 512;
const PREPARED_TIMEOUT = 25000;
const sameCodes = (a,b) => Array.isArray(a) && Array.isArray(b) &&
  a.length === b.length && a.every((value,index) => value === b[index]);


// Diagnostic snapshots are not release tickets. Read only bounded public fields,
// once each, and retain no backend-owned reference or executable property.
const CLOSE_STATES = new Set(['active','closing','closed','unknown','failed','timeout']);
const CLOSE_REASONS = new Set(['','clock-unavailable','clock-rollback','close-timeout','raw-close-observed',
  'raw-close-not-confirmed','explicit-local-ack','off-false','off-unobserved','off-threw','then-access-failed',
  'off-rejected','close-observation-error','subscribe-threw','subscribe-no-disposer','cancel-threw','backend-reported-failure',
  'owner-unknown','remove-returned-zero','remove-result-unknown','remove-threw','window-destroyed',
  'owner-hook-no-longer-observed','detach-unconfirmed','detach-unobservable','unhook-threw']);
const CLOSE_FIELDS = ['scope','generation','observation','state','stopRequested','dispatchStopped',
  'callbacksInFlight','pending','complete','globalReleased','failures'];
const positiveInt = n => Number.isSafeInteger(n) && n > 0;
const count = n => Number.isSafeInteger(n) && n >= 0;
const boolOrNull = n => n === null || typeof n === 'boolean';
function copyInputClose(source, guard) {
  const invalid = {};
  const check = ok => { if (!ok) throw invalid; };
  const read = (o,k) => { guard(); check(Object.hasOwn(o,k)); guard(); const value = o[k]; guard(); return value; };
  function fields(o, keys) {
    check(o !== null && typeof o === 'object' && !Array.isArray(o));
    return Object.fromEntries(keys.map(k => [k,read(o,k)]));
  }
  function list(o, max, fn) {
    check(Array.isArray(o)); const length = read(o,'length');
    check(count(length) && length <= max);
    return Object.freeze(Array.from({length},(_,i) => fn(read(o,i))));
  }
  function failures(o, raw) {
    return list(o,64,f => {
      const v = fields(f,['stage','reason']);
      check((raw ? ['raw','registration','hook'] : ['subscription','timer']).includes(v.stage) &&
        CLOSE_REASONS.has(v.reason) && v.reason !== '');
      return Object.freeze(v);
    });
  }
  function common(v, scope) {
    check(v.scope === scope && positiveInt(v.generation) && positiveInt(v.observation) &&
      CLOSE_STATES.has(v.state) && typeof v.stopRequested === 'boolean' && typeof v.dispatchStopped === 'boolean' &&
      count(v.callbacksInFlight) && count(v.pending) && v.complete === (v.state === 'closed') && v.globalReleased === false);
    if (v.state === 'closed') check(v.stopRequested && v.dispatchStopped && !v.pending && !v.callbacksInFlight && !v.failures.length);
    if (v.state === 'closing') check(v.pending > 0 || v.callbacksInFlight > 0);
  }
  function raw(o) {
    if (o === null) return null;
    const v = fields(o,[...CLOSE_FIELDS,'registrationAcquired','registrationRemoved','hookAcquired','hookDetached']);
    v.failures = failures(v.failures,true); common(v,'raw-js');
    check(typeof v.registrationAcquired === 'boolean' && typeof v.hookAcquired === 'boolean' &&
      boolOrNull(v.registrationRemoved) && boolOrNull(v.hookDetached) &&
      (v.registrationAcquired || v.registrationRemoved === null) && (v.hookAcquired || v.hookDetached === null));
    if (v.state === 'active') check(!v.stopRequested && !v.dispatchStopped && !v.pending &&
      v.registrationRemoved === null && v.hookDetached === null);
    else check(v.stopRequested && v.dispatchStopped);
    if (v.registrationRemoved === false || v.hookDetached === false) check(v.state === 'failed');
    if (v.complete) check((!v.registrationAcquired || v.registrationRemoved === true) && (!v.hookAcquired || v.hookDetached === true));
    return Object.freeze(v);
  }
  try {
    const v = fields(source,[...CLOSE_FIELDS,'timerActive','subscriptions']);
    v.failures = failures(v.failures,false); common(v,'input-js');
    check(v.state !== 'active' && v.stopRequested && v.dispatchStopped && boolOrNull(v.timerActive));
    let previous = 0;
    v.subscriptions = list(v.subscriptions,128,o => {
      const s = fields(o,['generation','state','complete','reason','raw']);
      check(positiveInt(s.generation) && s.generation > previous && CLOSE_STATES.has(s.state) &&
        s.complete === (s.state === 'closed') && CLOSE_REASONS.has(s.reason));
      previous = s.generation; s.raw = raw(s.raw);
      // Completion requires the matching evidence from this same subscription.
      if (s.complete) check(s.reason === 'explicit-local-ack' ? s.raw === null :
        s.reason === 'raw-close-observed' && s.raw?.state === 'closed' && s.raw.complete);
      else check(s.reason !== 'explicit-local-ack' && s.reason !== 'raw-close-observed');
      return Object.freeze(s);
    });
    check(v.pending <= v.subscriptions.length && v.pending >= v.subscriptions.filter(s => s.state === 'closing').length);
    if (v.complete) check(v.timerActive === false && v.subscriptions.every(s => s.complete));
    return Object.freeze(v);
  } catch (err) { if (err === invalid) return null; throw err; }
}
function inputCloseSummary(item,reason,input=null) {
  return Object.freeze({scope:'broker-input-close-js',purpose:item.purpose,sessionId:item.sessionId,generation:item.generation,
    sampled:input !== null,state:input?.state || 'unknown',complete:input?.complete === true,reason,input,globalReleased:false});
}

function createCaptureBroker({ permission = Permission, gameInput = GameInput,
  helper = createHelperProvider(), schedule = setTimeout, unschedule = clearTimeout,
  noEventsMs = 5000, preparedTimeout = PREPARED_TIMEOUT, cleanupTimeoutMs = 5000 } = {}) {
  let active = null;
  let authorization = null;

  // Evidence is purpose-scoped JS only. A local void stop does not attest
  // that an underlying subscription/connection closed.
  let generation = 0, observation = 0;
  const issued = new WeakMap(), evidence = new Map(), uncertain = new Set(), inputClose = new Map();
  // A released diagnostic can outlive its issuer. Only a live lease of this
  // purpose may restore eligibility after dispose; initial idle is eligible.
  let issueCycle = {};
  const qualified = new Map([...PURPOSES].map(purpose => [purpose, undefined]));
  function touch(item, patch = {}) {
    Object.assign(item, patch);
    item.observation = ++observation;
  }
  function beginEvidence(purpose, sessionId, backend) {
    const item = { purpose, sessionId, generation: ++generation, observation: ++observation,
      state: 'active', backend, owners: 1, pending: 1, connections: null,
      subscriptions: null, timers: 0, reason: 'starting' };
    evidence.set(purpose, item);
    // Any new lease invalidates an in-progress observer, not earlier finished samples.
    for (const [key,cached] of inputClose) if (cached.reason === 'sampling')
      inputClose.set(key,inputCloseSummary(cached,'observation-failed'));
    inputClose.set(purpose,inputCloseSummary(item,backend === 'helper' ? 'helper-unsupported' : 'not-sampled'));
    return item;
  }
  function unknown(item, reason) {
    uncertain.add(item.purpose);
    touch(item, { state: 'unknown', owners: null, pending: null, connections: null,
      subscriptions: null, timers: null, reason });
  }
  function observeRelease({ purpose } = {}) {
    if (!PURPOSES.has(purpose)) return null;
    const item = evidence.get(purpose);
    const value = item || { purpose, sessionId: null, generation: 0, observation: 0,
      state: 'idle', backend: 'none', owners: 0, pending: 0, connections: 0,
      subscriptions: 0, timers: 0, reason: 'no-js-lease' };
    const released = !uncertain.has(purpose) && ['idle','released'].includes(value.state) &&
      ['owners','pending','connections','subscriptions','timers'].every(k => value[k] === 0);
    const snapshot = Object.freeze({ ...value, scope: 'broker-js', released, globalReleased: false });
    issued.set(snapshot, { purpose, item, cycle: issueCycle, observation: value.observation });
    return snapshot;
  }
  function isCurrentRelease(snapshot, { purpose } = {}) {
    if (!PURPOSES.has(purpose)) return false;
    const entry = snapshot && issued.get(snapshot);
    const current = observeRelease({ purpose });
    return !!entry && entry.cycle === issueCycle && qualified.has(purpose) && qualified.get(purpose) === entry.item &&
      entry.purpose === purpose && entry.item === evidence.get(purpose) &&
      entry.observation === current.observation && snapshot.released === true && current.released === true;
  }



  function observeInputClose(key) {
    try {
      if (!key || typeof key !== 'object' || Array.isArray(key)) return null;
      const desc = Object.getOwnPropertyDescriptors(key);
      const keys = Reflect.ownKeys(desc);
      if (keys.length !== 3 || !['purpose','sessionId','generation'].every(k =>
        Object.hasOwn(desc,k) && Object.hasOwn(desc[k],'value'))) return null;
      const {purpose,sessionId,generation} = Object.fromEntries(keys.map(k => [k,desc[k].value]));
      if (!PURPOSES.has(purpose) || !positiveInt(sessionId) || !positiveInt(generation)) return null;
      const item = evidence.get(purpose), cached = inputClose.get(purpose);
      return item?.sessionId === sessionId && item.generation === generation && cached?.generation === generation ? cached : null;
    } catch { return null; }
  }
  function sampleInputClose(item, unsubscribe, owner, elevated) {
    const before = inputClose.get(item.purpose);
    if (!before || before.generation !== item.generation || before.reason !== 'not-sampled' ||
        evidence.get(item.purpose) !== item) return;
    if (elevated) { inputClose.set(item.purpose,inputCloseSummary(item,'helper-unsupported')); return; }
    const sampling = inputCloseSummary(item,'sampling');
    inputClose.set(item.purpose,sampling);
    const current = () => inputClose.get(item.purpose) === sampling && evidence.get(item.purpose) === item &&
      (!active || active === owner);
    const guard = () => { if (!current()) throw null; };
    let result;
    try {
      guard();
      const observe = unsubscribe?.observeClose;
      guard();
      if (typeof observe !== 'function') result = inputCloseSummary(item,'unsupported');
      else {
        const source = Reflect.apply(observe,unsubscribe,[]);
        guard();
        const snapshot = copyInputClose(source,guard);
        guard();
        result = inputCloseSummary(item,snapshot ? 'sampled' : 'invalid-snapshot',snapshot);
      }
    } catch { result = inputCloseSummary(item,'observation-failed'); }
    // A new generation or dispose may have run in the lower getter/observer.
    if (current()) inputClose.set(item.purpose,result);
    else if (inputClose.get(item.purpose) === sampling) inputClose.set(item.purpose,inputCloseSummary(item,'observation-failed'));
  }

  function preflight({ purpose, targetId } = {}) {
    if (!PURPOSES.has(purpose)) return { status: 'unsupported', reason: 'invalid-purpose', canAuthorize: false };
    try {
      const p = permission.inspect ? permission.inspect({ targetId }) : permission.probeGamePermission({ targetId });
      const status = STATES.has(p.status) ? p.status : 'unknown';
      const result = { status, reason: typeof p.reason === 'string' ? p.reason : '', targetId: p.targetId,
        canAuthorize: false };
      if (status !== 'needsElevation' || purpose !== 'recording' || !p.targetId) return result;
      try {
        const check = typeof helper.checkAvailability === 'function' ? helper.checkAvailability({ purpose }) :
          { available: helper.available({ purpose }), reason: 'helper-unavailable' };
        result.canAuthorize = check?.available === true;
        if (!result.canAuthorize) result.helperReason = HELPER_REASONS.has(check?.reason) ? check.reason : 'helper-check-failed';
      } catch {
        result.helperReason = 'helper-check-failed';
      }
      return result;
    } catch {
      return { status: 'unknown', reason: 'permission-query-failed', canAuthorize: false };
    }
  }

  function clearAuthorization(expired = false) {
    const current = authorization;
    if (!current) return;
    authorization = null;
    if (current.evidence) unknown(current.evidence, 'helper-release-unconfirmed');
    if (current.timer != null) unschedule(current.timer);
    current.signal?.removeEventListener('abort', current.abort);
    current.controller.abort();
    current.transport?.stop();
    if (expired) current.onExpired?.();
  }

  async function authorize({ purpose, sessionId, targetId, codes, signal, onExpired } = {}) {
    if (purpose !== 'recording' || !Number.isSafeInteger(sessionId) || sessionId <= 0 || signal?.aborted)
      return { status: 'denied', reason: 'invalid-or-cancelled-session' };
    if (active || authorization) return { status: 'failed', reason: 'capture-busy' };
    let bindings;
    try { bindings=normalizeCodes(codes); }
    catch { return { status:'failed', reason:'invalid-bindings' }; }
    const p = preflight({ purpose, targetId });
    if (!p.canAuthorize || p.status !== 'needsElevation' || p.targetId !== targetId)
      return { status: 'unavailable', reason: 'helper-unavailable' };
    const current = { purpose, sessionId, targetId, codes:bindings, controller:new AbortController(),
      signal, onExpired, transport:null, timer:null, abort:null };
    current.evidence=beginEvidence(purpose,sessionId,'helper');
    authorization=current;
    current.abort=()=>{ if (authorization===current) clearAuthorization(); };
    signal?.addEventListener('abort',current.abort,{once:true});
    try {
      const transport=await helper.open({purpose,targetId,codes:bindings,signal:current.controller.signal});
      if (authorization!==current || current.controller.signal.aborted) {
        transport.stop();
        return {status:'denied',reason:'cancelled-session'};
      }
      if (!transport.ready) { transport.stop(); clearAuthorization(); return {status:'failed',reason:'helper-not-ready'}; }
      current.transport=transport;
      transport.setExpiredCallback?.(()=>{ if (authorization===current) clearAuthorization(true); });
      current.timer=schedule(()=>{ if (authorization===current) clearAuthorization(true); },preparedTimeout);
      return {status:'ready'};
    } catch (err) {
      if (authorization===current) clearAuthorization();
      return {status:err.code==='denied'?'denied':err.code==='helper-unavailable'?'unavailable':'failed',
        reason:typeof err.code==='string'?err.code:'helper-failed'};
    }
  }

  function isAuthorized({purpose,sessionId,targetId,codes}={}) {
    if (!authorization || authorization.purpose!==purpose || authorization.sessionId!==sessionId ||
      authorization.targetId!==targetId || !authorization.transport?.ready) return false;
    try { return sameCodes(authorization.codes,normalizeCodes(codes)); } catch { return false; }
  }

  function release({ purpose, sessionId } = {}) {
    if (authorization?.purpose===purpose && authorization.sessionId===sessionId) clearAuthorization();
    if (active && active.purpose === purpose && active.sessionId === sessionId) active.stop();
  }

  function start(options = {}) {
    const openingCycle = issueCycle;
    const { purpose, sessionId, win, reader, stats, includeMousePosition,
      onEvent = () => {}, onFocus = () => {}, onError = () => {}, onState = () => {} } = options;
    const codes = Array.isArray(options.codes) ? [...new Set(options.codes.filter(isInput))] : [];
    const reject = reason => {
      onState({ state: 'backendError', reason });
      onError(reason);
      const err = new Error(reason); err.code = reason; throw err;
    };
    if (!PURPOSES.has(purpose) || !Number.isSafeInteger(sessionId) || sessionId <= 0 || !codes.length || codes.length > MAX_BINDINGS)
      return reject('invalid-capture-request');
    if (active) return reject('capture-busy');
    const p = preflight({ purpose, targetId: options.targetId });
    let elevatedTransport = null;
    if (p.status==='needsElevation' && isAuthorized({purpose,sessionId,targetId:p.targetId,codes})) {
      const prepared=authorization;
      authorization=null;
      if (prepared.timer != null) unschedule(prepared.timer);
      prepared.signal?.removeEventListener('abort',prepared.abort);
      elevatedTransport=prepared.transport;
    } else {
      if (authorization) return reject('capture-busy-or-authorization-changed');
      if (p.status !== 'compatible' || !p.targetId) return reject(p.status === 'compatible' ? 'unknown' : p.status);
      if (typeof permission.isTargetForeground !== 'function' && !reader) return reject('target-verification-unavailable');
    }
    const accepted = new Set(codes);

    let stopped = false, off = null, timer = null, focused = false, method = '', hadEvent = false;
    const item = beginEvidence(purpose, sessionId, elevatedTransport ? 'helper' : reader ? 'reader' : 'unknown');
    let starting = true, closing = false, settled = false, closeTimer = null;
    const pressed = new Set();
    function clearTimer() {
      if (timer != null) unschedule(timer);

      timer = null;
      if (!stopped) touch(item, { timers: 0 });
    }
    function finishClose(result, reason, block = false) {
      if (settled) return;
      settled = true;
      if (closeTimer != null) { unschedule(closeTimer); closeTimer = null; }
      if (result === true && !elevatedTransport && ['raw','poll','reader'].includes(item.backend) && !uncertain.has(purpose)) {
        touch(item, { state:'released', owners:0, pending:0, connections:0,
          subscriptions:0, timers:0, reason:'confirmed-js-close' });
      } else unknown(item, reason || 'close-unconfirmed');
      if (active === owner && !block) active = null;
    }
    function drain() {
      if (starting || closing || settled) return;
      closing = true;
      const unsubscribe = off; off = null;
      try {
        let result;
        try {
          if (unsubscribe) result = unsubscribe();
          if (elevatedTransport) elevatedTransport.stop();
        } catch {
          finishClose(false, 'close-failed', true);
          return;
        }
        try {
          if (result && typeof result.then === 'function') {
            Promise.resolve(result).then(value => finishClose(value,'close-unconfirmed',value !== true),
              () => finishClose(false,'close-rejected',true));
            closeTimer = schedule(() => finishClose(false,'close-timeout',true), cleanupTimeoutMs);
            touch(item, { timers: 1, subscriptions: null });
          } else {
            // The production JS stop returns void. Keep its old synchronous
            // restart behavior, but record missing downstream evidence.
            finishClose(result, elevatedTransport ? 'helper-release-unconfirmed' : 'close-unconfirmed',
              result !== undefined && result !== true);
          }
        } catch {
          finishClose(false,'close-failed',true);
        }
      } finally { sampleInputClose(item,unsubscribe,owner,!!elevatedTransport); }
    }
    function stop() {
      if (stopped) return;
      stopped = true;
      clearTimer();
      pressed.clear();
      touch(item, { state:'draining', owners:1, pending:1, timers:0, reason:'close-requested' });
      drain();
    }
    const owner = { purpose, sessionId, stop };
    active = owner;
    function state(state, reason = '') {
      if (!stopped) onState({ state, reason });
    }
    function failed(reason = 'capture-backend-error') {
      if (stopped) return;
      const detail=typeof reason==='string'?reason:'capture-backend-error';
      state(/disconnect|exited/.test(detail)?'disconnected':'backendError',detail);
      onFocus(false, '');
      stop();
      onError(reason);
    }
    function setFocus(next, backend) {
      if (stopped) return;
      // A duplicate foreground notification must not clear held edges or move
      // the diagnosis deadline. Revalidate the pinned same-privilege target
      // before taking this shortcut; reader/helper paths retain their behavior.
      if (!elevatedTransport && !reader && active === owner && next === true &&
          focused && backend === method && (backend === 'raw' || backend === 'poll') &&
          typeof permission.isTargetForeground === 'function') {
        let sameTarget = false;
        try { sameTarget = permission.isTargetForeground(p.targetId) === true; }
        catch { /* An unknown target must not preserve foreground state. */ }
        if (sameTarget) return;
        next = false;
      }
      clearTimer();
      pressed.clear();
      focused = !!next;
      method = focused ? backend : '';
      if (focused && !reader && !elevatedTransport) touch(item, { backend: backend === 'raw' || backend === 'poll' ? backend : 'unknown' });
      hadEvent = false;
      onFocus(focused, method);
      state(focused ? 'ready' : 'waitingFocus', method === 'poll' ? 'poll-fallback' : '');
      if (!stopped && focused) {
        timer = schedule(() => {
          timer = null;
          if (!stopped) touch(item, { timers: 0 });
          if (!stopped && focused && !hadEvent) state('noEvents', 'no-bound-input-observed');
        }, noEventsMs);
        touch(item, { timers: 1 });
      }
    }
    function event(e) {
      if (stopped || !focused || !e || !accepted.has(e.code) ||
        !['keydown','keyup','mousedown','mouseup'].includes(e.type)) return;
      if (!elevatedTransport && permission.isTargetForeground && !reader &&
          !permission.isTargetForeground(p.targetId)) {
        setFocus(false, '');
        return;
      }
      const down = e.type.endsWith('down');
      if (down === pressed.has(e.code)) return;
      if (down) pressed.add(e.code);
      else pressed.delete(e.code);
      if (!hadEvent) {
        hadEvent = true;
        clearTimer();
        state('ready', method === 'poll' ? 'poll-fallback' : '');
      }
      const spec = splitSpec(e.code);
      const out = { type: e.type, code: purpose === 'recording' ? e.code : spec.code,
        ctrlKey: spec.ctrl, shiftKey: spec.shift, altKey: spec.alt,
        at: elevatedTransport && Number.isFinite(e.at) ? Math.min(e.at,performance.now()) : performance.now() };
      if (purpose === 'practice' && includeMousePosition && spec.code === 'Mouse0' &&
          e.type === 'mousedown' && Number.isFinite(e.x) && Number.isFinite(e.y)) {
        out.x = e.x; out.y = e.y;
      }
      // Upstream state callbacks can synchronously stop or replace this lease.
      // Never deliver an edge from the closing stack after that transition.
      if (stopped || active !== owner || !focused) return;
      onEvent(out);
    }
    try {
      state('starting');
      setFocus(false, '');
      const callbacks = { onEvent:event,onFocus:setFocus,onError:failed };
      off = elevatedTransport ? elevatedTransport.start(callbacks) :
        gameInput.start({ codes,win,reader,stats,includeMousePosition:purpose==='practice' && !!includeMousePosition,
          focusedCheck: reader ? undefined : () => permission.isTargetForeground(p.targetId),
          releaseOnModifierUp: purpose === 'practice', ...callbacks });
      if (typeof off !== 'function') throw new Error('capture-start-failed');
      starting = false;
      if (stopped) drain();
      else {
        touch(item, { pending:0, subscriptions:1, reason:'js-subscribed' });
        if (openingCycle === issueCycle && active === owner && evidence.get(purpose) === item)
          qualified.set(purpose, item);
      }
      return stop;
    } catch (err) {
      starting = false;
      failed('capture-start-failed');
      stop();
      drain();
      throw err;
    }
  }

  function dispose() {
    issueCycle = {};
    qualified.clear();
    inputClose.clear(); clearAuthorization(); if (active) active.stop();
  }
  return { protocolVersion: PROTOCOL_VERSION, preflight, authorize, isAuthorized, start, release, dispose, observeRelease, isCurrentRelease, observeInputClose };
}

module.exports = { createCaptureBroker, PROTOCOL_VERSION };




