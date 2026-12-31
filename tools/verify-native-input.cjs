'use strict';
/* W2B 原生输入模块生产接入校验（构建门禁）。
 * 校验实际安装的 uiohook-napi 为本地隔离构建包（uiohook-isolated）：
 *  - package.json / package-lock.json 指向 vendor tarball 且完整性一致；
 *  - tarball 不含 prebuilds/旧二进制/测试变体/诊断入口；
 *  - 实际加载的模块路径、构建身份（sourceHash/api/variant）、PE x64 与二进制内嵌身份一致；
 *  - desktop/input-monitor.js 在 Node 下可加载且 available()=true、backend=uiohook-napi；
 *  - electron-builder 打包配置保留 build/Release/uiohook_isolated.node（不被 files 排除）；
 *  - 可选 --unpacked：核对解包区实际二进制身份与缺失旧预编译文件。
 * 用法：node tools/verify-native-input.cjs --root . [--unpacked dist/win-unpacked] [--json]
 */

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const TARBALL_REL = 'vendor/uiohook-napi-1.5.5-wwaxis.3.tgz';
const EXPECTED_BINDING_REL = 'build/Release/uiohook_isolated.node';
const SOURCE_HASH_RE = /^[0-9a-f]{64}$/;

function sha256(buf) { return crypto.createHash('sha256').update(buf).digest('hex'); }
function sha512Base64(buf) { return 'sha512-' + crypto.createHash('sha512').update(buf).digest('base64'); }

function readJson(file) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return null; }
}

/* 极简 tar.gz 解析：读取 gzip 内 tar 头（ustar/GNU），返回条目名列表 */
function listTarballEntries(tgzPath) {
  const zlib = require('node:zlib');
  const buf = zlib.gunzipSync(fs.readFileSync(tgzPath));
  const names = [];
  let off = 0;
  while (off + 512 <= buf.length) {
    const header = buf.subarray(off, off + 512);
    let allZero = true;
    for (let i = 0; i < 512; i += 1) { if (header[i] !== 0) { allZero = false; break; } }
    if (allZero) break;
    let name = header.subarray(0, 100).toString('utf8').replace(/\0.*$/, '');
    const prefix = header.subarray(345, 500).toString('utf8').replace(/\0.*$/, '');
    if (prefix) name = prefix + '/' + name;
    const sizeOctal = header.subarray(124, 136).toString('utf8').replace(/\0.*$/, '').trim();
    const size = parseInt(sizeOctal || '0', 8) || 0;
    if (name) names.push(name);
    off += 512 + Math.ceil(size / 512) * 512;
  }
  return names;
}

function peMachine(file) {
  try {
    const fd = fs.openSync(file, 'r');
    const buf = Buffer.alloc(64);
    fs.readSync(fd, buf, 0, 64, 0);
    fs.closeSync(fd);
    if (buf[0] !== 0x4d || buf[1] !== 0x5a) return 0;
    const peOff = buf.readUInt32LE(0x3c);
    const pe = Buffer.alloc(6);
    const fd2 = fs.openSync(file, 'r');
    fs.readSync(fd2, pe, 0, 6, peOff);
    fs.closeSync(fd2);
    if (pe[0] !== 0x50 || pe[1] !== 0x45 || pe[2] !== 0 || pe[3] !== 0) return 0;
    return pe.readUInt16LE(4);
  } catch { return 0; }
}

function fileContainsAscii(file, text) {
  try {
    return fs.readFileSync(file).includes(Buffer.from(text, 'ascii'));
  } catch { return false; }
}

function verifyNativeInput(options) {
  const opts = options || {};
  const root = path.resolve(opts.root || process.cwd());
  const unpacked = opts.unpacked ? path.resolve(root, opts.unpacked) : null;
  const checks = [];
  const stats = {};
  const check = (name, pass, detail) => {
    checks.push({ name, pass: !!pass, detail: detail === undefined ? '' : String(detail) });
    return !!pass;
  };

  const pkg = readJson(path.join(root, 'package.json')) || {};
  const lock = readJson(path.join(root, 'package-lock.json')) || {};
  const expected = readJson(path.join(root, 'native', 'uiohook-isolated', 'expected-build.json')) || {};
  stats.expected = { schema: expected.schema, api: expected.api, variant: expected.variant, sourceHash: expected.sourceHash };

  check('expected-build.json 有效（schema/api/sourceHash）',
    expected.schema === 'wwaxis-uiohook-isolated' && expected.api === 2 && expected.variant === 'production' &&
    SOURCE_HASH_RE.test(String(expected.sourceHash || '')),
    JSON.stringify(stats.expected));

  /* 1. package.json / lock 依赖指向本地 tarball */
  const dep = (pkg.optionalDependencies || {})['uiohook-napi'];
  const lockRootDep = (((lock.packages || {})[''] || {}).optionalDependencies || {})['uiohook-napi'];
  const lockEntry = ((lock.packages || {})['node_modules/uiohook-napi']) || {};
  check('package.json 可选依赖指向本地隔离包 tarball', dep === 'file:' + TARBALL_REL, String(dep));
  check('package-lock 根依赖与包条目指向同一 tarball',
    lockRootDep === 'file:' + TARBALL_REL && lockEntry.resolved === 'file:' + TARBALL_REL,
    JSON.stringify({ lockRootDep, resolved: lockEntry.resolved }));
  check('package-lock 包版本为隔离构建版本', lockEntry.version === expected.packageVersion, String(lockEntry.version));

  const tgzPath = path.join(root, TARBALL_REL);
  const tgzExists = fs.existsSync(tgzPath);
  check('vendor tarball 存在', tgzExists, TARBALL_REL);
  let tgzBuf = null;
  if (tgzExists) {
    tgzBuf = fs.readFileSync(tgzPath);
    stats.tarball = { bytes: tgzBuf.length, sha256: sha256(tgzBuf), integrity: sha512Base64(tgzBuf) };
    check('package-lock integrity 与 tarball 实际 sha512 一致',
      lockEntry.integrity === stats.tarball.integrity, String(lockEntry.integrity));
    let entries = [];
    try { entries = listTarballEntries(tgzPath); } catch (err) { check('tarball 可解析', false, err.message); }
    const need = ['package/index.js', 'package/binding.gyp', 'package/src/isolated_core.c',
      'package/src/uiohook_worker_real.c', 'package/libuiohook/include/uiohook.h',
      'package/lib/facade.js', 'package/LICENSE', 'package/LICENSE-libuiohook.txt'];
    check('tarball 含重建所需源码与许可证', need.every(n => entries.includes(n)),
      need.filter(n => !entries.includes(n)).join(','));
    const forbidden = entries.filter(n => /test-variant|prebuilds|\/build\/|\.node$|reference-|\.tgz$/.test(n));
    check('tarball 不含测试变体/预编译/构建产物/诊断入口', forbidden.length === 0, forbidden.join(','));
    stats.tarball.entries = entries.length;
  }

  /* 2. 实际安装模块身份 */
  let resolved = '';
  try { resolved = require.resolve('uiohook-napi', { paths: [root] }); } catch { resolved = ''; }
  stats.resolved = resolved;
  const expectInstalled = path.join(root, 'node_modules', 'uiohook-napi', 'index.js');
  check('require("uiohook-napi") 解析到 node_modules/uiohook-napi/index.js',
    resolved && path.resolve(resolved) === path.resolve(expectInstalled), resolved);
  let mod = null;
  if (resolved) {
    try {
      delete require.cache[require.resolve(resolved)];
      mod = require(resolved);
    } catch (err) { check('隔离模块可加载', false, err.message); }
  }
  check('隔离模块标记 __wwaxisIsolated === true', !!mod && mod.__wwaxisIsolated === true);
  let info = null;
  if (mod && typeof mod.buildInfo === 'function') {
    try { info = mod.buildInfo(); } catch (err) { check('buildInfo() 可调用', false, err.message); }
  }
  stats.buildInfo = info;
  check('buildInfo 与 expected-build 身份一致（schema/api/variant/sourceHash/packageVersion）',
    !!info && info.schema === expected.schema && info.api === expected.api && info.variant === 'production' &&
    info.sourceHash === expected.sourceHash && info.packageVersion === expected.packageVersion,
    JSON.stringify(info));
  const binding = info && info.bindingPath ? info.bindingPath : '';
  const bindingOk = binding && path.resolve(binding) === path.resolve(root, 'node_modules', 'uiohook-napi', EXPECTED_BINDING_REL);
  check('实际加载二进制位于 build/Release/uiohook_isolated.node', bindingOk, binding);
  if (binding && fs.existsSync(binding)) {
    const bbuf = fs.readFileSync(binding);
    stats.binding = { path: binding, bytes: bbuf.length, sha256: sha256(bbuf), peMachine: '0x' + peMachine(binding).toString(16) };
    check('二进制为 Windows x64 PE', peMachine(binding) === 0x8664, stats.binding.peMachine);
    check('二进制内嵌 expected sourceHash', bbuf.includes(Buffer.from(String(expected.sourceHash || ''), 'ascii')));
  } else {
    check('二进制文件存在', false, binding || '(empty)');
  }
  const installedPkg = readJson(path.join(root, 'node_modules', 'uiohook-napi', 'package.json')) || {};
  check('已安装包版本与 expected 一致', installedPkg.version === expected.packageVersion, String(installedPkg.version));
  check('已安装包无 prebuilds 目录', !fs.existsSync(path.join(root, 'node_modules', 'uiohook-napi', 'prebuilds')));
  check('已安装包无旧 uiohook_napi.node',
    !fs.existsSync(path.join(root, 'node_modules', 'uiohook-napi', 'build', 'Release', 'uiohook_napi.node')));

  /* 3. 生产消费者：input-monitor 守卫与加载 */
  const monitorSrc = fs.existsSync(path.join(root, 'desktop', 'input-monitor.js'))
    ? fs.readFileSync(path.join(root, 'desktop', 'input-monitor.js'), 'utf8') : '';
  check('desktop/input-monitor.js 含 __wwaxisIsolated 拒绝旧模块守卫', monitorSrc.includes('__wwaxisIsolated !== true'));
  check('desktop/input-monitor.js 消费者切换调用原生 handoff 栅栏', monitorSrc.includes('uIOhook.handoff'));
  const probe = spawnSync(process.execPath, ['-e',
    "const m=require('./desktop/input-monitor.js'); const s=m.status(); process.stdout.write(JSON.stringify({available:m.available(),backend:s.backend,reason:s.reason}));"
  ], { cwd: root, encoding: 'utf8', timeout: 30000 });
  let probeOut = null;
  try { probeOut = JSON.parse(probe.stdout || 'null'); } catch { probeOut = null; }
  stats.monitorProbe = probeOut;
  check('desktop/input-monitor.js 在 Node 下可加载且 available()=true、backend=uiohook-napi',
    probe.status === 0 && probeOut && probeOut.available === true && probeOut.backend === 'uiohook-napi',
    JSON.stringify({ status: probe.status, probeOut, stderr: (probe.stderr || '').slice(-300) }));

  /* 4. electron-builder 打包配置 */
  const buildCfg = pkg.build || {};
  const unpackList = Array.isArray(buildCfg.asarUnpack) ? buildCfg.asarUnpack : [];
  const fileList = Array.isArray(buildCfg.files) ? buildCfg.files : [];
  check('asarUnpack 覆盖 node_modules/uiohook-napi/**',
    unpackList.some(p => String(p).includes('node_modules/uiohook-napi/**')), JSON.stringify(unpackList));
  check('files 不再排除 node_modules/uiohook-napi/build/**',
    !fileList.some(p => String(p).startsWith('!') && /node_modules\/uiohook-napi/.test(String(p))), JSON.stringify(fileList.filter(p => /uiohook/.test(String(p)))));

  /* 5. 可选：解包区（dist/win-unpacked）实际二进制 */
  if (unpacked) {
    const unpackedRoot = path.join(unpacked, 'resources', 'app.asar.unpacked');
    const bin = path.join(unpackedRoot, 'node_modules', 'uiohook-napi', EXPECTED_BINDING_REL);
    const binExists = fs.existsSync(bin);
    check('解包区存在 app.asar.unpacked/.../uiohook_isolated.node', binExists, bin);
    if (binExists) {
      const ubuf = fs.readFileSync(bin);
      stats.unpackedBinding = { path: bin, bytes: ubuf.length, sha256: sha256(ubuf), peMachine: '0x' + peMachine(bin).toString(16) };
      check('解包区二进制为 Windows x64 PE', peMachine(bin) === 0x8664, stats.unpackedBinding.peMachine);
      check('解包区二进制内嵌 expected sourceHash', ubuf.includes(Buffer.from(String(expected.sourceHash || ''), 'ascii')));
    }
    check('解包区不含 prebuilds 目录', !fs.existsSync(path.join(unpackedRoot, 'node_modules', 'uiohook-napi', 'prebuilds')));
    check('解包区不含旧 uiohook_napi.node',
      !fs.existsSync(path.join(unpackedRoot, 'node_modules', 'uiohook-napi', 'build', 'Release', 'uiohook_napi.node')));
    const upkg = readJson(path.join(unpackedRoot, 'node_modules', 'uiohook-napi', 'package.json')) || {};
    check('解包区 uiohook-napi 版本与 expected 一致', upkg.version === expected.packageVersion, String(upkg.version));
  }

  const failed = checks.filter(c => !c.pass);
  return { ok: failed.length === 0, root, checks, stats, failed };
}

function main() {
  const argv = process.argv.slice(2);
  let root = process.cwd();
  let unpacked = null;
  let json = false;
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === '--root') { root = argv[i + 1]; i += 1; }
    else if (argv[i] === '--unpacked') { unpacked = argv[i + 1]; i += 1; }
    else if (argv[i] === '--json') json = true;
  }
  const report = verifyNativeInput({ root, unpacked });
  if (json) {
    process.stdout.write(JSON.stringify(report, null, 2) + '\n');
  } else {
    for (const c of report.checks) {
      console.log(`${c.pass ? '✓' : '✗'} ${c.name}${c.pass ? '' : '  [' + c.detail + ']'}`);
    }
    console.log(`\n${report.ok ? '原生输入模块校验通过' : '原生输入模块校验失败'}（${report.checks.filter(c => c.pass).length}/${report.checks.length}）`);
  }
  process.exitCode = report.ok ? 0 : 1;
}

if (require.main === module) main();

module.exports = { verifyNativeInput, listTarballEntries, peMachine, TARBALL_REL, EXPECTED_BINDING_REL };
