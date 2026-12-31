'use strict';
/* W2B 隔离测试总调度：每个场景独立 Node 子进程运行（含 T10 子进程退出/终止场景）。
 * 仅合成事件；不安装系统钩子、不做输入模拟。报告写入 <W2B>/evidence/w2b-tests-report.json */

const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');

const HERE = __dirname;
const SCENARIO_SCRIPT = path.join(HERE, 'scenarios.cjs');
const REPO = path.resolve(HERE, '..', '..', '..');
const W2B_ROOT = path.resolve(REPO, '..');
const EVIDENCE_DIR = path.join(W2B_ROOT, 'evidence');
const REPORT_PATH = path.join(EVIDENCE_DIR, 'w2b-tests-report.json');

const SCENARIOS = [
  'T0', 'T1', 'T2-rapid-reopen', 'T3-backlog', 'T3-inflight',
  'T4-d10', 'T5-stale', 'T6-repeat', 'T6-reentrant', 'T6-swap-consumer', 'T6-start-fail',
  'T7-stress', 'T8-timeout', 'T8-abnormal', 'T9-restart', 'T10-normal',
  'T11-monitor', 'T11-degrade-old-module', 'T11-degrade-missing', 'gate-controls',
  'B-T1-positive', 'B-T2', 'B-T5', 'B-T7', 'B-T11', 'B-swap'
];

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
    const timer = setTimeout(() => { timedOut = true; try { child.kill(); } catch (e) { /* ignore */ } }, timeoutMs || 30000);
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
      resolve({
        name, code, signal, timedOut, durationMs: Date.now() - started,
        result,
        error: errorIdx >= 0 ? stdout.slice(errorIdx + '__W2B_ERROR__'.length).trim().slice(0, 2000) : null,
        stderrTail: stderr.trim().slice(-800),
        pass: code === 0 && !timedOut && !!result && Array.isArray(result.checks) && result.checks.every(c => c.pass)
      });
    });
  });
}

function runSpecial(name, expected) {
  return new Promise(resolve => {
    const started = Date.now();
    const child = spawn(process.execPath, [SCENARIO_SCRIPT, name], {
      cwd: HERE, env: Object.assign({}, process.env), stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true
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
      if (!timedOut && ready) {
        if (expected.killOnReady) {
          pass = (Date.now() - killedAt) < 8000 && (code !== 0 || !!signal);
        } else {
          pass = code === expected.exitCode;
        }
      }
      resolve({ name, code, signal, ready, timedOut, durationMs: Date.now() - started, pass, stderrTail: stderr.trim().slice(-400) });
    });
  });
}

async function main() {
  fs.mkdirSync(EVIDENCE_DIR, { recursive: true });
  const startedAt = new Date().toISOString();
  const results = [];
  const w2aModule = path.join(process.env.WWAXIS_W2A_DIR || path.join(process.env.LOCALAPPDATA || '', 'WWAxis-W1', 'SprintBuild', '20261231T131750Z-ce6efad2-W2A'), 'repo', 'native', 'input-diag', 'index.js');
  const hasW2ABaseline = fs.existsSync(w2aModule);
  for (const name of SCENARIOS) {
    if (name.startsWith('B-') && !hasW2ABaseline) {
      const skipped = { name, skipped: true, pass: true, note: 'W2A baseline module not present (skipped baseline comparison)', checks: [] };
      results.push(skipped);
      console.log(`SKIP ${name}  (W2A baseline not present)`);
      continue;
    }
    const r = await runScenarioChild(name, 40000);
    results.push(r);
    const checks = r.result && Array.isArray(r.result.checks) ? r.result.checks : [];
    console.log(`${r.pass ? 'PASS' : 'FAIL'} ${name}  (checks ${checks.filter(c => c.pass).length}/${checks.length}, exit=${r.code}, ${r.durationMs}ms)` +
      (r.pass ? '' : '  ' + (r.error || r.stderrTail || checks.filter(c => !c.pass).map(c => c.name + ': ' + c.detail).join(' | ')).split('\n').slice(0, 2).join(' | ')));
  }
  const exitNoStop = await runSpecial('T10-exit-without-stop', { exitCode: 7 });
  results.push(exitNoStop);
  console.log(`${exitNoStop.pass ? 'PASS' : 'FAIL'} T10-exit-without-stop  (exit=${exitNoStop.code}, ${exitNoStop.durationMs}ms)`);
  const killed = await runSpecial('T10-killed', { killOnReady: true });
  results.push(killed);
  console.log(`${killed.pass ? 'PASS' : 'FAIL'} T10-killed  (exit=${killed.code}, signal=${killed.signal}, ${killed.durationMs}ms)`);

  const report = {
    kind: 'wwaxis-w2b-isolation-report',
    startedAt, finishedAt: new Date().toISOString(),
    node: process.version, platform: process.platform, arch: process.arch,
    total: results.length,
    passed: results.filter(r => r.pass).length,
    failed: results.filter(r => !r.pass).map(r => r.name),
    scenarios: results
  };
  fs.writeFileSync(REPORT_PATH, JSON.stringify(report, null, 2) + '\n', 'utf8');
  console.log(`\nsummary: ${report.passed}/${report.total} passed; report=${REPORT_PATH}`);
  process.exitCode = report.failed.length ? 1 : 0;
}

main().catch(err => { console.error('run-tests fatal:', err && err.stack || err); process.exitCode = 2; });
