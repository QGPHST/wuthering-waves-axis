#!/usr/bin/env node
/* ============================================================
 * WWAxis 发行制品离线审计（不联网 / 不打包 / 不改制品）
 *
 *   node tools/audit-release-artifacts.mjs source --zip <source.zip> [--json out.json]
 *   node tools/audit-release-artifacts.mjs runtime --unpacked <win-unpacked> [--json out.json]
 *   node tools/audit-release-artifacts.mjs consistency --setup <setup.exe>
 *        --portable <portable.exe> --unpacked <win-unpacked> [--json out.json]
 *   node tools/audit-release-artifacts.mjs payload --format synthetic-v1 --setup <fixture>
 *        --portable <fixture> --unpacked <fixture> --baseline <external.json> --expected-pin <sha256>
 *   node tools/audit-release-artifacts.mjs all --zip ... --unpacked ...
 *        --setup ... --portable ... [--json out.json]
 *
 * 审计范围:
 *  1. 源码包：内部提示词/交接文档/个人存档/敏感配置、README 截图、
 *     Markdown 相对链接、真实用户路径与占位符/测试夹具的区分。
 *  2. 运行包：app.asar 必需模块、解包区原生模块、编译中间文件、
 *     真实构建机路径、第三方预编译路径与测试占位路径分类。
 *  3. 一致性：setup / portable 内置 resources 与 win-unpacked 对齐。
 *
 * 路径规则只对“当前机器真实用户目录”和“明确的占位符/测试夹具”做确定性判断；
 * 第三方预编译包中的其他构建用户名单独归类，不冒充已清理，也不当作本机泄露。
 * ============================================================ */

import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(import.meta.url);

const PLACEHOLDER_USERS = new Set([
  'tester', 'test', 'user', 'username', 'yourname', 'example', 'sample',
  'someone', 'alice', 'bob', 'public', 'default', 'runner', 'runneradmin',
  '<user>', '%userprofile%', 'wwaxis', 'wwaxis-user'
]);

const SOURCE_REQUIRED = [
  'LICENSE', 'README.md', 'README.en.md', 'CHANGELOG.md', 'changelogs/README.md',
  'package.json', 'package-lock.json', 'index.html', 'guide/index.html',
  'tools/package-source.mjs', 'tools/audit-release-artifacts.mjs',
  'tests/fixtures/release/release.candidate.yml',
  'tests/fixtures/release/release.publish.yml',
  'tests/fixtures/performance/P1-before.json',
  'tests/fixtures/gamepad/glyph-test-page.html',
  'build/installer/installer.nsh',
  'build/installer/assets/bg-setup.bmp',
  'build/installer/source/federation-skyrail-v2.png',
  'build/gamepad/SDL3.dll',
  'examples/release/1.1.0/manifest.json'
];

const ASAR_REQUIRED = [
  '/index.html',
  '/js/rotation-operations.js',
  '/js/rotation-planner.js',
  '/js/rotation-timing.js',
  '/js/rotation-strategies.js',
  '/js/rotation-report.js',
  '/css/rotation-report.css',
  '/data/character-operations.js',
  '/data/characters.js',
  '/data/character-kits.js',
  '/js/browser-file.js',
  '/desktop/main.js',
  '/desktop/cloud-share/protocol.js',
  '/overlay/overlay.html',
  '/guide/index.html',
  '/server/server.js',
  '/node_modules/electron-updater/package.json',
  '/node_modules/builder-util-runtime/package.json',
  '/node_modules/koffi/package.json',
  '/node_modules/uiohook-napi/package.json'
];

const PACKED_FORBIDDEN = [
  '/docs/', '/tests/', '/.github/', '/dist/', '/coverage/', '/server/data/',
  '/examples/axes/', '/test-output-', '/.env', '/id_rsa', '/id_ed25519', '/native/'
];

const INTERMEDIATE_RE = /\.(?:tlog|vcxproj|filters|lastbuildstate|lib|exp|iobj|ipdb|recipe|pdb|obj|ilk|sln|gypi)$/i;

function createReport(scope) {
  return {
    scope,
    ok: true,
    errors: [],
    warnings: [],
    decisions: [],
    checks: [],
    stats: {},
    paths: { currentUserHits: [], thirdPartyHits: [], placeholderHits: [], unclassifiedHits: [] }
  };
}

function check(report, name, condition, detail) {
  report.checks.push({ name, ok: Boolean(condition), detail: detail || undefined });
  if (!condition) {
    report.ok = false;
    report.errors.push(name + (detail ? ': ' + detail : ''));
  }
}

function warn(report, code, message) {
  report.warnings.push({ code, message });
}

function decide(report, code, message) {
  report.decisions.push({ code, message });
}

function sha256(buffer) {
  return crypto.createHash('sha256').update(buffer).digest('hex');
}

function walkFiles(dir) {
  const out = [];
  (function walk(current) {
    for (const entry of fs.readdirSync(current, { withFileTypes: true })) {
      const full = path.join(current, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (entry.isFile()) out.push(full);
    }
  })(dir);
  return out;
}

/* ---------------- 最小 ZIP 读取（仅 stored / deflate） ---------------- */

function openZip(file) {
  const buf = fs.readFileSync(file);
  let eocd = -1;
  const floor = Math.max(0, buf.length - 65557);
  for (let i = buf.length - 22; i >= floor; i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) throw new Error('ZIP 缺少中央目录结束记录');
  const count = buf.readUInt16LE(eocd + 10);
  const cdOffset = buf.readUInt32LE(eocd + 16);
  const entries = new Map();
  let p = cdOffset;
  for (let i = 0; i < count; i++) {
    if (buf.readUInt32LE(p) !== 0x02014b50) throw new Error('ZIP 中央目录损坏');
    const method = buf.readUInt16LE(p + 10);
    const compSize = buf.readUInt32LE(p + 20);
    const size = buf.readUInt32LE(p + 24);
    const nameLen = buf.readUInt16LE(p + 28);
    const extraLen = buf.readUInt16LE(p + 30);
    const commentLen = buf.readUInt16LE(p + 32);
    const localOffset = buf.readUInt32LE(p + 42);
    const name = buf.subarray(p + 46, p + 46 + nameLen).toString('utf8');
    entries.set(name, { name, method, compSize, size, localOffset });
    p += 46 + nameLen + extraLen + commentLen;
  }
  return {
    names: [...entries.keys()],
    entries,
    read(name) {
      const entry = entries.get(name);
      if (!entry) throw new Error('ZIP 条目不存在: ' + name);
      const local = entry.localOffset;
      if (buf.readUInt32LE(local) !== 0x04034b50) throw new Error('ZIP 本地文件头损坏: ' + name);
      const nameLen = buf.readUInt16LE(local + 26);
      const extraLen = buf.readUInt16LE(local + 28);
      const start = local + 30 + nameLen + extraLen;
      const raw = buf.subarray(start, start + entry.compSize);
      if (entry.method === 0) return Buffer.from(raw);
      if (entry.method === 8) return require('node:zlib').inflateRawSync(raw);
      throw new Error('不支持的 ZIP 压缩方法: ' + entry.method);
    }
  };
}

/* ---------------- 路径扫描与分类 ---------------- */

const TEXT_EXT = new Set(['.md', '.markdown', '.txt', '.js', '.mjs', '.cjs', '.json', '.yml', '.yaml',
  '.html', '.htm', '.css', '.nsh', '.nsi', '.gyp', '.gypi', '.xml', '.svg', '.map', '.ts', '.d.ts']);

function decodeUserName(bytes) {
  const text = bytes.toString('utf8').replace(/[^\x20-\x7e\u4e00-\u9fff]/g, '');
  return text.trim();
}

function userRootPrefixes() {
  // 分段拼接，避免审计工具自身源码被当成用户目录样本。
  const roots = [
    'C:' + '\\' + 'Users' + '\\',
    'C:' + '\\' + 'USERS' + '\\',
    'C:' + '\\' + 'users' + '\\',
    'C:' + '/' + 'Users' + '/',
    'C:' + '/' + 'USERS' + '/',
    'C:' + '/' + 'users' + '/',
    // JS 源码中常见的双反斜杠转义写法
    'C:' + '\\\\' + 'Users' + '\\\\',
    'C:' + '\\\\' + 'USERS' + '\\\\'
  ];
  const prefixes = [];
  roots.forEach(root => {
    prefixes.push(Buffer.from(root, 'utf8'));
    prefixes.push(Buffer.from(root, 'utf16le'));
  });
  return prefixes;
}

function collectUserNames(buffer) {
  const names = new Set();
  const prefixes = userRootPrefixes();
  for (const prefix of prefixes) {
    const wide = prefix.length > 0 && prefix[1] === 0;
    let idx = buffer.indexOf(prefix);
    while (idx >= 0) {
      const start = idx + prefix.length;
      const chars = [];
      for (let i = start; i < Math.min(buffer.length, start + 64); i += wide ? 2 : 1) {
        const code = wide ? buffer.readUInt16LE(i) : buffer[i];
        if (wide ? code === 0x5c : code === 0x5c || code === 0x2f) break;
        chars.push(code);
      }
      let name;
      if (wide) {
        name = Buffer.from(chars.flatMap(code => [code & 0xff, code >> 8])).toString('utf8');
      } else {
        name = Buffer.from(chars).toString('utf8');
      }
      name = decodeUserName(Buffer.from(name, 'utf8'));
      if (name) names.add(name);
      idx = buffer.indexOf(prefix, idx + prefix.length);
    }
  }
  return [...names];
}

function homeForms() {
  const home = os.homedir();
  return [...new Set([home, home.replace(/\\/g, '/'), home.replace(/\//g, '\\')])];
}

// Windows 路径大小写不敏感；MSBuild 的 .tlog 会把盘符和目录写成大写。
// 仅对含用户目录前缀的文件做小写副本比对，避免对几百 MB 的 Electron 二进制做无效转换。
function lowerLatin1(buffer) {
  return Buffer.from(buffer.toString('latin1').toLowerCase(), 'latin1');
}

function lowerUtf16(buffer) {
  return Buffer.from(buffer.toString('utf16le').toLowerCase(), 'utf16le');
}

function userRootNeedles() {
  const roots = [
    'C:' + '\\' + 'Users' + '\\',
    'C:' + '/' + 'Users' + '/',
    'C:' + '\\\\' + 'Users' + '\\\\'
  ];
  return {
    utf8: roots.map(root => lowerLatin1(Buffer.from(root, 'utf8'))),
    utf16: roots.map(root => lowerUtf16(Buffer.from(root, 'utf16le')))
  };
}

function scanBufferPaths(buffer) {
  const lower8 = lowerLatin1(buffer);
  const lower16 = lowerUtf16(buffer);
  const roots = userRootNeedles();
  const hasRoot = roots.utf8.some(needle => lower8.includes(needle)) ||
    roots.utf16.some(needle => lower16.includes(needle));
  if (!hasRoot) return { currentUser: false, users: [] };
  const currentUser = homeForms().some(text =>
    lower8.includes(lowerLatin1(Buffer.from(text, 'utf8'))) ||
    lower16.includes(lowerUtf16(Buffer.from(text, 'utf16le'))));
  return { currentUser, users: collectUserNames(buffer) };
}

// 大文件分段做大小写不敏感检索，避免为 Electron 主程序复制数百 MB 缓冲。
function fileContainsCurrentUser(fullPath) {
  const forms = homeForms();
  const needles8 = forms.map(text => lowerLatin1(Buffer.from(text, 'utf8')));
  const needles16 = forms.map(text => lowerUtf16(Buffer.from(text, 'utf16le')));
  const chunkSize = 8 * 1024 * 1024;
  const overlap = 512;
  const fd = fs.openSync(fullPath, 'r');
  let carry = Buffer.alloc(0);
  try {
    while (true) {
      const chunk = Buffer.allocUnsafe(chunkSize);
      const read = fs.readSync(fd, chunk, 0, chunkSize, null);
      if (read <= 0) break;
      const data = carry.length ? Buffer.concat([carry, chunk.subarray(0, read)]) : chunk.subarray(0, read);
      if (needles8.some(needle => lowerLatin1(data).includes(needle)) ||
          needles16.some(needle => lowerUtf16(data).includes(needle))) {
        return true;
      }
      carry = Buffer.from(data.subarray(Math.max(0, data.length - overlap)));
    }
    return false;
  } finally {
    fs.closeSync(fd);
  }
}

function classifyUserNames(report, relFile, users, context) {
  const current = os.userInfo().username;
  for (const user of users) {
    if (user.toLowerCase() === current.toLowerCase()) {
      report.paths.currentUserHits.push({ file: relFile });
      report.ok = false;
      report.errors.push(`真实构建机用户目录出现在 ${relFile}`);
      continue;
    }
    if (PLACEHOLDER_USERS.has(user.toLowerCase())) {
      report.paths.placeholderHits.push({ file: relFile, user });
      continue;
    }
    if (context && context.thirdPartyModule) {
      report.paths.thirdPartyHits.push({ file: relFile, user, module: context.thirdPartyModule });
      continue;
    }
    report.paths.unclassifiedHits.push({ file: relFile, user });
  }
}

function scanFileForPaths(report, fullPath, relFile, context) {
  const ext = path.extname(relFile).toLowerCase();
  if (['.png', '.jpg', '.jpeg', '.gif', '.webp', '.ico', '.woff', '.woff2', '.ttf', '.otf', '.mp3', '.wav'].includes(ext)) return;
  let stat;
  try { stat = fs.statSync(fullPath); } catch { return; }
  if (stat.size > 32 * 1024 * 1024) {
    let current = false;
    try { current = fileContainsCurrentUser(fullPath); } catch { return; }
    if (current && !report.paths.currentUserHits.some(item => item.file === relFile)) {
      report.paths.currentUserHits.push({ file: relFile });
      report.ok = false;
      report.errors.push(`真实构建机用户目录出现在 ${relFile}`);
    }
    return;
  }
  let buffer;
  try { buffer = fs.readFileSync(fullPath); } catch { return; }
  const result = scanBufferPaths(buffer);
  if (!result.currentUser && result.users.length === 0) return;
  classifyUserNames(report, relFile, result.users, context);
  if (result.currentUser && !report.paths.currentUserHits.some(item => item.file === relFile)) {
    report.paths.currentUserHits.push({ file: relFile });
    report.ok = false;
    report.errors.push(`真实构建机用户目录出现在 ${relFile}`);
  }
}

function isThirdPartyModule(relFile) {
  const match = relFile.replace(/\\/g, '/').match(/node_modules\/(?:@[^/]+\/)?[^/]+/);
  if (!match) return '';
  const name = match[0].replace(/^node_modules\//, '');
  if (name.startsWith('@koromix/koffi')) return name;
  if (/^(koffi|uiohook-napi)$/.test(name)) return name;
  return '';
}

function pathStats(report) {
  return {
    currentUserHits: report.paths.currentUserHits.length,
    thirdPartyHits: report.paths.thirdPartyHits.length,
    placeholderHits: report.paths.placeholderHits.length,
    unclassifiedHits: report.paths.unclassifiedHits.length
  };
}

/* ---------------- 源码包审计 ---------------- */

function stripFences(text) {
  const visible = [];
  let inFence = false;
  const lines = text.split(/\r?\n/);
  lines.forEach((line, index) => {
    if (/^\s*(```|~~~)/.test(line)) { inFence = !inFence; return; }
    if (!inFence) visible.push({ line: index + 1, text: line.replace(/`[^`]*`/g, '') });
  });
  return visible;
}

function checkMarkdownLinks(report, zip, prefix, files, dirs) {
  const broken = [];
  for (const name of files) {
    if (!/\.(md|markdown)$/i.test(name)) continue;
    const rel = name.slice(prefix.length);
    const text = zip.read(name).toString('utf8');
    const targets = [];
    for (const { line, text: visible } of stripFences(text)) {
      for (const match of visible.matchAll(/!?\[[^\]]*\]\(([^)\s]+)(?:\s+["'][^"']*["'])?\)/g)) {
        targets.push({ line, target: match[1] });
      }
      const ref = visible.match(/^\s*\[[^\]]+\]:\s*(\S+)/);
      if (ref) targets.push({ line, target: ref[1] });
    }
    for (const { line, target: raw } of targets) {
      let target = raw.replace(/^<|>$/g, '').trim();
      if (!target || target.startsWith('#') || /^(?:[a-z][a-z0-9+.-]*:|\/\/)/i.test(target)) continue;
      target = target.split('#')[0].split('?')[0];
      if (!target) continue;
      try { target = decodeURIComponent(target); } catch { /* 保留原样 */ }
      const resolved = target.startsWith('/')
        ? path.posix.normalize(target.slice(1))
        : path.posix.normalize(path.posix.join(path.posix.dirname(rel), target));
      if (resolved === '..' || resolved.startsWith('../')) {
        broken.push({ file: rel, line, target: raw, reason: '越出源码包根目录' });
        continue;
      }
      const asFile = prefix + resolved;
      const isDir = dirs.has(asFile) || dirs.has(asFile + '/') ||
        [...files].some(item => item.startsWith(asFile + '/'));
      if (!files.has(asFile) && !isDir) {
        broken.push({ file: rel, line, target: raw, reason: '目标不存在' });
      }
    }
  }
  report.stats.brokenLinks = broken.length;
  check(report, '源码包 Markdown 相对链接完整', broken.length === 0,
    broken.slice(0, 8).map(item => `${item.file}:${item.line} -> ${item.target}`).join('; '));
  if (broken.length) report.stats.brokenLinkSample = broken.slice(0, 20);
}

function auditSource(zipPath) {
  const report = createReport('source');
  const zip = openZip(zipPath);
  const names = zip.names;
  const prefix = names.find(name => name.includes('/'))?.split('/')[0] + '/';
  check(report, '源码包存在唯一顶层目录', Boolean(prefix) && names.every(name => name.startsWith(prefix)), prefix);
  const files = new Set(names.filter(name => !name.endsWith('/')));
  const dirs = new Set(names.filter(name => name.endsWith('/')));
  report.stats.entries = names.length;
  report.stats.files = files.size;

  const internalDocs = [...files].filter(name => name.includes('/docs/') &&
    !name.includes('/docs/1.1.0/readme/'));
  check(report, '源码包不含 docs 内部资料', internalDocs.length === 0,
    internalDocs.slice(0, 8).join(', '));

  const namedInternal = [...files].filter(name => {
    const rel = name.slice(prefix.length);
    return /(^|\/)[^/]*(?:agent|handoff|提示词|返工|操作库扩充)[^/]*\.md$/i.test(rel);
  });
  check(report, '源码包不含 Agent 提示词/交接文档', namedInternal.length === 0,
    namedInternal.slice(0, 8).join(', '));

  const forbidden = [...files].filter(name => {
    const rel = name.slice(prefix.length);
    return /^native\/recording-helper\/(?:build-check|bin|obj|publish)\//.test(rel) ||
      /^native\/recording-helper\/.*\.(?:dll|exe|pdb|deps\.json|runtimeconfig\.json)$/i.test(rel) ||
      /(^|\/)(node_modules|coverage|dist|server\/data|examples\/axes|\.env)(\/|$)/.test(rel) ||
      /\.(log|pem|key|p12|pfx|sqlite3?|db)$/i.test(rel) ||
      /(^|\/)test-output-.*\.txt$/i.test(rel) ||
      /(^|\/)(id_rsa|id_ed25519|id_ecdsa)(\.pub)?$/i.test(rel) ||
      /^tests\/perf\/report\.json$/i.test(rel) ||
      /^更新(计划|路线图)\.md$/i.test(rel);
  });
  check(report, '源码包不含生成物/个人存档/敏感配置', forbidden.length === 0,
    forbidden.slice(0, 8).join(', '));

  // 发行教学轴在 examples/release，测试夹具在 tests/；其余 .wwaxis 才视为个人存档。
  const personalAxes = [...files].filter(name => {
    const rel = name.slice(prefix.length);
    return /\.wwaxis$/i.test(rel) &&
      !/^examples\/release\//.test(rel) && !/^tests\//.test(rel);
  });
  check(report, '源码包只包含发行教学轴，不含个人轴', personalAxes.length === 0,
    personalAxes.slice(0, 8).join(', '));

  const pkgName = prefix + 'package.json';
  if (files.has(pkgName)) {
    const pkg = JSON.parse(zip.read(pkgName).toString('utf8'));
    report.stats.version = pkg.version;
    check(report, '源码包 package.json 版本为 1.1.0', pkg.version === '1.1.0', String(pkg.version));
    check(report, '源码包 package.json 不含云端地址元数据', !('wwaxisCloudOrigin' in pkg));
    // 仅对正式命名 WWAxis-<version>-source.zip 校验文件名；本地验证包允许自定义名称。
    if (/^WWAxis-.*-source\.zip$/i.test(path.basename(zipPath))) {
      check(report, '源码包版本与文件名一致', path.basename(zipPath).includes(pkg.version), path.basename(zipPath));
    }
  } else {
    check(report, '源码包包含 package.json', false);
  }

  SOURCE_REQUIRED.forEach(name => check(report, `源码包包含 ${name}`, files.has(prefix + name)));
  check(report, '源码包包含发布说明',
    files.has(prefix + '.github/release-notes/1.1.0.md'));

  const readmeImages = new Set();
  for (const readme of ['README.md', 'README.en.md']) {
    const entry = prefix + readme;
    if (!files.has(entry)) continue;
    const text = zip.read(entry).toString('utf8');
    for (const match of text.matchAll(/!\[[^\]]*\]\(([^)\s]+)\)/g)) {
      const target = match[1].split('#')[0].split('?')[0];
      if (!target || /^(?:[a-z]+:)?\/\//i.test(target)) continue;
      readmeImages.add(path.posix.normalize(target.replace(/^\.\//, '')));
    }
  }
  const missingImages = [...readmeImages].filter(name => !files.has(prefix + name));
  check(report, 'README 中英文截图完整', missingImages.length === 0, missingImages.join(', '));
  const readmeScreenshots = [...files].filter(name => name.startsWith(prefix + 'docs/1.1.0/readme/'));
  report.stats.readmeImages = readmeImages.size;
  report.stats.readmeScreenshots = readmeScreenshots.length;
  check(report, 'README 截图数量为 40', readmeScreenshots.length === 40, String(readmeScreenshots.length));
  const emptyImages = readmeScreenshots.filter(name => zip.entries.get(name)?.size === 0);
  check(report, 'README 截图非空', emptyImages.length === 0, emptyImages.slice(0, 5).join(', '));

  // 工作流审核基准与测试夹具必须随源码包发行（验证构建与受控发布两份工作流）。
  const normalize = text => text.replace(/\r\n/g, '\n');
  for (const [fixtureRel, workflowRel, label] of [
    ['tests/fixtures/release/release.candidate.yml', '.github/workflows/release.yml', '验证构建工作流'],
    ['tests/fixtures/release/release.publish.yml', '.github/workflows/release-publish.yml', '受控发布工作流']
  ]) {
    const fixtureName = prefix + fixtureRel;
    const workflowName = prefix + workflowRel;
    if (files.has(fixtureName) && files.has(workflowName)) {
      check(report, `${label}审核基准与生效工作流一致`,
        normalize(zip.read(fixtureName).toString('utf8')) ===
        normalize(zip.read(workflowName).toString('utf8')));
    } else {
      check(report, `${label}审核基准存在`, false);
    }
  }

  const baselineName = prefix + 'tests/fixtures/performance/P1-before.json';
  if (files.has(baselineName)) {
    let profile = null;
    try { profile = JSON.parse(zip.read(baselineName).toString('utf8')); } catch { profile = null; }
    check(report, '性能基线为合法 JSON 且包含 profile/aggregate',
      !!profile && !!profile.profile && !!profile.aggregate);
  }

  const glyphName = prefix + 'tests/fixtures/gamepad/glyph-test-page.html';
  if (files.has(glyphName)) {
    const html = zip.read(glyphName).toString('utf8');
    const refs = [];
    for (const match of html.matchAll(/<link\b[^>]*\bhref="([^"]+)"/gi)) refs.push(match[1]);
    for (const match of html.matchAll(/<script\b[^>]*\bsrc="([^"]+)"/gi)) refs.push(match[1]);
    const missingRefs = refs.filter(ref => {
      if (/^(?:[a-z]+:)?\/\//i.test(ref) || ref.startsWith('data:') || ref.startsWith('#')) return false;
      const target = ref.split('?')[0].split('#')[0];
      const resolved = path.posix.normalize(path.posix.join('tests/fixtures/gamepad', target));
      return !files.has(prefix + resolved);
    });
    check(report, '手柄键帽测试页本地依赖完整', refs.length >= 2 && missingRefs.length === 0,
      `refs=${refs.join(', ')} missing=${missingRefs.join(', ')}`);
  }

  const installerAssets = [...files].filter(name =>
    name.startsWith(prefix + 'build/installer/assets/') && name.endsWith('.bmp'));
  check(report, '安装器 BMP 素材完整', installerAssets.length >= 14 &&
    installerAssets.every(name => zip.entries.get(name).size > 0), String(installerAssets.length));
  const installerSources = [...files].filter(name =>
    name.startsWith(prefix + 'build/installer/source/') && name.endsWith('.png'));
  check(report, '安装器美术源素材完整', installerSources.length >= 6, String(installerSources.length));

  checkMarkdownLinks(report, zip, prefix, files, dirs);

  let scanned = 0;
  for (const name of files) {
    scanned++;
    const rel = name.slice(prefix.length);
    const ext = path.extname(rel).toLowerCase();
    if (!TEXT_EXT.has(ext)) {
      // 二进制条目只检查当前用户目录字节，不解析用户名列表
      if (['.png', '.jpg', '.jpeg', '.gif', '.webp', '.ico', '.woff', '.woff2', '.ttf', '.otf', '.mp3', '.wav'].includes(ext)) continue;
      const buffer = zip.read(name);
      const result = scanBufferPaths(buffer);
      if (result.currentUser) {
        report.paths.currentUserHits.push({ file: rel });
        report.ok = false;
        report.errors.push(`真实构建机用户目录出现在 ${rel}`);
      }
      continue;
    }
    const buffer = zip.read(name);
    const result = scanBufferPaths(buffer);
    if (result.users.length) classifyUserNames(report, rel, result.users, null);
    if (result.currentUser && !report.paths.currentUserHits.some(item => item.file === rel)) {
      report.paths.currentUserHits.push({ file: rel });
      report.ok = false;
      report.errors.push(`真实构建机用户目录出现在 ${rel}`);
    }
  }
  report.stats.scannedEntries = scanned;
  Object.assign(report.stats, pathStats(report));
  check(report, '源码包不含当前真实用户目录', report.paths.currentUserHits.length === 0,
    report.paths.currentUserHits.slice(0, 5).map(item => item.file).join(', '));
  if (report.paths.unclassifiedHits.length) {
    decide(report, 'source_unclassified_user_path',
      '存在未归类的用户目录形式路径，请主 Agent 判断是否为第三方/夹具: ' +
      report.paths.unclassifiedHits.slice(0, 5).map(item => item.file).join(', '));
  }
  if (report.paths.placeholderHits.length) {
    report.stats.placeholderFiles = [...new Set(report.paths.placeholderHits.map(item => item.file))];
  }
  return report;
}

/* ---------------- 运行包审计 ---------------- */

function collectFilesWithRoot(root) {
  return walkFiles(root).map(full => ({
    full,
    rel: path.relative(root, full).replace(/\\/g, '/')
  }));
}

function auditRuntime(unpackedDir) {
  const report = createReport('runtime');
  const unpacked = path.resolve(String(unpackedDir));
  const resources = path.join(unpacked, 'resources');
  const asarPath = path.join(resources, 'app.asar');
  const unpackedRoot = path.join(resources, 'app.asar.unpacked');
  check(report, 'win-unpacked/resources/app.asar 存在', fs.existsSync(asarPath), asarPath);
  check(report, 'win-unpacked/resources/app.asar.unpacked 存在', fs.existsSync(unpackedRoot), unpackedRoot);
  check(report, 'win-unpacked/WWAxis.exe 存在', fs.existsSync(path.join(unpacked, 'WWAxis.exe')));
  if (!fs.existsSync(asarPath)) return report;

  const asar = require('@electron/asar');
  const entries = asar.listPackage(asarPath).map(item => {
    const value = String(item).replace(/\\/g, '/');
    return value.startsWith('/') ? value : '/' + value;
  });
  const entrySet = new Set(entries);
  report.stats.asarEntries = entries.length;
  ASAR_REQUIRED.forEach(entry => check(report, `app.asar 包含 ${entry}`, entrySet.has(entry)));
  PACKED_FORBIDDEN.forEach(prefix => {
    const hits = entries.filter(entry => entry === prefix.slice(0, -1) || entry.startsWith(prefix));
    check(report, `app.asar 不含 ${prefix}`, hits.length === 0, hits.slice(0, 5).join(', '));
  });
  const skills = entries.filter(entry => /^\/assets\/skills\/.*\.png$/i.test(entry));
  report.stats.skillPngs = skills.length;
  check(report, '技能图标数量 ≥ 700', skills.length >= 700, String(skills.length));

  const pkg = JSON.parse(asar.extractFile(asarPath, 'package.json').toString('utf8'));
  report.stats.version = pkg.version;
  check(report, '运行包版本为 1.1.0', pkg.version === '1.1.0', String(pkg.version));
  check(report, '应用入口保持 desktop/main.js', pkg.main === 'desktop/main.js', String(pkg.main));
  const origin = pkg.wwaxisCloudOrigin;
  let approvedHash = null;
  try {
    const protocol = fs.readFileSync(path.join(ROOT, 'desktop', 'cloud-share', 'protocol.js'), 'utf8');
    approvedHash = protocol.match(/hash === '([0-9a-f]{64})'/)?.[1] || null;
  } catch { /* 交由下方检查报告 */ }
  const originHash = typeof origin === 'string' ? sha256(Buffer.from(origin, 'utf8')) : '';
  check(report, '正式云分享地址已注入并通过核准哈希', Boolean(approvedHash) && originHash === approvedHash);
  report.stats.cloudOriginInjected = Boolean(approvedHash) && originHash === approvedHash;

  const appUpdate = path.join(resources, 'app-update.yml');
  if (fs.existsSync(appUpdate)) {
    const text = fs.readFileSync(appUpdate, 'utf8');
    check(report, 'app-update.yml 指向官方 GitHub 仓库',
      /provider:\s*github/.test(text) && /owner:\s*QGPHST/.test(text) && /repo:\s*wuthering-waves-axis/.test(text));
    check(report, 'app-update.yml 缓存目录合法', /updaterCacheDirName:\s*[A-Za-z0-9][A-Za-z0-9._-]{0,80}/.test(text));
  } else {
    check(report, 'app-update.yml 存在', false);
  }

  const extra = [
    'gamepad/SDL3.dll', 'examples/1.1.0/01-basic-rotation.wwaxis',
    'examples/1.1.0/02-startup-loop.wwaxis', 'examples/1.1.0/03-multiform.wwaxis',
    'examples/1.1.0/04-concert.wwaxis', 'examples/1.1.0/05-hold-combo.wwaxis',
    'examples/1.1.0/README.md', 'examples/1.1.0/SOURCES.md', 'examples/1.1.0/manifest.json',
    'LICENSE', 'NOTICE', 'THIRD_PARTY_NOTICES.md'
  ];
  extra.forEach(rel => check(report, `resources 包含 ${rel}`,
    fs.existsSync(path.join(resources, ...rel.split('/')))));
  const gamepadDir = path.join(resources, 'gamepad');
  check(report, 'gamepad 许可文件存在',
    fs.existsSync(gamepadDir) && fs.readdirSync(gamepadDir).some(name => /LICENSE/i.test(name)));

  const unpackedFiles = fs.existsSync(unpackedRoot) ? collectFilesWithRoot(unpackedRoot).map(item => item.rel) : [];
  report.stats.unpackedFiles = unpackedFiles.length;
  const requiredNative = [
    'node_modules/@koromix/koffi-win32-x64/win32_x64/koffi.node',
    'node_modules/@koromix/koffi-win32-x64/package.json'
  ];
  requiredNative.forEach(rel => check(report, `解包区包含 ${rel}`, unpackedFiles.includes(rel)));
  const uiohookIsolated = unpackedFiles.includes('node_modules/uiohook-napi/build/Release/uiohook_isolated.node');
  const uiohookLegacy = unpackedFiles.includes('node_modules/uiohook-napi/build/Release/uiohook_napi.node') ||
    unpackedFiles.some(rel => rel.startsWith('node_modules/uiohook-napi/prebuilds/'));
  check(report, '解包区保留隔离构建 uiohook 原生模块（build/Release/uiohook_isolated.node）', uiohookIsolated,
    `isolated=${uiohookIsolated}`);
  check(report, '解包区不含旧 uiohook 预编译/旧二进制', !uiohookLegacy);
  check(report, '解包区保留 uiohook 模块元数据', unpackedFiles.includes('node_modules/uiohook-napi/package.json'));
  check(report, '解包区保留 uiohook 加载入口', unpackedFiles.includes('node_modules/uiohook-napi/index.js'));
  let uiohookPkg = null;
  try {
    uiohookPkg = JSON.parse(fs.readFileSync(path.join(unpackedRoot, 'node_modules', 'uiohook-napi', 'package.json'), 'utf8'));
  } catch { uiohookPkg = null; }
  check(report, '解包区 uiohook 为隔离构建版本（*-wwaxis.*）',
    !!uiohookPkg && /-wwaxis\./.test(String(uiohookPkg.version || '')), uiohookPkg && uiohookPkg.version);
  report.stats.uiohookBinary = uiohookIsolated ? 'build/Release/uiohook_isolated.node' : '';
  report.stats.koffiBinary = 'win32_x64/koffi.node';

  const intermediates = unpackedFiles.filter(rel =>
    INTERMEDIATE_RE.test(rel) || /(^|\/)build\/Release\/obj\//.test(rel) || /(^|\/)binding\.sln$/.test(rel));
  report.stats.intermediateFiles = intermediates.length;
  check(report, '解包区不含原生编译中间文件', intermediates.length === 0,
    intermediates.slice(0, 10).join(', '));

  const files = collectFilesWithRoot(unpacked);
  for (const item of files) {
    scanFileForPaths(report, item.full, item.rel, { thirdPartyModule: isThirdPartyModule(item.rel) });
  }
  report.stats.scannedFiles = files.length;
  Object.assign(report.stats, pathStats(report));
  check(report, '运行包不含当前真实用户目录', report.paths.currentUserHits.length === 0,
    report.paths.currentUserHits.slice(0, 5).map(item => item.file).join(', '));
  if (report.paths.thirdPartyHits.length) {
    const modules = [...new Set(report.paths.thirdPartyHits.map(item => item.module))];
    warn(report, 'third_party_build_path',
      '第三方预编译原生模块含其上游构建路径（非当前用户目录）: ' + modules.join(', '));
  }
  if (report.paths.unclassifiedHits.length) {
    decide(report, 'runtime_unclassified_user_path',
      '存在未归类的用户目录形式路径: ' +
      report.paths.unclassifiedHits.slice(0, 5).map(item => item.file).join(', '));
  }
  return report;
}

/* ---------------- 安装包 / 便携包一致性 ---------------- */

function find7za() {
  const direct = [
    path.join(ROOT, 'node_modules', '7zip-bin', 'win', 'x64', '7za.exe'),
    path.join(ROOT, 'node_modules', 'app-builder-bin', 'win', 'x64', '7za.exe')
  ].filter(name => fs.existsSync(name));
  if (direct.length) return direct[0];
  const cacheRoot = process.env.LOCALAPPDATA && path.join(process.env.LOCALAPPDATA, 'electron-builder', 'Cache');
  if (cacheRoot && fs.existsSync(cacheRoot)) {
    for (const entry of fs.readdirSync(cacheRoot, { withFileTypes: true })) {
      if (!entry.isDirectory() || !/^7zip/.test(entry.name)) continue;
      const base = path.join(cacheRoot, entry.name);
      for (const sub of fs.readdirSync(base, { withFileTypes: true })) {
        if (!sub.isDirectory()) continue;
        const candidate = path.join(base, sub.name, 'bin', '7za.exe');
        if (fs.existsSync(candidate)) return candidate;
      }
    }
  }
  return null;
}

function extractResources(seven, archive, outDir) {
  fs.rmSync(outDir, { recursive: true, force: true });
  fs.mkdirSync(outDir, { recursive: true });
  execFileSync(seven, ['x', '-y', `-o${outDir}`, archive, 'resources'], {
    stdio: ['ignore', 'pipe', 'pipe'],
    maxBuffer: 64 * 1024 * 1024
  });
}

function hashTree(root) {
  const map = new Map();
  if (!fs.existsSync(root)) return map;
  for (const item of collectFilesWithRoot(root)) {
    map.set(item.rel, sha256(fs.readFileSync(item.full)));
  }
  return map;
}

function auditConsistency(setupPath, portablePath, unpackedDir) {
  const report = createReport('consistency');
  report.stats.coverage = 'resources-only';
  warn(report, 'partial-payload-coverage', '仅 resources 和 ASAR 一致性；不是完整运行载荷证明');
  const seven = find7za();
  check(report, '找到 7za 解包工具', Boolean(seven), seven || '未找到');
  if (!seven) return report;
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'wwaxis-consistency-'));
  try {
    const setupDir = path.join(tempRoot, 'setup');
    const portableDir = path.join(tempRoot, 'portable');
    extractResources(seven, path.resolve(setupPath), setupDir);
    extractResources(seven, path.resolve(portablePath), portableDir);
    const setupResources = path.join(setupDir, 'resources');
    const portableResources = path.join(portableDir, 'resources');
    const setupMap = hashTree(setupResources);
    const portableMap = hashTree(portableResources);
    report.stats.setupFiles = setupMap.size;
    report.stats.portableFiles = portableMap.size;
    const missing = [...setupMap.keys()].filter(key => !portableMap.has(key));
    const extra = [...portableMap.keys()].filter(key => !setupMap.has(key));
    const mismatch = [...setupMap.keys()].filter(key => portableMap.has(key) && portableMap.get(key) !== setupMap.get(key));
    check(report, '安装包与便携包 resources 文件清单一致',
      missing.length === 0 && extra.length === 0,
      `便携包缺少 ${missing.slice(0, 5).join(', ')}；多出 ${extra.slice(0, 5).join(', ')}`);
    check(report, '安装包与便携包 resources 内容一致', mismatch.length === 0,
      mismatch.slice(0, 5).join(', '));
    const unpackedAsar = path.join(unpackedDir, 'resources', 'app.asar');
    if (fs.existsSync(unpackedAsar)) {
      const expected = sha256(fs.readFileSync(unpackedAsar));
      check(report, '安装包内 app.asar 与 win-unpacked 一致', setupMap.get('app.asar') === expected);
      check(report, '便携包内 app.asar 与 win-unpacked 一致', portableMap.get('app.asar') === expected);
      report.stats.appAsarSha256 = expected;
    } else {
      check(report, 'win-unpacked/resources/app.asar 存在', false, unpackedAsar);
    }
  } finally {
    fs.rmSync(tempRoot, { recursive: true, force: true });
  }
  return report;
}

/* ---------------- CLI ---------------- */

function parseArgs(argv) {
  const mode = argv[0];
  const options = {};
  for (let i = 1; i < argv.length; i++) {
    const arg = argv[i];
    if (!arg.startsWith('--')) continue;
    const key = arg.slice(2);
    const value = argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[++i] : 'true';
    options[key] = value;
  }
  return { mode, options };
}

function mergeReports(reports) {
  const merged = createReport('all');
  merged.ok = reports.every(item => item.ok);
  for (const item of reports) {
    merged.errors.push(...item.errors.map(message => `[${item.scope}] ${message}`));
    merged.warnings.push(...item.warnings.map(entry => ({ ...entry, scope: item.scope })));
    merged.decisions.push(...item.decisions.map(entry => ({ ...entry, scope: item.scope })));
    merged.checks.push(...item.checks.map(entry => ({ ...entry, scope: item.scope })));
    merged.stats[item.scope] = item.stats;
    merged.paths.currentUserHits.push(...item.paths.currentUserHits.map(hit => ({ ...hit, scope: item.scope })));
    merged.paths.thirdPartyHits.push(...item.paths.thirdPartyHits.map(hit => ({ ...hit, scope: item.scope })));
    merged.paths.placeholderHits.push(...item.paths.placeholderHits.map(hit => ({ ...hit, scope: item.scope })));
    merged.paths.unclassifiedHits.push(...item.paths.unclassifiedHits.map(hit => ({ ...hit, scope: item.scope })));
  }
  return merged;
}

function printReport(report) {
  for (const item of report.checks) {
    if (!item.ok) console.error(`✗ ${item.name}${item.detail ? ': ' + item.detail : ''}`);
  }
  for (const item of report.warnings) console.warn(`! [${item.code}] ${item.message}`);
  for (const item of report.decisions) console.warn(`? [${item.code}] ${item.message}`);
  console.log(`${report.scope} audit: ${report.ok ? 'PASS' : 'FAIL'} · checks=${report.checks.length} · errors=${report.errors.length} · warnings=${report.warnings.length}`);
  console.log('stats=' + JSON.stringify(report.stats));
}

function main() {
  if (process.argv[2] === 'payload') {
    // The full-tree synthetic verifier fails closed; do not fall back to
    // resources extraction or execute any contained artifact.
    process.exitCode = require('./audit-payload.cjs').runCli(process.argv.slice(3));
    return;
  }
  const { mode, options } = parseArgs(process.argv.slice(2));
  const reports = [];
  const need = key => {
    if (!options[key]) throw new Error('缺少 --' + key);
    return path.resolve(options[key]);
  };
  if (mode === 'source' || mode === 'all') reports.push(auditSource(need('zip')));
  if (mode === 'runtime' || mode === 'all') reports.push(auditRuntime(need('unpacked')));
  if (mode === 'consistency' || mode === 'all') {
    reports.push(auditConsistency(need('setup'), need('portable'), need('unpacked')));
  }
  if (!reports.length) {
    console.error('用法: node tools/audit-release-artifacts.mjs <source|runtime|consistency|all> [--zip ...] [--unpacked ...] [--setup ...] [--portable ...] [--json out.json]');
    process.exit(2);
  }
  const report = reports.length === 1 ? reports[0] : mergeReports(reports);
  if (reports.length > 1) {
    reports.forEach(printReport);
    console.log('---');
    console.log(`all audit: ${report.ok ? 'PASS' : 'FAIL'} · errors=${report.errors.length} · warnings=${report.warnings.length}`);
  } else {
    printReport(report);
  }
  if (options.json) {
    const out = path.resolve(options.json);
    fs.mkdirSync(path.dirname(out), { recursive: true });
    fs.writeFileSync(out, JSON.stringify(report, null, 2) + '\n', 'utf8');
    console.log('json: ' + out);
  }
  process.exit(report.ok ? 0 : 1);
}

main();
