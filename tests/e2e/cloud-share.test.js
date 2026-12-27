/* ============================================================
 * S5 Electron 双客户端验收（假云桥，独立临时存档）
 *
 * 两个独立窗口 = 两个客户端：各自加载独立本机后端（独立端口与数据目录），
 * 共享测试主进程里的同一临时「云服务」。
 * 覆盖：跨客户端云端往返、200 步 / 中文批注 / 形态 / 模态 / 图标风格、
 *       旧本机码不跨机、离线链接回退、草稿保护、超时 / 429 / 404 / 关闭后迟到、
 *       未配置零联网、超限提示（改用 .wwaxis）。
 *
 * 运行: electron tests/e2e/cloud-share.test.js
 * 依赖正式 HTML 和业务脚本，仅替换网络桥，以便控制异常与延迟。
 * ============================================================ */

'use strict';

const electronModule = require('electron');
if (typeof electronModule === 'string' || !electronModule.app) {
  console.error('✗ 这个测试必须在 Electron 主进程里跑');
  process.exit(1);
}

const { app, BrowserWindow, ipcMain } = electronModule;
const path = require('node:path');
const fs = require('node:fs');
const os = require('node:os');
const crypto = require('node:crypto');
const { spawn, spawnSync } = require('node:child_process');

const ROOT = path.resolve(__dirname, '..', '..');
const SAMPLES = path.join(ROOT, 'tests', 'cloud-share', 'samples');
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'wwaxis-cloud-e2e-'));
const USER_DATA = path.join(TMP, 'userData');
fs.mkdirSync(USER_DATA, { recursive: true });
process.env.WW_AXIS_DATA_DIR = path.join(TMP, 'data');
app.setPath('userData', USER_DATA);

let pass = 0;
const failures = [];
function check(name, cond, detail) {
  if (cond) { pass += 1; console.log('  ✓ ' + name); }
  else { failures.push(name); console.log('  ✗ ' + name + (detail ? ' → ' + detail : '')); }
}
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const readJson = name => JSON.parse(fs.readFileSync(path.join(SAMPLES, name), 'utf8'));

/* ---------- 假的临时云服务（两个客户端共享） ---------- */

const cloudStore = new Map();
const cloudCalls = [];
const modes = new Map();
const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

function newCode() {
  let code = '';
  for (const byte of crypto.randomBytes(6)) code += CODE_ALPHABET[byte % CODE_ALPHABET.length];
  return code;
}

ipcMain.handle('testcloud:configure', (_e, client, mode) => { modes.set(client, mode); return true; });
ipcMain.handle('testcloud:status', (_e, client) => ({ configured: modes.get(client) !== 'notconfigured' }));
ipcMain.handle('testcloud:calls', () => cloudCalls.slice());
ipcMain.handle('testcloud:reset', () => { cloudStore.clear(); cloudCalls.length = 0; modes.clear(); return true; });
ipcMain.handle('testcloud:create', async (_e, client, payload) => {
  const mode = modes.get(client) || 'ok';
  cloudCalls.push({ client, method: 'create', payload, mode });
  if (mode === 'slow') await sleep(900);
  if (mode === 'timeout') return { ok: false, error: 'TIMEOUT' };
  if (mode === 'rate') return { ok: false, error: 'RATE_LIMITED', retryAfterSec: 30 };
  if (mode === 'bad') return { ok: false, error: 'BAD_RESPONSE' };
  if (mode === 'notconfigured') return { ok: false, error: 'NOT_CONFIGURED' };
  const code = newCode();
  const expiresAt = new Date(Date.now() + 30 * 86400000).toISOString();
  cloudStore.set(code, { payload, expiresAt });
  return { ok: true, code, expiresAt };
});
ipcMain.handle('testcloud:get', async (_e, client, code) => {
  const mode = modes.get(client) || 'ok';
  cloudCalls.push({ client, method: 'get', code, mode });
  if (mode === 'slowonce') { modes.set(client, 'ok'); await sleep(700); }
  if (mode === 'timeout') return { ok: false, error: 'TIMEOUT' };
  if (mode === 'bad') return { ok: false, error: 'BAD_RESPONSE' };
  const ticket = cloudStore.get(code);
  if (mode === 'notfound' || !ticket) return { ok: false, error: 'NOT_FOUND' };
  return { ok: true, code, expiresAt: ticket.expiresAt, payload: ticket.payload };
});

/* ---------- 本机后端（每个客户端一份独立存档） ---------- */

function freePort(start) {
  return new Promise(resolve => {
    const tryPort = port => {
      const net = require('node:net');
      const server = net.createServer();
      server.once('error', () => tryPort(port + 1));
      server.once('listening', () => server.close(() => resolve(port)));
      server.listen(port, '127.0.0.1');
    };
    tryPort(start);
  });
}

function killTree(pid) {
  if (!pid) return;
  if (process.platform === 'win32') spawnSync('taskkill', ['/pid', String(pid), '/T', '/F'], { stdio: 'ignore' });
  else { try { process.kill(pid, 'SIGKILL'); } catch { /* 已退出 */ } }
}

async function startBackend(name) {
  const port = await freePort(name === 'a' ? 3831 : 3851);
  const dataDir = path.join(TMP, 'backend-' + name);
  fs.mkdirSync(dataDir, { recursive: true });
  const child = spawn(process.execPath, [path.join(ROOT, 'server', 'server.js')], {
    cwd: ROOT,
    env: Object.assign({}, process.env, {
      PORT: String(port), WW_AXIS_DATA_DIR: dataDir, ELECTRON_RUN_AS_NODE: '1'
    }),
    stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true
  });
  const ready = await new Promise(resolve => {
    let out = '';
    const timer = setTimeout(() => resolve(false), 20000);
    const onData = chunk => {
      out += String(chunk);
      if (out.includes('后端已启动')) { clearTimeout(timer); resolve(true); }
    };
    child.stdout.on('data', onData);
    child.stderr.on('data', onData);
    child.once('exit', () => { clearTimeout(timer); resolve(false); });
  });
  return { port, ready, stop: () => killTree(child.pid) };
}

/* ---------- 测试 preload ---------- */

const preloadFile = path.join(TMP, 'cloud-bridge-preload.js');
fs.writeFileSync(preloadFile, `
const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('__testCloud', {
  configure: (client, mode) => ipcRenderer.invoke('testcloud:configure', client, mode),
  status: client => ipcRenderer.invoke('testcloud:status', client),
  create: (client, payload) => ipcRenderer.invoke('testcloud:create', client, payload),
  get: (client, code) => ipcRenderer.invoke('testcloud:get', client, code),
  calls: () => ipcRenderer.invoke('testcloud:calls')
});
`);

/* ---------- 窗口工具 ---------- */

function createClient(partition) {
  return new BrowserWindow({
    show: false, width: 1280, height: 820,
    webPreferences: {
      partition, preload: preloadFile, sandbox: true, contextIsolation: true, nodeIntegration: false
    }
  });
}

async function waitFor(win, script, timeout = 20000) {
  const started = Date.now();
  let last = null;
  while (Date.now() - started < timeout) {
    try {
      last = await win.webContents.executeJavaScript(script);
      if (last) return last;
    } catch (err) { last = err.message; }
    await sleep(120);
  }
  return last;
}

const js = (win, code) => win.webContents.executeJavaScript(code);

async function setupClient(win, client) {
  await js(win, `(async () => {
    if (typeof AppCloudShare === 'undefined') throw Error('云分享入口未加载');
    window.wwDesktop = Object.assign({}, window.wwDesktop, { cloudShare: {
      getStatus: () => window.__testCloud.status(${JSON.stringify(client)}),
      create: payload => window.__testCloud.create(${JSON.stringify(client)}, payload),
      get: code => window.__testCloud.get(${JSON.stringify(client)}, code)
    } });
    return true;
  })()`);
  return waitFor(win, "document.querySelectorAll('.char-item').length > 0");
}

const openShare = (win, axis) => js(win, `AppCloudShare.openShare(${JSON.stringify(axis)})`);
const openImport = win => js(win, 'AppCloudShare.openImport()');
const action = (win, name) => js(win, `document.querySelector('[data-cs-action="${name}"]').click(); true`);
const setMode = (win, client, mode) => js(win, `window.__testCloud.configure(${JSON.stringify(client)}, ${JSON.stringify(mode)})`);
const readCode = win => waitFor(win, `(() => {
  const code = document.querySelector('#modal-share .cs-code');
  return code ? code.textContent.trim() : '';
})()`);
const queryCloud = (win, code) => js(win, `(() => {
  const input = document.querySelector('[data-cs="cloud-input"]');
  input.value = ${JSON.stringify(code)};
  document.querySelector('[data-cs-action="cloud-query"]').click();
  return true;
})()`);

/* ---------- 主流程 ---------- */

async function main() {
  console.log('\nS5 Electron 双客户端验收（假云桥）');
  const backendA = await startBackend('a');
  const backendB = await startBackend('b');
  if (!backendA.ready || !backendB.ready) throw new Error('本机后端启动失败');

  const winA = createClient('persist:wwaxis-s5-a');
  const winB = createClient('persist:wwaxis-s5-b');
  try {
    await Promise.all([
      winA.loadURL(`http://127.0.0.1:${backendA.port}/`),
      winB.loadURL(`http://127.0.0.1:${backendB.port}/`)
    ]);
    await Promise.all([setupClient(winA, 'A'), setupClient(winB, 'B')]);

    console.log('  接线状态: product');
    check('两个客户端使用独立本机后端与存储', backendA.port !== backendB.port);

    /* ----- 1. 跨客户端云端往返（200 步、中文批注、形态、模态、图标） ----- */
    const longAxis = readJson('axis-long-200.json');
    check('客户端 A 打开分享', await openShare(winA, longAxis) === true);
    await waitFor(winA, "document.querySelector('[data-cs-action=\"share-cloud-start\"]')");
    check('分享弹窗显示隐私提示', await js(winA,
      "document.querySelector('.cs-privacy').textContent.includes('第三方云服务')"));
    const createCallsBefore = cloudCalls.filter(call => call.method === 'create').length;
    check('打开弹窗不联网', createCallsBefore === 0, String(createCallsBefore));
    await action(winA, 'share-cloud-start');
    check('上传前二次确认', await waitFor(winA, "!!document.querySelector('[data-cs-action=\"share-cloud-confirm\"]')"));
    await action(winA, 'share-cloud-confirm');
    const code200 = await readCode(winA);
    check('A 生成六位云端码', /^[A-HJ-NP-Z2-9]{6}$/.test(code200), code200);
    const createCall = cloudCalls.find(call => call.method === 'create');
    check('上传只发送 schema+payload 字符串', createCall && typeof createCall.payload === 'string');
    const sentKeys = Object.keys(JSON.parse(Buffer.from(createCall.payload, 'base64').toString('utf8')));
    check('云端负载无本机字段', sentKeys.every(key =>
      ['v', 't', 'u', 's', 'x', 'y', 'g', 'i', 'V', 'C', 'L', 'l'].includes(key)) &&
      !sentKeys.includes('name'), sentKeys.join(','));

    await openImport(winB);
    await waitFor(winB, "!!document.querySelector('[data-cs=\"cloud-input\"]')");
    await queryCloud(winB, code200.toLowerCase());
    check('B 跨客户端查询成功并预览 200 步', await waitFor(winB,
      "(() => { const p=document.querySelector('.cs-preview'); return !!p && p.textContent.includes('200 步'); })()"));

    // 草稿保护：先取消
    await js(winB, `Timeline.load({ startupSteps: [{ type: 'note', text: 'B 的草稿' }], loopSteps: [] })`);
    await js(winB, "AppShell.closeModal(document.getElementById('modal-import')); true");
    await openImport(winB);
    await waitFor(winB, "!!document.querySelector('[data-cs=\"cloud-input\"]')");
    await queryCloud(winB, code200);
    await waitFor(winB, "!!document.querySelector('[data-cs-action=\"import-cancel\"]')");
    await action(winB, 'import-cancel');
    check('取消预览不修改草稿', await js(winB,
      "Timeline.getStartupSteps().length === 1 && Timeline.getStartupSteps()[0].text === 'B 的草稿'"));

    // 确认导入
    await js(winB, "setIconStyle('action'); true");
    await queryCloud(winB, code200);
    await waitFor(winB, "!!document.querySelector('[data-cs-action=\"import-confirm\"]')");
    await action(winB, 'import-confirm');
    await sleep(600);
    const imported = await js(winB, `(() => ({
      loop: Timeline.getLoopSteps().length,
      firstHint: (Timeline.getLoopSteps()[0] || {}).hint || '',
      lastHint: (Timeline.getLoopSteps()[199] || {}).hint || '',
      variants: Timeline.getLoopSteps().filter(step => step.variant === 'enhanced-ultimate').length,
      icon: getIconStyle(),
      modal: !!document.querySelector('#modal-import.on')
    }))()`);
    check('导入 200 步且无截断', imported.loop === 200, JSON.stringify(imported));
    check('首尾中文批注保留', imported.firstHint.includes('第1步') && imported.lastHint.includes('第200步'),
      imported.firstHint + ' / ' + imported.lastHint);
    check('技能形态与图标风格随分享恢复', imported.variants > 0 && imported.icon === 'game',
      imported.variants + ' / ' + imported.icon);
    check('导入后关闭弹窗', imported.modal === false);

    /* ----- 2. 旧本机码不跨机 ----- */
    const basicAxis = readJson('axis-basic.json');
    await js(winA, "AppShell.closeModal(document.getElementById('modal-share')); true");
    await openShare(winA, basicAxis);
    await waitFor(winA, "!!document.querySelector('[data-cs=\"legacy-share\"]')");
    await action(winA, 'share-legacy');
    const legacyCode = await waitFor(winA, `(() => {
      const node = document.querySelector('.cs-legacy-code');
      return node ? node.textContent.trim() : '';
    })()`);
    check('A 生成本机旧码', /^[A-HJ-NP-Z2-9]{6}$/.test(legacyCode), legacyCode);

    await js(winB, "AppShell.closeModal(document.getElementById('modal-import')); true");
    await openImport(winB);
    await js(winB, "document.querySelector('[data-cs-tab=\"local\"]').click(); true");
    await js(winB, `(() => {
      const input = document.querySelector('[data-cs="local-input"]');
      input.value = ${JSON.stringify(legacyCode)};
      document.querySelector('[data-cs-action="local-query"]').click();
      return true;
    })()`);
    const localError = await waitFor(winB, `(() => {
      const node = document.querySelector('[data-cs="local-error-text"]');
      return node ? node.textContent : '';
    })()`);
    check('B 找不到 A 的本机旧码', typeof localError === 'string' && localError.includes('不存在'), localError);
    check('旧码不会落到云端查询', !cloudCalls.some(call => call.code === legacyCode));

    await js(winA, "AppShell.closeModal(document.getElementById('modal-share')); true");
    await openImport(winA);
    await js(winA, "document.querySelector('[data-cs-tab=\"local\"]').click(); true");
    await js(winA, `(() => {
      const input = document.querySelector('[data-cs="local-input"]');
      input.value = ${JSON.stringify(legacyCode)};
      document.querySelector('[data-cs-action="local-query"]').click();
      return true;
    })()`);
    check('A 自己能读回本机旧码', await waitFor(winA,
      "(() => { const p=document.querySelector('.cs-preview'); return !!p && p.textContent.includes('旧本机码'); })()"));

    /* ----- 3. 离线链接回退（B 未配置云端） ----- */
    await setMode(winB, 'B', 'notconfigured');
    await js(winB, "AppShell.closeModal(document.getElementById('modal-import')); true");
    await openImport(winB);
    check('B 云端未配置时给出离线提示', await waitFor(winB,
      "document.querySelector('.cs-code-panel--cloud') && document.querySelector('.cs-code-panel--cloud').textContent.includes('尚未配置')"));

    const offlineLink = await (async () => {
      await openShare(winA, basicAxis);
      await waitFor(winA, "!!document.querySelector('[data-cs-action=\"share-link\"]')");
      await action(winA, 'share-link');
      return waitFor(winA, `(() => {
        const out = document.querySelector('[data-cs="link-output"]');
        return out && out.value ? out.value : '';
      })()`);
    })();
    check('A 生成离线链接', typeof offlineLink === 'string' && offlineLink.startsWith('wuthering-axis:'));
    const cloudCreatesBeforeLink = cloudCalls.filter(call => call.method === 'create').length;
    await js(winB, `(() => {
      const box = document.querySelector('[data-cs="text-input"]');
      box.value = ${JSON.stringify(offlineLink)};
      document.querySelector('[data-cs-action="text-preview"]').click();
      return true;
    })()`);
    await waitFor(winB, "!!document.querySelector('.cs-preview')");
    await action(winB, 'import-confirm');
    await sleep(500);
    check('断网 / 未配置时离线链接仍可导入', await js(winB,
      "Timeline.getLoopSteps().length === 5 && Timeline.getLoopSteps()[0].hint === '中文批注：叠层'"));
    check('离线导入不触发云端创建', cloudCalls.filter(call => call.method === 'create').length === cloudCreatesBeforeLink);

    /* ----- 4. 云端错误：超时 / 429 / 404 / 未配置 / 关闭后迟到 ----- */
    await setMode(winA, 'A', 'timeout');
    await js(winA, "AppShell.closeModal(document.getElementById('modal-share')); true");
    await openShare(winA, basicAxis);
    await waitFor(winA, "!!document.querySelector('[data-cs-action=\"share-cloud-start\"]')");
    await action(winA, 'share-cloud-start');
    await action(winA, 'share-cloud-confirm');
    const timeoutText = await waitFor(winA, `(() => {
      const node = document.querySelector('[data-cs="share-error-text"]');
      return node ? node.textContent : '';
    })()`);
    check('超时提示并保留重试', timeoutText.includes('超时') &&
      !!(await js(winA, "!!document.querySelector('[data-cs-action=\"share-cloud-retry\"]')")), timeoutText);

    await js(winA, "AppShell.closeModal(document.getElementById('modal-share')); true");
    await setMode(winA, 'A', 'rate');
    await openShare(winA, basicAxis);
    await waitFor(winA, "!!document.querySelector('[data-cs-action=\"share-cloud-start\"]')");
    await action(winA, 'share-cloud-start');
    await action(winA, 'share-cloud-confirm');
    const rateText = await waitFor(winA, `(() => {
      const node = document.querySelector('[data-cs="share-error-text"]');
      return node ? node.textContent : '';
    })()`);
    check('429 显示倒计时且按钮禁用', rateText.includes('频繁') &&
      await js(winA, "(() => { const b=document.querySelector('[data-cs-action=\"share-cloud-retry\"]'); return !!b && b.disabled && b.textContent.includes('秒后可重试'); })()"),
      rateText);

    await js(winA, "AppShell.closeModal(document.getElementById('modal-share')); true");
    await js(winB, "AppShell.closeModal(document.getElementById('modal-import')); true");
    await setMode(winB, 'B', 'notfound');
    await openImport(winB);
    await waitFor(winB, "!!document.querySelector('[data-cs=\"cloud-input\"]')");
    await queryCloud(winB, 'ZZZZZZ');
    const notFoundText = await waitFor(winB, `(() => {
      const node = document.querySelector('[data-cs="cloud-error-text"]');
      return node ? node.textContent : '';
    })()`);
    check('404 提示不存在或已过期', notFoundText.includes('不存在或已过期'), notFoundText);

    await setMode(winA, 'A', 'notconfigured');
    await js(winA, "AppShell.closeModal(document.getElementById('modal-share')); true");
    const createsBeforeOffline = cloudCalls.filter(call => call.method === 'create').length;
    await openShare(winA, basicAxis);
    check('未配置时展示离线说明', await waitFor(winA,
      "document.querySelector('.cs-cloud').textContent.includes('尚未配置')"));
    check('未配置时零云端请求', cloudCalls.filter(call => call.method === 'create').length === createsBeforeOffline);

    await js(winA, "AppShell.closeModal(document.getElementById('modal-share')); true");
    await setMode(winA, 'A', 'slow');
    await openShare(winA, basicAxis);
    await waitFor(winA, "!!document.querySelector('[data-cs-action=\"share-cloud-start\"]')");
    await action(winA, 'share-cloud-start');
    const createsBeforeSlow = cloudCalls.filter(call => call.method === 'create').length;
    await js(winA, `(() => {
      document.querySelector('[data-cs-action="share-cloud-confirm"]').click();
      const again = document.querySelector('[data-cs-action="share-cloud-confirm"]');
      if (again) again.click();
      return true;
    })()`);
    check('上传中重复确认只发一次请求', await js(winA,
      "!document.querySelector('[data-cs-action=\"share-cloud-confirm\"]')") &&
      cloudCalls.filter(call => call.method === 'create').length === createsBeforeSlow + 1,
      String(cloudCalls.filter(call => call.method === 'create').length - createsBeforeSlow));
    await sleep(80);
    await js(winA, "AppShell.closeModal(document.getElementById('modal-share')); true");
    await sleep(1200);
    check('关闭后迟到响应不渲染、页面不崩', await js(winA,
      "!document.querySelector('#modal-share.on') && !document.querySelector('#modal-share .cs-code') && document.querySelectorAll('.char-item').length > 0"));

    // 查询进行中禁用输入，从交互层避免响应乱序
    const knownCodes = [...cloudStore.keys()];
    await js(winB, "AppShell.closeModal(document.getElementById('modal-import')); true");
    await setMode(winB, 'B', 'slowonce');
    await openImport(winB);
    await waitFor(winB, "!!document.querySelector('[data-cs=\"cloud-input\"]')");
    await queryCloud(winB, knownCodes[0]);
    check('查询进行中禁用输入与按钮', await js(winB,
      "(() => { const i=document.querySelector('[data-cs=\"cloud-input\"]'); const b=document.querySelector('[data-cs-action=\"cloud-query\"]'); return !!i && i.disabled && !!b && b.disabled; })()"));
    check('慢响应仍落到正确预览', await waitFor(winB,
      "(() => { const p=document.querySelector('.cs-preview'); return !!p && p.textContent.includes('导入预览'); })()"));

    /* ----- 5. 超限提示改用文件 ----- */
    await setMode(winA, 'A', 'ok');
    const overAxis = readJson('axis-boundary-over.json');
    await openShare(winA, overAxis);
    await waitFor(winA, "!!document.querySelector('[data-cs-action=\"share-cloud-start\"]')");
    const createsBeforeOver = cloudCalls.filter(call => call.method === 'create').length;
    const storesBeforeOver = cloudStore.size;
    await action(winA, 'share-cloud-start');
    await action(winA, 'share-cloud-confirm');
    const overText = await waitFor(winA, `(() => {
      const node = document.querySelector('[data-cs="share-error-text"]');
      return node ? node.textContent : '';
    })()`);
    check('128 KiB 超限提示改用 .wwaxis 文件', overText.includes('超过云端分享上限') && overText.includes('.wwaxis'), overText);
    check('超限不上传且无部分写入', cloudCalls.filter(call => call.method === 'create').length === createsBeforeOver &&
      cloudStore.size === storesBeforeOver,
      'calls=' + cloudCalls.filter(call => call.method === 'create').length + '/' + createsBeforeOver +
      ' store=' + cloudStore.size + '/' + storesBeforeOver);

    /* ----- 6. 隐私：上传内容不含本机路径 / 名称 ----- */
    const sentJson = Buffer.from(cloudCalls.find(call => call.method === 'create').payload, 'base64').toString('utf8');
    check('上传内容不含本机路径与轴名', !sentJson.includes(TMP) && !sentJson.includes('\\\\') &&
      !sentJson.includes('axis-long-200'));
  } finally {
    winA.destroy();
    winB.destroy();
    backendA.stop();
    backendB.stop();
  }

  console.log('\n' + '-'.repeat(48));
  console.log('S5 Electron 双客户端: ' + (pass + failures.length) + ' 项 · 通过 ' + pass + ' · 失败 ' + failures.length);
  if (failures.length) {
    console.log('失败: ' + failures.join(' | '));
    return 1;
  }
  return 0;
}

app.whenReady().then(main).then(
  code => app.exit(code),
  err => { console.error(err); app.exit(1); }
);
