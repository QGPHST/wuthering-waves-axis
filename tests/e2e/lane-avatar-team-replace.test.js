/* ============================================================
 * Electron 集成测试 · 分轨头像长按换位 + 满员点击加入替换弹窗
 *
 * 覆盖:
 *   - 分轨左侧头像长按 260ms 后上下拖动，落到另一头像或轨道行交换队伍位置；
 *     短按仍切换技能栏角色；未达长按先移动取消；Esc / 失焦取消；拖动预览跟随指针；
 *     换位后分轨行顺序同步、轴步骤内容与起点不变
 *   - 队伍满 3 人时在左侧角色列表点击 ＋ 打开替换弹窗（不再弹旧提示），
 *     显示当前 3 名角色供选择；选择后替换对应号位并同步列表 / 队伍栏 / 分轨；
 *     取消 / Esc / 遮罩关闭不改队伍；未满员仍直接加入；移出 ✓ 仍可用；
 *     中英文与 820×560 窄窗适配
 *
 * 运行: electron tests/e2e/lane-avatar-team-replace.test.js
 * 可选 LANE_TEAM_SCREENSHOT_DIR=目录 输出换位与替换弹窗截图。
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

const ROOT = path.resolve(__dirname, '..', '..');
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'wwaxis-lane-team-e2e-'));
app.commandLine.appendSwitch('force-device-scale-factor', '1');
app.commandLine.appendSwitch('disable-backgrounding-occluded-windows');
app.commandLine.appendSwitch('disable-renderer-backgrounding');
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

const skill = (charId, action, extra) => Object.assign({ type: 'skill', charId, action }, extra || {});
const TEAM = ['xin', 'aemeath', 'luosela'];
const AXIS = {
  loop: true, loopCount: 2, variables: {}, conditions: [], settings: {},
  startupSteps: [
    skill('xin', 'normal', { duration: 0.5 }),
    skill('xin', 'resonance', { duration: 1.6 })
  ],
  loopSteps: [
    skill('xin', 'normal', { duration: 0.3 }),
    { type: 'switch', to: 'aemeath', duration: 0.5 },
    skill('aemeath', 'resonance', { duration: 1.6 }),
    { type: 'switch', to: 'luosela', duration: 0.5 },
    skill('luosela', 'normal', { duration: 0.3 }),
    skill('lili', 'echo', { duration: 1.2 })
  ]
};

const HELPER_SOURCE = `(() => {
  const rectOf = el => {
    if (!el) return null;
    const r = el.getBoundingClientRect();
    return { left: r.left, top: r.top, right: r.right, bottom: r.bottom, width: r.width, height: r.height };
  };
  window.__lt = {
    rectOf,
    snap() {
      const avatars = [...document.querySelectorAll('#timeline-container .lane-avatar')];
      const modal = document.getElementById('modal-team-replace');
      const items = [...document.querySelectorAll('#team-replace-list .team-replace-item')];
      const dialog = document.getElementById('modal-ui-dialog');
      return {
        team: App.getTeam(),
        selectedChar: AppSkillsPanel.getSelectedCharacter(),
        avatars: avatars.map(el => ({
          charId: el.dataset.charId, slot: el.dataset.slot,
          name: el.querySelector('.lane-name') ? el.querySelector('.lane-name').textContent : '',
          tip: el.dataset.tip || '',
          dragging: el.classList.contains('slot-dragging'),
          pressing: el.classList.contains('slot-pressing'),
          over: el.classList.contains('drag-over'),
          rect: rectOf(el)
        })),
        ghost: (() => {
          const g = document.querySelector('.lane-avatar-ghost');
          return g ? { text: g.textContent, rect: rectOf(g) } : null;
        })(),
        rows: Timeline.getLanes('loop').rows.map(r => r.charId),
        columns: Timeline.getLanes('loop').columns.map(c => ({ charId: c.charId, row: c.row, start: c.start })),
        steps: JSON.stringify({ startup: Timeline.getStartupSteps(), loop: Timeline.getLoopSteps() }),
        modal: modal ? {
          on: modal.classList.contains('on'),
          rect: rectOf(modal.querySelector('.modal')),
          title: document.getElementById('team-replace-title').textContent.trim(),
          desc: document.getElementById('team-replace-desc').textContent.trim(),
          cancel: document.getElementById('team-replace-cancel').textContent.trim(),
          items: items.map(el => ({
            slot: el.dataset.slot, charId: el.dataset.charId,
            name: el.querySelector('.team-replace-name') ? el.querySelector('.team-replace-name').textContent : '',
            key: el.querySelector('.team-replace-key') ? el.querySelector('.team-replace-key').textContent : '',
            meta: el.querySelector('small') ? el.querySelector('small').textContent : '',
            hint: el.querySelector('.team-replace-hint') ? el.querySelector('.team-replace-hint').textContent : '',
            img: el.querySelector('img') ? el.querySelector('img').getAttribute('src') : '',
            aria: el.getAttribute('aria-label') || '',
            rect: rectOf(el)
          })),
          activeSlot: document.activeElement && document.activeElement.classList.contains('team-replace-item')
            ? document.activeElement.dataset.slot : null
        } : null,
        dialogOpen: !!(dialog && dialog.classList.contains('on')),
        toast: document.getElementById('status-toast').textContent,
        rosterVisible: (() => {
          const el = document.getElementById('editor-roster');
          return !!el && el.getBoundingClientRect().width > 0 && getComputedStyle(el).display !== 'none';
        })(),
        innerWidth, innerHeight
      };
    },
    rosterSelected(id) {
      const row = document.querySelector('#char-list .char-item[data-char-id="' + id + '"]');
      if (!row) return null;
      const btn = row.querySelector('.char-toggle');
      return {
        selected: row.classList.contains('selected'),
        on: btn ? btn.classList.contains('on') : false,
        text: btn ? btn.textContent.trim() : '',
        title: btn ? btn.title : ''
      };
    },
    openRosterPanel() {
      const editor = document.querySelector('.page-editor');
      if (editor && editor.dataset.panel !== 'roster') {
        const btn = document.querySelector('[data-editor-panel="roster"]');
        if (btn) btn.click();
      }
      return true;
    },
    search(value) {
      const input = document.getElementById('char-search');
      input.value = value;
      input.dispatchEvent(new Event('input', { bubbles: true }));
      return true;
    },
    resetTeam(members) {
      App.applyTeam(members);
      Timeline.load(${JSON.stringify(AXIS)}, { active: 'loop' });
      return true;
    },
    clearSearch() {
      const input = document.getElementById('char-search');
      input.value = '';
      input.dispatchEvent(new Event('input', { bubbles: true }));
      return true;
    }
  };
  return true;
})()`;

let win = null;
const run = code => win.webContents.executeJavaScript(code);
let cdpAttached = false;

async function ensureCdp() {
  if (!win.webContents.debugger.isAttached()) {
    win.webContents.debugger.attach('1.3');
    cdpAttached = true;
  }
}

async function cdp(method, params) {
  await ensureCdp();
  return win.webContents.debugger.sendCommand('Input.' + method, params);
}

async function mouseDown(x, y) {
  await cdp('dispatchMouseEvent', { type: 'mouseMoved', x, y, button: 'left', buttons: 1, clickCount: 0 });
  await cdp('dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', buttons: 1, clickCount: 1 });
}

async function mouseMove(x, y) {
  await cdp('dispatchMouseEvent', { type: 'mouseMoved', x, y, button: 'left', buttons: 1, clickCount: 0 });
}

async function mouseUp(x, y) {
  await cdp('dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', buttons: 0, clickCount: 1 });
}

async function mouseClick(x, y) {
  await mouseDown(x, y);
  await mouseUp(x, y);
}

async function keyTap(key, code, vk) {
  await cdp('dispatchKeyEvent', { type: 'keyDown', key, code, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk });
  await cdp('dispatchKeyEvent', { type: 'keyUp', key, code, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk });
}

async function waitFor(script, timeout) {
  const started = Date.now();
  const limit = timeout || 12000;
  let last = null;
  while (Date.now() - started < limit) {
    try {
      last = await run(script);
      if (last) return last;
    } catch (err) {
      last = err.message;
    }
    await sleep(80);
  }
  return last;
}

async function center(selector) {
  const rect = await run(`window.__lt.rectOf(document.querySelector(${JSON.stringify(selector)}))`);
  if (!rect || !rect.width || !rect.height) throw new Error('元素不可见: ' + selector);
  return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2, rect };
}

async function snap() {
  return run('window.__lt.snap()');
}

async function capture(name) {
  const dir = process.env.LANE_TEAM_SCREENSHOT_DIR;
  if (!dir) return;
  fs.mkdirSync(dir, { recursive: true });
  const png = (await win.webContents.capturePage()).toPNG();
  fs.writeFileSync(path.join(dir, name), png);
}

async function main() {
  win = new BrowserWindow({
    width: 1180,
    height: 760,
    useContentSize: true,
    frame: false,
    show: true,
    backgroundColor: '#f4f6fa',
    webPreferences: {
      contextIsolation: true,
      sandbox: true,
      spellcheck: false,
      backgroundThrottling: false
    }
  });
  win.webContents.on('console-message', event => {
    const level = event && event.level;
    const message = event && event.message ? event.message : String(event);
    if ((level === 'error' || level === 3) && !/frame-ancestors/.test(message)) {
      pageErrors.push(message);
    }
  });
  await win.loadFile(path.join(ROOT, 'index.html'));
  if (!await waitFor("typeof Timeline !== 'undefined' && typeof App !== 'undefined'", 15000)) {
    throw new Error('初始页面未就绪');
  }
  await run(`(() => {
    localStorage.clear();
    localStorage.setItem('wwaxis_editor_layout', 'studio');
    localStorage.setItem('wwaxis-first-run-v1', '1');
    localStorage.setItem('wwaxis_lang', 'zh');
    localStorage.setItem('wuthering_axis_teams_v1', JSON.stringify({
      activeId: 'swap',
      teams: [{ id: 'swap', name: '换位测试', members: ${JSON.stringify(TEAM)} }]
    }));
    localStorage.setItem('wuthering_axis_team_axes_v1', JSON.stringify({ swap: ${JSON.stringify(AXIS)} }));
    return true;
  })()`);
  const loaded = new Promise(resolve => win.webContents.once('did-finish-load', resolve));
  win.webContents.reload();
  await loaded;
  if (!await waitFor("typeof TimelineLaneView !== 'undefined' && document.querySelectorAll('#timeline-container .lane-avatar').length === 3", 15000)) {
    throw new Error('分轨与头像未就绪');
  }
  await run(HELPER_SOURCE);
  win.setIgnoreMouseEvents(true);
  await sleep(260);

  /* ============================================================
   * 一、分轨头像长按上下换位
   * ============================================================ */
  console.log('\n一、分轨头像长按上下换位');
  const initial = await snap();
  check('初始分轨三行按队伍顺序显示头像与槽位，并提示长按交换',
    initial.avatars.map(a => a.charId).join() === 'xin,aemeath,luosela' &&
    initial.avatars.map(a => a.slot).join() === '0,1,2' &&
    initial.avatars.every(a => a.tip.includes('长按拖动交换位置')) &&
    initial.rows.join() === 'xin,aemeath,luosela',
    JSON.stringify(initial.avatars));
  check('语言词典提供头像长按换位英文文案',
    await run("I18n.EN['长按拖动交换位置'] === 'Hold and drag to swap positions'"));

  // 短按仍切换技能栏角色
  const aePos = await center('.lane-avatar[data-char-id="aemeath"]');
  await mouseClick(aePos.x, aePos.y);
  await sleep(160);
  const afterClick = await snap();
  check('短按头像仍切换技能栏角色，不改变队伍或产生拖拽预览',
    afterClick.selectedChar === 'aemeath' && afterClick.team.join() === TEAM.join() &&
    !afterClick.ghost && afterClick.rows.join() === 'xin,aemeath,luosela',
    JSON.stringify({ sel: afterClick.selectedChar, team: afterClick.team }));

  // 长按前先移动 = 取消（移出头像范围，避免松手形成普通点击）
  const xinPos = await center('.lane-avatar[data-char-id="xin"]');
  await mouseDown(xinPos.x, xinPos.y);
  await mouseMove(xinPos.x + 170, xinPos.y + 8);
  await sleep(120);
  const beforeHold = await snap();
  await mouseUp(xinPos.x + 170, xinPos.y + 8);
  await sleep(140);
  const cancelledMove = await snap();
  check('长按前移动超过阈值取消拖动，不弹预览也不交换',
    !beforeHold.ghost && !beforeHold.avatars.some(a => a.dragging) &&
    cancelledMove.team.join() === TEAM.join() && !cancelledMove.ghost &&
    cancelledMove.selectedChar === 'aemeath');

  // 长按 xin → 拖到 luosela 头像交换 1 / 3 号位
  await sleep(180);
  const lhPos = await center('.lane-avatar[data-char-id="luosela"]');
  const beforeSwap = await snap();
  await mouseDown(xinPos.x, xinPos.y);
  await sleep(330);
  const held = await snap();
  check('长按 260ms 后出现跟随指针的拖拽幽灵并压暗原头像',
    held.ghost && held.ghost.text.includes('心') &&
    held.avatars.find(a => a.charId === 'xin').dragging &&
    held.team.join() === beforeSwap.team.join(),
    JSON.stringify({ ghost: held.ghost, av: held.avatars.map(a => [a.charId, a.dragging]) }));
  await mouseMove(lhPos.x, lhPos.y);
  await sleep(90);
  const overTarget = await snap();
  check('拖到另一头像上方时高亮目标行，幽灵跟随指针',
    overTarget.avatars.find(a => a.charId === 'luosela').over &&
    !overTarget.avatars.find(a => a.charId === 'xin').over &&
    overTarget.ghost &&
    Math.abs((overTarget.ghost.rect.left + overTarget.ghost.rect.width / 2) - lhPos.x) < 2 &&
    Math.abs((overTarget.ghost.rect.top + overTarget.ghost.rect.height / 2) - lhPos.y) < 2,
    JSON.stringify({ ghost: overTarget.ghost, over: overTarget.avatars.map(a => [a.charId, a.over]) }));
  if (process.env.LANE_TEAM_SCREENSHOT_DIR) await capture('lane-avatar-swap-dragging.png');
  await mouseUp(lhPos.x, lhPos.y);
  await sleep(260);
  const swapped = await snap();
  const beforeCols = beforeSwap.columns;
  check('松手交换 1 / 3 号位：队伍与分轨行重排，轴步骤内容和各步起点不变',
    swapped.team.join() === 'luosela,aemeath,xin' &&
    swapped.rows.join() === 'luosela,aemeath,xin' &&
    swapped.avatars.map(a => a.charId).join() === 'luosela,aemeath,xin' &&
    swapped.avatars.map(a => a.slot).join() === '0,1,2' &&
    swapped.steps === beforeSwap.steps &&
    swapped.columns.every((c, i) => c.charId === beforeCols[i].charId && c.start === beforeCols[i].start) &&
    swapped.columns[0].row === 2 && swapped.columns[4].row === 0 &&
    !swapped.ghost && swapped.avatars.every(a => !a.over && !a.dragging) &&
    swapped.toast.includes('已交换 1 / 3 号位'),
    JSON.stringify({ team: swapped.team, rows: swapped.rows, toast: swapped.toast }));
  if (process.env.LANE_TEAM_SCREENSHOT_DIR) await capture('lane-avatar-swapped.png');
  check('长按换位松手后不会误触发头像点击切换角色',
    swapped.selectedChar === 'aemeath', swapped.selectedChar);

  // 长按后拖到另一条轨道行（非头像）也可换位
  const ae2 = await center('.lane-avatar[data-char-id="aemeath"]');
  const rowTarget = await run(`(() => {
    const box = document.getElementById('timeline-container');
    const track = box.querySelector('.lane-track');
    const board = track.closest('.lane-board');
    const bcs = getComputedStyle(board);
    const ruler = parseFloat(bcs.getPropertyValue('--ruler')) || 32;
    const rows = parseFloat(board.style.getPropertyValue('--rows')) || parseFloat(bcs.getPropertyValue('--rows')) || 1;
    const tr = track.getBoundingClientRect();
    const rowH = (tr.height - ruler) / rows;
    return { x: tr.left + Math.min(tr.width / 2, 220), y: tr.top + ruler + rowH / 2 };
  })()`);
  await sleep(380);
  await mouseDown(ae2.x, ae2.y);
  await sleep(330);
  await mouseMove(rowTarget.x, rowTarget.y);
  await sleep(90);
  const rowOver = await snap();
  check('长按头像拖到轨道第 1 行区域时高亮对应头像行',
    rowOver.avatars.find(a => a.slot === '0').over &&
    rowOver.ghost !== null && !rowOver.avatars.find(a => a.charId === 'aemeath').over,
    JSON.stringify(rowOver.avatars.map(a => [a.charId, a.over])));
  await mouseUp(rowTarget.x, rowTarget.y);
  await sleep(260);
  const swappedByRow = await snap();
  check('松手按行交换 2 / 1 号位，轴步骤与起点保持不变',
    swappedByRow.team.join() === 'aemeath,luosela,xin' &&
    swappedByRow.rows.join() === 'aemeath,luosela,xin' &&
    swappedByRow.steps === beforeSwap.steps &&
    swappedByRow.toast.includes('已交换 2 / 1 号位'),
    JSON.stringify({ team: swappedByRow.team, toast: swappedByRow.toast }));

  // Esc 取消长按拖动
  const xinNow = await center('.lane-avatar[data-char-id="xin"]');
  const lhNow = await center('.lane-avatar[data-char-id="luosela"]');
  await sleep(380);
  await mouseDown(xinNow.x, xinNow.y);
  await sleep(330);
  await mouseMove(lhNow.x, lhNow.y);
  await sleep(80);
  const beforeEsc = await snap();
  await keyTap('Escape', 'Escape', 27);
  await sleep(120);
  const afterEsc = await snap();
  await mouseUp(lhNow.x, lhNow.y);
  await sleep(140);
  const afterEscUp = await snap();
  check('长按拖动中按 Esc 取消预览且不交换，不触发点击',
    beforeEsc.ghost && beforeEsc.avatars.find(a => a.charId === 'luosela').over &&
    !afterEsc.ghost && afterEsc.avatars.every(a => !a.over && !a.dragging) &&
    afterEsc.team.join() === 'aemeath,luosela,xin' &&
    afterEscUp.team.join() === 'aemeath,luosela,xin' &&
    afterEscUp.selectedChar === 'aemeath',
    JSON.stringify({ team: afterEsc.team, sel: afterEscUp.selectedChar }));

  // 失焦取消长按拖动
  await sleep(380);
  await mouseDown(xinNow.x, xinNow.y);
  await sleep(330);
  await mouseMove(lhNow.x, lhNow.y);
  await sleep(80);
  await run(`window.dispatchEvent(new Event('blur')); true`);
  await sleep(120);
  const afterBlur = await snap();
  await mouseUp(lhNow.x, lhNow.y);
  await sleep(120);
  const afterBlurUp = await snap();
  check('长按拖动中窗口失焦取消预览且不交换',
    !afterBlur.ghost && afterBlur.avatars.every(a => !a.over && !a.dragging) &&
    afterBlurUp.team.join() === 'aemeath,luosela,xin',
    JSON.stringify({ team: afterBlur.team }));

  // 取消后等待点击抑制结束，头像短按仍可切换角色
  await sleep(420);
  const xinPos2 = await center('.lane-avatar[data-char-id="xin"]');
  await mouseClick(xinPos2.x, xinPos2.y);
  await sleep(160);
  const afterClick2 = await snap();
  check('拖拽结束后头像短按恢复正常切换角色',
    afterClick2.selectedChar === 'xin' && afterClick2.team.join() === 'aemeath,luosela,xin');

  /* ============================================================
   * 二、满员点击加入：替换队伍角色弹窗
   * ============================================================ */
  console.log('\n二、满员点击加入：替换队伍角色弹窗');
  await run(`window.__lt.resetTeam(${JSON.stringify(TEAM)}); true`);
  await sleep(220);
  await run('window.__lt.openRosterPanel(); true');
  await sleep(220);
  await run(`window.__lt.search('椿'); true`);
  await sleep(260);
  const rosterOpen = await snap();
  const toggleSel = '#char-list .char-item[data-char-id="camellya"] .char-toggle';
  const toggleRect = await run(`window.__lt.rectOf(document.querySelector(${JSON.stringify(toggleSel)}))`);
  check('打开角色列表并搜索到未入队角色，＋ 按钮可见可点',
    rosterOpen.rosterVisible && !!toggleRect && toggleRect.width > 0 && toggleRect.height > 0,
    JSON.stringify({ rosterVisible: rosterOpen.rosterVisible, toggleRect }));
  const toggleCenter = { x: toggleRect.left + toggleRect.width / 2, y: toggleRect.top + toggleRect.height / 2 };
  const beforeJoin = await snap();
  await mouseClick(toggleCenter.x, toggleCenter.y);
  await sleep(240);
  const opened = await snap();
  check('满员点击 ＋ 打开替换弹窗而非旧提示，列出当前 3 名角色',
    opened.modal && opened.modal.on && !opened.dialogOpen &&
    opened.modal.desc.includes('队伍已满 3 人') && opened.modal.desc.includes('椿') &&
    opened.modal.items.length === 3 &&
    opened.modal.items.map(i => i.name).join() === '心,爱弥斯,洛瑟菈' &&
    opened.modal.items.map(i => i.slot).join() === '0,1,2' &&
    opened.modal.items.map(i => i.key).join() === '1,2,3' &&
    opened.modal.items.every(i => i.img.includes('assets/avatars/')) &&
    opened.modal.items.every(i => i.meta.includes('点击替换')) &&
    opened.modal.items.every(i => i.hint === '替换') &&
    opened.modal.activeSlot === '0' &&
    opened.team.join() === TEAM.join() && opened.steps === beforeJoin.steps,
    JSON.stringify({ modal: opened.modal, team: opened.team }));
  const modalFit = await run(`(() => {
    const box = document.querySelector('#modal-team-replace .modal').getBoundingClientRect();
    const items = [...document.querySelectorAll('#team-replace-list .team-replace-item')];
    const hit = items.every(el => {
      const r = el.getBoundingClientRect();
      const top = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
      return !!top && (top === el || el.contains(top));
    });
    return {
      inside: box.left >= 0 && box.top >= 0 && box.right <= innerWidth && box.bottom <= innerHeight,
      width: Math.round(box.width), height: Math.round(box.height), hit
    };
  })()`);
  check('替换弹窗为紧凑小窗且 3 个角色项可点击',
    modalFit.inside && modalFit.width <= 420 && modalFit.hit, JSON.stringify(modalFit));
  if (process.env.LANE_TEAM_SCREENSHOT_DIR) await capture('team-replace-modal.png');

  // 取消按钮 / Esc / 遮罩关闭不改队伍
  const cancelPos = await center('#team-replace-cancel');
  await mouseClick(cancelPos.x, cancelPos.y);
  await sleep(180);
  const afterCancel = await snap();
  check('点击取消关闭弹窗且不改队伍',
    afterCancel.modal && !afterCancel.modal.on && afterCancel.team.join() === TEAM.join());
  await sleep(80);
  await mouseClick(toggleCenter.x, toggleCenter.y);
  await sleep(200);
  await keyTap('Escape', 'Escape', 27);
  await sleep(160);
  const afterModalEsc = await snap();
  check('Esc 关闭替换弹窗且不改队伍',
    afterModalEsc.modal && !afterModalEsc.modal.on && afterModalEsc.team.join() === TEAM.join());
  await sleep(80);
  await mouseClick(toggleCenter.x, toggleCenter.y);
  await sleep(200);
  await mouseClick(12, 12);
  await sleep(180);
  const afterBackdrop = await snap();
  check('点击遮罩关闭替换弹窗且不改队伍',
    afterBackdrop.modal && !afterBackdrop.modal.on && afterBackdrop.team.join() === TEAM.join(),
    JSON.stringify({ on: afterBackdrop.modal && afterBackdrop.modal.on, team: afterBackdrop.team }));

  // 选择替换 2 号位（爱弥斯）
  await sleep(80);
  await mouseClick(toggleCenter.x, toggleCenter.y);
  await sleep(200);
  const item1Pos = await center('#team-replace-list .team-replace-item[data-slot="1"]');
  await mouseClick(item1Pos.x, item1Pos.y);
  await sleep(280);
  await run('window.__lt.clearSearch(); true');
  await sleep(180);
  const replaced = await snap();
  const selStates = await run(`(() => {
    const pick = id => window.__lt.rosterSelected(id);
    return {
      xin: pick('xin'), luosela: pick('luosela'), camellya: pick('camellya'), aemeath: pick('aemeath')
    };
  })()`);
  const slotNames = await run(`(() => [...document.querySelectorAll('#team-slots .team-slot')].map(el => (el.querySelector('span')?.textContent || '').trim()))()`);
  check('选择 2 号位后队伍替换为 心 / 椿 / 洛瑟菈，弹窗关闭并同步列表、队伍栏与分轨',
    replaced.team.join() === 'xin,camellya,luosela' &&
    replaced.modal && !replaced.modal.on &&
    replaced.rows.join() === 'xin,camellya,luosela' &&
    replaced.avatars.map(a => a.charId).join() === 'xin,camellya,luosela' &&
    replaced.steps === beforeJoin.steps &&
    replaced.toast.includes('已把 椿 放到 2 号位') &&
    slotNames.join() === '心,椿,洛瑟菈' &&
    selStates.xin.selected && selStates.xin.text === '✓' &&
    selStates.luosela.selected && selStates.camellya.selected &&
    !selStates.aemeath.selected && selStates.aemeath.text === '＋',
    JSON.stringify({ team: replaced.team, rows: replaced.rows, slotNames, selStates, toast: replaced.toast }));
  if (process.env.LANE_TEAM_SCREENSHOT_DIR) await capture('team-replace-after.png');

  // 移出 ✓ 仍可用；未满员时点击 ＋ 直接加入不弹窗
  await run(`window.__lt.search('椿'); true`);
  await sleep(240);
  const camToggle = await run(`(() => {
    const btn = document.querySelector('#char-list .char-item[data-char-id="camellya"] .char-toggle');
    const r = btn.getBoundingClientRect();
    return { x: r.left + r.width / 2, y: r.top + r.height / 2, width: r.width };
  })()`);
  await mouseClick(camToggle.x, camToggle.y);
  await sleep(200);
  const afterRemove = await snap();
  check('满员时点击已选角色 ✓ 仍直接移出队伍，不打开替换弹窗',
    afterRemove.team.join() === 'xin,luosela' && afterRemove.modal && !afterRemove.modal.on,
    JSON.stringify({ team: afterRemove.team, modal: afterRemove.modal && afterRemove.modal.on }));
  await run(`window.__lt.search('爱弥斯'); true`);
  await sleep(240);
  const addSel = '#char-list .char-item[data-char-id="aemeath"] .char-toggle';
  const addRect = await run(`window.__lt.rectOf(document.querySelector(${JSON.stringify(addSel)}))`);
  await mouseClick(addRect.left + addRect.width / 2, addRect.top + addRect.height / 2);
  await sleep(220);
  const afterAdd = await snap();
  check('未满员时点击 ＋ 直接加入队伍，不弹替换弹窗',
    afterAdd.team.join() === 'xin,luosela,aemeath' &&
    afterAdd.modal && !afterAdd.modal.on && !afterAdd.dialogOpen,
    JSON.stringify({ team: afterAdd.team, modal: afterAdd.modal && afterAdd.modal.on }));

  // 英文文案与 820×560 窄窗适配
  await run(`AppLanguage.setLang('en'); true`);
  await sleep(220);
  await run(`AppTeamBar.openReplacePicker('camellya'); true`);
  await sleep(220);
  const enModal = await snap();
  check('英文模式下替换弹窗标题 / 说明 / 角色项与按钮完成翻译',
    enModal.modal && enModal.modal.on &&
    enModal.modal.title === 'Replace team member' &&
    enModal.modal.desc.includes('The team is full (3)') &&
    enModal.modal.items.every(i => i.meta.includes('Click to replace') && i.hint === 'Replace') &&
    enModal.modal.items.every(i => i.aria.includes('Replace')) &&
    enModal.modal.cancel === 'Cancel',
    JSON.stringify({ title: enModal.modal && enModal.modal.title, desc: enModal.modal && enModal.modal.desc }));
  await run(`AppTeamBar.closeReplacePicker(); true`);
  await run(`AppLanguage.setLang('zh'); true`);
  await sleep(160);

  if (win.isMinimized()) win.restore();
  win.setContentSize(820, 560);
  await waitFor('innerWidth === 820 && innerHeight === 560', 3000);
  await sleep(260);
  await run(`AppTeamBar.openReplacePicker('camellya'); true`);
  await sleep(220);
  const narrow = await run(`(() => {
    const modal = document.getElementById('modal-team-replace');
    const box = modal.querySelector('.modal').getBoundingClientRect();
    const items = [...modal.querySelectorAll('.team-replace-item')];
    const hit = items.every(el => {
      const r = el.getBoundingClientRect();
      const top = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
      return !!top && (top === el || el.contains(top));
    });
    return {
      on: modal.classList.contains('on'),
      inside: box.left >= 0 && box.top >= 0 && box.right <= innerWidth && box.bottom <= innerHeight,
      hit, count: items.length,
      box: [Math.round(box.width), Math.round(box.height)]
    };
  })()`);
  check('820×560 窄窗下替换弹窗完整可见且角色项可点击',
    narrow.on && narrow.inside && narrow.hit && narrow.count === 3, JSON.stringify(narrow));
  if (process.env.LANE_TEAM_SCREENSHOT_DIR) await capture('team-replace-820x560.png');
  await run(`AppTeamBar.closeReplacePicker(); true`);
  await sleep(120);
  win.setContentSize(1180, 760);
  await waitFor('innerWidth === 1180 && innerHeight === 760', 3000);
  await sleep(180);

  check('运行期间无未处理的页面脚本错误', pageErrors.length === 0, pageErrors.join(' | '));

  console.log('\n' + '-'.repeat(56));
  console.log(`分轨头像换位与满员替换弹窗集成测试: ${pass + fail} 项 · 通过 ${pass} · 失败 ${fail}`);
  console.log('临时目录: ' + TMP);
  console.log('-'.repeat(56));
}

const watchdog = setTimeout(() => {
  console.error('\n✗ 测试超时（180s）');
  app.exit(1);
}, 180000);

app.whenReady()
  .then(main)
  .catch(err => {
    fail += 1;
    console.error('  ✗ 测试异常: ' + (err && err.stack ? err.stack : err));
    if (pageErrors.length) console.error('  页面错误: ' + pageErrors.join(' | '));
  })
  .then(() => {
    clearTimeout(watchdog);
    if (cdpAttached && win && win.webContents.debugger.isAttached()) {
      try { win.webContents.debugger.detach(); } catch (err) { /* ignore */ }
    }
    app.exit(fail ? 1 : 0);
  });
