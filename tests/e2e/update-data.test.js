/* 真实主窗口和 preload，使用临时存档，拦截更新器与应用重启。 */
'use strict';
const { app } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const assert = require('node:assert/strict');
const { createDataGuard } = require('../../desktop/update-data');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'wwaxis-update-window-'));
const userDataDir = path.join(tmp, 'profile');
app.setPath('userData', userDataDir);
process.env.WW_AXIS_DATA_DIR = path.join(tmp, 'data');
let passed = 0;
function check(label, condition) {
  assert.ok(condition, label);
  console.log('  ✓ ' + label);
  passed++;
}

async function run() {
  const { createAppServer } = require('../../server/server');
  const Windows = require('../../desktop/window-manager');
  const Settings = require('../../desktop/settings');
  const { createRuntimeController } = require('../../desktop/runtime-controller');
  const auto = require('../../desktop/auto-update');
  const register = require('../../desktop/ipc/register-all');
  const backend = await createAppServer({ port: 0 });
  const options = { userDataDir, port: backend.port, appVersion: app.getVersion(), storeDir: backend.storeDir };
  const dataGuard = createDataGuard(options);
  const key = 'wuthering_axis_draft_v1';
  const original = { startupSteps: [{ type: 'note', text: 'before' }], loopSteps: [] };
  const theme = { preset: 'custom', bg: '#abc123', accent: '#b4691f' };
  await dataGuard.bootstrap({ port: 3789, snapshot: { keys: {
    [key]: JSON.stringify(original), wuthering_axis_settings_v1: JSON.stringify({ theme })
  } } });
  Settings.init();
  Settings.patch({ inputFollow: { enabled: false } });
  Windows.init(backend.port);
  const sendToOverlay = () => {};
  const controller = createRuntimeController({ Settings, Windows, sendToOverlay });
  controller.initRuntime();
  let callbacks;
  auto.init = arg => { callbacks = arg; };
  let relaunches = 0;
  let quits = 0;
  // 原生 Electron App 方法必须接收到真实 app，不能从原型继承后以替身调用。
  const testApp = {
    getPath(name) {
      assert.equal(name, 'userData', '只允许访问测试用户资料路径');
      const result = app.getPath(name);
      assert.equal(path.resolve(result), path.resolve(userDataDir), '用户资料路径必须留在独立测试目录');
      return result;
    },
    getVersion: () => app.getVersion(),
    isPackaged: app.isPackaged,
    on: (...args) => app.on(...args),
    once: (...args) => app.once(...args),
    relaunch: () => { relaunches++; },
    quit: () => { quits++; }
  };
  const services = register({ app: testApp, backend, controller, sendToOverlay, dataGuard });
  services.ensureAutoUpdate();
  const win = Windows.createMainWindow();
  const js = code => win.webContents.executeJavaScript(code);
  async function wait(expr) {
    for (let i = 0; i < 120; i++) {
      if (await js(expr)) return;
      await new Promise(resolve => setTimeout(resolve, 50));
    }
    throw new Error('等待超时 ' + expr);
  }
  await wait("document.getElementById('update-data-panel')?.hidden === false");
  check('跨端口恢复主题无需二次启动', await js("Theme.get().bg === '#abc123'"));
  check('跨端口恢复后再读取草稿', await js("UpdateData.getStatus().state === 'ready' && Storage.getDraft().startupSteps[0]?.text === 'before'"));
  await js("localStorage.setItem('wwaxis_timeline_pps', '83'); UpdateData.flush()");
  await new Promise(resolve => setTimeout(resolve, 600));
  check('跨端口回填旧草稿且缺引导标记时不再弹首次使用', await js("!document.querySelector('#modal-firstrun.on')"));
  const archive = () => JSON.parse(fs.readFileSync(dataGuard.paths.archive, 'utf8')).payload.data.keys;
  check('原生 Storage 写入持续同步', archive().wwaxis_timeline_pps === '83');
  const request = () => callbacks.prepareInstall({ version: '1.1.1' });
  await js("document.querySelector('.app').classList.add('pr-playing')");
  check('跟练期间拒绝更新', (await request()).errorCode === 'busy');
  await js("document.querySelector('.app').classList.remove('pr-playing'); window.originalSave = Storage.saveDraft; Storage.saveDraft = () => false; true");
  check('草稿写入失败时拒绝安装', (await request()).errorCode === 'save');
  await wait('!document.body.inert');
  check('写入失败未留下待升级标志', !await dataGuard.getPendingUpgrade());
  await js("Storage.saveDraft = window.originalSave; Timeline.load({ startupSteps: [{ type: 'note', text: 'last edit' }], loopSteps: [] })");
  const prepared = await request();
  check('真实握手完成且窗口暂停编辑', prepared.ok && await js('document.body.inert'));
  check('末次编辑不丢失', JSON.parse(archive()[key]).startupSteps[0]?.text === 'last edit');
  const pending = await dataGuard.getPendingUpgrade();
  check('待升级备份可校验', pending?.toVersion === '1.1.1' && (await dataGuard.verifyBackup(pending.backupId)).ok);
  callbacks.onInstallError({ errorCode: 'install' });
  await wait('!document.body.inert');
  check('旧版不得误清待升级记录', (await js('UpdateData.confirmStartup()')).errorCode === 'version_mismatch');
  await js("document.getElementById('archive-refresh').click()");
  await wait("document.querySelectorAll('#archive-list button').length >= 2");
  check('设置中展示校验和恢复入口', await js("document.getElementById('archive-list').textContent.includes('恢复并退出')"));
  await js("AppShell.confirmDialog = async () => false; document.querySelectorAll('#archive-list button')[1].click()");
  check('取消恢复不退出、不重启', !quits && !relaunches && !await js('document.body.inert'));
  await js("AppShell.confirmDialog = async () => true; document.querySelectorAll('#archive-list button')[1].click()");
  await wait("document.body.inert && AppUpdateData.isFrozen()");
  for (let i = 0; i < 100 && !quits; i++) await new Promise(resolve => setTimeout(resolve, 40));
  check('确认恢复请求一次正常退出、不直接重启，旧窗口写入被冻结', quits === 1 && relaunches === 0 && dataGuard.describeArchive().pendingHydrate);
  const reload = await createDataGuard(options).bootstrap({ snapshot: { keys: {} } });
  check('模拟下一次启动强制回填', reload.action === 'hydrate' && reload.force && JSON.parse(reload.snapshot.keys[key]).startupSteps[0].text === 'last edit');
  controller.dispose();
  await backend.close();
  console.log('更新存档集成测试: ' + passed + ' 项 · 通过 ' + passed + ' · 失败 0');
  app.exit(0);
}

setTimeout(() => app.exit(1), 35000).unref();
app.whenReady().then(run).catch(err => { console.error(err); app.exit(1); });
