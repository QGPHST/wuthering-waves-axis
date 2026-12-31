#!/usr/bin/env node
/* ============================================================
 * 源码发布包（不含依赖 / 覆盖率 / 测试日志 / 内部资料）
 *
 *   npm run dist:source          # 打包当前工作区（含未提交改动）
 *   npm run dist:source -- --head  # 只打包 HEAD（发布tag复现）
 *   node tools/package-source.mjs --out=dist/xxx.zip  # 指定输出文件
 *
 * 做法:
 *   用临时 Git index 把工作区（尊重 .gitignore）写成一棵临时树,
 *   再按发行范围移除内部资料，最后 git archive 生成 zip。
 *   --head 与工作区模式共用同一套发行筛选规则，不依赖提交状态。
 *
 * 发行范围（详见 releaseExclusionReason）:
 *   - docs/ 只保留 docs/1.1.0/readme/（中英文 README 的 40 张截图）；
 *     其余 Agent 提示词、交接文档、验收截图、性能实验与路线图均为内部资料。
 *   - 根目录更新计划 / 更新路线图与 Agent 提示词类文件不进入源码包。
 *   - node_modules / coverage / dist / test-output-*.txt /
 *     tests/perf/report.json / 个人轴样例 / 运行数据 / 密钥不会进入压缩包。
 *
 * 依赖由使用者执行 npm ci 安装。
 * 输出: dist/WWAxis-<version>-source.zip（可用 --out 覆盖）
 * ============================================================ */

import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ARGS = process.argv.slice(2);
const HEAD_ONLY = ARGS.includes('--head');
const OUT_ARG = ARGS.find(arg => arg.startsWith('--out='));

// docs/ 下允许公开的目录：README 截图来源。其余 docs 内容一律视为内部资料。
const PUBLIC_DOC_PREFIXES = ['docs/1.1.0/readme/'];

// 发行排除规则：按“发行范围”定义，而不是按“仓库范围”删除文件。
// 每条规则返回原因字符串表示排除，返回 null 表示保留。
const RELEASE_EXCLUDES = [
  {
    reason: 'docs-internal',
    test: name => name.startsWith('docs/') &&
      !PUBLIC_DOC_PREFIXES.some(prefix => name.startsWith(prefix))
  },
  {
    reason: 'local-planning',
    test: name => /^(?:更新计划|更新路线图)\.md$/.test(name)
  },
  {
    reason: 'agent-prompt-or-handoff',
    // 覆盖 docs 之外新增的 Agent 提示词、交接文档与推荐轴内部规划资料。
    test: name => /(^|\/)[^/]*(?:agent|handoff|提示词|返工|操作库扩充)[^/]*\.md$/i.test(name)
  }
];

function releaseExclusionReason(name) {
  for (const rule of RELEASE_EXCLUDES) {
    if (rule.test(name)) return rule.reason;
  }
  return null;
}

// 被跟踪也不允许进入源码包的生成物、个人数据与凭据
const FORBIDDEN = [
  /^native\/recording-helper\/(?:build-check|bin|obj|publish)\//,
  /^native\/recording-helper\/.*\.(?:dll|exe|pdb|deps\.json|runtimeconfig\.json)$/i,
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
const OUT = OUT_ARG
  ? path.resolve(ROOT, OUT_ARG.slice('--out='.length))
  : path.join(ROOT, 'dist', `WWAxis-${PKG.version}-source.zip`);
const OUT_DIR = path.dirname(OUT);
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

function listTree(tree) {
  return git(['-c', 'core.quotepath=false', 'ls-tree', '-r', '--name-only', tree])
    .split(/\r?\n/)
    .filter(Boolean);
}

// 从目标树中移除发行排除项，返回新的 tree 对象。
// 使用独立临时 index，不修改当前仓库索引与历史。
function filterReleaseTree(tree, excluded) {
  if (!excluded.length) return tree;
  const tempIndex = path.join(os.tmpdir(), `wwaxis-release-index-${process.pid}-${Date.now()}`);
  const env = Object.assign({}, process.env, { GIT_INDEX_FILE: tempIndex });
  try {
    git(['read-tree', tree], { env });
    execFileSync('git', ['update-index', '--force-remove', '-z', '--stdin'], {
      cwd: ROOT,
      env,
      input: excluded.join('\0') + '\0',
      stdio: ['pipe', 'ignore', 'pipe']
    });
    return git(['write-tree'], { env }).trim();
  } finally {
    fs.rmSync(tempIndex, { force: true });
  }
}

const allFiles = listTree(treeish);
const excluded = [];
const excludedByReason = new Map();
for (const name of allFiles) {
  const reason = releaseExclusionReason(name);
  if (!reason) continue;
  excluded.push(name);
  excludedByReason.set(reason, (excludedByReason.get(reason) || 0) + 1);
}
treeish = filterReleaseTree(treeish, excluded);
const files = listTree(treeish);
const kept = new Set(files);

const leaked = files.filter(name => FORBIDDEN.some(re => re.test(name)));
if (leaked.length) {
  console.error('✗ 以下生成物仍被 Git 跟踪，会污染源码包:');
  leaked.slice(0, 10).forEach(name => console.error('  - ' + name));
  fail('请先移出版本控制（加入 .gitignore）后重试');
}

// 发行包必须保留的公开材料；缺失时直接失败，避免生成残缺源码包。
const REQUIRED = [
  'LICENSE',
  'README.md',
  'README.en.md',
  'CHANGELOG.md',
  'changelogs/README.md',
  'package.json',
  'package-lock.json',
  'index.html',
  'guide/index.html',
  'tools/package-source.mjs',
  'tools/audit-release-artifacts.mjs',
  'tests/fixtures/release/release.candidate.yml',
  'tests/fixtures/release/release.publish.yml',
  'tests/fixtures/performance/P1-before.json',
  'tests/fixtures/gamepad/glyph-test-page.html',
  'build/installer/installer.nsh',
  'build/installer/assets/bg-setup.bmp',
  'build/installer/source/federation-skyrail-v2.png',
  'build/gamepad/SDL3.dll',
  'examples/release/1.1.0/manifest.json',
  `.github/release-notes/${PKG.version}.md`
];
const missing = REQUIRED.filter(name => !kept.has(name));
if (missing.length) fail('源码包缺少必要文件: ' + missing.join(', '));

// README 截图必须完整：逐条解析相对图片路径并确认目标在发行树中。
const readmeImages = new Set();
for (const readme of ['README.md', 'README.en.md']) {
  const text = git(['show', `${treeish}:${readme}`]);
  for (const match of text.matchAll(/!\[[^\]]*\]\(([^)\s]+)\)/g)) {
    const target = match[1].split('#')[0].split('?')[0];
    if (!target || /^(?:[a-z]+:)?\/\//i.test(target) || target.startsWith('#')) continue;
    readmeImages.add(path.posix.normalize(target.replace(/^\.\//, '')));
  }
}
const missingImages = [...readmeImages].filter(name => !kept.has(name));
if (missingImages.length) fail('README 引用的图片未进入源码包: ' + missingImages.join(', '));
const readmeScreenshots = files.filter(name => name.startsWith('docs/1.1.0/readme/'));
if (readmeScreenshots.length < 40) {
  fail(`docs/1.1.0/readme/ 截图不足 40 张（实际 ${readmeScreenshots.length}）`);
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
const excludedDocs = excluded.filter(name => name.startsWith('docs/')).length;

console.log('源码发布包: ' + path.relative(ROOT, OUT));
console.log('来源: ' + (HEAD_ONLY ? 'HEAD' : '当前工作区（已排除 .gitignore 项）'));
console.log(`文件数: ${files.length} · 排除内部资料: ${excluded.length}（docs ${excludedDocs}）· 压缩包: ${sizeMB}MB`);
console.log('排除分类: ' + ([...excludedByReason.entries()]
  .map(([reason, count]) => `${reason}=${count}`)
  .join(' · ') || '无'));
console.log(`README 截图: ${readmeImages.size} 个引用全部存在（readme 目录 ${readmeScreenshots.length} 张）`);
console.log('顶层内容:');
[...groups.entries()]
  .sort((a, b) => a[0].localeCompare(b[0]))
  .forEach(([key, count]) => console.log(`  ${key} (${count})`));
console.log('\n使用者解压后执行 npm ci 安装依赖。');
