'use strict';
const assert = require('node:assert/strict');
const { createCaptureBroker, PROTOCOL_VERSION } = require('../../desktop/game-input-broker');
const GameInput = require('../../desktop/game-input');

async function main() {
  let permission = 'compatible', target = '123:abc', visible = true;
  let backend, started = 0, stopped = 0, scheduled = null;
  const broker = createCaptureBroker({
    permission: {
      inspect({ targetId } = {}) {
        if (targetId && targetId !== target) return { status: 'unknown', reason: 'target-changed' };
        return { status: permission, reason: 'mock', targetId: target };
      },
      isTargetForeground(id) { return visible && id === target; }
    },
    gameInput: { start(options) { backend = options; started++; return () => { stopped++; }; } },
    schedule(fn) { scheduled = fn; return 1; },
    unschedule() { scheduled = null; }
  });
  assert.equal(PROTOCOL_VERSION, 1);
  const events = [], states = [], errors = [], focus = [];
  const options = { purpose: 'recording', sessionId: 1, codes: ['Ctrl+KeyJ','Mouse0','invalid'],
    onEvent: e => events.push(e), onState: x => states.push(x.state),
    onError: x => errors.push(x), onFocus: (...x) => focus.push(x) };

  for (const sessionId of [0, -1, null, undefined, NaN, 1.5, '1', Number.MAX_SAFE_INTEGER + 1]) {
    const invalid = { purpose: 'recording', sessionId, codes: ['Mouse0'], targetId: target };
    assert.equal((await broker.authorize(invalid)).status, 'denied');
    assert.throws(() => broker.start(invalid), /invalid-capture-request/);
  }
  assert.equal(started, 0);
  permission = 'needsElevation';
  assert.equal(broker.preflight({purpose:'recording'}).canAuthorize, false);
  assert.equal((await broker.authorize({purpose:'recording',sessionId:1,targetId:'123:abc',codes:['Mouse0']})).status, 'unavailable');
  assert.throws(() => broker.start(options), /needsElevation/);
  {
    const fakePermission = { inspect: () => ({ status: 'needsElevation', targetId: target }) };
    for (const reason of ['raw-fs-unavailable', 'archive-read-failed', 'unsafe-parent-launch',
      'unprotected-install', 'secret path']) {
      const helper = { checkAvailability: () => ({ available:false, reason }),
        available() { throw Error('legacy fallback must not run'); } };
      const checked = createCaptureBroker({ permission:fakePermission, helper }).preflight({ purpose:'recording' });
      assert.equal(checked.status,'needsElevation');
      assert.equal(checked.canAuthorize,false);
      assert.equal(checked.helperReason,reason === 'secret path' ? 'helper-check-failed' : reason);
    }
    const failed = createCaptureBroker({ permission:fakePermission, helper: {
      checkAvailability() { throw Error('secret error'); }
    }}).preflight({ purpose:'recording' });
    assert.equal(failed.status,'needsElevation');
    assert.equal(failed.helperReason,'helper-check-failed');
  }
  permission = 'unknown';
  assert.throws(() => broker.start(options), /unknown/);
  assert.equal(started, 0);
  permission = 'compatible';
  assert.throws(() => broker.start({...options,targetId:'123:old'}), /unknown/);
  assert.equal(started, 0);
  const stop = broker.start(options);
  assert.equal(states.at(-1), 'waitingFocus');
  assert.equal(backend.focusedCheck(), true);
  assert.deepEqual(backend.codes, ['Ctrl+KeyJ','Mouse0']);
  assert.throws(() => broker.start({...options,purpose:'practice',sessionId:2}), /capture-busy/);
  backend.onEvent({type:'keydown',code:'Ctrl+KeyJ'});
  assert.equal(events.length, 0);
  backend.onFocus(true, 'raw');
  const diagnostic = scheduled, focusCount = focus.length;
  backend.onFocus(true, 'raw');
  assert.equal(scheduled, diagnostic);
  assert.equal(focus.length, focusCount);
  scheduled();
  assert.equal(states.at(-1),'noEvents');
  backend.onEvent({type:'keydown',code:'KeyQ'});
  assert.equal(events.length, 0);
  backend.onEvent({type:'keydown',code:'Ctrl+KeyJ'});
  backend.onFocus(true, 'raw');
  backend.onEvent({type:'keydown',code:'Ctrl+KeyJ'});
  backend.onEvent({type:'keyup',code:'Ctrl+KeyJ'});
  assert.deepEqual(events.map(e => [e.type,e.code]), [
    ['keydown','Ctrl+KeyJ'], ['keyup','Ctrl+KeyJ']
  ]);
  assert.equal(states.at(-1),'ready');
  assert.ok(Number.isFinite(events[0].at));
  backend.onEvent({type:'mousedown',code:'Mouse0',x:100,y:200});
  assert.equal('x' in events.at(-1), false);
  visible = false;
  backend.onEvent({type:'mouseup',code:'Mouse0'});
  assert.equal(states.at(-1),'waitingFocus');
  visible = true;
  backend.onFocus(true,'poll');
  backend.onEvent({type:'mousedown',code:'Mouse0'});
  assert.equal(events.length,4);
  broker.release({purpose:'practice',sessionId:1});
  assert.equal(stopped,0);
  stop(); stop();
  assert.equal(stopped,1);
  broker.release({purpose:'recording',sessionId:1});
  const practiceStop = broker.start({...options,purpose:'practice',sessionId:2,includeMousePosition:true});
  assert.ok(backend.includeMousePosition);
  assert.ok(backend.releaseOnModifierUp);
  backend.onFocus(true,'raw');
  backend.onEvent({type:'keydown',code:'Ctrl+KeyJ'});
  assert.equal(events.at(-1).code,'KeyJ'); assert.equal(events.at(-1).ctrlKey,true);
  backend.onEvent({type:'mousedown',code:'Mouse0',x:-100,y:300});
  assert.deepEqual([events.at(-1).x,events.at(-1).y],[-100,300]);
  backend.onError('mock-disconnected');
  assert.equal(stopped,2);
  assert.equal(states.at(-1),'disconnected');
  practiceStop();
  assert.equal(stopped,2);
  broker.dispose();

  // Exercise actual existing edge decoder subscription with a fake input
  // reader: no native handle, OS keyboard, GUI or game is involved.
  let tick, raw, detached = 0, rawFocused = true;
  const rawEvents = [], rawFocus = [];
  const off = GameInput.start({
    codes: ['Ctrl+Mouse0'], includeMousePosition:true, releaseOnModifierUp:true,
    reader: { focused: () => rawFocused, down:() => false, point:() => ({x:40,y:50}),
      subscribe(fn) { raw=fn; return () => { detached++; }; } },
    schedule(fn) { tick=fn; return 1; }, unschedule() {},
    onEvent(e) {rawEvents.push(e);}, onFocus(focused) {rawFocus.push(focused);}, onError(){throw Error('unexpected backend error');}
  });
  tick();
  raw(162,true); raw(1,true); raw(1,true); raw(162,false); raw(1,false);
  assert.deepEqual(rawEvents, [
    {type:'mousedown',code:'Ctrl+Mouse0',x:40,y:50},
    {type:'mouseup',code:'Ctrl+Mouse0'}
  ]);
  raw(162,true); raw(1,true);
  rawFocused = false;
  raw(1,false); // Lose and recover focus before the next poll.
  assert.deepEqual(rawFocus,[true,false]);
  assert.equal(detached,1);
  rawFocused = true;
  tick();
  raw(1,true); raw(1,false); // A stale Ctrl press must not match.
  assert.equal(rawEvents.length,3);
  raw(162,true); raw(1,true); raw(1,false);
  assert.deepEqual(rawFocus,[true,false,true]);
  assert.deepEqual(rawEvents.slice(-2).map(e => e.type),['mousedown','mouseup']);
  off();
  assert.equal(detached,2);
  console.log('capture broker: permission, target, exclusive lease, focus, event allowlist, modifier release and mouse location passed');
}
main().catch(e => { console.error(e); process.exitCode=1; });
