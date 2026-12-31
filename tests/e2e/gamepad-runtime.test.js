'use strict';
const { app } = require('electron');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const assert = require('node:assert/strict');
const { once } = require('node:events');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'wwaxis-csp5-'));
app.setPath('userData', path.join(tmp, 'profile'));
process.env.WW_AXIS_DATA_DIR = path.join(tmp, 'data');
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
let count = 0;
function check(ok, name) {
  assert.ok(ok, name);
  console.log('  ✓ ' + name);
  count++;
}
async function until(fn, name) {
  for (let i = 0; i < 150; i++) {
    if (await fn()) return check(true, name);
    await wait(30);
  }
  throw new Error(name);
}
async function run() {
  const Windows = require('../../desktop/window-manager');
  const Settings = require('../../desktop/settings');
  const { createGamepadService } = require('../../desktop/gamepad/service');
  const { createRuntimeController } = require('../../desktop/runtime-controller');
  const register = require('../../desktop/ipc/register-all');
  const backend = await require('../../server/server').createAppServer({ port: 0 });
  let online = true, trigger = 0;
  const buttons = new Set();
  const sdl = {
    init: () => true, quit() {}, poll() {}, listIds: () => online ? [17] : [],
    describeId: () => ({ type: 6, name: 'Fixture' }), open: id => id, close() {},
    isConnected: () => online, readButton: (_, i) => buttons.has(i), readAxis: (_, i) => i === 5 ? trigger : 0
  };
  const service = createGamepadService({ loadNative: () => ({ ok: true, sdl }) });
  Settings.init();
  Windows.init(backend.port);
  const sendToOverlay = () => {};
  const controller = createRuntimeController({ Settings, Windows, service, sendToOverlay });
  controller.initRuntime();
  const dataGuard = require('../../desktop/update-data').createDataGuard({
    userDataDir: app.getPath('userData'), storeDir: backend.storeDir, appVersion: app.getVersion(),
    port: backend.port, originalPort: backend.port
  });
  const { tray } = register({ app, backend, controller, sendToOverlay, dataGuard,
    recordOptions: { countdownMs: 0 } });
  const win = Windows.createMainWindow();
  const js = code => win.webContents.executeJavaScript(code);
  const click = selector => js('document.querySelector(' + JSON.stringify(selector) + ').click()');
  try {
    await once(win.webContents, 'did-finish-load');
    await until(() => js('!!document.querySelector(\'.char-item\')'), '正式主窗口已载入');
    await wait(600);
    await click('#firstrun-start');
    check(service.status().available === null, '默认键鼠启动不加载 SDL');
    const topbarSource = () => js("document.getElementById('pad-source-select').value");
    const changeSource = value => js(`(() => {
      const select = document.getElementById('pad-source-select');
      select.value = ${JSON.stringify(value)};
      select.dispatchEvent(new Event('change', { bubbles: true }));
    })()`);
    check(await js("!document.getElementById('pad-source').hidden") && await topbarSource() === 'keyboard', '顶栏默认显示键鼠');
    const enabledBefore = Settings.get().inputFollow.enabled;
    for (const source of ['auto', 'mixed', 'gamepad', 'keyboard']) {
      await changeSource(source);
      await until(async () => Settings.get().inputFollow.gamepad.source === source &&
        await js("!document.getElementById('pad-source-select').disabled"), '顶栏保存 ' + source);
    }
    check(service.status().available === null && Settings.get().inputFollow.enabled === enabledBefore,
      '空闲切换不加载 SDL 或修改跟练开关');
    await click('.nav-item[data-page="settings"]');
    await until(() => js('!!document.querySelector(".gp-settings")'), '正式设置页挂载');
    const read = () => js('window.wwDesktop.gamepad.getState()');
    const initial = await read();
    check(initial.devices[0].family === 'playstation', '主进程设备列表经 preload 返回');
    check(initial.settings.source === 'keyboard', '升级默认保持键鼠');
    await click('[data-gp="source"][data-value="gamepad"]');
    await until(() => Settings.get().inputFollow.gamepad.source === 'gamepad', '点击保存输入源');
    await until(async () => await topbarSource() === 'gamepad', '设置页切换同步顶栏');
    await js('document.querySelector(".gp-settings").scrollIntoView({block:"start",behavior:"instant"})');
    await wait(300);
    await click('[data-gp="test-toggle"]');
    await until(() => js('document.querySelectorAll(".gp-test-key svg").length === 16'), '设置页 16 个键帽全部挂载');
    check(await js('document.querySelector(".gp-test-key svg").dataset.family === "playstation"'), '自动设备使用 PS 图例');
    check(await js('document.querySelector(".gp-settings").clientWidth > 0 && !!document.querySelector(".gp-settings svg")'), '正式设置页使用公共 SVG 键帽');
    if (process.env.CSP5_SCREENSHOT_DIR) {
      fs.mkdirSync(process.env.CSP5_SCREENSHOT_DIR, { recursive: true });
      const shot = await win.webContents.capturePage();
      fs.writeFileSync(path.join(process.env.CSP5_SCREENSHOT_DIR, 'settings.png'), shot.toPNG());
    }
    await js('document.querySelector(".gp-test").scrollIntoView({block:"center",behavior:"instant"})');
    trigger = 32767;
    await until(() => js(`document.querySelector('[data-gp="trigger-rt"] i').style.width === '100%'`), 'RT 模拟量经 IPC 更新进度');
    await wait(240);
    if (process.env.CSP5_SCREENSHOT_DIR) {
      fs.writeFileSync(path.join(process.env.CSP5_SCREENSHOT_DIR, 'panel.png'), (await win.webContents.capturePage()).toPNG());
    }
    trigger = 0;
    await click('[data-gp="test-toggle"]');
    await read();
    await js('wwDesktop.gamepad.selectDevice(' + JSON.stringify(initial.devices[0].sessionId) + ')');
    check(await js('wwDesktop.gamepad.save({press:0.1,release:0.8}).then(()=>false,()=>true)'), '主进程拒绝无效阈值');
    check(await js('wwDesktop.gamepad.save({sdlPath:"x"}).then(()=>false,()=>true)'), '主进程拒绝原生路径');
    await js('wwDesktop.gamepad.startTest()');
    check(service.status().testMode, '只读测试开启');
    await js('wwDesktop.gamepad.stopTest()');
    check(service.status().pollMode === 'stopped', '测试停止释放轮询');
    Settings.init();
    check(Settings.get().inputFollow.gamepad.source === 'gamepad', '重读设置源保持');
    check(!JSON.stringify(Settings.get()).includes(initial.devices[0].sessionId), '临时标识未持久化');
    const rt = controller.getRuntime();
    rt.countdownMs = 0;
    rt.load({ team: ['xin'], loopSteps: ['resonance', 'normal', 'echo'].map(action => ({ type: 'skill', action, charId: 'xin' })) });
    rt.start();
    await until(() => rt.state === 'running', '手选设备停止测试后仍能播放');
    check(rt.snapshot().step.pad.family === 'playstation', '实际设备图例解析');
    check(await js('wwDesktop.gamepad.startTest().then(()=>false,()=>true)'), '播放期间禁止面板抢占');
    buttons.add(3);
    await until(() => rt.index === 1, 'SDL 适配器边沿推进播放');
    online = false;
    await until(() => rt.state === 'paused', '断连自动暂停');
    check(rt.index === 1 && service.status().pollMode === 'stopped', '断开原位且停止采样');
    check(await js('wwDesktop.gamepad.selectDevice("").then(()=>true)'), '切回自动选择');
    online = true;
    buttons.add(2);
    rt.resume();
    await wait(140);
    check(rt.index === 1 && rt.state === 'running', '重连已按住的键不推进');
    buttons.clear();
    await wait(60);
    buttons.add(2);
    await until(() => rt.index === 2, '再次按下正常推进');
    rt.stop();
    check(service.status().pollMode === 'stopped', '停止播放不残留轮询');
    buttons.clear();
    const monitor = require('../../desktop/input-monitor');
    const available = monitor.available;
    monitor.available = () => false;
    try {
      const prep = await js('wwDesktop.recordPrepare({team:["xin"],startSlot:1})');
      check(prep.ok && prep.status.phase === 'preparing' && !prep.status.recording,
        '主窗口先打开准备悬浮窗且不启动录制');
      const start = await js('wwDesktop.getRecordStatus().then(s => wwDesktop.recordStart(s.sessionId))');
      check(start.ok && start.status.recording, '无键鼠钩子可经正式 IPC 启动手柄录制');
      await wait(150);
      buttons.add(3);
      await until(() => js('wwDesktop.getRecordStatus().then(s=>s.count===1)'), '模拟手柄按键经设备服务进入录制器');
      buttons.clear();
      const result = await js('wwDesktop.getRecordStatus().then(s => wwDesktop.recordStop(s.sessionId))');
      check(result.steps.length === 1 && result.steps[0].action === 'resonance' &&
        result.steps[0].charId === 'xin' && !('pad' in result.steps[0]), '停止后只返回逻辑动作');
      check(service.status().pollMode === 'stopped', '正式录制停止后释放手柄轮询');
    } finally {
      monitor.available = available;
    }
    if (process.platform === 'win32' && process.arch === 'x64') {
      const native = createGamepadService({ native: { resourcesPath: path.resolve(__dirname, '../../build') } });
      try {
        native.list();
        check(native.status().available === true && !native.status().reason, '正式资源路径加载 SDL3 和 Koffi');
      } finally { native.dispose(); }
    }
    console.log('手柄正式接入集成测试: ' + count + ' 项 · 通过 ' + count + ' · 失败 0');
  } finally {
    controller.dispose();
    tray.dispose?.();
    win.destroy();
    backend.server.close();
  }
}
setTimeout(() => app.exit(1), 45000).unref();
app.whenReady().then(run).then(() => app.exit(0), err => { console.error(err); app.exit(1); });
