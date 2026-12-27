/* ============================================================
 * Electron 集成测试 · 1.1.0 C1 角色选择抽屉
 *
 * 覆盖: 抽屉打开 / 搜索 / 筛选 / 详情 / 空槽选人 / 更换 / 取消更换 /
 *       槽位交换 / 队伍列表切队并立即重载保留队伍与轴 / 经典布局回退
 *
 * 运行: electron tests/e2e/character-drawer.test.js
 * 说明: 使用临时 userData，不污染真实配置；不读取 examples/ 下的个人样例。
 * ============================================================ */

'use strict';

const electronModule = require('electron');
if (typeof electronModule === 'string' || !electronModule.app) {
  console.error('✗ 这个测试必须在 Electron 主进程里跑');
  process.exit(1);
}

const { app, BrowserWindow } = electronModule;
const path = require('path');
const fs = require('fs');
const os = require('os');
const withPageFocus = require('./with-page-focus');

const ROOT = path.resolve(__dirname, '..', '..');
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'wwaxis-c1-e2e-'));
app.commandLine.appendSwitch('force-device-scale-factor', '1');
app.setPath('userData', path.join(TMP, 'userData'));

let pass = 0;
let fail = 0;
const pageErrors = [];

function check(name, cond, detail) {
  if (cond) {
    pass += 1;
    console.log('  \u2713 ' + name);
  } else {
    fail += 1;
    console.log('  \u2717 ' + name + (detail ? ' \u2192 ' + detail : ''));
  }
}

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

async function waitFor(win, script, timeout = 10000) {
  const started = Date.now();
  let last = null;
  while (Date.now() - started < timeout) {
    try {
      last = await win.webContents.executeJavaScript(script);
      if (last) return last;
    } catch (err) {
      last = err.message;
    }
    await sleep(100);
  }
  return last;
}

async function ready(win) {
  return waitFor(win, `(() => {
    if (typeof AppCharacterDrawer === 'undefined') return false;
    if (!document.getElementById('btn-open-character-drawer')) return false;
    if (document.querySelectorAll('#team-slots .team-slot').length !== 3) return false;
    return document.querySelectorAll('.char-item').length > 0;
  })()`, 12000);
}

async function reload(win) {
  const loaded = new Promise(resolve => win.webContents.once('did-finish-load', resolve));
  win.webContents.reload();
  await loaded;
  return ready(win);
}

async function main() {
  const win = new BrowserWindow({
    width: 1180,
    height: 760,
    useContentSize: true,
    frame: false,
    show: true,
    backgroundColor: '#f4f6fa',
    // 窗口被遮挡时仍需运行入场动画和负责聚焦的 requestAnimationFrame。
    webPreferences: { contextIsolation: true, sandbox: true, spellcheck: false, backgroundThrottling: false }
  });
  win.webContents.on('console-message', (event) => {
    const level = event && event.level;
    const message = event && event.message ? event.message : String(event);
    if ((level === 'error' || level === 3) && !/frame-ancestors/.test(message)) {
      pageErrors.push(message);
    }
  });
  await win.loadFile(path.join(ROOT, 'index.html'));
  if (await ready(win) !== true) throw new Error('初始页面未就绪');

  // 准备通用样例：1 椿 / 2 散华 / 3 守岸人 + 双段轴（不使用个人样例文件）
  await win.webContents.executeJavaScript(`(() => {
    const members = ['camellya', 'sanhua', 'shorekeeper'];
    const axis = {
      loop: true, loopCount: 2, variables: {}, conditions: [],
      startupSteps: ['normal', 'resonance', 'echo', 'ultimate']
        .map(action => ({ type: 'skill', charId: 'shorekeeper', action })),
      loopSteps: [
        { type: 'switch', to: 'shorekeeper' },
        { type: 'skill', charId: 'shorekeeper', action: 'resonance' },
        { type: 'skill', charId: 'shorekeeper', action: 'ultimate' },
        { type: 'switch', to: 'sanhua' },
        { type: 'skill', charId: 'sanhua', action: 'resonance' },
        { type: 'skill', charId: 'sanhua', action: 'ultimate' },
        { type: 'switch', to: 'camellya' },
        { type: 'skill', charId: 'camellya', action: 'resonance' },
        { type: 'skill', charId: 'camellya', action: 'echo' },
        { type: 'skill', charId: 'camellya', action: 'ultimate' }
      ]
    };
    localStorage.clear();
    localStorage.setItem('wwaxis_editor_layout', 'studio');
    localStorage.setItem('wwaxis-first-run-v1', '1');
    localStorage.setItem('wuthering_axis_teams_v1', JSON.stringify({
      activeId: 'sample',
      teams: [
        { id: 'sample', name: '椿散守', members },
        { id: 'teamB', name: '今汐队', members: ['jinhsi', 'yinlin', 'verina'] }
      ]
    }));
    localStorage.setItem('wuthering_axis_team_axes_v1', JSON.stringify({
      sample: axis,
      teamB: { loop: false, loopCount: 2, startupSteps: [], loopSteps: [{ type: 'note', text: 'B' }] }
    }));
  })()`);
  if (await reload(win) !== true) throw new Error('样例数据重载后未就绪');

  const meta = await win.webContents.executeJavaScript(`(() => {
    const trigger = document.getElementById('btn-open-character-drawer');
    const editor = document.querySelector('.page-editor');
    return {
      layout: editor.dataset.layout,
      rosterSize: CHARACTERS.length,
      trigger: !!trigger && trigger.offsetWidth > 0,
      triggerText: trigger ? trigger.textContent.trim() : '',
      team: App.getTeam(),
      startup: Timeline.getStartupSteps().length,
      loop: Timeline.getLoopSteps().length
    };
  })()`);
  check('工作区默认布局与通用样例恢复',
    meta.layout === 'studio' && meta.trigger && meta.team.join() === 'camellya,sanhua,shorekeeper' &&
    meta.startup === 4 && meta.loop === 10, JSON.stringify(meta));
  check('队伍栏注入「编队」入口', meta.triggerText === '编队', meta.triggerText);
  check('重复挂载不会增加编队入口或角色抽屉', await win.webContents.executeJavaScript(`
    AppCharacterDrawer.mount() && document.querySelectorAll('#team-bar #btn-open-character-drawer').length === 1 &&
    document.querySelectorAll('#character-drawer-root').length === 1
  `));

  // 重载完成时首帧可能尚未绘制。与编辑器键盘测试一样模拟页面在前台，
  // 由产品代码执行入场动画和搜索框聚焦，不在测试中手动指定焦点。
  await withPageFocus(win, async () => {
    await win.webContents.executeJavaScript('new Promise(resolve => requestAnimationFrame(() => resolve(true)))');
    await win.webContents.executeJavaScript("document.getElementById('btn-open-character-drawer').click()");
    await waitFor(win, `(() => {
      const drawer = document.getElementById('character-drawer');
      if (!drawer || !drawer.closest('.cd-root').classList.contains('on')) return false;
      const r = drawer.getBoundingClientRect();
      return r.width > 300 && r.height > 300 && r.left >= 0 && r.right <= innerWidth + 1 &&
        r.bottom <= innerHeight + 1 && document.activeElement?.id === 'cd-search-input';
    })()`, 3000);
  });
  const opened = await win.webContents.executeJavaScript(`(() => {
    const root = document.querySelector('.cd-root.on');
    const drawer = document.getElementById('character-drawer');
    const r = drawer.getBoundingClientRect();
    return {
      open: AppCharacterDrawer.isOpen(),
      root: !!root,
      dialog: drawer.getAttribute('role') === 'dialog' && drawer.getAttribute('aria-modal') === 'true',
      inside: r.width > 300 && r.height > 300 && r.left >= 0 && r.right <= innerWidth + 1 && r.bottom <= innerHeight + 1,
      bounds: [r.left, r.top, r.right, r.bottom, innerWidth, innerHeight],
      slots: document.querySelectorAll('#cd-slots .cd-slot').length,
      filled: document.querySelectorAll('#cd-slots .cd-slot.filled').length,
      chars: document.querySelectorAll('.cd-char-item').length,
      footer: ['cd-recommend', 'cd-team-list', 'cd-team-manager', 'cd-done']
        .every(id => !!document.getElementById(id) && document.getElementById(id).offsetWidth > 0),
      focused: document.activeElement && document.activeElement.id
    };
  })()`);
  check('「编队」入口打开角色抽屉',
    opened.open && opened.root && opened.dialog && opened.inside && opened.slots === 3 &&
    opened.filled === 3 && meta.rosterSize > 0 && opened.chars === meta.rosterSize && opened.footer, JSON.stringify(opened));
  check('打开后焦点进入搜索框', opened.focused === 'cd-search-input', opened.focused);

  const shotDir = process.env.C1_SCREENSHOT_DIR;
  if (shotDir) {
    fs.mkdirSync(shotDir, { recursive: true });
    await sleep(260);
    let png = (await win.webContents.capturePage()).toPNG();
    fs.writeFileSync(path.join(shotDir, 'c1-drawer-1180.png'), png);
    win.setContentSize(820, 560);
    await waitFor(win, 'innerWidth <= 824 && innerHeight <= 564', 2500);
    await sleep(300);
    png = (await win.webContents.capturePage()).toPNG();
    fs.writeFileSync(path.join(shotDir, 'c1-drawer-820.png'), png);
    win.setContentSize(1180, 760);
    await waitFor(win, 'innerWidth >= 1178 && innerHeight >= 758', 2500);
    await sleep(200);
  }

  // 搜索
  const search = await win.webContents.executeJavaScript(`(() => {
    const input = document.getElementById('cd-search-input');
    const type = value => { input.value = value; input.dispatchEvent(new Event('input', { bubbles: true })); };
    type('守岸');
    const one = [...document.querySelectorAll('.cd-char-item')].map(el => el.dataset.charId);
    const clearOn = document.getElementById('cd-search-clear').classList.contains('on');
    document.getElementById('cd-search-clear').click();
    const all = document.querySelectorAll('.cd-char-item').length;
    type('不存在');
    const empty = document.querySelector('.cd-empty-text')?.textContent || '';
    document.querySelector('.cd-empty [data-cd-action="clear-search"]')?.click();
    const restored = document.querySelectorAll('.cd-char-item').length;
    return { one, clearOn, all, empty, restored };
  })()`);
  check('抽屉搜索按角色名过滤并可清空',
    search.one.join() === 'shorekeeper' && search.clearOn &&
    search.all === meta.rosterSize && search.restored === meta.rosterSize,
    JSON.stringify(search));
  check('无结果展示空态并可清除搜索',
    search.empty.includes('没有找到') && search.restored === meta.rosterSize, JSON.stringify(search));

  // 筛选
  const filters = await win.webContents.executeJavaScript(`(() => {
    const toggle = document.getElementById('cd-filter-toggle');
    toggle.click();
    const expanded = toggle.getAttribute('aria-expanded') === 'true' &&
      !document.getElementById('cd-filters').classList.contains('collapsed');
    const roleBtn = document.querySelector('[data-cd-filter="role"][data-cd-value="healer"]');
    roleBtn.click();
    const healers = [...document.querySelectorAll('.cd-char-item')].map(el => el.dataset.charId);
    const count1 = document.getElementById('cd-filter-count').textContent;
    document.querySelector('[data-cd-filter="weapon"][data-cd-value="sword"]').click();
    const both = [...document.querySelectorAll('.cd-char-item')].map(el => el.dataset.charId);
    const count2 = document.getElementById('cd-filter-count').textContent;
    document.querySelector('[data-cd-action="clear-filters"]').click();
    const cleared = document.querySelectorAll('.cd-char-item').length;
    toggle.click();
    return { expanded, healers, both, count1, count2, cleared };
  })()`);
  const expectedHealers = await win.webContents.executeJavaScript(
    "CHARACTERS.filter(c => Array.isArray(c.roles) && c.roles.includes('healer')).map(c => c.id).sort()"
  );
  const expectedBoth = await win.webContents.executeJavaScript(
    "CHARACTERS.filter(c => Array.isArray(c.roles) && c.roles.includes('healer') && c.weapon === 'sword').map(c => c.id).sort()"
  );
  check('定位 / 武器筛选叠加与计数正确',
    filters.expanded && filters.count1 === '1' && filters.count2 === '2' &&
    filters.healers.slice().sort().join() === expectedHealers.join() &&
    filters.both.slice().sort().join() === expectedBoth.join() && filters.cleared === meta.rosterSize,
    JSON.stringify({ filters, expectedHealers, expectedBoth }));

  // 详情（复用现有角色详情弹窗）
  const detail = await win.webContents.executeJavaScript(`(async () => {
    document.querySelector('.cd-char-item[data-char-id="verina"] .cd-char-detail').click();
    await new Promise(r => setTimeout(r, 120));
    const modal = document.getElementById('modal-char');
    const opened = modal.classList.contains('on');
    const title = document.getElementById('char-detail-title').textContent;
    document.getElementById('modal-char-close').click();
    await new Promise(r => setTimeout(r, 80));
    return { opened, title, closed: !modal.classList.contains('on'), drawer: AppCharacterDrawer.isOpen() };
  })()`);
  check('抽屉内打开角色详情并返回抽屉',
    detail.opened && detail.title === '维里奈' && detail.closed && detail.drawer, JSON.stringify(detail));

  // 底部操作：复用配队推荐 / 队伍编成弹窗
  const footerTools = await win.webContents.executeJavaScript(`(async () => {
    document.getElementById('cd-recommend').click();
    await new Promise(r => setTimeout(r, 120));
    const rec = document.getElementById('modal-recommend');
    const recOpen = rec.classList.contains('on');
    document.getElementById('modal-recommend-close').click();
    await new Promise(r => setTimeout(r, 80));
    document.getElementById('cd-team-manager').click();
    await new Promise(r => setTimeout(r, 160));
    const mgr = document.getElementById('modal-team-manager');
    const mgrOpen = mgr.classList.contains('on');
    document.getElementById('team-manager-close').click();
    await new Promise(r => setTimeout(r, 100));
    return { recOpen, mgrOpen, drawer: AppCharacterDrawer.isOpen(), closed: !mgr.classList.contains('on') };
  })()`);
  check('抽屉底部复用配队推荐与队伍编成弹窗',
    footerTools.recOpen && footerTools.mgrOpen && footerTools.closed && footerTools.drawer,
    JSON.stringify(footerTools));

  // 空槽选人（从队伍栏空槽进入）
  const emptyPick = await win.webContents.executeJavaScript(`(async () => {
    document.getElementById('cd-done').click();
    App.applyTeam(['camellya', 'sanhua']);
    await new Promise(r => setTimeout(r, 60));
    document.querySelector('#team-slots .team-slot[data-slot="2"]').click();
    await new Promise(r => setTimeout(r, 80));
    const ctxText = document.getElementById('cd-context').textContent;
    const target = !!document.querySelector('#cd-slots .cd-slot[data-cd-slot="2"].is-target');
    const input = document.getElementById('cd-search-input');
    input.value = '守岸';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    document.querySelector('.cd-char-item[data-char-id="shorekeeper"] .cd-char-main').click();
    await new Promise(r => setTimeout(r, 100));
    return {
      ctxText, target, team: App.getTeam(), targetCleared: document.getElementById('cd-context').hidden,
      stillOpen: AppCharacterDrawer.isOpen(), slots: document.querySelectorAll('#cd-slots .cd-slot.filled').length
    };
  })()`);
  check('点击空槽进入抽屉选人并填入目标槽位',
    emptyPick.ctxText.includes('3 号位') && emptyPick.target &&
    emptyPick.team.join() === 'camellya,sanhua,shorekeeper' && emptyPick.targetCleared &&
    emptyPick.stillOpen && emptyPick.slots === 3, JSON.stringify(emptyPick));

  // 取消更换 / 取消关闭不修改队伍
  const cancelReplace = await win.webContents.executeJavaScript(`(async () => {
    document.getElementById('cd-done').click();
    const before = App.getTeam().join();
    document.querySelector('#team-slots .team-slot[data-slot="0"]').click();
    await new Promise(r => setTimeout(r, 60));
    const ctx = document.getElementById('cd-context').textContent;
    const cancelBtn = document.querySelector('.cd-cancel-target');
    const hasCancel = !!cancelBtn && cancelBtn.textContent.includes('取消更换');
    cancelBtn.click();
    await new Promise(r => setTimeout(r, 40));
    const afterCancel = App.getTeam().join();
    const cleared = document.getElementById('cd-context').hidden;
    document.querySelector('.cd-backdrop').click();
    await new Promise(r => setTimeout(r, 60));
    const closedByBackdrop = !AppCharacterDrawer.isOpen();
    document.querySelector('#team-slots .team-slot[data-slot="0"]').click();
    await new Promise(r => setTimeout(r, 60));
    document.querySelector('#cd-close-btn').click();
    await new Promise(r => setTimeout(r, 40));
    return {
      ctx, hasCancel, unchanged: before === afterCancel && App.getTeam().join() === before,
      cleared, closedByBackdrop, closedByX: !AppCharacterDrawer.isOpen()
    };
  })()`);
  check('已选角色进入更换，取消更换 / 遮罩 / 关闭都不改队伍',
    cancelReplace.ctx.includes('正在更换 1 号位') && cancelReplace.hasCancel &&
    cancelReplace.unchanged && cancelReplace.cleared && cancelReplace.closedByBackdrop && cancelReplace.closedByX,
    JSON.stringify(cancelReplace));

  // 替换：部分编成替换不改变人数，满编直接替换
  const replace = await win.webContents.executeJavaScript(`(async () => {
    App.applyTeam(['camellya', 'sanhua']);
    await new Promise(r => setTimeout(r, 60));
    document.querySelector('#team-slots .team-slot[data-slot="1"]').click();
    await new Promise(r => setTimeout(r, 60));
    const input = document.getElementById('cd-search-input');
    input.value = '维里奈';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    document.querySelector('.cd-char-item[data-char-id="verina"] .cd-char-main').click();
    await new Promise(r => setTimeout(r, 100));
    const partial = App.getTeam();
    document.getElementById('cd-done').click();
    App.applyTeam(['camellya', 'sanhua', 'shorekeeper']);
    await new Promise(r => setTimeout(r, 60));

    document.querySelector('#team-slots .team-slot[data-slot="0"]').click();
    await new Promise(r => setTimeout(r, 60));
    const inOtherSlot = document.querySelector('.cd-char-item[data-char-id="sanhua"] .cd-char-main');
    const inOtherText = document.querySelector('.cd-char-item[data-char-id="sanhua"] .cd-char-state').textContent;
    const otherDisabled = inOtherSlot.disabled;
    const input2 = document.getElementById('cd-search-input');
    input2.value = '维里奈';
    input2.dispatchEvent(new Event('input', { bubbles: true }));
    document.querySelector('.cd-char-item[data-char-id="verina"] .cd-char-main').click();
    await new Promise(r => setTimeout(r, 100));
    const full = App.getTeam();
    const steps = [Timeline.getStartupSteps().length, Timeline.getLoopSteps().length];
    document.getElementById('cd-done').click();
    return { partial, full, inOtherText, otherDisabled, steps };
  })()`);
  check('替换已有槽位：部分编成不增加人数，满编直接替换',
    replace.partial.join() === 'camellya,verina' &&
    replace.full.join() === 'verina,sanhua,shorekeeper' &&
    replace.inOtherText.includes('2 号位') && replace.otherDisabled &&
    replace.steps.join() === '4,10', JSON.stringify(replace));

  // 槽位交换与取消交换
  const swap = await win.webContents.executeJavaScript(`(async () => {
    App.applyTeam(['camellya', 'sanhua', 'shorekeeper']);
    await new Promise(r => setTimeout(r, 60));
    const before = Timeline.getLanes('loop');
    const stepsBefore = JSON.stringify({
      s: Timeline.getStartupSteps(), l: Timeline.getLoopSteps(),
      meta: App.getAxisMeta()
    });
    document.getElementById('btn-open-character-drawer').click();
    await new Promise(r => setTimeout(r, 60));
    const swapBtn = document.getElementById('cd-swap-btn');
    swapBtn.click();
    const swapCtx = document.getElementById('cd-context').textContent;
    document.querySelector('#cd-slots .cd-slot[data-cd-slot="0"]').click();
    const marked = !!document.querySelector('#cd-slots .cd-slot[data-cd-slot="0"].is-swap-from');
    document.querySelector('#cd-slots .cd-slot[data-cd-slot="2"]').click();
    await new Promise(r => setTimeout(r, 80));
    const swapped = App.getTeam();
    const after = Timeline.getLanes('loop');
    const afterSwapCtx = document.getElementById('cd-context').hidden;
    const stepsAfter = JSON.stringify({
      s: Timeline.getStartupSteps(), l: Timeline.getLoopSteps(),
      meta: App.getAxisMeta()
    });

    document.getElementById('cd-swap-btn').click();
    document.querySelector('#cd-slots .cd-slot[data-cd-slot="1"]').click();
    document.querySelector('.cd-cancel-swap').click();
    await new Promise(r => setTimeout(r, 40));
    const cancelled = App.getTeam();
    const swapOff = document.getElementById('cd-context').hidden;
    document.getElementById('cd-done').click();
    return {
      swapCtx, marked, swapped, afterSwapCtx, stepsUnchanged: stepsBefore === stepsAfter,
      cancelled, swapOff,
      laneOrder: after.rows.map(row => row.charId),
      rowChanges: [before.columns[7].row, after.columns[7].row, after.columns[0].row],
      stableTiming: after.columns.every((col, i) => col.start === before.columns[i].start),
      stableLinks: JSON.stringify(before.links) === JSON.stringify(after.links)
    };
  })()`);
  check('抽屉内交换槽位只改顺序，取消交换不改队伍，轴数据保持不变',
    swap.swapCtx.includes('交换槽位') && swap.marked &&
    swap.swapped.join() === 'shorekeeper,sanhua,camellya' && swap.afterSwapCtx &&
    swap.stepsUnchanged && swap.cancelled.join() === 'shorekeeper,sanhua,camellya' && swap.swapOff,
    JSON.stringify(swap));
  check('交换 1、3 号位后分轨随队伍重排，切人位置和各步起点不变',
    swap.laneOrder.join() === swap.swapped.join() && swap.rowChanges.join() === '0,2,0' &&
    swap.stableTiming && swap.stableLinks, JSON.stringify(swap));

  // 切队并立即重载保留队伍与轴（复用队伍列表弹窗）
  const teamSwitch = await win.webContents.executeJavaScript(`(async () => {
    App.applyTeam(['camellya', 'sanhua', 'shorekeeper']);
    await new Promise(r => setTimeout(r, 60));
    document.getElementById('btn-open-character-drawer').click();
    await new Promise(r => setTimeout(r, 60));
    document.getElementById('cd-team-list').click();
    await new Promise(r => setTimeout(r, 120));
    const modal = document.getElementById('modal-team-list');
    const listOpen = modal.classList.contains('on');
    const row = [...modal.querySelectorAll('.tm-row')].find(el => el.textContent.includes('今汐队'));
    const found = !!row;
    if (row) row.click();
    await new Promise(r => setTimeout(r, 180));
    return {
      listOpen, found,
      active: AppTeams.getActiveTeamId(),
      team: App.getTeam(),
      loopText: Timeline.getLoopSteps().map(s => s.text).join(),
      data: AppAxisIO.currentAxisData(),
      drawerOpen: AppCharacterDrawer.isOpen(),
      drawerName: document.getElementById('cd-team-name').textContent,
      slotIds: [...document.querySelectorAll('#cd-slots .cd-slot')].map(el => el.dataset.charId)
    };
  })()`);
  check('抽屉内打开队伍列表并切队，抽屉同步新队伍与轴',
    teamSwitch.listOpen && teamSwitch.found && teamSwitch.active === 'teamB' &&
    teamSwitch.team.join() === 'jinhsi,yinlin,verina' && teamSwitch.loopText === 'B' &&
    teamSwitch.data && teamSwitch.data.loop === false && teamSwitch.data.loopCount === 2 &&
    teamSwitch.drawerOpen && teamSwitch.drawerName.includes('今汐队') &&
    teamSwitch.slotIds.join() === 'jinhsi,yinlin,verina', JSON.stringify(teamSwitch));

  if (await reload(win) !== true) throw new Error('切队后重载未就绪');
  const reloaded = await win.webContents.executeJavaScript(`(() => ({
    active: AppTeams.getActiveTeamId(),
    team: App.getTeam(),
    loopText: Timeline.getLoopSteps().map(s => s.text).join(),
    loop: AppAxisIO.currentAxisData()?.loop,
    loopCount: AppAxisIO.currentAxisData()?.loopCount,
    drawerOpen: AppCharacterDrawer.isOpen(),
    layout: document.querySelector('.page-editor').dataset.layout
  }))()`);
  check('切队后立即重载保留目标队伍、草稿与关闭循环设置',
    reloaded.active === 'teamB' && reloaded.team.join() === 'jinhsi,yinlin,verina' &&
    reloaded.loopText === 'B' && reloaded.loop === false && reloaded.loopCount === 2 &&
    !reloaded.drawerOpen && reloaded.layout === 'studio', JSON.stringify(reloaded));

  // 经典布局回退：不显示编队入口，原有行为继续可用
  const classic = await win.webContents.executeJavaScript(`(async () => {
    document.querySelector('[data-editor-layout="classic"]').click();
    await new Promise(r => setTimeout(r, 80));
    const trigger = document.getElementById('btn-open-character-drawer');
    const hidden = getComputedStyle(trigger).display === 'none' || trigger.offsetWidth === 0;
    App.applyTeam(['camellya']);
    await new Promise(r => setTimeout(r, 60));
    document.querySelector('#team-slots .team-slot.empty').click();
    await new Promise(r => setTimeout(r, 80));
    const recommend = document.getElementById('modal-recommend').classList.contains('on');
    return { layout: document.querySelector('.page-editor').dataset.layout, hidden, recommend };
  })()`);
  check('经典布局隐藏编队入口并保留空槽配队推荐',
    classic.layout === 'classic' && classic.hidden && classic.recommend, JSON.stringify(classic));

  check('运行期间无未处理的页面错误', pageErrors.length === 0, pageErrors.join(' | '));

  console.log('\n' + '-'.repeat(56));
  console.log(`角色抽屉集成测试: ${pass + fail} 项 · 通过 ${pass} · 失败 ${fail}`);
  console.log('临时目录: ' + TMP);
  console.log('-'.repeat(56));
  app.exit(fail ? 1 : 0);
}

const watchdog = setTimeout(() => {
  console.error('\n✗ 测试超时（90s）');
  app.exit(1);
}, 90000);

app.whenReady()
  .then(main)
  .catch(err => {
    fail += 1;
    console.error('  ✗ 测试异常: ' + (err && err.stack ? err.stack : err));
  })
  .then(() => {
    clearTimeout(watchdog);
    app.exit(fail ? 1 : 0);
  });
