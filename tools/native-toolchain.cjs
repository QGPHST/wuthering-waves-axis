'use strict';
/* R8-D2：输出原生构建工具链信息（脱敏：仅版本/相对入口，不输出环境变量或凭据）。
 * 供 CI 与 release 验证构建记录实际使用的 Node/npm/node-gyp/Python/VS/SDK/架构。 */

const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..');

function runVersion(cmd, args) {
  const line = [cmd, ...args].join(' ');
  const r = process.platform === 'win32'
    ? spawnSync(line, { encoding: 'utf8', shell: true })
    : spawnSync(cmd, args, { encoding: 'utf8' });
  if (r.error || r.status !== 0) return null;
  const text = String(r.stdout || r.stderr || '').trim();
  return text.split(/\r?\n/).filter(Boolean)[0] || null;
}

function nodeGypInfo() {
  const entry = path.join(root, 'node_modules', 'node-gyp', 'bin', 'node-gyp.js');
  const pkgPath = path.join(root, 'node_modules', 'node-gyp', 'package.json');
  let version = null;
  try { version = JSON.parse(fs.readFileSync(pkgPath, 'utf8')).version; } catch (_) { /* missing */ }
  return { version, entry: path.relative(root, entry).replace(/\\/g, '/'), exists: fs.existsSync(entry) };
}

function visualStudioVersion() {
  const vswhere = 'C:\\Program Files (x86)\\Microsoft Visual Studio\\Installer\\vswhere.exe';
  if (!fs.existsSync(vswhere)) return null;
  const r = spawnSync(vswhere, ['-latest', '-products', '*', '-requires', 'Microsoft.Component.MSBuild', '-property', 'installationVersion'], { encoding: 'utf8' });
  if (r.error || r.status !== 0) return null;
  const line = String(r.stdout || '').trim().split(/\r?\n/).filter(Boolean)[0];
  return line || null;
}

function windowsSdkVersion() {
  const dir = 'C:\\Program Files (x86)\\Windows Kits\\10\\Include';
  try {
    const versions = fs.readdirSync(dir).filter(n => /^\d+\.\d+\.\d+/.test(n)).sort();
    return versions.length ? versions[versions.length - 1] : null;
  } catch (_) {
    return null;
  }
}

function pythonVersion() {
  return runVersion('python', ['--version']) || runVersion('py', ['-3', '--version']);
}

const gyp = nodeGypInfo();
const info = {
  platform: process.platform,
  arch: process.arch,
  node: process.version,
  npm: runVersion('npm', ['--version']),
  nodeGyp: gyp,
  python: pythonVersion(),
  visualStudio: visualStudioVersion(),
  windowsSdk: windowsSdkVersion()
};
console.log('WWAXIS_NATIVE_TOOLCHAIN ' + JSON.stringify(info));

if (!gyp.exists || gyp.version !== '12.4.0') {
  console.error('[native-toolchain] 项目 node-gyp 必须为 12.4.0 且实际可解析；当前: ' + JSON.stringify(gyp));
  process.exit(1);
}
