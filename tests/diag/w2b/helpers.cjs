'use strict';
/* W2B 原生代际隔离测试公共工具。
 * - w2b 后端：与生产共用 isolated_core.c + lib/facade.js 的测试变体（仅替换事件源 + 匿名观测）；
 * - w2a 后端：修前生产等价基线（W2A 模式 A 诊断模块，仅用于修前红对照）。
 * 全部使用合成事件；不安装真实系统钩子、不做输入模拟。 */

const path = require('node:path');
const fs = require('node:fs');
const Module = require('node:module');

const REPO = path.resolve(__dirname, '..', '..', '..');
/* 历史修前基线（W2A）仅通过外部环境变量显式提供；仓库内不包含任何本机/内部路径。
 * 未提供时 B-* 对照在运行器中记为 SKIP（不计入 PASS）。 */
const W2A_ROOT = process.env.WWAXIS_W2A_DIR || '';
const W2A_MODULE = W2A_ROOT ? path.join(W2A_ROOT, 'repo', 'native', 'input-diag', 'index.js') : '';
const W2A_REPO = W2A_ROOT ? path.join(W2A_ROOT, 'repo') : '';

function sleep(ms) { return new Promise(resolve => setTimeout(resolve, ms)); }

async function waitUntil(fn, timeoutMs) {
  const deadline = Date.now() + (timeoutMs || 1500);
  while (Date.now() < deadline) {
    if (fn()) return true;
    await sleep(2);
  }
  return !!fn();
}

function spinUntil(fn, timeoutMs) {
  const deadline = Date.now() + (timeoutMs || 3000);
  while (Date.now() < deadline) {
    if (fn()) return true;
  }
  return !!fn();
}

function createChecks() {
  const checks = [];
  const check = (name, pass, detail) => {
    checks.push({ name, pass: !!pass, detail: detail === undefined ? '' : String(detail) });
    return !!pass;
  };
  return { checks, check };
}

function loadW2B() {
  const entry = path.join(REPO, 'native', 'uiohook-isolated', 'test-variant', 'index.js');
  delete require.cache[require.resolve(entry)];
  return require(entry);
}

function loadWorkerCtrl() {
  const entry = path.join(REPO, 'native', 'uiohook-isolated', 'test-variant', 'workerctrl-index.js');
  delete require.cache[require.resolve(entry)];
  return require(entry);
}

function loadW2A() {
  if (!W2A_MODULE || !fs.existsSync(W2A_MODULE)) throw new Error('W2A baseline module not provided (set WWAXIS_W2A_DIR)');
  process.env.WWAXIS_INPUT_DIAG_MODE = 'A';
  delete require.cache[require.resolve(W2A_MODULE)];
  return require(W2A_MODULE);
}

/* 用模块映射把生产 desktop/input-monitor.js 的 require('uiohook-napi') 指向诊断后端 */
function loadMonitor(root, moduleExports) {
  const origLoad = Module._load;
  Module._load = function patchedLoad(request, parent, isMain) {
    if (request === 'uiohook-napi') return moduleExports;
    return origLoad.apply(this, arguments);
  };
  const monitorPath = path.join(root, 'desktop', 'input-monitor.js');
  delete require.cache[require.resolve(monitorPath)];
  const monitor = require(monitorPath);
  return { monitor, restore: () => { Module._load = origLoad; } };
}

function isTerminal(snap) {
  return !!snap && snap.tsfnFinalized === 1 && snap.queueDepth === 0 && snap.inFlight === 0 && snap.missing === 0;
}

async function waitTerminal(backend, gen, timeoutMs) {
  const deadline = Date.now() + (timeoutMs || 2500);
  let snap = backend.snapshot(gen);
  while (!isTerminal(snap) && Date.now() < deadline) {
    await sleep(2);
    snap = backend.snapshot(gen);
  }
  return { ok: isTerminal(snap), timedOut: !isTerminal(snap), snapshot: snap };
}

function verdict(snap) {
  if (!snap) return { ok: false, errors: ['no_snapshot'] };
  const errors = [];
  if (snap.E !== snap.H + snap.D) errors.push('E!=H+D');
  if (snap.duplicates !== 0) errors.push('duplicates');
  if (snap.missing !== 0) errors.push('missing');
  if (snap.queueDepth !== 0) errors.push('queueDepth');
  if (snap.inFlight !== 0) errors.push('inFlight');
  if (snap.workerExited !== 1) errors.push('workerExited');
  if (snap.tsfnFinalized !== 1) errors.push('tsfnFinalized');
  if (snap.entryClosed !== 1) errors.push('entryClosed');
  if (snap.enqueueAfterClose !== 0) errors.push('enqueueAfterClose');
  if (snap.staleCrossGen !== 0) errors.push('staleCrossGen');
  /* R_* 为独立拒收分类（R 另计，不进入 E/H/D 合同）；仅校验终态一致性 */
  if ((snap.pendingSlots || 0) !== 0) errors.push('pendingSlots');
  if ((snap.stopFailed || 0) !== 0) errors.push('stopFailed');
  return { ok: errors.length === 0, errors };
}

/* w2b 后端统一包装 */
function w2bBackend() {
  const mod = loadW2B();
  const u = mod.uIOhook;
  const obs = mod.__obs;
  return {
    kind: 'w2b',
    mod, u, obs,
    start() { u.start(); return u.currentGen(); },
    startExpectThrow() { u.start(); },
    currentGen() { return u.currentGen(); },
    push(gen, n) { return obs.push(gen, n); },
    snapshot(gen) { return gen == null ? null : obs.snapshot(gen); },
    all() { return obs.all(); },
    tickets(gen) { return obs.tickets(gen); },
    stop() { u.stop(); },
    handoff() { return u.handoff(); },
    setDelay(gen, ms) { return obs.setDispatchDelay(gen, ms); },
    failNextStart() { return obs.setNextStartFailure(true); },
    slots(gen) { return obs.slots(gen); },
    tickets(gen) { const used = obs.slotsUsed(gen); return used.map(x => (x.state === 1 ? 0 : 2)); },
    slotsUsed(gen) { return obs.slotsUsed(gen); },
    forceSettle(gen, slot, ticket, outcome, reason) { return obs.forceSettle(gen, slot, ticket, outcome, reason); },
    setBarrierDisabled(gen, flag) { return obs.setBarrierDisabled(gen, flag); },
    setHandoffDisabled(gen, flag) { return obs.setHandoffDisabled(gen, flag); },
    setForceSubmitStatus(gen, code) { return obs.setForceSubmitStatus(gen, code); },
    setFailNextAlloc(gen) { return obs.setFailNextAlloc(gen); }
  };
}

/* worker-control 测试变体（与生产共用 uiohook_worker_real.c + isolated_core.c + facade） */
function workerCtrlBackend() {
  const mod = loadWorkerCtrl();
  const u = mod.uIOhook;
  const obs = mod.__obs;
  return {
    kind: 'workerctrl',
    mod, u, obs,
    start() { u.start(); return u.currentGen(); },
    currentGen() { return u.currentGen(); },
    snapshot(gen) { return gen == null ? null : obs.snapshot(gen); },
    all() { return obs.all(); },
    stop() { u.stop(); },
    handoff() { return u.handoff(); },
    emit(n) { return obs.subEmit(n); },
    subSetNextRunStatus(v) { return obs.subSetNextRunStatus(v); },
    subSetStopStatus(v) { return obs.subSetStopStatus(v); },
    subSetStopHangs(v) { return obs.subSetStopHangs(v); },
    subSetEmitBeforeExit(v) { return obs.subSetEmitBeforeExit(v); },
    subSetNeverEnabled(v) { return obs.subSetNeverEnabled(v); },
    subSetStartDelay(v) { return obs.subSetStartDelay(v); },
    subSetFailJoin(v) { return obs.subSetFailJoin(v); },
    subUnhang() { return obs.subUnhang(); },
    subReset() { return obs.subReset(); }
  };
}

/* w2a 修前基线包装（模式 A = 生产原始时序） */
function w2aBackend() {
  const mod = loadW2A();
  const d = mod.diag;
  const u = mod.uIOhook;
  return {
    kind: 'w2a',
    mod, diag: d, u,
    start() { u.start(); return d.currentGen; },
    startExpectThrow() { u.start(); },
    currentGen() { return d.currentGen; },
    push(gen, n) { if (gen !== d.currentGen) throw new Error('w2a push only current gen'); return d.push(n); },
    snapshot(gen) { return d.snapshot(gen); },
    all() { return d.all(); },
    tickets(gen) { return d.tickets(gen); },
    stop() { u.stop(); },
    handoff() { return -1; },
    setDelay() { return null; },
    failNextStart() { return null; }
  };
}

module.exports = {
  REPO, W2A_ROOT, W2A_REPO, W2A_MODULE,
  sleep, waitUntil, spinUntil, createChecks, loadW2B, loadWorkerCtrl, loadW2A, loadMonitor, isTerminal, waitTerminal, verdict,
  w2bBackend, w2aBackend, workerCtrlBackend
};
