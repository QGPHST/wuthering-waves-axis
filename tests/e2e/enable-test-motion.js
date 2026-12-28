'use strict';

// 这些用例检查动画过程。固定测试页的媒体偏好，避免继承运行器的辅助功能设置。
module.exports = async function enableTestMotion(win) {
  const client = win.webContents.debugger;
  client.attach('1.3');
  await client.sendCommand('Emulation.setEmulatedMedia', {
    features: [{ name: 'prefers-reduced-motion', value: 'no-preference' }]
  });
};
