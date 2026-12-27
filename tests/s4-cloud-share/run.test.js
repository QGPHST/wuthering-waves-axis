/* ============================================================
 * Electron 独立 E2E · 1.1.0 S4 云端分享 / 导入 UI
 *
 * 仅使用 tests/s4-cloud-share/ui.html 合成数据、内存假桥和临时 userData，
 * 不读取/修改真实用户存档、个人样例或线上云端；不发起真实网络请求。
 *
 * 运行: npx electron tests/s4-cloud-share/run.test.js
 * 截图: 默认写入临时目录（可用 S4_SCREENSHOT_DIR 覆盖）
 * ============================================================ */

'use strict';

const electronModule = require('electron');
if (typeof electronModule === 'string' || !electronModule.app) {
  console.error('✗ 这个测试必须在 Electron 主进程里跑');
  process.exit(1);
}

const { app, BrowserWindow } = electronModule;
const path = require('node:path');
const fs = require('node:fs');
const os = require('node:os');
const assert = require('node:assert/strict');

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'wwaxis-s4-e2e-'));
const SHOT_DIR = process.env.S4_SCREENSHOT_DIR || path.join(TMP, 'screenshots');

app.setPath('userData', path.join(TMP, 'userData'));
app.commandLine.appendSwitch('force-device-scale-factor', '1');
app.commandLine.appendSwitch('disable-backgrounding-occluded-windows');
app.commandLine.appendSwitch('disable-renderer-backgrounding');

let win = null;
let count = 0;
const pageErrors = [];
const shots = [];
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

function check(value, label, detail) {
  assert.ok(value, label + (detail ? ' :: ' + detail : ''));
  count += 1;
  console.log('  ✓ ' + label);
}

async function run(code) {
  try {
    return await win.webContents.executeJavaScript(code, true);
  } catch (err) {
    const snippet = String(code).replace(/\s+/g, ' ').slice(0, 260);
    const wrapped = new Error((err && err.message ? err.message : String(err)) + ' :: code: ' + snippet);
    wrapped.stack = wrapped.message + '\n' + (err && err.stack ? err.stack : '');
    throw wrapped;
  }
}

async function waitFor(script, timeout = 6000) {
  const started = Date.now();
  let last = null;
  while (Date.now() - started < timeout) {
    try {
      last = await run(script);
      if (last) return last;
    } catch (err) {
      last = err.message;
    }
    await sleep(30);
  }
  throw new Error('等待超时: ' + script + ' :: ' + last);
}

async function resize(width, height) {
  win.setContentSize(width, height);
  const ok = await waitFor('innerWidth === ' + width + ' && innerHeight === ' + height, 4000);
  assert.ok(ok, '窗口未调整到 ' + width + 'x' + height);
  await sleep(220);
}

async function capture(name, width, height) {
  await run('(() => { const b = document.querySelector(".modal-overlay.on .modal-body"); if (b) b.scrollTop = 0; if (document.getAnimations) document.getAnimations().forEach(a => { try { a.finish(); } catch (e) {} }); return true; })()');
  await sleep(180);
  let image;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      image = await win.webContents.capturePage();
      break;
    } catch (err) {
      if (attempt === 2 || !/UnknownVizError/.test(String(err))) throw err;
      console.warn('截图暂时不可用，重试', name, attempt + 1);
      win.webContents.invalidate();
      await sleep(150 * (attempt + 1));
    }
  }
  const size = image.getSize();
  const png = image.toPNG();
  fs.mkdirSync(SHOT_DIR, { recursive: true });
  const file = path.join(SHOT_DIR, name);
  fs.writeFileSync(file, png);
  const view = await run('({ w: innerWidth, h: innerHeight })');
  assert.equal(size.width, width, name + ' 截图宽度');
  assert.equal(size.height, height, name + ' 截图高度');
  assert.equal(view.w, width, name + ' 视口宽度');
  assert.equal(view.h, height, name + ' 视口高度');
  shots.push({ name, width: size.width, height: size.height, bytes: png.length, viewport: view });
  console.log('  📸 ' + name + ' · ' + size.width + '×' + size.height + ' · ' + png.length + ' B');
}

async function click(selector) {
  return run('(() => { const n = document.querySelector(' + JSON.stringify(selector) + '); if (!n) return false; n.click(); return true; })()');
}

async function textOf(selector) {
  return run('(() => { const n = document.querySelector(' + JSON.stringify(selector) + '); return n ? n.textContent.trim() : null; })()');
}

async function setField(selector, value, eventName) {
  return run('(() => { const n = document.querySelector(' + JSON.stringify(selector) + '); if (!n) return false; n.value = ' + JSON.stringify(value) + '; n.dispatchEvent(new Event(' + JSON.stringify(eventName || 'input') + ', { bubbles: true })); return true; })()');
}

async function auditLayout() {
  return run(`(() => {
    const modal = document.querySelector('.modal-overlay.on .modal');
    const body = document.querySelector('.modal-overlay.on .modal-body');
    const root = document.querySelector('.modal-overlay.on .cs-root');
    if (!modal || !body || !root) return { ok: false, reason: 'missing modal/root' };
    const r = modal.getBoundingClientRect();
    const doc = document.documentElement;
    const overflowX = doc.scrollWidth > innerWidth + 1;
    const rootOverflow = root.scrollWidth > root.clientWidth + 1;
    const bodyOverflow = body.scrollWidth > body.clientWidth + 1;
    const rectOk = r.left >= -0.5 && r.right <= innerWidth + 0.5 && r.top >= -0.5 && r.bottom <= innerHeight + 0.5 && r.width > 0 && r.height > 0;
    return {
      ok: !overflowX && !rootOverflow && !bodyOverflow && rectOk,
      overflowX, rootOverflow, bodyOverflow, rectOk,
      innerWidth, innerHeight, modalWidth: Math.round(r.width), modalHeight: Math.round(r.height),
      bodyScroll: { h: body.scrollHeight, ch: body.clientHeight, w: body.scrollWidth, cw: body.clientWidth },
      active: document.activeElement ? (document.activeElement.dataset && (document.activeElement.dataset.csAction || document.activeElement.dataset.cs || document.activeElement.id) || document.activeElement.tagName) : ''
    };
  })()`);
}

async function resetPage(themePreset, lang) {
  await run(`(() => {
    S4Harness.closeAll();
    S4Harness.freshBridge();
    S4Harness.resetCounters();
    S4Harness.state.iconStyle = 'game';
    S4Harness.state.team = ['zani', 'sanhua', 'shorekeeper'];
    S4Harness.state.draft = { name: '合成草稿', startup: 2, loop: 3 };
    S4Harness.behavior.applyResult = true; S4Harness.behavior.applyError = ''; S4Harness.behavior.applyPending = false; S4Harness.behavior.resolveApply = null;
    S4Harness.api.online = true; S4Harness.api.getData = null; S4Harness.api.getError = ''; S4Harness.api.checkImpl = null; S4Harness.api.createImpl = null; S4Harness.api.getImpl = null;
    I18n.setLang(${JSON.stringify(lang || 'zh')}, { silent: true });
    Theme.apply({ preset: ${JSON.stringify(themePreset || 'mist')} });
    return true;
  })()`);
  await sleep(30);
}

async function openShareReady() {
  await run(`(async () => {
    S4Harness.openShare();
    await new Promise(r => setTimeout(r, 40));
    return true;
  })()`);
}

/* ---------- 主流程 ---------- */

async function main() {
  win = new BrowserWindow({
    width: 1180, height: 760, useContentSize: true, frame: false, show: true, skipTaskbar: true,
    backgroundColor: '#f2f5fb',
    webPreferences: { contextIsolation: false, sandbox: false, spellcheck: false, backgroundThrottling: false }
  });
  win.setMenuBarVisibility(false);
  win.webContents.on('console-message', event => {
    const level = event && event.level;
    const message = event && event.message ? event.message : String(event);
    if ((level === 'error' || level === 3) && !/frame-ancestors/.test(message)) pageErrors.push(message);
  });
  await win.loadFile(path.join(__dirname, 'ui.html'));
  await waitFor('!!window.S4Harness && typeof AppCloudShare !== "undefined" && typeof AxisFile !== "undefined"', 10000);
  await waitFor('document.querySelectorAll("#modal-share, #modal-import").length === 2', 4000);

  /* ============================================================
   * 1. 分享：未确认零上传、隐私提示、六位码、复制与离线
   * ============================================================ */
  console.log('\n一、分享流程与防误触');
  await resetPage('mist', 'zh');
  const initial = await run(`(async () => {
    window.__s4StatusResolve = null;
    S4Harness.bridge.statusImpl = () => new Promise(r => { window.__s4StatusResolve = r; });
    S4Harness.openShare();
    await new Promise(r => setTimeout(r, 30));
    const panel = document.querySelector('[data-cs=cloud-panel]');
    return {
      state: panel && panel.dataset.state,
      loading: !!document.querySelector('[data-cs=cloud-panel] .cs-loading'),
      loadingText: (document.querySelector('[data-cs=cloud-panel] .cs-loading') || {}).textContent || '',
      summary: (document.querySelector('[data-cs=summary]') || {}).textContent || '',
      calls: JSON.parse(JSON.stringify(S4Harness.calls))
    };
  })()`);
  check(initial.state === 'loading' && initial.loading && initial.loadingText.includes('正在检查云端分享服务'), '打开分享先本地读取配置，显示加载态', JSON.stringify(initial));
  check(initial.calls.status === 1 && initial.calls.create === 0 && initial.calls.get === 0 && initial.calls.apiCheck === 0 && initial.calls.apiCreate === 0, '加载阶段零上传、零云端查询、未询问旧后端', JSON.stringify(initial.calls));
  check(initial.summary.includes('赞妮') && initial.summary.includes('散华') && initial.summary.includes('守岸人') && initial.summary.includes('2 步') && initial.summary.includes('3 步'), '分享摘要展示队伍、启动轴与循环轴步数', initial.summary);

  await run('window.__s4StatusResolve({ configured: true }); true');
  await waitFor('document.querySelector("[data-cs=cloud-panel]").dataset.state === "idle"', 3000);
  const idle = await run(`(() => {
    const privacy = document.querySelector('[data-cs=share-privacy]');
    const root = document.querySelector('[data-cs=share-root]');
    return {
      title: (document.querySelector('#modal-share .modal-header h2') || {}).textContent || '',
      privacy: privacy ? privacy.textContent : '',
      start: !!document.querySelector('[data-cs-action=share-cloud-start]'),
      offlineButtons: !!document.querySelector('[data-cs-action=share-link]') && !!document.querySelector('[data-cs-action=share-export]'),
      legacySummary: (document.querySelector('[data-cs=legacy-share] > summary') || {}).textContent || '',
      legacyNote: (document.querySelector('[data-cs=legacy-share]') || {}).textContent || '',
      hasCode: !!document.querySelector('[data-cs=cloud-code]'),
      calls: JSON.parse(JSON.stringify(S4Harness.calls))
    };
  })()`);
  check(idle.start && !idle.hasCode, '配置就绪后显示上传入口，未自动生成分享码', JSON.stringify(idle));
  check(idle.privacy.includes('批注') && idle.privacy.includes('30 天') && idle.privacy.includes('第三方云服务') && idle.privacy.includes('敏感信息'), '上传按钮旁明确提示批注、30 天有效期、第三方云服务与敏感信息', idle.privacy);
  check(idle.offlineButtons && idle.legacySummary.includes('旧本机码（仅原后端）') && idle.legacyNote.includes('不能跨设备') && idle.legacyNote.includes('不能作为云端分享码'), '离线链接 / .wwaxis 与旧本机码明确区分且始终可用', idle.legacyNote);
  check(idle.calls.create === 0 && idle.calls.apiCheck === 0, '打开分享弹窗与读取状态不触发上传或旧后端探测', JSON.stringify(idle.calls));
  await capture('01-share-idle-zh-light-1180x760.png', 1180, 760);

  await click('[data-cs-action=share-cloud-start]');
  await waitFor('!!document.querySelector("[data-cs-action=share-cloud-confirm]")', 3000);
  const confirmInfo = await run(`(() => {
    const panel = document.querySelector('[data-cs=cloud-panel]');
    return {
      state: panel.dataset.state,
      text: panel.textContent,
      privacy: (document.querySelector('[data-cs=share-privacy]') || {}).textContent || '',
      create: S4Harness.calls.create
    };
  })()`);
  check(confirmInfo.state === 'confirm' && confirmInfo.text.includes('确认上传当前轴？') && confirmInfo.text.includes('启动轴 2 步 / 循环轴 3 步') && confirmInfo.create === 0, '点击上传先进入二次确认并展示将上传的队伍与步数', confirmInfo.text);
  check(confirmInfo.privacy.includes('第三方云服务') && confirmInfo.privacy.includes('30 天'), '确认页再次展示隐私提示');
  await capture('02-share-confirm-zh-light-1180x760.png', 1180, 760);

  await click('[data-cs-action=share-cloud-cancel]');
  await waitFor('document.querySelector("[data-cs=cloud-panel]").dataset.state === "idle"', 3000);
  check(await run('S4Harness.calls.create === 0 && !!document.querySelector("[data-cs-action=share-cloud-start]")'), '取消二次确认保持未上传状态');

  await run(`(() => {
    S4Harness.bridge.createImpl = payload => new Promise(resolve => {
      window.__s4CreateResolve = resolve; window.__s4CreatePayload = payload;
    });
    return true;
  })()`);
  await click('[data-cs-action=share-cloud-start]');
  await waitFor('!!document.querySelector("[data-cs-action=share-cloud-confirm]")', 3000);
  await click('[data-cs-action=share-cloud-confirm]');
  await waitFor('document.querySelector("[data-cs=cloud-panel]").dataset.state === "uploading"', 3000);
  const uploading = await run(`(() => {
    const btn = document.querySelector('[data-cs-action=share-cloud-confirm]');
    const panel = document.querySelector('[data-cs=cloud-panel]');
    return { create: S4Harness.calls.create, confirmGone: !btn, loading: panel.textContent.includes('正在上传并生成分享码') };
  })()`);
  await click('[data-cs-action=share-cloud-confirm]');
  await click('[data-cs=cloud-body] [data-cs-action=share-cloud-confirm]');
  await sleep(40);
  check(uploading.create === 1 && uploading.confirmGone && uploading.loading && await run('S4Harness.calls.create === 1'), '确认后只发出一次创建请求，上传中禁用重复点击', JSON.stringify(uploading));
  const payloadInfo = await run(`(() => {
    const raw = window.__s4CreatePayload;
    const data = JSON.parse(decodeURIComponent(escape(atob(raw))));
    return { isString: typeof raw === 'string', prefix: raw.indexOf('wuthering-axis:') === 0, v: data.v, team: data.t, u: (data.u || []).length, s: (data.s || []).length, hasIcon: data.i };
  })()`);
  check(payloadInfo.isString && !payloadInfo.prefix && payloadInfo.v === 3 && payloadInfo.team.join(',') === 'zani,sanhua,shorekeeper' && payloadInfo.u === 2 && payloadInfo.s === 3 && payloadInfo.hasIcon === 'game', '桥只收到 Share.encodeAxis 标准 Base64 payload（v3，无链接前缀）', JSON.stringify(payloadInfo));
  await run('window.__s4CreateResolve({ ok: true, code: "abc234", expiresAt: S4Harness.future(30) }); true');
  await waitFor('!!document.querySelector("[data-cs=cloud-code]")', 3000);
  const done = await run(`(() => {
    const chars = Array.from(document.querySelectorAll('[data-cs=cloud-code] .cs-code-char')).map(n => n.textContent);
    return {
      chars, code: chars.join(''),
      expiry: (document.querySelector('[data-cs=cloud-expiry]') || {}).textContent || '',
      buttons: Array.from(document.querySelectorAll('.cs-ticket-actions button')).map(n => n.dataset.csAction + '|' + n.textContent.trim() + '|' + n.disabled),
      active: document.activeElement && document.activeElement.dataset ? document.activeElement.dataset.csAction : ''
    };
  })()`);
  check(done.code === 'ABC234' && done.chars.length === 6, '创建成功后以 6 个独立字符格突出展示分享码并规范为大写', JSON.stringify(done.chars));
  check(done.expiry.includes('有效期至') && done.expiry.includes('剩余约 30 天'), '展示到期时间与剩余天数', done.expiry);
  check(done.buttons.some(x => x.startsWith('share-copy-code|复制分享码|false')) && done.buttons.some(x => x.startsWith('share-copy-text|复制完整分享文案|false')), '提供复制分享码与复制完整分享文案按钮', JSON.stringify(done.buttons));
  await capture('03-share-code-zh-light-1180x760.png', 1180, 760);

  await click('[data-cs-action=share-copy-code]');
  await sleep(40);
  await click('[data-cs-action=share-copy-text]');
  await sleep(40);
  const copied = await run('({ copied: S4Harness.state.copied.slice(), toasts: S4Harness.state.toasts.slice() })');
  check(copied.copied[0] === 'ABC234' && copied.toasts.includes('已复制分享码'), '复制分享码写入剪贴板并提示', JSON.stringify(copied.toasts));
  check(copied.copied[1] && copied.copied[1].includes('ABC234') && copied.copied[1].includes('赞妮 / 散华 / 守岸人') && copied.copied[1].includes('启动轴 2 步') && copied.copied[1].includes('循环轴 3 步') && copied.copied[1].includes('有效期至') && copied.copied[1].includes('导入轴 → 云端分享码') && copied.toasts.includes('已复制分享文案'), '复制完整分享文案包含码、队伍、步数、有效期与导入入口', copied.copied[1]);

  await run(`(() => { navigator.clipboard.writeText = () => Promise.reject(new Error('denied')); return true; })()`);
  await click('[data-cs-action=share-copy-code]');
  await sleep(60);
  const fallbackCopy = await run('({ exec: S4Harness.state.execCopied.slice(), toast: S4Harness.state.toasts.slice(-1)[0], copiedLen: S4Harness.state.copied.length })');
  check(fallbackCopy.exec.includes('ABC234') && fallbackCopy.toast === '已复制分享码' && fallbackCopy.copiedLen === 2, '剪贴板 API 失败时回退到选区复制并保持成功提示', JSON.stringify(fallbackCopy));
  await run(`(() => { navigator.clipboard.writeText = text => { S4Harness.state.copied.push(String(text)); return Promise.resolve(); }; return true; })()`);

  await click('[data-cs-action=share-link]');
  await waitFor('!!document.querySelector("[data-cs=link-output]")', 3000);
  const linkInfo = await run(`(() => {
    const out = document.querySelector('[data-cs=link-output]');
    return { value: out.value, readOnly: out.readOnly, starts: out.value.indexOf('wuthering-axis:') === 0, active: document.activeElement && document.activeElement.dataset ? document.activeElement.dataset.csAction : '' };
  })()`);
  check(linkInfo.starts && linkInfo.value.length > 40 && linkInfo.readOnly, '离线哈希链接可生成且为只读输出', linkInfo.value.slice(0, 44));
  await click('[data-cs-action=share-copy-link]');
  await sleep(40);
  await run('document.querySelector("[data-cs=link-output]").value = document.querySelector("[data-cs=link-output]").value; true');
  check(await run('S4Harness.state.copied.slice(-1)[0] === document.querySelector("[data-cs=link-output]").value && S4Harness.state.toasts.slice(-1)[0] === "离线链接已生成（包含启动轴与循环轴）"'), '可复制离线链接并提示含启动轴与循环轴');
  await capture('04-share-link-zh-light-1180x760.png', 1180, 760);
  await click('[data-cs-action=share-export]');
  await sleep(60);
  const exported = await run('({ n: S4Harness.state.exported.length, team: S4Harness.state.exported[0] && S4Harness.state.exported[0].team, startup: S4Harness.state.exported[0] && S4Harness.state.exported[0].startupSteps.length })');
  check(exported.n === 1 && exported.team && exported.team.join(',') === 'zani,sanhua,shorekeeper' && exported.startup === 2, '导出 .wwaxis 文件使用当前分享轴且始终可用', JSON.stringify(exported));

  /* ============================================================
   * 2. 关闭重开与过期响应
   * ============================================================ */
  console.log('\n二、关闭重开、过期响应与重复请求');
  await resetPage('mist', 'zh');
  await run(`(async () => {
    S4Harness.bridge.createImpl = payload => new Promise(resolve => { window.__s4SlowCreate = resolve; });
    S4Harness.openShare();
    await new Promise(r => setTimeout(r, 40));
    document.querySelector('[data-cs-action=share-cloud-start]').click();
    document.querySelector('[data-cs-action=share-cloud-confirm]').click();
    await new Promise(r => setTimeout(r, 40));
    return true;
  })()`);
  check(await run('S4Harness.calls.create === 1 && S4Harness.debug().share.phase === "uploading"'), '慢网络下已发出创建请求');
  await run('document.querySelector("#modal-share-close").click(); true');
  await sleep(60);
  const closedShare = await run('({ open: document.querySelector("#modal-share").classList.contains("on"), debug: S4Harness.debug() })');
  check(!closedShare.open && closedShare.debug.share === null, '关闭分享弹窗立即重置会话与计时器');
  await run(`(async () => {
    S4Harness.openShare();
    await new Promise(r => setTimeout(r, 40));
    window.__s4SlowCreate({ ok: true, code: 'ZZZ234', expiresAt: S4Harness.future(30) });
    await new Promise(r => setTimeout(r, 60));
    return true;
  })()`);
  const staleShare = await run(`(() => ({
    panelState: document.querySelector('[data-cs=cloud-panel]').dataset.state,
    hasCode: !!document.querySelector('[data-cs=cloud-code]'),
    createCalls: S4Harness.calls.create,
    toasts: S4Harness.state.toasts.length,
    debug: S4Harness.debug().share && S4Harness.debug().share.phase
  }))()`);
  check(staleShare.panelState === 'idle' && !staleShare.hasCode && staleShare.createCalls === 1 && staleShare.debug === 'idle', '重开弹窗后忽略上一次迟到的创建响应，不重复请求', JSON.stringify(staleShare));
  await run('S4Harness.closeAll(); true');
  await sleep(40);

  /* ============================================================
   * 3. 限流倒计时、错误处理与编码失败降级
   * ============================================================ */
  console.log('\n三、限流倒计时、错误态与编码降级');
  await resetPage('mist', 'zh');
  await run(`(async () => {
    S4Harness.bridge.createImpl = () => Promise.resolve({ ok: false, error: 'RATE_LIMITED', retryAfterSec: 2 });
    S4Harness.openShare();
    await new Promise(r => setTimeout(r, 40));
    document.querySelector('[data-cs-action=share-cloud-start]').click();
    document.querySelector('[data-cs-action=share-cloud-confirm]').click();
    await new Promise(r => setTimeout(r, 60));
    return true;
  })()`);
  const rl1 = await run(`(() => {
    const panel = document.querySelector('[data-cs=cloud-panel]');
    const err = document.querySelector('[data-cs=share-error-text]');
    const btn = document.querySelector('[data-cs-action=share-cloud-retry]');
    return { state: panel.dataset.state, err: err && err.textContent, btnText: btn && btn.textContent, disabled: btn && btn.disabled, create: S4Harness.calls.create };
  })()`);
  check(rl1.state === 'error' && rl1.err && rl1.err.includes('2 秒后重试') && rl1.disabled && rl1.btnText.includes('秒后可重试') && rl1.create === 1, '429 显示 retryAfterSec 倒计时并禁用重试按钮', JSON.stringify(rl1));
  // 计时器与 Date.now() 可能跨不同的毫秒边界，等待实际绘制的状态。
  await waitFor("document.querySelector('[data-cs-action=share-cloud-retry]')?.textContent.includes('1 秒后可重试')", 2500);
  const rl2 = await run(`(() => {
    const btn = document.querySelector('[data-cs-action=share-cloud-retry]');
    return { err: (document.querySelector('[data-cs=share-error-text]') || {}).textContent, btn: btn && btn.textContent, disabled: btn && btn.disabled, create: S4Harness.calls.create };
  })()`);
  check(rl2.disabled && /[01] 秒后可重试/.test(rl2.btn) && rl2.create === 1, '倒计时按秒递减且不自动重发', JSON.stringify(rl2));
  await waitFor("document.querySelector('[data-cs-action=share-cloud-retry]')?.disabled === false", 2500);
  const rl3 = await run(`(() => {
    const btn = document.querySelector('[data-cs-action=share-cloud-retry]');
    return { text: btn && btn.textContent.trim(), disabled: btn && btn.disabled, create: S4Harness.calls.create, state: document.querySelector('[data-cs=cloud-panel]').dataset.state };
  })()`);
  check(!rl3.disabled && rl3.text === '重新上传' && rl3.create === 1 && rl3.state === 'error', '倒计时结束后仅恢复手动重试，不自动上传', JSON.stringify(rl3));
  await click('[data-cs-action=share-cloud-retry]');
  await sleep(40);
  check(await run('!!document.querySelector("[data-cs-action=share-cloud-confirm]") && S4Harness.calls.create === 1'), '点击重新上传再次进入确认，不直接发包');
  await run('S4Harness.closeAll(); true');
  await sleep(30);

  await resetPage('mist', 'zh');
  await run(`(async () => {
    S4Harness.bridge.createImpl = () => Promise.resolve({ ok: false, error: 'NETWORK' });
    S4Harness.openShare();
    await new Promise(r => setTimeout(r, 40));
    document.querySelector('[data-cs-action=share-cloud-start]').click();
    document.querySelector('[data-cs-action=share-cloud-confirm]').click();
    await new Promise(r => setTimeout(r, 50));
    return true;
  })()`);
  const netErr = await run(`(() => ({
    text: (document.querySelector('[data-cs=share-error-text]') || {}).textContent || '',
    retry: !!document.querySelector('[data-cs-action=share-cloud-retry]'),
    offline: !!document.querySelector('[data-cs-action=share-link]'),
    state: document.querySelector('[data-cs=cloud-panel]').dataset.state
  }))()`);
  check(netErr.state === 'error' && netErr.text.includes('网络异常') && netErr.text.includes('.wwaxis') && netErr.retry && netErr.offline, '网络异常提示检查网络并保留离线分享操作', JSON.stringify(netErr));
  await run('S4Harness.closeAll(); true');
  await sleep(30);

  await resetPage('mist', 'zh');
  const encodeGuards = await run(`(async () => {
    const orig = Share.encodeAxis;
    const out = {};
    const runP = async () => {
      await new Promise(r => setTimeout(r, 40));
      document.querySelector('[data-cs-action=share-cloud-start]').click();
      await new Promise(r => setTimeout(r, 20));
      document.querySelector('[data-cs-action=share-cloud-confirm]').click();
      await new Promise(r => setTimeout(r, 50));
      return {
        text: (document.querySelector('[data-cs=share-error-text]') || {}).textContent || '',
        state: document.querySelector('[data-cs=cloud-panel]').dataset.state,
        create: S4Harness.calls.create
      };
    };
    Share.encodeAxis = () => 'A'.repeat(140 * 1024);
    S4Harness.openShare();
    out.tooLarge = await runP();
    Share.encodeAxis = orig;
    const base = S4Harness.sampleAxis();
    Share.encodeAxis = () => orig({ team: ['sanhua', 'zani', 'shorekeeper'], startupSteps: base.startupSteps.slice(0, 1), loopSteps: base.loopSteps });
    S4Harness.openShare();
    out.lossy = await runP();
    Share.encodeAxis = orig;
    return out;
  })()`);
  check(encodeGuards.tooLarge.state === 'error' && encodeGuards.tooLarge.text.includes('超过云端分享上限') && encodeGuards.tooLarge.text.includes('.wwaxis') && encodeGuards.tooLarge.create === 0, '超过 128 KiB 上传上限时阻止请求并提示改用 .wwaxis', JSON.stringify(encodeGuards.tooLarge));
  check(encodeGuards.lossy.state === 'error' && encodeGuards.lossy.text.includes('可能无法完整通过云端分享') && encodeGuards.lossy.create === 0, '编码 round-trip 发现队伍/步数不一致时阻止上传并提示文件', JSON.stringify(encodeGuards.lossy));

  await resetPage('mist', 'zh');
  await run(`(async () => {
    S4Harness.bridge.createImpl = () => Promise.resolve({ ok: true, code: 'BAD', expiresAt: S4Harness.future(1) });
    S4Harness.openShare();
    await new Promise(r => setTimeout(r, 40));
    document.querySelector('[data-cs-action=share-cloud-start]').click();
    document.querySelector('[data-cs-action=share-cloud-confirm]').click();
    await new Promise(r => setTimeout(r, 50));
    return true;
  })()`);
  const badResp = await run('({ state: document.querySelector("[data-cs=cloud-panel]").dataset.state, text: (document.querySelector("[data-cs=share-error-text]") || {}).textContent || "", hasCode: !!document.querySelector("[data-cs=cloud-code]") })');
  check(badResp.state === 'error' && !badResp.hasCode && badResp.text.includes('异常结果'), '非法创建响应不展示伪分享码并显示通用错误', JSON.stringify(badResp));
  await run('S4Harness.closeAll(); true');
  await sleep(30);

  /* ============================================================
   * 4. 缺桥 / 未配置 / 状态异常时的离线降级
   * ============================================================ */
  console.log('\n四、缺桥、未配置与离线降级');
  await resetPage('mist', 'zh');
  await run('S4Harness.hideBridge(); true');
  await openShareReady();
  const noBridge = await run(`(() => ({
    state: document.querySelector('[data-cs=cloud-panel]').dataset.state,
    text: document.querySelector('[data-cs=cloud-panel]').textContent,
    start: !!document.querySelector('[data-cs-action=share-cloud-start]'),
    offline: !!document.querySelector('[data-cs-action=share-link]') && !!document.querySelector('[data-cs-action=share-export]'),
    calls: JSON.parse(JSON.stringify(S4Harness.calls)),
    summary: (document.querySelector('[data-cs=summary]') || {}).textContent || ''
  }))()`);
  check(noBridge.state === 'offline' && noBridge.text.includes('当前版本未提供云端分享功能') && !noBridge.start && noBridge.offline, '缺少桌面桥时明确提示离线能力，不显示上传按钮', noBridge.text);
  check(noBridge.calls.create === 0 && noBridge.calls.apiCheck === 0, '缺桥时不自动改用旧本机后端或云端请求', JSON.stringify(noBridge.calls));
  await resize(820, 560);
  const offlineLayout = await auditLayout();
  check(offlineLayout.ok, '820×560 缺桥离线态无横向溢出且弹窗完整在视口内', JSON.stringify(offlineLayout));
  await capture('05-share-offline-zh-light-820x560.png', 820, 560);
  await run(`(() => { S4Harness.api.online = true; S4Harness.api.createCode = 'LMN789'; document.querySelector('[data-cs-action=share-link]').click(); return true; })()`);
  await sleep(40);
  const offlineActions = await run(`(() => ({
    link: (document.querySelector('[data-cs=link-output]') || {}).value || '',
    apiCheck: S4Harness.calls.apiCheck,
    create: S4Harness.calls.create
  }))()`);
  check(offlineActions.link.indexOf('wuthering-axis:') === 0 && offlineActions.apiCheck === 0 && offlineActions.create === 0, '离线状态仍可生成哈希链接且不触发后端探测', JSON.stringify({ len: offlineActions.link.length, apiCheck: offlineActions.apiCheck }));
  await run('S4Harness.closeAll(); true');
  await resize(1180, 760);

  await resetPage('mist', 'zh');
  await run('S4Harness.bridge.configured = false; S4Harness.api.checkImpl = () => Promise.resolve(true); true');
  await openShareReady();
  const unconfigured = await run(`(() => ({
    state: document.querySelector('[data-cs=cloud-panel]').dataset.state,
    text: document.querySelector('[data-cs=cloud-panel]').textContent,
    start: !!document.querySelector('[data-cs-action=share-cloud-start]'),
    offline: !!document.querySelector('[data-cs-action=share-link]'),
    apiCheck: S4Harness.calls.apiCheck
  }))()`);
  check(unconfigured.state === 'offline' && unconfigured.text.includes('尚未配置') && !unconfigured.start && unconfigured.offline && unconfigured.apiCheck === 0, '未配置云服务给出离线方法，且不以 Api.check 决定云端可用性', JSON.stringify(unconfigured));
  await run('S4Harness.closeAll(); true');
  await sleep(30);

  await resetPage('mist', 'zh');
  await run('S4Harness.bridge.statusImpl = () => Promise.reject(new Error("ipc denied")); true');
  await openShareReady();
  const statusErr = await run('({ state: document.querySelector("[data-cs=cloud-panel]").dataset.state, text: document.querySelector("[data-cs=cloud-panel]").textContent, start: !!document.querySelector("[data-cs-action=share-cloud-start]") })');
  check(statusErr.state === 'offline' && statusErr.text.includes('无法读取云端分享配置') && !statusErr.start, '读取云端配置异常时降级离线并提示原因', statusErr.text);
  await run('S4Harness.closeAll(); true');
  await sleep(30);

  await resetPage('mist', 'zh');
  await run('S4Harness.api.checkImpl = () => Promise.resolve(false); true');
  await openShareReady();
  const cloudDespiteApi = await run('({ state: document.querySelector("[data-cs=cloud-panel]").dataset.state, start: !!document.querySelector("[data-cs-action=share-cloud-start]"), apiCheck: S4Harness.calls.apiCheck })');
  check(cloudDespiteApi.state === 'idle' && cloudDespiteApi.start && cloudDespiteApi.apiCheck === 0, '本地后端不可用不影响云端分享可用性', JSON.stringify(cloudDespiteApi));
  await run('S4Harness.closeAll(); true');
  await sleep(30);

  /* ============================================================
   * 5. 旧本机码分享：显式操作、仅 Api、绝不回退云端
   * ============================================================ */
  console.log('\n五、旧本机码分享独立入口');
  await resetPage('mist', 'zh');
  await run('S4Harness.api.online = false; true');
  await openShareReady();
  await run('document.querySelector("[data-cs=legacy-share]").open = true; true');
  await click('[data-cs-action=share-legacy]');
  await waitFor('!!document.querySelector("[data-cs=local-share-error]")', 3000);
  const legacyOffline = await run(`(() => ({
    text: (document.querySelector('[data-cs=legacy-share]') || {}).textContent || '',
    errorText: (document.querySelector('[data-cs=local-share-error]') || {}).textContent || '',
    calls: JSON.parse(JSON.stringify(S4Harness.calls)),
    backend: S4Harness.state.backendCalls.slice()
  }))()`);
  check(legacyOffline.errorText.includes('旧本机后端未连接') && legacyOffline.calls.apiCheck === 1 && legacyOffline.calls.create === 0 && legacyOffline.backend.slice(-1)[0] === false, '旧本机后端离线时明确提示且不回退云端', JSON.stringify(legacyOffline.calls));
  await run('S4Harness.api.online = true; S4Harness.api.createCode = "LMN789"; true');
  await click('[data-cs-action=share-legacy]');
  await waitFor('!!document.querySelector("[data-cs-action=share-copy-local]")', 3000);
  const legacyOk = await run(`(() => ({
    code: (document.querySelector('.cs-legacy-code') || {}).textContent || '',
    text: (document.querySelector('[data-cs=legacy-share]') || {}).textContent || '',
    calls: JSON.parse(JSON.stringify(S4Harness.calls)),
    note: (document.querySelector('[data-cs=legacy-share] .cs-note') || {}).textContent || ''
  }))()`);
  check(legacyOk.code === 'LMN789' && legacyOk.calls.apiCreate === 1 && legacyOk.calls.create === 0 && legacyOk.note.includes('不能跨设备') && legacyOk.note.includes('不能作为云端分享码'), '生成旧本机码只调用旧本机 Api，并保持与云端码区隔', JSON.stringify(legacyOk.calls));
  await capture('06-share-legacy-zh-light-1180x760.png', 1180, 760);
  await click('[data-cs-action=share-copy-local]');
  await sleep(40);
  check(await run('S4Harness.state.copied.slice(-1)[0] === "LMN789" && S4Harness.state.toasts.slice(-1)[0] === "已复制旧本机码"'), '复制旧本机码成功并提示');
  await run('S4Harness.closeAll(); true');
  await sleep(30);

  /* ============================================================
   * 6. 导入：加载、云端码预览与确认、取消/失败不改状态
   * ============================================================ */
  console.log('\n六、导入云端码、预览与确认');
  await resetPage('mist', 'zh');
  await run(`(async () => {
    S4Harness.state.iconStyle = 'action';
    window.__s4ImportStatusResolve = null;
    S4Harness.bridge.statusImpl = () => new Promise(r => { window.__s4ImportStatusResolve = r; });
    S4Harness.openImport();
    await new Promise(r => setTimeout(r, 30));
    return true;
  })()`);
  const importLoading = await run(`(() => ({
    root: !!document.querySelector('[data-cs=import-root]'),
    tabs: document.querySelectorAll('[data-cs-tab]').length,
    activeTab: (document.querySelector('.cs-tab.on') || {}).dataset ? document.querySelector('.cs-tab.on').dataset.csTab : '',
    cloudDisabled: document.querySelector('[data-cs=cloud-input]').disabled,
    loading: !!document.querySelector('[data-cs-panel=cloud] .cs-loading'),
    drop: !!document.querySelector('[data-cs=import-drop]'),
    privacy: (document.querySelector('.cs-privacy--soft') || {}).textContent || '',
    textarea: !!document.querySelector('[data-cs=text-input]'),
    calls: JSON.parse(JSON.stringify(S4Harness.calls))
  }))()`);
  check(importLoading.root && importLoading.tabs === 2 && importLoading.activeTab === 'cloud' && importLoading.cloudDisabled && importLoading.loading, '导入默认选中云端码并本地读取配置，加载中禁用输入', JSON.stringify(importLoading));
  check(importLoading.drop && importLoading.privacy.includes('不会修改当前轴') && importLoading.textarea && importLoading.calls.get === 0 && importLoading.calls.apiCheck === 0, '导入保留文件/文本入口、隐私说明且不自动查询', JSON.stringify(importLoading.calls));
  await run('window.__s4ImportStatusResolve({ configured: true }); true');
  await waitFor('!document.querySelector("[data-cs=cloud-input]").disabled', 3000);
  await resize(820, 560);
  const importLayout = await auditLayout();
  check(importLayout.ok, '820×560 导入就绪态无横向溢出', JSON.stringify(importLayout));
  await capture('07-import-ready-zh-light-820x560.png', 820, 560);
  await click('[data-cs-tab=local]');
  await sleep(30);
  check(await run('!!document.querySelector("[data-cs-panel=local]") && !document.querySelector("[data-cs-panel=cloud]") && S4Harness.calls.apiGet === 0 && S4Harness.calls.get === 0'), '切换到旧本机码为独立入口且不触发查询');
  await click('[data-cs-tab=cloud]');
  await sleep(30);
  await resize(1180, 760);

  await setField('[data-cs=cloud-input]', 'abc');
  await click('[data-cs-action=cloud-query]');
  await sleep(40);
  const badCode = await run('({ err: (document.querySelector("[data-cs=cloud-error]") || {}).textContent || "", get: S4Harness.calls.get, preview: !!document.querySelector("[data-cs=import-preview]") })');
  check(badCode.err.includes('分享码格式无效') && badCode.get === 0 && !badCode.preview, '云端码格式错误本地拦截，不发起查询', JSON.stringify(badCode));

  await setField('[data-cs=cloud-input]', 'abc234');
  await run(`(() => {
    S4Harness.bridge.getImpl = () => new Promise(resolve => { window.__s4CloudGetResolve = resolve; });
    return true;
  })()`);
  await click('[data-cs-action=cloud-query]');
  await waitFor('S4Harness.calls.get === 1', 3000);
  await click('[data-cs-action=cloud-query]');
  await sleep(30);
  const queryLoading = await run(`(() => {
    const btn = document.querySelector('[data-cs-action=cloud-query]');
    const inp = document.querySelector('[data-cs=cloud-input]');
    return { text: btn.textContent.trim(), disabled: btn.disabled, inputDisabled: inp.disabled, spinner: !!btn.querySelector('.cs-spinner'), get: S4Harness.calls.get };
  })()`);
  check(queryLoading.disabled && queryLoading.text.includes('查询中') && queryLoading.spinner && queryLoading.inputDisabled && queryLoading.get === 1, '查询中显示加载态并阻止重复点击', JSON.stringify(queryLoading));
  await run('window.__s4CloudGetResolve({ ok: true, code: "ABC234", payload: S4Harness.sampleSharePayload(), expiresAt: S4Harness.future(30) }); true');
  await waitFor('!!document.querySelector("[data-cs=import-preview]")', 3000);
  await sleep(40);
  const preview = await run(`(() => {
    const card = document.querySelector('[data-cs=import-preview]');
    return {
      source: (card.querySelector('.cs-source-pill') || {}).textContent || '',
      name: (card.querySelector('.cs-axis-name') || {}).textContent || '',
      text: card.textContent,
      missingChip: card.querySelectorAll('.cs-char--missing').length,
      stats: Array.from(card.querySelectorAll('.cs-stat-val')).map(n => n.textContent),
      cancel: !!card.querySelector('[data-cs-action=import-cancel]'),
      confirm: !!card.querySelector('[data-cs-action=import-confirm]'),
      active: document.activeElement && document.activeElement.dataset ? document.activeElement.dataset.csAction : '',
      applyCalls: S4Harness.state.applyCalls.length,
      state: { team: S4Harness.state.team.slice(), iconStyle: S4Harness.state.iconStyle, draft: JSON.parse(JSON.stringify(S4Harness.state.draft)) }
    };
  })()`);
  check(preview.source.includes('来源：云端码 ABC234') && preview.text.includes('赞妮') && preview.text.includes('守岸人') && preview.text.includes('ghosthero') && preview.stats.join(',') === '2 步,3 步', '查询云端码后先展示队伍与两段步数预览', JSON.stringify({ source: preview.source, stats: preview.stats, name: preview.name }));
  check(preview.missingChip === 1 && preview.text.includes('缺少角色包') && preview.text.includes('确认后会保留原槽位和全部步骤'), '缺角色包在预览中标注并说明保留槽位与步骤', preview.text.slice(0, 120));
  check(preview.cancel && preview.confirm && preview.applyCalls === 0 && preview.active === 'import-confirm', '预览阶段不修改编辑器，确认按钮获得焦点', JSON.stringify({ active: preview.active, applyCalls: preview.applyCalls }));
  await capture('08-import-preview-cloud-zh-light-1180x760.png', 1180, 760);
  await click('[data-cs-action=import-cancel]');
  await sleep(40);
  const cancelled = await run(`(() => ({
    previewGone: !document.querySelector('[data-cs=import-preview]'),
    applyCalls: S4Harness.state.applyCalls.length,
    state: { team: S4Harness.state.team.slice(), iconStyle: S4Harness.state.iconStyle, draft: JSON.parse(JSON.stringify(S4Harness.state.draft)) },
    active: document.activeElement && document.activeElement.dataset ? document.activeElement.dataset.cs : ''
  }))()`);
  check(cancelled.previewGone && cancelled.applyCalls === 0 && cancelled.state.team.join(',') === 'zani,sanhua,shorekeeper' && cancelled.state.iconStyle === 'action' && cancelled.active === 'cloud-input', '取消预览不影响草稿、队伍、图标风格并把焦点还给输入框', JSON.stringify(cancelled));

  await run('S4Harness.bridge.getImpl = null; S4Harness.bridge.shares.ABC234 = { payload: S4Harness.sampleSharePayload(), expiresAt: S4Harness.future(30) }; true');
  await click('[data-cs-action=cloud-query]');
  await waitFor('!!document.querySelector("[data-cs=import-preview]")', 3000);
  await sleep(30);
  await run(`(() => {
    S4Harness.behavior.applyPending = true;
    document.querySelector('[data-cs-action=import-confirm]').click();
    document.querySelector('[data-cs-action=import-confirm]').click();
    return true;
  })()`);
  await sleep(40);
  const applying = await run(`(() => {
    const c = document.querySelector('[data-cs-action=import-confirm]');
    const x = document.querySelector('[data-cs-action=import-cancel]');
    const call = S4Harness.state.applyCalls[0];
    return { calls: S4Harness.state.applyCalls.length, c: c && { text: c.textContent.trim(), disabled: c.disabled }, x: x && x.disabled, opts: call && call.options, team: call && call.data && call.data.team, iconStyle: S4Harness.state.iconStyle };
  })()`);
  check(applying.calls === 1 && applying.c && applying.c.disabled && applying.c.text.includes('正在导入') && applying.x, '确认导入期间禁用按钮且重复点击只调用一次', JSON.stringify(applying));
  check(applying.opts && applying.opts.confirmedMissing === true && applying.team && applying.team.join(',') === 'zani,ghosthero,shorekeeper' && applying.iconStyle === 'action', '确认时传递原始数据并标记已确认缺角色', JSON.stringify({ opts: applying.opts, team: applying.team }));
  await run('S4Harness.behavior.resolveApply(); true');
  await waitFor('!document.querySelector("#modal-import").classList.contains("on")', 3000);
  await sleep(40);
  const applied = await run('({ team: S4Harness.state.team.slice(), iconStyle: S4Harness.state.iconStyle, draft: JSON.parse(JSON.stringify(S4Harness.state.draft)), debug: S4Harness.debug() })');
  check(applied.team.join(',') === 'zani,ghosthero,shorekeeper' && applied.iconStyle === 'game' && applied.draft.startup === 2 && applied.draft.loop === 3 && applied.debug.import === null, '确认后才应用导入并同步分享者图标风格，关闭弹窗后清理会话', JSON.stringify(applied));
  await run('S4Harness.behavior.applyPending = false; S4Harness.behavior.resolveApply = null; true');

  /* ---------- 导入失败/取消不影响状态 ---------- */
  await resetPage('mist', 'zh');
  await run('S4Harness.state.iconStyle = "action"; true');
  await run(`(async () => { S4Harness.openImport(); await new Promise(r => setTimeout(r, 40)); return true; })()`);
  await run('S4Harness.bridge.getImpl = () => Promise.resolve({ ok: false, error: "NETWORK" }); true');
  await setField('[data-cs=cloud-input]', 'ABC234');
  await click('[data-cs-action=cloud-query]');
  await waitFor('!!document.querySelector("[data-cs=cloud-error]")', 3000);
  const netImport = await run('({ err: (document.querySelector("[data-cs=cloud-error]") || {}).textContent || "", preview: !!document.querySelector("[data-cs=import-preview]"), state: { team: S4Harness.state.team.slice(), iconStyle: S4Harness.state.iconStyle, draft: JSON.parse(JSON.stringify(S4Harness.state.draft)) }, apply: S4Harness.state.applyCalls.length })');
  check(netImport.err.includes('网络异常') && netImport.err.includes('.wwaxis') && !netImport.preview && netImport.state.iconStyle === 'action' && netImport.apply === 0, '云端查询网络异常不影响草稿/队伍/图标风格', JSON.stringify(netImport));

  await run('S4Harness.bridge.getImpl = () => Promise.resolve({ ok: false, error: "NOT_FOUND" }); true');
  await click('[data-cs-action=cloud-query]');
  await sleep(50);
  check((await textOf('[data-cs=cloud-error]') || '').includes('分享码不存在或已过期'), 'NOT_FOUND 显示不存在或已过期提示');

  await run('S4Harness.bridge.getImpl = () => Promise.resolve({ ok: false, error: "TIMEOUT" }); true');
  await click('[data-cs-action=cloud-query]');
  await sleep(50);
  check((await textOf('[data-cs=cloud-error]') || '').includes('响应超时'), 'TIMEOUT 显示超时提示');

  await run('S4Harness.bridge.getImpl = () => Promise.resolve({ ok: true, code: "ABC234", payload: S4Harness.sampleSharePayload(), expiresAt: new Date(Date.now() - 60000).toISOString() }); true');
  await click('[data-cs-action=cloud-query]');
  await sleep(60);
  const expiredPreview = await run('({ err: (document.querySelector("[data-cs=cloud-error]") || {}).textContent || "", preview: !!document.querySelector("[data-cs=import-preview]") })');
  check(expiredPreview.err.includes('不存在或已过期') && !expiredPreview.preview, '过期云端响应不进入预览', JSON.stringify(expiredPreview));

  await run('S4Harness.bridge.getImpl = () => Promise.resolve({ ok: true, code: "ABC234", payload: "not-base64", expiresAt: S4Harness.future(30) }); true');
  await click('[data-cs-action=cloud-query]');
  await sleep(60);
  const badPayload = await run('({ err: (document.querySelector("[data-cs=cloud-error]") || {}).textContent || "", preview: !!document.querySelector("[data-cs=import-preview]") })');
  check(badPayload.err.includes('无法解析') && !badPayload.preview, '损坏的云端 payload 不进入预览并提示改用文件', JSON.stringify(badPayload));

  const oldProtocolPayload = await run(`(() => btoa(unescape(encodeURIComponent(JSON.stringify({ v: 2, t: ['zani', 'sanhua', 'shorekeeper'], u: [], s: [['N', '旧协议']] })))))()`);
  await run('S4Harness.bridge.getImpl = () => Promise.resolve({ ok: true, code: "ABC234", payload: ' + JSON.stringify(oldProtocolPayload) + ', expiresAt: S4Harness.future(30) }); true');
  await click('[data-cs-action=cloud-query]');
  await sleep(60);
  const oldProtocol = await run('({ err: (document.querySelector("[data-cs=cloud-error]") || {}).textContent || "", preview: !!document.querySelector("[data-cs=import-preview]") })');
  check(oldProtocol.err.includes('无法解析') && !oldProtocol.preview, '云端码拒绝旧协议 v2 payload，避免误把云端码当旧分享', JSON.stringify(oldProtocol));

  await run('S4Harness.bridge.getImpl = () => Promise.resolve({ ok: true, code: "ZZZ234", payload: S4Harness.sampleSharePayload(), expiresAt: S4Harness.future(30) }); true');
  await click('[data-cs-action=cloud-query]');
  await sleep(60);
  check(await run('!document.querySelector("[data-cs=import-preview]") && (document.querySelector("[data-cs=cloud-error]") || {}).textContent.includes("异常结果")'), '响应分享码与请求码不一致时拒绝预览');

  await run('S4Harness.bridge.getImpl = () => Promise.resolve({ ok: false, error: "RATE_LIMITED", retryAfterSec: 2 }); true');
  await click('[data-cs-action=cloud-query]');
  await sleep(60);
  const qRl1 = await run(`(() => {
    const btn = document.querySelector('[data-cs-action=cloud-query]');
    return { err: (document.querySelector('[data-cs=cloud-error-text]') || {}).textContent || "", text: btn.textContent.trim(), disabled: btn.disabled, get: S4Harness.calls.get };
  })()`);
  check(qRl1.err.includes('2 秒后重试') && qRl1.disabled && qRl1.text.includes('秒后可重试'), '云端查询 429 同样按 retryAfterSec 倒计时禁用', JSON.stringify(qRl1));
  const getCountBefore = await run('S4Harness.calls.get');
  await sleep(2300);
  const qRl2 = await run(`(() => {
    const btn = document.querySelector('[data-cs-action=cloud-query]');
    return { text: btn.textContent.trim(), disabled: btn.disabled, get: S4Harness.calls.get };
  })()`);
  check(!qRl2.disabled && qRl2.text === '查询并预览' && qRl2.get === getCountBefore, '查询倒计时结束不自动重试，恢复手动查询', JSON.stringify(qRl2));
  await run('S4Harness.closeAll(); true');
  await sleep(30);

  /* ---------- 确认失败保留预览，不修改状态 ---------- */
  await resetPage('mist', 'zh');
  await run(`(async () => {
    S4Harness.state.iconStyle = 'action';
    S4Harness.bridge.getImpl = () => Promise.resolve({ ok: true, code: 'ABC234', payload: S4Harness.sampleSharePayload(), expiresAt: S4Harness.future(30) });
    S4Harness.openImport();
    await new Promise(r => setTimeout(r, 40));
    return true;
  })()`);
  await setField('[data-cs=cloud-input]', 'ABC234');
  await click('[data-cs-action=cloud-query]');
  await waitFor('!!document.querySelector("[data-cs=import-preview]")', 3000);
  await sleep(30);
  await run('S4Harness.behavior.applyResult = false; document.querySelector("[data-cs-action=import-confirm]").click(); true');
  await sleep(60);
  const applyFalse = await run(`(() => {
    const c = document.querySelector('[data-cs-action=import-confirm]');
    const x = document.querySelector('[data-cs-action=import-cancel]');
    return { preview: !!document.querySelector('[data-cs=import-preview]'), disabled: c && c.disabled, cancelDisabled: x && x.disabled, text: c && c.textContent.trim(), apply: S4Harness.state.applyCalls.length, iconStyle: S4Harness.state.iconStyle };
  })()`);
  check(applyFalse.preview && !applyFalse.disabled && !applyFalse.cancelDisabled && applyFalse.text === '确认导入' && applyFalse.apply === 1 && applyFalse.iconStyle === 'action', 'applyImportedData 返回 false 时保留预览、恢复按钮且不修改状态', JSON.stringify(applyFalse));
  await run('S4Harness.behavior.applyResult = true; S4Harness.behavior.applyError = "apply boom"; document.querySelector("[data-cs-action=import-confirm]").click(); true');
  await sleep(70);
  const applyErr = await run(`(() => ({
    previewError: (document.querySelector('[data-cs=preview-error]') || {}).textContent || "",
    preview: !!document.querySelector('[data-cs=import-preview]'),
    disabled: document.querySelector('[data-cs-action=import-confirm]').disabled,
    iconStyle: S4Harness.state.iconStyle,
    apply: S4Harness.state.applyCalls.length
  }))()`);
  check(applyErr.preview && applyErr.previewError.includes('导入失败') && applyErr.previewError.includes('apply boom') && !applyErr.disabled && applyErr.iconStyle === 'action', '确认导入抛错时显示错误并保持预览可重试，状态不变', JSON.stringify(applyErr));
  await run('S4Harness.behavior.applyError = ""; S4Harness.closeAll(); true');
  await sleep(30);

  /* ---------- 关闭与切换标签忽略过期云端查询 ---------- */
  await resetPage('mist', 'zh');
  await run(`(async () => {
    S4Harness.bridge.getImpl = () => new Promise(resolve => { window.__s4OldGet = resolve; });
    S4Harness.openImport();
    await new Promise(r => setTimeout(r, 40));
    const inp = document.querySelector('[data-cs=cloud-input]');
    inp.value = 'ABC234'; inp.dispatchEvent(new Event('input', { bubbles: true }));
    document.querySelector('[data-cs-action=cloud-query]').click();
    await new Promise(r => setTimeout(r, 30));
    return S4Harness.calls.get === 1;
  })()`);
  await click('[data-cs-tab=local]');
  await sleep(30);
  await run('window.__s4OldGet({ ok: true, code: "ABC234", payload: S4Harness.sampleSharePayload(), expiresAt: S4Harness.future(30) }); true');
  await sleep(60);
  const afterSwitch = await run('({ preview: !!document.querySelector("[data-cs=import-preview]"), localErr: !!document.querySelector("[data-cs=local-error]"), apply: S4Harness.state.applyCalls.length, get: S4Harness.calls.get, apiGet: S4Harness.calls.apiGet })');
  check(!afterSwitch.preview && !afterSwitch.localErr && afterSwitch.apply === 0 && afterSwitch.get === 1 && afterSwitch.apiGet === 0, '查询中切换标签丢弃云端过期响应且不串入口', JSON.stringify(afterSwitch));
  await run('document.querySelector("[data-cs-tab=cloud]").click(); true');
  await sleep(30);

  await run(`(() => {
    S4Harness.bridge.getImpl = () => new Promise(resolve => { window.__s4LateGet = resolve; });
    return true;
  })()`);
  await setField('[data-cs=cloud-input]', 'ABC234');
  await click('[data-cs-action=cloud-query]');
  await sleep(30);
  await click('#modal-import-close');
  await sleep(50);
  check(await run('!document.querySelector("#modal-import").classList.contains("on") && S4Harness.debug().import === null'), '关闭导入弹窗立即重置会话');
  await run(`(async () => {
    S4Harness.openImport();
    await new Promise(r => setTimeout(r, 40));
    window.__s4LateGet({ ok: true, code: 'ABC234', payload: S4Harness.sampleSharePayload(), expiresAt: S4Harness.future(30) });
    await new Promise(r => setTimeout(r, 60));
    return true;
  })()`);
  const afterCloseStale = await run('({ preview: !!document.querySelector("[data-cs=import-preview]"), err: !!document.querySelector("[data-cs=cloud-error]"), apply: S4Harness.state.applyCalls.length, get: S4Harness.calls.get })');
  check(!afterCloseStale.preview && !afterCloseStale.err && afterCloseStale.apply === 0 && afterCloseStale.get === 2, '关闭重开后忽略上一次迟到的查询响应', JSON.stringify(afterCloseStale));
  await run('S4Harness.closeAll(); true');
  await sleep(30);

  /* ============================================================
   * 7. 旧本机码导入入口
   * ============================================================ */
  console.log('\n七、旧本机码导入独立入口');
  await resetPage('mist', 'zh');
  await run(`(async () => {
    S4Harness.api.online = false;
    S4Harness.openImport();
    await new Promise(r => setTimeout(r, 40));
    document.querySelector('[data-cs-tab=local]').click();
    await new Promise(r => setTimeout(r, 30));
    return true;
  })()`);
  const localTab = await run(`(() => {
    const panel = document.querySelector('[data-cs-panel=local]');
    return { activeTab: document.querySelector('.cs-tab.on').dataset.csTab, note: (panel.querySelector('.cs-note') || {}).textContent || '', input: !!document.querySelector('[data-cs=local-input]'), err: !!document.querySelector('[data-cs=cloud-error]'), get: S4Harness.calls.get, apiGet: S4Harness.calls.apiGet };
  })()`);
  check(localTab.activeTab === 'local' && localTab.input && localTab.note.includes('只能在同一后端环境读取，不能跨设备') && localTab.get === 0 && localTab.apiGet === 0, '旧本机码标签页明确说明仅原后端可读，不自动查询', JSON.stringify(localTab));
  await setField('[data-cs=local-input]', '12');
  await click('[data-cs-action=local-query]');
  await sleep(30);
  check(await run('(document.querySelector("[data-cs=local-error]") || {}).textContent.includes("分享码格式无效") && S4Harness.calls.apiCheck === 0 && S4Harness.calls.get === 0'), '旧本机码格式错误本地拦截');
  await setField('[data-cs=local-input]', 'xyz789');
  await click('[data-cs-action=local-query]');
  await waitFor('!!document.querySelector("[data-cs=local-error]")', 3000);
  const localOffline = await run('({ err: document.querySelector("[data-cs=local-error]").textContent, calls: JSON.parse(JSON.stringify(S4Harness.calls)), backend: S4Harness.state.backendCalls.slice() })');
  check(localOffline.err.includes('旧本机后端未连接') && localOffline.calls.apiCheck === 1 && localOffline.calls.apiGet === 0 && localOffline.calls.get === 0 && localOffline.backend.slice(-1)[0] === false, '旧本机码后端离线时只提示旧后端，不回退云端或自动二次查询', JSON.stringify(localOffline.calls));

  await run('S4Harness.api.online = true; S4Harness.api.getData = Share.decodeAxis(Share.encodeAxis(S4Harness.sampleAxis())); true');
  await click('[data-cs-action=local-query]');
  await waitFor('!!document.querySelector("[data-cs=import-preview]")', 3000);
  await sleep(30);
  const localPreview = await run(`(() => {
    const card = document.querySelector('[data-cs=import-preview]');
    return { source: (card.querySelector('.cs-source-pill') || {}).textContent || '', stats: Array.from(card.querySelectorAll('.cs-stat-val')).map(n => n.textContent), calls: JSON.parse(JSON.stringify(S4Harness.calls)), apply: S4Harness.state.applyCalls.length };
  })()`);
  check(localPreview.source.includes('来源：旧本机码 XYZ789') && localPreview.stats.join(',') === '2 步,3 步' && localPreview.calls.apiGet === 1 && localPreview.calls.get === 0 && localPreview.apply === 0, '旧本机码经 Api.getShare 查询后同样先预览再确认', JSON.stringify(localPreview));
  await capture('09-import-preview-local-zh-light-1180x760.png', 1180, 760);
  await click('[data-cs-action=import-cancel]');
  await sleep(30);
  await run('S4Harness.api.getImpl = () => Promise.reject(new Error("分享码不存在或已失效")); true');
  await click('[data-cs-action=local-query]');
  await waitFor('!!document.querySelector("[data-cs=local-error]")', 3000);
  check((await textOf('[data-cs=local-error]') || '').includes('分享码不存在或已过期'), '旧本机码 404 映射为不存在或已失效');
  await run('S4Harness.api.getImpl = () => Promise.reject(new Error("timeout")); true');
  await click('[data-cs-action=local-query]');
  await sleep(50);
  check((await textOf('[data-cs=local-error]') || '').includes('响应超时'), '旧本机码超时给出明确提示');
  await run('S4Harness.closeAll(); true');
  await sleep(30);

  /* ============================================================
   * 8. 文本 / 离线链接 / JSON / Base64 与文件导入
   * ============================================================ */
  console.log('\n八、离线链接、JSON / Base64 与文件导入');
  await resetPage('mist', 'zh');
  await run(`(async () => { S4Harness.openImport(); await new Promise(r => setTimeout(r, 40)); return true; })()`);
  await click('[data-cs-action=text-preview]');
  await sleep(30);
  check(await run('(document.querySelector("[data-cs=text-error]") || {}).textContent.includes("请输入要导入的链接") && !document.querySelector("[data-cs=import-preview]")'), '空文本解析被拦截并提示输入');
  await setField('[data-cs=text-input]', 'ABC234');
  await click('[data-cs-action=text-preview]');
  await sleep(30);
  check(await run('(document.querySelector("[data-cs=text-error]") || {}).textContent.includes("6 位分享码请使用上方") && !document.querySelector("[data-cs=import-preview]") && S4Harness.calls.get === 0 && S4Harness.calls.apiGet === 0'), '纯 6 位分享码提示走上方独立入口，不自动猜来源');
  await setField('[data-cs=text-input]', 'not-a-valid-link');
  await click('[data-cs-action=text-preview]');
  await sleep(30);
  check(await run('(document.querySelector("[data-cs=text-error]") || {}).textContent.includes("分享数据解析失败") && !document.querySelector("[data-cs=import-preview]")'), '无法解析的文本提示检查链接或 JSON 格式');

  const linkText = await run('Share.buildShareUrl(S4Harness.sampleAxis())');
  await setField('[data-cs=text-input]', linkText);
  await run(`(() => {
    const ta = document.querySelector('[data-cs=text-input]');
    ta.focus();
    ta.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', ctrlKey: true, bubbles: true, cancelable: true }));
    return true;
  })()`);
  await waitFor('!!document.querySelector("[data-cs=import-preview]")', 3000);
  const linkPreview = await run('({ source: (document.querySelector("[data-cs=import-preview] .cs-source-pill") || {}).textContent || "", stats: Array.from(document.querySelectorAll("[data-cs=import-preview] .cs-stat-val")).map(n => n.textContent), apply: S4Harness.state.applyCalls.length })');
  check(linkPreview.source.includes('来源：离线链接') && linkPreview.stats.join(',') === '2 步,3 步' && linkPreview.apply === 0, '离线链接可通过 Ctrl+Enter 解析并预览，不触发联网', JSON.stringify(linkPreview));
  await click('[data-cs-action=import-cancel]');
  await sleep(30);

  const jsonText = await run('S4Harness.sampleFileText()');
  await setField('[data-cs=text-input]', jsonText);
  await click('[data-cs-action=text-preview]');
  await waitFor('!!document.querySelector("[data-cs=import-preview]")', 3000);
  const jsonPreview = await run('({ source: (document.querySelector("[data-cs=import-preview] .cs-source-pill") || {}).textContent || "", name: (document.querySelector("[data-cs=import-preview] .cs-axis-name") || {}).textContent || "" })');
  check(jsonPreview.source.includes('来源：JSON 文本') && jsonPreview.name === '合成 .wwaxis 文件轴', '.wwaxis JSON 文本解析后先预览不直接应用', JSON.stringify(jsonPreview));
  await click('[data-cs-action=import-cancel]');
  await sleep(30);

  const rawB64 = await run('Share.encodeAxis(S4Harness.sampleAxis())');
  await setField('[data-cs=text-input]', rawB64);
  await click('[data-cs-action=text-preview]');
  await waitFor('!!document.querySelector("[data-cs=import-preview]")', 3000);
  check(await run('(document.querySelector("[data-cs=import-preview] .cs-source-pill") || {}).textContent.includes("来源：离线链接")'), '纯 Base64 分享负载可解析预览');
  await click('[data-cs-action=import-cancel]');
  await sleep(30);

  const xssText = await run(`(() => {
    const ax = S4Harness.sampleAxis();
    ax.name = '<img src=x onerror="window.__s4xss=1">';
    return AxisFile.serialize(ax);
  })()`);
  await setField('[data-cs=text-input]', xssText);
  await click('[data-cs-action=text-preview]');
  await waitFor('!!document.querySelector("[data-cs=import-preview]")', 3000);
  const xss = await run(`(() => {
    const name = document.querySelector('[data-cs=import-preview] .cs-axis-name');
    return { text: name && name.textContent, imgs: name ? name.querySelectorAll('img').length : -1, flag: typeof window.__s4xss };
  })()`);
  check(xss.text === '<img src=x onerror="window.__s4xss=1">' && xss.imgs === 0 && xss.flag === 'undefined', '轴名等非可信文本只用 textContent 渲染，不产生 HTML 注入', JSON.stringify(xss));
  await click('[data-cs-action=import-cancel]');
  await sleep(30);

  await run(`(() => {
    window.wwDesktop.importAxisFile = () => Promise.resolve({ ok: true, text: S4Harness.sampleFileText(), fileName: 'synthetic.wwaxis' });
    return true;
  })()`);
  await click('[data-cs-action=import-pick-file]');
  await waitFor('!!document.querySelector("[data-cs=import-preview]")', 3000);
  const filePreview = await run('({ source: (document.querySelector("[data-cs=import-preview] .cs-source-pill") || {}).textContent || "", name: (document.querySelector("[data-cs=import-preview] .cs-axis-name") || {}).textContent || "", apply: S4Harness.state.applyCalls.length, fileErr: !!document.querySelector("[data-cs=file-error]") })');
  check(filePreview.source.includes('来源：轴文件') && filePreview.name === '合成 .wwaxis 文件轴' && filePreview.apply === 0 && !filePreview.fileErr, '原生选择 .wwaxis 文件后只产生预览，确认前不修改状态', JSON.stringify(filePreview));
  await click('[data-cs-action=import-cancel]');
  await sleep(30);

  await run('window.wwDesktop.importAxisFile = () => Promise.resolve({ ok: true, text: "{}", fileName: "bad.txt" }); true');
  await click('[data-cs-action=import-pick-file]');
  await waitFor('!!document.querySelector("[data-cs=file-error]")', 3000);
  check(await run('(document.querySelector("[data-cs=file-error]") || {}).textContent.includes("仅支持 .wwaxis 或 .json") && !document.querySelector("[data-cs=import-preview]")'), '错误扩展名文件被拒绝并提示');
  await run('window.wwDesktop.importAxisFile = () => Promise.resolve({ ok: true, text: "x".repeat(513 * 1024), fileName: "big.wwaxis" }); true');
  await click('[data-cs-action=import-pick-file]');
  await waitFor('document.querySelector("[data-cs=file-error]").textContent.includes("超过 512KB")', 3000);
  check(await run('!document.querySelector("[data-cs=import-preview]")'), '超过 512KB 的文件被拒绝并提示上限');
  await run('window.wwDesktop.importAxisFile = () => Promise.resolve({ ok: true, text: "{bad", fileName: "bad.wwaxis" }); true');
  await click('[data-cs-action=import-pick-file]');
  await waitFor('document.querySelector("[data-cs=file-error]").textContent.includes("轴数据校验失败")', 3000);
  await run('window.wwDesktop.importAxisFile = () => Promise.resolve({ ok: false, error: "EACCES" }); true');
  await click('[data-cs-action=import-pick-file]');
  await waitFor('document.querySelector("[data-cs=file-error]").textContent.includes("读取失败：EACCES")', 3000);
  check(await run('!document.querySelector("[data-cs=import-preview]")'), '损坏 JSON 与文件读取失败分别给出校验/读取错误');
  await run('window.wwDesktop.importAxisFile = () => Promise.resolve({ canceled: true }); true');
  await click('[data-cs-action=import-pick-file]');
  await sleep(40);
  check(await run('!document.querySelector("[data-cs=import-preview]")'), '取消原生文件选择不产生预览');
  // 先清掉旧错误再测拖拽
  await run(`(() => {
    window.wwDesktop.importAxisFile = () => Promise.resolve({ ok: true, text: '{bad', fileName: 'x.wwaxis' });
    return true;
  })()`);
  await click('[data-cs-action=import-pick-file]');
  await waitFor('document.querySelector("[data-cs=file-error]").textContent.includes("轴数据校验失败")', 3000);

  const dropResult = await run(`(async () => {
    window.__s4BubbleDrops = 0;
    window.__s4BubbleHandler = () => { window.__s4BubbleDrops += 1; };
    window.addEventListener('drop', window.__s4BubbleHandler);
    const file = new File([S4Harness.sampleFileText()], 'dropped.wwaxis', { type: 'application/json' });
    const ev = new Event('drop', { bubbles: true, cancelable: true });
    Object.defineProperty(ev, 'dataTransfer', { value: { files: [file], types: ['Files'] } });
    window.dispatchEvent(ev);
    await new Promise(r => setTimeout(r, 120));
    window.removeEventListener('drop', window.__s4BubbleHandler);
    return {
      prevented: ev.defaultPrevented,
      bubble: window.__s4BubbleDrops,
      source: (document.querySelector('[data-cs=import-preview] .cs-source-pill') || {}).textContent || '',
      fileErr: !!document.querySelector('[data-cs=file-error]')
    };
  })()`);
  check(dropResult.prevented && dropResult.bubble === 0 && dropResult.source.includes('来源：轴文件') && !dropResult.fileErr, '导入弹窗打开时捕获阶段拦截文件拖放，仅预览并阻止旧的全局直导入', JSON.stringify(dropResult));
  await click('[data-cs-action=import-cancel]');
  await sleep(30);
  await run('S4Harness.closeAll(); true');
  await sleep(40);
  const closedDrop = await run(`(async () => {
    window.__s4BubbleDrops = 0;
    const handler = () => { window.__s4BubbleDrops += 1; };
    window.addEventListener('drop', handler);
    const file = new File(['x'], 'closed.wwaxis');
    const ev = new Event('drop', { bubbles: true, cancelable: true });
    Object.defineProperty(ev, 'dataTransfer', { value: { files: [file], types: ['Files'] } });
    window.dispatchEvent(ev);
    await new Promise(r => setTimeout(r, 30));
    window.removeEventListener('drop', handler);
    return { bubble: window.__s4BubbleDrops, prevented: ev.defaultPrevented, preview: !!document.querySelector('[data-cs=import-preview]') };
  })()`);
  check(closedDrop.bubble === 1 && !closedDrop.prevented && !closedDrop.preview, '导入弹窗关闭时不拦截原有全局拖放行为', JSON.stringify(closedDrop));

  await resetPage('mist', 'zh');
  await run('delete window.wwDesktop.importAxisFile; true');
  await run(`(async () => { S4Harness.openImport(); await new Promise(r => setTimeout(r, 40)); return true; })()`);
  const fallbackPick = await run(`(() => {
    const inp = document.querySelector('[data-cs=file-input]');
    let clicks = 0;
    inp.click = function () { clicks += 1; };
    document.querySelector('[data-cs-action=import-pick-file]').click();
    return { clicks, exists: !!inp, accept: inp.accept };
  })()`);
  check(fallbackPick.exists && fallbackPick.clicks === 1 && fallbackPick.accept === '.wwaxis,.json', '桌面原生选择不可用时回退隐藏文件输入', JSON.stringify(fallbackPick));
  await run('S4Harness.closeAll(); true');
  await sleep(30);

  /* ============================================================
   * 9. 中英文、深浅主题、窄窗口与键盘焦点
   * ============================================================ */
  console.log('\n九、中英文、深浅主题、窄窗口与键盘交互');
  await resetPage('mist', 'zh');
  await run(`(async () => {
    S4Harness.bridge.createImpl = () => Promise.resolve({ ok: true, code: 'ABC234', expiresAt: S4Harness.future(30) });
    S4Harness.openShare();
    await new Promise(r => setTimeout(r, 40));
    document.querySelector('[data-cs-action=share-cloud-start]').click();
    await new Promise(r => setTimeout(r, 20));
    document.querySelector('[data-cs-action=share-cloud-confirm]').click();
    await new Promise(r => setTimeout(r, 60));
    return true;
  })()`);
  await run('I18n.setLang("en"); true');
  await sleep(80);
  const enShare = await run(`(() => ({
    title: (document.querySelector('#modal-share .modal-header h2') || {}).textContent || '',
    closeLabel: (document.querySelector('#modal-share-close') || {}).getAttribute ? document.querySelector('#modal-share-close').getAttribute('aria-label') : '',
    rootText: (document.querySelector('[data-cs=share-root]') || {}).textContent || '',
    code: Array.from(document.querySelectorAll('[data-cs=cloud-code] .cs-code-char')).map(n => n.textContent).join(''),
    enDict: AppCloudShare.EN['复制分享码'],
    i18nDict: I18n.EN['复制分享码'],
    lang: document.documentElement.lang
  }))()`);
  check(enShare.title.trim() === 'Share current axis' && enShare.closeLabel === 'Close' && enShare.lang === 'en', '英文模式更新标题、关闭按钮无障碍标签与页面语言', JSON.stringify({ title: enShare.title, close: enShare.closeLabel, lang: enShare.lang }));
  check(enShare.rootText.includes('Cloud sharing') && enShare.rootText.includes('Copy code') && enShare.rootText.includes('Copy full share text') && enShare.rootText.includes('Offline sharing') && enShare.rootText.includes('Legacy local code (old backend only)') && enShare.rootText.includes('Valid until') && enShare.code === 'ABC234', '分享完成态英文文案完整且六位码不丢失', enShare.rootText.slice(0, 180));
  check(enShare.enDict === 'Copy code' && enShare.i18nDict === 'Copy code', '英文词典导出与公共 I18n.EN 注册一致', JSON.stringify({ en: enShare.enDict, i18n: enShare.i18nDict }));
  await run('Theme.apply({ preset: "midnight" }); true');
  await sleep(60);
  const darkAudit = await run('({ mode: document.documentElement.dataset.themeMode, bg: getComputedStyle(document.body).getPropertyValue("--bg").trim(), codeBg: getComputedStyle(document.querySelector(".cs-code-char")).backgroundColor })');
  check(darkAudit.mode === 'dark' && darkAudit.bg === '#0b0d16' && darkAudit.codeBg !== 'rgb(254, 254, 255)', '深色主题变量生效并映射到分享码卡片', JSON.stringify(darkAudit));
  const enDarkLayout = await auditLayout();
  check(enDarkLayout.ok, '1180×760 英文深色分享完成态无溢出', JSON.stringify(enDarkLayout));
  await capture('10-share-code-en-dark-1180x760.png', 1180, 760);
  await resize(820, 560);
  await sleep(150);
  const narrowShareAudit = await auditLayout();
  check(narrowShareAudit.ok, '820×560 英文深色分享完成态无横向溢出且弹窗完整', JSON.stringify(narrowShareAudit));
  await capture('11-share-code-en-dark-820x560.png', 820, 560);
  await run('S4Harness.closeAll(); true');
  await sleep(30);

  await run('I18n.setLang("zh", { silent: true }); Theme.apply({ preset: "mist" }); true');
  await openShareReady();
  const zhNarrowAudit = await auditLayout();
  check(zhNarrowAudit.ok, '820×560 中文浅色分享就绪态无横向溢出', JSON.stringify(zhNarrowAudit));
  await capture('12-share-idle-zh-light-820x560.png', 820, 560);
  await run('S4Harness.closeAll(); true');
  await resize(1180, 760);

  // 长文本 + 隐私英文 + 导入预览英文深色
  const longAxis = await run(`(() => {
    const ax = S4Harness.sampleAxis();
    ax.name = '超长合成轴名称'.repeat(10).slice(0, 60);
    return ax;
  })()`);
  await resize(820, 560);
  await run('S4Harness.openShare(' + JSON.stringify(longAxis) + '); true');
  await sleep(70);
  const longAudit = await run(`(() => {
    const nameEl = document.querySelector('[data-cs=summary] .cs-axis-name');
    return { layout: true, text: nameEl.textContent, ellipsis: nameEl.scrollWidth > nameEl.clientWidth, height: Math.round(document.querySelector('.modal-overlay.on .modal').getBoundingClientRect().height) };
  })()`);
  const longLayout = await auditLayout();
  check(longAudit.text.length === 60 && longAudit.ellipsis && longLayout.ok, '820×560 长轴名省略显示且不造成横向溢出', JSON.stringify({ longAudit, longLayout }));
  await run('S4Harness.closeAll(); true');
  await resize(1180, 760);
  await sleep(30);

  await resetPage('midnight', 'en');
  await run(`(async () => {
    S4Harness.openImport();
    await new Promise(r => setTimeout(r, 40));
    const privacy = document.querySelector('.cs-privacy--soft').textContent;
    const ta = document.querySelector('[data-cs=text-input]');
    ta.value = S4Harness.sampleFileText(); ta.dispatchEvent(new Event('input', { bubbles: true }));
    document.querySelector('[data-cs-action=text-preview]').click();
    await new Promise(r => setTimeout(r, 50));
    const card = document.querySelector('[data-cs=import-preview]');
    const info = {
      privacy,
      title: document.querySelector('#modal-import .modal-header h2').textContent.trim(),
      source: (card.querySelector('.cs-source-pill') || {}).textContent || '',
      previewTitle: (card.querySelector('.cs-section-title') || {}).textContent || '',
      confirm: (card.querySelector('[data-cs-action=import-confirm]') || {}).textContent || '',
      cancel: (card.querySelector('[data-cs-action=import-cancel]') || {}).textContent || '',
      root: document.querySelector('[data-cs=import-root]').textContent
    };
    window.__s4EnImport = info;
    return info;
  })()`);
  const enImport = await run('window.__s4EnImport');
  check(enImport.title === 'Import axis' && enImport.previewTitle.includes('Import preview') && enImport.confirm.trim() === 'Confirm import' && enImport.cancel.trim() === 'Cancel preview' && enImport.source.includes('Source: JSON text'), '导入预览英文文案完整', JSON.stringify({ title: enImport.title, previewTitle: enImport.previewTitle, confirm: enImport.confirm, source: enImport.source }));
  check(enImport.privacy.includes('third-party cloud service') && enImport.privacy.includes('30 days') && enImport.privacy.includes('sensitive information') && enImport.root.includes('Drop a .wwaxis file here') && enImport.root.includes('Legacy local code'), '导入英文隐私提示与文件/旧本机码入口完整', enImport.privacy);
  const importEnLayout = await auditLayout();
  check(importEnLayout.ok, '1180×760 英文深色导入预览无溢出', JSON.stringify(importEnLayout));
  await capture('13-import-preview-en-dark-1180x760.png', 1180, 760);
  await run('S4Harness.closeAll(); true');
  await sleep(30);

  await run('I18n.setLang("zh", { silent: true }); Theme.apply({ preset: "mist" }); true');
  await openShareReady();
  const shareFocus = await run(`(async () => {
    const opener = document.getElementById('s4-mock-share-btn');
    S4Harness.closeAll();
    opener.focus();
    S4Harness.openShare();
    await new Promise(r => setTimeout(r, 100));
    const modal = document.querySelector('#modal-share .modal');
    const initFocus = modal.contains(document.activeElement);
    const all = Array.from(modal.querySelectorAll('a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])')).filter(n => n.offsetParent !== null);
    const first = all[0]; const last = all[all.length - 1];
    last.focus();
    last.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true }));
    const wrappedForward = document.activeElement === first;
    first.focus();
    first.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', shiftKey: true, bubbles: true, cancelable: true }));
    const wrappedBack = document.activeElement === last;
    return { initFocus, count: all.length, wrappedForward, wrappedBack, active: document.activeElement && document.activeElement.dataset ? (document.activeElement.dataset.csAction || document.activeElement.dataset.cs || '') : '', activeTag: document.activeElement && document.activeElement.tagName, activeClass: document.activeElement && document.activeElement.className, firstTag: first && first.outerHTML.slice(0, 90), lastTag: last && last.outerHTML.slice(0, 90) };
  })()`);
  check(shareFocus.initFocus && shareFocus.wrappedForward && shareFocus.wrappedBack && shareFocus.count >= 4, '打开弹窗焦点进入弹窗，Tab / Shift+Tab 在弹窗内循环', JSON.stringify(shareFocus));
  await run('document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); true');
  await sleep(60);
  const escClose = await run('({ open: document.querySelector("#modal-share").classList.contains("on"), focused: document.activeElement && document.activeElement.id, debug: S4Harness.debug() })');
  check(!escClose.open && escClose.focused === 's4-mock-share-btn' && escClose.debug.share === null, 'Esc 关闭分享弹窗、清理会话并把焦点还给触发入口', JSON.stringify(escClose));

  await run('S4Harness.openImport(); true');
  await sleep(80);
  const importFocus = await run('({ inside: document.querySelector("#modal-import .modal").contains(document.activeElement), tabs: document.querySelectorAll("[data-cs-tab]").length })');
  check(importFocus.inside && importFocus.tabs === 2, '打开导入弹窗焦点进入弹窗且两个来源标签可操作');
  await run('document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); true');
  await sleep(60);
  check(await run('!document.querySelector("#modal-import").classList.contains("on") && S4Harness.debug().import === null'), 'Esc 关闭导入弹窗并重置会话');
  await run('document.getElementById("modal-import").click(); true');
  await sleep(20);
  check(await run('!document.querySelector("#modal-import").classList.contains("on")'), '遮罩点击在关闭状态无副作用');

  /* ---------- 限流截图：分享 60 秒倒计时 ---------- */
  await resetPage('mist', 'zh');
  await run(`(async () => {
    S4Harness.bridge.createImpl = () => Promise.resolve({ ok: false, error: 'RATE_LIMITED', retryAfterSec: 60 });
    S4Harness.openShare();
    await new Promise(r => setTimeout(r, 40));
    document.querySelector('[data-cs-action=share-cloud-start]').click();
    await new Promise(r => setTimeout(r, 20));
    document.querySelector('[data-cs-action=share-cloud-confirm]').click();
    await new Promise(r => setTimeout(r, 80));
    return true;
  })()`);
  await capture('14-share-rate-limit-zh-light-1180x760.png', 1180, 760);
  await run('S4Harness.closeAll(); true');
  await sleep(30);

  /* ---------- 导入错误态截图 ---------- */
  await resetPage('mist', 'zh');
  await run(`(async () => {
    S4Harness.bridge.getImpl = () => Promise.reject(new Error('network down'));
    S4Harness.openImport();
    await new Promise(r => setTimeout(r, 40));
    const inp = document.querySelector('[data-cs=cloud-input]');
    inp.value = 'ABC234'; inp.dispatchEvent(new Event('input', { bubbles: true }));
    document.querySelector('[data-cs-action=cloud-query]').click();
    await new Promise(r => setTimeout(r, 70));
    return true;
  })()`);
  const errShotLayout = await auditLayout();
  check(errShotLayout.ok, '1180×760 导入网络错误态布局正常', JSON.stringify(errShotLayout));
  await capture('15-import-error-zh-light-1180x760.png', 1180, 760);
  await run('S4Harness.closeAll(); true');
  await sleep(30);

  check(pageErrors.length === 0, '页面无未预期 console.error', pageErrors.join(' || '));
  fs.writeFileSync(path.join(SHOT_DIR, 'screenshots.json'), JSON.stringify({ generatedAt: new Date().toISOString(), app: 'WWAxis 1.1.0 S4', viewportScale: 1, shots }, null, 2) + '\n');
  assert.equal(shots.length, 15, 'S4 必须完成全部截图');
  if (process.env.WWAXIS_S4_COMPLETION === '1') fs.writeFileSync(path.join(os.tmpdir(), 's4-complete'), 'ok', { flag: 'wx' });
  console.log('\nS4 云端分享与导入 UI: ' + count + ' 项 · 通过 ' + count + ' · 失败 0');
  console.log('截图目录: ' + SHOT_DIR);
}

setTimeout(() => { console.error('全局超时'); app.exit(1); }, 180000).unref();
app.whenReady().then(main).then(() => {
  if (win) win.destroy();
  app.exit(0);
}, err => {
  console.error('\n✗ S4 测试失败:');
  console.error(err && err.stack ? err.stack : err);
  if (pageErrors.length) console.error('页面错误: ' + pageErrors.join(' || '));
  // 让受管入口在窗口仍存在时抓取失败证据并以非零状态退出。
  app.exit(1);
});
