'use strict';
/* 生成 uiohook-isolated 生产构建身份：
 *  - native/uiohook-isolated/src/build_id.h（编译期常量 ISO_BUILD_SOURCE_HASH）
 *  - native/uiohook-isolated/expected-build.json（校验器比对基准）
 * 仅本地离线执行；不修改任何依赖安装。 */

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');
const PKG = path.join(ROOT, 'native', 'uiohook-isolated');

const SOURCE_FILES = [
  'src/isolated_core.h',
  'src/isolated_core.c',
  'src/addon.c',
  'src/napi_helpers.h',
  'src/napi_helpers.c',
  'src/uiohook_worker_real.c',
  'binding.gyp',
  'lib/facade.js',
  'lib/uiohook-key.js',
  'index.js',
  'install-native.cjs'
];

function sha256File(p) {
  return crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');
}

function walk(dir) {
  const out = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...walk(full));
    else out.push(full);
  }
  return out.sort();
}

const files = {};
for (const rel of SOURCE_FILES) {
  files[rel] = sha256File(path.join(PKG, rel));
}
const libDir = path.join(PKG, 'libuiohook');
const libFiles = walk(libDir);
const libLines = libFiles.map(f => `${path.relative(PKG, f).replace(/\\/g, '/')}:${sha256File(f)}`).join('\n');
const libuiohookDigest = crypto.createHash('sha256').update(libLines).digest('hex');

const manifestLines = Object.entries(files).map(([k, v]) => `${k}:${v}`).join('\n');
const sourceHash = crypto.createHash('sha256').update(manifestLines).digest('hex');

const header = [
  '/* 自动生成：由 tools/update-native-build-id.cjs 写入，请勿手工编辑 */',
  '#ifndef ISO_BUILD_ID_H',
  '#define ISO_BUILD_ID_H',
  `#define ISO_BUILD_SOURCE_HASH "${sourceHash}"`,
  '#endif',
  ''
].join('\n');
fs.writeFileSync(path.join(PKG, 'src', 'build_id.h'), header, 'utf8');

const pkgJson = JSON.parse(fs.readFileSync(path.join(PKG, 'package.json'), 'utf8'));
const expected = {
  schema: 'wwaxis-uiohook-isolated',
  api: 2,
  variant: 'production',
  packageName: pkgJson.name,
  packageVersion: pkgJson.version,
  sourceHash,
  libuiohookDigest,
  files
};
fs.writeFileSync(path.join(PKG, 'expected-build.json'), JSON.stringify(expected, null, 2) + '\n', 'utf8');
console.log('sourceHash', sourceHash);
console.log('libuiohookDigest', libuiohookDigest);
