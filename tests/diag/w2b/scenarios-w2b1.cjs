'use strict';
/* W2B.1 集中整改专项场景：F1 槽位容量、F2 worker 控制流（workerctrl 变体）、
 * F3 关闭屏障交错与负向对照、F4 结算一致性/拒收分类、F5 消费者交接全路径、压力与资源趋势。
 * 全部使用合成事件或 libuiohook 符号替代实现；不安装真实系统钩子、不做输入模拟。 */

const fs = require('node:fs');
const path = require('node:path');
const {
  REPO, sleep, waitUntil, spinUntil, createChecks, loadW2B, loadWorkerCtrl, loadMonitor,
  waitTerminal, verdict
} = require('./helpers.cjs');

function out(scenario, backendKind, checks, snapshots, extra) {
  return { scenario, backend: backendKind, checks, snapshots: snapshots || {}, extra: extra || {} };
}

function resSnapshot() {
  const mu = process.memoryUsage();
  return {
    rss: mu.rss, heapUsed: mu.heapUsed, heapTotal: mu.heapTotal, external: mu.external,
    handles: typeof process.getActiveResourcesInfo === 'function' ? process.getActiveResourcesInfo().length : null
  };
}

const scenarios = {

  /* ================= F1：单代容量边界、复用、容量耗尽与恢复、累计 100k/1M ================= */

  'F1-boundaries': async () => {
    const { checks, check } = createChecks();
    const b = require('./helpers.cjs').w2bBackend();
    const results = [];
    for (const target of [65535, 65536, 65537]) {
      const gen = b.start();
      let pushed = 0;
      while (pushed < target) {
        const batch = Math.min(8192, target - pushed);
        b.push(gen, batch);
        pushed += batch;
        await waitUntil(() => b.snapshot(gen).H >= pushed, 5000);
      }
      const mid = b.snapshot(gen);
      b.stop();
      const t = await waitTerminal(b, gen, 5000);
      const v = verdict(t.snapshot);
      results.push({ target, mid: { E: mid.E, H: mid.H, nextTicket: mid.nextTicket, highWaterSlots: mid.highWaterSlots, slotReuses: mid.slotReuses }, final: t.snapshot, verdict: v });
      check(`单代累计 ${target} 事件全部接受并交付（E=H=${target}，nextTicket=${target}，无容量拒收）`,
        mid.E === target && mid.H === target && mid.nextTicket === target && mid.R_capacity === 0 && t.ok && v.ok,
        JSON.stringify({ E: mid.E, H: mid.H, R_capacity: mid.R_capacity, errors: v.errors }));
      if (target === 65537) {
        check('65537 事件：累计票号与槽位复用分离（slotReuses ≥ 1，highWaterSlots ≤ 65536，nextTicket=65537）',
          mid.slotReuses >= 1 && mid.highWaterSlots <= 65536 && mid.nextTicket === 65537,
          JSON.stringify({ slotReuses: mid.slotReuses, highWaterSlots: mid.highWaterSlots }));
      }
    }
    return out('F1-boundaries', 'w2b', checks, { last: results[results.length - 1].final }, { results });
  },

  'F1-capacity-exhaustion': async () => {
    const { checks, check } = createChecks();
    const b = require('./helpers.cjs').w2bBackend();
    const gen = b.start();
    b.push(gen, 66000);
    const t0 = Date.now();
    while (Date.now() - t0 < 600) { /* 阻塞 JS 事件循环：槽位不被释放，构造真实容量耗尽 */ }
    const blocked = b.snapshot(gen);
    check('真实容量耗尽：65536 槽位占满后继续拒收（E=65536、R_capacity=464、pendingSlots=65536、H=0）',
      blocked.E === 65536 && blocked.R_capacity === 464 && blocked.capacityRejects === 464 &&
      blocked.pendingSlots === 65536 && blocked.highWaterSlots === 65536 && blocked.H === 0 && blocked.queueDepth === 65536,
      JSON.stringify({ E: blocked.E, R_capacity: blocked.R_capacity, pendingSlots: blocked.pendingSlots, H: blocked.H }));
    await waitUntil(() => b.snapshot(gen).H === 65536, 8000);
    const drained = b.snapshot(gen);
    b.push(gen, 10);
    await waitUntil(() => b.snapshot(gen).H === 65546, 3000);
    const recovered = b.snapshot(gen);
    b.stop();
    const t = await waitTerminal(b, gen, 5000);
    const v = verdict(t.snapshot);
    check('容量释放后合法输入恢复：再入 10 条全部交付（E=H=65546=65536+10，D=0）',
      drained.H === 65536 && drained.pendingSlots === 0 && recovered.H === 65546 && recovered.E === 65546 && recovered.D === 0,
      JSON.stringify({ drainedH: drained.H, recoveredE: recovered.E, recoveredH: recovered.H }));
    check('终态 E=H+D、拒收独立计 R=464、无重复/缺失、槽位有界', t.ok && v.ok && t.snapshot.R === 464 &&
      t.snapshot.R_capacity === 464 && t.snapshot.highWaterSlots === 65536 && t.snapshot.pendingSlots === 0,
      JSON.stringify({ errors: v.errors, R: t.snapshot.R, R_capacity: t.snapshot.R_capacity }));
    return out('F1-capacity-exhaustion', 'w2b', checks, { blocked, recovered, final: t.snapshot });
  },

  'F1-100k': async () => {
    const { checks, check } = createChecks();
    const b = require('./helpers.cjs').w2bBackend();
    const gen = b.start();
    let pushed = 0;
    const target = 100000;
    while (pushed < target) {
      const batch = Math.min(10000, target - pushed);
      b.push(gen, batch);
      pushed += batch;
      await waitUntil(() => b.snapshot(gen).H >= pushed, 8000);
    }
    const mid = b.snapshot(gen);
    b.stop();
    const t = await waitTerminal(b, gen, 5000);
    const v = verdict(t.snapshot);
    check('单代累计 100000 事件全部接受并交付（E=H=100000、D=0、无容量拒收）',
      mid.E === 100000 && mid.H === 100000 && mid.R_capacity === 0 && mid.nextTicket === 100000 && t.ok && v.ok,
      JSON.stringify({ E: mid.E, H: mid.H, nextTicket: mid.nextTicket, errors: v.errors }));
    check('槽位有界复用：capacity=65536、highWaterSlots ≤ 65536、slotReuses > 0',
      mid.capacity === 65536 && mid.highWaterSlots <= 65536 && mid.slotReuses > 0,
      JSON.stringify({ capacity: mid.capacity, highWater: mid.highWaterSlots, reuses: mid.slotReuses }));
    return out('F1-100k', 'w2b', checks, { final: t.snapshot }, { highWaterSlots: mid.highWaterSlots, slotReuses: mid.slotReuses });
  },

  'F1-1M': async () => {
    const { checks, check } = createChecks();
    const b = require('./helpers.cjs').w2bBackend();
    const gen = b.start();
    const trend = [];
    const target = 1000000;
    let pushed = 0;
    const t0 = Date.now();
    trend.push({ at: 0, ...resSnapshot(), pendingSlots: b.snapshot(gen).pendingSlots });
    while (pushed < target) {
      const batch = Math.min(25000, target - pushed);
      b.push(gen, batch);
      pushed += batch;
      await waitUntil(() => b.snapshot(gen).H >= pushed, 15000);
      if (pushed % 250000 === 0 || pushed === target) {
        const s = b.snapshot(gen);
        trend.push({
          at: pushed, ...resSnapshot(),
          pendingSlots: s.pendingSlots, highWaterSlots: s.highWaterSlots, slotReuses: s.slotReuses,
          queueDepth: s.queueDepth, retainedGens: s.retainedGens
        });
      }
    }
    const after1M = b.snapshot(gen);
    b.push(gen, 10);
    await waitUntil(() => b.snapshot(gen).H === 1000010, 3000);
    const withTail = b.snapshot(gen);
    b.stop();
    const t = await waitTerminal(b, gen, 8000);
    const v = verdict(t.snapshot);
    const ms = Date.now() - t0;
    check('单代累计 1000000 事件全部交付（E=H=1000000、D=0、nextTicket=1000000、无容量拒收）',
      after1M.E === 1000000 && after1M.H === 1000000 && after1M.D === 0 && after1M.R_capacity === 0 &&
      after1M.nextTicket === 1000000 && after1M.pendingSlots === 0,
      JSON.stringify({ E: after1M.E, H: after1M.H, nextTicket: after1M.nextTicket, R_capacity: after1M.R_capacity }));
    check('百万事件末端合法按键继续有效（+10 → H=1000010）', withTail.H === 1000010 && withTail.E === 1000010,
      JSON.stringify({ E: withTail.E, H: withTail.H }));
    check('百万事件终态合同满足（E=H+D、duplicates/missing=0、槽位有界）', t.ok && v.ok &&
      t.snapshot.duplicates === 0 && t.snapshot.missing === 0 && t.snapshot.highWaterSlots <= 65536 && t.snapshot.slotReuses > 0,
      JSON.stringify({ errors: v.errors, highWater: t.snapshot.highWaterSlots, reuses: t.snapshot.slotReuses }));
    return out('F1-1M', 'w2b', checks, { final: t.snapshot }, { ms, trend });
  },

  /* ================= F2：生产 worker 控制流（workerctrl 测试变体，共用 uiohook_worker_real.c） ================= */

  'F2-worker-normal': async () => {
    const { checks, check } = createChecks();
    const w = require('./helpers.cjs').workerCtrlBackend();
    const gen = w.start();
    w.emit(3);
    await waitUntil(() => w.snapshot(gen).H === 3, 2000);
    const mid = w.snapshot(gen);
    w.stop();
    const t = await waitTerminal(w, gen, 2000);
    const v = verdict(t.snapshot);
    check('生产 worker 控制流正常：ENABLED 握手→事件交付→hook_stop→线程退出确认（workerExited=1、join=0）',
      mid.H === 3 && t.ok && v.ok && t.snapshot.E === 3 && t.snapshot.workerEnabled === 1 && t.snapshot.workerDisabled === 1 &&
      t.snapshot.workerThreadDone === 1 && t.snapshot.workerStopStatus === 0 && t.snapshot.workerJoinStatus === 0 &&
      t.snapshot.workerExited === 1 && t.snapshot.tsfnFinalized === 1,
      JSON.stringify({ errors: v.errors, snap: t.snapshot }));
    return out('F2-worker-normal', 'workerctrl', checks, { final: t.snapshot });
  },

  'F2-start-failure': async () => {
    const { checks, check } = createChecks();
    const w = require('./helpers.cjs').workerCtrlBackend();
    w.subSetNextRunStatus(5); // hook_run 返回失败，不派发 ENABLED
    let threw = false;
    try { w.start(); } catch (err) { threw = true; }
    const afterFail = w.currentGen();
    w.subReset();
    let gen = null; let ok = false;
    try { gen = w.start(); ok = true; } catch (err) { ok = false; }
    w.emit(2);
    await waitUntil(() => gen != null && w.snapshot(gen).H === 2, 2000);
    w.stop();
    const t = gen != null ? await waitTerminal(w, gen, 2000) : { snapshot: null, ok: false };
    check('启动失败（hook_run 提前返回）被识别并清理：start 抛错、currentGen=null、随后可安全启动并交付',
      threw === true && afterFail == null && ok === true && t.ok && verdict(t.snapshot).ok && t.snapshot.H === 2,
      JSON.stringify({ threw, afterFail, ok, errors: t.snapshot ? verdict(t.snapshot).errors : ['no_snapshot'] }));
    return out('F2-start-failure', 'workerctrl', checks, { final: t.snapshot });
  },

  'F2-start-delayed': async () => {
    const { checks, check } = createChecks();
    const w = require('./helpers.cjs').workerCtrlBackend();
    w.subSetStartDelay(120);
    const t0 = Date.now();
    const gen = w.start();
    const waited = Date.now() - t0;
    w.subReset();
    w.emit(1);
    await waitUntil(() => w.snapshot(gen).H === 1, 2000);
    w.stop();
    const t = await waitTerminal(w, gen, 2000);
    check('ENABLED 延迟到达时 start 等待握手成功（未提前返回漏掉首个合法输入）',
      waited >= 100 && t.ok && verdict(t.snapshot).ok && t.snapshot.H === 1, JSON.stringify({ waited, H: t.snapshot.H }));
    return out('F2-start-delayed', 'workerctrl', checks, { final: t.snapshot }, { waited });
  },

  'F2-never-enabled': async () => {
    const { checks, check } = createChecks();
    const w = require('./helpers.cjs').workerCtrlBackend();
    w.subSetNeverEnabled(1);
    let threw = false;
    const t0 = Date.now();
    try { w.start(); } catch (err) { threw = true; }
    const waited = Date.now() - t0;
    const afterFail = w.currentGen();
    w.subReset();
    let gen = null; let ok = false;
    try { gen = w.start(); ok = true; } catch (err) { ok = false; }
    w.emit(1);
    await waitUntil(() => gen != null && w.snapshot(gen).H === 1, 2000);
    w.stop();
    const t = gen != null ? await waitTerminal(w, gen, 2000) : { snapshot: null, ok: false };
    check('ENABLED 超时：start 等待超时后主动 hook_stop/join 清理并报错（非静默成功），随后可恢复启动',
      threw === true && waited >= 2500 && afterFail == null && ok === true && t.ok && verdict(t.snapshot).ok && t.snapshot.H === 1,
      JSON.stringify({ threw, waited, afterFail, ok, errors: t.snapshot ? verdict(t.snapshot).errors : ['no_snapshot'] }));
    return out('F2-never-enabled', 'workerctrl', checks, { final: t.snapshot }, { waited });
  },

  'F2-stop-failure': async () => {
    const { checks, check } = createChecks();
    const mod = loadWorkerCtrl();
    const { monitor } = loadMonitor(REPO, mod);
    const obs = mod.__obs;
    const evA = [];
    const evB = [];
    const started = monitor.start(e => evA.push(e));
    const gen = obs.currentGen();
    obs.subEmit(2);
    await waitUntil(() => evA.length === 2, 2000);
    obs.subSetStopStatus(7); // 让下一次 hook_stop 失败
    monitor.stop(); // monitor 捕获异常；wrapper 保留待停止代并阻止新代
    const snapFail = obs.snapshot(gen);
    const handoffAfterFail = mod.uIOhook.handoff();
    const blockedStart = monitor.start(e => evB.push(e)); // 必须拒绝不安全重开
    const stBlocked = monitor.status();
    const evBAfterBlocked = evB.length;
    obs.subSetStopStatus(0);
    monitor.stop(); // 重试停止（无现役会话路径调用后端幂等 stop）
    await waitTerminal({ snapshot: g => obs.snapshot(g) }, gen, 2000);
    const snapRecovered = obs.snapshot(gen);
    const restarted = monitor.start(e => evB.push(e));
    obs.subEmit(1);
    await waitUntil(() => evB.length === 1, 2000);
    monitor.stop();
    const t = await waitTerminal({ snapshot: g => obs.snapshot(g) }, gen, 2000);
    check('hook_stop 失败不伪装成功：stopFailed=1、workerExited=0、tsfnFinalized=0、active 保留、handoff 返回 -1',
      snapFail.stopFailed === 1 && snapFail.workerExited === 0 && snapFail.tsfnFinalized === 0 &&
      snapFail.active === 1 && snapFail.entryClosed === 1 && snapFail.workerStopStatus === 7 && handoffAfterFail === -1,
      JSON.stringify({ stopFailed: snapFail.stopFailed, workerExited: snapFail.workerExited, active: snapFail.active, stopStatus: snapFail.workerStopStatus, handoff: handoffAfterFail }));
    check('停止失败阻止不安全重开：monitor.start 返回 false（start-failed），新消费者未接管、旧会话未被替换',
      started === true && blockedStart === false && stBlocked.reason === 'start-failed' && evBAfterBlocked === 0,
      JSON.stringify({ blockedStart, reason: stBlocked.reason, evBAfterBlocked }));
    check('重试 stop 后恢复：workerExited=1、tsfnFinalized=1、stopFailed=0，新会话可启动并交付',
      snapRecovered.workerExited === 1 && snapRecovered.tsfnFinalized === 1 && snapRecovered.stopFailed === 0 &&
      restarted === true && evB.length === 1 && t.ok && verdict(t.snapshot).ok && t.snapshot.E === 2 && t.snapshot.H === 2,
      JSON.stringify({ recovered: { exited: snapRecovered.workerExited, fin: snapRecovered.tsfnFinalized, sf: snapRecovered.stopFailed }, restarted, evB: evB.length, errors: verdict(t.snapshot).errors }));
    return out('F2-stop-failure', 'workerctrl', checks, { failed: snapFail, recovered: snapRecovered, final: t.snapshot });
  },

  'F2-join-failure': async () => {
    const { checks, check } = createChecks();
    const w = require('./helpers.cjs').workerCtrlBackend();
    const gen = w.start();
    w.emit(1);
    await waitUntil(() => w.snapshot(gen).H === 1, 2000);
    w.subSetStopHangs(1); // hook_stop 成功但线程不退出 → join 超时
    let stopErr = null;
    try { w.u.stop(); } catch (err) { stopErr = err.message; }
    const snapFail = w.snapshot(gen);
    let restartErr = null;
    try { w.start(); } catch (err) { restartErr = err.message; }
    w.subUnhang(); // 解除挂起后重试 stop
    let retryOk = false;
    try { w.u.stop(); retryOk = true; } catch (err) { retryOk = false; }
    await waitTerminal(w, gen, 2000);
    const snapRecovered = w.snapshot(gen);
    const gen2 = w.start();
    w.emit(1);
    await waitUntil(() => w.snapshot(gen2).H === 1, 2000);
    w.stop();
    const t2 = await waitTerminal(w, gen2, 2000);
    check('线程退出未确认（join 超时）：抛 join_failed、workerExited=0、stopFailed=1、资源未提前销毁',
      stopErr === 'stop_failed:join_failed' && snapFail.stopFailed === 1 && snapFail.workerExited === 0 &&
      snapFail.tsfnFinalized === 0 && snapFail.workerJoinStatus === -2,
      JSON.stringify({ stopErr, stopFailed: snapFail.stopFailed, workerExited: snapFail.workerExited, joinStatus: snapFail.workerJoinStatus }));
    check('join 未确认时阻止新代启动（previous_stop_failed）', restartErr === 'previous_stop_failed', String(restartErr));
    check('解除挂起后重试 stop 成功确认退出（workerExited=1、join=0、finalized=1），新代恢复可用',
      retryOk === true && snapRecovered.workerExited === 1 && snapRecovered.workerJoinStatus === 0 && snapRecovered.tsfnFinalized === 1 &&
      t2.ok && verdict(t2.snapshot).ok && t2.snapshot.H === 1,
      JSON.stringify({ retryOk, recovered: { exited: snapRecovered.workerExited, join: snapRecovered.workerJoinStatus, fin: snapRecovered.tsfnFinalized }, errors: verdict(t2.snapshot).errors }));
    return out('F2-join-failure', 'workerctrl', checks, { failed: snapFail, recovered: snapRecovered, gen2: t2.snapshot });
  },

  /* ================= F3：关闭屏障交错、真实计数与负向对照 ================= */

  'F3-barrier-interleavings': async () => {
    const { checks, check } = createChecks();
    const w = require('./helpers.cjs').workerCtrlBackend();
    w.subSetEmitBeforeExit(5); // 停止期间（entryClosed 已置位、线程尚未退出）继续派发 5 条
    const gen = w.start();
    w.emit(3); // 关闭前正常事件
    await waitUntil(() => w.snapshot(gen).H === 3, 2000);
    const beforeStop = w.snapshot(gen);
    w.stop();
    const t = await waitTerminal(w, gen, 2000);
    const v = verdict(t.snapshot);
    check('关闭期间（已置屏障、线程未退出）派发的 5 条全部被拒绝：R_after_close=5、E 仍为 3、enqueueAfterClose=0',
      beforeStop.E === 3 && t.ok && v.ok && t.snapshot.E === 3 && t.snapshot.H === 3 && t.snapshot.R_after_close === 5 &&
      t.snapshot.R === 5 && t.snapshot.enqueueAfterClose === 0 && t.snapshot.entryClosed === 1,
      JSON.stringify({ errors: v.errors, E: t.snapshot.E, R_after_close: t.snapshot.R_after_close, enqueueAfterClose: t.snapshot.enqueueAfterClose }));
    // 关闭后迟到事件（线程已退出）：subEmit 不得影响旧代或新代
    w.subSetEmitBeforeExit(0);
    w.emit(2);
    const afterLate = w.snapshot(gen);
    const gen2 = w.start();
    w.emit(2);
    await waitUntil(() => w.snapshot(gen2).H === 2, 2000);
    w.stop();
    const t2 = await waitTerminal(w, gen2, 2000);
    check('关闭后迟到事件不影响旧代计数（旧代 E/R/H 不变），立即启动的新代正常交付 2 条',
      afterLate.E === 3 && afterLate.R === 5 && afterLate.H === 3 && t2.ok && verdict(t2.snapshot).ok && t2.snapshot.H === 2,
      JSON.stringify({ afterLate: { E: afterLate.E, R: afterLate.R, H: afterLate.H }, gen2H: t2.snapshot.H }));
    return out('F3-barrier-interleavings', 'workerctrl', checks, { gen1: t.snapshot, gen2: t2.snapshot });
  },

  'F3-barrier-negative': async () => {
    const { checks, check } = createChecks();
    const w = require('./helpers.cjs').workerCtrlBackend();
    w.subSetEmitBeforeExit(5);
    const gen = w.start();
    w.emit(3);
    await waitUntil(() => w.snapshot(gen).H === 3, 2000);
    // 负向对照：关闭屏障检查失效的错误实现 —— 关闭期间 5 条被接受入队
    const dis = w.obs.setBarrierDisabled(gen, true);
    w.stop();
    const t = await waitTerminal(w, gen, 2000);
    const v = verdict(t.snapshot);
    check('负向对照（屏障失效错误实现）：enqueueAfterClose=5 > 0 且验收判决不通过（证明验收能捕获错误实现）',
      dis.ok === true && t.snapshot.enqueueAfterClose === 5 && t.snapshot.E === 8 && t.snapshot.H === 3 &&
      t.snapshot.D_closed_gen === 5 && v.ok === false && v.errors.includes('enqueueAfterClose'),
      JSON.stringify({ enqueueAfterClose: t.snapshot.enqueueAfterClose, E: t.snapshot.E, H: t.snapshot.H, D_closed_gen: t.snapshot.D_closed_gen, errors: v.errors }));
    return out('F3-barrier-negative', 'workerctrl', checks, { negative: t.snapshot }, { errors: v.errors });
  },

  /* ================= F4：结算一致性与拒收分类 ================= */

  'F4-reject-reasons': async () => {
    const { checks, check } = createChecks();
    const b = require('./helpers.cjs').w2bBackend();
    const gen = b.start();
    b.setForceSubmitStatus(gen, 1);
    b.push(gen, 1);
    await waitUntil(() => b.snapshot(gen).R_tsfn_closing === 1, 1500);
    const s1 = b.snapshot(gen);
    b.setForceSubmitStatus(gen, 2);
    b.push(gen, 1);
    await waitUntil(() => b.snapshot(gen).R_tsfn_error === 1, 1500);
    const s2 = b.snapshot(gen);
    b.setFailNextAlloc(gen);
    b.push(gen, 1);
    await waitUntil(() => b.snapshot(gen).R_alloc_failed === 1, 1500);
    const s3 = b.snapshot(gen);
    b.push(gen, 3);
    await waitUntil(() => b.snapshot(gen).H === 3, 2000);
    const s4 = b.snapshot(gen);
    b.stop();
    const t = await waitTerminal(b, gen, 2000);
    const v = verdict(t.snapshot);
    check('提交失败分类独立：R_tsfn_closing=1、R_tsfn_error=1、R_alloc_failed=1，均回滚票号/槽位（E 与 nextTicket 不增加）',
      s1.R_tsfn_closing === 1 && s1.E === 0 && s1.nextTicket === 0 && s1.pendingSlots === 0 &&
      s2.R_tsfn_error === 1 && s2.E === 0 && s2.nextTicket === 0 &&
      s3.R_alloc_failed === 1 && s3.E === 0 && s3.nextTicket === 0 && s3.pendingSlots === 0,
      JSON.stringify({ s1: { c: s1.R_tsfn_closing, E: s1.E, nt: s1.nextTicket }, s2: { e: s2.R_tsfn_error, E: s2.E, nt: s2.nextTicket }, s3: { a: s3.R_alloc_failed, E: s3.E, nt: s3.nextTicket } }));
    check('拒收与交付分离且一致：E=H=3、R=3=各拒收之和、D=0、终态判决 ok',
      s4.E === 3 && s4.H === 3 && s4.R === 3 && s4.R_after_close + s4.R_tsfn_closing + s4.R_tsfn_error + s4.R_alloc_failed + s4.R_capacity === s4.R &&
      t.ok && v.ok && t.snapshot.E === t.snapshot.H + t.snapshot.D && t.snapshot.R === 3,
      JSON.stringify({ E: s4.E, H: s4.H, R: s4.R, errors: v.errors }));
    return out('F4-reject-reasons', 'w2b', checks, { afterRejects: s4, final: t.snapshot });
  },

  'F4-duplicate-negative': async () => {
    const { checks, check } = createChecks();
    const b = require('./helpers.cjs').w2bBackend();
    const gen = b.start();
    b.push(gen, 2);
    await waitUntil(() => b.snapshot(gen).H === 2, 2000);
    const used = b.slotsUsed(gen);
    const settled = used.find(x => x.state === 0 && x.ticket >= 0);
    const dupRes = settled ? b.forceSettle(gen, settled.slot, settled.ticket, 1, 0) : null;
    const snap = b.snapshot(gen);
    b.stop();
    const t = await waitTerminal(b, gen, 2000);
    const v = verdict(t.snapshot);
    check('负向对照（重复结算注入）：duplicates=1、H/D 不重复增加、验收判决不通过（证明唯一结算检测有效）',
      !!settled && dupRes && dupRes.ok === false && snap.duplicates === 1 && snap.H === 2 && snap.D === 0 &&
      t.snapshot.H === 2 && t.snapshot.E === 2 && v.ok === false && v.errors.includes('duplicates'),
      JSON.stringify({ dupRes, duplicates: snap.duplicates, H: snap.H, errors: v.errors }));
    return out('F4-duplicate-negative', 'w2b', checks, { negative: t.snapshot }, { errors: v.errors });
  },

  /* ================= F5：消费者交接全路径 ================= */

  'F5-handoff-paths': async () => {
    const { checks, check } = createChecks();
    const mod = loadW2B();
    const { monitor } = loadMonitor(REPO, mod);
    const u = mod.uIOhook;
    const obs = mod.__obs;
    const evA = []; const evB = [];
    // (a) 成功返回 0：尚无事件时同代交接
    check('无活动代时 handoff 返回 -1', u.handoff() === -1);
    check('monitor 首次启动成功', monitor.start(e => evA.push(e)) === true);
    const gen = obs.currentGen();
    const fence0 = u.handoff();
    const swap0 = monitor.start(e => evB.push(e));
    obs.push(gen, 1);
    await waitUntil(() => evB.length === 1, 1500);
    check('成功返回 0 的交接：允许换人，新消费者收到后续 1 条，旧消费者未收',
      fence0 === 0 && swap0 === true && evA.length === 0 && evB.length === 1, JSON.stringify({ fence0, swap0, evA: evA.length, evB: evB.length }));
    // (b) 成功返回正票号
    obs.push(gen, 2);
    spinUntil(() => obs.snapshot(gen).E === 3, 1500);
    const fencePos = u.handoff();
    const evC = [];
    const swapPos = monitor.start(e => evC.push(e));
    await sleep(30);
    obs.push(gen, 1);
    await waitUntil(() => evC.length === 1, 1500);
    const snapPos = obs.snapshot(gen);
    check('成功返回正票号的交接：旧 2 票 D_handoff，新消费者只收交接后的 1 条',
      fencePos === 3 && swapPos === true && snapPos.D_handoff === 2 && evC.length === 1 && evB.length === 1,
      JSON.stringify({ fencePos, D_handoff: snapPos.D_handoff, evB: evB.length, evC: evC.length }));
    // (c) 函数缺失 → 拒绝交接并保留原消费者
    const origHandoff = u.handoff;
    u.handoff = undefined;
    const evD = [];
    const swapMissing = monitor.start(e => evD.push(e));
    const stMissing = monitor.status();
    obs.push(gen, 1);
    await waitUntil(() => evC.length === 2, 1500);
    check('handoff 函数缺失：交接失败（handoff-failed），不替换消费者，原消费者继续收到事件',
      swapMissing === false && stMissing.reason === 'handoff-failed' && evD.length === 0 && evC.length === 2,
      JSON.stringify({ swapMissing, reason: stMissing.reason, evD: evD.length, evC: evC.length }));
    // (d) 抛出异常 → 拒绝交接并保留原消费者；恢复后再次尝试成功
    u.handoff = () => { throw new Error('synthetic handoff failure'); };
    const swapThrow = monitor.start(e => evD.push(e));
    const stThrow = monitor.status();
    obs.push(gen, 1);
    await waitUntil(() => evC.length === 3, 1500);
    check('handoff 抛异常：交接失败且不替换消费者，原消费者继续收到事件',
      swapThrow === false && stThrow.reason === 'handoff-failed' && evD.length === 0 && evC.length === 3,
      JSON.stringify({ swapThrow, reason: stThrow.reason, evD: evD.length, evC: evC.length }));
    // (e) 返回 -1 → 拒绝交接并保留原消费者
    u.handoff = () => -1;
    const swapNeg = monitor.start(e => evD.push(e));
    obs.push(gen, 1);
    await waitUntil(() => evC.length === 4, 1500);
    check('handoff 返回 -1：视为不可交接，拒绝替换，原消费者继续收到事件',
      swapNeg === false && monitor.status().reason === 'handoff-failed' && evD.length === 0 && evC.length === 4,
      JSON.stringify({ swapNeg, evD: evD.length, evC: evC.length }));
    // (f) 交接失败后再次尝试（恢复真实 handoff）成功
    u.handoff = origHandoff;
    const swapRetry = monitor.start(e => evD.push(e));
    obs.push(gen, 1);
    await waitUntil(() => evD.length === 1, 1500);
    check('交接失败后再次尝试：恢复后成功换人，新消费者收到后续事件、旧消费者不再接收',
      swapRetry === true && evD.length === 1 && evC.length === 4,
      JSON.stringify({ swapRetry, evD: evD.length, evC: evC.length }));
    monitor.stop();
    const t = await waitTerminal({ snapshot: g => obs.snapshot(g) }, gen, 2000);
    const v = verdict(t.snapshot);
    check('交接全路径后终态合同满足（E=H+D、D_handoff=2、duplicates/missing=0）',
      t.ok && v.ok && t.snapshot.E === 8 && t.snapshot.D_handoff === 2 && t.snapshot.H === 6,
      JSON.stringify({ E: t.snapshot.E, H: t.snapshot.H, D_handoff: t.snapshot.D_handoff, errors: v.errors }));
    return out('F5-handoff-paths', 'w2b', checks, { final: t.snapshot }, { fences: { zero: fence0, pos: fencePos } });
  },

  'F5-handoff-negative': async () => {
    const { checks, check } = createChecks();
    const mod = loadW2B();
    const { monitor } = loadMonitor(REPO, mod);
    const obs = mod.__obs;
    const evA = []; const evB = [];
    monitor.start(e => evA.push(e));
    const gen = obs.currentGen();
    obs.push(gen, 2);
    spinUntil(() => obs.snapshot(gen).E === 2, 1500);
    // 负向对照：交接栅栏失效的错误实现 —— 旧 2 票在换人后被投递给新消费者
    const dis = obs.setHandoffDisabled(gen, true);
    monitor.start(e => evB.push(e));
    await sleep(40);
    const oldToB = evB.length;
    obs.push(gen, 1);
    await waitUntil(() => evB.length >= 3, 1500);
    monitor.stop();
    const t = await waitTerminal({ snapshot: g => obs.snapshot(g) }, gen, 2000);
    const v = verdict(t.snapshot);
    check('负向对照（交接栅栏失效错误实现）：旧 2 票被新消费者收到（oldToB=2），D_handoff=0，证明交接测试能捕获错误实现',
      dis.ok === true && oldToB === 2 && evB.length === 3 && t.snapshot.D_handoff === 0 && t.snapshot.H === 3,
      JSON.stringify({ oldToB, evB: evB.length, D_handoff: t.snapshot.D_handoff }));
    return out('F5-handoff-negative', 'w2b', checks, { negative: t.snapshot }, { oldToB, verdict: v });
  },

  'F5-handoff-stress': async () => {
    const { checks, check } = createChecks();
    const b = require('./helpers.cjs').w2bBackend();
    const gen = b.start();
    const consumers = [];
    let current = { fn: null, got: 0 };
    current.fn = () => { current.got += 1; };
    consumers.push(current);
    b.u.on('keydown', current.fn);
    for (let round = 0; round < 100; round += 1) {
      // 每次交接前先入队 1 条旧票（同步不让出事件循环），随后立即 handoff 并更换监听
      b.push(gen, 1);
      spinUntil(() => b.snapshot(gen).E === round + 1, 1500);
      const fence = b.handoff();
      if (!(typeof fence === 'number' && fence === round + 1)) throw new Error('handoff fence mismatch at round ' + round + ': ' + fence);
      b.u.off('keydown', current.fn);
      const next = { fn: null, got: 0 };
      next.fn = () => { next.got += 1; };
      current = next;
      consumers.push(next);
      b.u.on('keydown', current.fn);
    }
    // 交接完成后推入 5 条新事件：只应由最终消费者收到且恰好一次
    b.push(gen, 5);
    await waitUntil(() => b.snapshot(gen).H === 5 && b.snapshot(gen).D === 100, 5000);
    b.stop();
    const t = await waitTerminal(b, gen, 3000);
    const v = verdict(t.snapshot);
    const totalGot = consumers.reduce((a, x) => a + x.got, 0);
    check('100 次同代消费者交接：100 张旧票全部 D_handoff，5 张新票只交付给最终消费者且恰好一次',
      t.ok && v.ok && t.snapshot.D_handoff === 100 && t.snapshot.H === 5 && t.snapshot.E === 105 && totalGot === 5 && current.got === 5,
      JSON.stringify({ E: t.snapshot.E, H: t.snapshot.H, D_handoff: t.snapshot.D_handoff, totalGot, errors: v.errors }));
    check('交接压力后无重复/缺失/越代（duplicates=0、missing=0、staleCrossGen=0）',
      t.snapshot.duplicates === 0 && t.snapshot.missing === 0 && t.snapshot.staleCrossGen === 0);
    return out('F5-handoff-stress', 'w2b', checks, { final: t.snapshot }, { totalGot, rounds: 100 });
  },

  'F1-gen-stress-100': async () => {
    const { checks, check } = createChecks();
    const b = require('./helpers.cjs').w2bBackend();
    const gens = [];
    for (let i = 0; i < 100; i += 1) {
      const g = b.start();
      b.push(g, 2);
      spinUntil(() => b.snapshot(g).E === 2, 1500);
      b.stop();
      gens.push(g);
    }
    await sleep(80);
    const results = [];
    for (const g of gens) {
      const t = await waitTerminal(b, g, 3000);
      results.push({ gen: g, ok: t.ok, snap: t.snapshot, v: verdict(t.snapshot) });
    }
    const bad = results.filter(r => !r.ok || !r.v.ok || r.snap.E !== 2 || r.snap.H + r.snap.D !== 2);
    const stale = results.reduce((a, r) => a + r.snap.staleCrossGen, 0);
    check('100 代快速重开：全部终态合同满足（E=2=H+D、无重复/缺失、无越代）', bad.length === 0 && stale === 0,
      JSON.stringify({ bad: bad.slice(0, 2).map(r => r.v.errors), stale }));
    return out('F1-gen-stress-100', 'w2b', checks, {}, { gens: gens.length, stale });
  }
};

module.exports = { scenarios };
