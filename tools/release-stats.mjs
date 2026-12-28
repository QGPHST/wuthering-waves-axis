#!/usr/bin/env node
/* ============================================================
 * 只读发布统计工具
 *
 *   node tools/release-stats.mjs
 *   node tools/release-stats.mjs --log=dist/s10-validation/verify.log
 *   node tools/release-stats.mjs --json
 *
 * 从一次完整 verify 日志中读取最终一轮 `npm test` 的套件与断言数量，
 * 并附上覆盖率与性能预算结果。只解析日志，不运行、不修改任何测试。
 *
 * 计数口径：
 * - 只取日志中最后一次完整运行，跳过 c8 覆盖率阶段重复执行的单测。
 * - 每个 `▶` 套件优先采用套件自己的汇总数字；没有标准汇总行的套件
 *   （updater、手柄 service、S8 隔离配置、测试临时目录）退回到统计
 *   `✓ / ✔` 断言行，避免漏计。
 * - 不把同一入口的别名或截图环境变量产生的额外输出重复计入套件数。
 * ============================================================ */

import fs from 'node:fs';
import path from 'node:path';

const args = process.argv.slice(2);
const logArg = args.find((arg) => arg.startsWith('--log='));
const logPath = logArg ? logArg.slice('--log='.length) : 'dist/s10-validation/verify.log';
const jsonOnly = args.includes('--json');

if (!fs.existsSync(logPath)) {
  console.error('找不到日志: ' + path.resolve(logPath));
  process.exit(1);
}

const lines = fs.readFileSync(logPath, 'utf8').split(/\r?\n/);

// 最后一次完整 `npm test`（不是 --unit-only 的覆盖率阶段）
const runStarts = [];
lines.forEach((line, index) => {
  if (line.includes('> node tests/run-all.mjs') && !line.includes('c8 ')) runStarts.push(index);
});
if (!runStarts.length) {
  console.error('日志中没有找到完整 npm test 运行段');
  process.exit(1);
}
const start = runStarts[runStarts.length - 1];
const electronStart = lines.findIndex((line, index) => index > start && line.startsWith('▶ Electron 集成测试'));
const perfStart = lines.findIndex((line, index) => index > start && line.includes('test:perf'));
const unitEnd = electronStart > start ? electronStart : lines.length;
const electronEnd = perfStart > electronStart ? perfStart : lines.length;

function suiteBlocks(from, to) {
  const heads = [];
  lines.forEach((line, index) => {
    if (index >= from && index < to && line.startsWith('▶ ')) heads.push([index, line.slice(2)]);
  });
  return heads.map(([index, name], position) => {
    const end = position + 1 < heads.length ? heads[position + 1][0] : to;
    return { name, body: lines.slice(index + 1, end) };
  });
}

function countSuite(body) {
  const reports = body
    .map((line) => {
      let match = line.match(/(\d+)\s*项\s*·\s*通过\s*\d+\s*·\s*失败\s*0/);
      if (match) return Number(match[1]);
      match = line.match(/(\d+)\s*通过\s*\/\s*0\s*失败/);
      if (match) return Number(match[1]);
      match = line.match(/CSP-\d+\s*单测结果:\s*(\d+)\s*通过/);
      if (match) return Number(match[1]);
      return null;
    })
    .filter((value) => value !== null);
  if (reports.length) return { count: reports[reports.length - 1], source: 'summary' };
  const checks = body.filter((line) => /^\s*[✓✔]\s/.test(line)).length;
  return { count: checks, source: 'checkmarks' };
}

function summarize(from, to) {
  return suiteBlocks(from, to).map((suite) => ({ name: suite.name, ...countSuite(suite.body) }));
}

const unitSuites = summarize(start, unitEnd);
const electronSuites = summarize(electronStart, electronEnd);
const sum = (rows) => rows.reduce((total, row) => total + row.count, 0);

const coverage = {};
for (const line of lines.slice(0, start)) {
  const match = line.match(/^(Statements|Branches|Functions|Lines)\s*:\s*([\d.]+)%\s*\(\s*(\d+)\/(\d+)\s*\)/);
  if (match && !coverage[match[1]]) coverage[match[1]] = { percent: Number(match[2]), covered: Number(match[3]), total: Number(match[4]) };
}

const perfChecks = lines
  .slice(start)
  .filter((line) => /^\s+[✓✗] .*(< 700ms|≥ (?:55|40)fps|滚动证据|< \d+MB)/.test(line))
  .map((line) => line.trim().replace(/^✓\s*/, ''));

const report = {
  log: path.resolve(logPath),
  runStartLine: start + 1,
  unit: { suites: unitSuites.length, assertions: sum(unitSuites), detail: unitSuites },
  electron: { suites: electronSuites.length, assertions: sum(electronSuites), detail: electronSuites },
  coverage,
  perfChecks,
};

if (jsonOnly) {
  console.log(JSON.stringify(report, null, 2));
  process.exit(0);
}

const rows = [
  ['范围', '套件数', '断言数'],
  ['单元测试', report.unit.suites, report.unit.assertions],
  ['Electron 集成', report.electron.suites, report.electron.assertions],
];
console.log('日志: ' + report.log + '（第 ' + report.runStartLine + ' 行起的最终运行）');
console.log(rows.map((row) => row.join(' | ')).join('\n'));
if (Object.keys(coverage).length) {
  console.log('\n覆盖率: ' + Object.entries(coverage).map(([key, value]) => key + ' ' + value.percent + '%').join(' · '));
}
if (perfChecks.length) console.log('\n性能预算:\n- ' + perfChecks.join('\n- '));
console.log('\n套件明细:');
for (const row of [...unitSuites, ...electronSuites]) {
  const mark = row.source === 'summary' ? '汇总' : '断言行';
  console.log('  ' + String(row.count).padStart(4) + '  ' + mark + '  ' + row.name);
}
