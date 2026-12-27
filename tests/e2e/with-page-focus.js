'use strict';

// 仅模拟测试页所在窗口处于前台，输入框仍须通过真实的 focus / blur 事件提交。
module.exports = async function withPageFocus(win, run) {
  const client = win.webContents.debugger;
  client.attach('1.3');
  try {
    await client.sendCommand('Emulation.setFocusEmulationEnabled', { enabled: true });
    return await run();
  } finally {
    if (client.isAttached()) client.detach();
  }
};
