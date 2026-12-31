'use strict';
/* 隔离 Electron 主进程加载探针：不创建窗口、不启动用户应用、使用临时 userData。
 * 证明生产 desktop/input-monitor.js 在 Electron 主进程中实际加载隔离构建的原生模块。 */

const path = require('node:path');
const os = require('node:os');
const { app } = require('electron');

const root = path.resolve(__dirname, '..', '..', '..');
app.setPath('userData', path.join(os.tmpdir(), 'wwaxis-w2b-electron-probe'));
app.commandLine.appendSwitch('disable-gpu');

const monitor = require(path.join(root, 'desktop', 'input-monitor.js'));
const resolved = require.resolve('uiohook-napi', { paths: [root] });
const mod = require(resolved);
const info = mod.buildInfo();
const status = monitor.status();

process.stdout.write('\n__W2B_ELECTRON__' + JSON.stringify({
  electron: process.versions.electron,
  node: process.versions.node,
  napi: process.versions.napi,
  available: monitor.available(),
  status: { available: status.available, backend: status.backend, reason: status.reason, canStart: status.canStart },
  resolved,
  buildInfo: {
    schema: info.schema, api: info.api, variant: info.variant,
    sourceHash: info.sourceHash, packageVersion: info.packageVersion, bindingPath: info.bindingPath
  }
}) + '\n');

app.whenReady().then(() => { app.exit(0); });
setTimeout(() => app.exit(2), 15000);
