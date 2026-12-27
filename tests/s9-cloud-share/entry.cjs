'use strict';

// 独立目录包专用。在装配正式主进程前限制 HTTPS 到单条合成轴。
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { app } = require('electron');
const protocol = require('../desktop/cloud-share/protocol');
const transport = require('../desktop/cloud-share/transport');
const deadline = Date.parse('2026-12-29T00:00:00+08:00');
const [mode, tag] = process.argv.slice(1);
if (!app.isPackaged || require('../package.json').name !== 'wwaxis-s9-lab' || !['create','import','offline'].includes(mode) ||
    !['out','back'].includes(tag) || Date.now() >= deadline) app.exit(2);
const dir = path.dirname(process.execPath);
const ticket = path.join(dir, tag + '.ticket');
const report = path.join(dir, tag + '-' + mode + '.json');
const user = fs.mkdtempSync(path.join(os.tmpdir(), 'wwaxis-s9-profile-'));
app.setPath('userData', user);
const { axis, payload } = require('./' + tag + '.json');
const sha = value => crypto.createHash('sha256').update(value).digest('hex');
const evidence = { tag, mode, payloadHash: sha(payload), statuses: [], checks: [], profile: path.basename(user) };
const code = mode === 'import' ? fs.readFileSync(ticket, 'utf8').trim() : '';
const base = protocol.PRODUCTION_BASE_URL + '/v1/shares';
const network = transport.createHttpsTransport();
let count = 0;
transport.createHttpsTransport = () => ({
  async request(options) {
    count++;
    const valid = mode === 'create'
      ? count === 1 && options.method === 'POST' && options.url === base && options.body === protocol.buildEnvelope(payload)
      : mode === 'import' && count <= 2 && protocol.CODE_RE.test(code) && options.method === 'GET' &&
        !options.body && options.url === base + '/' + code;
    if (!valid || Date.now() >= deadline) throw Error('blocked');
    const started = Date.now();
    const res = await network.request(options);
    evidence.statuses.push({ http: res.status, ms: Date.now() - started });
    if (mode === 'import' && res.status === 200 && JSON.parse(res.body.toString()).payload !== payload) throw Error('mismatch');
    return res;
  }
});
let win;
let phase = 'boot';
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
function check(value, label) {
  phase = label;
  if (!value) throw Error('check');
  evidence.checks.push(label);
}
const js = expression => win.webContents.executeJavaScript(expression);
async function wait(expression, label) {
  phase = label;
  for (let i = 0; i < 200; i++) {
    const value = await js(expression);
    if (value) return value;
    await sleep(80);
  }
  throw Error('timeout');
}
async function click(name) {
  const selector = 'document.querySelector("[data-cs-action=' + name + ']")';
  await wait('!!' + selector, name);
  await js(selector + '.click(); true');
}
async function run() {
  const Windows = require('../desktop/window-manager');
  while (!(win = Windows.getMainWindow()) || win.webContents.isLoading()) await sleep(100);
  win.webContents.setBackgroundThrottling(false);
  await wait("document.querySelectorAll('.char-item').length > 0", 'window');
  win.show();
  await sleep(500);
  evidence.visible = win.isVisible();
  check(evidence.visible, 'window-visible');
  check((await js('wwDesktop.cloudShare.getStatus()')).configured && !count, 'configured-no-share-request');
  if (mode === 'offline') {
    await win.webContents.session.enableNetworkEmulation({ offline: true });
    await js('AppCloudShare.openShare(' + JSON.stringify(require('./basic.json')) + ')');
    await click('share-link');
    const link = await wait("document.querySelector('[data-cs=link-output]')?.value", 'link');
    check(link.startsWith('wuthering-axis:'), 'local-link');
    await js("AppShell.closeModal(document.getElementById('modal-share')); true");
    await sleep(150);
    await js('AppCloudShare.openImport()');
    await wait("!!document.querySelector('[data-cs=text-input]')", 'offline-import');
    await js("document.querySelector('[data-cs=text-input]').value=" + JSON.stringify(link));
    await click('text-preview');
    await click('import-confirm');
    await wait("Timeline.getLoopSteps().length===5 && Timeline.getLoopSteps()[0].hint==='中文批注：叠层'", 'offline-loop');
    check(count === 0, 'offline-import-zero-cloud');
    return;
  }
  if (mode === 'create') {
    await js('AppCloudShare.openShare(' + JSON.stringify(axis) + ')');
    await click('share-cloud-start');
    check(!count && await js("document.querySelector('.cs-privacy').textContent.includes('第三方云服务')"), 'privacy-no-upload');
    await click('share-cloud-confirm');
    const generated = await wait("document.querySelector('#modal-share .cs-code')?.textContent.trim()", 'ticket');
    check(protocol.CODE_RE.test(generated) && count === 1 && evidence.statuses[0].http === 201, 'created-once');
    fs.writeFileSync(ticket, generated, { flag: 'wx' });
    return;
  }
  await js("Timeline.load({startupSteps:[{type:'note',text:'S9 draft'}],loopSteps:[]});AppCloudShare.openImport()");
  await wait("!!document.querySelector('[data-cs=cloud-input]')", 'import-input');
  check(!count, 'no-auto-query');
  for (const action of ['import-cancel', 'import-confirm']) {
    await js("document.querySelector('[data-cs=cloud-input]').value=" + JSON.stringify(code.toLowerCase()));
    await click('cloud-query');
    await wait("document.querySelector('.cs-preview')?.textContent.includes('200 步')", 'preview');
    check(await js("Timeline.getStartupSteps()[0]?.text==='S9 draft'"), 'preview-safe');
    await click(action);
    if (action === 'import-cancel') check(await js("Timeline.getStartupSteps()[0]?.text==='S9 draft'"), 'cancel-safe');
  }
  await wait('Timeline.getLoopSteps().length===200', 'import-200');
  check(await js("Timeline.getLoopSteps()[0].hint===" + JSON.stringify(axis.loopSteps[0].hint) +
    " && Timeline.getLoopSteps()[199].hint.includes('第200步') && Timeline.getLoopSteps().some(s=>s.variant==='enhanced-ultimate') && getIconStyle()==='game'"), 'hints-variant-icon');
  check(await js('CharacterModes.current().aemeath') === axis.settings.characterModes.aemeath, 'character-mode');
  check(count === 2 && evidence.statuses.every(item => item.http === 200), 'exact-payload-twice');
}
function finish(ok) {
  fs.writeFileSync(report, JSON.stringify({ ...evidence, ok, phase, count, at: new Date().toISOString() }));
  app.exit(ok ? 0 : 1);
}
setTimeout(() => finish(false), 80000);
require('../desktop/main');
app.whenReady().then(run).then(() => finish(true), () => finish(false));
