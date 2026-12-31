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
   * 8. 候选工作流静态校验
   * ============================================================ */

  section('8. 候选工作流静态校验');

  const workflowText = fs.readFileSync(path.join(ROOT, '.github', 'workflows', 'release.yml'), 'utf8');
  check('生效工作流与审核稿一致', workflowText === fs.readFileSync(CANDIDATE, 'utf8'));
  let doc = null;
  try {
    doc = yaml.load(workflowText);
  } catch (err) {
    doc = null;
  }
  check('候选工作流文件存在且可被 YAML 解析', !!doc && typeof doc === 'object', '解析失败');
  check('候选工作流不含写死的 1.1.0', !workflowText.includes('1.1.0'));
  check('候选工作流不含任何写死的 x.y.z 版本号', !/\b\d+\.\d+\.\d+\b/.test(workflowText),
    (workflowText.match(/\b\d+\.\d+\.\d+\b/g) || []).join(', '));

  if (doc && typeof doc === 'object') {
    const jobs = doc.jobs || {};
    const jobNames = Object.keys(jobs).sort();
    eq('工作流 jobs 为 build/publish/test/verify', jobNames, ['build', 'publish', 'test', 'verify']);

    const triggers = doc.on || doc[true];
    check('触发包含 push 标签 v*.*.*', !!triggers && Array.isArray(triggers.push && triggers.push.tags) &&
      triggers.push.tags.includes('v*.*.*'));
    check('触发包含 workflow_dispatch', !!triggers && Object.prototype.hasOwnProperty.call(triggers, 'workflow_dispatch'));
    eq('顶层权限仅 contents: read', doc.permissions && doc.permissions.contents, 'read');
    check('存在 concurrency 且不取消进行中任务',
      !!doc.concurrency && doc.concurrency['cancel-in-progress'] === false);

    const needsOf = job => {
      const value = job && job.needs;
      return Array.isArray(value) ? value : (value ? [value] : []);
    };
    eq('test 依赖 verify', needsOf(jobs.test), ['verify']);
    eq('build 依赖 verify 与 test', needsOf(jobs.build).slice().sort(), ['test', 'verify']);
    eq('publish 依赖 verify 与 build', needsOf(jobs.publish).slice().sort(), ['build', 'verify']);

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
    check('test 在同一 SHA 上运行 lint / coverage / npm test / perf',
      testRuns.includes('npm run lint') && testRuns.includes('npm run test:coverage') &&
      testRuns.includes('npm test') && testRuns.includes('npm run test:perf'));
    check('test 检出 verify 输出的 SHA',
      JSON.stringify(jobs.test).includes('needs.verify.outputs.sha'));

    /* build job */
    const buildRuns = runsOf(jobs.build);
    const buildText = allTextOf(jobs.build);
    check('build 只在 windows-latest 运行', jobs.build && jobs.build['runs-on'] === 'windows-latest');
    check('build 使用 --publish never 且保留 electronDist 配置',
      buildRuns.includes('--publish never') && buildRuns.includes('--config.electronDist=node_modules/electron/dist') &&
      buildRuns.includes('--win portable nsis'));
    check('build 构建源码包 --head', buildRuns.includes('npm run dist:source -- --head'));
    check('build 调用校验器 artifacts 并挂载 summary/notes-source/unpacked',
      buildRuns.includes('node tools/verify-update-artifacts.mjs artifacts') &&
      buildRuns.includes('--unpacked dist/win-unpacked') &&
      buildRuns.includes('--notes-source') && buildRuns.includes('--summary "$env:GITHUB_STEP_SUMMARY"'));
    check('build 不使用任何发布凭据', !buildText.includes('GH_TOKEN') && !buildText.includes('github.token') &&
      !buildText.includes('secrets.'));
    check('全文不存在 --publish always/onTag 等构建期发布',
      !/--publish\s+(always|onTag|onTagOrDraft)/.test(workflowText));
    check('build 上传制品清单包含安装包/blockmap/便携版/源码包/latest.yml/说明',
      buildRuns.includes('WWAxis-${{ needs.verify.outputs.version }}-setup.exe.blockmap') &&
      buildRuns.includes('portable.exe') && buildRuns.includes('source.zip') &&
      buildRuns.includes('dist/latest.yml') && buildRuns.includes('dist/release-notes.md'));
    check('build 使用版本输出表达式而非硬编码',
      buildRuns.includes('needs.verify.outputs.version') && buildRuns.includes('dist/WWAxis-${{ needs.verify.outputs.version }}-setup.exe'));

    /* publish job */
    const publish = jobs.publish || {};
    eq('仅 publish job 拥有 contents: write 权限', publish.permissions && publish.permissions.contents, 'write');
    check('verify/test/build 均无 contents: write',
      ['verify', 'test', 'build'].every(name => {
        const perms = jobs[name] && jobs[name].permissions;
        return !perms || perms.contents !== 'write';
      }));
    const publishIf = String(publish.if || '').replace(/\s+/g, ' ');
    check('publish if 要求 push 事件', publishIf.includes("github.event_name == 'push'"));
    check('publish if 要求非删除标签', publishIf.includes('github.event.deleted != true'));
    check('publish if 要求 ref_type == tag 且引用匹配 verify 标签',
      publishIf.includes("github.ref_type == 'tag'") &&
      publishIf.includes("github.ref == format('refs/tags/{0}', needs.verify.outputs.tag)"));
    check('publish if 要求 verify publish 输出为 true',
      publishIf.includes("needs.verify.outputs.publish == 'true'"));
    check('publish if 要求 build 成功且官方仓库',
      publishIf.includes("needs.build.result == 'success'") &&
      publishIf.includes("github.repository == 'QGPHST/wuthering-waves-axis'"));

    const publishSteps = publish.steps || [];
    const stepIndex = fragment => publishSteps.findIndex(step => String(step.name || '').includes(fragment));
    const iGuard = stepIndex('Refuse to modify');
    const iCreate = stepIndex('Create draft release');
    const iVerifyDraft = stepIndex('Verify uploaded draft assets');
    const iPublish = stepIndex('Publish verified draft');
    check('publish 步骤顺序：拒绝覆盖 → 复核提交/标签 → 创建草稿并上传 → 核对草稿 → 公开',
      iGuard >= 0 && iCreate > iGuard && iVerifyDraft > iCreate && iPublish > iVerifyDraft,
      `guard=${iGuard} create=${iCreate} verifyDraft=${iVerifyDraft} publish=${iPublish}`);

    const guardRun = iGuard >= 0 ? publishSteps[iGuard].run : '';
    const createRun = iCreate >= 0 ? publishSteps[iCreate].run : '';
    const draftVerifyRun = iVerifyDraft >= 0 ? publishSteps[iVerifyDraft].run : '';
    const publishRun = iPublish >= 0 ? publishSteps[iPublish].run : '';
    const publishRuns = runsOf(publish);

    check('publish 前检查已有 Release 并拒绝覆盖', guardRun.includes('releases?per_page=100') &&
      guardRun.includes('Tag_name') === false && guardRun.includes('already exists') && guardRun.includes('exit 1'));
    check('publish 复核检出提交与远端标签提交一致',
      publishRuns.includes('git rev-parse HEAD') && publishRuns.includes('repos/$REPO/commits/$TAG'));
    check('publish 使用离线依赖校验下载的制品', publishRuns.includes('npm ci --ignore-scripts --omit=optional') &&
      publishRuns.includes('actions/download-artifact@v4') &&
      publishRuns.includes('node tools/verify-update-artifacts.mjs artifacts --dist release'));
    check('publish 以 REST API 创建草稿（draft=true）', createRun.includes('--method POST "repos/$REPO/releases"') &&
      createRun.includes('-F draft=true') && createRun.includes('target_commitish="$SHA"'));
    check('草稿创建阶段不写 make_latest / --latest',
      !createRun.includes('make_latest') && !createRun.includes('--latest'));
    check('publish 逐个上传 6 个资产（setup/sha256/blockmap/portable/source/latest.yml）',
      createRun.includes('https://uploads.github.com/repos/$REPO/releases/$release_id/assets?name=$name') &&
      ['WWAxis-$VERSION-setup.exe.sha256', 'WWAxis-$VERSION-setup.exe', 'WWAxis-$VERSION-setup.exe.blockmap',
        'WWAxis-$VERSION-portable.exe', 'WWAxis-$VERSION-source.zip', 'latest.yml']
        .every(name => createRun.includes(name)));
    check('草稿核对校验资产集合、state、大小与 digest',
      draftVerifyRun.includes('draft-release.json') && draftVerifyRun.includes("asset.state !== 'uploaded'") &&
      draftVerifyRun.includes('asset.size !== local.length') && draftVerifyRun.includes('asset.digest') &&
      draftVerifyRun.includes('sha256:') && draftVerifyRun.includes('-portable.exe') &&
      draftVerifyRun.includes('-source.zip') && draftVerifyRun.includes('latest.yml'));
    check('公开步骤仅对已核对草稿 PATCH draft=false + make_latest=true',
      publishRun.includes('--method PATCH "repos/$REPO/releases/$RELEASE_ID"') &&
      publishRun.includes('-F draft=false') && publishRun.includes('-f make_latest=true'));
    check('公开响应校验 draft/prerelease/tag/html_url/资产数',
      publishRun.includes('release.draft !== false') && publishRun.includes('release.prerelease !== false') &&
      publishRun.includes('release.tag_name !== tag') && publishRun.includes('release.html_url !== expectedUrl') &&
      publishRun.includes('release.assets.length !== 6'));
    check('公开后确认 releases/latest 指向当前标签',
      publishRun.includes('repos/$REPO/releases/latest') && publishRun.includes('latest_tag" != "$TAG"'));
    check('publish 的 GH_TOKEN 仅来自 github.token 环境变量',
      publishSteps.filter(step => step.env && step.env.GH_TOKEN)
        .every(step => step.env.GH_TOKEN === '${{ github.token }}') &&
      publishSteps.some(step => step.env && step.env.GH_TOKEN === '${{ github.token }}'));
    check('仅签名步骤可引用更新私钥且不使用 gh release create',
      (workflowText.match(/secrets\./g) || []).length === 1 &&
      publishSteps.some(step => step.env?.WWAXIS_UPDATE_PRIVATE_KEY === '${{ secrets.WWAXIS_UPDATE_PRIVATE_KEY }}' &&
        step.run.includes('node tools/sign-update.cjs')) && !publishRuns.includes('gh release create') &&
      !/ghp_[A-Za-z0-9]/.test(workflowText));
    check('publish job 的权限声明块内出现 contents: write', /permissions:[\s\S]{0,80}contents: write/.test(workflowText));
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
