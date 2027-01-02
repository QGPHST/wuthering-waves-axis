'use strict';

// 1.1.1, reviewed official Electron route. The disclosed limitation concerns
// authentication of externally supplied elevation requests before native
// parsing; it is not an exemption from the remaining source and input checks.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const sha256 = data => crypto.createHash('sha256').update(data).digest('hex');
const readJson = file => JSON.parse(fs.readFileSync(file, 'utf8'));
const norm = file => path.resolve(file).toLowerCase();
function demand(ok, reason) {
  if (!ok) throw Error('Trusted release admission: ' + reason);
}
function exactFile(file) {
  const st = fs.lstatSync(file);
  demand(st.isFile() && !st.isSymbolicLink() && norm(fs.realpathSync.native(file)) === norm(file), 'unexpected file identity');
  return file;
}
function sourceDigest(file) {
  return sha256(fs.readFileSync(exactFile(file), 'utf8').replace(/^\uFEFF/, '').replace(/\r\n/g, '\n'));
}
function x64Pe(bytes) {
  if (bytes.length < 64 || bytes[0] !== 0x4d || bytes[1] !== 0x5a) return false;
  const off = bytes.readUInt32LE(0x3c);
  return off <= bytes.length - 6 && bytes.subarray(off, off + 4).equals(Buffer.from([0x50,0x45,0,0])) &&
    bytes.readUInt16LE(off + 4) === 0x8664;
}
function verifySourceAdmission(root) {
  const input = readJson(exactFile(path.join(root, 'tools', 'trusted-release-inputs.json')));
  demand(input.schema === 'wwaxis-trusted-release-inputs-v1' && input.version === '1.1.1', 'unreviewed input contract');
  const pkg = readJson(exactFile(path.join(root, 'package.json')));
  const lock = readJson(exactFile(path.join(root, 'package-lock.json')));
  demand(pkg.version === input.version && lock.version === input.version && lock.packages?.['']?.version === input.version,
    'product version changed');
  demand(pkg.build?.win?.requestedExecutionLevel === 'asInvoker' && pkg.build.win.signAndEditExecutable !== false &&
    pkg.build.portable?.requestExecutionLevel === 'admin', 'privilege contract changed');
  demand(pkg.build?.publish?.length === 1 && pkg.build.publish[0].provider === 'github' &&
    pkg.build.publish[0].owner === 'QGPHST' && pkg.build.publish[0].repo === 'wuthering-waves-axis', 'update source changed');
  const fuses = { runAsNode:false, enableNodeOptionsEnvironmentVariable:false, enableNodeCliInspectArguments:false,
    enableEmbeddedAsarIntegrityValidation:true, onlyLoadAppFromAsar:true };
  demand(Object.entries(fuses).every(([key,value]) => pkg.build?.electronFuses?.[key] === value), 'fuses changed');
  demand(input.electron.version === '45.7.0' && input.electron.archiveSha256 ===
    '911cf1d9f6f0af55971f53a3e316b5c22706eaba6c54095f976446932c3cfd82', 'official Electron identity changed');
  for (const [name,expected] of Object.entries(input.packages)) {
    const actual = lock.packages?.['node_modules/' + name];
    demand(actual?.version === expected.version && actual.resolved === expected.resolved &&
      actual.integrity === expected.integrity, 'lock identity changed: ' + name);
  }
  demand(input.native.version === '1.5.5-wwaxis.4' &&
    pkg.optionalDependencies?.['uiohook-napi'] === 'file:' + input.native.tarball, 'native input dependency changed');
  const tar = fs.readFileSync(exactFile(path.join(root, input.native.tarball)));
  demand('sha512-' + crypto.createHash('sha512').update(tar).digest('base64') ===
    lock.packages['node_modules/uiohook-napi'].integrity, 'native tarball integrity changed');
  // Match the exact reviewed production boundary sources. Existing CI also
  // checks behavior, source structure, actual packed PE roles and ASAR.
  demand(Object.keys(input.sources).length >= 35, 'incomplete reviewed source inventory');
  for (const [rel,expected] of Object.entries(input.sources)) {
    demand(sourceDigest(path.join(root, rel)) === expected, 'reviewed source changed: ' + rel);
  }
  return input;
}
function verifyRuntimeFiles(dir, expected) {
  demand(fs.lstatSync(dir).isDirectory() && norm(fs.realpathSync.native(dir)) === norm(dir), 'unexpected Electron dist root');
  const seen = new Set();
  function walk(folder, prefix) {
    for (const entry of fs.readdirSync(folder, { withFileTypes:true })) {
      const target = path.join(folder, entry.name);
      const rel = prefix ? prefix + '/' + entry.name : entry.name;
      const real = fs.lstatSync(target);
      demand(!real.isSymbolicLink() && norm(fs.realpathSync.native(target)) === norm(target), 'linked Electron input: ' + rel);
      if (real.isDirectory()) walk(target, rel);
      else {
        demand(real.isFile() && Object.prototype.hasOwnProperty.call(expected, rel) && !seen.has(rel),
          'unknown Electron input: ' + rel);
        demand(sha256(fs.readFileSync(target)) === expected[rel], 'Electron file drift: ' + rel);
        seen.add(rel);
      }
    }
  }
  walk(dir, '');
  demand(seen.size === Object.keys(expected).length, 'missing official Electron files');
}
function verifyReleaseAdmission(root) {
  const input = verifySourceAdmission(root);
  const modules = path.join(root, 'node_modules');
  for (const [name,expected] of Object.entries(input.packages)) {
    const pkg = readJson(exactFile(path.join(modules, name, 'package.json')));
    demand(pkg.version === expected.version, 'installed package drift: ' + name);
  }
  const overrides = ['ELECTRON_OVERRIDE_DIST_PATH','ELECTRON_CUSTOM_DIR','ELECTRON_CUSTOM_FILENAME',
    'ELECTRON_MIRROR','ELECTRON_NIGHTLY_MIRROR','ELECTRON_SKIP_BINARY_DOWNLOAD','ELECTRON_INSTALL_PLATFORM',
    'ELECTRON_INSTALL_ARCH','ELECTRON_RUN_AS_NODE','NODE_OPTIONS','NODE_PATH'];
  for (const key of overrides) demand(!process.env[key], 'unsupported build override: ' + key);
  const electron = path.join(modules, 'electron');
  const dist = path.join(electron, 'dist');
  const checksums = readJson(exactFile(path.join(electron, 'checksums.json')));
  demand(checksums[input.electron.archive] === input.electron.archiveSha256 &&
    fs.readFileSync(exactFile(path.join(electron, 'path.txt')), 'utf8').trim() === 'electron.exe' &&
    fs.readFileSync(exactFile(path.join(dist, 'version')), 'utf8').trim() === input.electron.version,
    'official Electron package metadata mismatch');
  // Archive hash is the official release metadata, and file hashes were
  // observed in the prior matching installed distribution. Check all bytes
  // before electron-builder copies/edits the official runtime.
  verifyRuntimeFiles(dist, input.electron.files);
  demand(x64Pe(fs.readFileSync(exactFile(path.join(dist, 'electron.exe')))), 'Electron is not x64 PE');
  const nativeRoot = path.join(modules, 'uiohook-napi');
  const bin = fs.readFileSync(exactFile(path.join(nativeRoot, 'build', 'Release', 'uiohook_isolated.node')));
  demand(x64Pe(bin) && bin.includes(Buffer.from(input.native.sourceHash, 'ascii')) &&
    !fs.existsSync(path.join(nativeRoot, 'prebuilds')) &&
    !fs.existsSync(path.join(nativeRoot, 'build', 'Release', 'uiohook_napi.node')), 'isolated production native input mismatch');
  console.log('Trusted release input admission: official Electron distribution, source identities, isolated .4; runtime UAC and origin restriction not proved');
  return input;
}
module.exports = { verifySourceAdmission, verifyReleaseAdmission };
