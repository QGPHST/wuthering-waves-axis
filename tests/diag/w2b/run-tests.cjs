'use strict';
/* W2B.1 隔离测试总调度（F6 可信度修正）：
 *  - 每个场景独立 Node 子进程；分类输出 executed / passed / failed / skipped / blocked / timeout / signal；
 *  - SKIPPED 不计入 PASS；仅当 failed=blocked=timeout=signal=0 且 executed>0 时退出码 0；
 *  - 保留每个场景真实退出码与信号；报告写入 <W2B1>/evidence/w2b-tests-report.json。
 * 仅合成事件 / 替代 hook 符号；不安装系统钩子、不做输入模拟。 */

const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');

const HERE = __dirname;
const SCENARIO_SCRIPT = path.join(HERE, 'scenarios.cjs');
const REPO = path.resolve(HERE, '..', '..', '..');
const W2B1_ROOT = path.resolve(REPO, '..');
const EVIDENCE_DIR = path.join(W2B1_ROOT, 'evidence');
const REPORT_PATH = path.join(EVIDENCE_DIR, 'w2b1-tests-report.json');

const W2A_MODULE = process.env.WWAXIS_W2A_DIR
  ? path.join(process.env.WWAXIS_W2A_DIR, 'repo', 'native', 'input-diag', 'index.js')
  : '';

const SCENARIOS = [
  /* 原有 W2B 回归 */
  'T0', 'T1', 'T2-rapid-reopen', 'T3-backlog', 'T3-inflight',
  'T4-d10', 'T5-stale', 'T6-repeat', 'T6-reentrant', 'T6-swap-consumer', 'T6-start-fail',
  'T7-stress', 'T8-timeout', 'T8-abnormal', 'T9-restart', 'T10-normal',
  'T11-monitor', 'T11-degrade-old-module', 'T11-degrade-missing', 'gate-controls',
  /* W2B.1 F1–F5 与压力 */
  'F1-boundaries', 'F1-capacity-exhaustion', 'F1-100k', 'F1-1M',
  'F2-worker-normal', 'F2-start-failure', 'F2-start-delayed', 'F2-never-enabled', 'F2-stop-failure', 'F2-join-failure',
  'F3-barrier-interleavings', 'F3-barrier-negative',
  'F4-reject-reasons', 'F4-duplicate-negative',
  'F5-handoff-paths', 'F5-handoff-negative', 'F5-handoff-stress',
  'F1-gen-stress-100',
  /* R8-D F2.1 */
  'F21-normal-control', 'F21-unconfirmed-stop-failure', 'F21-unconfirmed-wait-timeout', 'F21-unconfirmed-join-fail',
  /* 修前基线（仅本机存在 W2A 时执行；缺失时记 SKIP 且不计入 PASS） */
  'B-T1-positive', 'B-T2', 'B-T5', 'B-T7', 'B-T11', 'B-swap'
];

const TIMEOUTS = {
  'F1-boundaries': 90000,
  'F1-capacity-exhaustion': 90000,
  'F1-100k': 90000,
  'F1-1M': 300000,
  'F2-never-enabled': 40000,
  'F2-join-failure': 40000,
  'F5-handoff-stress': 90000,
  'F1-gen-stress-100': 90000,
  'T7-stress': 90000,
  'F21-unconfirmed-stop-failure': 30000,
  'F21-unconfirmed-wait-timeout': 30000,
  'F21-unconfirmed-join-fail': 30000
};

function runScenarioChild(name, timeoutMs) {
  return new Promise(resolve => {
    const started = Date.now();
    const child = spawn(process.execPath, [SCENARIO_SCRIPT, name], {
      cwd: HERE,
      env: Object.assign({}, process.env),
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true
    });
    let stdout = '';
    let stderr = '';
    let timedOut = false;
    const timer = setTimeout(() => { timedOut = true; try { child.kill(); } catch (e) { /* ignore */ } }, timeoutMs || 40000);
    child.stdout.on('data', d => { stdout += d.toString(); });
    child.stderr.on('data', d => { stderr += d.toString(); });
    child.on('close', (code, signal) => {
      clearTimeout(timer);
      let result = null;
      const idx = stdout.lastIndexOf('__W2B_RESULT__');
      if (idx >= 0) {
        const line = stdout.slice(idx + '__W2B_RESULT__'.length).split(/\r?\n/)[0];
        try { result = JSON.parse(line); } catch (e) { result = null; }
      }
      const errorIdx = stdout.indexOf('__W2B_ERROR__');
      const checks = result && Array.isArray(result.checks) ? result.checks : [];
      const checksOk = !!result && checks.length > 0 && checks.every(c => c.pass);
      let status = 'FAIL';
      if (timedOut) status = 'TIMEOUT';
      else if (signal) status = 'SIGNAL';
      else if (code === 0 && checksOk) status = 'PASS';
      else if (code === 0 && result && checks.length === 0) status = 'BLOCKED';
      resolve({
        name, code, signal, timedOut, durationMs: Date.now() - started,
        status,
        exitCode: code, exitSignal: signal,
        result,
        error: errorIdx >= 0 ? stdout.slice(errorIdx + '__W2B_ERROR__'.length).trim().slice(0, 2000) : null,
        stderrTail: stderr.trim().slice(-800),
        checksTotal: checks.length,
        checksPassed: checks.filter(c => c.pass).length
      });
    });
  });
}

function runSpecial(name, expected) {
  return new Promise(resolve => {
    const started = Date.now();
    const childEnv = Object.assign({}, process.env);
    if (expected.markerPath) childEnv.WWAXIS_SUBHOOK_MARKER = expected.markerPath;
    const child = spawn(process.execPath, [SCENARIO_SCRIPT, name], {
      cwd: HERE, env: childEnv, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true
    });
    let stdout = '';
    let stderr = '';
    let ready = false;
    let killedAt = 0;
    let timedOut = false;
    const timer = setTimeout(() => { timedOut = true; try { child.kill(); } catch (e) { /* ignore */ } }, 15000);
    child.stdout.on('data', d => {
      stdout += d.toString();
      if (expected.killOnReady && !ready && stdout.includes('__W2B_READY__')) {
        ready = true;
        killedAt = Date.now();
        try { child.kill(); } catch (e) { /* ignore */ }
      } else if (stdout.includes('__W2B_READY__')) {
        ready = true;
      }
    });
    child.stderr.on('data', d => { stderr += d.toString(); });
    child.on('close', (code, signal) => {
      clearTimeout(timer);
      let pass = false;
      let markerOk = null;
      if (expected.markerPath) {
        markerOk = fs.existsSync(expected.markerPath) && fs.readFileSync(expected.markerPath, 'utf8').includes('hook-thread-exited');
      }
      if (!timedOut && ready) {
        if (expected.killOnReady) pass = (Date.now() - killedAt) < 8000 && (code !== 0 || !!signal);
        else if (expected.markerPath) pass = code === expected.exitCode && markerOk === true;
        else pass = code === expected.exitCode;
      }
      resolve({
        name, code, signal, ready, timedOut, durationMs: Date.now() - started,
        status: timedOut ? 'TIMEOUT' : (pass ? 'PASS' : (signal ? 'SIGNAL' : 'FAIL')),
        exitCode: code, exitSignal: signal, pass, markerOk, checksTotal: 1, checksPassed: pass ? 1 : 0,
        stderrTail: stderr.trim().slice(-400)
      });
    });
  });
}

async function main() {
  fs.mkdirSync(EVIDENCE_DIR, { recursive: true });
  const startedAt = new Date().toISOString();
  const hasW2A = !!W2A_MODULE && fs.existsSync(W2A_MODULE);
  const results = [];
  for (const name of SCENARIOS) {
    if (name.startsWith('B-') && !hasW2A) {
      results.push({
        name, status: 'SKIP', skipped: true, note: 'W2A baseline module not present locally; historical red comparison not executed',
        exitCode: null, exitSignal: null, checksTotal: 0, checksPassed: 0
      });
      console.log(`SKIP ${name}  (W2A baseline not present; not counted as PASS)`);
      continue;
    }
    const r = await runScenarioChild(name, TIMEOUTS[name]);
    results.push(r);
    console.log(`${r.status} ${name}  (checks ${r.checksPassed}/${r.checksTotal}, exit=${r.exitCode}, signal=${r.exitSignal || '-'}, ${r.durationMs}ms)` +
      (r.status === 'PASS' ? '' : '  ' + (r.error || r.stderrTail || (r.result && r.result.checks ? r.result.checks.filter(c => !c.pass).map(c => c.name + ': ' + c.detail).join(' | ') : '') || '').split('\n').slice(0, 2).join(' | ')));
  }
  const exitNoStop = await runSpecial('T10-exit-without-stop', { exitCode: 7 });
  results.push(exitNoStop);
  console.log(`${exitNoStop.status} T10-exit-without-stop  (exit=${exitNoStop.exitCode}, ${exitNoStop.durationMs}ms)`);
  const killed = await runSpecial('T10-killed', { killOnReady: true });
  results.push(killed);
  console.log(`${killed.status} T10-killed  (exit=${killed.exitCode}, signal=${killed.exitSignal}, ${killed.durationMs}ms)`);
  const markerPath = path.join(EVIDENCE_DIR, 'f21-hook-thread-exit.marker');
  try { fs.rmSync(markerPath, { force: true }); } catch (e) { /* ignore */ }
  const markerChild = await runSpecial('F21-exit-unconfirmed-marker', { exitCode: 0, markerPath });
  results.push(markerChild);
  console.log(`${markerChild.status} F21-exit-unconfirmed-marker  (exit=${markerChild.exitCode}, marker=${markerChild.markerOk}, ${markerChild.durationMs}ms)`);
  const exit9 = await runSpecial('F21-exit-unconfirmed-unrecoverable', { exitCode: 9 });
  results.push(exit9);
  console.log(`${exit9.status} F21-exit-unconfirmed-unrecoverable  (exit=${exit9.exitCode}, ${exit9.durationMs}ms)`);

  const count = st => results.filter(r => r.status === st).length;
  const summary = {
    executed: results.filter(r => r.status !== 'SKIP').length,
    passed: count('PASS'),
    failed: count('FAIL'),
    skipped: count('SKIP'),
    blocked: count('BLOCKED'),
    timeout: count('TIMEOUT'),
    signal: count('SIGNAL')
  };
  const report = {
    kind: 'wwaxis-w2b1-isolation-report',
    startedAt, finishedAt: new Date().toISOString(),
    node: process.version, platform: process.platform, arch: process.arch,
    w2aBaselinePresent: hasW2A,
    summary,
    total: results.length,
    exitCode: (summary.failed || summary.blocked || summary.timeout || summary.signal) ? 1 : 0,
    scenarios: results
  };
  fs.writeFileSync(REPORT_PATH, JSON.stringify(report, null, 2) + '\n', 'utf8');
  console.log(`\nsummary: executed=${summary.executed} passed=${summary.passed} failed=${summary.failed} skipped=${summary.skipped} blocked=${summary.blocked} timeout=${summary.timeout} signal=${summary.signal}; report=${REPORT_PATH}`);
  process.exitCode = report.exitCode;
}

main().catch(err => { console.error('run-tests fatal:', err && err.stack || err); process.exitCode = 2; });
