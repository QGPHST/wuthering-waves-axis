/* ============================================================
 * Electron 集成测试 · 主窗口
 *
 * 覆盖 1.0.1 新增的主窗口端到端链路:
 *   - 左侧导航五页面切换
 *   - 角色详情弹窗与队伍槽位
 *   - 全屏轴编辑面板：左侧技能图标追加到当前编辑段
 *   - 轴文件管理：保存当前轴到 axis-files 并列表展示，支持更改 / 恢复目录
 *   - 设置页图标风格选项、关于页版本号
 *
 * 运行: node tests/run-all.mjs 或 electron tests/e2e/main-window.test.js
 * 说明: 使用临时 userData，不污染真实配置。
 * ============================================================ */

'use strict';

const electronModule = require('electron');
if (typeof electronModule === 'string' || !electronModule.app) {
  console.error('✗ 这个测试必须在 Electron 主进程里跑（npm test 会自动处理）');
  process.exit(1);
}

const { app, ipcMain, dialog } = electronModule;
const path = require('path');
const fs = require('fs');
const os = require('os');

const ROOT = path.resolve(__dirname, '..', '..');
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'wwaxis-main-e2e-'));
const USER_DATA = path.join(TMP, 'userData');
const AXIS_DIR = path.join(USER_DATA, 'axis-files');
const CUSTOM_AXIS_DIR = path.join(TMP, 'custom-axis-files');

fs.mkdirSync(USER_DATA, { recursive: true });
fs.mkdirSync(AXIS_DIR, { recursive: true });
process.env.WW_AXIS_DATA_DIR = path.join(TMP, 'data');
app.setPath('userData', USER_DATA);

let pass = 0;
let fail = 0;

function check(name, cond, detail) {
  if (cond) {
    pass += 1;
    console.log('  \u2713 ' + name);
  } else {
    fail += 1;
    console.log('  \u2717 ' + name + (detail ? ' \u2192 ' + detail : ''));
  }
}

const sleep = ms => new Promise(r => setTimeout(r, ms));

async function waitFor(win, script, timeout = 15000) {
  const started = Date.now();
  let last = null;
  while (Date.now() - started < timeout) {
    try {
      last = await win.webContents.executeJavaScript(script);
      if (last) return last;
    } catch (err) {
      last = err.message;
    }
    await sleep(120);
  }
  return last;
}

const AXIS_SIZE_SHOT_DIR = process.env.AXIS_SIZE_SCREENSHOT_DIR
  ? path.resolve(process.env.AXIS_SIZE_SCREENSHOT_DIR) : '';

async function captureAxisShot(win, fileName) {
  if (!AXIS_SIZE_SHOT_DIR) return;
  const dbg = win.webContents.debugger;
  let attached = false;
  if (!dbg.isAttached()) { dbg.attach('1.3'); attached = true; }
  try {
    const result = await dbg.sendCommand('Page.captureScreenshot', { format: 'png' });
    fs.mkdirSync(AXIS_SIZE_SHOT_DIR, { recursive: true });
    fs.writeFileSync(path.join(AXIS_SIZE_SHOT_DIR, fileName), Buffer.from(result.data, 'base64'));
  } finally {
    if (attached && dbg.isAttached()) dbg.detach();
  }
}

function expectedFileSizeText(bytes) {
  if (bytes < 1024) return bytes + ' B';
  if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(1) + ' KB';
  return (bytes / 1024 / 1024).toFixed(1) + ' MB';
}

/* ---------- 最小 IPC 桥接（只覆盖主窗口会用到的接口） ---------- */

const recordCalls = [];
const windowCalls = [];
const overlayAxisCalls = [];
const shownAxes = [];
let packList = [];
const iconStyleCalls = [];
let iconStyleState = 'game';
const gpuModeCalls = [];
let gpuModeState = 'auto';
const axisDir = AXIS_DIR;
const HOTKEY_DEFAULTS = { play: 'F7', lock: 'F6', peek: 'F5' };
const hotkeyState = { play: 'F7', lock: 'F6', peek: 'F5' };

function hotkeyInfo(action) {
  const key = action === 'lock' || action === 'peek' ? action : 'play';
  const value = hotkeyState[key];
  return {
    action: key,
    hotkey: value,
    active: value,
    visible: true,
    label: value || '未设置',
    defaultHotkey: HOTKEY_DEFAULTS[key]
  };
}

function registerIpc(Settings, Windows, dataGuard) {
  const { createRecordRecovery } = require('../../desktop/record-recovery');
  const { createRecordDelivery } = require('../../desktop/record-state');
  const { trustedFrame } = require('../../desktop/record-permission');
  const recovery = createRecordRecovery(USER_DATA);
  const { sendToMain } = createRecordDelivery({
    ipcMain, Windows, dataGuard, recordRecovery: recovery
  }, trustedFrame);
  ipcMain.handle('window:is-maximized', () => ({ maximized: false }));
  ipcMain.handle('window:minimize', () => { windowCalls.push('minimize'); return true; });
  ipcMain.handle('window:maximize-toggle', () => { windowCalls.push('maximize'); return { maximized: false }; });
  ipcMain.handle('window:close', () => { windowCalls.push('close'); return true; });
  ipcMain.handle('window:close-preference', (_event, action) => {
    if (['ask', 'tray', 'quit'].includes(action)) Settings.patch({ app: { closeAction: action } });
    return Settings.get().app.closeAction;
  });
  ipcMain.handle('theme:set-bg', () => true);
  ipcMain.handle('overlay:status', () => ({ visible: false, editing: false, compact: false, hasAxis: false }));
  ipcMain.handle('overlay:show', (_e, axis) => {
    shownAxes.push(axis);
    return true;
  });
  ipcMain.handle('overlay:update-axis', (_e, axis) => {
    overlayAxisCalls.push(axis);
    return true;
  });
  ipcMain.handle('overlay:get-settings', () => Settings.get().overlay);
  ipcMain.handle('keymap:get', () => Settings.get().keymap);
  ipcMain.handle('play:get', () => Settings.get().play);
  // 悬浮窗快捷键: 与主进程 hotkey-ipc 同形返回
  ipcMain.handle('hotkey:get', (_e, action) => Object.assign({ ok: true }, hotkeyInfo(action)));
  ipcMain.handle('hotkey:get-all', () => ({
    ok: true,
    visible: true,
    defaults: Object.assign({}, HOTKEY_DEFAULTS),
    actions: { play: hotkeyInfo('play'), lock: hotkeyInfo('lock'), peek: hotkeyInfo('peek') }
  }));
  ipcMain.handle('hotkey:set', (_e, payload) => {
    const data = payload && typeof payload === 'object'
      ? payload
      : { action: 'play', value: payload };
    const action = data.action === 'lock' || data.action === 'peek' ? data.action : 'play';
    const accel = typeof data.value === 'string' ? data.value.trim() : '';
    if (accel && !/^(?:F(?:[1-9]|1[0-9]|2[0-4])|(?:Ctrl|Alt|Shift|Super)\+)/.test(accel)) {
      return { ok: false, error: '快捷键已被其他程序占用' };
    }
    if (accel && Object.keys(hotkeyState).some(key => key !== action && hotkeyState[key] === accel)) {
      return { ok: false, error: '该快捷键已被另一个动作占用' };
    }
    hotkeyState[action] = accel;
    return {
      ok: true,
      action,
      hotkey: accel,
      active: accel,
      label: accel || '未设置',
      defaultHotkey: HOTKEY_DEFAULTS[action]
    };
  });
  // 操作录制（主窗口只负责打开准备悬浮窗与接收结果，正式录制由悬浮窗开始）
  let recordPhase = 'idle';
  let sessionSerial = 0;
  let prepared = null;
  ipcMain.handle('record:prepare', (event, payload) => {
    if (!trustedFrame(event, Windows.getMainWindow()) || recovery.busy()) return { ok: false };
    const data = payload && typeof payload === 'object' ? payload : {};
    recordCalls.push(data);
    prepared = { sessionId: ++sessionSerial, target: data.target, team: data.team };
    recordPhase = 'preparing';
    return {
      ok: true,
      sessionId: prepared.sessionId,
      status: {
        phase: 'preparing', recording: false, sessionId: prepared.sessionId, team: data.team || [],
        startSlot: data.startSlot, count: 0, recent: [], elapsedMs: 0
      }
    };
  });
  ipcMain.handle('record:start', () => ({
    ok: true, status: { phase: 'countdown', recording: false, countdown: 3 }
  }));
  ipcMain.handle('record:stop', () => ({ ok: true, steps: [] }));
  ipcMain.handle('record:cancel', () => { prepared = null; recordPhase = 'idle'; return { ok: true }; });
  ipcMain.handle('record:status', () => ({ phase: recordPhase, recording: false }));
  ipcMain.handle('input-follow:get', () => ({
    requested: false, active: false, available: false, mode: 'timed',
    mouseSwitch: { enabled: false }
  }));
  ipcMain.handle('update:get-config', () => ({
    version: app.getVersion(), manifestUrl: '', envUrl: null, effectiveUrl: null, lastCheckAt: 0
  }));
  // 1.0.1: 语言 / 备份 / 角色包 / 自动更新
  ipcMain.handle('app:get-language', () => ({ language: 'zh' }));
  ipcMain.handle('app:set-language', (_e, language) => ({ ok: true, language }));
  ipcMain.handle('app:get-icon-style', () => ({ ok: true, iconStyle: iconStyleState }));
  ipcMain.handle('app:set-icon-style', (_e, style) => {
    iconStyleState = style === 'action' ? 'action' : 'game';
    iconStyleCalls.push(iconStyleState);
    return { ok: true, iconStyle: iconStyleState };
  });
  ipcMain.handle('app:get-gpu-mode', () => ({ ok: true, mode: gpuModeState, restartRequired: true }));
  ipcMain.handle('app:set-gpu-mode', (_e, mode) => {
    gpuModeState = ['auto', 'no-raster', 'compat'].includes(mode) ? mode : 'auto';
    gpuModeCalls.push(gpuModeState);
    return { ok: true, mode: gpuModeState, restartRequired: true };
  });
  ipcMain.handle('prefs:get', () => ({ language: 'zh' }));
  ipcMain.handle('update:auto-get', () => ({ available: false, enabled: false }));
  ipcMain.handle('update:auto-set', () => ({ available: false, enabled: false }));
  ipcMain.handle('packs:list', async () => {
    if (packList.length) await sleep(400);
    return { ok: true, packs: packList, dir: '' };
  });
  ipcMain.handle('packs:get-all', () => ({ ok: true, packs: [] }));

  return {
    completeRecording(steps) {
      if (!prepared || !prepared.target) throw Error('录制模拟缺少已准备的会话或目标');
      const { sessionId, target, team } = prepared;
      const delivery = recovery.capture({
        ok: true, reason: 'manual', count: steps.length, team, steps, sessionId
      }, target);
      // 与正式桥接相同：先保留结果、推送完成，再广播空闲。不启动真实输入。
      sendToMain('record:done', delivery);
      prepared = null;
      recordPhase = 'idle';
      sendToMain('record:state', { phase: recordPhase, recording: false });
      return delivery;
    }
  };
}

/* ---------- 主流程 ---------- */

async function main() {
  const { createAppServer } = require(path.join(ROOT, 'server', 'server.js'));
  const Settings = require(path.join(ROOT, 'desktop', 'settings.js'));
  const Windows = require(path.join(ROOT, 'desktop', 'window-manager.js'));
  const AxisFiles = require('../../desktop/axis-files.js');

  const backend = await createAppServer({ port: 0 });
  Settings.init();
  Windows.init(backend.port);
  // 轴文件管理走真实桌面模块（temp userData），避免 mock 掩盖字段缺失
  require('../../desktop/ipc/axis-files/library')({
    ipcMain, Settings, axisFiles: AxisFiles
  }, event => electronModule.BrowserWindow.fromWebContents(event.sender));
  require('../../desktop/ipc/cloud-share-ipc')({ ipcMain, Windows }, { baseUrl: '' });
  require('../../desktop/ipc/app-links-ipc')({ app, ipcMain, Settings, Windows });
  ipcMain.handle('gamepad:request', () => ({
    available: false, devices: [], settings: Settings.get().inputFollow.gamepad
  }));
  const { createDataGuard } = require('../../desktop/update-data');
  const dataGuard = createDataGuard({
    userDataDir: USER_DATA, storeDir: backend.storeDir, appVersion: app.getVersion(),
    port: backend.port, originalPort: backend.port
  });
  require('../../desktop/update-data/ipc')({ app, ipcMain }, dataGuard);
  const recording = registerIpc(Settings, Windows, dataGuard);

  const win = Windows.createMainWindow();
  check('主窗口已创建', !!win);
  if (!win) return;
  // 测试窗口被终端 / 其他窗口遮挡时 Chromium 会节流 rAF 与定时器，导致 FPS 与耗时断言漂移
  win.webContents.setBackgroundThrottling(false);

  await new Promise((resolve, reject) => {
    if (!win.webContents.isLoading()) return resolve();
    const timer = setTimeout(() => reject(new Error('主窗口加载超时')), 20000);
    win.webContents.once('did-finish-load', () => { clearTimeout(timer); resolve(); });
  });

  const ready = await waitFor(win, `(() => {
    const list = document.querySelectorAll('.char-item').length;
    return list > 0 ? list : 0;
  })()`);
  check('角色列表已渲染', ready > 0, 'char-item=' + ready);
  check('主窗口在临时存档就绪后加载', await win.webContents.executeJavaScript(
    "UpdateData.getStatus().bridged && UpdateData.getStatus().state === 'ready'"));
  const cloud = await win.webContents.executeJavaScript(
    "Promise.all([wwDesktop.cloudShare.getStatus(), wwDesktop.cloudShare.create(''), wwDesktop.cloudShare.get('ABC234'), typeof AppCloudShare.openImport])");
  check('正式 preload 可达云分享 IPC，未配置时双向拒绝且界面已加载', cloud[0].configured === false &&
    cloud[1].error === 'NOT_CONFIGURED' && cloud[2].error === 'NOT_CONFIGURED' && cloud[3] === 'function');
  const studioDefault = await win.webContents.executeJavaScript(`(() => {
    AppShell.showPage('editor');
    const nav = document.getElementById('nav-rail');
    const brandInfo = selector => {
      const img = document.querySelector(selector + ' img.brand-mark');
      const rect = img?.getBoundingClientRect();
      const style = img ? getComputedStyle(img) : null;
      return {
        ok: !!img && img.complete && img.naturalWidth > 0 && rect.width >= 26 && rect.width <= 32 &&
          Math.abs(rect.width - rect.height) < 0.5 && rect.left >= 0 && rect.left < 48 &&
          rect.top >= 0 && rect.top < 48,
        src: img ? img.getAttribute('src') : '',
        width: rect ? Math.round(rect.width * 10) / 10 : 0,
        height: rect ? Math.round(rect.height * 10) / 10 : 0,
        transparent: style ? style.backgroundColor === 'rgba(0, 0, 0, 0)' : false,
        pointer: style ? style.pointerEvents : ''
      };
    };
    const studioBrand = brandInfo('#studio-nav');
    const unified = !nav.offsetWidth && !document.getElementById('btn-open-axis-editor').offsetWidth &&
      document.getElementById('studio-nav').offsetWidth > 0;
    document.getElementById('studio-nav').click();
    const fallback = nav.offsetWidth > 0;
    nav.querySelector('[data-editor-layout=classic]').click();
    const classicBrand = brandInfo('.brand');
    return {
      nav: unified && fallback && document.getElementById('btn-open-axis-editor').offsetWidth > 0,
      studioBrand, classicBrand
    };
  })()`);
  check('首次进入统一工作区，可从左上导航回退经典布局', studioDefault.nav);
  check('新工作区与经典布局左上角均显示品牌图标', studioDefault.studioBrand.ok && studioDefault.classicBrand.ok,
    JSON.stringify(studioDefault));
  check('主窗口品牌图标使用透明矢量版本且背景透明、不拦截点击',
    [studioDefault.studioBrand, studioDefault.classicBrand].every(brand =>
      brand.src === 'assets/brand/logo-transparent.svg' && brand.width === 28 &&
      brand.height === 28 && brand.transparent && brand.pointer === 'none'),
    JSON.stringify(studioDefault));

  /* 1. 导航五页面 */
  console.log('\n导航页面');
  for (const page of ['home', 'editor', 'files', 'settings', 'about']) {
    const state = await win.webContents.executeJavaScript(`(() => {
      const btn = document.querySelector('.nav-item[data-page="${page}"]');
      if (btn) btn.click();
      const active = document.querySelector('.page.active');
      return { page: active ? active.dataset.page : null, nav: !!btn };
    })()`);
    check('切换到 ' + page + ' 页', state.nav && state.page === page, JSON.stringify(state));
  }

  /* 1.5 动作栏空白处拖动窗口 */
  console.log('\n主窗口动作栏拖拽');
  const actionDrag = await win.webContents.executeJavaScript(`(() => {
    AppShell.showPage('editor');
    const region = el => {
      if (!el) return '';
      const style = getComputedStyle(el);
      return String(style.webkitAppRegion || style.getPropertyValue('-webkit-app-region') || '').trim();
    };
    return {
      bar: region(document.getElementById('action-bar')),
      save: region(document.getElementById('btn-save')),
      overlay: region(document.getElementById('btn-overlay')),
      mode: region(document.getElementById('mode-toggle')),
      team: region(document.getElementById('btn-team-menu'))
    };
  })()`);
  check('动作栏空白处可拖动窗口', actionDrag.bar === 'drag', JSON.stringify(actionDrag));
  check('动作栏按钮 / 下拉 / 分段控件不参与拖动',
    actionDrag.save === 'no-drag' && actionDrag.overlay === 'no-drag' &&
    actionDrag.mode === 'no-drag' && actionDrag.team === 'no-drag',
    JSON.stringify(actionDrag));

  /* 2. 角色详情与队伍 */
  console.log('\n队伍');
  const detail = await win.webContents.executeJavaScript(`(() => {
    const row = document.querySelector('.char-item');
    if (!row) return { opened: false };
    row.click();
    const modal = document.getElementById('modal-char');
    return { opened: !!(modal && modal.classList.contains('on')) };
  })()`);
  check('点击角色打开详情弹窗', detail.opened === true);

  // 赞妮专属多形态招式：卡片可点击加入轴、沿用基础动作按键；通用 4 图标与协奏技能不再出现
  const zaniDetail = await win.webContents.executeJavaScript(`(async () => {
    const teamBefore = App.getTeam().slice();
    const segBefore = Timeline.getActive();
    AppCharDetail.open('zani');
    await new Promise(r => setTimeout(r, 120));
    const body = document.getElementById('char-detail-body');
    const standard = [...body.querySelectorAll('.cd-skills:not(.cd-extra-skills) .cd-skill')].map(el => el.dataset.action);
    const extras = [...body.querySelectorAll('.cd-extra-skill')].map(el => ({
      variant: el.dataset.variant || '', action: el.dataset.action || '',
      name: (el.querySelector('.cd-skill-name')?.textContent || '').trim(),
      key: (el.querySelector('.cd-skill-key')?.textContent || '').trim()
    }));
    const generic = body.querySelectorAll('.cd-extra-row .cd-extra').length;
    const roleText = (body.querySelector('.cd-tags')?.textContent || '').trim();
    const avatar = body.querySelector('.cd-avatar img');
    const avatarLoaded = await new Promise(resolve => {
      if (!avatar) return resolve(false);
      if (avatar.complete) return resolve(avatar.naturalWidth > 0);
      avatar.addEventListener('load', () => resolve(avatar.naturalWidth > 0));
      avatar.addEventListener('error', () => resolve(false));
      setTimeout(() => resolve(false), 1500);
    });
    const stepsOf = () => segBefore === 'startup' ? Timeline.getStartupSteps() : Timeline.getLoopSteps();
    const beforeCount = stepsOf().length;
    const target = body.querySelector('.cd-extra-skill[data-variant="heavy-finale"]');
    let appended = null;
    if (target) {
      target.click();
      await new Promise(r => setTimeout(r, 100));
      const list = stepsOf();
      const last = list[list.length - 1];
      appended = {
        count: list.length - beforeCount,
        charId: last ? last.charId : '', action: last ? last.action : '',
        variant: last ? last.variant : ''
      };
      if (Timeline.canUndo()) Timeline.undo();
    }
    if (App.getTeam().slice().join() !== teamBefore.join()) {
      App.applyTeam(teamBefore);
      await new Promise(r => setTimeout(r, 80));
    }
    return { standard, extras, generic, roleText, avatar: avatar ? avatar.getAttribute('src') : '',
      avatarLoaded, appended };
  })()`);
  const zaniExtras = [
    ['强化普攻', 'normal', 'LMB'],
    ['强化共鸣技能', 'resonance', 'E'], ['共鸣解放二段', 'ultimate', 'R'],
    ['重斩·终夜', 'normal', 'LMB']
  ];
  check('赞妮详情显示头像与 4 张可加入轴的专属招式卡（无通用 4 图标、无协奏技能）',
    zaniDetail.avatarLoaded === true && zaniDetail.extras.length === 4 &&
    zaniExtras.every((row, i) => zaniDetail.extras[i].name === row[0] &&
      zaniDetail.extras[i].action === row[1] && zaniDetail.extras[i].key === row[2]) &&
    zaniDetail.generic === 0 && zaniDetail.standard.length === 7 &&
    !zaniDetail.standard.includes('assist') &&
    zaniDetail.roleText.includes('主C') && !zaniDetail.roleText.includes('副C'),
    JSON.stringify(zaniDetail));
  check('专属招式卡片点击可追加到当前轴并沿用基础动作按键',
    !!zaniDetail.appended && zaniDetail.appended.count === 1 &&
    zaniDetail.appended.charId === 'zani' && zaniDetail.appended.action === 'normal' &&
    zaniDetail.appended.variant === 'heavy-finale',
    JSON.stringify(zaniDetail.appended));

  // 英文模式：角色详情与角色列表的姓名 / 机制 / 备注都应翻译
  const enMode = await win.webContents.executeJavaScript(`(async () => {
    I18n.setLang('en');
    AppCharDetail.open('zani');
    await new Promise(r => setTimeout(r, 350));
    const cjk = /[\\u4e00-\\u9fa5]/;
    const detail = document.getElementById('char-detail-body').innerText;
    const roster = document.getElementById('char-list').innerText;
    const title = document.getElementById('char-detail-title').textContent;
    const out = { detailCjk: cjk.test(detail), rosterCjk: cjk.test(roster), title };
    I18n.setLang('zh');
    return out;
  })()`);
  check('英文模式下角色详情与角色列表不残留中文',
    enMode.title === 'Zani' && !enMode.detailCjk && !enMode.rosterCjk,
    JSON.stringify(enMode));

  const team = await win.webContents.executeJavaScript(`(() => {
    App.applyTeam(['yinlin', 'changli', 'jiyan']);
    return {
      slots: document.querySelectorAll('#team-slots .team-slot').length,
      filled: document.querySelectorAll('#team-slots .team-slot.filled').length
    };
  })()`);
  check('队伍槽位同步为 3 人', team.slots === 3 && team.filled === 3, JSON.stringify(team));

  // 点击空槽位 / 「队伍 → 配队推荐」补人：补满 3 人后都应直接关闭弹窗
  const slotRecommend = await win.webContents.executeJavaScript(`(async () => {
    App.applyTeam(['cartethyia', 'ciaccona']);
    await new Promise(r => setTimeout(r, 80));
    const empty = document.querySelector('#team-slots .team-slot.empty');
    if (!empty) return { opened: false };
    empty.click();
    await new Promise(r => setTimeout(r, 60));
    const modal = document.getElementById('modal-recommend');
    const opened = !!(modal && modal.classList.contains('on'));
    const desc = document.getElementById('recommend-desc').textContent;
    const add = document.querySelector('#recommend-list .rec-item .btn');
    const before = App.getTeam().length;
    if (add) add.click();
    await new Promise(r => setTimeout(r, 100));
    const slotAfter = App.getTeam().length;
    const slotClosed = !(modal && modal.classList.contains('on'));
    const slotFilled = document.querySelectorAll('#team-slots .team-slot.filled').length;

    // 普通入口：2 人时从动作栏「配队推荐」补第 3 人，补满后应立即回到主界面
    App.applyTeam(['cartethyia', 'ciaccona']);
    await new Promise(r => setTimeout(r, 80));
    document.getElementById('btn-recommend').click();
    await new Promise(r => setTimeout(r, 80));
    const opened2 = !!(modal && modal.classList.contains('on'));
    const add2 = modal && modal.querySelector('#recommend-list .rec-item .btn');
    if (add2) add2.click();
    await new Promise(r => setTimeout(r, 120));
    return {
      opened,
      desc,
      before,
      after: slotAfter,
      closed: slotClosed,
      filled: slotFilled,
      opened2,
      after2: App.getTeam().length,
      closed2: !(modal && modal.classList.contains('on'))
    };
  })()`);
  check('空槽位或配队推荐补满 3 人后自动关闭弹窗',
    slotRecommend.opened && slotRecommend.desc.includes('卡提希娅') &&
    slotRecommend.desc.includes('夏空') && slotRecommend.before === 2 &&
    slotRecommend.after === 3 && slotRecommend.filled === 3 && slotRecommend.closed === true &&
    slotRecommend.opened2 === true && slotRecommend.after2 === 3 && slotRecommend.closed2 === true,
    JSON.stringify(slotRecommend));

  // 长按拖拽：ghost 必须跟随指针；页面切换动画的 transform 不应让 fixed 元素跑偏
  const ghostDrag = await win.webContents.executeJavaScript(`(async () => {
    const slot = document.querySelector('#team-slots .team-slot.filled');
    if (!slot) return { ghost: false, cleaned: false };
    const rect = slot.getBoundingClientRect();
    const startX = rect.left + rect.width / 2;
    const startY = rect.top + rect.height / 2;
    const endX = Math.min(window.innerWidth - 20, startX + 90);
    const endY = Math.min(window.innerHeight - 20, startY + 110);
    const fire = (type, x, y) => slot.dispatchEvent(new PointerEvent(type, {
      bubbles: true, cancelable: true, pointerId: 91, pointerType: 'mouse',
      button: type === 'pointermove' ? -1 : 0, clientX: x, clientY: y
    }));
    fire('pointerdown', startX, startY);
    await new Promise(r => setTimeout(r, 320));
    fire('pointermove', endX, endY);
    const ghost = document.querySelector('.slot-ghost');
    const g = ghost ? ghost.getBoundingClientRect() : null;
    const snap = {
      ghost: !!ghost,
      dx: g ? Math.round((g.left + g.width / 2 - endX) * 10) / 10 : null,
      dy: g ? Math.round((g.top + g.height / 2 - endY) * 10) / 10 : null
    };
    fire('pointerup', endX, endY);
    await new Promise(r => setTimeout(r, 30));
    snap.cleaned = !document.querySelector('.slot-ghost');
    return snap;
  })()`);
  check('长按拖拽头像跟随指针且松手清理',
    ghostDrag.ghost && Math.abs(ghostDrag.dx) < 2 && Math.abs(ghostDrag.dy) < 2 &&
    ghostDrag.cleaned === true,
    JSON.stringify(ghostDrag));

  // 角色名来自外部角色包：拖拽预览必须把名字当纯文本，不能拼出额外 HTML 元素
  const ghostEscape = await win.webContents.executeJavaScript(`(async () => {
    const target = getChar(App.getTeam()[0]);
    if (!target) return { ghost: false };
    const originalName = Object.getOwnPropertyDescriptor(target, 'name');
    const evil = '<img src=x><b>X</b>';
    Object.defineProperty(target, 'name', { value: evil, configurable: true, enumerable: true });
    AppTeamBar.render();
    const slot = document.querySelector('#team-slots .team-slot.filled');
    const rect = slot.getBoundingClientRect();
    const x = rect.left + rect.width / 2;
    const y = rect.top + rect.height / 2;
    const fire = type => slot.dispatchEvent(new PointerEvent(type, {
      bubbles: true, cancelable: true, pointerId: 92, pointerType: 'mouse',
      button: type === 'pointermove' ? -1 : 0, clientX: x, clientY: y
    }));
    fire('pointerdown');
    await new Promise(r => setTimeout(r, 320));
    const ghost = document.querySelector('.slot-ghost');
    const span = ghost ? ghost.querySelector('span') : null;
    const snap = {
      ghost: !!ghost,
      imgs: ghost ? ghost.querySelectorAll('img').length : 0,
      bolds: ghost ? ghost.querySelectorAll('b').length : 0,
      text: span ? span.textContent : ''
    };
    fire('pointerup');
    await new Promise(r => setTimeout(r, 40));
    Object.defineProperty(target, 'name', originalName);
    AppTeamBar.render();
    return snap;
  })()`);
  check('拖拽预览把角色名当纯文本（不注入元素）',
    ghostEscape.ghost && ghostEscape.imgs === 1 && ghostEscape.bolds === 1 &&
    ghostEscape.text === '<img src=x><b>X</b>',
    JSON.stringify(ghostEscape));

  /* 2.5 警告收敛：摘要条只留图标 + 数量，点击切到警告页 */
  console.log('\n警告收敛');
  const warn = await win.webContents.executeJavaScript(`(() => {
    App.applyTeam(['cartethyia', 'ciaccona', 'changli']);
    Timeline.setSegmentSteps('startup', [
      { type: 'switch', to: 'cartethyia' },
      { type: 'skill', charId: 'cartethyia', action: 'ultimate' }
    ]);
    Timeline.setSegmentSteps('loop', [
      { type: 'switch', to: 'ciaccona' },
      { type: 'skill', charId: 'ciaccona', action: 'normal' },
      { type: 'switch', to: 'cartethyia' },
      { type: 'skill', charId: 'cartethyia', action: 'ultimate' }
    ]);
    Timeline.setActive('loop');
    const btn = document.querySelector('.tl-summary .sum-warn');
    return {
      warnChips: document.querySelectorAll('.sum-chip.warn').length,
      count: btn ? btn.textContent.trim() : '',
      hasIcon: !!(btn && btn.querySelector('.ui-ico'))
    };
  })()`);
  check('轴摘要只显示警告图标 + 数量',
    warn.warnChips === 0 && warn.hasIcon && /^\d+$/.test(warn.count), JSON.stringify(warn));

  const warnTab = await win.webContents.executeJavaScript(`(() => {
    const btn = document.querySelector('.tl-summary .sum-warn');
    if (btn) btn.click();
    return {
      tab: document.querySelector('.inspector-tab.active').dataset.tab,
      visible: document.getElementById('panel-warnings').classList.contains('active'),
      items: document.querySelectorAll('#panel-warnings .warning-item').length
    };
  })()`);
  check('点击警告图标切换到警告页',
    warnTab.tab === 'warnings' && warnTab.visible && warnTab.items > 0, JSON.stringify(warnTab));

  /* 2.6 角色栏：展开分组不挤压 / 遮挡筛选栏 */
  console.log('\n角色栏布局');
  const sidebarLayout = await win.webContents.executeJavaScript(`(async () => {
    AppShell.showPage('editor');
    // 展开全部属性分组，保证列表内容足够高
    document.querySelectorAll('#char-list .char-group').forEach(group => {
      if (!group.classList.contains('open')) {
        const head = group.querySelector('.char-group-head');
        if (head) head.click();
      }
    });
    // 等 0fr → 1fr 展开动画结束再量高度
    await new Promise(r => setTimeout(r, 500));
    const toggle = document.getElementById('filter-toggle');
    const list = document.getElementById('char-list');
    const prevStyle = list.getAttribute('style') || '';
    // 临时压缩列表高度，稳定验证「内容超出时在列表内部滚动」
    list.style.flex = '0 0 240px';
    const listHeight = list.clientHeight;
    const contentHeight = list.scrollHeight;
    const overflow = getComputedStyle(list).overflowY;
    const scrollable = contentHeight > listHeight;
    if (prevStyle) list.setAttribute('style', prevStyle);
    else list.removeAttribute('style');
    return {
      toggleHeight: Math.round(toggle.getBoundingClientRect().height),
      overflow,
      scrollable,
      listHeight,
      contentHeight
    };
  })()`);
  check('展开角色分组不挤压筛选栏', sidebarLayout.toggleHeight === 28, JSON.stringify(sidebarLayout));
  check('角色列表独立滚动', sidebarLayout.overflow === 'auto' && sidebarLayout.scrollable,
    JSON.stringify(sidebarLayout));

  const narrowSidebar = await win.webContents.executeJavaScript(`(() => {
    const body = document.querySelector('.editor-body');
    body.style.setProperty('--sidebar-w', '260px');
    const list = document.getElementById('char-list');
    const item = document.querySelector('.char-item');
    const lr = list.getBoundingClientRect();
    // 以滚动区内容右边界为准: 10px 滚动条会占用列表宽度, 超出内容区的按钮会被裁掉
    const contentRight = lr.left + list.clientWidth;
    const rarity = item.querySelector('.char-rarity').getBoundingClientRect();
    const toggle = item.querySelector('.char-toggle').getBoundingClientRect();
    body.style.removeProperty('--sidebar-w');
    return {
      rarity: rarity.right <= contentRight + 1,
      toggle: toggle.right <= contentRight + 1,
      contentRight: Math.round(contentRight),
      toggleRight: Math.round(toggle.right)
    };
  })()`);
  check('侧栏拖到最窄仍能看到星级与加入按钮',
    narrowSidebar.rarity && narrowSidebar.toggle, JSON.stringify(narrowSidebar));

  /* 2.7 分隔条拖拽（QQ 风格引导线 / 宽度气泡 / 松手落盘） */
  console.log('\n分隔条拖拽');
  const splitterSnap = await win.webContents.executeJavaScript(`(async () => {
    const handle = document.getElementById('split-sidebar');
    const body = document.querySelector('.editor-body');
    const sidebar = document.querySelector('.sidebar');
    const read = () => Math.round(sidebar.getBoundingClientRect().width);
    const before = read();
    // aria-valuemin / aria-valuemax 是 AppSplitter 按当前窗口动态算出的上下限
    const min = Number(handle.getAttribute('aria-valuemin')) || before;
    const max = Number(handle.getAttribute('aria-valuemax')) || before;
    const x0 = handle.getBoundingClientRect().left + 3;
    const fire = (target, type, x, buttons) => target.dispatchEvent(new PointerEvent(type, {
      bubbles: true, cancelable: true, button: 0, pointerId: 7, buttons: buttons == null ? 1 : buttons,
      clientX: x, clientY: 320
    }));

    fire(handle, 'pointerdown', x0, 1);
    fire(document, 'pointermove', x0 + 42, 1);
    await new Promise(r => setTimeout(r, 90));
    const guide = document.querySelector('.splitter-guide');
    const badge = document.querySelector('.splitter-badge');
    const during = {
      dragging: handle.classList.contains('dragging'),
      bodyClass: document.body.classList.contains('editor-col-resizing'),
      guide: !!guide && !guide.hidden,
      badge: badge ? badge.textContent : '',
      width: read()
    };

    fire(document, 'pointerup', x0 + 42, 0);
    await new Promise(r => setTimeout(r, 80));
    return {
      before,
      min,
      max,
      during,
      after: {
        dragging: handle.classList.contains('dragging'),
        guideHidden: !guide || guide.hidden,
        badgeHidden: !badge || badge.hidden,
        width: read(),
        saved: Number(localStorage.getItem('wwaxis_editor_sidebar_w')),
        aria: handle.getAttribute('aria-valuenow')
      }
    };
  })()`);
  const expectedSplitterWidth = Math.max(splitterSnap.min,
    Math.min(splitterSnap.max, splitterSnap.before + 42));
  check('拖动分隔条实时改宽（约 +42px，受窗口上下限钳制）',
    Math.abs(splitterSnap.during.width - expectedSplitterWidth) <= 2,
    JSON.stringify({ before: splitterSnap.before, min: splitterSnap.min, max: splitterSnap.max,
      expected: expectedSplitterWidth, during: splitterSnap.during }));
  check('拖动时显示引导线与宽度气泡',
    splitterSnap.during.guide && /px$/.test(splitterSnap.during.badge),
    JSON.stringify(splitterSnap.during));
  check('拖动时锁定左右拖动光标',
    splitterSnap.during.dragging && splitterSnap.during.bodyClass === true,
    JSON.stringify(splitterSnap.during));
  check('松手后收起引导线并落盘宽度',
    splitterSnap.after.guideHidden && splitterSnap.after.badgeHidden &&
    splitterSnap.after.saved === splitterSnap.after.width &&
    Number(splitterSnap.after.aria) === splitterSnap.after.width,
    JSON.stringify(splitterSnap.after));
  check('拖动结束后移除拖动类',
    splitterSnap.after.dragging === false, JSON.stringify(splitterSnap.after));

  /* 3. 经典「编辑轴」入口 → 工作区 */
  console.log('\n经典入口直达工作区');
  await win.webContents.executeJavaScript(`(() => {
    AppShell.showPage('editor');
    const modal = document.getElementById('modal-char');
    if (modal) modal.classList.remove('on');
    if (document.querySelector('.page-editor').dataset.layout !== 'classic') {
      document.querySelector('[data-editor-layout="classic"]').click();
    }
    const open = document.getElementById('btn-open-axis-editor');
    if (open) open.click();
    return true;
  })()`);

  const editorOpen = await waitFor(win, `(() => {
    const page = document.querySelector('.page-editor');
    const steps = document.querySelectorAll('#timeline-container .lane-step').length;
    const cards = document.querySelectorAll('#skills-panel .c2-grid [data-c2-action]').length;
    if (page.dataset.layout !== 'studio' || !steps || !cards) return null;
    return {
      layout: page.dataset.layout, steps, cards,
      oldPanel: !!document.getElementById('axis-editor-overlay'),
      oldZoom: !!document.getElementById('ae-zoom'),
      navHidden: getComputedStyle(document.getElementById('nav-rail')).display === 'none'
    };
  })()`);
  check('经典点「编辑轴」直达工作区，旧全屏面板已彻底移除',
    !!editorOpen && editorOpen.layout === 'studio' && editorOpen.oldPanel === false &&
    editorOpen.oldZoom === false && editorOpen.navHidden === true,
    JSON.stringify(editorOpen));

  const stepCount = await win.webContents.executeJavaScript(`(() => {
    const before = Timeline.getSteps().length;
    const seg = Timeline.getActive();
    const card = document.querySelector('#skills-panel .c2-grid [data-c2-action="resonance"]');
    if (card) card.click();
    return { before, after: Timeline.getSteps().length, seg, clicked: !!card };
  })()`);
  check('工作区点击技能图标追加到当前编辑段',
    stepCount.clicked && stepCount.after === stepCount.before + 1, JSON.stringify(stepCount));

  const { keymap, play } = Settings.get();
  try {
    Settings.patch({ keymap: { heavy: 'KeyG' }, play: { heavyHoldMs: 400 } });
    const result = await win.webContents.executeJavaScript(`(async () => {
      const axis = AxisFile.create({ team: ['zani'], loopSteps: [
        { type: 'skill', charId: 'zani', action: 'heavy' },
        { type: 'skill', charId: 'zani', action: 'heavy', input: 'KeyH', holdMs: 650 }
      ] });
      await Skydive.open(axis);
      const output = document.getElementById('skydive-plan').value;
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      return { output, closed: !document.querySelector('#modal-skydive.on') };
    })()`);
    check('Skydive 通过桌面桥读取全局键位、保留单步覆盖，Esc 关闭',
      result.output.includes('G 长按至少 400ms') && result.output.includes('H 长按至少 650ms') && result.closed, JSON.stringify(result));
  } finally {
    Settings.patch({ keymap, play });
  }

  const targetSync = await win.webContents.executeJavaScript(`(async () => {
    const input = document.getElementById('ae-target-length');
    input.value = '45';
    input.dispatchEvent(new Event('change', { bubbles: true }));
    await new Promise(r => setTimeout(r, 80));
    return input.value;
  })()`);
  const lastPushedAxis = overlayAxisCalls[overlayAxisCalls.length - 1];
  check('工作区修改目标轴长立即同步到悬浮窗',
    targetSync === '45' && !!lastPushedAxis && lastPushedAxis.targetLength === 45,
    JSON.stringify({ targetSync, targetLength: lastPushedAxis && lastPushedAxis.targetLength }));

  /* 4. 轴文件管理 */
  console.log('\n轴文件管理');
  await win.webContents.executeJavaScript(`(() => { AppShell.showPage('files'); return true; })()`);
  const filesList = await waitFor(win, `(() => {
    const items = document.querySelectorAll('#axis-files-list .axis-item').length;
    return items;
  })()`);
  check('轴文件列表初始为空且有提示', String(filesList) === '0', String(filesList));

  const added = await win.webContents.executeJavaScript(`(async () => {
    document.getElementById('files-add-current').click();
    await new Promise(r => setTimeout(r, 400));
    return {
      files: document.querySelectorAll('#axis-files-list .axis-item').length,
      names: [...document.querySelectorAll('#axis-files-list .axis-name')].map(el => el.textContent)
    };
  })()`);
  check('保存当前轴后列表出现文件', added.files === 1, JSON.stringify(added));

  const diskFiles = fs.existsSync(AXIS_DIR)
    ? fs.readdirSync(AXIS_DIR).filter(f => f.endsWith('.wwaxis'))
    : [];
  check('轴文件已写入本机目录', diskFiles.length === 1, diskFiles.join(', '));

  /* 4.5 自定义轴文件目录 */
  console.log('\n自定义轴文件目录');
  const changedDir = await win.webContents.executeJavaScript(`(async () => {
    const custom = ${JSON.stringify(CUSTOM_AXIS_DIR)};
    const set = await window.wwDesktop.axisFiles.setDir(custom);
    document.getElementById('files-refresh').click();
    await new Promise(r => setTimeout(r, 300));
    return {
      setOk: !!(set && set.ok),
      dir: set && set.dir,
      resetVisible: !document.getElementById('files-reset-dir').hidden,
      hint: document.getElementById('files-hint').textContent
    };
  })()`);
  check('更改目录后提示与「恢复默认目录」同步',
    changedDir.setOk && changedDir.resetVisible &&
    changedDir.dir === CUSTOM_AXIS_DIR && changedDir.hint.includes(CUSTOM_AXIS_DIR),
    JSON.stringify(changedDir));

  const savedToCustom = await win.webContents.executeJavaScript(`(async () => {
    document.getElementById('files-add-current').click();
    await new Promise(r => setTimeout(r, 400));
    return document.querySelectorAll('#axis-files-list .axis-item').length;
  })()`);
  const customFiles = fs.existsSync(CUSTOM_AXIS_DIR)
    ? fs.readdirSync(CUSTOM_AXIS_DIR).filter(f => f.endsWith('.wwaxis'))
    : [];
  check('保存的轴文件写入自定义目录',
    savedToCustom === 1 && customFiles.length === 1,
    JSON.stringify({ savedToCustom, customFiles }));

  const restoredDir = await win.webContents.executeJavaScript(`(async () => {
    document.getElementById('files-reset-dir').click();
    await new Promise(r => setTimeout(r, 150));
    const ok = document.getElementById('ui-dialog-ok');
    if (ok) ok.click();
    await new Promise(r => setTimeout(r, 300));
    return {
      resetHidden: document.getElementById('files-reset-dir').hidden,
      hint: document.getElementById('files-hint').textContent
    };
  })()`);
  check('恢复默认目录后回到默认路径且按钮隐藏',
    restoredDir.resetHidden && restoredDir.hint.includes(AXIS_DIR) &&
    !restoredDir.hint.includes(CUSTOM_AXIS_DIR),
    JSON.stringify(restoredDir));
  check('切换目录不移动已有文件',
    fs.existsSync(CUSTOM_AXIS_DIR) &&
    fs.readdirSync(CUSTOM_AXIS_DIR).filter(f => f.endsWith('.wwaxis')).length === 1,
    CUSTOM_AXIS_DIR);

  /* 4.55 轴文件大小（真实 desktop/axis-files.js + 前端格式化 + 中英文页面） */
  console.log('\n轴文件大小显示');
  const syntheticFiles = [
    {
      fileName: '中文角色轴.wwaxis',
      data: {
        format: 'wwaxis', version: 4, name: '中文角色轴',
        team: ['yinlin', 'changli', 'jiyan'],
        note: '中文批注：共鸣解放起手，循环轴衔接共鸣技能',
        startupSteps: [
          { type: 'skill', charId: 'yinlin', action: 'resonance', note: '起手' },
          { type: 'switch', to: 'changli' }
        ],
        loopSteps: [
          { type: 'skill', charId: 'changli', action: 'normal' },
          { type: 'skill', charId: 'changli', action: 'ultimate' }
        ]
      }
    },
    {
      fileName: '中等轴-1.5KB.wwaxis',
      data: {
        format: 'wwaxis', version: 4, name: '中等轴',
        team: ['yinlin', 'changli', 'jiyan'],
        note: '批注'.repeat(20) + 'x'.repeat(1200),
        startupSteps: Array.from({ length: 8 }, (_, i) => ({
          type: 'skill', charId: 'yinlin', action: 'normal', note: '步骤 ' + (i + 1)
        })),
        loopSteps: Array.from({ length: 6 }, (_, i) => ({
          type: 'skill', charId: 'changli', action: 'echo', note: '循环 ' + (i + 1)
        }))
      }
    }
  ];
  for (const file of syntheticFiles) {
    fs.writeFileSync(path.join(AXIS_DIR, file.fileName), JSON.stringify(file.data), 'utf8');
  }
  const sizeDiskFiles = fs.readdirSync(AXIS_DIR).filter(f => f.endsWith('.wwaxis'));
  const diskSizes = {};
  for (const name of sizeDiskFiles) diskSizes[name] = fs.statSync(path.join(AXIS_DIR, name)).size;
  await win.webContents.executeJavaScript("document.getElementById('files-refresh').click(); true");
  const renderedCount = await waitFor(win, `(() => {
    const n = document.querySelectorAll('#axis-files-list .axis-item').length;
    return n === ${sizeDiskFiles.length} ? n : 0;
  })()`, 4000);
  check('刷新后列出全部真实轴文件（含中文名与多步骤）',
    renderedCount === sizeDiskFiles.length, JSON.stringify({ renderedCount, sizeDiskFiles }));

  const ipcFiles = await win.webContents.executeJavaScript('window.wwDesktop.axisFiles.list()');
  const ipcSizesOk = ipcFiles && ipcFiles.ok && ipcFiles.files.length === sizeDiskFiles.length &&
    ipcFiles.files.every(f => typeof f.size === 'number' && f.size === diskSizes[f.fileName]);
  check('桌面 IPC 列表返回 number 且等于磁盘字节数', ipcSizesOk,
    JSON.stringify({ expected: diskSizes, actual: ipcFiles && ipcFiles.files }));

  const readItems = `[...document.querySelectorAll('#axis-files-list .axis-item')].map(item => ({
    name: (item.querySelector('.axis-name') || {}).textContent || '',
    meta: (item.querySelector('.axis-meta') || {}).textContent || '',
    deleteButton: !!item.querySelector('button')
  }))`;
  const zhItems = await win.webContents.executeJavaScript(readItems);
  const sizeTextOk = items => items.length === sizeDiskFiles.length && items.every(item => {
    const expected = expectedFileSizeText(diskSizes[item.name]);
    return item.deleteButton && item.meta.startsWith(expected + ' · ') &&
      !/undefined B|undefined|NaN KB|NaN|null B/.test(item.meta);
  });
  check('中文页面每个文件大小与磁盘字节数一致且无 undefined/NaN',
    sizeTextOk(zhItems), JSON.stringify(zhItems));
  check('测试文件覆盖 B 与 KB 两种显示',
    Object.values(diskSizes).some(n => n < 1024) &&
    Object.values(diskSizes).some(n => n >= 1024 && n < 1024 * 1024),
    JSON.stringify(diskSizes));
  await captureAxisShot(win, 'files-size-zh.png');

  await win.webContents.executeJavaScript(`(async () => {
    I18n.setLang('en');
    document.getElementById('files-refresh').click();
    await new Promise(r => setTimeout(r, 450));
    return true;
  })()`);
  const enItems = await win.webContents.executeJavaScript(readItems);
  const enState = await win.webContents.executeJavaScript(`({ lang: I18n.getLang(), htmlLang: document.documentElement.lang })`);
  check('英文页面文件大小与中文一致且无异常文案',
    enState.lang === 'en' && enState.htmlLang === 'en' && sizeTextOk(enItems),
    JSON.stringify({ enState, enItems }));
  await captureAxisShot(win, 'files-size-en.png');
  await win.webContents.executeJavaScript(`(async () => {
    I18n.setLang('zh');
    document.getElementById('files-refresh').click();
    await new Promise(r => setTimeout(r, 300));
    return true;
  })()`);

  const deleteTarget = '中文角色轴.wwaxis';
  const deleted = await win.webContents.executeJavaScript(`(async () => {
    const item = [...document.querySelectorAll('#axis-files-list .axis-item')]
      .find(el => el.querySelector('.axis-name')?.textContent === ${JSON.stringify(deleteTarget)});
    if (!item) return { found: false };
    item.querySelector('button').click();
    await new Promise(r => setTimeout(r, 150));
    const ok = document.getElementById('ui-dialog-ok');
    if (ok) ok.click();
    await new Promise(r => setTimeout(r, 400));
    return {
      found: true,
      dialogConfirmed: !!ok,
      names: [...document.querySelectorAll('#axis-files-list .axis-name')].map(el => el.textContent),
      hint: document.getElementById('files-hint').textContent
    };
  })()`);
  const remainingDisk = fs.readdirSync(AXIS_DIR).filter(f => f.endsWith('.wwaxis'));
  const afterDeleteItems = await win.webContents.executeJavaScript(readItems);
  check('页面删除后磁盘与列表一致且剩余文件大小仍正确',
    deleted.found && deleted.dialogConfirmed &&
    !fs.existsSync(path.join(AXIS_DIR, deleteTarget)) &&
    remainingDisk.length === sizeDiskFiles.length - 1 &&
    afterDeleteItems.every(item => item.meta.startsWith(expectedFileSizeText(diskSizes[item.name]) + ' · ')),
    JSON.stringify({ deleted, remainingDisk, afterDeleteItems }));

  const importSource = path.join(TMP, '待导入外部轴.wwaxis');
  fs.writeFileSync(importSource, JSON.stringify({
    format: 'wwaxis', version: 4, name: '待导入外部轴',
    note: '导入测试 ' + 'y'.repeat(1100),
    startupSteps: [{ type: 'skill', charId: 'yinlin', action: 'normal' }],
    loopSteps: [{ type: 'skill', charId: 'changli', action: 'echo' }]
  }), 'utf8');
  const originalOpenDialog = dialog.showOpenDialog;
  dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [importSource] });
  let importedName = '';
  try {
    await win.webContents.executeJavaScript("document.getElementById('files-import').click(); true");
    const importedCount = await waitFor(win, `(() => {
      const names = [...document.querySelectorAll('#axis-files-list .axis-name')].map(el => el.textContent);
      return names.length === ${sizeDiskFiles.length} ? names : null;
    })()`, 5000);
    importedName = (importedCount || []).find(name => !remainingDisk.includes(name)) || '';
  } finally {
    dialog.showOpenDialog = originalOpenDialog;
  }
  const importedPath = path.join(AXIS_DIR, importedName);
  const importedSize = importedName && fs.existsSync(importedPath) ? fs.statSync(importedPath).size : -1;
  const afterImportItems = await win.webContents.executeJavaScript(readItems);
  const importedItem = afterImportItems.find(item => item.name === importedName);
  check('页面导入外部轴后大小与磁盘一致',
    !!importedName && importedSize === fs.statSync(importSource).size &&
    !!importedItem && importedItem.meta.startsWith(expectedFileSizeText(importedSize) + ' · '),
    JSON.stringify({ importedName, importedSize, importedItem }));

  for (const name of fs.readdirSync(AXIS_DIR)) {
    if (name !== '甲轴.wwaxis' && syntheticFiles.some(f => f.fileName === name) ||
        name === importedName) {
      fs.rmSync(path.join(AXIS_DIR, name), { force: true });
    }
  }
  fs.rmSync(importSource, { force: true });
  await win.webContents.executeJavaScript("document.getElementById('files-refresh').click(); true");

  /* 4.6 每队一份轴 + 左上角只读队伍名 */
  console.log('\n队伍轴联动');
  const teamAxis = await win.webContents.executeJavaScript(`(async () => {
    const skill = (charId) => ({ type: 'skill', charId, action: 'normal' });
    const store = {
      teams: [
        { id: 't_a', name: '甲队', members: ['yinlin', 'changli', 'jiyan'] },
        { id: 't_b', name: '乙队', members: ['cartethyia', 'ciaccona', null] },
        { id: 't_c', name: '丙队', members: [null, null, null] }
      ],
      activeId: null
    };
    localStorage.setItem('wuthering_axis_teams_v1', JSON.stringify(store));
    localStorage.setItem('wuthering_axis_team_axes_v1', JSON.stringify({
      t_a: { startupSteps: [skill('yinlin')], loopSteps: [] },
      t_b: { startupSteps: [], loopSteps: [skill('changli')] }
    }));

    const nameInput = document.getElementById('axis-name-input');
    const read = () => ({
      startup: Timeline.getStartupSteps().length,
      loop: Timeline.getLoopSteps().length,
      name: nameInput.value,
      title: nameInput.title,
      readonly: nameInput.readOnly === true
    });

    AppTeams.switchTeam('t_a');
    await new Promise(r => setTimeout(r, 120));
    const first = read();

    AppTeams.switchTeam('t_b');
    await new Promise(r => setTimeout(r, 120));
    const second = read();

    AppTeams.switchTeam('t_a');
    await new Promise(r => setTimeout(r, 120));
    const back = read();

    AppTeams.activateNewTeam('t_c');
    await new Promise(r => setTimeout(r, 120));
    const created = {
      total: Timeline.getAllSteps().length,
      name: nameInput.value,
      activeId: AppTeams.getActiveTeamId(),
      readonly: nameInput.readOnly === true,
      stored: JSON.stringify(AppTeams.getStoredAxis('t_a').startupSteps.length)
    };

    return { first, second, back, created };
  })()`);
  check('切换到甲队载入甲队的轴',
    teamAxis.first.startup === 1 && teamAxis.first.loop === 0 && teamAxis.first.name === '甲队',
    JSON.stringify(teamAxis.first));
  check('切换到乙队载入乙队的轴',
    teamAxis.second.startup === 0 && teamAxis.second.loop === 1 && teamAxis.second.name === '乙队',
    JSON.stringify(teamAxis.second));
  check('切回甲队轴仍在（互不覆盖）',
    teamAxis.back.startup === 1 && teamAxis.back.loop === 0 && teamAxis.back.name === '甲队',
    JSON.stringify(teamAxis.back));
  check('新建队伍清空编辑器轴',
    teamAxis.created.total === 0 && teamAxis.created.name === '丙队' &&
    teamAxis.created.activeId === 't_c',
    JSON.stringify(teamAxis.created));
  check('新建队伍不影响旧队伍存档', teamAxis.created.stored === '1', teamAxis.created.stored);
  check('左上角队伍名为只读',
    teamAxis.first.readonly && teamAxis.second.readonly && teamAxis.created.readonly);

  /* 4.7 操作录制 → 生成轴 → 从某步拆分 */

  console.log('\n操作录制与拆分');
  const recordDialog = await win.webContents.executeJavaScript(`(async () => {
    App.applyTeam(['yinlin', 'changli', 'jiyan']);
    Timeline.clear();
    AppAxisEditor.open();
    await new Promise(r => setTimeout(r, 120));
    // 上一份轴的元数据必须先于录制目标快照存在；准备后改动会触发真实覆盖保护。
    App.getAxisMeta().variables.e2e = 1;
    App.getAxisMeta().conditions.push({ name: 'e2e' });
    document.getElementById('ae-record').click();
    await new Promise(r => setTimeout(r, 120));
    const modal = document.getElementById('modal-record');
    const modes = [...document.querySelectorAll('#record-start-mode [data-slot]')];
    return {
      opened: modal.classList.contains('on'),
      slots: document.querySelectorAll('#record-team .record-team-slot').length,
      modes: modes.length,
      disabled: modes.filter(b => b.disabled).length
    };
  })()`);
  check('点「记录操作」打开录制弹窗', recordDialog.opened === true, JSON.stringify(recordDialog));
  check('录制弹窗展示 3 个队伍槽与 4 种起始方式',
    recordDialog.slots === 3 && recordDialog.modes === 4, JSON.stringify(recordDialog));
  check('满编队伍没有禁用的起始按钮', recordDialog.disabled === 0, JSON.stringify(recordDialog));

  await win.webContents.executeJavaScript("document.getElementById('record-start').click(); true");
  const recordStarted = await waitFor(win, `(() => {
    const closed = !document.getElementById('modal-record').classList.contains('on');
    const label = document.getElementById('ae-record').textContent.trim();
    if (!closed || !label.includes('准备')) return null;
    return {
      closed,
      workspace: document.querySelector('.page-editor').dataset.layout === 'studio' &&
        !!document.querySelector('#ae-record') && !document.getElementById('axis-editor-overlay'),
      label,
      toast: document.getElementById('status-toast').textContent
    };
  })()`, 5000);
  check('打开录制准备悬浮窗后关闭弹窗并保留当前工作区',
    !!recordStarted && recordStarted.closed && recordStarted.workspace, JSON.stringify(recordStarted));
  check('准备阶段主按钮显示「录制准备中」并给出调整提示',
    !!recordStarted && recordStarted.label === '录制准备中' &&
    recordStarted.toast.includes('调整好位置和大小'), JSON.stringify(recordStarted));
  check('record:prepare 带上当前队伍与默认首个有效起始号位',
    recordCalls.length === 1 &&
    recordCalls[0].team.join(',') === 'yinlin,changli,jiyan' &&
    recordCalls[0].startSlot === 1,
    JSON.stringify(recordCalls));

  // 注入合成录制结果；真实恢复存储负责持久化、身份匹配及清理。
  const delivery = recording.completeRecording([
    { type: 'skill', charId: 'yinlin', action: 'resonance', duration: 1.2 },
    { type: 'switch', to: 'changli', duration: 0.5 },
    { type: 'skill', charId: 'changli', action: 'echo', duration: 0.8 },
    { type: 'skill', charId: 'jiyan', action: 'ultimate', duration: 2.5 }
  ]);
  check('新增：模拟录制完成先持久化对应会话和目标的恢复副本',
    delivery.persisted === true && delivery.sessionId > 0 &&
    delivery.target.token === recordCalls[0].target.token &&
    delivery.target.documentId === recordCalls[0].target.documentId &&
    delivery.target.revision === recordCalls[0].target.revision);
  const recorded = await waitFor(win, `(async () => {
    const startup = Timeline.getStartupSteps().length;
    const workspace = document.querySelector('.page-editor').dataset.layout === 'studio' &&
      document.querySelector('.page-editor.active')?.dataset.page === 'editor' &&
      document.querySelectorAll('#timeline-container .tl-step').length > 0;
    if (startup !== 4 || !workspace || await wwDesktop.getRecordRecovery() !== null) return null;
    return {
      startup,
      loop: Timeline.getLoopSteps().length,
      workspace,
      oldPanel: !!document.getElementById('axis-editor-overlay'),
      variables: Object.keys(App.getAxisMeta().variables).length,
      conditions: App.getAxisMeta().conditions.length,
      label: document.getElementById('ae-record').textContent.trim()
    };
  })()`, 5000);
  check('录制结果生成启动轴并进入工作区继续编辑',
    !!recorded && recorded.startup === 4 && recorded.loop === 0 &&
    recorded.workspace === true && recorded.oldPanel === false,
    JSON.stringify(recorded));
  check('完成后按钮恢复为「记录操作」', !!recorded && recorded.label === '记录操作',
    recorded && recorded.label);
  check('录制生成的轴不继承上一份轴变量 / 条件',
    !!recorded && recorded.variables === 0 && recorded.conditions === 0,
    JSON.stringify(recorded));
  check('新增：真实归档校验成功后清理恢复副本', !!recorded &&
    !fs.existsSync(path.join(USER_DATA, 'pending-recording.json')) &&
    !fs.existsSync(path.join(USER_DATA, 'pending-recording.json.tmp')));

  const splitSnap = await waitFor(win, `(async () => {
    if (!window.__splitStarted) {
      window.__splitStarted = true;
      Timeline.toggleSelection('startup', 2);
      await new Promise(r => setTimeout(r, 80));
      document.getElementById('ae-sel-split').click();
    }
    await new Promise(r => setTimeout(r, 80));
    const loop = Timeline.getLoopSteps().length;
    if (loop !== 2) return null;
    return {
      startup: Timeline.getStartupSteps().length,
      loop,
      active: Timeline.getActive(),
      loopChars: Timeline.getLoopSteps().map(s => s.charId || s.to)
    };
  })()`, 5000);
  check('从所选步骤拆分为启动轴 + 循环轴',
    splitSnap.startup === 2 && splitSnap.loop === 2 && splitSnap.active === 'loop',
    JSON.stringify(splitSnap));
  check('拆分后循环轴顺序正确',
    splitSnap.loopChars.join(',') === 'changli,jiyan', JSON.stringify(splitSnap.loopChars));

  /* 4.8 经典入口往返与布局记忆（旧全屏编辑面板已并入工作区） */

  console.log('\n工作区入口与布局记忆');
  const entryFlow = await win.webContents.executeJavaScript(`(async () => {
    const wait = ms => new Promise(r => setTimeout(r, ms));
    const page = document.querySelector('.page-editor');
    const snap = () => JSON.stringify({
      startup: Timeline.getStartupSteps(), loop: Timeline.getLoopSteps(),
      active: Timeline.getActive(), team: App.getTeam(),
      revision: Timeline.getRevision(), undo: Timeline.canUndo()
    });
    const classicBtn = document.querySelector('[data-editor-layout="classic"]');
    const studioBtn = document.querySelector('[data-editor-layout="studio"]');
    classicBtn.click();
    await wait(220);
    const classicBefore = {
      layout: page.dataset.layout,
      oldNodes: ['axis-editor-overlay', 'axis-editor-body', 'ae-zoom', 'ae-team-chars', 'ae-splitter', 'ae-win-close']
        .filter(id => document.getElementById(id))
    };
    const before = snap();
    const originalTeam = App.getTeam();
    // 空队也可进入工作区编队（不会覆盖队伍与轴）
    App.applyTeam([]);
    await wait(140);
    const emptyBefore = snap();
    document.getElementById('btn-open-axis-editor').click();
    await wait(240);
    const emptyWorkspace = {
      layout: page.dataset.layout,
      emptyHint: (document.querySelector('#skills-panel .c2-empty')?.textContent || '').includes('队伍为空'),
      oldPanel: !!document.getElementById('axis-editor-overlay'),
      sameEmpty: snap() === emptyBefore
    };
    classicBtn.click();
    await wait(220);
    App.applyTeam(originalTeam);
    await wait(140);
    if (page.dataset.layout !== 'classic') { classicBtn.click(); await wait(180); }
    Timeline.toggleSelection(Timeline.getActive(), 0);
    await wait(60);
    const selectionBefore = Timeline.getSelection().length;
    document.getElementById('btn-open-axis-editor').click();
    await wait(240);
    const opened = {
      layout: page.dataset.layout,
      view: Timeline.getViewMode(),
      selection: Timeline.getSelection().length,
      same: snap() === before,
      hiddenNav: getComputedStyle(document.getElementById('nav-rail')).display === 'none',
      joinWorkspace: page.dataset.layout === 'studio' && !document.getElementById('axis-editor-overlay') &&
        !document.getElementById('ae-zoom') && document.getElementById('ae-record').offsetWidth > 0 &&
        document.getElementById('ae-target-length').offsetWidth > 0 &&
        document.getElementById('ae-step-search').offsetWidth > 0
    };
    // 选择工作区「时间轴」视图，再回经典、再点经典「编辑轴」→ 保留最近工作区视图
    document.querySelector('#mode-toggle [data-mode="time"]').click();
    await wait(220);
    const timeMode = Timeline.getViewMode();
    classicBtn.click();
    await wait(220);
    const classicAgain = {
      layout: page.dataset.layout,
      mode: Timeline.getViewMode(),
      entryVisible: document.getElementById('btn-open-axis-editor').offsetWidth > 0,
      cursor: Timeline.cursorIndex(Timeline.getActive())
    };
    document.getElementById('btn-open-axis-editor').click();
    await wait(260);
    const reopened = {
      layout: page.dataset.layout,
      view: Timeline.getViewMode(),
      hasRuler: !!document.querySelector('#timeline-container .time-ruler'),
      selection: Timeline.getSelection().length,
      same: snap() === before,
      pref: localStorage.getItem('wwaxis_editor_layout')
    };
    const beforeIdem = snap();
    const htmlBefore = document.getElementById('timeline-container').innerHTML;
    AppAxisEditor.open();
    studioBtn.click();
    await wait(100);
    const idempotent = snap() === beforeIdem &&
      document.getElementById('timeline-container').innerHTML === htmlBefore;
    Timeline.clearSelection();
    document.querySelector('#mode-toggle [data-mode="lanes"]').click();
    await wait(200);
    classicBtn.click();
    await wait(220);
    return { classicBefore, emptyWorkspace, selectionBefore, opened, timeMode,
      classicAgain, reopened, idempotent, endLayout: page.dataset.layout };
  })()`);
  check('旧全屏轴编辑面板的容器 / 时间轴 / 分隔条 / 窗口按钮均已移除',
    entryFlow.classicBefore.layout === 'classic' && entryFlow.classicBefore.oldNodes.length === 0,
    JSON.stringify(entryFlow.classicBefore));
  check('空队也可从经典「编辑轴」进入工作区编队，不覆盖队伍与轴',
    entryFlow.emptyWorkspace.layout === 'studio' && entryFlow.emptyWorkspace.emptyHint &&
    entryFlow.emptyWorkspace.oldPanel === false && entryFlow.emptyWorkspace.sameEmpty,
    JSON.stringify(entryFlow.emptyWorkspace));
  check('经典「编辑轴」直达同一队伍工作区，保留轴 / 历史 / 选区 / 视图且重复调用幂等',
    entryFlow.opened.layout === 'studio' && entryFlow.opened.joinWorkspace &&
    entryFlow.opened.selection === entryFlow.selectionBefore && entryFlow.opened.same &&
    entryFlow.opened.hiddenNav && entryFlow.timeMode === 'time' &&
    entryFlow.classicAgain.layout === 'classic' && entryFlow.classicAgain.entryVisible &&
    entryFlow.reopened.layout === 'studio' && entryFlow.reopened.view === 'time' &&
    entryFlow.reopened.hasRuler && entryFlow.reopened.selection === entryFlow.selectionBefore &&
    entryFlow.reopened.same && entryFlow.reopened.pref === 'studio' && entryFlow.idempotent &&
    entryFlow.endLayout === 'classic',
    JSON.stringify({ opened: entryFlow.opened, again: entryFlow.classicAgain,
      reopened: entryFlow.reopened, idem: entryFlow.idempotent, end: entryFlow.endLayout }));

  /* 4.9 保存队伍轴 */

  console.log('\n保存队伍轴');

  // 换一个尚未保存过的队伍名，验证首次保存与重名替换两条路径
  await win.webContents.executeJavaScript(`(() => {
    const input = document.getElementById('team-bar-name');
    input.value = '队伍轴E2E';
    input.dispatchEvent(new Event('change', { bubbles: true }));
    return document.getElementById('axis-name-input').value;
  })()`);

  const teamAxisName = await win.webContents.executeJavaScript(
    "AxisFile.suggestFileName(document.getElementById('axis-name-input').value)"
  );
  const teamAxisFile = /\.wwaxis$/i.test(teamAxisName) ? teamAxisName : teamAxisName + '.wwaxis';

  await win.webContents.executeJavaScript("document.getElementById('btn-save-team-axis').click(); true");
  let teamAxisSaved = false;
  for (let i = 0; i < 30; i += 1) {
    if (fs.existsSync(path.join(AXIS_DIR, teamAxisFile))) { teamAxisSaved = true; break; }
    await sleep(120);
  }
  check('保存队伍轴生成本地 .wwaxis 文件', teamAxisSaved, teamAxisFile);

  const noDialogOnFirstSave = await win.webContents.executeJavaScript(
    "!document.getElementById('modal-ui-dialog').classList.contains('on')"
  );
  check('首次保存不弹替换提示', noDialogOnFirstSave === true);

  await win.webContents.executeJavaScript("document.getElementById('btn-save-team-axis').click(); true");
  const replaceDialog = await waitFor(win, `(() => {
    const modal = document.getElementById('modal-ui-dialog');
    if (!modal || !modal.classList.contains('on')) return null;
    return {
      message: document.getElementById('ui-dialog-message').textContent,
      ok: document.getElementById('ui-dialog-ok').textContent
    };
  })()`, 4000);
  check('已有同队伍轴文件时提示替换',
    !!replaceDialog && replaceDialog.message.includes('已拥有') &&
    replaceDialog.message.includes(teamAxisFile) && replaceDialog.ok.includes('替换'),
    JSON.stringify(replaceDialog));

  await win.webContents.executeJavaScript("document.getElementById('ui-dialog-ok').click(); true");
  await sleep(400);
  check('确认后轴文件仍然存在', fs.existsSync(path.join(AXIS_DIR, teamAxisFile)), teamAxisFile);
  const duplicateFiles = fs.readdirSync(AXIS_DIR)
    .filter(name => name.startsWith(teamAxisFile.replace(/\.wwaxis$/i, '')));
  check('替换不会生成 (1) 副本', duplicateFiles.length === 1, duplicateFiles.join(', '));

  /* 5. 设置页与关于页 */
  console.log('\n设置 / 关于');
  const settingsSnap = await win.webContents.executeJavaScript(`(async () => {
    AppShell.showPage('settings');
    await new Promise(r => setTimeout(r, 500));
    const select = document.getElementById('set-icon-style');
    const sections = [...document.querySelectorAll('.settings-section')];
    const first = sections[0];
    const playback = sections.find(sec => {
      const h = sec.querySelector('h3');
      return h && h.textContent.includes('播放与跟随');
    });
    const dataSec = sections.find(sec => {
      const h = sec.querySelector('h3');
      return h && h.firstChild && h.firstChild.textContent.trim() === '数据';
    });
    return {
      sections: sections.length,
      order: sections.map(sec => {
        const h = sec.querySelector('h3');
        return h && h.firstChild ? h.firstChild.textContent.trim() : '';
      }),
      overlayHasHotkeys: !!(first && first.querySelector('#set-play-hotkey')),
      noPhaseBadges: sections.every(sec => {
        const badge = sec.querySelector('h3 .badge');
        return !badge || !/^P\d+$/.test(badge.textContent.trim());
      }),
      dataMerged: !!(dataSec &&
        dataSec.querySelector('#backup-export') &&
        dataSec.querySelector('#packs-import')),
      playbackMerged: !!(playback &&
        playback.querySelector('#set-input-follow') &&
        playback.querySelector('#set-axis-timeout') &&
        playback.querySelector('#set-heavy-hold')),
      iconStyle: select ? select.value : null,
      gpuMode: document.getElementById('set-gpu-mode') ? document.getElementById('set-gpu-mode').value : null,
      fpsMeter: !!document.getElementById('topbar-fps'),
      language: !!document.getElementById('set-language'),
      backup: !!document.getElementById('backup-export') && !!document.getElementById('backup-import'),
      packs: !!document.getElementById('packs-import') && !!document.getElementById('packs-reload'),
      autoUpdate: !!document.querySelector('.page-about #set-auto-update')
    };
  })()`);
  check('设置页分区渲染', settingsSnap.sections >= 8, String(settingsSnap.sections));
  check('设置页模块顺序与标题一致（无 P 阶段标签）',
    JSON.stringify(settingsSnap.order) === JSON.stringify([
      '悬浮窗', '主题', '图形 / 性能', '数据', '键位', '窗口行为', '语言 / Language', '播放与跟随'
    ]) && settingsSnap.noPhaseBadges === true,
    JSON.stringify({ order: settingsSnap.order, noPhaseBadges: settingsSnap.noPhaseBadges }));
  check('悬浮窗快捷键并入悬浮窗模块', settingsSnap.overlayHasHotkeys === true);
  check('数据备份与角色数据包合并为数据模块', settingsSnap.dataMerged === true);
  check('播放模式 / 当前轴覆盖 / 播放行为合并为播放与跟随',
    settingsSnap.playbackMerged === true, String(settingsSnap.playbackMerged));
  check('图标风格选项可用', settingsSnap.iconStyle === 'game', String(settingsSnap.iconStyle));
  check('GPU 渲染模式默认硬件加速', settingsSnap.gpuMode === 'auto', String(settingsSnap.gpuMode));
  check('顶栏显示实时帧率区域', settingsSnap.fpsMeter === true);
  check('设置页含语言切换', settingsSnap.language === true);
  check('设置页含设置备份', settingsSnap.backup === true);
  check('设置页含角色数据包', settingsSnap.packs === true);
  check('关于页含自动更新开关', settingsSnap.autoUpdate === true);

  const iconStyleSync = await win.webContents.executeJavaScript(`(async () => {
    const select = document.getElementById('set-icon-style');
    select.value = 'action';
    select.dispatchEvent(new Event('change', { bubbles: true }));
    await new Promise(r => setTimeout(r, 100));
    return select.value;
  })()`);
  check('切换图标风格同步到主进程',
    iconStyleSync === 'action' && iconStyleCalls.includes('game') &&
    iconStyleCalls[iconStyleCalls.length - 1] === 'action',
    JSON.stringify({ iconStyleSync, iconStyleCalls }));

  const gpuSnap = await win.webContents.executeJavaScript(`(async () => {
    const select = document.getElementById('set-gpu-mode');
    if (!select) return null;
    const initial = select.value;
    select.value = 'no-raster';
    select.dispatchEvent(new Event('change', { bubbles: true }));
    await new Promise(r => setTimeout(r, 100));
    return { initial, value: select.value };
  })()`);
  check('GPU 渲染模式可切换为关闭 GPU 光栅化并同步主进程',
    !!gpuSnap && gpuSnap.initial === 'auto' && gpuSnap.value === 'no-raster' &&
    gpuModeCalls.includes('no-raster'),
    JSON.stringify({ gpuSnap, gpuModeCalls }));

  const fpsSnap = await win.webContents.executeJavaScript(`new Promise(resolve => {
    const el = document.getElementById('topbar-fps');
    if (!el) { resolve(null); return; }
    const started = Date.now();
    const poll = () => {
      const match = /^([0-9]+) FPS$/.exec(el.textContent.trim());
      if (match && Number(match[1]) > 0) { resolve({ text: el.textContent.trim(), fps: Number(match[1]) }); return; }
      if (Date.now() - started > 3000) { resolve({ text: el.textContent.trim(), fps: 0 }); return; }
      setTimeout(poll, 120);
    };
    poll();
  })`);
  check('顶栏实时帧率正常刷新', !!fpsSnap && fpsSnap.fps > 0, JSON.stringify(fpsSnap));

  // 悬浮窗快捷键: 播放 / 暂停与锁定 / 解锁的捕获、冲突、清空与恢复默认
  const hotkeySnap = await win.webContents.executeJavaScript(`(async () => {
    const play = document.getElementById('set-play-hotkey');
    const lock = document.getElementById('set-lock-hotkey');
    const lockHint = document.getElementById('set-lock-hotkey-hint');
    const peek = document.getElementById('set-peek-hotkey');
    const wait = ms => new Promise(r => setTimeout(r, ms));
    const press = (el, init) => el.dispatchEvent(new KeyboardEvent('keydown',
      Object.assign({ bubbles: true, cancelable: true }, init)));

    const afterLoad = { play: play.value, lock: lock.value, peek: peek.value };

    play.dispatchEvent(new Event('focus'));
    await wait(30);
    const playCapturing = play.classList.contains('capturing');
    press(play, { key: 'F4' });
    await wait(150);
    const afterPlay = play.value;

    play.dispatchEvent(new Event('focus'));
    press(play, { key: 'F6', ctrlKey: true });
    await wait(150);
    const afterCombo = play.value;

    // 与锁定默认键冲突: 应拒绝并提示
    play.dispatchEvent(new Event('focus'));
    press(play, { key: 'F6' });
    await wait(150);
    const conflictToast = document.getElementById('status-toast').textContent;
    press(play, { key: 'Escape' });
    await wait(50);

    play.dispatchEvent(new Event('focus'));
    press(play, { key: 'Backspace' });
    await wait(150);
    const afterClear = play.value;
    document.getElementById('set-play-hotkey-reset').click();
    await wait(150);
    const playReset = play.value;

    lock.dispatchEvent(new Event('focus'));
    await wait(30);
    const lockCapturing = lock.classList.contains('capturing');
    press(lock, { key: 'F8' });
    await wait(150);
    const afterLock = lock.value;

    lock.dispatchEvent(new Event('focus'));
    press(lock, { key: 'Backspace' });
    await wait(150);
    const lockClear = lock.value;
    const lockClearHint = lockHint.textContent;
    document.getElementById('set-lock-hotkey-reset').click();
    await wait(150);

    peek.dispatchEvent(new Event('focus'));
    await wait(30);
    const peekCapturing = peek.classList.contains('capturing');
    press(peek, { key: 'F9' });
    await wait(150);
    const afterPeek = peek.value;
    document.getElementById('set-peek-hotkey-reset').click();
    await wait(150);
    const peekReset = peek.value;

    return {
      afterLoad, playCapturing, afterPlay, afterCombo, conflictToast,
      afterClear, playReset, lockCapturing, afterLock, lockClear,
      lockClearHint, lockReset: lock.value,
      peekCapturing, afterPeek, peekReset
    };
  })()`);
  check('设置页显示播放 F7 / 锁定 F6 / 临时隐藏 F5',
    hotkeySnap.afterLoad.play === 'F7' && hotkeySnap.afterLoad.lock === 'F6' &&
    hotkeySnap.afterLoad.peek === 'F5',
    JSON.stringify(hotkeySnap));
  check('点击播放快捷键进入捕获', hotkeySnap.playCapturing === true, JSON.stringify(hotkeySnap));
  check('捕获单键 F4 并保存', hotkeySnap.afterPlay === 'F4', JSON.stringify(hotkeySnap));
  check('捕获组合键 Ctrl+F6', hotkeySnap.afterCombo === 'Ctrl+F6', JSON.stringify(hotkeySnap));
  check('拒绝与锁定快捷键冲突',
    hotkeySnap.conflictToast.includes('已被另一个动作占用') &&
    hotkeySnap.afterCombo === 'Ctrl+F6',
    JSON.stringify(hotkeySnap));
  check('Backspace 清空播放快捷键',
    hotkeySnap.afterClear === '未设置', JSON.stringify(hotkeySnap));
  check('恢复播放默认 F7', hotkeySnap.playReset === 'F7', JSON.stringify(hotkeySnap));
  check('点击锁定快捷键进入捕获', hotkeySnap.lockCapturing === true, JSON.stringify(hotkeySnap));
  check('锁定快捷键可捕获 F8', hotkeySnap.afterLock === 'F8', JSON.stringify(hotkeySnap));
  check('清空锁定快捷键并提示已禁用',
    hotkeySnap.lockClear === '未设置' && hotkeySnap.lockClearHint.includes('禁用'),
    JSON.stringify(hotkeySnap));
  check('恢复锁定默认 F6', hotkeySnap.lockReset === 'F6', JSON.stringify(hotkeySnap));
  check('临时隐藏快捷键可捕获并恢复默认 F5',
    hotkeySnap.peekCapturing === true && hotkeySnap.afterPeek === 'F9' &&
    hotkeySnap.peekReset === 'F5',
    JSON.stringify(hotkeySnap));

  // 设置分区折叠：结构包裹 + grid 过渡 + 展开 / 收起高度
  const collapseSnap = await win.webContents.executeJavaScript(`(async () => {
    // 独立进入设置页测量，隐藏页面没有布局盒，grid 的计算值会保留为 0fr。
    AppShell.showPage('settings');
    await new Promise(resolve => requestAnimationFrame(resolve));
    const section = document.querySelector('.settings-section');
    const body = section ? section.querySelector('.settings-section-body') : null;
    const inner = section ? section.querySelector('.settings-section-inner') : null;
    const title = section ? section.querySelector('h3') : null;
    const initial = {
      ready: !!(section && section.dataset.collapseReady === '1'),
      hasBody: !!body && !!inner,
      chevron: !!(title && title.querySelector('.section-chevron')),
      transition: body ? getComputedStyle(body).transitionDuration : '',
      reduced: window.matchMedia('(prefers-reduced-motion: reduce)').matches,
      height: inner ? inner.getBoundingClientRect().height : -1
    };

    // 后台窗口的 CSS 过渡可能被节流：本次测量临时关掉过渡，最终高度即时生效
    section.classList.add('no-collapse-anim');
    title.click();
    await new Promise(r => setTimeout(r, 80));
    const during = body ? getComputedStyle(body).gridTemplateRows : '';
    const collapsed = {
      cls: section.classList.contains('collapsed'),
      rows: body ? getComputedStyle(body).gridTemplateRows : '',
      height: inner.getBoundingClientRect().height
    };

    title.click();
    await new Promise(r => setTimeout(r, 80));
    const expanded = {
      cls: section.classList.contains('collapsed'),
      height: inner.getBoundingClientRect().height
    };
    section.classList.remove('no-collapse-anim');
    return { initial, during, collapsed, expanded };
  })()`);
  check('设置分区已包裹可动画容器',
    collapseSnap.initial.ready && collapseSnap.initial.hasBody && collapseSnap.initial.chevron &&
    collapseSnap.initial.height > 10,
    JSON.stringify(collapseSnap.initial));
  check('设置分区展开过渡与系统动效偏好一致',
    collapseSnap.initial.reduced
      ? parseFloat(collapseSnap.initial.transition) === 0
      : parseFloat(collapseSnap.initial.transition) > 0,
    collapseSnap.initial.transition + (collapseSnap.initial.reduced ? '（系统已开启减少动效）' : ''));
  check('点击标题收起分区（高度归零）',
    collapseSnap.collapsed.cls && collapseSnap.collapsed.rows === '0px' &&
    collapseSnap.collapsed.height < 1,
    JSON.stringify(collapseSnap.collapsed));
  check('再次点击展开分区（高度恢复）',
    !collapseSnap.expanded.cls && collapseSnap.expanded.height > 10,
    JSON.stringify(collapseSnap.expanded));

  // 中英切换即时生效，再切回中文
  const langSnap = await win.webContents.executeJavaScript(`(async () => {
    const select = document.getElementById('set-language');
    select.value = 'en';
    select.dispatchEvent(new Event('change', { bubbles: true }));
    await new Promise(r => setTimeout(r, 250));
    const nav = [...document.querySelectorAll('.nav-item')].map(n => n.textContent.trim());
    const action = document.getElementById('btn-overlay').textContent.trim();
    // 英文分类切换（Element / Rarity / Weapon）不能超出角色栏被分隔线裁切
    const head = document.querySelector('.sidebar-head');
    const sw = document.querySelector('.view-switch');
    const side = document.querySelector('.sidebar');
    const overflow = {
      headScroll: head.scrollWidth - head.clientWidth,
      swRight: Math.round(sw.getBoundingClientRect().right),
      sideRight: Math.round(side.getBoundingClientRect().right)
    };
    select.value = 'zh';
    select.dispatchEvent(new Event('change', { bubbles: true }));
    await new Promise(r => setTimeout(r, 250));
    const navBack = [...document.querySelectorAll('.nav-item')].map(n => n.textContent.trim());
    return { nav, action, navBack, overflow };
  })()`);
  check('切英文后导航变英文', langSnap.nav.includes('Home') && langSnap.nav.includes('Settings'),
    JSON.stringify(langSnap.nav));
  check('切英文后按钮变英文', langSnap.action.includes('Show overlay'), langSnap.action);
  check('英文分类切换不被侧栏分隔线裁切',
    langSnap.overflow.headScroll <= 1 && langSnap.overflow.swRight <= langSnap.overflow.sideRight,
    JSON.stringify(langSnap.overflow));
  check('切回中文恢复', langSnap.navBack.includes('主页') && langSnap.navBack.includes('设置'),
    JSON.stringify(langSnap.navBack));

  // 自定义中间调底色：自动选浅色模式并保证文字对比度
  const themeSnap = await win.webContents.executeJavaScript(`(async () => {
    const before = Theme.get();
    Theme.save({ preset: 'custom', bg: '#e8a45c', accent: '#b4691f' });
    await new Promise(r => setTimeout(r, 150));
    const root = getComputedStyle(document.documentElement);
    const ink = root.getPropertyValue('--ink').trim();
    const panel = root.getPropertyValue('--bg-panel').trim();
    const dim = root.getPropertyValue('--ink-dim').trim();
    const result = {
      mode: document.documentElement.getAttribute('data-theme-mode'),
      inkContrast: Theme.contrast(ink, panel),
      dimContrast: Theme.contrast(dim, panel)
    };
    Theme.save(before);
    await new Promise(r => setTimeout(r, 100));
    return result;
  })()`);
  check('自定义暖橙底色切换为浅色模式', themeSnap.mode === 'light', String(themeSnap.mode));
  check('自定义主题正文对比度 ≥ 7', themeSnap.inkContrast >= 6.9,
    themeSnap.inkContrast.toFixed(2));
  check('自定义主题次要文字对比度 ≥ 4.5', themeSnap.dimContrast >= 4.4,
    themeSnap.dimContrast.toFixed(2));

  // 原生 select 的展开层已替换为主题化菜单
  const selectSnap = await win.webContents.executeJavaScript(`(async () => {
    const wrapped = document.querySelectorAll('.tsel').length;
    const select = document.getElementById('set-language');
    const trigger = select.closest('.tsel').querySelector('.tsel-trigger');
    trigger.click();
    await new Promise(r => setTimeout(r, 80));
    const menu = document.querySelector('.tsel-menu:not([hidden])');
    const items = menu
      ? [...menu.querySelectorAll('.tsel-option')].map(i => i.textContent.trim())
      : [];
    const bg = menu ? getComputedStyle(menu).backgroundColor : '';
    const target = menu
      ? [...menu.querySelectorAll('.tsel-option')].find(i => i.textContent.includes('中文'))
      : null;
    if (target) target.click();
    await new Promise(r => setTimeout(r, 80));
    return {
      wrapped,
      items,
      bg,
      value: select.value,
      menuClosed: !document.querySelector('.tsel-menu:not([hidden])')
    };
  })()`);
  check('设置页下拉已主题化', selectSnap.wrapped >= 8, String(selectSnap.wrapped));
  check('主题化下拉展开选项正确',
    selectSnap.items.length === 2 && selectSnap.items.some(text => text.includes('English')),
    JSON.stringify(selectSnap.items));
  check('下拉菜单使用主题背景', !!selectSnap.bg && selectSnap.bg !== 'rgba(0, 0, 0, 0)', selectSnap.bg);
  check('选择后回写原生 select 并关闭',
    selectSnap.value === 'zh' && selectSnap.menuClosed,
    JSON.stringify({ value: selectSnap.value, closed: selectSnap.menuClosed }));

  /* 6. 自动保存结果反馈与备份导入事务 */
  console.log('\n保存反馈 / 导入事务');
  const saveAtomic = await win.webContents.executeJavaScript(`(async () => {
    const wait = ms => new Promise(r => setTimeout(r, ms));
    AppShell.showPage('editor');
    // 先让前一个用例可能留下的防抖保存落地，避免污染写入计数
    await wait(420);
    const status = document.getElementById('status-save');
    const ids = ['jiyan', 'yinlin', 'changli'];
    const beforeStartup = Timeline.getStartupSteps();
    const beforeLoop = Timeline.getLoopSteps();
    const beforeActive = Timeline.getActive();

    const origSaveDraft = Storage.saveDraft;
    let draftCalls = 0;
    let lastDraft = null;
    let forceFail = true;
    Storage.saveDraft = function(draft) {
      draftCalls += 1;
      lastDraft = draft;
      if (forceFail) return false;
      return origSaveDraft.call(Storage, draft);
    };
    Timeline.appendStep({ type: 'skill', charId: 'yinlin', action: 'normal' });
    Timeline.appendStep({ type: 'skill', charId: 'yinlin', action: 'normal' });
    await wait(60);
    const savingText = status.textContent;
    await wait(420);
    const failText = status.textContent;
    const failClass = status.classList.contains('is-error');
    const firstPhaseCalls = draftCalls;
    forceFail = false;
    Timeline.appendStep({ type: 'skill', charId: 'yinlin', action: 'normal' });
    await wait(440);
    const okText = status.textContent;
    const okClass = status.classList.contains('is-error');
    const draftHasMeta = !!(lastDraft && lastDraft.settings && 'loopCount' in lastDraft &&
      'variables' in lastDraft && 'conditions' in lastDraft);
    Storage.saveDraft = origSaveDraft;
    Timeline.load({ startupSteps: beforeStartup, loopSteps: beforeLoop }, { active: beforeActive });
    await wait(420);

    // 队伍导入失败时回滚队伍列表和每队轴
    AppTeams.importData([{ name: '事务测试A', members: ids }], 'merge');
    const teamA = AppTeams.exportData().teams.find(t => t.name === '事务测试A');
    AppTeams.switchTeam(teamA.id);
    await wait(380);
    const teamsBefore = JSON.stringify(AppTeams.exportData());
    const activeBefore = AppTeams.getActiveTeamId();
    const storageProto = Object.getPrototypeOf(localStorage);
    const origSetItem = storageProto.setItem;
    // 合并不再重写整份队伍轴。模拟当前轴保存后，提交队伍列表时失败。
    const failTeamCommit = function(key, value) {
      if (key === 'wuthering_axis_teams_v1' && value !== localStorage.getItem(key)) throw new Error('quota test');
      return origSetItem.call(this, key, value);
    };
    storageProto.setItem = failTeamCommit;
    let importThrew = false;
    try {
      AppTeams.importData([{ name: '事务测试B', members: ids }], 'merge');
    } catch (err) {
      importThrew = true;
    }
    storageProto.setItem = origSetItem;
    const teamsAfter = JSON.stringify(AppTeams.exportData());
    const activeAfter = AppTeams.getActiveTeamId();
    const teamBAbsent = !AppTeams.exportData().teams.some(t => t.name === '事务测试B');

    // 设置备份在中途失败时同时回滚语言与队伍
    const prevLang = I18n.getLang();
    const nextLang = prevLang === 'zh' ? 'en' : 'zh';
    const teamsBeforeBackup = JSON.stringify(AppTeams.exportData());
    storageProto.setItem = failTeamCommit;
    let backupRejected = false;
    try {
      await AppBackup.applyData({
        app: { language: nextLang },
        teams: [{ name: '备份回滚队', members: ids }]
      });
    } catch (err) {
      backupRejected = true;
    }
    storageProto.setItem = origSetItem;
    const langAfter = I18n.getLang();
    const teamsAfterBackup = JSON.stringify(AppTeams.exportData());
    const rollbackTeamAbsent = !AppTeams.exportData().teams.some(t => t.name === '备份回滚队');
    AppTeams.importData([], 'replace');
    return {
      savingText, failText, failClass, okText, okClass, draftCalls, firstPhaseCalls, draftHasMeta,
      importThrew, teamsPreserved: teamsBefore === teamsAfter,
      activePreserved: activeBefore === activeAfter, teamBAbsent,
      backupRejected, langRestored: langAfter === prevLang,
      backupTeamsPreserved: teamsBeforeBackup === teamsAfterBackup, rollbackTeamAbsent
    };
  })()`);
  check('编辑后先显示保存中', /保存中/.test(saveAtomic.savingText), saveAtomic.savingText);
  check('连续编辑合并为一次完整草稿写入',
    saveAtomic.firstPhaseCalls === 1 && saveAtomic.draftHasMeta === true,
    JSON.stringify({ firstPhaseCalls: saveAtomic.firstPhaseCalls, calls: saveAtomic.draftCalls, meta: saveAtomic.draftHasMeta }));
  check('草稿写入失败时状态栏明确报错',
    /保存失败/.test(saveAtomic.failText) && saveAtomic.failClass === true,
    JSON.stringify({ text: saveAtomic.failText, cls: saveAtomic.failClass }));
  check('写入恢复后状态栏回到已保存',
    /已保存/.test(saveAtomic.okText) && saveAtomic.okClass === false,
    JSON.stringify({ text: saveAtomic.okText, cls: saveAtomic.okClass }));
  check('队伍导入写入失败会回滚并抛错',
    saveAtomic.importThrew === true && saveAtomic.teamsPreserved === true &&
    saveAtomic.activePreserved === true && saveAtomic.teamBAbsent === true,
    JSON.stringify(saveAtomic));
  check('备份导入失败会回滚语言与队伍',
    saveAtomic.backupRejected === true && saveAtomic.langRestored === true &&
    saveAtomic.backupTeamsPreserved === true && saveAtomic.rollbackTeamAbsent === true,
    JSON.stringify(saveAtomic));

  const about = await win.webContents.executeJavaScript(`(async () => {
    AppShell.showPage('about');
    await new Promise(r => setTimeout(r, 400));
    const el = document.getElementById('about-version');
    return el ? el.textContent : '';
  })()`);
  check('关于页显示版本号', /^v\d+\.\d+\.\d+/.test(String(about)), String(about));

  const links = require('../../desktop/guide-window');
  const { shell } = require('electron');
  const openExternal = shell.openExternal;
  const calls = [];
  shell.openExternal = async url => { calls.push(url); };
  try {
    await win.webContents.executeJavaScript("document.getElementById('star-open').click()");
    await sleep(150);
    check('Star 按钮仅请求打开项目仓库', calls.length === 1 && calls[0] === links.STAR_URL);
    await win.webContents.executeJavaScript("document.getElementById('bilibili-open').click()");
    for (let i = 0; i < 30 && calls.length < 2; i++) await sleep(50);
    check('关于页 B 站按钮只打开作者主页', calls.length === 2 && calls[1] === 'https://space.bilibili.com/442026030');
    await win.webContents.executeJavaScript("document.getElementById('home-guide').click()");
    for (let i = 0; i < 50 && !links.getWindow(); i++) await sleep(50);
    const guide = links.getWindow();
    check('主页使用文档经正式 IPC 打开', !!guide && !!await waitFor(guide,
      "document.querySelectorAll('#toc .toc-group > a').length === 12"));
    guide?.destroy();
    const beforeGuide = await win.webContents.executeJavaScript(`(() => {
      AppShell.showPage('editor');
      document.querySelector('[data-editor-layout="studio"]').click();
      return JSON.stringify([Timeline.getSteps(), Timeline.getSelection()]);
    })()`);
    await waitFor(win, "document.getElementById('editor-guide').offsetWidth > 0");
    await win.webContents.executeJavaScript("document.getElementById('editor-guide').click()");
    for (let i = 0; i < 50 && !links.getWindow(); i++) await sleep(50);
    const editorGuide = links.getWindow();
    check('工作区顶栏可直接打开使用文档', !!editorGuide && !!await waitFor(editorGuide,
      "document.querySelectorAll('#toc .toc-group > a').length === 12"));
    check('打开文档保留工作区步骤及选区', await win.webContents.executeJavaScript(
      "!!document.querySelector('.page-editor.active[data-layout=studio]') && JSON.stringify([Timeline.getSteps(), Timeline.getSelection()])") === beforeGuide);
    await win.webContents.executeJavaScript("wwDesktop.openGuide()");
    check('重复打开文档复用原窗口', !!editorGuide && links.getWindow() === editorGuide);
  } finally {
    links.getWindow()?.destroy();
    shell.openExternal = openExternal;
    win.focus();
  }

  /* P1 内存优化: 隐藏 DOM 清理 / 长时间轴视图窗口化 */
  const p1Snap = await win.webContents.executeJavaScript(`(async () => {
    AppShell.showPage('editor');
    App.setTeam(['yinlin', 'changli', 'jiyan']);
    await new Promise(r => setTimeout(r, 420));

    document.querySelectorAll('[data-editor-layout="studio"]').forEach(btn => btn.click());
    await new Promise(r => setTimeout(r, 160));
    const editorBefore = document.querySelectorAll('#timeline-container .tl-step, #skills-panel .skill-card').length;
    const removedLegacy = ['axis-editor-overlay', 'axis-editor-body', 'ae-zoom', 'ae-team-chars', 'ae-splitter', 'ae-win-close']
      .filter(id => document.getElementById(id)).length;

    AppCharDetail.open('jiyan');
    await new Promise(r => setTimeout(r, 80));
    const detailBefore = document.getElementById('char-detail-body').children.length;
    AppCharDetail.close();
    const detailAfter = document.getElementById('char-detail-body').children.length;

    const steps = [];
    for (let i = 0; i < 200; i += 1) {
      steps.push({
        type: 'skill',
        charId: ['yinlin', 'changli', 'jiyan'][i % 3],
        action: i % 2 ? 'resonance' : 'normal'
      });
    }
    Timeline.setViewMode('time');
    Timeline.load({ startupSteps: [], loopSteps: steps }, { active: 'loop' });
    await new Promise(r => setTimeout(r, 240));
    const rendered = document.querySelectorAll('#timeline-container .tl-step').length;
    const hasRuler = !!document.querySelector('#timeline-container .time-ruler');
    const virtualTrack = !!document.querySelector('#timeline-container .time-track-virtual');
    Timeline.setViewMode('flat');
    Timeline.load({ startupSteps: [], loopSteps: [] }, { active: 'loop' });
    await new Promise(r => setTimeout(r, 80));
    return { editorBefore, removedLegacy, detailBefore, detailAfter, rendered, hasRuler, virtualTrack };
  })()`);
  check('旧全屏轴编辑面板节点已清理，工作区时间轴与技能栏正常渲染',
    p1Snap.editorBefore > 0 && p1Snap.removedLegacy === 0, JSON.stringify(p1Snap));
  check('关闭角色详情时清空隐藏 DOM',
    p1Snap.detailBefore > 0 && p1Snap.detailAfter === 0, JSON.stringify(p1Snap));
  check('200 步时间轴视图只渲染可视区附近卡片',
    p1Snap.virtualTrack && p1Snap.hasRuler && p1Snap.rendered > 0 && p1Snap.rendered < 80,
    JSON.stringify(p1Snap));

  await sleep(400);
  await checkTeamRecovery(win);
  await checkAxisOutputs(win);
  await checkPackRecovery(win);
  await checkEditorLayout(win);
  const packs = packList;
  packList = [];
  await reloadEditor(win);
  await require('./editor-parity')(win, {
    check, sleep, axisDir, reload: () => reloadEditor(win),
    restorePack: () => { packList = packs; }
  });
  await checkBrandIcon(win);
}

async function checkBrandIcon(win) {
  console.log('\n左上角透明品牌图标');
  const shotDir = process.env.BRAND_SCREENSHOT_DIR ? path.resolve(process.env.BRAND_SCREENSHOT_DIR) : '';
  if (shotDir) fs.mkdirSync(shotDir, { recursive: true });
  const run = script => win.webContents.executeJavaScript(script);
  const dbg = win.webContents.debugger;
  let attachedHere = false;
  if (!dbg.isAttached()) {
    dbg.attach('1.3');
    attachedHere = true;
  }
  const shot = async name => {
    if (!shotDir) return;
    await sleep(320);
    const result = await dbg.sendCommand('Page.captureScreenshot', { format: 'png' });
    fs.writeFileSync(path.join(shotDir, name), Buffer.from(result.data, 'base64'));
  };
  const setViewport = async (width, height, dpr) => {
    await dbg.sendCommand('Emulation.setDeviceMetricsOverride', {
      width, height, deviceScaleFactor: dpr, mobile: false
    });
    await waitFor(win, `innerWidth === ${width} && innerHeight === ${height}`, 3000);
    await sleep(260);
  };
  try {
  const setTheme = async preset => {
    await run(`Theme.apply({ preset: '${preset}' });`);
    await sleep(240);
  };
  const setLayout = async layout => {
    await run(`(() => {
      const btn = document.querySelector('[data-editor-layout="${layout}"]');
      if (btn && btn.getAttribute('aria-pressed') !== 'true') btn.click();
      return document.querySelector('.page-editor')?.dataset.layout;
    })()`);
    await sleep(360);
  };
  const measure = () => run(`(() => {
    const read = selector => {
      const img = document.querySelector(selector + ' img.brand-mark');
      if (!img) return null;
      const rect = img.getBoundingClientRect();
      const style = getComputedStyle(img);
      return {
        src: img.getAttribute('src'),
        loaded: img.complete && img.naturalWidth > 0,
        naturalWidth: img.naturalWidth,
        w: Math.round(rect.width * 100) / 100,
        h: Math.round(rect.height * 100) / 100,
        left: rect.left, top: rect.top, right: rect.right, bottom: rect.bottom,
        bg: style.backgroundColor,
        pointer: style.pointerEvents
      };
    };
    const topbar = document.querySelector('.topbar');
    const studioNav = document.getElementById('studio-nav');
    const teamName = document.getElementById('team-bar-name');
    const navRect = studioNav?.getBoundingClientRect();
    const nameRect = teamName?.getBoundingClientRect();
    return {
      layout: document.querySelector('.page-editor')?.dataset.layout,
      themeMode: document.documentElement.getAttribute('data-theme-mode'),
      studio: read('#studio-nav'),
      classic: read('.brand'),
      topbarOverflow: topbar ? topbar.scrollWidth - topbar.clientWidth : null,
      navText: studioNav?.querySelector('b')?.textContent || '',
      navInView: !!navRect && navRect.width > 0 && navRect.left >= 0 && navRect.right <= innerWidth,
      nameOverlap: navRect && nameRect && nameRect.width > 0
        ? !(navRect.right <= nameRect.left || nameRect.right <= navRect.left)
        : false
    };
  })()`);
  const checkTransparent = (label, info) => {
    check(label + '透明品牌图标加载且尺寸为 28px',
      !!info && info.src === 'assets/brand/logo-transparent.svg' && info.loaded &&
      Math.abs(info.w - 28) < 0.6 && Math.abs(info.h - 28) < 0.6,
      JSON.stringify(info));
    check(label + '品牌图标背景透明、不拦截点击',
      !!info && info.bg === 'rgba(0, 0, 0, 0)' && info.pointer === 'none',
      JSON.stringify(info));
  };
  const prepareSample = async () => {
    await run(`(async () => {
      const members = ['camellya', 'sanhua', 'shorekeeper'];
      const skill = (slot, action) => ({ type: 'skill', charId: members[slot - 1], action });
      const swap = slot => ({ type: 'switch', to: members[slot - 1] });
      const axis = {
        startupSteps: ['normal', 'resonance', 'echo', 'ultimate'].map(a => skill(3, a)),
        loopSteps: [swap(3), skill(3, 'resonance'), skill(3, 'ultimate'), swap(2),
          skill(2, 'resonance'), skill(2, 'ultimate'), swap(1), skill(1, 'resonance'),
          skill(1, 'echo'), skill(1, 'ultimate')],
        loopCount: 2
      };
      AppShell.showPage('editor');
      localStorage.setItem('wuthering_axis_teams_v1', JSON.stringify({
        activeId: null, teams: [{ id: 'brandsample', name: '椿散守', members }]
      }));
      localStorage.setItem('wuthering_axis_team_axes_v1', JSON.stringify({ brandsample: axis }));
      AppTeams.switchTeam('brandsample');
      await new Promise(r => setTimeout(r, 560));
      document.querySelector('#modal-firstrun.on #firstrun-start')?.click();
      document.querySelector('[data-mode=lanes]')?.click();
      document.querySelector('.lane-step[data-index="7"]')?.click();
      if (typeof AppEditorLayout !== 'undefined' && AppEditorLayout.showPanel) AppEditorLayout.showPanel('');
      const target = document.getElementById('ae-target-length');
      if (target) { target.value = 30; target.dispatchEvent(new Event('change')); }
      await new Promise(r => setTimeout(r, 360));
      return true;
    })()`);
    await sleep(360);
  };

  await setLayout('studio');
  await setTheme('mist');
  await setViewport(1180, 760, 1);
  await prepareSample();
  let info = await measure();
  check('1180×760 浅色工作区品牌图标位于左上角且不挤压队伍名称',
    info.layout === 'studio' && info.themeMode === 'light' && info.studio?.loaded &&
    info.studio.left >= 0 && info.studio.left < 48 && info.studio.top >= 0 && info.studio.top < 48 &&
    info.navText === 'WWAxis' && info.navInView && !info.nameOverlap && info.topbarOverflow <= 1,
    JSON.stringify(info));
  checkTransparent('1180×760 浅色工作区', info.studio);
  const alpha = await run(`(() => {
    const img = document.querySelector('#studio-nav img.brand-mark');
    const canvas = document.createElement('canvas');
    canvas.width = 64;
    canvas.height = 64;
    const ctx = canvas.getContext('2d');
    ctx.clearRect(0, 0, 64, 64);
    ctx.drawImage(img, 0, 0, 64, 64);
    const data = ctx.getImageData(0, 0, 64, 64).data;
    const at = (x, y) => data[(y * 64 + x) * 4 + 3];
    let opaque = 0;
    for (let i = 3; i < data.length; i += 4) if (data[i] > 200) opaque += 1;
    return { corners: [at(0, 0), at(63, 0), at(0, 63), at(63, 63)], opaque };
  })()`);
  check('透明品牌图标实际渲染四角 alpha 为 0 且主体不透明',
    alpha.corners.every(a => a === 0) && alpha.opaque > 200, JSON.stringify(alpha));
  await shot('brand-transparent-light.png');

  await run("Theme.apply({ preset: 'custom', bg: '#fdf5ec', accent: '#e07b2c' })");
  await sleep(240);
  info = await measure();
  check('自定义浅色主题品牌图标正常显示且顶栏不溢出',
    info.themeMode === 'light' && info.studio?.loaded && !info.nameOverlap && info.topbarOverflow <= 1,
    JSON.stringify(info));
  checkTransparent('自定义浅色主题', info.studio);

  await run("Theme.apply({ preset: 'custom', bg: '#1a1426', accent: '#9b7bff' })");
  await sleep(240);
  info = await measure();
  check('自定义深色主题品牌图标正常显示且顶栏不溢出',
    info.themeMode === 'dark' && info.studio?.loaded && !info.nameOverlap && info.topbarOverflow <= 1,
    JSON.stringify(info));
  checkTransparent('自定义深色主题', info.studio);

  await setTheme('midnight');
  info = await measure();
  check('深色主题工作区品牌图标正常显示且顶栏不溢出',
    info.themeMode === 'dark' && info.layout === 'studio' && info.studio?.loaded &&
    info.navInView && !info.nameOverlap && info.topbarOverflow <= 1,
    JSON.stringify(info));
  checkTransparent('深色主题工作区', info.studio);
  await shot('brand-transparent-dark.png');

  await setTheme('mist');
  await setViewport(820, 560, 1);
  info = await measure();
  check('820×560 工作区品牌图标不裁切且不挤压队伍名称',
    info.layout === 'studio' && info.studio?.loaded && info.studio.left >= 0 && info.studio.left < 48 &&
    info.studio.right <= 820 && info.navInView && !info.nameOverlap && info.topbarOverflow <= 1,
    JSON.stringify(info));
  checkTransparent('820×560 工作区', info.studio);
  await shot('brand-transparent-820.png');

  await setViewport(1180, 760, 1);
  await setLayout('classic');
  info = await measure();
  check('经典布局品牌图标正常显示且顶栏不溢出',
    info.layout === 'classic' && info.classic?.loaded && info.classic.left >= 0 &&
    info.classic.left < 80 && info.topbarOverflow <= 1,
    JSON.stringify(info));
  checkTransparent('经典布局', info.classic);
  await shot('brand-transparent-classic.png');

  await run("I18n.setLang('en')");
  await sleep(360);
  info = await measure();
  check('英文界面经典布局品牌图标与顶栏保持正常',
    info.themeMode === 'light' && info.layout === 'classic' && info.classic?.loaded &&
    info.classic.w === 28 && info.classic.h === 28 && info.topbarOverflow <= 1,
    JSON.stringify(info));
  await run("I18n.setLang('zh')");
  await sleep(300);

  await setLayout('studio');
  await setTheme('mist');
  const dpi = [];
  for (const dpr of [1, 1.25, 1.5]) {
    await setViewport(1180, 760, dpr);
    const m = await measure();
    await setLayout('classic');
    const c = await measure();
    await setLayout('studio');
    dpi.push({
      dpr,
      ok: !!m.studio && m.studio.loaded && Math.abs(m.studio.w - 28) < 0.6 &&
        Math.abs(m.studio.h - 28) < 0.6 && !m.nameOverlap && m.topbarOverflow <= 1 &&
        !!c.classic && c.classic.loaded && Math.abs(c.classic.w - 28) < 0.6 &&
        Math.abs(c.classic.h - 28) < 0.6 && c.topbarOverflow <= 1
    });
  }
  check('100% / 125% / 150% 显示缩放两布局品牌图标均清晰加载且尺寸为 28 CSS px',
    dpi.length === 3 && dpi.every(item => item.ok), JSON.stringify(dpi));

  const navClick = await run(`(() => {
    const nav = document.getElementById('nav-rail');
    const btn = document.getElementById('studio-nav');
    if (nav.classList.contains('studio-nav-open')) document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    btn.click();
    const open = nav.offsetWidth > 0 && btn.getAttribute('aria-expanded') === 'true';
    nav.querySelector('.nav-item[data-page="home"]')?.click();
    const navigated = document.querySelector('.page.active')?.dataset.page === 'home';
    AppShell.showPage('editor');
    return { open, navigated };
  })()`);
  check('点击左上角品牌图标所在按钮仍可打开导航并切换页面',
    navClick.open && navClick.navigated, JSON.stringify(navClick));
  } finally {
    try { await dbg.sendCommand('Emulation.clearDeviceMetricsOverride'); } catch { /* 调试器已关闭 */ }
    if (attachedHere && dbg.isAttached()) dbg.detach();
  }
}

async function checkEditorLayout(win) {
  console.log('\n工作区与经典布局');
  const result = await win.webContents.executeJavaScript(`(async () => {
    const waitForSave = () => new Promise(resolve => setTimeout(resolve, 450));
    const page = document.querySelector('.page-editor');
    const classic = document.querySelector('[data-editor-layout=classic]');
    const studio = document.querySelector('[data-editor-layout=studio]');
    const roster = document.getElementById('editor-roster');
    const details = document.getElementById('inspector');
    const axesKey = 'wuthering_axis_team_axes_v1';
    const members = ['camellya', 'sanhua', 'shorekeeper'];
    const skill = (slot, action) => ({ type: 'skill', charId: members[slot - 1], action });
    const swap = slot => ({ type: 'switch', to: members[slot - 1] });
    const axis = {
      startupSteps: ['normal','resonance','echo','ultimate'].map(action => skill(3, action)),
      loopSteps: [swap(3), skill(3,'resonance'), skill(3,'ultimate'), swap(2),
        skill(2,'resonance'), skill(2,'ultimate'), swap(1), skill(1,'resonance'),
        skill(1,'echo'), skill(1,'ultimate')],
      loopCount: 2
    };
    AppShell.showPage('editor');
    localStorage.setItem('wuthering_axis_teams_v1', JSON.stringify({ activeId: null, teams: [
      { id: 'empty', name: '空队', members: [null, null, null] },
      { id: 'sample', name: '椿散守', members }
    ] }));
    localStorage.setItem(axesKey, JSON.stringify({ sample: axis }));
    AppTeams.switchTeam('empty');
    await waitForSave();
    // 原有扁平视图在两种布局间共用节点。分轨单独验证，避免把切换视图计入轴渲染次数。
    studio.click();
    page.querySelector('[data-mode=flat]').click();
    classic.click();
    await waitForSave();
    const proto = Object.getPrototypeOf(localStorage);
    const setItem = proto.setItem;
    const render = Timeline.render;
    let renders = 0;
    const writes = [];
    proto.setItem = function (key, value) {
      if (key !== 'wwaxis_editor_layout') writes.push(key);
      return setItem.call(this, key, value);
    };
    Timeline.render = (...args) => { renders++; return render(...args); };
    try {
      AppEditorLayout.bind();
      studio.click();
      page.querySelector('[data-editor-panel=roster]').click();
      const panel = roster.offsetWidth > 0 && !details.offsetWidth;
      page.querySelector('[data-editor-panel=roster]').click();
      const closed = !roster.offsetWidth && !details.offsetWidth;
      classic.click();
      await waitForSave();
      const empty = panel && closed && roster.offsetWidth > 0 && details.offsetWidth > 0 &&
        !App.getTeam().length && !Timeline.getAllSteps().length && !writes.length && !renders;
      AppTeams.switchTeam('sample');
      await waitForSave();
      const container = document.getElementById('timeline-container');
      const step = container.querySelector('.tl-step[data-segment=loop][data-index="7"]');
      const classicRows = document.querySelectorAll('#skills-panel .skills-grid');
      // 椿现有 3 张专属招式卡追加在第一行（8 基础 + 3 专属），散华 / 守岸人保持 8 张基础卡
      const threeRows = classicRows.length === 3 && classicRows[0].children.length === 11 &&
        [classicRows[1], classicRows[2]].every(row => row.children.length === 8);
      const oldWidth = container.clientWidth;
      writes.length = 0;
      renders = 0;
      for (let i = 0; i < 4; i++) { studio.click(); classic.click(); }
      studio.click();
      const wider = container.clientWidth > oldWidth && studio.getAttribute('aria-pressed') === 'true';
      container.querySelector('.sum-warn').click();
      const warnings = document.getElementById('panel-warnings').offsetWidth > 0;
      page.querySelector('[data-editor-panel=details]').click();
      step.click();
      classic.click();
      studio.click();
      await waitForSave();
      const skillCard = document.querySelector('#skills-panel .c2-grid [data-c2-action=resonance]');
      const stable = wider && details.offsetWidth > 0 && details.textContent.includes('第 8 步') &&
        step.isConnected && threeRows && skillCard.offsetWidth > 0 && !writes.length && !renders &&
        Timeline.getStartupSteps().length === 4 && Timeline.getLoopSteps().length === 10;
      const layoutCheck = stable ? undefined : {
        wider, oldWidth, width: container.clientWidth, detailsWidth: details.offsetWidth,
        showsStep8: details.textContent.includes('第 8 步'), connected: step.isConnected,
        threeRows, skillWidth: skillCard.offsetWidth, writes: [...writes], renders,
        startup: Timeline.getStartupSteps().length, loop: Timeline.getLoopSteps().length
      };
      skillCard.click();
      await waitForSave();
      const saved = Storage.getDraft();
      const once = renders === 1 && writes.filter(key => key === 'wuthering_axis_draft_v1').length === 1 &&
        writes.filter(key => key === axesKey).length === 1 &&
        saved.teamId === 'sample' && saved.loopSteps.length === 11 && saved.loopSteps[8].action === 'resonance' &&
        saved.loopSteps[9].action === 'echo' && saved.loopSteps[10].action === 'ultimate' &&
        AppTeams.getStoredAxis('sample').loopSteps.length === 11;
      classic.click();
      const undo = Timeline.undo() && Timeline.getLoopSteps().length === 10;
      studio.click();
      const redo = Timeline.redo() && Timeline.getLoopSteps().length === 11;
      return { empty, warnings, stable, layoutCheck, once, undo, redo, writes, renders };
    } finally {
      proto.setItem = setItem;
      Timeline.render = render;
    }
  })()`);
  check('空队可以展开角色列表、收起并返回经典布局，全程不写草稿', result.empty, JSON.stringify(result));
  check('工作区点击警告数自动展开警告页', result.warnings);
  check('双段轴往返切换保留原节点和第 8 步详情，不重绘或写入轴', result.stable, JSON.stringify(result));
  check('点一次技能只在选区后插入、渲染和保存一次', result.once, JSON.stringify(result));
  check('两种布局共用撤销和重做历史', result.undo && result.redo);
  await reloadEditor(win);
  check('重开恢复工作区、原队伍的双段轴及循环次数', await win.webContents.executeJavaScript(`
    document.querySelector('.page-editor').dataset.layout === 'studio' &&
    AppTeams.getActiveTeamId() === 'sample' && Timeline.getStartupSteps().length === 4 &&
    Timeline.getLoopSteps().length === 11 && AppAxisIO.currentAxisData().loopCount === 2
  `));
  await checkStudio(win);
  await win.webContents.executeJavaScript("localStorage.setItem('wwaxis_editor_layout', 'unknown')");
  await reloadEditor(win);
  check('未知布局偏好回退经典布局，仍可读取已编辑的轴', await win.webContents.executeJavaScript(`
    document.querySelector('.page-editor').dataset.layout === 'classic' &&
    Timeline.getLoopSteps().length === 11
  `));
}

async function checkStudio(win) {
  console.log('\n统一编辑页');
  const run = script => win.webContents.executeJavaScript(script);
  await run("AppShell.showPage('editor'); AppAxisEditor.open()");
  await sleep(520);
  await run("document.querySelector('#modal-firstrun.on #firstrun-start')?.click()");
  for (const [width, height] of [[1180, 760], [820, 560]]) {
    // Windows 的边框和 DPI 取整可能改变实际内容大小，直接指定要验收的 CSS 视口。
    win.webContents.enableDeviceEmulation({
      screenPosition: 'desktop', screenSize: { width, height }, viewSize: { width, height },
      viewPosition: { x: 0, y: 0 }, deviceScaleFactor: 1, scale: 1
    });
    await waitFor(win, `innerWidth === ${width} && innerHeight === ${height}`, 2000);
    const layout = await run(`(() => {
      const find = selector => document.querySelector(selector);
      const controls = ['#studio-nav', '#team-bar-name', '#studio-undo', '#studio-redo', '#editor-guide',
        '#practice-start', '#btn-overlay', '#btn-overlay-edit', '#btn-export-menu', '#btn-save', '#btn-team-menu',
        '#ae-record', '#ae-target-length', '#ae-step-search', '#btn-add-note', '#btn-add-switch',
        '#win-min', '#win-max', '#win-close', '[data-editor-panel=details]', '[data-editor-panel=roster]',
        '[data-mode=lanes]', '[data-mode=flat]', '[data-mode=time]', '.seg-btn[data-segment=startup]', '.seg-btn[data-segment=loop]', '#status-save'];
      const clipped = controls.filter(selector => {
        const el = find(selector);
        const r = el.getBoundingClientRect();
        const hit = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
        return !r.width || r.x < 0 || r.y < 0 || r.right > innerWidth || r.bottom > innerHeight || !el.contains(hit);
      });
      const region = selector => getComputedStyle(find(selector)).webkitAppRegion;
      const room = find('.studio-history').getBoundingClientRect().left - find('#team-bar-name').getBoundingClientRect().right;
      const panel = find('#skills-panel');
      const cards = [...panel.querySelectorAll('.c2-grid .skill-card[data-c2-action]')];
      return {
        size: [innerWidth, innerHeight], clipped,
        drag: room > 40 && region('.topbar') === 'drag' && region('#studio-undo') === 'no-drag' &&
          region('#team-bar-name') === 'no-drag' && region('#btn-overlay') === 'no-drag',
        fit: panel.classList.contains('c2-bar') && cards.length === 9 &&
          cards.every(card => card.offsetWidth > 0 && card.offsetTop === cards[0].offsetTop) &&
          document.querySelectorAll('.lane-avatar').length === 3 &&
          panel.scrollHeight <= panel.clientHeight + 1 && find('#timeline-container').clientHeight >= 246,
        unified: !find('#axis-editor-overlay') && !find('#ae-zoom') &&
          !find('#nav-rail').offsetWidth && !find('#editor-roster').offsetWidth && !find('.inspector-help').offsetWidth
      };
    })()`);
    check(width + ' 宽度只显示一个编辑器，主操作均可点击',
      layout.size.join() === [width, height].join() && !layout.clipped.length && layout.unified, JSON.stringify(layout));
    check(width + ' 宽度保留顶栏拖动区域，控件不参与拖动', layout.drag, JSON.stringify(layout));
    if (width === 1180) check('默认尺寸显示三人分轨和单行九个动作（不含协奏），技能栏不溢出', layout.fit, JSON.stringify(layout));
  }
  const actions = await run(`(() => {
    const find = selector => document.querySelector(selector);
    find('#btn-export-menu').click();
    const files = ['#btn-save-team-axis', '#btn-lib', '#btn-import'].every(id => find(id).offsetWidth > 0);
    find('#btn-export-menu').click();
    find('#btn-team-menu').click();
    const team = find('#btn-team-list').offsetWidth > 0;
    find('#btn-team-menu').click();
    find('#skills-panel [data-c2-action=normal]').click();
    const normal = Timeline.getLoopSteps().at(-1).action === 'normal';
    find('#studio-undo').click();
    const undone = Timeline.getLoopSteps().length === 11 && !find('#studio-redo').disabled;
    find('#studio-redo').click();
    const redone = Timeline.getLoopSteps().length === 12;
    find('#studio-undo').click();
    const step = find('#timeline-container .tl-step');
    step.dispatchEvent(new MouseEvent('click', { bubbles: true, shiftKey: true }));
    const selected = find('#ae-selection-bar').offsetWidth > 0;
    find('#ae-sel-clear').click();
    step.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true }));
    const menu = !!find('.ae-step-menu.on');
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    return { files, team, normal, undone, redone, selected, menu };
  })()`);
  check('文件与队伍菜单保留轴库、导入、保存和切队', actions.files && actions.team);
  check('工作区普攻与撤销、重做按钮共用同一条轴', actions.normal && actions.undone && actions.redone);
  check('工作区可多选、取消选择和打开步骤右键菜单', actions.selected && actions.menu);
  const search = await run(`(() => {
    const input = document.getElementById('ae-step-search');
    const box = document.getElementById('timeline-container');
    const steps = Array.from({ length: 100 }, (_, i) => ({ type: 'note', text: 'test-' + i }));
    Timeline.setSegmentSteps('loop', steps);
    const virtual = !!box.querySelector('.lane-track.virtual');
    input.value = 'test-99';
    input.dispatchEvent(new Event('input'));
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
    const found = box.querySelector('.search-hit')?.dataset.index === '99' && box.scrollLeft > 0;
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    const restored = !input.value && !box.querySelector('.search-hit') && !!box.querySelector('.lane-track.virtual');
    Timeline.undo();
    return { virtual, found, restored, count: Timeline.getLoopSteps().length };
  })()`);
  check('搜索能定位虚拟轨道末步，清空后恢复窗口化渲染且不新增历史',
    search.virtual && search.found && search.restored && search.count === 11, JSON.stringify(search));
  const before = shownAxes.length;
  await run("document.getElementById('btn-overlay').click()");
  await waitFor(win, 'AppOverlay.getOverlayVisible()', 2500);
  check('悬浮跟练向桌面桥传递当前双段轴', shownAxes.length === before + 1 &&
    shownAxes.at(-1).startupSteps.length === 4 && shownAxes.at(-1).loopSteps.length === 11);
  win.webContents.disableDeviceEmulation();
}

async function reloadEditor(win) {
  const loaded = new Promise(resolve => win.webContents.once('did-finish-load', resolve));
  win.webContents.reload();
  await loaded;
  const ready = await waitFor(win, `!!document.querySelector('.char-item') &&
    AppPacks.state().loaded === ${packList.length}`, 5000);
  if (ready !== true) throw new Error('重新加载后编辑器未就绪');
}

async function checkTeamRecovery(win) {
  console.log('\n队伍导入与切队重启');
  const result = await win.webContents.executeJavaScript(`(async () => {
    const members = ['yinlin', 'changli', 'jiyan'];
    const teams = ['A', 'B'].map(id => ({ id, name: id, members }));
    const axes = {
      A: { loopSteps: [{ type: 'note', text: 'A' }] },
      B: { loop: false, loopCount: 2, loopSteps: [{ type: 'note', text: 'B' }] }
    };
    const key = 'wuthering_axis_teams_v1';
    const axesKey = 'wuthering_axis_team_axes_v1';
    localStorage.setItem(key, JSON.stringify({ teams, activeId: null }));
    localStorage.setItem(axesKey, JSON.stringify(axes));
    const same = () => JSON.stringify(axes) === localStorage.getItem(axesKey);
    const file = TeamFile.parse(TeamFile.serialize(TeamFile.create(AppTeams.exportData().teams)));
    const first = AppTeams.importData(file.teams, 'merge');
    const fileOK = same() && first.replaced === 0;
    const backup = SettingsBackup.create(AppTeams.exportData());
    await AppBackup.applyData(SettingsBackup.parse(SettingsBackup.serialize(backup)).data);
    const backupOK = same();
    const different = [{ name: 'A', members: members.slice().reverse() }];
    const conflict = AppTeams.importData(different, 'merge');
    const kept = AppTeams.exportData().teams;
    const copyOK = same() && conflict.warnings.length === 1 && kept.length === 3 &&
      kept.some(t => t.id === 'A' && t.name !== 'A' && t.members[0] === 'yinlin') &&
      kept.some(t => t.id !== 'A' && t.name === 'A' && t.members[0] === 'jiyan');
    const full = teams.concat(Array.from({ length: 28 }, (_, n) =>
      ({ id: 't' + n, name: 'N' + n, members })));
    localStorage.setItem(key, JSON.stringify({ teams: full, activeId: null }));
    const skipped = AppTeams.importData(different, 'merge');
    const limitOK = same() && skipped.warnings.length === 1 && skipped.replaced === 0 &&
      AppTeams.exportData().teams[0].members[0] === 'yinlin';
    localStorage.setItem(key, JSON.stringify({ teams, activeId: null }));
    AppTeams.switchTeam('A');
    const original = Storage.saveDraft;
    Storage.saveDraft = () => false;
    let blocked;
    try {
      blocked = !AppTeams.switchTeam('B') && AppTeams.getActiveTeamId() === 'A' &&
        JSON.parse(localStorage.getItem(key)).activeId === 'A' && Timeline.getLoopSteps()[0].text === 'A';
    } finally { Storage.saveDraft = original; }
    AppTeams.switchTeam('B');
    const draft = Storage.getDraft();
    Timeline.appendStep({ type: 'note', text: 'last' });
    return { fileOK, backupOK, copyOK, limitOK, blocked, draft };
  })()`);
  check('原样导入 .wwteam 保留两队的轴', result.fileOK);
  check('原样恢复设置备份保留两队的轴', result.backupOK);
  check('槽位变化保留原队伍及原轴', result.copyOK);
  check('队伍满额时跳过冲突并提示', result.limitOK);
  check('目标草稿写入失败不切队', result.blocked);
  check('切队同步提交目标队伍草稿', result.draft.teamId === 'B' && result.draft.loopSteps[0].text === 'B');
  await reloadEditor(win);
  const after = await win.webContents.executeJavaScript(`({
    id: AppTeams.getActiveTeamId(), last: Timeline.getLoopSteps().at(-1)?.text,
    loop: AppAxisIO.currentAxisData().loop, count: AppAxisIO.currentAxisData().loopCount
  })`);
  check('立即重载保留末次修改和关闭循环设置',
    after.id === 'B' && after.last === 'last' && after.loop === false && after.count === 2, JSON.stringify(after));
  // 强制模拟在两次写入之间中断，旧草稿仍属于成员完全相同的 A。
  await win.webContents.executeJavaScript(`Storage.saveDraft({
    ...AppTeams.getStoredAxis('A'), team: App.getTeam(), teamId: 'A'
  })`);
  await reloadEditor(win);
  await sleep(420);
  const restored = await win.webContents.executeJavaScript(`[
    AppTeams.getActiveTeamId(), Timeline.getLoopSteps()[0].text,
    AppTeams.getStoredAxis('A').loopSteps[0].text, AppTeams.getStoredAxis('B').loopSteps[0].text
  ]`);
  check('同成员不同队伍的过期草稿不会覆盖目标队', restored.join() === 'B,B,A,B', JSON.stringify(restored));
}

async function checkAxisOutputs(win) {
  console.log('\nv4 跨入口验证');
  const before = fs.readdirSync(axisDir);
  const pushed = overlayAxisCalls.length;
  const expected = await win.webContents.executeJavaScript(`(async () => {
    const axis = AxisFile.parse(JSON.stringify({
      format: 'wwaxis', version: 4, name: '播放测试', team: ['yinlin', 'changli', 'jiyan'],
      loop: true, loopCount: 2, variables: { ready: false },
      conditions: [{ name: 'ok', var: 'ready', op: 'truthy' }],
      startupSteps: [], loopSteps: [
        { type: 'skill', charId: 'yinlin', action: 'normal', duration: 0.05, condition: 'ok' },
        { type: 'skill', charId: 'changli', action: 'echo', duration: 0.05 }
      ]
    })).axis;
    AppOverlay.setOverlayVisible(true);
    AppAxisIO.loadAxisIntoEditor(axis);
    await AppOverlay.pushAxisToOverlay(null);
    Timeline.setActive('startup');
    await AppFiles.addCurrent();
    AppOverlay.setOverlayVisible(false);
    return AppAxisIO.currentAxisData();
  })()`);
  const matches = axis => axis && axis.loopCount === 2 && axis.loop === true &&
    axis.variables.ready === false && axis.conditions[0]?.name === 'ok' && axis.loopSteps[0]?.condition === 'ok';
  check('标准导出和打开悬浮窗保留条件、变量和轮数', matches(expected) && matches(shownAxes.at(-1)));
  check('实时推送使用新轴元数据，切换编辑段不重载播放',
    overlayAxisCalls.length === pushed + 1 && matches(overlayAxisCalls.at(-1)));
  const added = fs.readdirSync(axisDir).find(f => !before.includes(f) && f.endsWith('.wwaxis'));
  check('文件管理添加当前轴保留 v4 条件和轮数',
    !!added && matches(JSON.parse(fs.readFileSync(path.join(axisDir, added), 'utf8'))));
  const { AxisRuntime } = require('../../desktop/axis-runtime');
  const runtime = new AxisRuntime({ countdownMs: 0, mode: 'timed' });
  let skipped = 0;
  runtime.on('progress', p => { if (p.skipped) skipped += 1; });
  runtime.load(shownAxes.at(-1));
  runtime.start();
  for (let i = 0; i < 40 && runtime.state !== 'finished'; i++) await sleep(50);
  check('悬浮窗收到的轴按条件跳过并在两轮后结束',
    runtime.state === 'finished' && runtime.loopDone === 2 && skipped === 2,
    JSON.stringify({ state: runtime.state, count: runtime.loopDone, skipped }));
  runtime.dispose();

  const fileCount = fs.readdirSync(axisDir).length;
  const oldDraft = await win.webContents.executeJavaScript(`(async () => {
    const steps = Array.from({ length: 201 }, (_, i) => ({ type: 'note', text: String(i) }));
    Timeline.load({ startupSteps: [], loopSteps: steps });
    await AppFiles.addCurrent();
    return !AppAxisIO.currentAxisData() && Timeline.getLoopSteps().at(-1).text === '200';
  })()`);
  check('旧超长草稿仍可编辑且不会保存截断版', oldDraft && fs.readdirSync(axisDir).length === fileCount);
}

async function checkPackRecovery(win) {
  await sleep(420);
  await win.webContents.executeJavaScript(`Storage.saveDraft({
    team: ['yinlin', 'custom-test', 'jiyan'], teamId: null, startupSteps: [],
    loopSteps: [{ type: 'skill', charId: 'custom-test', action: 'echo' }]
  })`);
  const pack = {
    fileName: 'test.json', source: 'user',
    data: { format: 'wwcharacters', version: 1, pack: 'test', characters: [
      { id: 'custom-test', name: '自定义测试', rarity: 5, element: 'aero', weapon: 'sword', role: 'output' }
    ] }
  };
  packList = [pack];
  await reloadEditor(win);
  const customVisible = `App.getTeam()[1] === 'custom-test' &&
    document.querySelector('.team-slot[data-slot="1"]')?.textContent.includes('自定义测试')`;
  check('延迟 400ms 加载角色包后再恢复草稿', await win.webContents.executeJavaScript(customVisible));
  packList = [];
  await reloadEditor(win);
  await win.webContents.executeJavaScript("Timeline.appendStep({ type: 'note', text: 'test' })");
  await sleep(420);
  check('暂时缺包时再次保存仍保留成员 ID 和步骤', await win.webContents.executeJavaScript(`
    !getChar('custom-test') && Storage.getDraft().team[1] === 'custom-test' &&
    Storage.getDraft().loopSteps[0].charId === 'custom-test'
  `));
  packList = [pack];
  await win.webContents.executeJavaScript('AppPacks.reload(false)');
  check('补回角色包后原槽位即时恢复', await win.webContents.executeJavaScript(customVisible));
}

const watchdog = setTimeout(() => {
  console.error('\n✗ 测试超时（120s）');
  app.exit(1);
}, 120000);

app.whenReady()
  .then(main)
  .catch(err => {
    fail += 1;
    console.error('  \u2717 测试异常: ' + (err && err.stack ? err.stack : err));
  })
  .then(() => {
    clearTimeout(watchdog);
    console.log('\n' + '-'.repeat(56));
    console.log(`主窗口集成测试: ${pass + fail} 项 · 通过 ${pass} · 失败 ${fail}`);
    console.log('临时目录: ' + TMP);
    console.log('-'.repeat(56));
    app.exit(fail ? 1 : 0);
  });
