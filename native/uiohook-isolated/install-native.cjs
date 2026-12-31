'use strict';
/* 安装期原生构建脚本：仅在 win32 上调用 node-gyp 从源码构建 uiohook_isolated.node。
 * - 不下载预编译二进制、不使用 prebuilds/；
 * - 非 win32 平台直接跳过（该包仅支持 Windows x64 生产环境）；
 * - 优先使用宿主项目锁定的 node-gyp（package-lock.json 中 12.4.0，支持 VS2026），
 *   不再优先使用 npm 生命周期注入的 npm_config_node_gyp（npm 10/Node 22 自带 11.x
 *   不支持 VS2026，且可选依赖安装失败会被 npm 静默移除）；
 * - 仅当项目内找不到合格 node-gyp 时，才接受版本 >= 12 的 npm_config_node_gyp；
 *   找不到可用工具链时明确失败，不依赖全局 node-gyp；
 * - 本地离线构建可通过 npm_config_nodedir 环境变量指向已缓存头文件目录。 */

const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

if (process.platform !== 'win32') {
  process.exit(0);
}

const cwd = __dirname;
const env = Object.assign({}, process.env);
if (!env.PYTHON && process.env.npm_config_python) env.PYTHON = process.env.npm_config_python;

function readGypInfo(gypJs) {
  if (!gypJs || !fs.existsSync(gypJs)) return null;
  try {
    const pkgPath = path.resolve(gypJs, '..', '..', 'package.json');
    const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
    const major = parseInt(String(pkg.version || '').split('.')[0], 10);
    if (!Number.isFinite(major)) return null;
    return { entry: gypJs, version: String(pkg.version), major };
  } catch (_) {
    return null;
  }
}

function projectGypCandidates() {
  const out = [];
  const add = (p) => { if (p && !out.includes(p)) out.push(p); };
  // 安装后位置：<root>/node_modules/uiohook-napi；源码位置：<root>/native/uiohook-isolated
  const rootGuess = path.resolve(__dirname, '..', '..');
  add(path.join(rootGuess, 'node_modules', 'node-gyp', 'bin', 'node-gyp.js'));
  for (const base of [rootGuess, __dirname]) {
    try {
      const pkg = require.resolve('node-gyp/package.json', { paths: [base] });
      add(path.join(path.dirname(pkg), 'bin', 'node-gyp.js'));
    } catch (_) { /* 继续尝试其他候选 */ }
  }
  return out;
}

function displayEntry(entry) {
  const rootGuess = path.resolve(__dirname, '..', '..');
  const rel = path.relative(rootGuess, entry);
  return rel && !rel.startsWith('..') ? rel.replace(/\\/g, '/') : path.basename(entry);
}

function selectGyp() {
  const seen = [];
  for (const candidate of projectGypCandidates()) {
    const info = readGypInfo(candidate);
    if (info) seen.push(info);
    if (info && info.major >= 12) return info;
  }
  const fromNpm = readGypInfo(env.npm_config_node_gyp || '');
  if (fromNpm) seen.push(fromNpm);
  if (fromNpm && fromNpm.major >= 12) return fromNpm;
  const detail = seen.map(s => `${s.version}@${displayEntry(s.entry)}`).join(', ') || 'none';
  console.error('[uiohook-isolated] 未找到可用的项目 node-gyp >= 12（已检查: ' + detail + '）');
  process.exit(1);
}

const gyp = selectGyp();
console.log('[uiohook-isolated] node-gyp=' + gyp.version + ' entry=' + displayEntry(gyp.entry) + ' node=' + process.version + ' platform=' + process.platform + ' arch=' + process.arch);
const result = spawnSync(process.execPath, [gyp.entry, 'rebuild', '--release'], { cwd, env, stdio: 'inherit' });

if (result.error) {
  console.error('[uiohook-isolated] node-gyp spawn failed:', result.error.message);
  process.exit(1);
}
const code = typeof result.status === 'number' ? result.status : 1;
console.log('[uiohook-isolated] node-gyp rebuild exit=' + code);
if (code !== 0) {
  console.error('[uiohook-isolated] node-gyp rebuild failed with exit code', code);
  process.exit(code);
}
process.exit(0);
