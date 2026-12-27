'use strict';

// 只在受管的 Electron 测试主进程中安装。成功路径不抓图。
const { app, BrowserWindow } = require('electron');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

let pending;
function capture() {
  if (pending || !app.isReady()) return;
  const windows = BrowserWindow.getAllWindows().filter(win => !win.isDestroyed()).slice(0, 3);
  if (!windows.length) return;
  pending = Promise.all(windows.map(async win => {
    const id = win.id;
    for (const delay of [0, 100, 300]) {
      if (delay) await new Promise(resolve => setTimeout(resolve, delay));
      if (win.isDestroyed()) return;
      try {
        const image = await win.webContents.capturePage();
        if (image.isEmpty()) throw Error('窗口尚无画面');
        fs.writeFileSync(path.join(os.tmpdir(), 'failure-' + id + '.png'), image.toPNG());
        return;
      } catch (err) {
        if (delay === 300) console.warn('[test-temp] 截图失败 ' + err.message);
      }
    }
  }));
}

// 有些套件在退出之前已销毁窗口，首次断言失败时就请求截图。
for (const key of ['log', 'error', 'warn']) {
  const original = console[key];
  console[key] = (...args) => {
    original(...args);
    if (typeof args[0] === 'string' && /^\s*[✗✘❌]/u.test(args[0])) capture();
  };
}
const exit = app.exit.bind(app);
let exiting = false;
app.exit = code => {
  if (exiting) return;
  if (!code) return exit(code);
  exiting = true;
  capture();
  if (!pending) return exit(code);
  const timeout = setTimeout(() => exit(code), 1500);
  pending.finally(() => { clearTimeout(timeout); exit(code); });
};

process.argv.splice(1, 1);
require(path.resolve(process.argv[1]));
