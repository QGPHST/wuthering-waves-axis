/* 使用真实 BrowserWindow、Tray、菜单和 IPC。测试使用独立目录和计时模式，不注册全局快捷键。 */
'use strict';

const { app, Tray } = require('electron');
const fs = require('fs');
const path = require('path');
const os = require('os');
const assert = require('assert/strict');
const { once } = require('events');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'wwaxis-tray-'));
app.setPath('userData', path.join(tmp, 'profile'));
process.env.WW_AXIS_DATA_DIR = path.join(tmp, 'data');
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
let passed = 0;
function check(name, value) {
  assert.ok(value, name);
  console.log('  ✓ ' + name);
  passed++;
}

async function waitFor(condition, label) {
  for (let i = 0; i < 100; i++) {
    if (await condition()) return;
    await sleep(50);
  }
  throw new Error('等待超时 ' + label);
}

async function run() {
  const { createAppServer } = require('../../server/server');
  const Windows = require('../../desktop/window-manager');
  const Settings = require('../../desktop/settings');
  const { createRuntimeController } = require('../../desktop/runtime-controller');
  const register = require('../../desktop/ipc/register-all');
  const backend = await createAppServer({ port: 0 });
  Settings.init();
  Settings.patch({ inputFollow: { enabled: false } });
  Windows.init(backend.port);
  const sendToOverlay = (name, value) => {
    const overlay = Windows.getOverlayWindow();
    if (overlay && !overlay.isDestroyed()) overlay.webContents.send(name, value);
  };
  const controller = createRuntimeController({ Settings, Windows, sendToOverlay });
  controller.initRuntime();
  controller.applyInputFollow(false);
  const { createDataGuard } = require('../../desktop/update-data');
  const dataGuard = createDataGuard({
    userDataDir: app.getPath('userData'), storeDir: backend.storeDir, appVersion: app.getVersion(),
    port: backend.port, originalPort: backend.port
  });
  const { tray } = register({ app, backend, controller, sendToOverlay, dataGuard });
  Windows.setVisibilityHook(() => tray.refreshMenu());
  let icon, menu;
  const setMenu = Tray.prototype.setContextMenu;
  Tray.prototype.setContextMenu = function (value) {
    icon = this;
    menu = value;
    return setMenu.call(this, value);
  };
  const win = Windows.createMainWindow();
  tray.attach(win);
  const js = code => win.webContents.executeJavaScript(code);
  const click = selector => js('document.querySelector(' + JSON.stringify(selector) + ').click()');
  const action = name => click('[data-close-action="' + name + '"]');
  const setPreference = async value => {
    await js(`(() => {
      const select = document.getElementById('set-close-action');
      select.value = '${value}';
      select.dispatchEvent(new Event('change', { bubbles: true }));
    })()`);
    await waitFor(() => Settings.get().app.closeAction === value, '更新关闭偏好');
  };
  const dialog = () => js('document.getElementById("window-close-choice").open');
  const item = id => menu.getMenuItemById(id);
  const invoke = id => item(id).click(item(id), null, {});
  const hide = async () => {
    await click('#win-close');
    await waitFor(dialog, '关闭选择');
    await action('tray');
    await waitFor(() => !win.isVisible(), '最小化到托盘');
  };
  await once(win.webContents, 'did-finish-load');
  await waitFor(() => js('!!document.querySelector(".char-item")'), '主界面');
  check('托盘测试窗口已接入临时存档', await js("UpdateData.getStatus().bridged && UpdateData.getStatus().state === 'ready'"));
  await js(`document.querySelector('#modal-firstrun.on #firstrun-start')?.click();
    AppShell.showPage('editor'); Timeline.clear(); true`);
  await click('#win-close');
  await waitFor(dialog, '点击关闭');
  win.close();
  check('点叉和重复关闭只弹出一个选择框', await dialog() && !icon && win.isVisible());
  if (process.env.TRAY_SCREENSHOT) {
    await sleep(300);
    fs.writeFileSync(process.env.TRAY_SCREENSHOT, (await win.webContents.capturePage()).toPNG());
  }
  await click('#remember-close-action');
  win.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'Escape' });
  win.webContents.sendInputEvent({ type: 'keyUp', keyCode: 'Escape' });
  await waitFor(async () => !(await dialog()), 'Esc 取消');
  check('取消后保留主窗口', win.isVisible() && !icon);
  win.close();
  await waitFor(dialog, '系统关闭');
  check('勾选后取消不保存，重新打开时默认不勾选', Settings.get().app.closeAction === 'ask' &&
    await js('!document.getElementById("remember-close-action").checked'));
  await action('cancel');
  await hide();
  const initial = icon;
  check('主窗口收起后创建品牌托盘和三个菜单项', !icon.isDestroyed() &&
    menu.items.filter(i => i.type !== 'separator').length === 3 && item('overlay').label === '打开悬浮窗');
  invoke('overlay');
  await waitFor(() => win.isVisible(), '空轴返回主窗口');
  await waitFor(() => js('AppDialogs.isOpen()'), '空轴提示');
  check('空轴不误开上次悬浮窗', !Windows.getStatus().visible);
  await click('#ui-dialog-ok');
  await click('#win-close');
  await waitFor(dialog, '未勾选时再次询问');
  await click('#remember-close-action');
  await action('tray');
  await waitFor(() => !win.isVisible(), '记住最小化');
  Settings.init();
  invoke('main');
  await waitFor(() => js('document.getElementById("set-close-action").value === "tray"'), '设置同步');
  await click('#win-close');
  await waitFor(() => !win.isVisible(), '直接收起');
  check('重新读取偏好后点叉直接收起，不再询问', !(await dialog()) && Settings.get().app.closeAction === 'tray');
  invoke('main');
  await setPreference('ask');
  await js(`App.applyTeam(['yinlin','changli','jiyan']);
    Timeline.load({ startupSteps: [{type:'switch', to:'yinlin'}],
      loopSteps: [{type:'skill', charId:'yinlin', action:'resonance'}] });
    Timeline.setStepDuration('loop',0,2.4); true`);
  // 上一次拉伸到 77%，在悬浮窗尚未创建时改成相邻的 75% 档。
  Settings.patch({ overlay: { width: 755, height: 154, scale: 0.77 } });
  await js('window.wwDesktop.setOverlayScale(0.75)');
  await hide();
  invoke('overlay');
  await waitFor(() => Windows.getStatus().visible && !Windows.getOverlayWindow().webContents.isLoading(), '托盘打开悬浮窗');
  const axis = Windows.getCurrentAxis();
  check('悬浮窗未打开时修改缩放，首次打开采用最新宽度', Math.abs(Windows.getOverlayWindow().getBounds().width - 735) <= 3);
  check('读取当前双段和最新编辑，主窗口保持隐藏', !win.isVisible() &&
    axis.startupSteps.length === 1 && axis.loopSteps[0].duration === 2.4 && item('overlay').label === '关闭悬浮窗');
  invoke('main');
  await waitFor(() => win.isVisible(), '菜单还原');
  check('还原同一主窗口，保留撤销记录和悬浮窗', await js('Timeline.canUndo()') && Windows.getStatus().visible);
  // 同时打开两个真实窗口，走产品中的设置页、防抖、IPC 和调整面板。
  const overlay = Windows.getOverlayWindow();
  const panel = code => overlay.webContents.executeJavaScript(code);
  await js('AppShell.showPage("settings"); true');
  await waitFor(() => js('!document.getElementById("set-scale").disabled'), '设置页可用');
  await waitFor(() => panel('document.getElementById("overlay-root").classList.contains("editing")'), '悬浮窗可调整');
  await panel('document.getElementById("btn-adjust").click()');
  await js(`const scaleSlider = document.getElementById('set-scale');
    scaleSlider.value = '0.85';
    scaleSlider.dispatchEvent(new Event('input', { bubbles: true }))`);
  await waitFor(() => panel('document.getElementById("adj-scale-val").textContent === "85%"'), '主窗口缩放同步到悬浮窗');
  check('从主窗口修改缩放时，已展开的调整面板同步刻度和标签', await panel(`
    !document.getElementById('adjust-panel').hidden && document.getElementById('slider-scale').value === '85'
  `) && Math.abs(overlay.getBounds().width - 833) <= 3);
  await panel(`const scaleSlider = document.getElementById('slider-scale');
    scaleSlider.value = '95';
    scaleSlider.dispatchEvent(new Event('input', { bubbles: true }))`);
  await waitFor(() => js('document.getElementById("set-scale-value").textContent === "95%"'), '悬浮窗缩放同步到主窗口');
  check('在调整面板改缩放后设置页同步，保持当前轴和撤销记录', await js(`
    document.getElementById('set-scale').value === '0.95' && Timeline.canUndo()
  `) && Windows.getCurrentAxis().loopSteps[0].duration === 2.4);
  overlay.setSize(755, 154);
  await waitFor(() => js('document.getElementById("set-scale-value").textContent === "77%"'), '边缘拉伸同步到主窗口');
  await sleep(300);
  check('非整档宽度在两窗显示实际百分比，未回写成最近的 5% 刻度',
    await panel('document.getElementById("adj-scale-val").textContent === "77%"') &&
    Settings.get().overlay.scale === 0.77 && Math.abs(overlay.getBounds().width - 755) <= 3);
  await js('AppShell.showPage("editor"); true');
  await hide();
  check('再次收起不重复创建图标，不关闭悬浮窗', initial === icon && Windows.getStatus().visible);
  invoke('overlay');
  await waitFor(() => !Windows.getStatus().visible, '关闭悬浮窗');
  check('关闭悬浮窗后菜单恢复打开，主窗口仍收起', item('overlay').label === '打开悬浮窗' && !win.isVisible());
  icon.emit('click');
  await waitFor(() => win.isVisible(), '左键还原');
  await js('window.wwDesktop.setLanguage("en")');
  check('语言变化后托盘菜单同步刷新', item('main').label === 'Open WWAxis');
  check('关闭后不会因首帧回调重新打开悬浮窗', !Windows.getStatus().visible && item('overlay').label === 'Open overlay');
  await hide();
  invoke('overlay');
  await waitFor(() => Windows.getStatus().visible, '再次打开悬浮窗');
  app.once('will-quit', () => {
    controller.dispose();
    backend.server.close();
    check('真正退出时两个窗口和托盘均已销毁', win.isDestroyed() && !Windows.getOverlayWindow() && icon.isDestroyed());
    console.log('托盘集成测试: ' + passed + ' 项 · 通过 ' + passed + ' · 失败 0');
  });
  if (process.argv.includes('--window-quit')) {
    invoke('main');
    win.close();
    await waitFor(dialog, '直接退出');
    await click('#remember-close-action');
    app.once('before-quit', () => {
      Settings.init();
      check('真正退出前已保存退出偏好', Settings.get().app.closeAction === 'quit');
    });
    await action('quit');
  } else if (process.argv.includes('--remembered-quit')) {
    invoke('main');
    await setPreference('quit');
    Settings.init();
    await click('#win-close');
  } else invoke('quit');
}

setTimeout(() => { console.error('托盘测试退出超时'); app.exit(1); }, 45000).unref();
app.whenReady().then(run).catch(err => { console.error(err); app.exit(1); });
