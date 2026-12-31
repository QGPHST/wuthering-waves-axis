'use strict';
/* uiohook-isolated 生产入口（uiohook-napi 兼容替换包）。
 * 加载本包构建产物 build/Release/uiohook_isolated.node；
 * 不加载任何 prebuilds/ 旧预编译文件，不导出合成/诊断接口。 */

const path = require('node:path');
const { createFacade, EventType } = require('./lib/facade.js');
const UiohookKey = require('./lib/uiohook-key.js');

const bindingPath = path.join(__dirname, 'build', 'Release', 'uiohook_isolated.node');
const addon = require(bindingPath);
const facade = createFacade(addon);

function buildInfo() {
  const info = addon.buildInfo();
  return Object.assign({}, info, {
    packageVersion: require('./package.json').version,
    bindingPath
  });
}

module.exports = {
  uIOhook: facade.uIOhook,
  EventType,
  UiohookKey,
  buildInfo,
  __wwaxisIsolated: true
};
