'use strict';
/* 安装期原生构建脚本：仅在 win32 上调用 node-gyp 从源码构建 uiohook_isolated.node。
 * - 不下载预编译二进制、不使用 prebuilds/；
 * - 非 win32 平台直接跳过（该包仅支持 Windows x64 生产环境）；
 * - 优先使用 npm 生命周期注入的 npm_config_node_gyp（npm 自带 node-gyp 入口）；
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

const gypJs = env.npm_config_node_gyp && fs.existsSync(env.npm_config_node_gyp) ? env.npm_config_node_gyp : null;
const result = gypJs
  ? spawnSync(process.execPath, [gypJs, 'rebuild', '--release'], { cwd, env, stdio: 'inherit' })
  : spawnSync('node-gyp', ['rebuild', '--release'], { cwd, env, stdio: 'inherit', shell: true });

if (result.error) {
  console.error('[uiohook-isolated] node-gyp spawn failed:', result.error.message);
  process.exit(1);
}
const code = typeof result.status === 'number' ? result.status : 1;
if (code !== 0) {
  console.error('[uiohook-isolated] node-gyp rebuild failed with exit code', code);
  process.exit(code);
}
process.exit(0);
