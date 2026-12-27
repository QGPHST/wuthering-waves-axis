#!/usr/bin/env node
'use strict';

// CSP-3 independent validation launcher: runs tests/csp3/validate.js inside Electron.
// Test-only. Uses project SDL3.dll + Koffi via validate.js.

const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..', '..');
const ELECTRON = require('electron');

if (!fs.existsSync(path.join(ROOT, 'build', 'gamepad', 'SDL3.dll')) || !fs.existsSync(path.join(ROOT, 'node_modules', 'koffi'))) {
  console.error('请检查 build/gamepad/SDL3.dll 和项目依赖 Koffi。');
  process.exit(2);
}

const env = Object.assign({}, process.env);
delete env.ELECTRON_RUN_AS_NODE;
const result = spawnSync(ELECTRON, [path.join(__dirname, 'validate.js')], {
  cwd: ROOT,
  env,
  stdio: 'inherit'
});
if (result.error) {
  console.error(result.error.message);
  process.exit(1);
}
process.exit(result.status === null ? 1 : result.status);