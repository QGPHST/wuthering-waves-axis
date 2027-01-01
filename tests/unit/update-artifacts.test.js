#!/usr/bin/env node
/* ============================================================
 * U6 · GitHub Releases 自动更新产物校验器 / 候选发布工作流单测
 *
 * 全部使用 os.tmpdir() 下的合成夹具与临时目录：
 * 不读取、不修改真实用户存档、dist 产物、Release 或凭据。
 * 运行: node tests/unit/update-artifacts.test.js
 * ============================================================ */

'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const zlib = require('node:zlib');
const { execFileSync, spawnSync } = require('node:child_process');
const { pathToFileURL } = require('node:url');

const ROOT = path.resolve(__dirname, '..', '..');
const TOOL = path.join(ROOT, 'tools', 'verify-update-artifacts.mjs');
// 审核稿基线随源码包发行，避免测试依赖内部 docs 目录。
const CANDIDATE = path.join(ROOT, 'tests', 'fixtures', 'release', 'release.candidate.yml');

const Asar = require('@electron/asar');
const yaml = require('js-yaml');

/* ---------- 迷你断言 ---------- */

let pass = 0;
let fail = 0;
const failures = [];

function check(name, cond, detail) {
  if (cond) {
    pass += 1;
    console.log('  \u2713 ' + name);
  } else {
    fail += 1;
    failures.push(name);
    console.log('  \u2717 ' + name + (detail ? ' \u2192 ' + detail : ''));
  }
}

function eq(name, actual, expected) {
  const same = Object.is(actual, expected) ||
    JSON.stringify(actual) === JSON.stringify(expected);
  check(name, same, '期望 ' + JSON.stringify(expected) + '，实际 ' + JSON.stringify(actual));
}

function section(title) {
  console.log('\n' + title);
}

/* ---------- 合成夹具（全部在临时目录） ---------- */

const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'wwaxis-update-artifacts-test-'));
let fixtureSeq = 0;
let asarGood = '';
let asarNoUpdater = '';
let asarNoRuntime = '';
let Verify = null;

function sha512Base64(buffer) {
  return crypto.createHash('sha512').update(buffer).digest('base64');
}

function sha256Hex(buffer) {
  return crypto.createHash('sha256').update(buffer).digest('hex');
}

function fakeSha512(seed) {
  return crypto.createHash('sha512').update(String(seed)).digest('base64');
}

function blockmapDoc(buffer, chunkSize) {
  const size = chunkSize || 1024;
  const checksums = [];
  const sizes = [];
  for (let offset = 0; offset < buffer.length; offset += size) {
    const chunk = buffer.subarray(offset, Math.min(offset + size, buffer.length));
    checksums.push(crypto.createHash('sha256').update(chunk).digest().subarray(0, 18).toString('base64'));
    sizes.push(chunk.length);
  }
  return {
    version: '2',
    files: [{ name: 'file', offset: 0, checksums, sizes }]
  };
}

function defaultAppUpdateYaml(overrides = {}) {
  const doc = Object.assign({
    owner: 'QGPHST',
    repo: 'wuthering-waves-axis',
    provider: 'github',
    updaterCacheDirName: 'wuthering-waves-axis-updater'
  }, overrides);
  return Object.keys(doc).map(key => `${key}: ${doc[key]}`).join('\n') + '\n';
}

async function buildSharedAsar() {
  const base = fs.mkdtempSync(path.join(tmpRoot, 'asar-src-'));
  const make = async (name, modules) => {
    const src = path.join(base, name);
    fs.mkdirSync(path.join(src, 'node_modules'), { recursive: true });
    fs.writeFileSync(path.join(src, 'package.json'), JSON.stringify({ name: 'wwaxis-synthetic-runtime', version: '0.0.0' }), 'utf8');
    modules.forEach(mod => {
      const dir = path.join(src, 'node_modules', mod);
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ name: mod, version: '0.0.0' }), 'utf8');
    });
    for (const file of ['desktop/update/signature.js', 'desktop/auto-update.js',
      'desktop/update/engine.js', 'desktop/recording-helper-transport.js']) {
      fs.mkdirSync(path.dirname(path.join(src, file)), { recursive: true });
      fs.copyFileSync(path.join(ROOT, file), path.join(src, file));
    }
    const dest = path.join(tmpRoot, `${name}.asar`);
    await Asar.createPackage(src, dest);
    return dest;
  };
  asarGood = await make('good', ['electron-updater', 'builder-util-runtime']);
  asarNoUpdater = await make('no-updater', ['builder-util-runtime']);
  asarNoRuntime = await make('no-runtime', ['electron-updater']);
}

function defaultLatestText(fx) {
  const setupName = `WWAxis-${fx.version}-setup.exe`;
  return [
    `version: ${fx.version}`,
    'files:',
    `  - url: ${setupName}`,
    `    sha512: ${fx.setupSha512}`,
    `    size: ${fx.setup.length}`,
    `path: ${setupName}`,
    `sha512: ${fx.setupSha512}`,
    "releaseDate: '2026-12-26T00:00:00.000Z'"
  ].join('\n') + '\n';
}

async function buildFixture(options = {}) {
  const version = options.version || '1.1.0';
  const dir = fs.mkdtempSync(path.join(tmpRoot, `dist-${++fixtureSeq}-`));
  const setup = Buffer.from(options.setupText || ('MZ synthetic installer ' + version + ' ' + 'A'.repeat(2600)));
  const portable = Buffer.from(options.portableText || ('MZ synthetic portable ' + version + ' ' + 'P'.repeat(300)));
  const source = options.sourceBytes ||
    Buffer.concat([Buffer.from([0x50, 0x4b, 0x03, 0x04]), Buffer.from('synthetic source archive ' + version)]);
  const setupName = `WWAxis-${version}-setup.exe`;
  const blockmapName = `${setupName}.blockmap`;
  const portableName = `WWAxis-${version}-portable.exe`;
  const sourceName = `WWAxis-${version}-source.zip`;
  const fx = {
    dir,
    version,
    setupName,
    blockmapName,
    portableName,
    sourceName,
    setup,
    portable,
    source,
    setupSha512: sha512Base64(setup),
    latestPath: path.join(dir, 'latest.yml'),
    blockmapPath: path.join(dir, blockmapName),
    notesPath: path.join(dir, 'release-notes.md'),
    unpackedDir: path.join(dir, 'win-unpacked')
  };
  fs.writeFileSync(path.join(dir, setupName), setup);
  fs.writeFileSync(path.join(dir, portableName), portable);
  fs.writeFileSync(path.join(dir, sourceName), source);
  fs.writeFileSync(path.join(dir, blockmapName), zlib.gzipSync(JSON.stringify(blockmapDoc(setup, 1024))));
  fs.writeFileSync(fx.latestPath, defaultLatestText(fx), 'utf8');
  fs.writeFileSync(fx.notesPath, `# WWAxis ${version} 合成发布说明\n\n- 仅用于离线校验器测试的合成文本。\n`, 'utf8');
  if (options.unpacked !== false) {
    const resources = path.join(fx.unpackedDir, 'resources');
    fs.mkdirSync(resources, { recursive: true });
    fs.writeFileSync(path.join(resources, 'app-update.yml'), defaultAppUpdateYaml(), 'utf8');
    fs.copyFileSync(asarGood, path.join(resources, 'app.asar'));
  }
  fx.setLatest = text => fs.writeFileSync(fx.latestPath, text, 'utf8');
  fx.setBlockmap = value => {
    const buf = Buffer.isBuffer(value) ? value : zlib.gzipSync(JSON.stringify(value));
    fs.writeFileSync(fx.blockmapPath, buf);
  };
  fx.setAppUpdate = text => {
    fs.writeFileSync(path.join(fx.unpackedDir, 'resources', 'app-update.yml'), text, 'utf8');
  };
  fx.setAppAsar = sourcePath => {
    fs.copyFileSync(sourcePath, path.join(fx.unpackedDir, 'resources', 'app.asar'));
  };
  return fx;
}

function latestTextFor(fx, o = {}) {
  const setupName = `WWAxis-${fx.version}-setup.exe`;
  const url = o.url === undefined ? setupName : o.url;
  const pathValue = o.path === undefined ? setupName : o.path;
  const sha512 = o.sha512 === undefined ? fx.setupSha512 : o.sha512;
  const topSha512 = o.topSha512 === undefined ? sha512 : o.topSha512;
  const size = o.size === undefined ? fx.setup.length : o.size;
  const date = o.releaseDate === undefined ? "'2026-12-26T00:00:00.000Z'" : o.releaseDate;
  const versionLine = o.version === undefined ? fx.version : o.version;
  return [
    `version: ${versionLine}`,
    'files:',
    `  - url: ${JSON.stringify(url)}`,
    `    sha512: ${JSON.stringify(sha512)}`,
    o.fileExtra || null,
    `    size: ${size}`,
    o.omitPath ? null : `path: ${JSON.stringify(pathValue)}`,
    o.omitTopSha512 ? null : `sha512: ${JSON.stringify(topSha512)}`,
    o.omitDate ? null : `releaseDate: ${date}`,
    o.appendTop || null
  ].filter(line => line !== null).join('\n') + '\n';
}

function hasCode(result, code) {
  return Array.isArray(result.errors) && result.errors.some(item => item.code === code);
}

async function artifactCase(title, mutate, codes, options = {}) {
  const fx = await buildFixture(options.fixture || {});
  if (mutate) await mutate(fx);
  const verifyOptions = Object.assign({ distDir: fx.dir, version: fx.version }, options.verify ? options.verify(fx) : {});
  const result = await Verify.verifyArtifacts(verifyOptions);
  const wanted = Array.isArray(codes) ? codes : [codes];
  const missing = wanted.filter(code => !hasCode(result, code));
  const passed = wanted.length === 0 ? result.ok === true : (result.ok === false && missing.length === 0);
  check(title, passed,
    '错误码缺失 ' + JSON.stringify(missing) + '，实际 ' + JSON.stringify(result.errors.map(item => item.code)));
  return { fx, result };
}

function runCli(args, options = {}) {
  return spawnSync(process.execPath, [TOOL].concat(args), {
    encoding: 'utf8',
    cwd: ROOT,
    env: Object.assign({}, process.env, options.env || {}),
    timeout: 90000
  });
}

function runRefCli(repoDir, env, extraArgs = []) {
  const outFile = path.join(tmpRoot, `gh-output-${++fixtureSeq}.txt`);
  const result = runCli(['ref', '--root', repoDir, '--output', outFile].concat(extraArgs), { env });
  const output = fs.existsSync(outFile) ? fs.readFileSync(outFile, 'utf8') : '';
  const kv = {};
  output.split(/\r?\n/).forEach(line => {
    const idx = line.indexOf('=');
    if (idx > 0) kv[line.slice(0, idx)] = line.slice(idx + 1);
  });
  return { status: result.status, stdout: result.stdout || '', stderr: result.stderr || '', output, kv };
}

function git(cwd, args) {
  return execFileSync('git', ['-C', cwd].concat(args), {
    encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe']
  }).trim();
}

function initSyntheticRepo(pkgVersion, tagName, notesText) {
  const repo = fs.mkdtempSync(path.join(tmpRoot, 'git-repo-'));
  fs.mkdirSync(path.join(repo, '.github', 'release-notes'), { recursive: true });
  fs.writeFileSync(path.join(repo, 'package.json'), JSON.stringify({ name: 'wwaxis-synthetic', version: pkgVersion }), 'utf8');
  fs.writeFileSync(path.join(repo, 'package-lock.json'), JSON.stringify({
    name: 'wwaxis-synthetic',
    version: pkgVersion,
    lockfileVersion: 3,
    packages: { '': { name: 'wwaxis-synthetic', version: pkgVersion } }
  }, null, 2), 'utf8');
  if (notesText !== null) {
    fs.writeFileSync(path.join(repo, '.github', 'release-notes', `${pkgVersion}.md`), notesText, 'utf8');
  }
  git(repo, ['init', '-q']);
  git(repo, ['config', 'user.name', 'WWAxis Synthetic Test']);
  git(repo, ['config', 'user.email', 'synthetic-test@example.invalid']);
  git(repo, ['config', 'commit.gpgsign', 'false']);
  git(repo, ['add', '-A']);
  git(repo, ['commit', '-q', '-m', 'synthetic fixture commit']);
  git(repo, ['tag', tagName]);
  const head = git(repo, ['rev-parse', 'HEAD']);
  return { repo, head };
}

/* ---------- 主流程 ---------- */

async function main() {
  const mod = await import(pathToFileURL(TOOL).href);
  Verify = mod;

  await buildSharedAsar();

  /* ============================================================
   * 1. 正常路径与版本变量
   * ============================================================ */

  section('1. 正常路径与版本变量');

  {
    const fx = await buildFixture({ version: '1.1.0' });
    const summaryPath = path.join(tmpRoot, 'summary-1.md');
    const result = await Verify.verifyArtifacts({
      distDir: fx.dir,
      version: '1.1.0',
      tag: 'v1.1.0',
      commit: 'a'.repeat(40),
      unpackedDir: fx.unpackedDir,
      summaryPath
    });
    check('1.1.0 完整合成产物（含 unpacked）全部通过', result.ok === true && result.errors.length === 0,
      JSON.stringify(result.errors));
    eq('报告版本/标签/仓库', [result.version, result.tag, result.repository],
      ['1.1.0', 'v1.1.0', 'QGPHST/wuthering-waves-axis']);
    eq('latest 信息与安装包一致', result.latest && [result.latest.version, result.latest.path, result.latest.size],
      ['1.1.0', 'WWAxis-1.1.0-setup.exe', fx.setup.length]);
    eq('latest sha512 等于安装包 SHA-512', result.latest && result.latest.sha512, fx.setupSha512);
    check('blockmap 块数与覆盖大小正确',
      result.blockmap && result.blockmap.blockCount === 3 && result.blockmap.size === fx.setup.length,
      JSON.stringify(result.blockmap));
    eq('runtime 检查两个更新模块', result.runtime && result.runtime.modules,
      { 'electron-updater': true, 'builder-util-runtime': true });

    const names = result.artifacts.map(item => item.name);
    ['WWAxis-1.1.0-setup.exe', 'WWAxis-1.1.0-setup.exe.blockmap',
      'WWAxis-1.1.0-portable.exe', 'WWAxis-1.1.0-source.zip', 'latest.yml', 'release-notes.md']
      .forEach(name => check('SHA-256 对照表包含 ' + name, names.includes(name)));
    const setupItem = result.artifacts.find(item => item.role === 'setup');
    eq('setup SHA-256 与实际字节一致', setupItem && setupItem.sha256, sha256Hex(fx.setup));
    const portableItem = result.artifacts.find(item => item.role === 'portable');
    eq('portable SHA-256 与实际字节一致', portableItem && portableItem.sha256, sha256Hex(fx.portable));
    const sourceItem = result.artifacts.find(item => item.role === 'source');
    eq('source SHA-256 与实际字节一致', sourceItem && sourceItem.sha256, sha256Hex(fx.source));

    check('summary 文件写入摘要', fs.existsSync(summaryPath));
    const summary = fs.existsSync(summaryPath) ? fs.readFileSync(summaryPath, 'utf8') : '';
    check('summary 含 SHA-256 对照表与 latest 结论',
      summary.includes('WWAxis-1.1.0-setup.exe') && summary.includes(sha256Hex(fx.setup)) &&
      summary.includes('latest.yml → version `1.1.0`') && summary.includes('全部通过'));
  }

  {
    const fx = await buildFixture({ version: '1.1.1' });
    const result = await Verify.verifyArtifacts({ distDir: fx.dir, version: '1.1.1' });
    check('1.1.1 变量夹具自动通过（默认 tag=v1.1.1）',
      result.ok === true && result.tag === 'v1.1.1' && result.version === '1.1.1',
      JSON.stringify(result.errors));
  }

  await artifactCase('旧版本 latest.yml（1.1.0）用于 1.1.1 目录时失败',
    async fx => {
      const old = await buildFixture({ version: '1.1.0' });
      fx.setLatest(fs.readFileSync(old.latestPath, 'utf8'));
    },
    ['latest_version_mismatch', 'latest_wrong_file', 'latest_path_mismatch'],
    { fixture: { version: '1.1.1' } });

  await artifactCase('未提供 --unpacked 时不要求 win-unpacked 存在',
    fx => { fs.rmSync(fx.unpackedDir, { recursive: true, force: true }); },
    [], { fixture: { unpacked: false } }).then(({ result }) => {
      check('无 unpacked 目录时整体仍通过', result.ok === true && result.runtime === null);
    });

  /* ============================================================
   * 2. 文件缺失 / 空 / 类型错误
   * ============================================================ */

  section('2. 文件缺失、空文件与参数错误');

  await artifactCase('缺少安装包 → missing_setup',
    fx => fs.rmSync(path.join(fx.dir, fx.setupName)), 'missing_setup');
  await artifactCase('安装包为空 → empty_setup',
    fx => fs.writeFileSync(path.join(fx.dir, fx.setupName), ''), 'empty_setup');
  await artifactCase('安装包位置是目录 → missing_setup',
    fx => {
      const p = path.join(fx.dir, fx.setupName);
      fs.rmSync(p);
      fs.mkdirSync(p);
    }, 'missing_setup');
  await artifactCase('缺少便携版 → missing_portable',
    fx => fs.rmSync(path.join(fx.dir, fx.portableName)), 'missing_portable');
  await artifactCase('便携版为空 → empty_portable',
    fx => fs.writeFileSync(path.join(fx.dir, fx.portableName), ''), 'empty_portable');
  await artifactCase('缺少源码包 → missing_source',
    fx => fs.rmSync(path.join(fx.dir, fx.sourceName)), 'missing_source');
  await artifactCase('源码包为空 → empty_source',
    fx => fs.writeFileSync(path.join(fx.dir, fx.sourceName), ''), 'empty_source');
  await artifactCase('源码包不是 ZIP → source_not_zip',
    fx => fs.writeFileSync(path.join(fx.dir, fx.sourceName), 'not a zip file'), 'source_not_zip');
  await artifactCase('缺少 latest.yml → missing_latest',
    fx => fs.rmSync(fx.latestPath), 'missing_latest');
  await artifactCase('latest.yml 为空 → empty_latest',
    fx => fx.setLatest(''), 'empty_latest');
  await artifactCase('缺少 blockmap → missing_blockmap',
    fx => fs.rmSync(fx.blockmapPath), 'missing_blockmap');
  await artifactCase('blockmap 为空 → empty_blockmap',
    fx => fx.setBlockmap(Buffer.alloc(0)), 'empty_blockmap');
  await artifactCase('缺少发布说明 → missing_notes',
    fx => fs.rmSync(fx.notesPath), 'missing_notes');
  await artifactCase('发布说明只有空白 → notes_empty',
    fx => fs.writeFileSync(fx.notesPath, '  \n\t\r\n', 'utf8'), 'notes_empty');
  await artifactCase('发布说明与 notes-source 不一致 → notes_mismatch',
    async fx => {
      const other = path.join(tmpRoot, `other-notes-${++fixtureSeq}.md`);
      fs.writeFileSync(other, '不同的发布说明\n', 'utf8');
      fx.otherNotes = other;
    }, 'notes_mismatch', { verify: fx => ({ notesSource: fx.otherNotes }) });
  await artifactCase('notes-source 不存在 → notes_source_missing',
    null, 'notes_source_missing',
    { verify: () => ({ notesSource: path.join(tmpRoot, 'does-not-exist-notes.md') }) });
  await artifactCase('发布说明含 NUL 字节 → notes_invalid',
    fx => {
      const buf = fs.readFileSync(fx.notesPath);
      fs.writeFileSync(fx.notesPath, Buffer.concat([buf, Buffer.from([0])]));
    }, 'notes_invalid');

  {
    const fx = await buildFixture();
    const missingDist = await Verify.verifyArtifacts({ distDir: path.join(tmpRoot, 'no-such-dist'), version: '1.1.0' });
    check('产物目录不存在 → dist_missing', missingDist.ok === false && hasCode(missingDist, 'dist_missing'));
    for (const bad of ['', '1.1', 'v1.1.0', '01.1.0', '1.1.0-beta.1', '1.1.0.0']) {
      const r = await Verify.verifyArtifacts({ distDir: fx.dir, version: bad });
      check(`非严格稳定版本 ${JSON.stringify(bad)} → version_invalid`, r.ok === false && hasCode(r, 'version_invalid'),
        JSON.stringify(r.errors.map(item => item.code)));
    }
    const wrongTag = await Verify.verifyArtifacts({ distDir: fx.dir, version: '1.1.0', tag: 'v1.1.1' });
    check('标签与版本不一致 → tag_mismatch', wrongTag.ok === false && hasCode(wrongTag, 'tag_mismatch'));
    const wrongRepo = await Verify.verifyArtifacts({
      distDir: fx.dir, version: '1.1.0', repo: { owner: 'attacker', repo: 'fork' }
    });
    check('非官方仓库 → unexpected_repository', wrongRepo.ok === false && hasCode(wrongRepo, 'unexpected_repository'));
    const badCommit = await Verify.verifyArtifacts({ distDir: fx.dir, version: '1.1.0', commit: 'not-a-sha' });
    check('提交 SHA 非法 → commit_invalid', badCommit.ok === false && hasCode(badCommit, 'commit_invalid'));
  }

  /* ============================================================
   * 3. latest.yml 语义校验
   * ============================================================ */

  section('3. latest.yml 语义校验');

  await artifactCase('latest 版本不是期望版本 → latest_version_mismatch',
    fx => fx.setLatest(latestTextFor(fx, { version: '9.9.9', url: 'WWAxis-9.9.9-setup.exe', path: 'WWAxis-9.9.9-setup.exe' })),
    'latest_version_mismatch');
  await artifactCase('latest 版本带 v 前缀 → latest_version_mismatch',
    fx => fx.setLatest(latestTextFor(fx, { version: 'v1.1.0' })), 'latest_version_mismatch');
  await artifactCase('latest 指向便携版 → latest_portable_selected',
    fx => fx.setLatest(latestTextFor(fx, { url: fx.portableName, path: fx.portableName })),
    'latest_portable_selected');
  await artifactCase('latest 指向其它版本安装包 → latest_wrong_file',
    fx => fx.setLatest(latestTextFor(fx, { url: 'WWAxis-1.0.9-setup.exe', path: 'WWAxis-1.0.9-setup.exe' })),
    'latest_wrong_file');
  await artifactCase('latest path 与 files[0].url 不一致 → latest_path_mismatch',
    fx => fx.setLatest(latestTextFor(fx, { path: 'WWAxis-1.1.0-other.exe' })), 'latest_path_mismatch');
  await artifactCase('latest 缺少 path 兼容字段 → latest_path_mismatch',
    fx => fx.setLatest(latestTextFor(fx, { omitPath: true })), 'latest_path_mismatch');
  await artifactCase('latest 缺少顶层 sha512 → latest_sha512_invalid',
    fx => fx.setLatest(latestTextFor(fx, { omitTopSha512: true })), 'latest_sha512_invalid');
  await artifactCase('latest 缺少 releaseDate → latest_release_date_invalid',
    fx => fx.setLatest(latestTextFor(fx, { omitDate: true })), 'latest_release_date_invalid');
  await artifactCase('latest releaseDate 不可解析 → latest_release_date_invalid',
    fx => fx.setLatest(latestTextFor(fx, { releaseDate: "'not-a-date'" })), 'latest_release_date_invalid');
  await artifactCase('latest releaseDate 非字符串 → latest_release_date_invalid',
    fx => fx.setLatest(latestTextFor(fx, { releaseDate: '12345' })), 'latest_release_date_invalid');

  for (const badUrl of [
    '../WWAxis-1.1.0-setup.exe',
    '..\\WWAxis-1.1.0-setup.exe',
    '%2e%2e%2fWWAxis-1.1.0-setup.exe',
    'https://evil.example/WWAxis-1.1.0-setup.exe',
    '//evil.example/WWAxis-1.1.0-setup.exe',
    'C:\\temp\\WWAxis-1.1.0-setup.exe',
    'WWAxis-1.1.0-setup.exe?download=1',
    'WWAxis-1.1.0-setup.exe#frag'
  ]) {
    await artifactCase('latest 不安全路径 ' + JSON.stringify(badUrl) + ' → latest_file_url_invalid',
      fx => fx.setLatest(latestTextFor(fx, { url: badUrl, path: badUrl })), 'latest_file_url_invalid');
  }

  await artifactCase('latest files 同时列出安装包与便携版 → latest_files_count/latest_portable_selected',
    fx => {
      const setupName = fx.setupName;
      fx.setLatest([
        'version: 1.1.0',
        'files:',
        `  - url: ${setupName}`,
        `    sha512: ${fx.setupSha512}`,
        `    size: ${fx.setup.length}`,
        `  - url: ${fx.portableName}`,
        `    sha512: ${fakeSha512('portable')}`,
        `    size: ${fx.portable.length}`,
        `path: ${setupName}`,
        `sha512: ${fx.setupSha512}`,
        "releaseDate: '2026-12-26T00:00:00.000Z'"
      ].join('\n') + '\n');
    }, ['latest_files_count', 'latest_portable_selected']);
  await artifactCase('latest files 为空数组 → latest_files_count',
    fx => fx.setLatest([
      'version: 1.1.0', 'files: []', `path: ${fx.setupName}`, `sha512: ${fx.setupSha512}`,
      "releaseDate: '2026-12-26T00:00:00.000Z'"
    ].join('\n') + '\n'), 'latest_files_count');
  await artifactCase('latest files 单条但缺少 size → latest_size_invalid',
    fx => fx.setLatest(latestTextFor(fx, { size: 0 })), 'latest_size_invalid');
  await artifactCase('latest size 为字符串 → latest_size_invalid',
    fx => fx.setLatest(latestTextFor(fx, { size: `"${fx.setup.length}"` })), 'latest_size_invalid');
  await artifactCase('latest size 与安装包不一致 → latest_size_mismatch',
    fx => fx.setLatest(latestTextFor(fx, { size: fx.setup.length + 1 })), 'latest_size_mismatch');
  await artifactCase('latest sha512 格式错误 → latest_sha512_invalid',
    fx => fx.setLatest(latestTextFor(fx, { sha512: 'abc', topSha512: 'abc' })), 'latest_sha512_invalid');
  await artifactCase('latest sha512 非法字符 → latest_sha512_invalid',
    fx => fx.setLatest(latestTextFor(fx, { sha512: '!'.repeat(86) + '==', topSha512: '!'.repeat(86) + '==' })),
    'latest_sha512_invalid');
  await artifactCase('latest files[0].sha512 与实际安装包不符 → latest_sha512_mismatch',
    fx => fx.setLatest(latestTextFor(fx, { sha512: fakeSha512('wrong'), topSha512: fakeSha512('wrong') })),
    'latest_sha512_mismatch');
  await artifactCase('latest 顶层 sha512 与 files[0].sha512 不一致 → latest_sha512_mismatch',
    fx => fx.setLatest(latestTextFor(fx, { topSha512: fakeSha512('top-only') })), 'latest_sha512_mismatch');
  await artifactCase('latest files[0] 含未知字段 → latest_file_unknown_field',
    fx => fx.setLatest(latestTextFor(fx, { fileExtra: '    blockMapSize: 1234' })), 'latest_file_unknown_field');
  await artifactCase('latest 顶层含未知字段（外部 url）→ latest_unknown_field',
    fx => fx.setLatest(latestTextFor(fx, { appendTop: 'url: https://evil.example/installer.exe' })),
    'latest_unknown_field');
  await artifactCase('latest 顶层含未知字段（tag）→ latest_unknown_field',
    fx => fx.setLatest(latestTextFor(fx, { appendTop: 'tag: v1.1.0' })), 'latest_unknown_field');
  await artifactCase('latest 可选字段类型合法时通过（releaseName/releaseNotes）',
    async fx => fx.setLatest(latestTextFor(fx, {
      appendTop: "releaseName: 'WWAxis 1.1.0'\nreleaseNotes: '合成说明'"
    })), [], {}).then(({ result }) => {
      check('含合法可选字段的 latest 通过', result.ok === true, JSON.stringify(result.errors));
    });
  await artifactCase('latest YAML 语法错误 → latest_yaml_invalid',
    fx => fx.setLatest('version: [unclosed\nfiles: {'), 'latest_yaml_invalid');
  await artifactCase('latest YAML 重复键 → latest_yaml_invalid',
    fx => fx.setLatest(`version: 1.1.0\nversion: 1.1.0\n${defaultLatestText(fx).split('\n').slice(1).join('\n')}`),
    'latest_yaml_invalid');
  await artifactCase('latest YAML 恶意标签 → latest_yaml_invalid',
    fx => fx.setLatest(`version: !!js/function "function () { return 1 }"\n${defaultLatestText(fx).split('\n').slice(1).join('\n')}`),
    'latest_yaml_invalid');
  await artifactCase('latest 顶层不是映射 → latest_not_object',
    fx => fx.setLatest('- a\n- b\n'), 'latest_not_object');
  await artifactCase('latest 文件超过 64 KB → latest_too_large',
    fx => fx.setLatest(defaultLatestText(fx) + '# ' + 'x'.repeat(70 * 1024) + '\n'), 'latest_too_large');

  /* ============================================================
   * 4. blockmap 校验
   * ============================================================ */

  section('4. blockmap 校验');

  await artifactCase('blockmap 非 gzip → blockmap_invalid_gzip',
    fx => fx.setBlockmap(Buffer.from('plain text not gzip')), 'blockmap_invalid_gzip');
  await artifactCase('blockmap gzip 截断 → blockmap_invalid_gzip',
    fx => {
      const gz = zlib.gzipSync(JSON.stringify(blockmapDoc(fx.setup, 1024)));
      fx.setBlockmap(gz.subarray(0, Math.max(1, gz.length - 6)));
    }, 'blockmap_invalid_gzip');
  await artifactCase('blockmap 解压后非 JSON → blockmap_invalid_json',
    fx => fx.setBlockmap(zlib.gzipSync('not json at all')), 'blockmap_invalid_json');
  await artifactCase('blockmap 顶层是数组 → blockmap_invalid_json',
    fx => fx.setBlockmap(zlib.gzipSync(JSON.stringify([1, 2, 3]))), 'blockmap_invalid_json');
  await artifactCase('blockmap version 不是 2 → blockmap_version',
    fx => {
      const doc = blockmapDoc(fx.setup, 1024);
      doc.version = '1';
      fx.setBlockmap(doc);
    }, 'blockmap_version');
  await artifactCase('blockmap files 为两条 → blockmap_files_count',
    fx => {
      const doc = blockmapDoc(fx.setup, 1024);
      doc.files.push({ name: 'file2', offset: 0, checksums: doc.files[0].checksums, sizes: doc.files[0].sizes });
      fx.setBlockmap(doc);
    }, 'blockmap_files_count');
  await artifactCase('blockmap files 为空 → blockmap_files_count',
    fx => {
      const doc = blockmapDoc(fx.setup, 1024);
      doc.files = [];
      fx.setBlockmap(doc);
    }, 'blockmap_files_count');
  await artifactCase('blockmap name 不是 file → blockmap_file_name',
    fx => {
      const doc = blockmapDoc(fx.setup, 1024);
      doc.files[0].name = 'other.exe';
      fx.setBlockmap(doc);
    }, 'blockmap_file_name');
  await artifactCase('blockmap offset 非 0 → blockmap_offset',
    fx => {
      const doc = blockmapDoc(fx.setup, 1024);
      doc.files[0].offset = 1;
      fx.setBlockmap(doc);
    }, 'blockmap_offset');
  await artifactCase('blockmap checksums/sizes 长度不一致 → blockmap_arrays',
    fx => {
      const doc = blockmapDoc(fx.setup, 1024);
      doc.files[0].sizes.pop();
      fx.setBlockmap(doc);
    }, 'blockmap_arrays');
  await artifactCase('blockmap checksum 格式非法 → blockmap_checksum_invalid',
    fx => {
      const doc = blockmapDoc(fx.setup, 1024);
      doc.files[0].checksums[0] = 'short';
      fx.setBlockmap(doc);
    }, 'blockmap_checksum_invalid');
  await artifactCase('blockmap 分块大小非法 → blockmap_size_invalid',
    fx => {
      const doc = blockmapDoc(fx.setup, 1024);
      doc.files[0].sizes[0] = 0;
      fx.setBlockmap(doc);
    }, 'blockmap_size_invalid');
  await artifactCase('blockmap 分块总大小与安装包不符 → blockmap_size_mismatch',
    fx => {
      const doc = blockmapDoc(fx.setup, 1024);
      doc.files[0].sizes[0] += 1;
      fx.setBlockmap(doc);
    }, 'blockmap_size_mismatch');
  await artifactCase('blockmap 顶层未知字段 → blockmap_unknown_field',
    fx => {
      const doc = blockmapDoc(fx.setup, 1024);
      doc.extra = true;
      fx.setBlockmap(doc);
    }, 'blockmap_unknown_field');
  await artifactCase('blockmap 文件条目未知字段 → blockmap_unknown_field',
    fx => {
      const doc = blockmapDoc(fx.setup, 1024);
      doc.files[0].extra = true;
      fx.setBlockmap(doc);
    }, 'blockmap_unknown_field');

  /* ============================================================
   * 5. win-unpacked：app-update.yml 与 app.asar 运行时依赖
   * ============================================================ */

  section('5. app-update.yml 与 app.asar 运行时依赖');

  await artifactCase('app-update.yml owner 错误 → update_source_repo_mismatch',
    fx => fx.setAppUpdate(defaultAppUpdateYaml({ owner: 'attacker' })), 'update_source_repo_mismatch',
    { verify: fx => ({ unpackedDir: fx.unpackedDir }) });
  await artifactCase('app-update.yml repo 错误 → update_source_repo_mismatch',
    fx => fx.setAppUpdate(defaultAppUpdateYaml({ repo: 'other-repo' })), 'update_source_repo_mismatch',
    { verify: fx => ({ unpackedDir: fx.unpackedDir }) });
  await artifactCase('app-update.yml provider 非 github → update_source_provider',
    fx => fx.setAppUpdate(defaultAppUpdateYaml({ provider: 'generic' })), 'update_source_provider',
    { verify: fx => ({ unpackedDir: fx.unpackedDir }) });
  await artifactCase('app-update.yml 含外部 url 字段 → update_source_unknown_field',
    fx => fx.setAppUpdate(defaultAppUpdateYaml() + 'url: https://evil.example/updates\n'), 'update_source_unknown_field',
    { verify: fx => ({ unpackedDir: fx.unpackedDir }) });
  await artifactCase('app-update.yml 含 token 字段 → update_source_unknown_field',
    fx => fx.setAppUpdate(defaultAppUpdateYaml() + 'token: synthetic-token\n'), 'update_source_unknown_field',
    { verify: fx => ({ unpackedDir: fx.unpackedDir }) });
  await artifactCase('app-update.yml 缺少 updaterCacheDirName → update_source_cache_dir',
    fx => fx.setAppUpdate('owner: QGPHST\nrepo: wuthering-waves-axis\nprovider: github\n'), 'update_source_cache_dir',
    { verify: fx => ({ unpackedDir: fx.unpackedDir }) });
  await artifactCase('app-update.yml cacheDir 路径跳转 → update_source_cache_dir',
    fx => fx.setAppUpdate(defaultAppUpdateYaml({ updaterCacheDirName: '../escape' })), 'update_source_cache_dir',
    { verify: fx => ({ unpackedDir: fx.unpackedDir }) });
  await artifactCase('app-update.yml YAML 非法 → yaml_invalid',
    fx => fx.setAppUpdate('owner: [broken\n'), 'yaml_invalid',
    { verify: fx => ({ unpackedDir: fx.unpackedDir }) });
  await artifactCase('缺少 app-update.yml → missing_app_update_yml',
    fx => fs.rmSync(path.join(fx.unpackedDir, 'resources', 'app-update.yml')), 'missing_app_update_yml',
    { verify: fx => ({ unpackedDir: fx.unpackedDir }) });
  await artifactCase('缺少 app.asar → missing_app_asar',
    fx => fs.rmSync(path.join(fx.unpackedDir, 'resources', 'app.asar')), 'missing_app_asar',
    { verify: fx => ({ unpackedDir: fx.unpackedDir }) });
  await artifactCase('app.asar 缺 electron-updater → runtime_updater_missing',
    fx => fx.setAppAsar(asarNoUpdater), 'runtime_updater_missing',
    { verify: fx => ({ unpackedDir: fx.unpackedDir }) });
  await artifactCase('app.asar 缺 builder-util-runtime → runtime_updater_missing',
    fx => fx.setAppAsar(asarNoRuntime), 'runtime_updater_missing',
    { verify: fx => ({ unpackedDir: fx.unpackedDir }) });
  await artifactCase('拒绝本机高权限测试目录',
    fx => fs.mkdirSync(path.join(fx.unpackedDir, 'recording-helper')), 'unbound_helper',
    { verify: fx => ({ unpackedDir: fx.unpackedDir }) });
  await artifactCase('app.asar 损坏 → asar_invalid',
    fx => fs.writeFileSync(path.join(fx.unpackedDir, 'resources', 'app.asar'), 'corrupted asar bytes'),
    'asar_invalid', { verify: fx => ({ unpackedDir: fx.unpackedDir }) });

  /* ============================================================
   * 6. ref 门禁（纯函数 evaluateReleaseRef）
   * ============================================================ */

  section('6. 发布引用门禁 evaluateReleaseRef');

  const SHA_A = 'a'.repeat(40);
  const SHA_B = 'b'.repeat(40);
  const baseRefInput = {
    eventName: 'push',
    deleted: false,
    ref: 'refs/tags/v1.1.0',
    refType: 'tag',
    refName: 'v1.1.0',
    sha: SHA_A,
    repository: 'QGPHST/wuthering-waves-axis',
    headSha: SHA_A,
    tagCommit: SHA_A,
    packageVersion: '1.1.0',
    lockVersion: '1.1.0',
    lockRootVersion: '1.1.0',
    notesExists: true,
    notesSize: 120
  };
  const refCase = overrides => Verify.evaluateReleaseRef(Object.assign({}, baseRefInput, overrides));

  {
    const r = refCase({});
    check('稳定标签 push + 官方仓库 + 全部一致 → ok / publish=true',
      r.ok === true && r.publish === true && r.mode === 'publish' && r.reason === 'stable_tag_verified',
      JSON.stringify(r));
    eq('输出 version/tag/sha', [r.version, r.tag, r.sha], ['1.1.0', 'v1.1.0', SHA_A]);

    const v = refCase({
      ref: 'refs/tags/v1.2.3', refName: 'v1.2.3', sha: SHA_B, headSha: SHA_B, tagCommit: SHA_B,
      packageVersion: '1.2.3', lockVersion: '1.2.3', lockRootVersion: '1.2.3'
    });
    check('版本变量 v1.2.3 标签 push 通过且不写死版本',
      v.ok === true && v.publish === true && v.version === '1.2.3' && v.tag === 'v1.2.3', JSON.stringify(v));
  }

  for (const badTag of [
    'v1.1.0-beta.1', 'v1.1.0+build.1', 'v1.1', 'v01.1.0', 'release-1.1.0', 'V1.1.0', 'v1.1.0.0', 'v1.1.0-rc.1', '1.1.0'
  ]) {
    const r = refCase({ ref: `refs/tags/${badTag}`, refName: badTag });
    check('非稳定标签 ' + badTag + ' → tag_not_stable 且禁止发布',
      r.ok === false && r.publish === false && hasCode(r, 'tag_not_stable'),
      JSON.stringify(r.errors.map(item => item.code)));
  }

  {
    const branch = refCase({ ref: 'refs/heads/main', refType: 'branch', refName: 'main' });
    check('分支 push → 拒绝且不发布',
      branch.ok === false && branch.publish === false && hasCode(branch, 'not_tag_push'), JSON.stringify(branch.errors));

    const del = refCase({ deleted: true });
    check('删除标签事件 → tag_deleted 且禁止发布',
      del.ok === false && del.publish === false && hasCode(del, 'tag_deleted'), JSON.stringify(del.errors));

    const delStr = refCase({ deleted: 'true' });
    check('删除标签字符串布尔 → 同样拒绝', delStr.ok === false && hasCode(delStr, 'tag_deleted'));

    const missing = refCase({ notesExists: false, notesSize: 0 });
    check('归档缺失发布说明 → release_notes_missing', missing.ok === false && hasCode(missing, 'release_notes_missing'));

    const emptyNotes = refCase({ notesExists: true, notesSize: 0 });
    check('发布说明为空 → release_notes_missing', emptyNotes.ok === false && hasCode(emptyNotes, 'release_notes_missing'));

    const tagMismatch = refCase({ tagCommit: 'c'.repeat(40) });
    check('标签提交与触发 SHA 不一致 → tag_commit_mismatch、不发布',
      tagMismatch.ok === false && tagMismatch.publish === false && hasCode(tagMismatch, 'tag_commit_mismatch'));

    const headMismatch = refCase({ headSha: 'd'.repeat(40) });
    check('检出提交与触发 SHA 不一致 → checkout_sha_mismatch',
      headMismatch.ok === false && hasCode(headMismatch, 'checkout_sha_mismatch'));

    const shaBad = refCase({ sha: 'xyz' });
    check('触发 SHA 非法 → sha_invalid', shaBad.ok === false && hasCode(shaBad, 'sha_invalid'));
    const shaEmpty = refCase({ sha: '' });
    check('触发 SHA 为空 → sha_invalid', shaEmpty.ok === false && hasCode(shaEmpty, 'sha_invalid'));

    const pkgMismatch = refCase({ packageVersion: '1.1.1', lockVersion: '1.1.1', lockRootVersion: '1.1.1' });
    check('package.json 版本与标签不一致 → version_mismatch、不发布',
      pkgMismatch.ok === false && pkgMismatch.publish === false && hasCode(pkgMismatch, 'version_mismatch'));

    const lockMismatch = refCase({ lockVersion: '1.0.9' });
    check('package-lock.json version 不一致 → lockfile_mismatch',
      lockMismatch.ok === false && hasCode(lockMismatch, 'lockfile_mismatch'));

    const lockRootMismatch = refCase({ lockRootVersion: '1.0.8' });
    check('package-lock.json packages[""].version 不一致 → lockfile_mismatch',
      lockRootMismatch.ok === false && hasCode(lockRootMismatch, 'lockfile_mismatch'));

    const fork = refCase({ repository: 'someone/fork' });
    check('fork 仓库 → 验证通过但 publish=false 并给出警告',
      fork.ok === true && fork.publish === false && fork.mode === 'dry-run' &&
      fork.warnings.some(item => item.code === 'repository_not_official'),
      JSON.stringify(fork));

    const forkBadTag = refCase({ repository: 'someone/fork', refName: 'v1.1.0-beta.1', ref: 'refs/tags/v1.1.0-beta.1' });
    check('fork 仓库 + 非稳定标签仍失败', forkBadTag.ok === false && hasCode(forkBadTag, 'tag_not_stable'));

    const noRepo = refCase({ repository: '' });
    check('缺少仓库信息 → repository_missing', noRepo.ok === false && hasCode(noRepo, 'repository_missing'));

    const pr = refCase({ eventName: 'pull_request', ref: 'refs/pull/1/merge', refType: 'branch', refName: '1/merge' });
    check('未知事件 pull_request → event_not_allowed', pr.ok === false && hasCode(pr, 'event_not_allowed'));

    const emptyEvent = refCase({ eventName: '' });
    check('空事件名 → event_not_allowed', emptyEvent.ok === false && hasCode(emptyEvent, 'event_not_allowed'));
  }

  {
    const manualBase = {
      eventName: 'workflow_dispatch',
      ref: 'refs/heads/main',
      refType: 'branch',
      refName: 'main',
      tagCommit: ''
    };
    const manual = refCase(manualBase);
    check('手动 dispatch → 验证构建 ok=true 且 publish=false',
      manual.ok === true && manual.publish === false && manual.mode === 'dry-run' &&
      manual.reason === 'manual_dispatch_build_only' && manual.version === '1.1.0',
      JSON.stringify(manual));

    const manualBadVersion = refCase(Object.assign({}, manualBase, {
      packageVersion: '1.1.0-beta.1', lockVersion: '1.1.0-beta.1', lockRootVersion: '1.1.0-beta.1'
    }));
    check('手动 dispatch + 非稳定版本 → version_invalid 且失败',
      manualBadVersion.ok === false && manualBadVersion.publish === false && hasCode(manualBadVersion, 'version_invalid'));

    const manualLock = refCase(Object.assign({}, manualBase, { lockVersion: '1.0.0' }));
    check('手动 dispatch + lock 不一致 → lockfile_mismatch', manualLock.ok === false && hasCode(manualLock, 'lockfile_mismatch'));

    const manualHead = refCase(Object.assign({}, manualBase, { headSha: 'e'.repeat(40) }));
    check('手动 dispatch + SHA 不一致 → checkout_sha_mismatch',
      manualHead.ok === false && hasCode(manualHead, 'checkout_sha_mismatch'));

    const manualNotes = refCase(Object.assign({}, manualBase, { notesExists: false, notesSize: 0 }));
    check('手动 dispatch + 缺发布说明 → release_notes_missing', manualNotes.ok === false && hasCode(manualNotes, 'release_notes_missing'));

    const manualFork = refCase(Object.assign({}, manualBase, { repository: 'someone/fork' }));
    check('手动 dispatch + fork → ok=true 仅警告且不发布',
      manualFork.ok === true && manualFork.publish === false &&
      manualFork.warnings.some(item => item.code === 'repository_not_official'));
  }

  /* ============================================================
   * 7. CLI 端到端（临时 git 仓库 + 环境变量）
   * ============================================================ */

  section('7. 校验器 CLI 端到端');

  {
    const fx = await buildFixture({ version: '1.1.0' });
    const jsonRun = runCli(['artifacts', '--dist', fx.dir, '--version', '1.1.0', '--tag', 'v1.1.0',
      '--commit', 'a'.repeat(40), '--unpacked', fx.unpackedDir, '--json']);
    let parsed = null;
    try { parsed = JSON.parse(jsonRun.stdout); } catch (err) { parsed = null; }
    check('artifacts CLI --json 退出码 0 且结果 ok',
      jsonRun.status === 0 && parsed && parsed.ok === true, jsonRun.stderr || jsonRun.stdout);
    check('artifacts CLI --json 输出 SHA-256 对照表',
      parsed && parsed.artifacts.some(item => item.name === fx.setupName && item.sha256 === sha256Hex(fx.setup)));

    const plainRun = runCli(['artifacts', '--dist', fx.dir, '--version', '1.1.0']);
    check('artifacts CLI 默认输出人读结果并退出 0',
      plainRun.status === 0 && plainRun.stdout.includes('更新产物全部通过校验') &&
      plainRun.stdout.includes(sha256Hex(fx.setup)), plainRun.stderr);

    const badRun = runCli(['artifacts', '--dist', fx.dir, '--version', '1.1.0']);
    fs.writeFileSync(fx.latestPath, latestTextFor(fx, { size: fx.setup.length + 5 }));
    const badPlain = runCli(['artifacts', '--dist', fx.dir, '--version', '1.1.0']);
    const badJson = runCli(['artifacts', '--dist', fx.dir, '--version', '1.1.0', '--json']);
    let badParsed = null;
    try { badParsed = JSON.parse(badJson.stdout); } catch (err) { badParsed = null; }
    check('artifacts CLI 坏夹具默认输出退出 1 并打印错误码',
      badPlain.status === 1 && badPlain.stderr.includes('✗ latest_size_mismatch'), badPlain.stderr);
    check('artifacts CLI 坏夹具 --json 退出 1 且 ok=false',
      badJson.status === 1 && badParsed && badParsed.ok === false && badParsed.errors.some(item => item.code === 'latest_size_mismatch'));
    check('artifacts CLI 正常夹具确实退出 0（对照组）', badRun.status === 0);
  }

  {
    const repoInfo = initSyntheticRepo('1.2.0', 'v1.2.0', '# WWAxis v1.2.0 合成发布说明\n');
    const baseEnv = {
      EVENT_NAME: 'push',
      EVENT_DELETED: 'false',
      REF: 'refs/tags/v1.2.0',
      REF_TYPE: 'tag',
      REF_NAME: 'v1.2.0',
      SHA: repoInfo.head,
      REPOSITORY: 'QGPHST/wuthering-waves-axis'
    };
    const okRun = runRefCli(repoInfo.repo, baseEnv);
    check('ref CLI 临时 git 仓库 v1.2.0 标签 push 退出 0',
      okRun.status === 0 && okRun.stdout.includes('publish=true'), okRun.stderr || okRun.stdout);
    eq('ref CLI 写入 GITHUB_OUTPUT 行', okRun.kv,
      { version: '1.2.0', tag: 'v1.2.0', publish: 'true', sha: repoInfo.head, mode: 'publish', ok: 'true' });

    const manualRun = runRefCli(repoInfo.repo, Object.assign({}, baseEnv, {
      EVENT_NAME: 'workflow_dispatch', REF: 'refs/heads/main', REF_TYPE: 'branch', REF_NAME: 'main'
    }));
    check('ref CLI 手动 dispatch 退出 0 且 publish=false',
      manualRun.status === 0 && manualRun.kv.publish === 'false' &&
      manualRun.kv.mode === 'dry-run' && manualRun.kv.version === '1.2.0' && manualRun.kv.ok === 'true',
      manualRun.stderr || manualRun.output);

    git(repoInfo.repo, ['tag', 'v1.2.0-beta.1']);
    const betaRun = runRefCli(repoInfo.repo, Object.assign({}, baseEnv, {
      REF: 'refs/tags/v1.2.0-beta.1', REF_NAME: 'v1.2.0-beta.1'
    }));
    check('ref CLI 非稳定标签 v1.2.0-beta.1 退出 1 且 tag_not_stable',
      betaRun.status === 1 && betaRun.kv.publish === 'false' && betaRun.stderr.includes('tag_not_stable'),
      betaRun.stderr || betaRun.stdout);

    const deletedRun = runRefCli(repoInfo.repo, Object.assign({}, baseEnv, { EVENT_DELETED: 'true' }));
    check('ref CLI 标签删除事件退出 1 且 tag_deleted',
      deletedRun.status === 1 && deletedRun.kv.publish === 'false' && deletedRun.stderr.includes('tag_deleted'),
      deletedRun.stderr);

    const branchRun = runRefCli(repoInfo.repo, Object.assign({}, baseEnv, {
      REF: 'refs/heads/main', REF_TYPE: 'branch', REF_NAME: 'main'
    }));
    check('ref CLI 分支 push 退出 1 且不发布',
      branchRun.status === 1 && branchRun.kv.publish === 'false' && branchRun.stderr.includes('not_tag_push'),
      branchRun.stderr);

    const wrongShaRun = runRefCli(repoInfo.repo, Object.assign({}, baseEnv, { SHA: 'f'.repeat(40) }));
    check('ref CLI 触发 SHA 与检出/标签不一致退出 1',
      wrongShaRun.status === 1 && wrongShaRun.kv.publish === 'false' &&
      wrongShaRun.stderr.includes('checkout_sha_mismatch'), wrongShaRun.stderr);
  }

  {
    const mismatched = initSyntheticRepo('1.3.0', 'v1.2.0', '# WWAxis 1.3.0 合成说明\n');
    const run = runRefCli(mismatched.repo, {
      EVENT_NAME: 'push',
      EVENT_DELETED: 'false',
      REF: 'refs/tags/v1.2.0',
      REF_TYPE: 'tag',
      REF_NAME: 'v1.2.0',
      SHA: mismatched.head,
      REPOSITORY: 'QGPHST/wuthering-waves-axis'
    });
    check('ref CLI 标签版本与 package.json 不一致退出 1 且 version_mismatch',
      run.status === 1 && run.kv.publish === 'false' && run.stderr.includes('version_mismatch'),
      run.stderr || run.stdout);
  }

  {
    const missingNotes = initSyntheticRepo('1.2.0', 'v1.2.0', null);
    const run = runRefCli(missingNotes.repo, {
      EVENT_NAME: 'push',
      EVENT_DELETED: 'false',
      REF: 'refs/tags/v1.2.0',
      REF_TYPE: 'tag',
      REF_NAME: 'v1.2.0',
      SHA: missingNotes.head,
      REPOSITORY: 'QGPHST/wuthering-waves-axis'
    });
    check('ref CLI 缺少发布说明退出 1 且 release_notes_missing',
      run.status === 1 && run.kv.publish === 'false' && run.stderr.includes('release_notes_missing'),
      run.stderr || run.stdout);
  }

  /* ============================================================
   * 8. 验证构建工作流静态校验（R7 整改：验证构建与受控发布分离）
   * ============================================================ */

  section('8. 验证构建工作流静态校验（release.yml）');

  const workflowText = fs.readFileSync(path.join(ROOT, '.github', 'workflows', 'release.yml'), 'utf8');
  check('生效验证构建工作流与审核稿一致', workflowText === fs.readFileSync(CANDIDATE, 'utf8'));
  let doc = null;
  try {
    doc = yaml.load(workflowText);
  } catch (err) {
    doc = null;
  }
  check('验证构建工作流文件存在且可被 YAML 解析', !!doc && typeof doc === 'object', '解析失败');
  check('验证构建工作流不含写死的 1.1.0', !workflowText.includes('1.1.0'));
  check('验证构建工作流不含任何写死的 x.y.z 版本号', !/\b\d+\.\d+\.\d+\b/.test(workflowText),
    (workflowText.match(/\b\d+\.\d+\.\d+\b/g) || []).join(', '));

  if (doc && typeof doc === 'object') {
    const jobs = doc.jobs || {};
    eq('验证构建工作流 jobs 仅为 build/test/verify（无 publish）', Object.keys(jobs).sort(), ['build', 'test', 'verify']);

    const triggers = doc.on || doc[true];
    check('验证构建工作流只允许 workflow_dispatch 手动触发',
      !!triggers && Object.keys(triggers).length === 1 &&
      Object.prototype.hasOwnProperty.call(triggers, 'workflow_dispatch'),
      Object.keys(triggers || {}).join(', '));
    check('验证构建工作流不响应任何 push 标签或分支',
      !triggers.push && !/^\s+tags:\s*$/m.test(workflowText));
    eq('顶层权限仅 contents: read', doc.permissions && doc.permissions.contents, 'read');
    check('验证构建工作流无任何 contents: write 权限', !/contents:\s*write/.test(workflowText));
    check('存在 concurrency 且不取消进行中任务',
      !!doc.concurrency && doc.concurrency['cancel-in-progress'] === false);
    check('验证构建工作流不引用任何机密或发布凭据',
      !workflowText.includes('secrets.') && !workflowText.includes('GH_TOKEN') && !workflowText.includes('github.token'));
    check('验证构建工作流不含签名脚本或私钥环境变量',
      !workflowText.includes('sign-update.cjs') && !workflowText.includes('WWAXIS_UPDATE_PRIVATE_KEY'));
    check('验证构建工作流不含任何 Release 写入调用',
      !workflowText.includes('--method POST') && !workflowText.includes('--method PATCH') &&
      !workflowText.includes('make_latest') && !workflowText.includes('draft=') &&
      !workflowText.includes('uploads.github.com') && !workflowText.includes('gh release create'));
    check('全文不存在 --publish always/onTag 等构建期发布',
      !/--publish\s+(always|onTag|onTagOrDraft)/.test(workflowText));

    const needsOf = job => {
      const value = job && job.needs;
      return Array.isArray(value) ? value : (value ? [value] : []);
    };
    eq('test 依赖 verify', needsOf(jobs.test), ['verify']);
    eq('build 依赖 verify 与 test', needsOf(jobs.build).slice().sort(), ['test', 'verify']);

    const usesOf = job => ((job && job.steps) || []).map(step => String(step.uses || '')).filter(Boolean);
    const allUses = Object.values(jobs).flatMap(usesOf);
    check('全部 Action 使用 node24 运行时主版本（checkout@v5 / setup-node@v5 / upload-artifact@v6）',
      allUses.length >= 7 &&
      allUses.every(name => ['actions/checkout@v5', 'actions/setup-node@v5', 'actions/upload-artifact@v6'].includes(name)),
      allUses.join(', '));
    check('不含 Node 20 运行时的 @v4 Action 引用', !/@v4\b/.test(workflowText));
    check('项目 Node.js 仍固定为 22', /node-version:\s*22/.test(workflowText));

    const runsOf = job => ((job && job.steps) || []).map(step =>
      [step.name || '', step.uses || '', step.run || '', JSON.stringify(step.with || {}), JSON.stringify(step.env || {})].join('\n')).join('\n');
    const allTextOf = job => JSON.stringify(job || {});

    /* verify job */
    const verifyRuns = runsOf(jobs.verify);
    check('verify 调用校验器 ref 子命令并写 GITHUB_OUTPUT',
      verifyRuns.includes('node tools/verify-update-artifacts.mjs ref') && verifyRuns.includes('--output "$GITHUB_OUTPUT"'));
    const verifyOutputs = (jobs.verify && jobs.verify.outputs) || {};
    eq('verify outputs 暴露 version/tag/publish/sha',
      Object.keys(verifyOutputs).sort(), ['publish', 'sha', 'tag', 'version']);
    check('verify outputs 引用 steps.ref.outputs',
      ['version', 'tag', 'publish', 'sha'].every(key => String(verifyOutputs[key]).includes(`steps.ref.outputs.${key}`)));
    check('verify 传递事件/标签/提交/仓库上下文',
      ['EVENT_NAME', 'EVENT_DELETED', 'REF', 'REF_TYPE', 'REF_NAME', 'SHA', 'REPOSITORY']
        .every(key => verifyRuns.includes(key)));

    /* test job */
    const testRuns = runsOf(jobs.test);
    check('test 在同一 SHA 上运行 lint / installer / coverage / npm test / perf',
      testRuns.includes('npm run lint') && testRuns.includes('npm run test:installer') &&
      testRuns.includes('npm run test:coverage') && testRuns.includes('npm test') &&
      testRuns.includes('npm run test:perf'));
    check('test 检出 verify 输出的 SHA',
      JSON.stringify(jobs.test).includes('needs.verify.outputs.sha'));

    /* build job */
    const buildRuns = runsOf(jobs.build);
    const buildText = allTextOf(jobs.build);
    check('build 只在 windows-latest 运行', jobs.build && jobs.build['runs-on'] === 'windows-latest');
    const trustedBuild = fs.readFileSync(path.join(ROOT, 'tools', 'trusted-windows-build.cjs'), 'utf8');
    check('build 必须进入受控 Windows 打包入口，不直接构建旧 NSIS',
      buildRuns.includes('node tools/trusted-windows-build.cjs') &&
      !buildRuns.includes('--win portable nsis') &&
      !/electron-builder\s+--win\s+(?:portable|nsis)/.test(buildRuns));
    check('受控打包使用 --dir / --publish never 和锁定 electronDist，构建两个实际外壳并验证实际资源',
      trustedBuild.includes("'--win','--x64','--dir','--publish','never'") &&
      trustedBuild.includes('--config.electronDist=node_modules/electron/dist') &&
      trustedBuild.includes("entry:'installer.cpp'") && trustedBuild.includes("entry:'portable.cpp'") &&
      trustedBuild.includes("entry:'update_bridge.cpp'") &&
      trustedBuild.includes("'tools','verify-trusted-artifacts.py'") &&
      !/--publish\s+(always|onTag|onTagOrDraft)/.test(trustedBuild));
    check('build 构建源码包 --head', buildRuns.includes('npm run dist:source -- --head'));
    check('build 调用校验器 artifacts 并挂载 summary/notes-source/unpacked',
      buildRuns.includes('node tools/verify-update-artifacts.mjs artifacts') &&
      buildRuns.includes('--unpacked dist/win-unpacked') &&
      buildRuns.includes('--notes-source') && buildRuns.includes('--summary "$env:GITHUB_STEP_SUMMARY"'));
    check('build 不使用任何发布凭据', !buildText.includes('GH_TOKEN') && !buildText.includes('github.token') &&
      !buildText.includes('secrets.'));
    check('build 上传制品清单包含安装包/blockmap/便携版/源码包/latest.yml/说明',
      buildRuns.includes('WWAxis-${{ needs.verify.outputs.version }}-setup.exe.blockmap') &&
      buildRuns.includes('portable.exe') && buildRuns.includes('source.zip') &&
      buildRuns.includes('dist/latest.yml') && buildRuns.includes('dist/release-notes.md'));
    check('build 使用版本输出表达式而非硬编码',
      buildRuns.includes('needs.verify.outputs.version') && buildRuns.includes('dist/WWAxis-${{ needs.verify.outputs.version }}-setup.exe'));
  }

  /* ============================================================
   * 9. 受控发布工作流静态校验（release-publish.yml）
   * ============================================================ */

  section('9. 受控发布工作流静态校验（release-publish.yml）');

  const PUBLISH_FIXTURE = path.join(ROOT, 'tests', 'fixtures', 'release', 'release.publish.yml');
  const publishText = fs.readFileSync(path.join(ROOT, '.github', 'workflows', 'release-publish.yml'), 'utf8');
  check('生效受控发布工作流与审核稿一致', publishText === fs.readFileSync(PUBLISH_FIXTURE, 'utf8'));
  let pdoc = null;
  try {
    pdoc = yaml.load(publishText);
  } catch (err) {
    pdoc = null;
  }
  check('受控发布工作流可被 YAML 解析', !!pdoc && typeof pdoc === 'object', '解析失败');
  check('受控发布工作流不含写死的 1.1.0', !publishText.includes('1.1.0'));
  check('受控发布工作流不含任何写死的 x.y.z 版本号', !/\b\d+\.\d+\.\d+\b/.test(publishText),
    (publishText.match(/\b\d+\.\d+\.\d+\b/g) || []).join(', '));

  if (pdoc && typeof pdoc === 'object') {
    const pjobs = pdoc.jobs || {};
    eq('受控发布工作流 jobs 为 verify/sign/draft/publish', Object.keys(pjobs).sort(), ['draft', 'publish', 'sign', 'verify']);
    const ptriggers = pdoc.on || pdoc[true];
    check('受控发布工作流只允许 workflow_dispatch 手动触发',
      !!ptriggers && Object.keys(ptriggers).length === 1 &&
      Object.prototype.hasOwnProperty.call(ptriggers, 'workflow_dispatch'),
      Object.keys(ptriggers || {}).join(', '));
    const pinputs = (ptriggers && ptriggers.workflow_dispatch && ptriggers.workflow_dispatch.inputs) || {};
    eq('手动派发输入仅为 tag/run_id/artifact_id/artifact_sha256',
      Object.keys(pinputs).sort(), ['artifact_id', 'artifact_sha256', 'run_id', 'tag']);
    check('四个输入均为必填字符串', ['tag', 'run_id', 'artifact_id', 'artifact_sha256']
      .every(key => pinputs[key] && pinputs[key].required === true));
    check('输入不接受任意分支、引用或提交（无 ref/branch/sha/commit 输入）',
      !Object.keys(pinputs).some(key => /ref|branch|commit|sha$/.test(key)) &&
      !/inputs\.(ref|branch|sha|commit)/.test(publishText));
    eq('顶层权限仅 contents: read', pdoc.permissions && pdoc.permissions.contents, 'read');
    check('存在 concurrency 且不取消进行中任务',
      !!pdoc.concurrency && pdoc.concurrency['cancel-in-progress'] === false);

    const pNeedsOf = job => {
      const value = job && job.needs;
      return Array.isArray(value) ? value : (value ? [value] : []);
    };
    eq('sign 依赖 verify', pNeedsOf(pjobs.sign), ['verify']);
    eq('draft 依赖 verify 与 sign', pNeedsOf(pjobs.draft).slice().sort(), ['sign', 'verify']);
    eq('publish 依赖 verify 与 draft', pNeedsOf(pjobs.publish).slice().sort(), ['draft', 'verify']);

    const pRunsOf = job => ((job && job.steps) || []).map(step =>
      [step.name || '', step.uses || '', step.run || '', JSON.stringify(step.with || {}), JSON.stringify(step.env || {})].join('\n')).join('\n');
    const pStepText = (job, fragment) => {
      const step = ((job && job.steps) || []).find(item => String(item.name || '').includes(fragment));
      return step ? [step.run || '', JSON.stringify(step.with || {}), JSON.stringify(step.env || {})].join('\n') : '';
    };

    /* 权限与环境隔离 */
    eq('仅 draft 与 publish 拥有 contents: write',
      [pjobs.verify, pjobs.sign, pjobs.draft, pjobs.publish].map(job => (job.permissions && job.permissions.contents) || 'inherit'),
      ['inherit', 'read', 'write', 'write']);
    check('签名作业绑定受保护环境 release-signing',
      pjobs.sign && pjobs.sign.environment === 'release-signing');
    check('公开作业绑定独立的受保护环境 release-publish',
      pjobs.publish && pjobs.publish.environment === 'release-publish');
    check('verify 与 draft 不绑定审批环境',
      !pjobs.verify.environment && !pjobs.draft.environment);
    check('草稿创建与公开由不同作业独立控制',
      String(pjobs.publish.needs || '').includes('draft') && pjobs.publish.name !== pjobs.draft.name);

    /* 机密隔离：仅签名步骤可引用更新私钥 */
    const signStep = ((pjobs.sign && pjobs.sign.steps) || [])
      .find(step => String(step.name || '').includes('Sign update metadata')) || {};
    check('整个工作流只引用一次机密，且仅在签名步骤注入更新私钥',
      (publishText.match(/secrets\./g) || []).length === 1 &&
      !!signStep.env && signStep.env.WWAXIS_UPDATE_PRIVATE_KEY === '${{ secrets.WWAXIS_UPDATE_PRIVATE_KEY }}' &&
      String(signStep.run || '').includes('node tools/sign-update.cjs'));
    check('签名作业之外不出现更新私钥机密名',
      [pjobs.verify, pjobs.draft, pjobs.publish].every(job => !JSON.stringify(job).includes('WWAXIS_UPDATE_PRIVATE_KEY')));
    check('签名作业不获取 contents: write', pjobs.sign.permissions && pjobs.sign.permissions.contents === 'read');
    check('不使用 gh release create 或内联私钥', !publishText.includes('gh release create') && !/ghp_[A-Za-z0-9]/.test(publishText));

    /* verify 作业：标签 + 运行 + 附件身份绑定 */
    const pVerifyRuns = pRunsOf(pjobs.verify);
    check('verify 作业调用校验器 publish 模式并写 GITHUB_OUTPUT',
      pVerifyRuns.includes('node tools/verify-update-artifacts.mjs publish') &&
      pVerifyRuns.includes('--tag "$TAG_INPUT"') && pVerifyRuns.includes('--run-id "$RUN_ID"') &&
      pVerifyRuns.includes('--artifact-id "$ARTIFACT_ID"') && pVerifyRuns.includes('--artifact-sha256 "$ARTIFACT_SHA256"') &&
      pVerifyRuns.includes('--run-json run.json') && pVerifyRuns.includes('--artifact-json artifact.json') &&
      pVerifyRuns.includes('--output "$GITHUB_OUTPUT"'));
    check('verify 作业从 GitHub API 读取运行与附件元数据',
      pVerifyRuns.includes('repos/$REPOSITORY/actions/runs/$RUN_ID') &&
      pVerifyRuns.includes('repos/$REPOSITORY/actions/artifacts/$ARTIFACT_ID'));
    const pVerifyDownload = pStepText(pjobs.verify, 'Download pinned release-files artifact');
    check('verify 作业按附件 ID 下载并核对 ZIP 的 SHA-256',
      pVerifyDownload.includes('repos/$REPO/actions/artifacts/$ARTIFACT_ID/zip') &&
      pVerifyDownload.includes('sha256sum artifact.zip') &&
      pVerifyDownload.includes('"$actual" != "$ARTIFACT_SHA256"') &&
      pVerifyDownload.includes('exit 1'));
    check('verify 作业离线复核产物与说明并限定文件集合',
      pVerifyDownload.includes('node tools/verify-update-artifacts.mjs artifacts --dist release') &&
      pVerifyDownload.includes('--notes-source ".github/release-notes/$VERSION.md"') &&
      pVerifyDownload.includes('--expected-files') && pVerifyDownload.includes('--summary "$GITHUB_STEP_SUMMARY"'));
    check('verify 作业不引用机密且只有读权限',
      !JSON.stringify(pjobs.verify).includes('secrets.') &&
      (!pjobs.verify.permissions || pjobs.verify.permissions.contents !== 'write'));

    /* sign 作业：再次校验固定字节，签名前后字节对照 */
    const pSignRuns = pRunsOf(pjobs.sign);
    const pSignDownload = pStepText(pjobs.sign, 'Download pinned artifact again');
    const pSignVerify = pStepText(pjobs.sign, 'Verify signed manifest');
    check('sign 作业重新下载同一附件并再次核对摘要与未签产物',
      pSignDownload.includes('repos/$REPO/actions/artifacts/$ARTIFACT_ID/zip') &&
      pSignDownload.includes('"$actual" != "$ARTIFACT_SHA256"') &&
      pSignDownload.includes('--expected-files') &&
      pSignDownload.includes('release-notes.md') &&
      pSignDownload.includes('> pre-sign.sha256'));
    check('sign 作业只安装离线校验依赖且不执行安装脚本',
      pSignRuns.includes('npm ci --ignore-scripts --omit=optional'));
    check('sign 作业签名后校验安装包等字节不变且清单只增加签名首行',
      pSignVerify.includes('sha256sum -c --strict -') &&
      pSignVerify.includes('tail -n +2 release/latest.yml | cmp - pre-sign-latest.yml'));
    check('sign 作业以生产公钥复验已签清单并要求文件集合精确匹配',
      pSignVerify.includes('--require-signature') &&
      pSignVerify.includes('WWAxis-$VERSION-setup.exe.sha256') &&
      pSignVerify.includes('--expected-files'));
    check('sign 作业核对 setup.exe.sha256 内容',
      pSignVerify.includes('release/WWAxis-$VERSION-setup.exe.sha256') &&
      pSignVerify.includes('does not match installer digest'));
    const pSignUpload = ((pjobs.sign.steps || []).find(step => String(step.uses || '').includes('upload-artifact')) || {});
    check('sign 作业上传 signed-release-files（6 件，3 天保留）',
      String(pSignUpload.uses || '') === 'actions/upload-artifact@v6' &&
      pSignUpload.with && pSignUpload.with.name === 'signed-release-files' &&
      pSignUpload.with['retention-days'] === 3 && pSignUpload.with['if-no-files-found'] === 'error' &&
      ['setup.exe.sha256', 'setup.exe.blockmap', 'portable.exe', 'source.zip', 'latest.yml']
        .every(name => String(pSignUpload.with.path).includes(name)));

    /* draft 作业：拒绝覆盖、创建草稿、逐项核对资产 */
    const pDraftRuns = pRunsOf(pjobs.draft);
    const pDraftGuard = pStepText(pjobs.draft, 'Refuse to modify');
    const pDraftCreate = pStepText(pjobs.draft, 'Create draft release');
    const pDraftVerify = pStepText(pjobs.draft, 'Verify uploaded draft assets');
    check('draft 作业在创建前拒绝覆盖任何同标签既有 Release 或草稿',
      pDraftGuard.includes('releases?per_page=100') && pDraftGuard.includes('already exists') &&
      pDraftGuard.includes('exit 1') && pDraftGuard.includes('head -n 1'));
    check('draft 作业复核检出提交与远端标签提交一致',
      pDraftRuns.includes('git rev-parse HEAD') && pDraftRuns.includes('repos/$REPO/commits/$TAG'));
    check('draft 作业下载已签附件并再次要求签名有效',
      JSON.stringify(pjobs.draft).includes('actions/download-artifact@v7') &&
      JSON.stringify(pjobs.draft).includes('"name":"signed-release-files"') &&
      pDraftRuns.includes('--require-signature'));
    check('draft 作业以 REST API 创建草稿（draft=true，绑定目标提交）',
      pDraftCreate.includes('--method POST "repos/$REPO/releases"') &&
      pDraftCreate.includes('-F draft=true') && pDraftCreate.includes('target_commitish="$SHA"') &&
      pDraftCreate.includes('.github/release-notes/$VERSION.md'));
    check('草稿创建阶段不写 make_latest / --latest',
      !pDraftCreate.includes('make_latest') && !pDraftCreate.includes('--latest'));
    check('draft 作业逐个上传 6 个资产（setup/sha256/blockmap/portable/source/latest.yml）',
      pDraftCreate.includes('https://uploads.github.com/repos/$REPO/releases/$release_id/assets?name=$name') &&
      ['WWAxis-$VERSION-setup.exe.sha256', 'WWAxis-$VERSION-setup.exe', 'WWAxis-$VERSION-setup.exe.blockmap',
        'WWAxis-$VERSION-portable.exe', 'WWAxis-$VERSION-source.zip', 'latest.yml']
        .every(name => pDraftCreate.includes(name)));
    check('draft 作业核对草稿资产集合、state、大小与 digest',
      pDraftVerify.includes('draft-release.json') && pDraftVerify.includes("asset.state !== 'uploaded'") &&
      pDraftVerify.includes('asset.size !== local.length') && pDraftVerify.includes('asset.digest') &&
      pDraftVerify.includes('sha256:') && pDraftVerify.includes('-portable.exe') &&
      pDraftVerify.includes('-source.zip') && pDraftVerify.includes('latest.yml'));

    /* publish 作业：独立批准、再次核对、公开、发布后核验 */
    const pPublishRuns = pRunsOf(pjobs.publish);
    const pPublishCheck = pStepText(pjobs.publish, 'Re-verify draft release');
    const pPublishStep = pStepText(pjobs.publish, 'Publish verified draft');
    const pPost = pStepText(pjobs.publish, 'Post-publish verification');
    check('publish 作业公开前再次核对草稿状态、目标提交与本地已签资产摘要',
      pPublishRuns.includes('actions/download-artifact@v7') &&
      pPublishCheck.includes("release.draft !== true") && pPublishCheck.includes('release.target_commitish !== sha') &&
      pPublishCheck.includes('asset.size !== local.length') && pPublishCheck.includes('asset.digest') &&
      pPublishCheck.includes('process.exit(1)'));
    check('公开步骤仅对已核对草稿 PATCH draft=false + make_latest=true',
      pPublishStep.includes('--method PATCH "repos/$REPO/releases/$RELEASE_ID"') &&
      pPublishStep.includes('-F draft=false') && pPublishStep.includes('-f make_latest=true'));
    check('公开响应校验 draft/prerelease/tag/html_url/资产数',
      pPublishStep.includes('release.draft !== false') && pPublishStep.includes('release.prerelease !== false') &&
      pPublishStep.includes('release.tag_name !== tag') && pPublishStep.includes('release.html_url !== expectedUrl') &&
      pPublishStep.includes('release.assets.length !== 6'));
    check('公开后确认 releases/latest 指向当前标签',
      pPublishStep.includes('repos/$REPO/releases/latest') && pPublishStep.includes('latest_tag" != "$TAG"'));
    check('发布后核验公开附件、已签 latest.yml 与 setup.exe.sha256',
      pPost.includes('repos/$REPO/releases/tags/$TAG') && pPost.includes('public/latest.yml') &&
      pPost.includes('public/setup.exe.sha256') && pPost.includes('validateLatestManifest') &&
      pPost.includes('requireSignature: true') && pPost.includes('asset.digest !== localDigest'));
    check('publish 作业的 GH_TOKEN 仅来自 github.token 环境变量',
      ((pjobs.publish.steps || []).concat(pjobs.draft.steps || [], pjobs.verify.steps || [], pjobs.sign.steps || []))
        .filter(step => step.env && step.env.GH_TOKEN)
        .every(step => step.env.GH_TOKEN === '${{ github.token }}'));

    /* Action 运行时（A3） */
    const pUses = Object.values(pjobs).flatMap(job => (job.steps || []).map(step => String(step.uses || '')).filter(Boolean));
    check('受控发布全部 Action 使用 node24 主版本（checkout@v5 / setup-node@v5 / upload-artifact@v6 / download-artifact@v7）',
      pUses.every(name => ['actions/checkout@v5', 'actions/setup-node@v5', 'actions/upload-artifact@v6', 'actions/download-artifact@v7'].includes(name)),
      pUses.join(', '));
    check('受控发布不含 @v4 Action 引用且项目 Node 仍为 22',
      !/@v4\b/.test(publishText) && /node-version:\s*22/.test(publishText));
  }

  /* ============================================================
   * 10. 正式发布输入校验、已签清单与文件集合
   * ============================================================ */

  section('10. 正式发布输入校验与签名/文件集合约束');

  function publishBase(head) {
    const digest = 'a'.repeat(64);
    return {
      eventName: 'workflow_dispatch',
      ref: 'refs/tags/v1.2.0',
      refType: 'tag',
      refName: 'v1.2.0',
      sha: head,
      repository: 'QGPHST/wuthering-waves-axis',
      tag: 'v1.2.0',
      runId: '52952730417',
      artifactId: '18324014917',
      artifactSha256: digest,
      run: {
        id: 52952730417,
        path: '.github/workflows/release.yml',
        event: 'workflow_dispatch',
        status: 'completed',
        conclusion: 'success',
        head_sha: head,
        run_attempt: 1,
        repository: { id: 1496169714, full_name: 'QGPHST/wuthering-waves-axis' },
        head_repository: { id: 1496169714, full_name: 'QGPHST/wuthering-waves-axis' }
      },
      artifact: {
        id: 18324014917,
        name: 'release-files',
        size_in_bytes: 258599089,
        digest: 'sha256:' + digest,
        expired: false,
        archive_download_url: 'https://api.github.com/repos/QGPHST/wuthering-waves-axis/actions/artifacts/18324014917/zip',
        workflow_run: { id: 52952730417, repository_id: 1496169714, head_repository_id: 1496169714, head_sha: head }
      },
      packageVersion: '1.2.0',
      lockVersion: '1.2.0',
      lockRootVersion: '1.2.0',
      notesExists: true,
      notesSize: 100,
      headSha: head,
      tagCommit: head
    };
  }

  {
    const sha = '1'.repeat(40);
    const okResult = Verify.evaluatePublishInputs(publishBase(sha));
    check('合法固定输入通过并输出发布参数',
      okResult.ok === true && okResult.mode === 'release-publish' && okResult.reason === 'pinned_artifact_verified' &&
      okResult.version === '1.2.0' && okResult.tag === 'v1.2.0' && okResult.sha === sha &&
      okResult.runId === '52952730417' && okResult.artifactId === '18324014917' &&
      okResult.artifactSha256 === 'a'.repeat(64), JSON.stringify(okResult.errors));

    const cases = [
      ['非 workflow_dispatch 事件被拒绝', c => { c.eventName = 'push'; }, 'event_not_allowed'],
      ['非官方仓库被拒绝', c => { c.repository = 'someone/other'; }, 'repository_not_official'],
      ['非稳定标签被拒绝', c => { c.tag = 'v1.2.0-beta.1'; }, 'tag_not_stable'],
      ['分支引用派发被拒绝', c => { c.ref = 'refs/heads/main'; c.refType = 'branch'; c.refName = 'main'; }, 'not_tag_dispatch'],
      ['标签名与派发引用不一致被拒绝', c => { c.ref = 'refs/tags/v1.2.1'; }, 'not_tag_dispatch'],
      ['检出提交与派发提交不一致被拒绝', c => { c.headSha = '2'.repeat(40); }, 'checkout_sha_mismatch'],
      ['标签指向其它提交被拒绝', c => { c.tagCommit = '3'.repeat(40); }, 'tag_commit_mismatch'],
      ['package.json 版本与标签不一致被拒绝', c => { c.packageVersion = '1.2.1'; }, 'version_mismatch'],
      ['lockfile 版本不一致被拒绝', c => { c.lockRootVersion = '1.2.1'; }, 'lockfile_mismatch'],
      ['缺少发布说明被拒绝', c => { c.notesExists = false; c.notesSize = 0; }, 'release_notes_missing'],
      ['run_id 非数字被拒绝', c => { c.runId = '../52952730417'; }, 'run_id_invalid'],
      ['artifact_id 非数字被拒绝', c => { c.artifactId = '18324014917x'; }, 'artifact_id_invalid'],
      ['摘要不是 64 位小写十六进制被拒绝', c => { c.artifactSha256 = 'A'.repeat(64); }, 'artifact_digest_invalid'],
      ['缺少运行元数据被拒绝', c => { c.run = null; }, 'run_missing'],
      ['运行 ID 与输入不一致被拒绝', c => { c.run.id = 1; }, 'run_id_mismatch'],
      ['运行工作流不是 release.yml 被拒绝', c => { c.run.path = '.github/workflows/other.yml'; }, 'run_workflow_mismatch'],
      ['运行事件不是 workflow_dispatch 被拒绝', c => { c.run.event = 'push'; }, 'run_event_mismatch'],
      ['运行未成功完成被拒绝', c => { c.run.conclusion = 'failure'; }, 'run_not_successful'],
      ['运行提交与派发提交不一致被拒绝', c => { c.run.head_sha = '4'.repeat(40); }, 'run_commit_mismatch'],
      ['运行不属于官方仓库被拒绝', c => { c.run.repository.full_name = 'x/y'; }, 'run_repository_mismatch'],
      ['缺少附件元数据被拒绝', c => { c.artifact = null; }, 'artifact_missing'],
      ['附件 ID 与输入不一致被拒绝', c => { c.artifact.id = 42; }, 'artifact_id_mismatch'],
      ['附件名不是 release-files 被拒绝', c => { c.artifact.name = 'other-files'; }, 'artifact_name_mismatch'],
      ['附件过期被拒绝', c => { c.artifact.expired = true; }, 'artifact_expired'],
      ['附件摘要与输入不一致被拒绝', c => { c.artifact.digest = 'sha256:' + 'b'.repeat(64); }, 'artifact_digest_mismatch'],
      ['附件所属运行与输入不一致被拒绝', c => { c.artifact.workflow_run.id = 7; }, 'artifact_run_mismatch'],
      ['附件所属提交与派发提交不一致被拒绝', c => { c.artifact.workflow_run.head_sha = '5'.repeat(40); }, 'artifact_commit_mismatch'],
      ['附件下载地址不是固定官方地址被拒绝', c => { c.artifact.archive_download_url = 'https://evil.example/artifact.zip'; }, 'artifact_download_url']
    ];
    for (const [name, mutate, code] of cases) {
      const ctx = publishBase(sha);
      mutate(ctx);
      const result = Verify.evaluatePublishInputs(ctx);
      check(name, result.ok === false && result.mode === 'blocked' && hasCode(result, code),
        '实际 ' + JSON.stringify(result.errors.map(item => item.code)));
    }
  }

  {
    const repoInfo = initSyntheticRepo('1.2.0', 'v1.2.0', '# WWAxis 1.2.0 合成发布说明\n');
    const digest = 'c'.repeat(64);
    const runJson = path.join(tmpRoot, 'publish-run.json');
    const artifactJson = path.join(tmpRoot, 'publish-artifact.json');
    fs.writeFileSync(runJson, JSON.stringify({
      id: 52952730417, path: '.github/workflows/release.yml', event: 'workflow_dispatch',
      status: 'completed', conclusion: 'success', head_sha: repoInfo.head, run_attempt: 1,
      repository: { id: 1496169714, full_name: 'QGPHST/wuthering-waves-axis' },
      head_repository: { id: 1496169714, full_name: 'QGPHST/wuthering-waves-axis' }
    }), 'utf8');
    fs.writeFileSync(artifactJson, JSON.stringify({
      id: 18324014917, name: 'release-files', size_in_bytes: 258599089, digest: 'sha256:' + digest,
      expired: false,
      archive_download_url: 'https://api.github.com/repos/QGPHST/wuthering-waves-axis/actions/artifacts/18324014917/zip',
      workflow_run: { id: 52952730417, repository_id: 1496169714, head_repository_id: 1496169714, head_sha: repoInfo.head }
    }), 'utf8');
    const baseEnv = {
      EVENT_NAME: 'workflow_dispatch',
      REF: 'refs/tags/v1.2.0',
      REF_TYPE: 'tag',
      REF_NAME: 'v1.2.0',
      SHA: repoInfo.head,
      REPOSITORY: 'QGPHST/wuthering-waves-axis',
      TAG_INPUT: 'v1.2.0',
      RUN_ID: '52952730417',
      ARTIFACT_ID: '18324014917',
      ARTIFACT_SHA256: digest
    };
    const argsFor = out => ['publish', '--root', repoInfo.repo, '--tag', 'v1.2.0',
      '--run-id', '52952730417', '--artifact-id', '18324014917', '--artifact-sha256', digest,
      '--run-json', runJson, '--artifact-json', artifactJson, '--output', out];
    const outFile = path.join(tmpRoot, 'publish-output.txt');
    const okRun = runCli(argsFor(outFile), { env: baseEnv });
    const okOutput = fs.existsSync(outFile) ? fs.readFileSync(outFile, 'utf8') : '';
    const okKv = {};
    okOutput.split(/\r?\n/).forEach(line => {
      const idx = line.indexOf('=');
      if (idx > 0) okKv[line.slice(0, idx)] = line.slice(idx + 1);
    });
    check('publish CLI 合法输入退出 0 并写出发布参数',
      okRun.status === 0 && okKv.ok === 'true' && okKv.version === '1.2.0' &&
      okKv.tag === 'v1.2.0' && okKv.sha === repoInfo.head && okKv.artifact_sha256 === digest,
      okRun.stderr || okRun.stdout);

    const badOut = path.join(tmpRoot, 'publish-output-bad.txt');
    const badRun = runCli(['publish', '--root', repoInfo.repo, '--tag', 'v1.2.0',
      '--run-id', '52952730417', '--artifact-id', '18324014917', '--artifact-sha256', 'd'.repeat(64),
      '--run-json', runJson, '--artifact-json', artifactJson, '--output', badOut], { env: baseEnv });
    const badOutput = fs.existsSync(badOut) ? fs.readFileSync(badOut, 'utf8') : '';
    check('publish CLI 摘要不一致退出 1 且 ok=false',
      badRun.status === 1 && badRun.stderr.includes('artifact_digest_mismatch') &&
      badOutput.includes('ok=false') && badOutput.includes('version=\n'), badRun.stderr || badRun.stdout);
  }

  {
    await artifactCase('未签清单在 requireSignature 下被拒绝（signature_missing）',
      null, 'signature_missing', { verify: () => ({ requireSignature: true }) });
    const fx = await buildFixture({ version: '1.1.0' });
    const expected = ['WWAxis-1.1.0-setup.exe', 'WWAxis-1.1.0-setup.exe.blockmap',
      'WWAxis-1.1.0-portable.exe', 'WWAxis-1.1.0-source.zip', 'latest.yml', 'release-notes.md'];
    const exact = await Verify.verifyArtifacts({ distDir: fx.dir, version: '1.1.0', expectedFiles: expected });
    check('expectedFiles 与目录完全一致时通过', exact.ok === true, JSON.stringify(exact.errors));
    fs.writeFileSync(path.join(fx.dir, 'extra.txt'), 'unexpected', 'utf8');
    const extra = await Verify.verifyArtifacts({ distDir: fx.dir, version: '1.1.0', expectedFiles: expected });
    check('产物目录出现未预期文件被拒绝', extra.ok === false && hasCode(extra, 'unexpected_file'),
      JSON.stringify(extra.errors.map(item => item.code)));
    fs.unlinkSync(path.join(fx.dir, 'extra.txt'));
    const missing = await Verify.verifyArtifacts({
      distDir: fx.dir, version: '1.1.0', expectedFiles: expected.concat(['WWAxis-1.1.0-setup.exe.sha256'])
    });
    check('产物目录缺少预期文件被拒绝', missing.ok === false && hasCode(missing, 'expected_file_missing'),
      JSON.stringify(missing.errors.map(item => item.code)));
  }

  /* ---------- 清理与汇总 ---------- */

  fs.rmSync(tmpRoot, { recursive: true, force: true });

  console.log('\n' + '-'.repeat(56));
  console.log('更新产物校验器 / 候选发布工作流单测: ' + (pass + fail) + ' 项 · 通过 ' + pass + ' · 失败 ' + fail);
  if (fail) {
    console.log('失败项:');
    failures.forEach(name => console.log('  - ' + name));
    console.log('-'.repeat(56));
    process.exitCode = 1;
  } else {
    console.log('全部通过');
    console.log('-'.repeat(56));
  }
}

main().catch(err => {
  try { fs.rmSync(tmpRoot, { recursive: true, force: true }); } catch (cleanupErr) { /* 忽略清理失败 */ }
  console.error('测试运行异常:', err);
  process.exitCode = 1;
});
