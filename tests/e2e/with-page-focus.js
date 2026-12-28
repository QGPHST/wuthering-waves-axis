'use strict';

// 仅模拟测试页所在窗口处于前台，输入框仍须通过真实的 focus / blur 事件提交。
module.exports = async function withPageFocus(win, run) {
  const client = win.webContents.debugger;
  const alreadyAttached = client.isAttached();
  if (!alreadyAttached) client.attach('1.3');
  try {
    await client.sendCommand('Emulation.setFocusEmulationEnabled', { enabled: true });
    return await run();
  } finally {
    if (client.isAttached()) {
      // 复用鼠标测试的 CDP 会话，结束时只撤销本次的焦点模拟。
      if (alreadyAttached) await client.sendCommand('Emulation.setFocusEmulationEnabled', { enabled: false });
      else client.detach();
    }
  }
};
