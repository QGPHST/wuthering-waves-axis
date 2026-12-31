'use strict';
/* uiohook-isolated worker-control 隔离测试入口（仅测试构建，不进生产包）。
 * 与生产共用 lib/facade.js、src/isolated_core.c 与 src/uiohook_worker_real.c；
 * 仅用 test-variant/substitute_hook.c 替换 libuiohook 的 hook_* 符号，
 * 不链接 libuiohook、不安装真实系统钩子。 */

const path = require('node:path');
const { createFacade, EventType } = require('../lib/facade.js');
const UiohookKey = require('../lib/uiohook-key.js');

const bindingPath = path.join(__dirname, 'build', 'Release', 'uiohook_isolated_workerctrl_test.node');
const addon = require(bindingPath);
const facade = createFacade(addon);

const __obs = {
  snapshot(gen) { return addon.snapshot(gen); },
  all() { return addon.snapshotAll(); },
  slots(gen) { return addon.slots(gen); },
  slotsUsed(gen) { return addon.slotsUsed(gen); },
  setDispatchDelay(gen, ms) { return addon.setDispatchDelay(gen, ms); },
  setBarrierDisabled(gen, flag) { return addon.setBarrierDisabled(gen, !!flag); },
  setHandoffDisabled(gen, flag) { return addon.setHandoffDisabled(gen, !!flag); },
  forceSettle(gen, slot, ticket, outcome, reason) { return addon.forceSettle(gen, slot, ticket, outcome, reason); },
  subSetNextRunStatus(v) { return addon.subSetNextRunStatus(v); },
  subSetStopStatus(v) { return addon.subSetStopStatus(v); },
  subSetStopHangs(v) { return addon.subSetStopHangs(v); },
  subSetEmitBeforeExit(v) { return addon.subSetEmitBeforeExit(v); },
  subSetNeverEnabled(v) { return addon.subSetNeverEnabled(v); },
  subSetStartDelay(v) { return addon.subSetStartDelay(v); },
  subUnhang() { return addon.subUnhang(); },
  subReset() { return addon.subReset(); },
  subEmit(n) { return addon.subEmit(n); },
  pendingUnconfirmed() { return typeof addon.pendingUnconfirmed === 'function' ? addon.pendingUnconfirmed() : -1; },
  stopGen(gen) { return addon.stop(gen); },
  subSetFailJoin(v) { return typeof addon.subSetFailJoin === 'function' ? addon.subSetFailJoin(v) : null; },
  currentGen() { return facade.uIOhook.currentGen(); },
  buildInfo() { return addon.buildInfo(); }
};

module.exports = {
  uIOhook: facade.uIOhook,
  EventType,
  UiohookKey,
  buildInfo: () => Object.assign({}, addon.buildInfo(), { packageVersion: require('../package.json').version, bindingPath }),
  __wwaxisIsolated: true,
  __obs
};
