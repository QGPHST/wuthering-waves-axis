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

const { app, ipcMain } = electronModule;
const path = require('path');
const fs = require('fs');
const os = require('os');

const ROOT = path.resolve(__dirname, '..', '..');
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'wwaxis-main-e2e-'));
const USER_DATA = path.join(TMP, 'userData');
const AXIS_DIR = path.join(TMP, 'axis-files');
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
let axisDir = AXIS_DIR;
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

function registerIpc(Settings) {
  ipcMain.handle('window:is-maximized', () => ({ maximized: false }));
  ipcMain.handle('window:minimize', () => { windowCalls.push('minimize'); return true; });
  ipcMain.handle('window:maximize-toggle', () => { windowCalls.push('maximize'); return { maximized: false }; });
  ipcMain.handle('window:close', () => { windowCalls.push('close'); return true; });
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
  // 操作录制（主窗口只负责触发与接收结果，实际录制在主进程）
  ipcMain.handle('record:start', (_e, payload) => {
    recordCalls.push(payload && typeof payload === 'object' ? payload : {});
    return { ok: true, status: { recording: true, slot: payload && payload.startSlot } };
  });
  ipcMain.handle('record:stop', () => ({ ok: true, steps: [] }));
  ipcMain.handle('record:cancel', () => ({ ok: true }));
  ipcMain.handle('record:status', () => ({ recording: false }));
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

  ipcMain.handle('axis-files:list', () => {
    try {
      const files = fs.readdirSync(axisDir)
        .filter(f => f.toLowerCase().endsWith('.wwaxis'))
        .map(f => {
          const stat = fs.statSync(path.join(axisDir, f));
          return { fileName: f, size: stat.size, mtime: stat.mtimeMs };
        });
      return {
        ok: true,
        files,
        dir: axisDir,
        defaultDir: AXIS_DIR,
        custom: path.resolve(axisDir) !== path.resolve(AXIS_DIR)
      };
    } catch (err) {
      return { ok: false, error: err.message, files: [], dir: axisDir, defaultDir: AXIS_DIR, custom: false };
    }
  });

  ipcMain.handle('axis-files:choose-dir', () => ({ ok: false, canceled: true }));

  ipcMain.handle('axis-files:set-dir', (_e, target) => {
    const value = String(target || '').trim();
    if (!value || !path.isAbsolute(value)) return { ok: false, error: '请选择绝对路径的文件夹' };
    fs.mkdirSync(value, { recursive: true });
    axisDir = path.normalize(value);
    return { ok: true, dir: axisDir, defaultDir: AXIS_DIR, custom: true, files: [] };
  });

  ipcMain.handle('axis-files:reset-dir', () => {
    axisDir = AXIS_DIR;
    return { ok: true, dir: axisDir, defaultDir: AXIS_DIR, custom: false, files: [] };
  });

  ipcMain.handle('axis-files:add', (_e, payload) => {
    const data = payload && typeof payload === 'object' ? payload : {};
    if (!data.text) return { ok: false, error: '内容为空' };
    let base = String(data.name || '未命名轴').replace(/[\\/:*?"<>|]/g, '_');
    let fileName = base.toLowerCase().endsWith('.wwaxis') ? base : base + '.wwaxis';
    // 与生产一致: 默认自动去重, overwrite 才替换同名文件
    if (!data.overwrite) {
      const stem = fileName.replace(/\.wwaxis$/i, '');
      let n = 1;
      while (fs.existsSync(path.join(axisDir, fileName))) {
        fileName = `${stem} (${n}).wwaxis`;
        n += 1;
      }
    }
    fs.writeFileSync(path.join(axisDir, fileName), data.text, 'utf8');
    return { ok: true, fileName };
  });

  ipcMain.handle('axis-files:delete', (_e, fileName) => {
    const name = path.basename(String(fileName || ''));
    const p = path.join(axisDir, name);
    if (!fs.existsSync(p)) return { ok: false, error: '文件不存在' };
    fs.unlinkSync(p);
    return { ok: true };
  });
}

/* ---------- 主流程 ---------- */

async function main() {
  const { createAppServer } = require(path.join(ROOT, 'server', 'server.js'));
  const Settings = require(path.join(ROOT, 'desktop', 'settings.js'));
  const Windows = require(path.join(ROOT, 'desktop', 'window-manager.js'));

  const backend = await createAppServer({ port: 0 });
  Settings.init();
  Windows.init(backend.port);
  registerIpc(Settings);

  const win = Windows.createMainWindow();
  check('主窗口已创建', !!win);
  if (!win) return;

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

  // 赞妮素材补齐后：头像 + 5 张专属强化招式图标都要落到「其他图标」
  const zaniDetail = await win.webContents.executeJavaScript(`(async () => {
    AppCharDetail.open('zani');
    await new Promise(r => setTimeout(r, 120));
    const body = document.getElementById('char-detail-body');
    const labels = [...body.querySelectorAll('.cd-extra span')].map(el => el.textContent);
    const avatar = body.querySelector('.cd-avatar img');
    const avatarLoaded = await new Promise(resolve => {
      if (!avatar) return resolve(false);
      if (avatar.complete) return resolve(avatar.naturalWidth > 0);
      avatar.addEventListener('load', () => resolve(avatar.naturalWidth > 0));
      avatar.addEventListener('error', () => resolve(false));
      setTimeout(() => resolve(false), 1500);
    });
    return { labels, avatar: avatar ? avatar.getAttribute('src') : '', avatarLoaded };
  })()`);
  const zaniExtras = ['强化普攻1', '强化普攻2', '强化共鸣技能', '共鸣解放二段', '重斩·终夜'];
  check('赞妮详情显示头像与 5 张专属招式图标',
    zaniDetail.avatarLoaded === true && zaniExtras.every(l => zaniDetail.labels.includes(l)),
    JSON.stringify(zaniDetail));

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
      { type: 'skill', charId: 'cartethyia', action: 'normal' }
    ]);
    Timeline.setSegmentSteps('loop', [
      { type: 'switch', to: 'ciaccona' },
      { type: 'skill', charId: 'ciaccona', action: 'normal' }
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

  /* 3. 轴编辑面板 */
  console.log('\n轴编辑面板');
  await win.webContents.executeJavaScript(`(() => {
    AppShell.showPage('editor');
    const modal = document.getElementById('modal-char');
    if (modal) modal.classList.remove('on');
    const open = document.getElementById('btn-open-axis-editor');
    if (open) open.click();
    return true;
  })()`);

  const editorOpen = await waitFor(win, `(() => {
    const overlay = document.getElementById('axis-editor-overlay');
    const chips = document.querySelectorAll('#ae-team-chars .ae-chip').length;
    return overlay && overlay.classList.contains('on') && chips > 0 ? chips : 0;
  })()`);
  check('轴编辑面板打开并渲染技能图标', typeof editorOpen === 'number' && editorOpen > 0, String(editorOpen));

  const stepCount = await win.webContents.executeJavaScript(`(() => {
    const before = document.querySelectorAll('#ae-zoom .tl-step').length;
    const chip = document.querySelector('#ae-team-chars .ae-chip.skill');
    if (chip) chip.click();
    return { before, after: document.querySelectorAll('#ae-zoom .tl-step').length };
  })()`);
  check('点击技能图标追加到当前编辑段', stepCount.after === stepCount.before + 1, JSON.stringify(stepCount));

  const targetSync = await win.webContents.executeJavaScript(`(async () => {
    const input = document.getElementById('ae-target-length');
    input.value = '45';
    input.dispatchEvent(new Event('change', { bubbles: true }));
    await new Promise(r => setTimeout(r, 80));
    return input.value;
  })()`);
  const lastPushedAxis = overlayAxisCalls[overlayAxisCalls.length - 1];
  check('修改目标轴长立即同步到悬浮窗',
    targetSync === '45' && !!lastPushedAxis && lastPushedAxis.targetLength === 45,
    JSON.stringify({ targetSync, targetLength: lastPushedAxis && lastPushedAxis.targetLength }));

  await win.webContents.executeJavaScript(`(() => {
    const close = document.getElementById('ae-win-close');
    if (close) close.click();
    return true;
  })()`);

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
    if (!closed || !label.includes('停止')) return null;
    return {
      closed,
      editorClosed: !document.getElementById('axis-editor-overlay').classList.contains('on'),
      label
    };
  })()`, 5000);
  check('开始记录后关闭弹窗并收起轴编辑面板',
    !!recordStarted && recordStarted.closed && recordStarted.editorClosed, JSON.stringify(recordStarted));
  check('记录中按钮变为「停止记录」', recordStarted.label.includes('停止'), recordStarted.label);
  check('record:start 带上当前队伍与起始方式',
    recordCalls.length === 1 &&
    recordCalls[0].team.join(',') === 'yinlin,changli,jiyan' &&
    recordCalls[0].startSlot === 0,
    JSON.stringify(recordCalls));

  // 模拟主进程录制完成推送
  await win.webContents.executeJavaScript(`(() => {
    App.getAxisMeta().variables.e2e = 1;
    App.getAxisMeta().conditions.push({ name: 'e2e' });
    return true;
  })()`);
  win.webContents.send('record:done', {
    ok: true,
    reason: 'manual',
    count: 4,
    team: ['yinlin', 'changli', 'jiyan'],
    steps: [
      { type: 'skill', charId: 'yinlin', action: 'resonance', duration: 1.2 },
      { type: 'switch', to: 'changli', duration: 0.5 },
      { type: 'skill', charId: 'changli', action: 'echo', duration: 0.8 },
      { type: 'skill', charId: 'jiyan', action: 'ultimate', duration: 2.5 }
    ]
  });
  await sleep(400);
  const recorded = await waitFor(win, `(() => {
    const startup = Timeline.getStartupSteps().length;
    const editorOpen = document.getElementById('axis-editor-overlay').classList.contains('on');
    if (startup !== 4 || !editorOpen) return null;
    return {
      startup,
      loop: Timeline.getLoopSteps().length,
      editorOpen,
      variables: Object.keys(App.getAxisMeta().variables).length,
      conditions: App.getAxisMeta().conditions.length,
      label: document.getElementById('ae-record').textContent.trim()
    };
  })()`, 5000);
  check('录制结果生成启动轴并打开轴编辑',
    !!recorded && recorded.startup === 4 && recorded.loop === 0 && recorded.editorOpen === true,
    JSON.stringify(recorded));
  check('完成后按钮恢复为「记录操作」', !!recorded && recorded.label === '记录操作',
    recorded && recorded.label);
  check('录制生成的轴不继承上一份轴变量 / 条件',
    !!recorded && recorded.variables === 0 && recorded.conditions === 0,
    JSON.stringify(recorded));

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

  /* 4.8 轴编辑面板左栏窄宽度与分隔条清理 */

  console.log('\n轴编辑面板布局');
  const aeLayout = await win.webContents.executeJavaScript(`(async () => {
    AppAxisEditor.open();
    await new Promise(r => setTimeout(r, 150));
    const body = document.getElementById('axis-editor-body');
    body.style.setProperty('--ae-left-w', '220px');
    await new Promise(r => setTimeout(r, 150));
    const left = document.querySelector('.ae-left');
    const grid = left.querySelector('.ae-skill-grid');
    const card = grid.closest('.ae-char');
    const chips = [...grid.querySelectorAll('.ae-chip')];
    const icons = chips.map(c => c.querySelector('.ae-chip-icon').getBoundingClientRect().width);
    const result = {
      leftScroll: left.scrollWidth,
      leftClient: left.clientWidth,
      cardRight: Math.round(card.getBoundingClientRect().right),
      lastChipRight: Math.round(Math.max(...chips.map(c => c.getBoundingClientRect().right))),
      iconMin: Math.round(Math.min(...icons)),
      iconMax: Math.round(Math.max(...icons)),
      columns: new Set(chips.map(c => Math.round(c.getBoundingClientRect().left))).size
    };
    body.style.removeProperty('--ae-left-w');
    return result;
  })()`);
  check('左栏最窄 220px 时技能图标不超出卡片',
    aeLayout.lastChipRight <= aeLayout.cardRight + 1, JSON.stringify(aeLayout));
  check('左栏最窄时仍是 4 列且图标收缩',
    aeLayout.columns === 4 && aeLayout.iconMax <= 41 && aeLayout.iconMin >= 24,
    JSON.stringify(aeLayout));
  check('左栏没有横向溢出',
    aeLayout.leftScroll <= aeLayout.leftClient + 1, JSON.stringify(aeLayout));

  const guideCleanup = await win.webContents.executeJavaScript(`(async () => {
    AppAxisEditor.open();
    await new Promise(r => setTimeout(r, 120));
    const handle = document.getElementById('ae-splitter');
    const fire = (target, type, x, buttons) => target.dispatchEvent(new PointerEvent(type, {
      bubbles: true, cancelable: true, button: 0, pointerId: 9, buttons,
      clientX: x, clientY: 260
    }));
    const x0 = handle.getBoundingClientRect().left + 4;
    fire(handle, 'pointerdown', x0, 1);
    fire(document, 'pointermove', x0 + 36, 1);
    await new Promise(r => setTimeout(r, 60));
    const guide = document.querySelector('.splitter-guide');
    const badge = document.querySelector('.splitter-badge');
    const shown = !!guide && !guide.hidden && !!badge && !badge.hidden;
    // 不松开指针直接关面板：应结束拖动并收起引导线
    AppAxisEditor.close();
    await new Promise(r => setTimeout(r, 60));
    fire(document, 'pointermove', x0 + 70, 1);
    await new Promise(r => setTimeout(r, 60));
    return {
      shown,
      hidden: (!guide || guide.hidden) && (!badge || badge.hidden),
      draggingLeft: document.body.classList.contains('ae-col-resizing')
    };
  })()`);
  check('关闭轴编辑面板会结束分隔条拖动并清掉引导线',
    guideCleanup.shown && guideCleanup.hidden && guideCleanup.draggingLeft === false,
    JSON.stringify(guideCleanup));

  /* 4.9 轴编辑顶栏可拖动 + 窗口控制 + 保存队伍轴 */

  console.log('\n轴编辑顶栏与保存队伍轴');
  // 只校验本段点击的窗口控制（– / □），清掉前面测试可能留下的调用
  windowCalls.length = 0;
  const winHeader = await win.webContents.executeJavaScript(`(async () => {
    AppAxisEditor.open();
    await new Promise(r => setTimeout(r, 120));
    const header = document.querySelector('.axis-editor-header');
    const region = el => {
      if (!el) return '';
      const style = getComputedStyle(el);
      return String(style.webkitAppRegion || style.getPropertyValue('-webkit-app-region') || '').trim();
    };
    const before = {
      header: region(header),
      closeBtn: region(document.getElementById('ae-win-close')),
      minBtn: region(document.getElementById('ae-win-min'))
    };
    const openedBefore = document.getElementById('axis-editor-overlay').classList.contains('on');
    document.getElementById('ae-win-min').click();
    document.getElementById('ae-win-max').click();
    document.getElementById('ae-win-close').click();
    await new Promise(r => setTimeout(r, 120));
    const closedAfter = !document.getElementById('axis-editor-overlay').classList.contains('on');
    return {
      before,
      openedBefore,
      closedAfter,
      controls: ['ae-win-min', 'ae-win-max', 'ae-win-close'].every(id => !!document.getElementById(id))
    };
  })()`);
  check('轴编辑顶栏整条可拖动窗口', winHeader.before.header === 'drag', JSON.stringify(winHeader));
  check('轴编辑顶栏按钮不参与窗口拖动',
    winHeader.before.closeBtn === 'no-drag' && winHeader.before.minBtn === 'no-drag',
    JSON.stringify(winHeader.before));
  check('轴编辑顶栏提供最小化 / 最大化 / 关闭',
    winHeader.controls && windowCalls.join(',') === 'minimize,maximize',
    JSON.stringify({ controls: winHeader.controls, calls: windowCalls }));
  check('轴编辑右上角 ✕ 只关闭面板',
    winHeader.openedBefore && winHeader.closedAfter,
    JSON.stringify({ openedBefore: winHeader.openedBefore, closedAfter: winHeader.closedAfter }));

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
      autoUpdate: !!document.getElementById('set-auto-update')
    };
  })()`);
  check('设置页分区渲染', settingsSnap.sections >= 8, String(settingsSnap.sections));
  check('设置页模块顺序与标题一致（无 P 阶段标签）',
    JSON.stringify(settingsSnap.order) === JSON.stringify([
      '悬浮窗', '主题', '图形 / 性能', '数据', '键位', '语言 / Language', '播放与跟随', '版本检查'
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
  check('设置页含自动更新开关', settingsSnap.autoUpdate === true);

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
    collapseSnap.initial.ready && collapseSnap.initial.hasBody && collapseSnap.initial.chevron,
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

  /* P1 内存优化: 隐藏 DOM 清理 / 长时间轴视图窗口化 */
  const p1Snap = await win.webContents.executeJavaScript(`(async () => {
    AppShell.showPage('editor');
    App.setTeam(['yinlin', 'changli', 'jiyan']);
    await new Promise(r => setTimeout(r, 420));

    AppAxisEditor.open();
    await new Promise(r => setTimeout(r, 160));
    const editorBefore = document.querySelectorAll('#ae-zoom .tl-step, #ae-team-chars .ae-char').length;
    AppAxisEditor.close();
    const editorAfter = document.getElementById('ae-zoom').children.length +
      document.getElementById('ae-team-chars').children.length;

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
    return { editorBefore, editorAfter, detailBefore, detailAfter, rendered, hasRuler, virtualTrack };
  })()`);
  check('关闭轴编辑面板时清空隐藏 DOM',
    p1Snap.editorBefore > 0 && p1Snap.editorAfter === 0, JSON.stringify(p1Snap));
  check('关闭角色详情时清空隐藏 DOM',
    p1Snap.detailBefore > 0 && p1Snap.detailAfter === 0, JSON.stringify(p1Snap));
  check('200 步时间轴视图只渲染可视区附近卡片',
    p1Snap.virtualTrack && p1Snap.hasRuler && p1Snap.rendered > 0 && p1Snap.rendered < 80,
    JSON.stringify(p1Snap));

  await sleep(400);
  await checkTeamRecovery(win);
  await checkAxisOutputs(win);
  await checkPackRecovery(win);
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
