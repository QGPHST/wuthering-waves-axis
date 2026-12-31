'use strict';
/* W2B 原生代际隔离测试场景（T0–T11 + 四类对照 + 修前基线反例）。
 * 全部合成事件；不安装系统钩子、不做输入模拟。
 * 用法：node scenarios.cjs <name> → stdout 输出 __W2B_RESULT__<json> */

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {
  REPO, W2A_REPO, sleep, waitUntil, spinUntil, createChecks, loadMonitor,
  isTerminal, waitTerminal, verdict, w2bBackend, w2aBackend
} = require('./helpers.cjs');

function out(scenario, backendKind, checks, snapshots, extra) {
  return { scenario, backend: backendKind, checks, snapshots: snapshots || {}, extra: extra || {} };
}

const scenarios = {

  /* ================= W2B（修后：生产共用核心 + 测试变体） ================= */

  'T0': async () => {
    const { checks, check } = createChecks();
    const b = w2bBackend();
    const gen = b.start();
    await sleep(25);
    b.stop();
    const t = await waitTerminal(b, gen, 2000);
    const v = verdict(t.snapshot);
    check('零流量关闭终态合同全部满足', t.ok && v.ok && t.snapshot.E === 0 && t.snapshot.H === 0 && t.snapshot.D === 0 &&
      t.snapshot.R === 0 && t.snapshot.entryClosed === 1 && t.snapshot.workerExited === 1 && t.snapshot.tsfnFinalized === 1,
      JSON.stringify({ snap: t.snapshot, errors: v.errors }));
    return out('T0', 'w2b', checks, { final: t.snapshot });
  },

  'T1': async () => {
    const { checks, check } = createChecks();
    const b = w2bBackend();
    let got = 0;
    const listener = () => { got += 1; };
    b.u.on('keydown', listener);
    const gen = b.start();
    b.push(gen, 5);
    await waitUntil(() => b.snapshot(gen).H === 5, 1500);
    const mid = b.snapshot(gen);
    b.stop();
    b.u.off('keydown', listener);
    const t = await waitTerminal(b, gen, 2000);
    const v = verdict(t.snapshot);
    const tickets = b.tickets(gen);
    check('5 个合法事件全部交付业务监听且各一次', mid.H === 5 && got === 5 && t.snapshot.E === 5 && t.snapshot.H === 5 && t.snapshot.D === 0,
      JSON.stringify({ got, mid: { E: mid.E, H: mid.H } }));
    check('终态合同满足（E=H+D、duplicates/missing=0、entryClosed/workerExited/tsfnFinalized=1）', t.ok && v.ok, JSON.stringify(v.errors));
    return out('T1', 'w2b', checks, { mid, final: t.snapshot }, { ticketsAvailable: tickets.length });
  },

  'T2-rapid-reopen': async () => {
    const { checks, check } = createChecks();
    const b = w2bBackend();
    let secondGot = 0;
    const listener = () => { secondGot += 1; };
    const g1 = b.start();
    b.push(g1, 10);
    spinUntil(() => b.snapshot(g1).E === 10, 2000);
    b.stop();
    const atStop1 = b.snapshot(g1);
    const g2 = b.start();
    b.u.on('keydown', listener);
    await sleep(40);
    const snap1 = b.snapshot(g1);
    b.push(g2, 2);
    await waitUntil(() => b.snapshot(g2).H === 2, 1500);
    b.stop();
    b.u.off('keydown', listener);
    const t1 = await waitTerminal(b, g1, 2500);
    const t2 = await waitTerminal(b, g2, 2500);
    const v1 = verdict(t1.snapshot); const v2 = verdict(t2.snapshot);
    check('旧代 stop 立即返回：入口已关闭、队列仍积压 10、finalize 尚未到达',
      atStop1.entryClosed === 1 && atStop1.queueDepth === 10 && atStop1.tsfnFinalized === 0,
      JSON.stringify({ entryClosed: atStop1.entryClosed, queueDepth: atStop1.queueDepth, finalized: atStop1.tsfnFinalized }));
    check('修后旧票零误投：旧代 10 票全部在旧代结算为 D(closed_gen)，新代监听只收到自身 2 条',
      snap1.staleCrossGen === 0 && secondGot === 2 && t1.snapshot.D_closed_gen === 10 && t1.snapshot.H === 0,
      JSON.stringify({ staleCrossGen: snap1.staleCrossGen, secondGot, D_closed_gen: t1.snapshot.D_closed_gen }));
    check('两代终态合同满足', t1.ok && t2.ok && v1.ok && v2.ok && t2.snapshot.E === 2 && t2.snapshot.H === 2,
      JSON.stringify({ e1: v1.errors, e2: v2.errors }));
    return out('T2-rapid-reopen', 'w2b', checks, { atStop1, gen1: t1.snapshot, gen2: t2.snapshot }, { secondGot });
  },

  'T3-backlog': async () => {
    const { checks, check } = createChecks();
    const b = w2bBackend();
    const gen = b.start();
    b.push(gen, 200);
    spinUntil(() => b.snapshot(gen).E === 200, 3000);
    b.stop();
    const atStop = b.snapshot(gen);
    const t = await waitTerminal(b, gen, 3000);
    const v = verdict(t.snapshot);
    check('stop 返回时入口已关闭且队列积压 200', atStop.entryClosed === 1 && atStop.queueDepth === 200 && atStop.H === 0,
      JSON.stringify({ entryClosed: atStop.entryClosed, queueDepth: atStop.queueDepth }));
    check('积压 200 票排空并全部在旧代结算为 D(closed_gen)，终态合同满足',
      t.ok && v.ok && t.snapshot.E === 200 && t.snapshot.H === 0 && t.snapshot.D_closed_gen === 200 && t.snapshot.enqueueAfterClose === 0,
      JSON.stringify({ errors: v.errors, D_closed_gen: t.snapshot.D_closed_gen }));
    return out('T3-backlog', 'w2b', checks, { atStop, final: t.snapshot });
  },

  'T3-inflight': async () => {
    const { checks, check } = createChecks();
    const b = w2bBackend();
    const gen = b.start();
    b.setDelay(gen, 30);
    b.push(gen, 1);
    await sleep(10);
    b.stop();
    const t = await waitTerminal(b, gen, 2000);
    const v = verdict(t.snapshot);
    check('关闭屏障先于在途 dispatch：在途事件被拒绝入队（R_after_close=1、E=0、enqueueAfterClose=0）',
      t.ok && v.ok && t.snapshot.E === 0 && t.snapshot.R_after_close === 1 && t.snapshot.enqueueAfterClose === 0,
      JSON.stringify({ E: t.snapshot.E, R_after_close: t.snapshot.R_after_close, errors: v.errors }));
    return out('T3-inflight', 'w2b', checks, { final: t.snapshot });
  },

  'T4-d10': async () => {
    const { checks, check } = createChecks();
    const mod = require('./helpers.cjs').loadW2B();
    const { monitor } = loadMonitor(REPO, mod);
    const u = mod.uIOhook;
    const obs = mod.__obs;
    const origRemove = u.removeListener.bind(u);
    const origOff = u.off.bind(u);
    check('诊断后端（带隔离标记）被生产 monitor 接受', monitor.available() === true && monitor.prepareStart() === true);
    const ev1 = [];
    const firstStarted = monitor.start(e => ev1.push(e));
    obs.push(obs.currentGen(), 2);
    await waitUntil(() => ev1.length === 2, 1500);
    check('首次启动成功并收到 2 个事件', firstStarted === true && ev1.length === 2, JSON.stringify({ firstStarted, got: ev1.length }));
    monitor.stop();
    u.removeListener = () => { throw new Error('synthetic unbind failure'); };
    u.off = () => { throw new Error('synthetic off failure'); };
    for (let i = 0; i < 3; i += 1) {
      if (!monitor.start(() => {})) break;
      obs.push(obs.currentGen(), 1);
      await sleep(15);
      monitor.stop();
    }
    const refused = monitor.start(() => {});
    const st = monitor.status();
    const perType = ['keydown', 'keyup', 'mousedown', 'mouseup'].map(t => u.listeners(t).length);
    const errText = monitor.recordingError();
    check('D10 持续解绑失败累计到上限后拒启（cleanup-limit）', refused === false && st.reason === 'cleanup-limit' && st.canStart === false,
      JSON.stringify({ refused, reason: st.reason, reserved: st.reserved }));
    check('D10 每类残留 ≤3、合计 ≤12，拒启提示含清理与重启指引', perType.every(n => n <= 3) && perType.reduce((a, c) => a + c, 0) <= 12 &&
      /键鼠监听尚未清理完成/.test(errText) && /重启 WWAxis/.test(errText), JSON.stringify(perType));
    u.removeListener = origRemove;
    u.off = origOff;
    const prepared = monitor.prepareStart();
    const ev2 = [];
    const restarted = monitor.start(e => ev2.push(e));
    const activeListeners = u.listeners('keydown').length;
    obs.push(obs.currentGen(), 2);
    await waitUntil(() => ev2.length === 2, 1500);
    monitor.stop();
    const stEnd = monitor.status();
    check('D10 恢复后补清成功、新会话可用、监听清理干净',
      prepared === true && restarted === true && activeListeners === 1 && ev2.length === 2 &&
      stEnd.residual.every(n => n === 0) && stEnd.reserved.every(n => n === 0) && u.listeners('keydown').length === 0,
      JSON.stringify({ prepared, restarted, activeListeners, got: ev2.length, end: stEnd.residual }));
    await waitUntil(() => obs.all().every(s => s.tsfnFinalized === 1 && s.queueDepth === 0 && s.inFlight === 0 && s.missing === 0), 2500);
    const all = obs.all();
    const bad = all.filter(s => s.E !== s.H + s.D || s.duplicates !== 0 || s.missing !== 0 || s.tsfnFinalized !== 1);
    check('全部代满足 E=H+D、duplicates/missing=0、终态 finalize', all.length >= 4 && bad.length === 0,
      JSON.stringify({ gens: all.length, bad: bad.map(s => ({ E: s.E, H: s.H, D: s.D, fin: s.tsfnFinalized, dup: s.duplicates, miss: s.missing })) }));
    return out('T4-d10', 'w2b', checks, {}, { perType, gens: all.length });
  },

  'T5-stale': async () => {
    const { checks, check } = createChecks();
    const b = w2bBackend();
    let got = 0;
    const g1 = b.start();
    b.push(g1, 3);
    spinUntil(() => b.snapshot(g1).E === 3, 2000);
    b.stop();
    const g2 = b.start();
    b.u.on('keydown', () => { got += 1; });
    await sleep(30);
    const s1 = b.snapshot(g1);
    b.push(g2, 1);
    await waitUntil(() => b.snapshot(g2).H === 1, 1500);
    b.stop();
    const t1 = await waitTerminal(b, g1, 2000);
    const t2 = await waitTerminal(b, g2, 2000);
    check('修后反例被阻断：旧代 3 票结算 D(closed_gen)、新代监听只收到自身 1 条',
      s1.staleCrossGen === 0 && got === 1 && t1.snapshot.D_closed_gen === 3 && t1.snapshot.H === 0 && t2.snapshot.H === 1,
      JSON.stringify({ got, D_closed_gen: t1.snapshot.D_closed_gen, stale: s1.staleCrossGen }));
    check('两代终态合同满足', verdict(t1.snapshot).ok && verdict(t2.snapshot).ok);
    return out('T5-stale', 'w2b', checks, { gen1: t1.snapshot, gen2: t2.snapshot }, { got });
  },

  'T6-repeat': async () => {
    const { checks, check } = createChecks();
    const b = w2bBackend();
    const gen = b.start();
    b.push(gen, 1);
    await waitUntil(() => b.snapshot(gen).H === 1, 1500);
    b.stop();
    b.stop(); // 重复 stop：包装层幂等返回
    const t = await waitTerminal(b, gen, 2000);
    check('重复 stop 不崩溃、终态仍满足合同', t.ok && verdict(t.snapshot).ok && t.snapshot.E === 1 && t.snapshot.H === 1,
      JSON.stringify(verdict(t.snapshot).errors));
    return out('T6-repeat', 'w2b', checks, { final: t.snapshot });
  },

  'T6-reentrant': async () => {
    const { checks, check } = createChecks();
    const b = w2bBackend();
    const gen = b.start();
    b.u.once('keydown', () => { b.u.stop(); });
    b.push(gen, 3);
    spinUntil(() => b.snapshot(gen).E === 3, 2000);
    const t = await waitTerminal(b, gen, 2000);
    const v = verdict(t.snapshot);
    check('回调内重入 stop 不死锁，E=3=H(1)+D(closed_gen 2)，inFlight=0',
      t.ok && v.ok && t.snapshot.E === 3 && t.snapshot.H === 1 && t.snapshot.D_closed_gen === 2 && t.snapshot.inFlight === 0,
      JSON.stringify({ errors: v.errors, H: t.snapshot.H, D_closed_gen: t.snapshot.D_closed_gen }));
    return out('T6-reentrant', 'w2b', checks, { final: t.snapshot });
  },

  'T6-swap-consumer': async () => {
    const { checks, check } = createChecks();
    const mod = require('./helpers.cjs').loadW2B();
    const { monitor } = loadMonitor(REPO, mod);
    const u = mod.uIOhook;
    const obs = mod.__obs;
    const evA = [];
    const evB = [];
    check('生产 monitor 首次启动成功', monitor.start(e => evA.push(e)) === true);
    const gen = obs.currentGen();
    obs.push(gen, 3);
    spinUntil(() => obs.snapshot(gen).E === 3, 2000);
    // 同一原生代直接更换业务消费者：monitor.start(onB) 触发原生 handoff 栅栏
    const swapped = monitor.start(e => evB.push(e));
    const fence = obs.snapshot(gen).handoffFence;
    await sleep(40);
    const oldToB = evB.length;
    obs.push(gen, 2);
    await waitUntil(() => evB.length === 2, 1500);
    monitor.stop();
    const t = await waitTerminal({ snapshot: g => obs.snapshot(g) }, gen, 2000);
    const v = verdict(t.snapshot);
    check('同代换消费者经原生栅栏：旧 3 票结算 D(handoff)，新消费者只收到换人后的 2 票',
      swapped === true && fence === 3 && oldToB === 0 && evA.length === 0 && evB.length === 2 &&
      t.snapshot.D_handoff === 3 && t.snapshot.H === 2 && t.snapshot.E === 5,
      JSON.stringify({ swapped, fence, oldToB, evA: evA.length, evB: evB.length, D_handoff: t.snapshot.D_handoff }));
    check('同代交接后终态合同满足', t.ok && v.ok, JSON.stringify(v.errors));
    return out('T6-swap-consumer', 'w2b', checks, { final: t.snapshot }, { oldToB, evB: evB.length });
  },

  'T6-start-fail': async () => {
    const { checks, check } = createChecks();
    const b = w2bBackend();
    b.failNextStart();
    let threw = false;
    try { b.start(); } catch (err) { threw = true; }
    const afterFail = b.currentGen();
    let ok = false;
    let gen = null;
    try { gen = b.start(); ok = true; } catch (err) { ok = false; }
    let got = 0;
    b.u.on('keydown', () => { got += 1; });
    if (gen != null) { b.push(gen, 1); await waitUntil(() => b.snapshot(gen).H === 1, 1500); b.stop(); }
    const t = gen != null ? await waitTerminal(b, gen, 2000) : { snapshot: null, ok: false };
    check('启动失败抛错且回滚活动代（currentGen=null），随后可正常启动并交付首个合法输入',
      threw === true && afterFail == null && ok === true && got === 1 && t.ok && verdict(t.snapshot).ok && t.snapshot.H === 1,
      JSON.stringify({ threw, afterFail, ok, got, errors: t.snapshot ? verdict(t.snapshot).errors : ['no_snapshot'] }));
    return out('T6-start-fail', 'w2b', checks, { final: t.snapshot });
  },

  'T7-stress': async () => {
    const { checks, check } = createChecks();
    const b = w2bBackend();
    const deliveredGens = [];
    for (const rounds of [1, 3, 12]) {
      for (let i = 0; i < rounds; i += 1) {
        const g = b.start();
        b.push(g, 2);
        await waitUntil(() => b.snapshot(g).H === 2, 1500);
        b.stop();
        const t = await waitTerminal(b, g, 2000);
        deliveredGens.push({ rounds, gen: g, snap: t.snapshot });
      }
    }
    const rapidGens = [];
    for (const rounds of [1, 3, 12, 100]) {
      for (let i = 0; i < rounds; i += 1) {
        const g = b.start();
        b.push(g, 2);
        spinUntil(() => b.snapshot(g).E === 2, 1500);
        b.stop();
        rapidGens.push({ rounds, gen: g });
      }
    }
    await sleep(80);
    const rapidResults = [];
    for (const item of rapidGens) {
      const t = await waitTerminal(b, item.gen, 3000);
      rapidResults.push({ rounds: item.rounds, gen: item.gen, ok: t.ok, snap: t.snapshot, verdict: verdict(t.snapshot) });
    }
    const badDelivered = deliveredGens.filter(x => !isTerminal(x.snap) || !verdict(x.snap).ok || x.snap.H !== 2);
    const badRapid = rapidResults.filter(x => !x.ok || !x.verdict.ok || x.snap.E !== 2 || x.snap.H + x.snap.D !== 2);
    const sumStale = rapidResults.reduce((a, x) => a + x.snap.staleCrossGen, 0) +
      deliveredGens.reduce((a, x) => a + x.snap.staleCrossGen, 0);
    const sumDup = rapidResults.reduce((a, x) => a + x.snap.duplicates + x.snap.missing, 0);
    check('交付组 16 代（1/3/12 轮）全部 H=2、终态合同满足', badDelivered.length === 0, JSON.stringify(badDelivered.slice(0, 2)));
    check('快速重开组 116 代（1/3/12/100 轮）全部 E=2=H+D、无重复/缺失、终态合同满足',
      badRapid.length === 0 && sumDup === 0, JSON.stringify(badRapid.slice(0, 2).map(x => x.verdict.errors)));
    check('全部 132 代 staleCrossGen 合计为 0', sumStale === 0, String(sumStale));
    return out('T7-stress', 'w2b', checks, {}, { delivered: deliveredGens.length, rapid: rapidResults.length, sumStale, sumDup });
  },

  'T8-timeout': async () => {
    const { checks, check } = createChecks();
    const b = w2bBackend();
    const gen = b.start();
    b.push(gen, 20);
    spinUntil(() => b.snapshot(gen).E === 20, 3000);
    b.stop();
    const t0 = Date.now();
    while (Date.now() - t0 < 60) { /* 阻塞事件循环，使 TSFN 回调/finalize 无法运行 */ }
    const snapA = b.snapshot(gen);
    const vA = verdict(snapA);
    const t = await waitTerminal(b, gen, 3000);
    const v = verdict(t.snapshot);
    check('超时/未达终态不得伪造完成：阻塞期快照 queueDepth=20、finalized=0、判决不通过',
      snapA.queueDepth === 20 && snapA.tsfnFinalized === 0 && vA.ok === false,
      JSON.stringify({ queueDepth: snapA.queueDepth, finalized: snapA.tsfnFinalized, errors: vA.errors }));
    check('事件循环恢复后收敛到终态并满足合同（D_closed_gen=20）',
      t.ok && v.ok && t.snapshot.D_closed_gen === 20 && t.snapshot.queueDepth === 0, JSON.stringify(v.errors));
    return out('T8-timeout', 'w2b', checks, { blocked: snapA, final: t.snapshot });
  },

  'T8-abnormal': async () => {
    const { checks, check } = createChecks();
    const b = w2bBackend();
    const gen = b.start();
    b.u.on('keydown', () => { throw new Error('synthetic consumer failure'); });
    b.push(gen, 1);
    await waitUntil(() => b.snapshot(gen).D_js_rejected === 1, 1500);
    b.stop();
    const t = await waitTerminal(b, gen, 2000);
    const v = verdict(t.snapshot);
    check('消费者回调异常被捕获并结算 D(js_rejected)，进程存活，终态合同满足',
      t.ok && v.ok && t.snapshot.jsErrors === 1 && t.snapshot.D_js_rejected === 1 && t.snapshot.E === 1 && t.snapshot.H === 0,
      JSON.stringify({ jsErrors: t.snapshot.jsErrors, D_js_rejected: t.snapshot.D_js_rejected, errors: v.errors }));
    return out('T8-abnormal', 'w2b', checks, { final: t.snapshot });
  },

  'T9-restart': async () => {
    const { checks, check } = createChecks();
    const b = w2bBackend();
    const g1 = b.start();
    b.push(g1, 3);
    await waitUntil(() => b.snapshot(g1).H === 3, 1500);
    b.stop();
    const t1 = await waitTerminal(b, g1, 2000);
    const g2 = b.start();
    let got = 0;
    const listener = () => { got += 1; };
    b.u.on('keydown', listener);
    b.push(g2, 1);
    await waitUntil(() => b.snapshot(g2).H === 1, 1500);
    const during = b.u.listeners('keydown').length;
    b.stop();
    b.u.off('keydown', listener);
    const t2 = await waitTerminal(b, g2, 2000);
    check('正常关闭后合法重启：新代首个合法输入准确交付一次、现役监听 1 组不被旧代清理误删',
      t1.ok && verdict(t1.snapshot).ok && t1.snapshot.H === 3 && got === 1 && during === 1 &&
      t2.ok && verdict(t2.snapshot).ok && t2.snapshot.E === 1 && t2.snapshot.H === 1,
      JSON.stringify({ got, during, e1: verdict(t1.snapshot).errors, e2: verdict(t2.snapshot).errors }));
    return out('T9-restart', 'w2b', checks, { gen1: t1.snapshot, gen2: t2.snapshot });
  },

  'T10-normal': async () => {
    const { checks, check } = createChecks();
    const b = w2bBackend();
    const gen = b.start();
    b.push(gen, 3);
    await waitUntil(() => b.snapshot(gen).H === 3, 1500);
    b.stop();
    const t = await waitTerminal(b, gen, 2000);
    check('子进程内正常关闭并满足终态合同', t.ok && verdict(t.snapshot).ok && t.snapshot.H === 3);
    return out('T10-normal', 'w2b', checks, { final: t.snapshot });
  },

  'T10-exit-without-stop': async () => {
    const b = w2bBackend();
    const gen = b.start();
    b.push(gen, 5);
    spinUntil(() => b.snapshot(gen).E === 5, 2000);
    process.stdout.write('\n__W2B_READY__\n');
    process.exit(7); // 未 stop 直接退出：验证 env cleanup 不挂起且真实退出码 7
  },

  'T10-killed': async () => {
    const b = w2bBackend();
    const gen = b.start();
    b.push(gen, 100);
    spinUntil(() => b.snapshot(gen).E === 100, 3000);
    process.stdout.write('\n__W2B_READY__\n');
    setInterval(() => {}, 1000);
    await new Promise(() => {});
  },

  'T11-monitor': async () => {
    const { checks, check } = createChecks();
    const mod = require('./helpers.cjs').loadW2B();
    const { monitor } = loadMonitor(REPO, mod);
    const obs = mod.__obs;
    const evA = [];
    const evB = [];
    const started1 = monitor.start(e => evA.push(e));
    const g1 = obs.currentGen();
    obs.push(g1, 5);
    spinUntil(() => obs.snapshot(g1).E === 5, 2000);
    monitor.stop();
    const started2 = monitor.start(e => evB.push(e));
    const g2 = obs.currentGen();
    await sleep(40);
    const snap1 = obs.snapshot(g1);
    obs.push(g2, 1);
    await waitUntil(() => evB.length === 1, 1500);
    monitor.stop();
    const t1 = await waitTerminal({ snapshot: g => obs.snapshot(g) }, g1, 2000);
    const t2 = await waitTerminal({ snapshot: g => obs.snapshot(g) }, g2, 2000);
    check('修后生产 monitor 第二会话不收到旧代事件，仅收到自身 1 条；旧代 5 票结算 D(closed_gen)',
      started1 === true && started2 === true && evB.length === 1 && snap1.staleCrossGen === 0 && t1.snapshot.D_closed_gen === 5,
      JSON.stringify({ evB: evB.length, D_closed_gen: t1.snapshot.D_closed_gen, stale: snap1.staleCrossGen }));
    check('两代终态合同满足', t1.ok && t2.ok && verdict(t1.snapshot).ok && verdict(t2.snapshot).ok && t2.snapshot.H === 1);
    return out('T11-monitor', 'w2b', checks, { gen1: t1.snapshot, gen2: t2.snapshot }, { evB: evB.length });
  },

  'T11-degrade-old-module': async () => {
    const { checks, check } = createChecks();
    const { EventEmitter } = require('node:events');
    const fakeOld = { uIOhook: new EventEmitter(), EventType: {}, UiohookKey: {} };
    const { monitor, restore } = loadMonitor(REPO, fakeOld);
    const avail = monitor.available();
    const started = monitor.start(() => {});
    const st = monitor.status();
    const err = monitor.recordingError();
    restore();
    check('旧式模块（无隔离标记）被拒绝：available=false、reason=module-unavailable、start=false、提示不可用',
      avail === false && started === false && st.reason === 'module-unavailable' && st.backend === null && /不可用/.test(err),
      JSON.stringify({ avail, started, reason: st.reason, err }));
    return out('T11-degrade-old', 'w2b', checks, {}, { reason: st.reason });
  },

  'T11-degrade-missing': async () => {
    const { checks, check } = createChecks();
    const Module = require('node:module');
    const orig = Module._load;
    Module._load = function (request, parent, isMain) {
      if (request === 'uiohook-napi') throw new Error('Cannot find module (synthetic missing)');
      return orig.apply(this, arguments);
    };
    const p = path.join(REPO, 'desktop', 'input-monitor.js');
    delete require.cache[require.resolve(p)];
    let monitor = null;
    let threw = false;
    try { monitor = require(p); } catch (err) { threw = true; }
    let avail = null; let started = null; let reason = null;
    if (monitor) { avail = monitor.available(); started = monitor.start(() => {}); reason = monitor.status().reason; }
    Module._load = orig;
    check('缺包时降级安全模式：加载不抛错、available=false、start=false、reason=module-unavailable',
      threw === false && avail === false && started === false && reason === 'module-unavailable',
      JSON.stringify({ threw, avail, started, reason }));
    return out('T11-degrade-missing', 'w2b', checks, {}, { reason });
  },

  'gate-controls': async () => {
    const { checks, check } = createChecks();
    const { verifyNativeInput } = require(path.join(REPO, 'tools', 'verify-native-input.cjs'));
    const base = verifyNativeInput({ root: REPO });
    check('有效安装根通过全部门禁检查', base.ok === true, JSON.stringify(base.failed));
    const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'wwaxis-w2b-gate-'));
    function makeFixture(name, mutate) {
      const dir = path.join(tmpRoot, name);
      fs.mkdirSync(path.join(dir, 'native', 'uiohook-isolated'), { recursive: true });
      fs.mkdirSync(path.join(dir, 'vendor'), { recursive: true });
      fs.mkdirSync(path.join(dir, 'desktop'), { recursive: true });
      fs.copyFileSync(path.join(REPO, 'package.json'), path.join(dir, 'package.json'));
      fs.copyFileSync(path.join(REPO, 'package-lock.json'), path.join(dir, 'package-lock.json'));
      fs.copyFileSync(path.join(REPO, 'native', 'uiohook-isolated', 'expected-build.json'), path.join(dir, 'native', 'uiohook-isolated', 'expected-build.json'));
      fs.copyFileSync(path.join(REPO, 'vendor', 'uiohook-napi-1.5.5-wwaxis.3.tgz'), path.join(dir, 'vendor', 'uiohook-napi-1.5.5-wwaxis.3.tgz'));
      fs.copyFileSync(path.join(REPO, 'desktop', 'input-monitor.js'), path.join(dir, 'desktop', 'input-monitor.js'));
      fs.cpSync(path.join(REPO, 'node_modules', 'uiohook-napi'), path.join(dir, 'node_modules', 'uiohook-napi'), { recursive: true });
      if (mutate) mutate(dir);
      return verifyNativeInput({ root: dir });
    }
    const rOld = makeFixture('old-module', dir => {
      // 自包含构造“旧官方预编译包”夹具（不依赖 R7 目录）：无隔离标记 + prebuilds + dist 入口
      const oldDir = path.join(dir, 'node_modules', 'uiohook-napi');
      fs.rmSync(oldDir, { recursive: true, force: true });
      fs.mkdirSync(path.join(oldDir, 'dist'), { recursive: true });
      fs.mkdirSync(path.join(oldDir, 'prebuilds', 'win32-x64'), { recursive: true });
      fs.writeFileSync(path.join(oldDir, 'package.json'), JSON.stringify({ name: 'uiohook-napi', version: '1.5.5', main: 'dist/index.js' }));
      fs.writeFileSync(path.join(oldDir, 'dist', 'index.js'),
        "const { EventEmitter } = require('node:events'); module.exports = { uIOhook: new EventEmitter(), EventType: {}, UiohookKey: {} };\n");
      fs.writeFileSync(path.join(oldDir, 'prebuilds', 'win32-x64', 'uiohook-napi.node'), 'legacy-prebuild');
    });
    check('失败对照：旧预编译模块（无隔离标记/prebuilds）被门禁拒绝', rOld.ok === false, rOld.failed.map(f => f.name).join('; '));
    const rReg = makeFixture('registry-dep', dir => {
      const p = path.join(dir, 'package.json');
      const pkg = JSON.parse(fs.readFileSync(p, 'utf8'));
      pkg.optionalDependencies['uiohook-napi'] = '^1.5.5';
      fs.writeFileSync(p, JSON.stringify(pkg, null, 2));
    });
    check('失败对照：依赖指向 registry 版本被门禁拒绝', rReg.ok === false, rReg.failed.map(f => f.name).join('; '));
    const rLock = makeFixture('lock-tamper', dir => {
      const p = path.join(dir, 'package-lock.json');
      const lock = JSON.parse(fs.readFileSync(p, 'utf8'));
      lock.packages['node_modules/uiohook-napi'].integrity = 'sha512-AAAA';
      fs.writeFileSync(p, JSON.stringify(lock, null, 2));
    });
    check('失败对照：锁文件完整性不匹配被门禁拒绝', rLock.ok === false, rLock.failed.map(f => f.name).join('; '));
    const rUnpacked = makeFixture('unpacked-legacy', dir => {
      const up = path.join(dir, 'dist', 'win-unpacked', 'resources', 'app.asar.unpacked', 'node_modules', 'uiohook-napi');
      fs.mkdirSync(path.join(up, 'prebuilds', 'win32-x64'), { recursive: true });
      fs.writeFileSync(path.join(up, 'prebuilds', 'win32-x64', 'uiohook-napi.node'), 'legacy');
    });
    const rUnpackedReport = verifyNativeInput({ root: path.join(tmpRoot, 'unpacked-legacy'), unpacked: 'dist/win-unpacked' });
    check('失败对照：解包区仅含旧 prebuild 被门禁拒绝', rUnpackedReport.ok === false && rUnpacked.ok === true,
      rUnpackedReport.failed.map(f => f.name).join('; '));
    const rMissing = makeFixture('missing-pkg', dir => {
      fs.rmSync(path.join(dir, 'node_modules', 'uiohook-napi'), { recursive: true, force: true });
    });
    check('失败对照：缺包被门禁拒绝', rMissing.ok === false, rMissing.failed.map(f => f.name).join('; '));
    try { fs.rmSync(tmpRoot, { recursive: true, force: true }); } catch { /* ignore */ }
    return out('gate-controls', 'w2b', checks, {}, { controls: 5 });
  },

  /* ================= W2A 修前生产等价基线（模式 A，用于修前红对照） ================= */

  'B-T1-positive': async () => {
    const { checks, check } = createChecks();
    const b = w2aBackend();
    let got = 0;
    b.u.on('keydown', () => { got += 1; });
    const g = b.start();
    b.push(g, 5);
    await waitUntil(() => b.snapshot(g).H === 5, 1500);
    b.stop();
    const t = await waitTerminal(b, g, 2000);
    check('修前基线合法正向对照：5 条合法输入正常交付', t.ok && got === 5 && t.snapshot.H === 5 && t.snapshot.E === 5,
      JSON.stringify({ got, E: t.snapshot.E, H: t.snapshot.H }));
    return out('B-T1-positive', 'w2a', checks, { final: t.snapshot }, { got });
  },

  'B-T2': async () => {
    const { checks, check } = createChecks();
    const b = w2aBackend();
    let got = 0;
    const g1 = b.start();
    b.push(g1, 10);
    spinUntil(() => b.snapshot(g1).E === 10, 2000);
    b.stop();
    const atStop = b.snapshot(g1);
    const g2 = b.start();
    b.u.on('keydown', () => { got += 1; });
    await sleep(40);
    const snap1 = b.snapshot(g1);
    b.push(g2, 2);
    await waitUntil(() => b.snapshot(g2).H === 2, 1500);
    b.stop();
    check('修前红：旧代 10 票进入新监听，同时新代 2 票可交付（合计 12）',
      atStop.queueDepth === 10 && snap1.staleCrossGen === 10 && got === 12,
      JSON.stringify({ queueDepthAtStop: atStop.queueDepth, staleCrossGen: snap1.staleCrossGen, got }));
    return out('B-T2', 'w2a', checks, { gen1: snap1 }, { got });
  },

  'B-T5': async () => {
    const { checks, check } = createChecks();
    const b = w2aBackend();
    let got = 0;
    const g1 = b.start();
    b.push(g1, 3);
    spinUntil(() => b.snapshot(g1).E === 3, 2000);
    b.stop();
    const g2 = b.start();
    b.u.on('keydown', () => { got += 1; });
    await sleep(30);
    const s1 = b.snapshot(g1);
    b.push(g2, 1);
    await waitUntil(() => b.snapshot(g2).H === 1, 1500);
    b.stop();
    check('修前红：旧代 3 票进入新监听，新代 1 票可交付（合计 4）',
      s1.staleCrossGen === 3 && got === 4, JSON.stringify({ staleCrossGen: s1.staleCrossGen, got }));
    return out('B-T5', 'w2a', checks, { gen1: s1 }, { got });
  },

  'B-T7': async () => {
    const { checks, check } = createChecks();
    const b = w2aBackend();
    const gens = [];
    for (let i = 0; i < 10; i += 1) {
      const g = b.start();
      b.push(g, 2);
      spinUntil(() => b.snapshot(g).E === 2, 1500);
      b.stop();
      gens.push(g);
    }
    const g11 = b.start();
    await sleep(40);
    b.push(g11, 1);
    await waitUntil(() => b.snapshot(g11).H === 1, 1500);
    const snaps = gens.map(g => b.snapshot(g));
    b.stop();
    const staleTotal = snaps.reduce((a, s) => a + s.staleCrossGen, 0);
    check('修前红：10 代快速重开 + 第 11 代活动期间旧票越代合计 20', staleTotal === 20, String(staleTotal));
    return out('B-T7', 'w2a', checks, {}, { staleTotal });
  },

  'B-T11': async () => {
    const { checks, check } = createChecks();
    const mod = require('./helpers.cjs').loadW2A();
    const { monitor, restore } = loadMonitor(W2A_REPO, mod);
    const d = mod.diag;
    const evA = [];
    const evB = [];
    const s1 = monitor.start(e => evA.push(e));
    d.push(5);
    spinUntil(() => d.snapshot().E === 5, 2000);
    monitor.stop();
    const g1 = d.all()[0].gen;
    const s2 = monitor.start(e => evB.push(e));
    await sleep(40);
    const snap1 = d.snapshot(g1);
    d.push(1);
    await waitUntil(() => evB.length >= 6, 1500);
    monitor.stop();
    restore();
    check('修前红：生产 monitor 第二会话收到 5 条旧代事件（总 6 含自身 1 条）',
      s1 === true && s2 === true && evB.length === 6 && snap1.staleCrossGen === 5,
      JSON.stringify({ evB: evB.length, staleCrossGen: snap1.staleCrossGen }));
    return out('B-T11', 'w2a', checks, { gen1: snap1 }, { evB: evB.length });
  },

  'B-swap': async () => {
    const { checks, check } = createChecks();
    const mod = require('./helpers.cjs').loadW2A();
    const { monitor, restore } = loadMonitor(W2A_REPO, mod);
    const d = mod.diag;
    const evA = [];
    const evB = [];
    const s1 = monitor.start(e => evA.push(e));
    d.push(3);
    spinUntil(() => d.snapshot().E === 3, 2000);
    const s2 = monitor.start(e => evB.push(e)); // 同代直接换消费者（无栅栏）
    await sleep(40);
    const oldToB = evB.length;
    d.push(1);
    await waitUntil(() => evB.length >= 4, 1500);
    monitor.stop();
    restore();
    check('修前红：同一原生代更换消费者时旧 3 票被新消费者收到（总 4 含自身 1 条）',
      s1 === true && s2 === true && oldToB === 3 && evB.length === 4,
      JSON.stringify({ oldToB, evB: evB.length }));
    return out('B-swap', 'w2a', checks, {}, { oldToB, evB: evB.length });
  }
};

Object.assign(scenarios, require('./scenarios-w2b1.cjs').scenarios);
Object.assign(scenarios, require('./scenarios-f21.cjs').scenarios);

async function runScenario(name) {
  const fn = scenarios[name];
  if (!fn) throw new Error('unknown scenario: ' + name);
  return await fn();
}

if (require.main === module) {
  const name = process.argv[2];
  runScenario(name).then(result => {
    if (result === undefined) return; // 交由环境清理/自然退出接管（如 F21-exit-unconfirmed-marker）
    process.stdout.write('\n__W2B_RESULT__' + JSON.stringify(result) + '\n');
    process.exit(0);
  }).catch(err => {
    process.stdout.write('\n__W2B_ERROR__' + (err && err.stack ? err.stack : String(err)) + '\n');
    process.exit(1);
  });
}

module.exports = { scenarios, runScenario };
