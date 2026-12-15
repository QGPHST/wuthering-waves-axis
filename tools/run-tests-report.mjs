#!/usr/bin/env node
/* ============================================================
 * 运行全量测试并生成带时间戳的测试报告
 *
 *   npm run test:report   → test-output-YYYYMMDD-HHmmss.txt
 *
 * 报告始终来自当前代码，供发布记录 / 排查使用；
 * test-output-*.txt 已在 .gitignore 与源码发布包中排除。
 * ============================================================ */

import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const pad = value => String(value).padStart(2, '0');
const now = new Date();
const stamp = `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}-` +
  `${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`;
const OUT = path.join(ROOT, `test-output-${stamp}.txt`);
const report = fs.createWriteStream(OUT, { encoding: 'utf8' });

console.log('测试报告: ' + path.relative(ROOT, OUT) + '\n');

const child = spawn(process.execPath, [path.join(ROOT, 'tests', 'run-all.mjs')], {
  cwd: ROOT,
  env: process.env,
  stdio: ['ignore', 'pipe', 'pipe']
});

child.stdout.on('data', chunk => {
  process.stdout.write(chunk);
  report.write(chunk);
});
child.stderr.on('data', chunk => {
  process.stderr.write(chunk);
  report.write(chunk);
});

child.on('close', code => {
  report.end(() => {
    console.log('\n报告已写入: ' + path.relative(ROOT, OUT));
    process.exit(code == null ? 1 : code);
  });
});
