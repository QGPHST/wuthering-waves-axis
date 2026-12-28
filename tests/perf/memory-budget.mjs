#!/usr/bin/env node
/* ============================================================
 * P1 内存专项预算 / 诊断汇总
 *
 *   node tests/perf/memory-budget.mjs [--runs=3] [--baseline=<P1-before.json>]
 *                                     [--out=<summary.json>] [--strict]
 *
 * 串行运行 memory-profile.js（默认 3 次，取中位数并记录最小 / 最大值），汇总:
 *   - 热启动 Browser + Tab / 全部进程工作集
 *   - 完整交互后的空闲内存与相对基线降幅
 *   - 反复切换视图后的内存增长
 *   - 各阶段 JS Heap / DOM / 监听器
 *
 * 回归门禁（硬性）: 热启动 Browser + Tab < 270MB（本地内存专项）
 * P1 目标（默认仅报告, --strict 时计入退出码）:
 *   Browser + Tab ≤210MB · 全部进程 ≤380MB · 空闲内存较基线降 ≥15%
 *   反复切换视图增长 ≤10MB
 * 现有 tests/perf/budget.mjs 继续负责首屏 <700ms 与双视图 ≥55fps 门禁。
 * ============================================================ */

import { LOCAL_MEMORY_MB } from './memory-limits.mjs';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..', '..');

const args = process.argv.slice(2);
const argValue = (name, fallback) => {
  const hit = args.find(item => item.startsWith('--' + name + '='));
  return hit ? hit.slice(name.length + 3) : fallback;
};
const RUNS = Math.max(1, Number(argValue('runs', '3')) || 3);
const BASELINE = argValue('baseline', '');
const OUT = argValue('out', '');
const FROM = argValue('from', '');
const PREFIX = argValue('prefix', 'profile-after');
const STRICT = args.includes('--strict');

let electronPath = null;
try {
  electronPath = require('electron');
} catch (err) {
  console.error('✗ 未安装 Electron，无法运行内存诊断: ' + err.message);
  process.exit(1);
}

const round1 = value => Math.round(value * 10) / 10;
const median = list => {
  const valid = list.filter(value => Number.isFinite(value)).sort((a, b) => a - b);
  if (!valid.length) return null;
  return valid[Math.floor(valid.length / 2)];
};
const minOf = list => {
  const valid = list.filter(value => Number.isFinite(value));
  return valid.length ? Math.min(...valid) : null;
};
const maxOf = list => {
  const valid = list.filter(value => Number.isFinite(value));
  return valid.length ? Math.max(...valid) : null;
};

function runProbe(extraArgs) {
  return new Promise((resolve, reject) => {
    const env = { ...process.env };
    delete env.ELECTRON_RUN_AS_NODE;
    delete env.CI;
    const child = spawn(electronPath, [path.join(HERE, 'memory-profile.js'), ...extraArgs], {
      cwd: ROOT,
      env,
      windowsHide: true
    });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', chunk => { stdout += chunk.toString(); });
    child.stderr.on('data', chunk => { stderr += chunk.toString(); });
    child.on('close', code => {
      const line = stdout.split(/\r?\n/).find(item => item.startsWith('MEM_RESULT '));
      if (!line) {
        reject(new Error('未拿到内存画像（退出码 ' + code + '）: ' + stderr.slice(0, 400)));
        return;
      }
      try {
        resolve(JSON.parse(line.slice('MEM_RESULT '.length)));
      } catch (err) {
        reject(new Error('内存画像解析失败: ' + err.message));
      }
    });
  });
}

function summarizeRun(report) {
  const stages = {};
  for (const [name, item] of Object.entries(report.stages || {})) {
    const natural = item.natural || {};
    const gc = item.gc || null;
    stages[name] = {
      memoryMB: natural.memoryMB,
      memoryAllMB: natural.memoryAllMB,
      memoryMainMB: natural.memoryMainMB,
      memoryRendererMB: natural.memoryRendererMB,
      memoryGpuMB: natural.memoryGpuMB,
      memoryUtilityMB: natural.memoryUtilityMB,
      privateMB: natural.privateMB,
      privateGpuMB: natural.privateGpuMB,
      memoryMBGc: gc ? gc.memoryMB : null,
      memoryAllMBGc: gc ? gc.memoryAllMB : null,
      memoryMainMBGc: gc ? gc.memoryMainMB : null,
      memoryRendererMBGc: gc ? gc.memoryRendererMB : null,
      memoryGpuMBGc: gc ? gc.memoryGpuMB : null,
      memoryUtilityMBGc: gc ? gc.memoryUtilityMB : null,
      privateMainMB: natural.privateMainMB,
      privateRendererMB: natural.privateRendererMB,
      privateGpuMB: natural.privateGpuMB,
      privateMainMBGc: gc ? gc.privateMainMB : null,
      privateRendererMBGc: gc ? gc.privateRendererMB : null,
      privateGpuMBGc: gc ? gc.privateGpuMB : null,
      privateMBGc: gc ? gc.privateMB : null,
      heapUsedMB: gc && gc.heap ? gc.heap.usedMB : (natural.heap ? natural.heap.usedMB : null),
      heapTotalMB: gc && gc.heap ? gc.heap.totalMB : (natural.heap ? natural.heap.totalMB : null),
      domNodes: natural.page ? natural.page.domNodes : null,
      timelineNodes: natural.page ? natural.page.timelineNodes : null,
      images: natural.page ? natural.page.images : null,
      imagesLoaded: natural.page ? natural.page.imagesLoaded : null,
      decodedPixels: natural.page ? natural.page.decodedPixels : null,
      keysSteps: natural.page ? natural.page.keysSteps : null,
      listeners: gc && gc.counters ? gc.counters.jsEventListeners : null,
      listenersNatural: natural.counters ? natural.counters.jsEventListeners : null,
      cdpNodes: gc && gc.counters ? gc.counters.nodes : null,
      cdpNodesNatural: natural.counters ? natural.counters.nodes : null,
      cpuPercent: item.cpu ? item.cpu.totalPercent : null
    };
  }
  return {
    hotFirstPaintMs: report.hotFirstPaintMs,
    coldFirstPaintMs: report.cold ? report.cold.firstPaintMs : null,
    hotLoadMs: report.hotLoadMs,
    coldLoadMs: report.cold ? report.cold.loadMs : null,
    stages
  };
}

function aggregate(runs) {
  const summaries = runs.map(summarizeRun);
  const names = Object.keys(summaries[0].stages);
  const stages = {};
  for (const name of names) {
    const samples = {};
    const keys = Object.keys(summaries[0].stages[name]);
    for (const key of keys) {
      const values = summaries.map(summary => summary.stages[name] && summary.stages[name][key]);
      samples[key] = {
        median: median(values),
        min: minOf(values),
        max: maxOf(values)
      };
    }
    stages[name] = samples;
  }
  return {
    runs: summaries.length,
    firstPaint: {
      hot: median(summaries.map(item => item.hotFirstPaintMs)),
      cold: median(summaries.map(item => item.coldFirstPaintMs))
    },
    stages
  };
}

const valueOf = (agg, stage, key) => agg.stages[stage] && agg.stages[stage][key]
  ? agg.stages[stage][key].median
  : null;

const reports = [];
if (FROM) {
  // 复用已采集的 memory-profile 结果（按文件名排序，支持 profile-after-1.json 形式）
  const files = fs.readdirSync(FROM)
    .filter(name => name.startsWith(PREFIX) && name.endsWith('.json'))
    .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
  for (const file of files) {
    const raw = JSON.parse(fs.readFileSync(path.join(FROM, file), 'utf8'));
    if (raw && raw.stages) reports.push(raw);
  }
  if (!reports.length) {
    console.error('✗ 未在 ' + FROM + ' 找到前缀为 ' + PREFIX + ' 的画像结果');
    process.exit(1);
  }
} else {
  for (let i = 0; i < RUNS; i += 1) {
    process.stdout.write(`采集中 ${i + 1}/${RUNS}...\n`);
    reports.push(await runProbe([]));
  }
}
const agg = aggregate(reports);
const EFFECTIVE_RUNS = reports.length;

const hotGc = valueOf(agg, 'hotStart', 'memoryMBGc');
const hotAllGc = valueOf(agg, 'hotStart', 'memoryAllMBGc');
const idleGc = valueOf(agg, 'idle', 'memoryMBGc');
const idleAllGc = valueOf(agg, 'idle', 'memoryAllMBGc');
const switchBefore = valueOf(agg, 'switchViewsBefore', 'memoryMB');
const switchAfter = valueOf(agg, 'switchViews30', 'memoryMBGc');
const switchGrowth = switchBefore != null && switchAfter != null
  ? round1(switchAfter - switchBefore)
  : null;
const switchAllGrowth = (() => {
  const before = valueOf(agg, 'switchViewsBefore', 'memoryAllMB');
  const after = valueOf(agg, 'switchViews30', 'memoryAllMBGc');
  return before != null && after != null ? round1(after - before) : null;
})();
const drawerGrowth = (() => {
  const before = valueOf(agg, 'drawerBefore', 'memoryMB');
  const after = valueOf(agg, 'drawer30', 'memoryMBGc');
  return before != null && after != null ? round1(after - before) : null;
})();
const idleCpu = valueOf(agg, 'idle', 'cpuPercent');
const hotCpu = valueOf(agg, 'hotStart', 'cpuPercent');

let baseline = null;
if (BASELINE && fs.existsSync(BASELINE)) {
  try {
    const raw = JSON.parse(fs.readFileSync(BASELINE, 'utf8'));
    baseline = raw.aggregate || raw;
  } catch (err) {
    console.warn('基线文件解析失败: ' + err.message);
  }
}
const baseIdle = baseline && baseline.stages && baseline.stages.idle
  ? (baseline.stages.idle.memoryMBGc || {}).median
  : null;
const baseIdleAll = baseline && baseline.stages && baseline.stages.idle
  ? (baseline.stages.idle.memoryAllMBGc || {}).median
  : null;
const idleReduction = baseIdle && idleGc != null
  ? round1((baseIdle - idleGc) / baseIdle * 100)
  : null;
const idleAllReduction = baseIdleAll && idleAllGc != null
  ? round1((baseIdleAll - idleAllGc) / baseIdleAll * 100)
  : null;

const hardChecks = [
  {
    name: `热启动 Browser + Tab < ${LOCAL_MEMORY_MB}MB（本地内存专项）`,
    value: hotGc,
    ok: hotGc != null && hotGc < LOCAL_MEMORY_MB,
    unit: 'MB'
  }
];

const goals = [
  { name: '热启动 Browser + Tab ≤ 210MB', value: hotGc, ok: hotGc != null && hotGc <= 210, unit: 'MB' },
  { name: '热启动全部进程工作集 ≤ 380MB', value: hotAllGc, ok: hotAllGc != null && hotAllGc <= 380, unit: 'MB' },
  {
    name: '空闲内存较基线降低 ≥ 15%',
    value: idleReduction,
    ok: idleReduction != null ? idleReduction >= 15 : false,
    unit: '%'
  },
  {
    name: '反复切换视图后增长 ≤ 10MB',
    value: switchGrowth,
    ok: switchGrowth != null && switchGrowth <= 10,
    unit: 'MB'
  }
];

console.log('\nP1 内存实验室汇总（中位数，' + EFFECTIVE_RUNS + ' 次）');
console.log(`  热启动 Browser + Tab   ${hotGc}MB（全部进程 ${hotAllGc}MB）`);
console.log(`  完整交互后空闲         ${idleGc}MB（全部进程 ${idleAllGc}MB）` +
  (idleReduction != null ? `，较基线 ${idleReduction}%` : ''));
console.log(`  反复切换视图增长       ${switchGrowth}MB（全部进程 ${switchAllGrowth}MB）`);
console.log(`  角色抽屉 30 轮增长     ${drawerGrowth}MB`);
console.log(`  空闲 CPU               ${idleCpu}% · 热启动 CPU ${hotCpu}%`);
console.log('\n回归门禁');
hardChecks.forEach(item => {
  console.log(`  ${item.ok ? '✓' : '✗'} ${item.name}（实际 ${item.value}${item.unit}）`);
});
console.log('\nP1 目标（实测值，未达标不伪造）');
goals.forEach(item => {
  const suffix = item.value == null ? '—' : `${item.value}${item.unit}`;
  console.log(`  ${item.ok ? '✓' : '✗'} ${item.name}（实际 ${suffix}）`);
});

const summary = {
  scope: 'p1-memory',
  runs: EFFECTIVE_RUNS,
  baseline: BASELINE || null,
  aggregate: agg,
  derived: {
    hotGcMemoryMB: hotGc,
    hotGcAllMB: hotAllGc,
    idleGcMemoryMB: idleGc,
    idleGcAllMB: idleAllGc,
    idleReductionPercent: idleReduction,
    idleAllReductionPercent: idleAllReduction,
    switchGrowthMB: switchGrowth,
    switchAllGrowthMB: switchAllGrowth,
    drawerGrowthMB: drawerGrowth,
    idleCpuPercent: idleCpu,
    hotCpuPercent: hotCpu
  },
  hardChecks,
  goals,
  at: new Date().toISOString()
};

if (OUT) {
  fs.mkdirSync(path.dirname(OUT), { recursive: true });
  fs.writeFileSync(OUT, JSON.stringify(summary, null, 2), 'utf8');
  console.log('\n汇总已写入 ' + OUT);
}

const hardOk = hardChecks.every(item => item.ok);
const goalOk = goals.every(item => item.ok);
console.log(hardOk && (!STRICT || goalOk) ? '\n✔ 内存回归门禁通过' : '\n✘ 存在未通过项');
process.exit(hardOk && (!STRICT || goalOk) ? 0 : 1);
