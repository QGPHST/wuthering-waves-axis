'use strict';

const assert=require('node:assert/strict');
const {createHelperProvider,makeControl,lineReader,RELEASE}=require('../../desktop/recording-helper-transport');
const {createCaptureBroker}=require('../../desktop/game-input-broker');

async function run() {
  assert.equal(RELEASE.enabled,false);
  const {isSingleFileHelperLayout,isSafeParentLaunch}=require('../../desktop/recording-helper-windows');
  const entry=(name,isFile=true)=>({name,isFile:()=>isFile});
  const exe=entry('WWAxisRecordingHelper.exe'), manifest=entry('release.json');
  assert.equal(isSingleFileHelperLayout([exe,manifest]),true);
  assert.equal(isSingleFileHelperLayout([exe,manifest,entry('surprise.dll')]),false);
  assert.equal(isSingleFileHelperLayout([exe,entry('release.json',false)]),false);
  assert.equal(isSingleFileHelperLayout([exe,exe]),false);
  const parent = 'C:\\Program Files\\WWAxis\\WWAxis.exe';
  const launch = (argv=[parent],execArgv=[],env={})=>isSafeParentLaunch(parent,argv,execArgv,env);
  assert.equal(launch(),true);
  assert.equal(launch([parent.toLowerCase()],[],{Path:'C:\\Windows'}),true);
  assert.equal(launch([parent,'--remote-debugging-port=9222']),false);
  assert.equal(launch([parent,'--inspect']),false);
  assert.equal(launch([parent,'anything']),false);
  assert.equal(launch([parent],['--inspect-brk']),false);
  assert.equal(launch(['WWAxis.exe']),false);
  for (const key of ['NODE_PATH','node_options','ELECTRON_RUN_AS_NODE','ELECTRON_NO_ASAR','ELECTRON_ENABLE_INSPECTOR','ELECTRON_REMOTE_DEBUGGING_PORT','VSCODE_INSPECTOR_OPTIONS','NODE_CHANNEL_FD']) {
    assert.equal(launch([parent],[],{[key]:''}),false);
  }
  // Inject Electron's virtual FS and its separate original-fs. Never read the
  // real archive or mutate process.noAsar for this regression.
  const {selectPhysicalFs,verifyPhysicalDigest}=require('../../desktop/recording-helper-windows');
  const rawBytes=Buffer.from('synthetic physical ASAR bytes');
  const expected=require('node:crypto').createHash('sha256').update(rawBytes).digest('hex');
  let selected=[], offset=0, closeCalls=0;
  const rawFs={
    existsSync(){return true;}, readdirSync(){return [];}, statSync(){return {};}, readFileSync(){return rawBytes;},
    openSync(){offset=0;return 1;},
    readSync(fd,buf,start,length){const count=Math.min(length,rawBytes.length-offset); rawBytes.copy(buf,start,offset,offset+count);offset+=count;return count;},
    closeSync(){closeCalls++;}
  };
  const virtualFs={...rawFs,openSync(){throw Object.assign(new Error('private raw detail'),{code:'EISDIR'});}};
  const loader=name=>{selected.push(name);return name==='original-fs'?rawFs:virtualFs;};
  assert.equal(selectPhysicalFs({electronVersion:'45.7.0',load:loader}),rawFs);
  verifyPhysicalDigest(rawFs,'synthetic-app.asar',expected,'archive-read-failed','archive-digest-mismatch');
  assert.equal(closeCalls,1);
  assert.throws(()=>verifyPhysicalDigest(rawFs,'synthetic-app.asar','0'.repeat(64),'archive-read-failed','archive-digest-mismatch'),{code:'archive-digest-mismatch'});
  assert.equal(closeCalls,2);
  assert.equal(selectPhysicalFs({electronVersion:'',load:loader}),virtualFs);
  assert.throws(()=>verifyPhysicalDigest(virtualFs,'synthetic-app.asar',expected,'archive-read-failed','archive-digest-mismatch'),{code:'archive-read-failed',message:'archive-read-failed'});
  assert.deepEqual(selected,['original-fs','node:fs']);
  selected=[];
  assert.throws(()=>selectPhysicalFs({electronVersion:'45.7.0',load:name=>{selected.push(name);throw Error('private path');}}),{code:'raw-fs-unavailable'});
  assert.deepEqual(selected,['original-fs']); // Never fall back to virtual fs.
  const availability=(code)=>createHelperProvider({release:{protocol:1,enabled:true},native:{
    verifyInstall(){if(code)throw Object.assign(new Error('private error details'),{code});}
  }});
  assert.deepEqual(availability().checkAvailability({purpose:'recording'}),{available:true,reason:''});
  for (const code of ['archive-read-failed','archive-digest-mismatch','raw-fs-unavailable','unsafe-parent-launch','helper-lock-failed']) {
    assert.deepEqual(availability(code).checkAvailability({purpose:'recording'}),{available:false,reason:code});
    assert.equal(availability(code).available({purpose:'recording'}),false);
  }
  assert.deepEqual(availability('C:\\private-path').checkAvailability({purpose:'recording'}),{available:false,reason:'helper-check-failed'});
  assert.deepEqual(createHelperProvider().checkAvailability({purpose:'recording'}),{available:false,reason:'helper-unavailable'});
  const nonce=Buffer.alloc(16,9);
  const control=makeControl(nonce,1,1);
  assert.equal(control.length,26);
  assert.equal(control[0],1); assert.equal(control[1],1);
  assert.equal(control.readBigUInt64LE(2),1n);
  assert.deepEqual(control.subarray(10),nonce);
  const lines=lineReader();
  assert.deepEqual(lines(Buffer.from('{"v":1,"type":')),[]);
  assert.deepEqual(lines(Buffer.from('"hello"}\n')),[{v:1,type:'hello'}]);
  assert.throws(()=>lineReader()(Buffer.alloc(1025,65)),/pipe-frame-invalid/);
  assert.throws(()=>lineReader()(Buffer.from('{"v":2,"type":"hello"}\n')),/protocol-mismatch/);
  assert.throws(()=>lineReader()(Buffer.from([0xff,10])));

  let clock=1000, callback, closeCount=0, verifyCount=0, launchCount=0, commands=[];
  let pending=[];
  const serverPid=4321;
  const random=()=>Buffer.alloc(16,7);
  const nonceHex=random().toString('hex');
  const frame=object=>Buffer.from(JSON.stringify({v:1,...object})+'\n');
  const native={
    verifyInstall(release,retain) {verifyCount++; assert.equal(release.enabled,true);
      return retain?{close(){}}:{}; },
    processIdentity(){return {pid:123,created:'abc'};},
    launch(install,argv) {
      launchCount++;
      assert.ok(argv.includes('--target-pid 456 --target-created def --purpose record'));
      assert.ok(argv.endsWith('--bindings Ctrl+KeyJ,Mouse0'));
      pending.push(frame({type:'hello',nonce:nonceHex,pid:serverPid,at:100}));
      return {pid:serverPid,handle:5};
    },
    connect(name,peer) {
      assert.ok(name.startsWith('\\\\.\\pipe\\WWAxisRecording-'));
      assert.equal(peer.pid,serverPid);
      return {read:()=>pending.shift()||null,write(bytes){commands.push(Buffer.from(bytes));},close(){closeCount++;}};
    },
    closeProcess(){ }
  };
  const release={protocol:1,enabled:true};
  const provider=createHelperProvider({release,native,now:()=>clock,makeRandom:random,
    every(fn){callback=fn;return 1;},cancelEvery(){callback=null;},delay:async(ms)=>{clock+=ms;}});
  // Development default returns false without touching native API.
  assert.equal(createHelperProvider({native}).available({purpose:'recording'}),false);
  assert.equal(verifyCount,0);
  assert.equal(provider.available({purpose:'practice'}),false);
  const transport=await provider.open({purpose:'recording',targetId:'456:def',codes:['Mouse0','Ctrl+KeyJ']});
  assert.equal(transport.ready,true);
  assert.equal(commands.length,0); // no capture until Start
  const events=[],focus=[],errors=[];
  const stop=transport.start({onEvent:e=>events.push(e),onFocus:(...args)=>focus.push(args),onError:e=>errors.push(e)});
  assert.equal(commands[0][1],1);
  assert.equal(commands[0].readBigUInt64LE(2),1n);
  pending.push(frame({type:'focus',active:true,method:'raw'}));
  pending.push(frame({type:'edge',seq:1,at:200,kind:'keydown',code:'Ctrl+KeyJ'}));
  pending.push(frame({type:'edge',seq:2,at:500,kind:'keyup',code:'Ctrl+KeyJ'}));
  clock=1500;callback();callback();callback();
  assert.deepEqual(focus,[[true,'raw']]);
  assert.deepEqual(events.map(e=>[e.type,e.code,e.at]),[['keydown','Ctrl+KeyJ',1100],['keyup','Ctrl+KeyJ',1400]]);
  assert.equal(commands.at(-1)[1],2); // heartbeat
  pending.push(frame({type:'edge',seq:2,at:501,kind:'keydown',code:'Ctrl+KeyJ'}));
  callback();
  assert.equal(errors[0],'edge-invalid');
  assert.equal(commands.at(-1)[1],3);
  assert.equal(closeCount,1);
  stop();
  assert.equal(closeCount,1);

  // Complete broker consent->prepare->start->record->release through the
  // transport, with mock native methods. Never opens a real Windows pipe.
  let scheduled=new Map(), nextTimer=0, status='needsElevation';
  const broker=createCaptureBroker({
    permission:{inspect(){return {status,targetId:'456:def',reason:'mock'};},isTargetForeground:()=>true},
    helper:provider,
    schedule(fn){scheduled.set(++nextTimer,fn);return nextTimer;},
    unschedule(id){scheduled.delete(id);}
  });
  let expired=0, bindings=['Ctrl+KeyJ','Mouse0'];
  const auth={purpose:'recording',sessionId:10,targetId:'456:def',codes:bindings,onExpired:()=>expired++};
  assert.equal(broker.preflight({purpose:'recording'}).canAuthorize,true);
  assert.equal((await broker.authorize(auth)).status,'ready');
  assert.equal(broker.isAuthorized(auth),true);
  assert.equal(broker.isAuthorized({...auth,codes:['Mouse0']}),false);
  const before=commands.length;
  assert.equal(commands.length,before);
  scheduled.values().next().value();
  assert.equal(expired,1); assert.equal(broker.isAuthorized(auth),false);
  assert.equal(commands.at(-1)[1],3);
  assert.equal((await broker.authorize(auth)).status,'ready');
  const results=[], states=[];
  const finish=broker.start({...auth,onEvent:e=>results.push(e),onState:s=>states.push(s.state)});
  assert.equal(broker.isAuthorized(auth),false);
  assert.equal(commands.at(-1)[1],1);
  pending.push(frame({type:'focus',active:true,method:'raw'}));
  pending.push(frame({type:'edge',seq:1,at:600,kind:'mousedown',code:'Mouse0'}));
  clock+=800;callback();callback();
  assert.equal(states.at(-1),'ready');assert.equal(results.length,1);
  finish(); broker.dispose();
  assert.equal(commands.at(-1)[1],3);
  assert.equal(launchCount,3);

  // A refused UAC/missing trust never leads to transport.start or capture.
  const deniedProvider={available:()=>true,async open(){throw Object.assign(Error(),{code:'denied'});}};
  const denied=createCaptureBroker({permission:{inspect:()=>({status:'needsElevation',targetId:'456:def'})},helper:deniedProvider});
  assert.equal((await denied.authorize(auth)).status,'denied');
  assert.equal(denied.isAuthorized(auth),false);
  assert.throws(()=>denied.start(auth),/needsElevation/);
  assert.equal(launchCount,3);
  // Delayed IPC delivery must not become false heavy attack.
  const Recorder=require('../../desktop/recorder');
  let recorderClock=1000;
  Recorder.start({team:['test-character'],startSlot:1,now:()=>recorderClock,heavyHoldMs:300});
  recorderClock=1100;Recorder.feed({type:'mousedown',code:'Mouse0',at:1100});
  recorderClock=1700;Recorder.feed({type:'mouseup',code:'Mouse0',at:1300});
  assert.equal(Recorder.stop('manual').steps[0].action,'normal');
  recorderClock=2000;Recorder.start({team:['test-character'],startSlot:1,now:()=>recorderClock,heavyHoldMs:300});
  recorderClock=2100;Recorder.feed({type:'mousedown',code:'Mouse0',at:2100});
  recorderClock=2700;Recorder.feed({type:'mouseup',code:'Mouse0',at:2400});
  assert.equal(Recorder.stop('manual').steps[0].action,'heavy');
  console.log('recording helper mock: pinned gate, frame parser, peer handshake, no capture before Start, timestamps, heartbeat, replay, expiry, broker and denial passed');
}
run().catch(err=>{console.error(err);process.exitCode=1;});
