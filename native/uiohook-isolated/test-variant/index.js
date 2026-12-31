'use strict';
/* uiohook-isolated 隔离测试变体入口（仅测试构建，不进生产包）。
 * 与生产共用 lib/facade.js 与 src/isolated_core.c；仅替换为合成工作线程并暴露匿名观测。 */

const path = require('node:path');
const { createFacade, EventType } = require('../lib/facade.js');
const UiohookKey = require('../lib/uiohook-key.js');

const bindingPath = path.join(__dirname, 'build', 'Release', 'uiohook_isolated_test.node');
const addon = require(bindingPath);
const facade = createFacade(addon);

const __obs = {
  push(gen, n) { return addon.push(gen, n); },
  snapshot(gen) { return addon.snapshot(gen); },
  all() { return addon.snapshotAll(); },
  slots(gen) { return addon.slots(gen); },
  slotsUsed(gen) { return addon.slotsUsed(gen); },
  forceSettle(gen, slot, ticket, outcome, reason) { return addon.forceSettle(gen, slot, ticket, outcome, reason); },
  setNextStartFailure(flag) { return addon.setNextStartFailure(!!flag); },
  setDispatchDelay(gen, ms) { return addon.setDispatchDelay(gen, ms); },
  setBarrierDisabled(gen, flag) { return addon.setBarrierDisabled(gen, !!flag); },
  setHandoffDisabled(gen, flag) { return addon.setHandoffDisabled(gen, !!flag); },
  setForceSubmitStatus(gen, code) { return addon.setForceSubmitStatus(gen, code); },
  setFailNextAlloc(gen) { return addon.setFailNextAlloc(gen); },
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
