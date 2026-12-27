/* ============================================================
 * IPC 分组 · 云端分享（S3）
 *
 * 通道: cloud-share:status / cloud-share:create / cloud-share:get
 * 仅允许可信主窗口顶层 frame 调用；悬浮窗、文档窗、子 frame
 * 以及任何来源不明的调用都直接抛错（沿用统一 IPC 校验口径）。
 * 渲染进程只能传 payload / code，不能指定 URL、请求头或凭据。
 * ============================================================ */

'use strict';

const { createCloudShareService } = require('../cloud-share/service');

function isTrustedCaller(Windows, event) {
  const main = Windows.getMainWindow();
  if (!main) return false;
  if (typeof main.isDestroyed === 'function' && main.isDestroyed()) return false;
  const contents = main.webContents;
  if (!contents || !event) return false;
  return event.sender === contents && event.senderFrame === contents.mainFrame;
}

module.exports = function registerCloudShareIpc(ctx, options = {}) {
  const { ipcMain, Windows } = ctx;
  // 产品路径不传 options；单测通过 options.service / options.transport 注入替身
  const service = options.service || createCloudShareService(options);

  const guard = handler => (event, ...args) => {
    if (!isTrustedCaller(Windows, event)) throw new Error('仅允许主窗口调用云端分享');
    return handler(...args);
  };

  ipcMain.handle('cloud-share:status', guard(() => service.getStatus()));
  ipcMain.handle('cloud-share:create', guard(payload => service.create(payload)));
  ipcMain.handle('cloud-share:get', guard(code => service.get(code)));

  return { service };
};
