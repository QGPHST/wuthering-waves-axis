'use strict';
/* R8-D F2.1 专项：worker_start_unconfirmed 路径（原生线程已创建但启动失败、停止/等待/join 再次失败）
 * 及 env cleanup 对未完成启动线程的覆盖、恢复路径、旧代迟到清理请求隔离。
 * 使用 worker-control 测试变体（共用生产 uiohook_worker_real.c + isolated_core.c + facade），
 * 不安装真实系统钩子、不做输入模拟。 */

const { sleep, waitUntil, createChecks, waitTerminal, verdict, workerCtrlBackend } = require('./helpers.cjs');

function out(scenario, checks, snapshots, extra) {
  return { scenario, backend: 'workerctrl', checks, snapshots: snapshots || {}, extra: extra || {} };
}

function findActiveGen(w) {
  const all = w.obs.all();
  for (const s of all) { if (s.active === 1) return s.gen; }
  return null;
}

const scenarios = {

  'F21-normal-control': async () => {
    const { checks, check } = createChecks();
    const w = workerCtrlBackend();
    const g1 = w.start();
    w.emit(2);
    await waitUntil(() => w.snapshot(g1).H === 2, 2000);
    w.stop();
    const t1 = await waitTerminal(w, g1, 2000);
    const g2 = w.start();
    w.emit(1);
    await waitUntil(() => w.snapshot(g2).H === 1, 2000);
    w.stop();
    const t2 = await waitTerminal(w, g2, 2000);
    check('正向对照：正常启动/停止/重开全部满足终态合同',
      t1.ok && verdict(t1.snapshot).ok && t1.snapshot.H === 2 && t2.ok && verdict(t2.snapshot).ok && t2.snapshot.H === 1 &&
      t1.snapshot.workerExited === 1 && t2.snapshot.workerExited === 1 && t2.snapshot.workerJoinStatus === 0,
      JSON.stringify({ e1: verdict(t1.snapshot).errors, e2: verdict(t2.snapshot).errors }));
    return out('F21-normal-control', checks, { gen1: t1.snapshot, gen2: t2.snapshot });
  },

  'F21-unconfirmed-stop-failure': async () => {
    const { checks, check } = createChecks();
    const w = workerCtrlBackend();
    const before = w.obs.all().length;
    w.subSetNeverEnabled(1);
    w.subSetStopStatus(7); // 初始化超时后 hook_stop 也失败
    let startErr = null;
    const t0 = Date.now();
    try { w.u.start(); } catch (err) { startErr = err.message; }
    const waited = Date.now() - t0;
    const currentAfterFail = w.u.currentGen();
    const pendingGen = w.obs.pendingUnconfirmed();
    const genId = pendingGen >= 0 ? pendingGen : findActiveGen(w);
    const snapFail = genId != null ? w.obs.snapshot(genId) : null;
    const hasStopFailure = w.u.hasStopFailure();

    // 持续失败期间重复启动：必须被阻止且不创建新代
    let startErr1 = null; let startErr2 = null;
    try { w.u.start(); } catch (err) { startErr1 = err.message; }
    try { w.u.start(); } catch (err) { startErr2 = err.message; }
    const gensAfterRepeatedStarts = w.obs.all().length;

    // 持续失败期间重复停止：必须失败且保留资源/状态，不伪装成功
    let stopErr1 = null; let stopErr2 = null;
    try { w.u.stop(); } catch (err) { stopErr1 = err.message; }
    try { w.u.stop(); } catch (err) { stopErr2 = err.message; }
    const snapStillFail = genId != null ? w.obs.snapshot(genId) : null;

    // 故障恢复：hook_stop 恢复成功，重试 stop 完成清理
    w.subSetStopStatus(0);
    let recoverOk = false; let recoverErr = null;
    try { w.u.stop(); recoverOk = true; } catch (err) { recoverOk = false; recoverErr = err.message; }
    if (genId != null) await waitTerminal({ snapshot: g => w.obs.snapshot(g) }, genId, 2500);
    const snapRecovered = genId != null ? w.obs.snapshot(genId) : null;

    // 恢复后新会话合法输入
    w.subReset();
    let gen2 = null; let restartErr = null;
    try { gen2 = w.start(); } catch (err) { restartErr = err.message; }
    let lateRes = null; let snapGen2Mid = null; let t2 = { ok: false, snapshot: null }; let emitted = 0;
    if (gen2 != null) {
      w.emit(2);
      await waitUntil(() => w.snapshot(gen2).H === 2, 2000);
      // 旧代迟到清理请求不得影响新代
      lateRes = w.obs.stopGen(genId);
      snapGen2Mid = w.snapshot(gen2);
      w.emit(1);
      emitted = 3;
      await waitUntil(() => w.snapshot(gen2).H === 3, 2000);
      w.stop();
      t2 = await waitTerminal(w, gen2, 2000);
    }
    check('启动未确认可被识别并阻止不安全操作：start 抛错、currentGen=null、pendingUnconfirmed 可达、hasStopFailure=true',
      startErr != null && /unconfirmed|worker_start/.test(startErr) && waited >= 5000 && currentAfterFail == null &&
      pendingGen >= 0 && pendingGen === genId && hasStopFailure === true && snapFail != null && snapFail.stopFailed === 1 &&
      snapFail.workerExited === 0 && snapFail.tsfnFinalized === 0 && snapFail.entryClosed === 1 && snapFail.active === 1 &&
      snapFail.workerStopStatus === 7,
      JSON.stringify({ startErr, waited, pendingGen, genId, hasStopFailure, snapFail: snapFail && { sf: snapFail.stopFailed, ex: snapFail.workerExited, fin: snapFail.tsfnFinalized, active: snapFail.active, st: snapFail.workerStopStatus } }));
    check('持续失败期间重复启动被阻止（previous_stop_failed）且不创建新代',
      startErr1 === 'previous_stop_failed' && startErr2 === 'previous_stop_failed' && gensAfterRepeatedStarts === before + 1,
      JSON.stringify({ startErr1, startErr2, gensBefore: before, gensAfter: gensAfterRepeatedStarts }));
    check('持续失败期间重复停止明确报错（stop_failed）且不置 workerExited/不提前销毁',
      stopErr1 != null && /^stop_failed/.test(stopErr1) && stopErr2 != null && /^stop_failed/.test(stopErr2) &&
      snapStillFail != null && snapStillFail.stopFailed === 1 && snapStillFail.workerExited === 0 && snapStillFail.tsfnFinalized === 0 && snapStillFail.active === 1,
      JSON.stringify({ stopErr1, stopErr2, still: snapStillFail && { sf: snapStillFail.stopFailed, ex: snapStillFail.workerExited, fin: snapStillFail.tsfnFinalized } }));
    check('故障恢复后重试清理成功：workerExited=1、tsfnFinalized=1、stopFailed=0、startUnconfirmed=0、终态判决 ok',
      recoverOk === true && snapRecovered != null && snapRecovered.workerExited === 1 && snapRecovered.tsfnFinalized === 1 &&
      snapRecovered.stopFailed === 0 && snapRecovered.startUnconfirmed === 0 && verdict(snapRecovered).ok === true,
      JSON.stringify({ recoverOk, recoverErr, rec: snapRecovered && { ex: snapRecovered.workerExited, fin: snapRecovered.tsfnFinalized, sf: snapRecovered.stopFailed, su: snapRecovered.startUnconfirmed, errs: verdict(snapRecovered).errors } }));
    check('恢复后新会话合法输入正常且旧代迟到清理请求不影响新代',
      restartErr == null && gen2 != null && t2.ok && verdict(t2.snapshot).ok && t2.snapshot.H === 3 &&
      lateRes && lateRes.ok === false && lateRes.reason === 'not_running' && snapGen2Mid.active === 1 && snapGen2Mid.workerRunning === 1,
      JSON.stringify({ restartErr, lateRes, mid: snapGen2Mid && { active: snapGen2Mid.active, wr: snapGen2Mid.workerRunning }, h2: t2.snapshot && t2.snapshot.H }));
    return out('F21-unconfirmed-stop-failure', checks, { failed: snapFail, recovered: snapRecovered, gen2: t2.snapshot }, { waited, pendingGen, genId, emitted });
  },

  'F21-unconfirmed-wait-timeout': async () => {
    const { checks, check } = createChecks();
    const w = workerCtrlBackend();
    w.subSetNeverEnabled(1);
    w.subSetStopHangs(1); // hook_stop 成功但线程挂起不退出 → 等待退出超时
    let startErr = null;
    const t0 = Date.now();
    try { w.u.start(); } catch (err) { startErr = err.message; }
    const waited = Date.now() - t0;
    const pendingGen = w.obs.pendingUnconfirmed();
    const genId = pendingGen >= 0 ? pendingGen : findActiveGen(w);
    const snapFail = genId != null ? w.obs.snapshot(genId) : null;
    let blockedStart = null;
    try { w.u.start(); } catch (err) { blockedStart = err.message; }
    w.subUnhang(); // 解除挂起
    let recoverOk = false;
    try { w.u.stop(); recoverOk = true; } catch (err) { recoverOk = false; }
    if (genId != null) await waitTerminal({ snapshot: g => w.obs.snapshot(g) }, genId, 2500);
    const snapRecovered = genId != null ? w.obs.snapshot(genId) : null;
    w.subReset();
    let gen2 = null;
    try { gen2 = w.start(); } catch (err) { gen2 = null; }
    if (gen2 != null) { w.emit(1); await waitUntil(() => w.snapshot(gen2).H === 1, 2000); w.stop(); }
    const t2 = gen2 != null ? await waitTerminal(w, gen2, 2000) : { ok: false, snapshot: null };
    check('初始化超时 + 等待线程退出超时：未确认启动可恢复（stopFailed=1、workerExited=0、阻止重开）',
      startErr != null && /unconfirmed|worker_start/.test(startErr) && waited >= 5000 && pendingGen >= 0 &&
      snapFail && snapFail.stopFailed === 1 && snapFail.workerExited === 0 && snapFail.active === 1 && blockedStart === 'previous_stop_failed',
      JSON.stringify({ startErr, waited, pendingGen, blockedStart, snapFail: snapFail && { sf: snapFail.stopFailed, ex: snapFail.workerExited } }));
    check('解除挂起后重试 stop 完成清理并恢复新会话', recoverOk === true && snapRecovered && snapRecovered.workerExited === 1 &&
      snapRecovered.tsfnFinalized === 1 && snapRecovered.stopFailed === 0 && verdict(snapRecovered).ok === true &&
      t2.ok && verdict(t2.snapshot).ok && t2.snapshot.H === 1,
      JSON.stringify({ recoverOk, rec: snapRecovered && { ex: snapRecovered.workerExited, fin: snapRecovered.tsfnFinalized, errs: verdict(snapRecovered).errors }, h2: t2.snapshot && t2.snapshot.H }));
    return out('F21-unconfirmed-wait-timeout', checks, { failed: snapFail, recovered: snapRecovered, gen2: t2.snapshot }, { waited, pendingGen });
  },

  'F21-unconfirmed-join-fail': async () => {
    const { checks, check } = createChecks();
    const w = workerCtrlBackend();
    w.subSetNeverEnabled(1);
    w.subSetFailJoin(1); // 初始化超时后 hook_stop 成功、线程退出，但 join 注入失败
    let startErr = null;
    const t0 = Date.now();
    try { w.u.start(); } catch (err) { startErr = err.message; }
    const waited = Date.now() - t0;
    const pendingGen = w.obs.pendingUnconfirmed();
    const genId = pendingGen >= 0 ? pendingGen : findActiveGen(w);
    const snapFail = genId != null ? w.obs.snapshot(genId) : null;
    let blockedStart = null;
    try { w.u.start(); } catch (err) { blockedStart = err.message; }
    w.subSetFailJoin(0); // 解除 join 故障
    let recoverOk = false;
    try { w.u.stop(); recoverOk = true; } catch (err) { recoverOk = false; }
    if (genId != null) await waitTerminal({ snapshot: g => w.obs.snapshot(g) }, genId, 2500);
    const snapRecovered = genId != null ? w.obs.snapshot(genId) : null;
    w.subReset();
    let gen2 = null;
    try { gen2 = w.start(); } catch (err) { gen2 = null; }
    if (gen2 != null) { w.emit(1); await waitUntil(() => w.snapshot(gen2).H === 1, 2000); w.stop(); }
    const t2 = gen2 != null ? await waitTerminal(w, gen2, 2000) : { ok: false, snapshot: null };
    check('初始化超时 + join 失败：不报告 workerExited、保留资源并阻止不安全重开',
      startErr != null && /unconfirmed|worker_start/.test(startErr) && waited >= 2500 && pendingGen >= 0 &&
      snapFail && snapFail.stopFailed === 1 && snapFail.workerExited === 0 && snapFail.active === 1 && blockedStart === 'previous_stop_failed',
      JSON.stringify({ startErr, waited, pendingGen, blockedStart, snapFail: snapFail && { sf: snapFail.stopFailed, ex: snapFail.workerExited, join: snapFail.workerJoinStatus } }));
    check('解除 join 故障后重试清理成功（join=0、workerExited=1、finalized=1），新会话合法输入正常',
      recoverOk === true && snapRecovered && snapRecovered.workerExited === 1 && snapRecovered.workerJoinStatus === 0 &&
      snapRecovered.tsfnFinalized === 1 && verdict(snapRecovered).ok === true && t2.ok && verdict(t2.snapshot).ok && t2.snapshot.H === 1,
      JSON.stringify({ recoverOk, rec: snapRecovered && { ex: snapRecovered.workerExited, join: snapRecovered.workerJoinStatus, fin: snapRecovered.tsfnFinalized, errs: verdict(snapRecovered).errors } }));
    return out('F21-unconfirmed-join-fail', checks, { failed: snapFail, recovered: snapRecovered, gen2: t2.snapshot }, { waited, pendingGen });
  },

  'F21-exit-unconfirmed-marker': async () => {
    const w = workerCtrlBackend();
    w.subSetNeverEnabled(1);
    w.subSetStopStatus(7);
    try { w.u.start(); } catch (err) { /* worker_start_unconfirmed */ }
    w.subSetStopStatus(0); // 退出清理时 hook_stop 可成功，用于验证 cleanup 是否覆盖未完成启动线程
    process.stdout.write('\n__W2B_READY__\n');
    // 自然退出（事件循环排空）：触发 env cleanup hook 清理未完成启动线程，由父进程核对退出标记
  },

  'F21-exit-unconfirmed-unrecoverable': async () => {
    const w = workerCtrlBackend();
    w.subSetNeverEnabled(1);
    w.subSetStopStatus(7);
    try { w.u.start(); } catch (err) { /* worker_start_unconfirmed */ }
    process.stdout.write('\n__W2B_READY__\n');
    process.exit(9); // 线程仍不可停止时进程仍须可退出（exit 9），不挂起
  }
};

module.exports = { scenarios };
