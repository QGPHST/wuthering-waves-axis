'use strict';

// Release pipeline must pin the reviewed single-file executable digest in an
// independent protected manifest. Development/portable builds deliberately have
// no acceptance digest and cannot prompt UAC.
const RELEASE = Object.freeze({ protocol: 1, enabled: false });
const { createWindowsApi } = require('./recording-helper-windows');
const { isInput } = require('./runtime/keymap');
const { randomBytes } = require('node:crypto');
const { performance } = require('node:perf_hooks');
const { TextDecoder } = require('node:util');

const VERSION = 1;
const MAX_LINE = 1024;
const MAX_BINDINGS = 64;
const START = 1, HEARTBEAT = 2, STOP = 3;
const AVAILABILITY_FAILURES = new Set([
  'helper-unavailable','unprotected-install','unprotected-runtime','unsafe-parent-launch',
  'raw-fs-unavailable','archive-read-failed','archive-digest-mismatch','parent-read-failed',
  'parent-digest-mismatch','helper-read-failed','helper-digest-mismatch','helper-lock-failed',
  'manifest-size','manifest-invalid','manifest-read-failed','native-unavailable',
  'program-files-unavailable','runtime-size','helper-size'
]);

function error(code) { return Object.assign(new Error(code), { code }); }
function parseTarget(value) {
  if (typeof value !== 'string' || !/^[1-9][0-9]{0,9}:[a-f0-9]{1,16}$/.test(value)) throw error('invalid-target');
  const [pid, created] = value.split(':');
  if (Number(pid) > 0xffffffff || BigInt('0x' + created) === 0n) throw error('invalid-target');
  return { pid, created };
}
function normalizeCodes(codes) {
  if (!Array.isArray(codes) || codes.some(code => !isInput(code))) throw error('invalid-bindings');
  const normalized = [...new Set(codes)].sort();
  if (!normalized.length || normalized.length > MAX_BINDINGS) throw error('invalid-bindings');
  return normalized;
}
function makeControl(nonce, op, seq) {
  if (!Buffer.isBuffer(nonce) || nonce.length !== 16 ||
      ![START,HEARTBEAT,STOP].includes(op) || !Number.isSafeInteger(seq) || seq < 1)
    throw error('invalid-control');
  const frame = Buffer.alloc(26);
  frame[0] = VERSION; frame[1] = op;
  frame.writeBigUInt64LE(BigInt(seq), 2);
  nonce.copy(frame,10);
  return frame;
}
function lineReader() {
  let remainder = Buffer.alloc(0);
  const decoder = new TextDecoder('utf-8', { fatal: true });
  return chunk => {
    if (!Buffer.isBuffer(chunk) || chunk.length > 65536) throw error('pipe-frame-invalid');
    const input = Buffer.concat([remainder,chunk]);
    const messages = [];
    let offset = 0;
    for (;;) {
      const newline = input.indexOf(10,offset);
      if (newline < 0) break;
      if (newline-offset < 1 || newline-offset > MAX_LINE) throw error('pipe-frame-invalid');
      const text = decoder.decode(input.subarray(offset,newline));
      let obj;
      try { obj=JSON.parse(text); } catch { throw error('pipe-frame-invalid'); }
      if (!obj || Array.isArray(obj) || obj.v !== VERSION || typeof obj.type !== 'string')
        throw error('protocol-mismatch');
      messages.push(obj);
      offset = newline+1;
    }
    remainder = input.subarray(offset);
    if (remainder.length > MAX_LINE) throw error('pipe-frame-invalid');
    return messages;
  };
}

function createHelperProvider({ release = RELEASE, native, now = () => performance.now(),
  delay = ms => new Promise(resolve => setTimeout(resolve,ms)),
  every = setInterval, cancelEvery = clearInterval, makeRandom = randomBytes } = {}) {
  let api = native;
  function windows() { return api || (api = createWindowsApi()); }
  function checkAvailability({ purpose } = {}) {
    // Only recording has a user authorization flow at present.
    if (purpose !== 'recording' || release.protocol !== VERSION ||
      release.enabled !== true) return { available:false, reason:'helper-unavailable' };
    try {
      windows().verifyInstall(release);
      return { available:true, reason:'' };
    } catch (err) {
      const reason = AVAILABILITY_FAILURES.has(err?.code) ? err.code : 'helper-check-failed';
      return { available:false, reason };
    }
  }
  function available(options) { return checkAvailability(options).available; }

  async function open({ purpose, targetId, codes, signal } = {}) {
    if (purpose !== 'recording' || signal?.aborted) throw error('denied');
    if (!available({ purpose })) throw error('helper-unavailable');
    const target = parseTarget(targetId);
    const bindings = normalizeCodes(codes);
    const win = windows();
    const parent = win.processIdentity();
    const parentId = parseTarget(String(parent.pid)+':'+parent.created);
    const id = makeRandom(16).toString('hex'), nonce = makeRandom(16);
    if (!/^[a-f0-9]{32}$/.test(id) || nonce.length !== 16) throw error('invalid-nonce');
    const nonceHex = nonce.toString('hex');
    const argv = ['--pipe',id,'--nonce',nonceHex,'--parent-pid',parentId.pid,
      '--parent-created',parentId.created,'--target-pid',target.pid,'--target-created',target.created,
      '--purpose','record','--bindings',bindings.join(',')].join(' ');
    const name = '\\\\.\\pipe\\WWAxisRecording-' + id;
    // Revalidate and retain the lock immediately before the OS UAC request.
    const install = win.verifyInstall(release,true);
    let peer, pipe, closed = false, started = false, counter = 0, pump, heartbeatAt = 0;
    let focus = false, edgeSeq = 0, lastRawAt = -1, lastLocalAt = -1, anchor = null;
    let handlers = {}, onExpired = null;
    const readFrames = lineReader();
    function send(op) { pipe.write(makeControl(nonce, op, ++counter)); }
    function close() {
      if (closed) return;
      closed = true;
      if (pump != null) { cancelEvery(pump); pump = null; }
      signal?.removeEventListener('abort', close);
      if (pipe) {
        try { send(STOP); } catch { /* helper already exited */ }
        try { pipe.close(); } catch { /* close best effort */ }
      }
      if (peer) win.closeProcess(peer);
      nonce.fill(0);
    }
    function fail(reason) {
      const notify = started ? handlers.onError : onExpired;
      close();
      try { notify?.(reason); } catch { /* consumer cleanup is separate */ }
    }
    function message(msg) {
      if (msg.type === 'focus') {
        if (!started || typeof msg.active !== 'boolean' ||
            msg.method !== (msg.active ? 'raw' : '')) throw error('focus-invalid');
        focus = msg.active;
        handlers.onFocus?.(focus, msg.method);
        return;
      }
      if (msg.type === 'closed' || msg.type === 'error') {
        throw error(msg.type === 'closed' ? 'helper-disconnected' : 'helper-backend-error');
      }
      if (msg.type !== 'edge' || !started || !focus ||
        !Number.isSafeInteger(msg.seq) || msg.seq !== edgeSeq+1 ||
        !Number.isSafeInteger(msg.at) || msg.at < lastRawAt ||
        !bindings.includes(msg.code) || !['keydown','keyup','mousedown','mouseup'].includes(msg.kind))
        throw error('edge-invalid');
      const base = msg.code.split('+').at(-1);
      if (base.startsWith('Mouse') !== msg.kind.startsWith('mouse') ||
          msg.x != null || msg.y != null) throw error('edge-invalid');
      const receivedAt = now();
      if (anchor == null) anchor = receivedAt-msg.at;
      const time = Math.max(lastLocalAt,Math.min(receivedAt,msg.at+anchor));
      edgeSeq=msg.seq; lastRawAt=msg.at; lastLocalAt=time;
      handlers.onEvent?.({ type:msg.kind, code:msg.code, at:time });
    }
    function readPending() {
      const chunk = pipe.read();
      return chunk ? readFrames(chunk) : [];
    }
    try {
      if (signal?.aborted) throw error('denied');
      peer = win.launch(install,argv);
    } catch (err) { close(); throw err; } finally { install.close(); }
    try {
      const deadline = now()+10000;
      let hello = false;
      while (now() < deadline && !signal?.aborted && !hello) {
        if (!pipe) pipe=win.connect(name,peer);
        if (pipe) {
          for (const msg of readPending()) {
            if (hello || msg.type !== 'hello' || msg.nonce !== nonceHex || msg.pid !== peer.pid)
              throw error('handshake-invalid');
            if (Number.isSafeInteger(msg.at) && msg.at >= 0) anchor=now()-msg.at;
            hello=true;
          }
        }
        if (!hello) await delay(25);
      }
      if (signal?.aborted) throw error('denied');
      if (!hello) throw error('handshake-timeout');
      signal?.addEventListener('abort',close,{once:true});
      pump = every(() => {
        if (closed) return;
        try {
          if (started && now()-heartbeatAt >= 500) { send(HEARTBEAT); heartbeatAt=now(); }
          for (const msg of readPending()) { if (!closed) message(msg); }
        } catch (err) { fail(err.code || 'pipe-disconnected'); }
      },15);
      return {
        get ready() { return !closed && !started; },
        setExpiredCallback(fn) { onExpired=fn; },
        start(callbacks) {
          if (closed || started) throw error('helper-not-ready');
          handlers=callbacks || {};
          started=true; heartbeatAt=now();
          try { send(START); } catch (err) { close(); throw err; }
          return close;
        },
        stop: close
      };
    } catch (err) { close(); throw err; }
  }
  return { available, checkAvailability, open };
}

module.exports = { createHelperProvider, makeControl, lineReader, normalizeCodes, parseTarget, RELEASE };
