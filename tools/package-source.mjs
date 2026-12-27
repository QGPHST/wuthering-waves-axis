#!/usr/bin/env node
/* ============================================================
 * 源码发布包（不含依赖 / 覆盖率 / 测试日志）
 *
 *   npm run dist:source          # 打包当前工作区（含未提交改动）
 *   npm run dist:source -- --head  # 只打包 HEAD（发布tag复现）
 *
 * 做法:
 *   用临时 Git index 把工作区（尊重 .gitignore）写成一棵临时树,
 *   git archive 生成 zip；node_modules / coverage / dist /
 *   test-output-*.txt / tests/perf/report.json 都不会进入压缩包。
 *
 * 依赖由使用者执行 npm ci 安装。
 * 输出: dist/WWAxis-<version>-source.zip
 * ============================================================ */

import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const HEAD_ONLY = process.argv.includes('--head');

// 被跟踪也不允许进入源码包的生成物、个人数据与凭据
const FORBIDDEN = [
  /^(node_modules|coverage|dist|\.git|\.trae-html-share-packages|\.screenshots)\//,
  /(^|\/)(node_modules|\.wrangler|\.dev\.vars(?:\..*)?)(\/|$)/,
  /\.(sqlite3?|db)(-wal|-shm|-journal)?$/i,
  /^test-output-.*\.txt$/,
  /^tests\/perf\/report\.json$/,
  /\.log$/,
  /^examples\/axes\//,
  /^server\/data\//,
  /(^|\/)\.env(\..*)?$/,
  /(^|\/)id_(rsa|ed25519|ecdsa)(\.pub)?$/,
  /\.(pem|key|p12|pfx)$/
];

function git(args, options = {}) {
  return execFileSync('git', args, {
    cwd: ROOT,
    encoding: 'utf8',
    maxBuffer: 32 * 1024 * 1024,
    // 隐藏 CRLF 之类的 stderr 提示，失败时由异常 message 输出
    stdio: ['ignore', 'pipe', 'pipe'],
    ...options
  });
}

function fail(message) {
  console.error('✗ ' + message);
  process.exit(1);
}

try {
  git(['rev-parse', '--is-inside-work-tree']);
} catch {
  fail('当前目录不是 Git 仓库，无法生成源码包');
}

// 文件名 / 前缀 / 内容统一使用目标提交（--head）的版本，避免混用工作区 package.json
let PKG;
if (HEAD_ONLY) {
  let raw;
  try {
    raw = git(['show', 'HEAD:package.json']);
  } catch {
    fail('无法从 HEAD 读取 package.json，--head 需要有效的目标提交');
  }
  try {
    PKG = JSON.parse(raw);
  } catch {
    fail('HEAD 的 package.json 不是合法 JSON');
  }
} else {
  try {
    PKG = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
  } catch {
    fail('工作区 package.json 无法读取或不是合法 JSON');
  }
}
if (!PKG || typeof PKG.version !== 'string' || !/^\d+\.\d+\.\d+$/.test(PKG.version)) {
  fail('package.json 的 version 不是合法的 x.y.z 版本号');
}
const OUT_DIR = path.join(ROOT, 'dist');
const OUT = path.join(OUT_DIR, `WWAxis-${PKG.version}-source.zip`);
const PREFIX = `WWAxis-${PKG.version}-source/`;

let treeish = 'HEAD';
if (!HEAD_ONLY) {
  // 临时 index: read-tree HEAD + add -A（自动遵守 .gitignore）
  // 个人轴样例与后端运行时数据即使未被 .gitignore 排除，也按路径显式跳过
  const tempIndex = path.join(os.tmpdir(), `wwaxis-source-index-${process.pid}-${Date.now()}`);
  const env = Object.assign({}, process.env, { GIT_INDEX_FILE: tempIndex });
  try {
    git(['read-tree', 'HEAD'], { env });
    // Git 2.55 会把以已忽略目录开头的排除式也当作显式添加请求。
    // 从通配目录开始匹配，保持独立索引、不强制加入任何已忽略文件。
    git(['add', '-A', '--', '.', ':(exclude,glob)**/examples/axes/**', ':(exclude,glob)**/server/data/**'], { env });
    const tree = git(['write-tree'], { env }).trim();
    treeish = git([
      '-c', 'user.name=WWAxis',
      '-c', 'user.email=wwaxis@local',
      'commit-tree', tree, '-p', 'HEAD', '-m', `source package ${PKG.version}`
    ], { env }).trim();
  } finally {
    fs.rmSync(tempIndex, { force: true });
  }
}

const files = git(['-c', 'core.quotepath=false', 'ls-tree', '-r', '--name-only', treeish])
  .split(/\r?\n/)
  .filter(Boolean);

const leaked = files.filter(name => FORBIDDEN.some(re => re.test(name)));
if (leaked.length) {
  console.error('✗ 以下生成物仍被 Git 跟踪，会污染源码包:');
  leaked.slice(0, 10).forEach(name => console.error('  - ' + name));
  fail('请先移出版本控制（加入 .gitignore）后重试');
}

fs.mkdirSync(OUT_DIR, { recursive: true });
fs.rmSync(OUT, { force: true });
git(['archive', '--format=zip', `--prefix=${PREFIX}`, `--output=${OUT}`, treeish]);

const sizeMB = Math.round(fs.statSync(OUT).size / 1048576 * 10) / 10;
const groups = new Map();
files.forEach(name => {
  const key = name.includes('/') ? name.split('/')[0] + '/' : name;
  groups.set(key, (groups.get(key) || 0) + 1);
});

console.log('源码发布包: ' + path.relative(ROOT, OUT));
console.log('来源: ' + (HEAD_ONLY ? 'HEAD' : '当前工作区（已排除 .gitignore 项）'));
console.log('文件数: ' + files.length + ' · 压缩包: ' + sizeMB + 'MB');
console.log('顶层内容:');
[...groups.entries()]
  .sort((a, b) => a[0].localeCompare(b[0]))
  .forEach(([key, count]) => console.log(`  ${key} (${count})`));
console.log('\n使用者解压后执行 npm ci 安装依赖。');
