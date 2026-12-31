'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
function source(file) { return fs.readFileSync(path.join(__dirname, '../..', file),'utf8'); }
function deferred() { let resolve; const promise = new Promise(r => { resolve = r; }); return {resolve, promise}; }
const settle = () => new Promise(r => setImmediate(r));

async function focusOrder() {
  const queries = []; let focus;
  const window = { wwDesktop: { getRecordStatus() { const q = deferred(); queries.push(q); return q.promise; } },
    addEventListener(type, cb) { if (type === 'focus') focus = cb; } };
  const ctx = vm.createContext({window});
  const app = vm.runInContext(source('js/app-recorder.js') + '\nAppRecorder',ctx);
  app.init({els:{},getTeam:()=>[]}); focus();
  queries[0].resolve({phase:'preparing',sessionId:1}); await settle();
  queries[1].resolve({phase:'recording',sessionId:2}); await settle();
  assert.equal(app.getPhase(),'recording','earlier focus result must not supersede newer status query');
}

async function overlayReplies() {
  const elements = new Map();
  function el(id) {
    if (elements.has(id)) return elements.get(id);
    const value = {textContent:'', disabled:false, dataset:{}, callbacks:{}, classList:{add(){}, remove(){}, toggle(){}},
      setAttribute(){}, removeAttribute(){}, addEventListener(type,cb){this.callbacks[type]=cb;}};
    elements.set(id,value); return value;
  }
  const startBtn=el('record-prep-start'), wait=el('record-prep-wait'), hint=el('record-prep-hint');
  el('record-prepare'); el('record-prep-team').appendChild = () => {};
  const starts=[],slots=[];
  const window={addEventListener(){},overlayAPI:{
    recordStart(){ const q=deferred(); starts.push(q);return q.promise; },
    recordSelectSlot(){ const q=deferred(); slots.push(q);return q.promise; }}};
  const ctx=vm.createContext({window, document:{createElement:()=>({dataset:{},appendChild(){}}),getElementById:id=>elements.get(id)||null,addEventListener(){}},
    OverlayCore:{els:{},state:{},hasAPI:true,clamp:x=>x},setInterval,clearInterval});
  vm.runInContext(source('overlay/record-permission.js'),ctx);
  const overlay=vm.runInContext(source('overlay/record.js')+'\nOverlayRecord',ctx);
  const prep=sessionId=>({phase:'preparing',sessionId,team:[],startSlot:0});
  overlay.init(); overlay.applyState(prep(1)); wait.callbacks.click(); startBtn.callbacks.click();
  overlay.hide();overlay.applyState(prep(2));startBtn.callbacks.click();
  starts[0].resolve({ok:false,error:'old start'}); slots[0].resolve({ok:false,error:'old selection'});await settle();
  assert.notEqual(hint.textContent,'old selection','retired slot reply ignored');
  assert.notEqual(hint.textContent,'old start','retired start reply ignored');
  assert.equal(startBtn.disabled,true,'current request remains pending');
  starts[1].resolve({ok:false,error:'retry current session'}); await settle();
  assert.equal(startBtn.disabled,false,'retry enabled after current request fails without a snapshot');
  assert.equal(wait.disabled,false,'slot selection enabled after recoverable failure');
  assert.equal(hint.textContent,'retry current session','current failure remains visible');
  overlay.hide();
}

function recordHarness() {
  const modals=[], messages=[], events={}, elements=new Map();
  function element(id) {
    if (!elements.has(id)) elements.set(id,{id,addEventListener(type,fn){this[type]=fn;},
      classList:{toggle(){}},querySelectorAll:()=>[]});
    return elements.get(id);
  }
  const api={recordPrepare(){throw Error('unexpected recording');},getRecordRecovery:async()=>null,
    onRecordState(fn){events.state=fn;},onRecordDone(fn){events.done=fn;}};
  const ctx=vm.createContext({window:{wwDesktop:api,addEventListener(){}},
    document:{getElementById:element},structuredClone});
  vm.runInContext(source('js/app-record-recovery.js'),ctx);
  const app=vm.runInContext(source('js/app-recorder.js')+'\nAppRecorder',ctx);
  const els={modalRecord:element('modal-record'),aeRecord:element('ae-record')};
  let identity='doc1';
  app.init({els,getTeam:()=>['one',null,null],getSaveIdentity:()=>identity,
    toast:s=>messages.push(s),openModal:m=>modals.push(m.id),closeModal(){}});
  return {app,api,events,modals,messages,changeDoc(){identity='doc2';}};
}

async function cancelReopen(reverse=false) {
  const h=recordHarness();
  await h.app.recoverPending();
  h.events.state({phase:'countdown',sessionId:7});
  const slow=deferred(); let count=0;
  h.api.getRecordRecovery=()=>++count===1?slow.promise:Promise.resolve(null);
  h.events.state({phase:'idle'});
  if (reverse) { slow.resolve(null); await settle(); }
  const first=h.app.open(), second=h.app.open();
  if (!reverse) { await settle(); assert.deepEqual(h.modals,[]); slow.resolve(null); }
  await Promise.all([first,second]);
  assert.deepEqual(h.modals,['modal-record'],'one legitimate click opens one dialog, including a double click');
}

async function pendingOrError(mode) {
  const h=recordHarness(), slow=deferred();
  await h.app.recoverPending();
  let calls=0;
  h.api.getRecordRecovery=()=>{
    if (++calls===1) return slow.promise;
    if (mode==='error') throw Error('unavailable');
    return Promise.resolve({recoveryId:'retained',sessionId:7,steps:[],persisted:true});
  };
  h.events.state({phase:'idle'});
  const opening=h.app.open();
  slow.resolve(null);
  await opening;
  assert.ok(!h.modals.includes('modal-record'),'recovery uncertainty must not start a new recording');
  if (mode==='error') assert.ok(h.messages.some(s=>s.includes('重试')));
  else assert.ok(h.modals.includes('modal-record-recovery'),'pending result is available to the user');
}

async function lateOpen() {
  for (const changed of ['session','document']) {
    const h=recordHarness(),slow=deferred();
    await h.app.recoverPending();
    h.api.getRecordRecovery=()=>slow.promise;
    const opening=h.app.open();
    if (changed==='session') h.events.state({phase:'recording',sessionId:8});
    else h.changeDoc();
    slow.resolve(null); await opening;
    assert.ok(!h.modals.includes('modal-record'),'old response must not open over new '+changed);
    if (changed==='session') assert.equal(h.app.getPhase(),'recording');
  }
}


async function supersededRead(result) {
  const h=recordHarness(), slow=deferred();
  await h.app.recoverPending();
  let calls=0;
  h.api.getRecordRecovery=()=>++calls===1 ? slow.promise : Promise.resolve(null);
  h.events.state({phase:'idle'});
  const opening=h.app.open();
  // The queued explicit read is authoritative, not the older reply or error.
  slow.resolve(result==='reject' ? Promise.reject(Error('obsolete read')) :
    {recoveryId:'obsolete',sessionId:7,steps:[],persisted:true});
  await opening;
  assert.deepEqual(h.modals,['modal-record']);
  assert.deepEqual(h.messages,[],'superseded read must not issue an error or overwrite the newer result');
}

(async()=>{let failures=0;for(const [name,fn] of [['focus status order',focusOrder],['overlay late replies and retry',overlayReplies],['cancel then click before background reply',()=>cancelReopen(false)],['reply before repeated click',()=>cancelReopen(true)],['pending recovery blocks open',()=>pendingOrError('pending')],['unreadable check blocks open',()=>pendingOrError('error')],['late request does not open over a new session or document',lateOpen],['older rejected query followed by fresh empty result',()=>supersededRead('reject')],['older pending result followed by fresh empty result',()=>supersededRead('pending')]]) {
  try {await fn();console.log('PASS '+name);} catch(error) {failures++;console.error('FAIL '+name+': '+error.message);}
}process.exitCode=failures?1:0;})();
