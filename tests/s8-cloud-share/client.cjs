'use strict';

const { app } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const { profile } = require('./profile.cjs');
const origin = process.env.S8_BASE_URL;
delete process.env.S8_BASE_URL;
const [mode, root] = process.argv.slice(2);
const create = mode === 'create';
if (app.isPackaged || !['create', 'import'].includes(mode)) throw Error('仅用于 S8 独立源码测试');
const ticket = path.join(root, 'ticket');
const code = create ? null : fs.readFileSync(ticket, 'utf8');
const samples = path.join(__dirname, '../cloud-share/samples');
const payload = fs.readFileSync(path.join(samples, 'payload-long-200.txt'), 'utf8').trim();
const lab = profile(origin, payload, code);
const user = path.join(root, mode);
fs.mkdirSync(user);
app.setPath('userData', user);
process.env.WW_AXIS_DATA_DIR = path.join(user, 'data');

let phase = '启动';
let backend;
let controller;
let win;
const js = script => win.webContents.executeJavaScript(script);
function check(value, label) {
  phase = label;
  if (!value) throw Error('检查失败');
  console.log('✓ ' + label);
}
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
async function wait(script, label) {
  phase = label;
  const end = Date.now() + 14000;
  while (Date.now() < end) {
    const value = await js(script);
    if (value) return value;
    await sleep(80);
  }
  throw Error('等待超时');
}
const click = async name => {
  const selector = 'document.querySelector(\'[data-cs-action="' + name + '"]\')';
  await wait('!!' + selector, name);
  await js(selector + '.click(); true');
};

async function run() {
  const { createAppServer } = require('../../server/server');
  const Settings = require('../../desktop/settings');
  const Windows = require('../../desktop/window-manager');
  const { createRuntimeController } = require('../../desktop/runtime-controller');
  const register = require('../../desktop/ipc/register-all');
  backend = await createAppServer({ port: 0 });
  Settings.init();
  Windows.init(backend.port);
  const sendToOverlay = () => {};
  controller = createRuntimeController({ Settings, Windows, sendToOverlay });
  controller.initRuntime();
  const dataGuard = require('../../desktop/update-data').createDataGuard({
    userDataDir: user, installDir: path.dirname(app.getPath('exe')), storeDir: backend.storeDir,
    appVersion: require('../../package.json').version, port: backend.port, originalPort: backend.port
  });
  register({ app, backend, controller, sendToOverlay, dataGuard, cloudShareOptions: lab.options });
  win = Windows.createMainWindow();
  win.webContents.setBackgroundThrottling(false);
  await wait("document.querySelectorAll('.char-item').length > 0", '主窗口加载');
  check((await js('wwDesktop.cloudShare.getStatus()')).configured && lab.count() === 0, '真实预加载桥已配置，启动和状态检查无分享请求');
  if (create) {
    const axis = JSON.parse(fs.readFileSync(path.join(samples, 'axis-long-200.json'), 'utf8'));
    await js('AppCloudShare.openShare(' + JSON.stringify(axis) + ')');
    await click('share-cloud-start');
    check(!lab.count() && await js("document.querySelector('.cs-privacy').textContent.includes('第三方云服务')"), '隐私提示与二次确认前零上传');
    await click('share-cloud-confirm');
    const result = await wait("document.querySelector('#modal-share .cs-code')?.textContent.trim()", '生成六位码');
    check(/^[A-HJ-NP-Z2-9]{6}$/.test(result) && lab.statuses.join() === '201', '确认后仅一次创建，HTTP 201');
    fs.writeFileSync(ticket, result, { flag: 'wx', mode: 0o600 });
  } else {
    await js("Timeline.load({startupSteps:[{type:'note',text:'S8 draft'}],loopSteps:[]}); AppCloudShare.openImport()");
    await wait("!!document.querySelector('[data-cs=cloud-input]')", '云端导入入口');
    check(!lab.count(), '打开导入弹窗不发请求');
    for (const action of ['import-cancel', 'import-confirm']) {
      await js("document.querySelector('[data-cs=cloud-input]').value=" + JSON.stringify(code.toLowerCase()));
      await click('cloud-query');
      await wait("document.querySelector('.cs-preview')?.textContent.includes('200 步')", '预览 200 步');
      check(await js("Timeline.getStartupSteps()[0]?.text==='S8 draft'"), '预览保留草稿');
      await click(action);
      if (action === 'import-cancel') check(await js("Timeline.getStartupSteps()[0]?.text==='S8 draft'"), '取消后草稿未变');
    }
    await wait('Timeline.getLoopSteps().length === 200', '确认导入');
    check(await js("Timeline.getLoopSteps()[0].hint.includes('第1步') && Timeline.getLoopSteps()[199].hint.includes('第200步') && Timeline.getLoopSteps().some(s=>s.variant==='enhanced-ultimate') && getIconStyle()==='game'"), '200 步、首尾批注、技能形态与图标风格恢复');
    check(lab.statuses.join() === '200,200', '两次查询均 HTTP 200，原始 payload 完全一致');
  }
}
const finish = status => {
  if (controller) controller.dispose();
  if (backend) backend.server.close();
  app.exit(status);
};
setTimeout(() => { console.error('超时', phase); app.exit(1); }, 55000);
app.whenReady().then(run).then(() => finish(0)).catch(err => {
  console.error('S8 失败阶段', phase, err.name, 'HTTP', lab.statuses.join(), '请求数', lab.count());
  finish(1);
});
