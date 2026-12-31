#!/usr/bin/env node
/* ============================================================
 * R7 · 更新签名与正式更新合同（一次性内存合成 Ed25519 密钥）
 *
 * 仅验证项目既有签名/验签接口与 tools/sign-update.cjs 的功能正确性：
 *  - 合成密钥只存在于本进程内存与临时 PEM 变量，不写盘、不接触正式私钥；
 *  - 不生成任何对生产公钥有效的正式发行签名；
 *  - 不修改生产公钥；全部文件均为临时目录中的合成字节。
 * 运行: node tests/unit/update-signing.test.js
 * ============================================================ */

'use strict';

const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..', '..');
const Signature = require(path.join(ROOT, 'desktop', 'update', 'signature.js'));
const Constants = require(path.join(ROOT, 'desktop', 'update', 'constants.js'));
const SignTool = require(path.join(ROOT, 'tools', 'sign-update.cjs'));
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
  const same = Object.is(actual, expected) || JSON.stringify(actual) === JSON.stringify(expected);
  check(name, same, '期望 ' + JSON.stringify(expected) + '，实际 ' + JSON.stringify(actual));
}

function section(title) {
  console.log('\n' + title);
}

function sha256Hex(buffer) {
  return crypto.createHash('sha256').update(buffer).digest('hex');
}

function sha512Base64(buffer) {
  return crypto.createHash('sha512').update(buffer).digest('base64');
}

const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'wwaxis-update-signing-'));
let seq = 0;

const keyA = crypto.generateKeyPairSync('ed25519');
const keyB = crypto.generateKeyPairSync('ed25519');
const pemA = keyA.privateKey.export({ type: 'pkcs8', format: 'pem' });
const pubA = keyA.publicKey.export({ type: 'spki', format: 'der' }).toString('base64');
const pubB = keyB.publicKey.export({ type: 'spki', format: 'der' }).toString('base64');
const rsaKey = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
const rsaPem = rsaKey.privateKey.export({ type: 'pkcs8', format: 'pem' });

function unsignedLatest(version, setup, overrides) {
  const o = overrides || {};
  const name = `WWAxis-${version}-setup.exe`;
  const sha512 = o.sha512 === undefined ? sha512Base64(setup) : o.sha512;
  const url = o.url === undefined ? name : o.url;
  const size = o.size === undefined ? setup.length : o.size;
  const lines = [
    `version: ${o.version === undefined ? version : o.version}`,
    'files:',
    `  - url: ${url}`,
    `    sha512: ${sha512}`,
    `    size: ${size}`
  ];
  if (o.twoFiles) {
    lines.push('  - url: other.exe', `    sha512: ${sha512}`, `    size: ${size}`);
  }
  lines.push(`path: ${o.path === undefined ? name : o.path}`);
  lines.push(`sha512: ${o.topSha512 === undefined ? sha512 : o.topSha512}`);
  lines.push("releaseDate: '2026-12-31T00:00:00.000Z'");
  return lines.join('\n') + '\n';
}

function buildRelease(version, options) {
  const o = options || {};
  const dir = path.join(tmpRoot, 'release-' + (++seq));
  fs.mkdirSync(dir, { recursive: true });
  const setup = Buffer.from(o.setup || ('MZ synthetic installer ' + version + ' ' + 'S'.repeat(4096)));
  const blockmap = Buffer.from('synthetic-blockmap-' + version);
  const portable = Buffer.from('MZ synthetic portable ' + version);
  const source = Buffer.concat([Buffer.from([0x50, 0x4b, 0x03, 0x04]), Buffer.from('synthetic source ' + version)]);
  fs.writeFileSync(path.join(dir, `WWAxis-${version}-setup.exe`), setup);
  fs.writeFileSync(path.join(dir, `WWAxis-${version}-setup.exe.blockmap`), blockmap);
  fs.writeFileSync(path.join(dir, `WWAxis-${version}-portable.exe`), portable);
  fs.writeFileSync(path.join(dir, `WWAxis-${version}-source.zip`), source);
  const latest = unsignedLatest(version, setup, o.latest || {});
  fs.writeFileSync(path.join(dir, 'latest.yml'), latest, 'utf8');
  return { dir, setup, blockmap, portable, source, latest, version };
}

function snapshot(dir) {
  const out = {};
  for (const name of fs.readdirSync(dir).sort()) {
    const full = path.join(dir, name);
    if (fs.lstatSync(full).isFile()) out[name] = sha256Hex(fs.readFileSync(full));
  }
  return out;
}

function expectThrow(fn) {
  try {
    fn();
    return null;
  } catch (err) {
    return err;
  }
}

async function main() {
  /* ============================================================
   * 1. 签名字段与客户端读取字段一致
   * ============================================================ */
  section('1. 签名消息字段与客户端读取字段');

  const candidate = {
    version: '1.2.0',
    filename: 'WWAxis-1.2.0-setup.exe',
    size: 12345,
    sha512: sha512Base64(Buffer.from('x'))
  };
  eq('签名消息为固定域分隔数组（v1 协议）',
    Signature.message(candidate).toString('utf8'),
    JSON.stringify(['WWAxis/windows-x64/setup/v1', '1.2.0', 'WWAxis-1.2.0-setup.exe', 12345, candidate.sha512]));
  check('消息字段顺序固定：version / filename / size / sha512',
    Signature.message(candidate).toString('utf8').indexOf('1.2.0') <
    Signature.message(candidate).toString('utf8').indexOf('WWAxis-1.2.0-setup.exe'));

  /* ============================================================
   * 2. 合成密钥签名：安装包字节不变、清单只增加签名首行、sha256 准确
   * ============================================================ */
  section('2. 合成密钥正常签名');

  const fx = buildRelease('1.2.0');
  const before = snapshot(fx.dir);
  const sig = crypto.sign(null, Signature.message({
    version: '1.2.0', filename: 'WWAxis-1.2.0-setup.exe', size: fx.setup.length, sha512: sha512Base64(fx.setup)
  }), keyA.privateKey).toString('base64');
  check('合成签名格式满足客户端校验正则', /^[A-Za-z0-9+/]{86}==$/.test(sig));
  check('合成签名可被对应合成公钥验证', Signature.verify({
    version: '1.2.0', filename: 'WWAxis-1.2.0-setup.exe', size: fx.setup.length, sha512: sha512Base64(fx.setup)
  }, sig, pubA) === true);

  SignTool.signRelease(fx.dir, '1.2.0', pemA, pubA);
  const after = snapshot(fx.dir);
  check('安装包 setup.exe 字节签名前后不变', after['WWAxis-1.2.0-setup.exe'] === before['WWAxis-1.2.0-setup.exe']);
  check('blockmap / 便携版 / 源码包字节签名前后不变',
    after['WWAxis-1.2.0-setup.exe.blockmap'] === before['WWAxis-1.2.0-setup.exe.blockmap'] &&
    after['WWAxis-1.2.0-portable.exe'] === before['WWAxis-1.2.0-portable.exe'] &&
    after['WWAxis-1.2.0-source.zip'] === before['WWAxis-1.2.0-source.zip']);
  const signedText = fs.readFileSync(path.join(fx.dir, 'latest.yml'), 'utf8');
  check('已签清单仅在原文前增加一行 wwaxisSignature',
    signedText === 'wwaxisSignature: "' + sig + '"\n' + fx.latest &&
    signedText.slice(signedText.indexOf('\n') + 1) === fx.latest);
  const parsed = yaml.load(signedText, { schema: yaml.JSON_SCHEMA });
  check('已签清单签名首行可被 YAML 解析且字段与原清单一致',
    parsed.wwaxisSignature === sig && parsed.version === '1.2.0' &&
    parsed.path === 'WWAxis-1.2.0-setup.exe' && parsed.sha512 === sha512Base64(fx.setup) &&
    Array.isArray(parsed.files) && parsed.files.length === 1 &&
    parsed.files[0].size === fx.setup.length);
  check('已签清单签名经对应公钥验签通过，经其它公钥/生产公钥拒绝',
    Signature.verify({ version: '1.2.0', filename: 'WWAxis-1.2.0-setup.exe', size: fx.setup.length, sha512: sha512Base64(fx.setup) },
      parsed.wwaxisSignature, pubA) === true &&
    Signature.verify({ version: '1.2.0', filename: 'WWAxis-1.2.0-setup.exe', size: fx.setup.length, sha512: sha512Base64(fx.setup) },
      parsed.wwaxisSignature, pubB) === false &&
    Signature.verify({ version: '1.2.0', filename: 'WWAxis-1.2.0-setup.exe', size: fx.setup.length, sha512: sha512Base64(fx.setup) },
      parsed.wwaxisSignature) === false);
  const sumText = fs.readFileSync(path.join(fx.dir, 'WWAxis-1.2.0-setup.exe.sha256'), 'utf8');
  eq('setup.exe.sha256 内容准确（SHA-256 + 双空格 + 文件名 + 换行）',
    sumText, sha256Hex(fx.setup) + '  WWAxis-1.2.0-setup.exe\n');
  check('setup.exe.sha256 与实际安装包摘要一致', sumText.split('  ')[0] === sha256Hex(fx.setup));

  /* 签名覆盖字段的绑定关系 */
  const good = { version: '1.2.0', filename: 'WWAxis-1.2.0-setup.exe', size: fx.setup.length, sha512: sha512Base64(fx.setup) };
  check('版本、文件名、长度、SHA-512 任一被篡改即验签失败',
    Signature.verify(Object.assign({}, good, { version: '1.2.1' }), parsed.wwaxisSignature, pubA) === false &&
    Signature.verify(Object.assign({}, good, { filename: 'WWAxis-1.2.0-portable.exe' }), parsed.wwaxisSignature, pubA) === false &&
    Signature.verify(Object.assign({}, good, { size: good.size + 1 }), parsed.wwaxisSignature, pubA) === false &&
    Signature.verify(Object.assign({}, good, { sha512: sha512Base64(Buffer.from('other')) }), parsed.wwaxisSignature, pubA) === false);
  check('畸形签名（长度/字符/非 base64）一律验签失败',
    Signature.verify(good, 'not-a-signature', pubA) === false &&
    Signature.verify(good, 'A'.repeat(86) + '==', pubA) === false &&
    Signature.verify(good, null, pubA) === false &&
    Signature.verify(good, sig, 'not-a-key') === false);

  /* 已签清单不会被误当成未签清单重复处理 */
  {
    const beforeRepeat = snapshot(fx.dir);
    const err = expectThrow(() => SignTool.signRelease(fx.dir, '1.2.0', pemA, pubA));
    check('已签名清单再次签名被拒绝（不会重复签名或覆盖）',
      !!err && /must match|EEXIST/.test(err.message), err && err.message);
    eq('重复签名失败后目录字节完全不变', snapshot(fx.dir), beforeRepeat);
  }

  /* ============================================================
   * 3. 失败不生成可错误发布的残缺状态
   * ============================================================ */
  section('3. 失败路径不产生残缺可发布状态');

  function failureCase(title, options, mutate, expectPattern) {
    const f = buildRelease('1.2.0', options);
    if (mutate) mutate(f);
    const snap = snapshot(f.dir);
    const err = expectThrow(() => SignTool.signRelease(f.dir, '1.2.0', options && options.pem, options && options.pub));
    const unchanged = JSON.stringify(snapshot(f.dir)) === JSON.stringify(snap);
    check(title, !!err && expectPattern.test(err.message) && unchanged,
      (err ? err.message : '未抛错') + ' unchanged=' + unchanged);
  }

  failureCase('缺少私钥时拒绝且不写任何文件',
    { pem: '', pub: pubA }, null, /Missing WWAXIS_UPDATE_PRIVATE_KEY/);
  failureCase('非 Ed25519 私钥被拒绝且不写任何文件',
    { pem: rsaPem, pub: pubA }, null, /Expected Ed25519/);
  failureCase('公钥不匹配时拒绝且不写任何文件',
    { pem: pemA, pub: pubB }, null, /Update public key mismatch/);
  failureCase('清单版本与参数不一致时拒绝且不写任何文件',
    { pem: pemA, pub: pubA, latest: { version: '1.2.1' } }, null, /must match/);
  failureCase('清单文件名与安装包不一致时拒绝且不写任何文件',
    { pem: pemA, pub: pubA, latest: { url: 'WWAxis-1.2.0-portable.exe', path: 'WWAxis-1.2.0-portable.exe' } }, null, /must match/);
  failureCase('清单大小与安装包不一致时拒绝且不写任何文件',
    { pem: pemA, pub: pubA, latest: { size: 1 } }, null, /must match/);
  failureCase('清单 SHA-512 与安装包不一致时拒绝且不写任何文件',
    { pem: pemA, pub: pubA, latest: { sha512: sha512Base64(Buffer.from('wrong')) } }, null, /must match/);
  failureCase('清单顶层 sha512 与文件项不一致时拒绝且不写任何文件',
    { pem: pemA, pub: pubA, latest: { topSha512: sha512Base64(Buffer.from('wrong')) } }, null, /must match/);
  failureCase('清单含多个文件项时拒绝且不写任何文件',
    { pem: pemA, pub: pubA, latest: { twoFiles: true } }, null, /must match/);
  failureCase('清单 path 与安装包不一致时拒绝且不写任何文件',
    { pem: pemA, pub: pubA, latest: { path: 'other.exe' } }, null, /must match/);

  {
    const f = buildRelease('1.2.0');
    const errInvalidVersion = expectThrow(() => SignTool.signRelease(f.dir, 'v1.2.0', pemA, pubA));
    check('非严格 x.y.z 版本被拒绝', !!errInvalidVersion && /Invalid release version/.test(errInvalidVersion.message));
  }
  {
    const f = buildRelease('1.2.0');
    const signedManifest = 'wwaxisSignature: "AAAA"\n' + f.latest;
    fs.writeFileSync(path.join(f.dir, 'latest.yml'), signedManifest, 'utf8');
    const snap = snapshot(f.dir);
    const err = expectThrow(() => SignTool.signRelease(f.dir, '1.2.0', pemA, pubA));
    check('已带签名字段的清单被拒绝（不重复处理）',
      !!err && /must match/.test(err.message) && JSON.stringify(snapshot(f.dir)) === JSON.stringify(snap));
  }
  {
    const f = buildRelease('1.2.0');
    const sumPath = path.join(f.dir, 'WWAxis-1.2.0-setup.exe.sha256');
    fs.writeFileSync(sumPath, 'sentinel\n', 'utf8');
    const snap = snapshot(f.dir);
    const err = expectThrow(() => SignTool.signRelease(f.dir, '1.2.0', pemA, pubA));
    check('已存在 setup.exe.sha256 时独占创建失败且清单保持未签',
      !!err && err.code === 'EEXIST' && JSON.stringify(snapshot(f.dir)) === JSON.stringify(snap));
  }
  {
    const f = buildRelease('1.2.0');
    const result = spawnSync(process.execPath, [path.join(ROOT, 'tools', 'sign-update.cjs'), f.dir, '1.2.0'], {
      encoding: 'utf8',
      env: Object.assign({}, process.env, { WWAXIS_UPDATE_PRIVATE_KEY: pemA }),
      timeout: 30000
    });
    const snap = snapshot(f.dir);
    check('CLI 使用合成私钥时因生产公钥不匹配而拒绝（生产公钥保持固定）',
      result.status !== 0 && /Update public key mismatch/.test(result.stderr || '') &&
      !Object.prototype.hasOwnProperty.call(snap, 'WWAxis-1.2.0-setup.exe.sha256') &&
      snap['latest.yml'] === sha256Hex(Buffer.from(f.latest, 'utf8')),
      (result.stderr || '').slice(0, 200));
  }

  /* ============================================================
   * 4. 正常签名与合法更新保持有效
   * ============================================================ */
  section('4. 正常签名与合法更新保持有效');

  {
    const f = buildRelease('1.2.0');
    SignTool.signRelease(f.dir, '1.2.0', pemA, pubA);
    const text = fs.readFileSync(path.join(f.dir, 'latest.yml'), 'utf8');
    const doc = yaml.load(text, { schema: yaml.JSON_SCHEMA });
    const cand = { version: doc.version, filename: doc.path, size: doc.files[0].size, sha512: doc.sha512 };
    check('签名后清单可被合法更新流程验签并核对安装包实际摘要',
      doc.wwaxisSignature !== undefined && Signature.verify(cand, doc.wwaxisSignature, pubA) === true &&
      doc.sha512 === sha512Base64(fs.readFileSync(path.join(f.dir, 'WWAxis-1.2.0-setup.exe'))) &&
      doc.files[0].size === fs.statSync(path.join(f.dir, 'WWAxis-1.2.0-setup.exe')).size);
    check('setup.exe.sha256 文件名与常量一致',
      fs.existsSync(path.join(f.dir, Constants.setupFileName('1.2.0') + '.sha256')));
  }

  /* ---------- 汇总 ---------- */

  fs.rmSync(tmpRoot, { recursive: true, force: true });

  console.log('\n' + '-'.repeat(56));
  console.log('更新签名合成验证: ' + (pass + fail) + ' 项 · 通过 ' + pass + ' · 失败 ' + fail);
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
  try { fs.rmSync(tmpRoot, { recursive: true, force: true }); } catch (err2) { /* ignore */ }
  console.error('测试运行异常:', err);
  process.exitCode = 1;
});
