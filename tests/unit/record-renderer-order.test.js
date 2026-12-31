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
(async()=>{let failures=0;for(const [name,fn] of [['focus status order',focusOrder],['overlay late replies and retry',overlayReplies]]) {
  try {await fn();console.log('PASS '+name);} catch(error) {failures++;console.error('FAIL '+name+': '+error.message);}
}process.exitCode=failures?1:0;})();
