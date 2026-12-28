/* ============================================================
 * Electron 集成测试 · Ctrl 多选图标 + 右键批量操作
 *
 * 覆盖:
 *   - 按住 Ctrl 左键点击多个步骤图标累加 / 取消多选（Shift 仍可用）
 *   - 右键多选集合中的图标打开批量菜单（更换图标 / 耗时 / 批注 / 删除所选）
 *   - 批量更换图标：相同角色同技能形态子面板、混合当前形态、基础图标恢复、
 *     整批原子一次撤销 / 重做、选区保留、其它步骤与字段不变
 *   - 不同技能 / 跨段 / 普通单步右键行为不回退（未选中步骤右键仍按单击处理且保留选区）
 *   - 批量耗时 / 批量批注（含 params 同步与清除）/ 批量删除，一次撤销
 *   - 启动轴 + 循环轴跨段批量修改；扁平视图 Ctrl 多选同样可用
 *
 * 运行: electron tests/e2e/timeline-ctrl-batch-menu.test.js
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
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'wwaxis-ctrl-batch-e2e-'));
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

const skill = (id, charId, action, extra) => Object.assign({
  type: 'skill', id, charId, action
}, extra || {});
const TEAM = ['augusta', 'sanhua', 'shorekeeper'];
const AXIS = {
  loop: true, loopCount: 2, variables: {}, conditions: [], settings: {},
  startupSteps: [
    skill('s0', 'augusta', 'normal', { duration: 0.5 })
  ],
  loopSteps: [
    skill('l0', 'augusta', 'ultimate', { duration: 2.8 }),
    skill('l1', 'augusta', 'ultimate', { duration: 2.8 }),
    skill('l2', 'augusta', 'normal', { duration: 0.3 }),
    { type: 'switch', id: 'l3', to: 'sanhua', duration: 0.5 },
    skill('l4', 'sanhua', 'resonance', { duration: 1.6 }),
    skill('l5', 'augusta', 'ultimate', { duration: 2.8, params: { hint: '旧批注' } }),
    { type: 'note', id: 'l6', text: '等CD', duration: 0.5 },
    skill('l7', 'sanhua', 'normal', { duration: 0.3 })
  ]
};

const HELPER_SOURCE = `(() => {
  window.__cbEvents = [];
  window.__cbWrites = { saves: 0, raw: 0 };
  Timeline.onChange(ev => { window.__cbEvents.push({ viewOnly: !!ev.viewOnly, active: ev.active }); });
  const origSave = Storage.saveDraft;
  Storage.saveDraft = function (data) {
    window.__cbWrites.saves += 1;
    return origSave.call(this, data);
  };
  const proto = Object.getPrototypeOf(localStorage);
  const origSet = proto.setItem;
  proto.setItem = function (key, value) {
    if (key !== 'wwaxis_editor_layout') window.__cbWrites.raw += 1;
    return origSet.call(this, key, value);
  };
  const rectOf = el => {
    if (!el) return null;
    const r = el.getBoundingClientRect();
    return { left: r.left, top: r.top, right: r.right, bottom: r.bottom, width: r.width, height: r.height };
  };
  const hit = el => {
    if (!el) return false;
    const r = el.getBoundingClientRect();
    if (r.width <= 0 || r.height <= 0 || r.left < 0 || r.top < 0 ||
        r.right > innerWidth || r.bottom > innerHeight) return false;
    const top = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
    return !!top && (top === el || el.contains(top) || top.contains(el));
  };
  window.__cb = {
    rectOf, hit,
    reset() {
      Timeline.setViewMode('lanes');
      Timeline.load(${JSON.stringify(AXIS)}, { active: 'loop' });
      const box = document.getElementById('timeline-container');
      box.scrollLeft = 0;
      box.scrollTop = 0;
      if (typeof AppAxisEditorTools !== 'undefined') AppAxisEditorTools.hideStepMenu();
      if (typeof Timeline !== 'undefined') Timeline.clearSelection();
      return true;
    },
    clearSel() { Timeline.clearSelection(); return true; },
    resetEvents() {
      window.__cbEvents.length = 0;
      window.__cbWrites.saves = 0;
      window.__cbWrites.raw = 0;
    },
    events() { return JSON.parse(JSON.stringify(window.__cbEvents)); },
    writes() { return JSON.parse(JSON.stringify(window.__cbWrites)); },
    stepCenter(index, segment) {
      const seg = segment || 'loop';
      const card = document.querySelector('.tl-step[data-segment="' + seg + '"][data-index="' + index + '"]');
      if (!card) return null;
      const img = card.querySelector('.lane-image');
      const r = img && img.getBoundingClientRect().width > 0 ? img.getBoundingClientRect() : card.getBoundingClientRect();
      return { x: r.left + r.width / 2, y: r.top + r.height / 2, rect: rectOf(card) };
    },
    snap() {
      const selection = Timeline.getSelection().map(ref => ref.segment + ':' + ref.index).sort();
      const menu = document.querySelector('.ae-step-menu');
      const sub = document.getElementById('step-variant-submenu');
      const buttons = menu ? [...menu.querySelectorAll('button[data-act]')] : [];
      const subItems = sub ? [...sub.querySelectorAll('.step-variant-item')] : [];
      const dialog = document.getElementById('modal-ui-dialog');
      return {
        selection,
        barOn: document.getElementById('ae-selection-bar').classList.contains('on'),
        barCount: document.getElementById('ae-sel-count').textContent,
        selectedCards: document.querySelectorAll('.tl-step.selected').length,
        menu: menu && menu.classList.contains('on') ? {
          on: true,
          acts: buttons.map(b => b.dataset.act),
          labels: buttons.map(b => b.textContent.trim()),
          head: (menu.querySelector('.ae-step-menu-head') || { textContent: '' }).textContent.trim(),
          allHit: buttons.every(hit),
          inside: (() => { const r = menu.getBoundingClientRect();
            return r.left >= 0 && r.top >= 0 && r.right <= innerWidth && r.bottom <= innerHeight; })(),
          activeAct: document.activeElement && document.activeElement.dataset
            ? document.activeElement.dataset.act || '' : ''
        } : { on: false },
        submenu: sub && !sub.hidden ? {
          open: true,
          keys: subItems.map(b => b.dataset.variantKey),
          labels: subItems.map(b => b.querySelector('.branch-name').textContent),
          checked: subItems.map(b => b.getAttribute('aria-checked') === 'true'),
          currentKeys: subItems.filter(b => b.classList.contains('is-current')).map(b => b.dataset.variantKey),
          ariaLabel: sub.getAttribute('aria-label'),
          allHit: subItems.every(hit),
          inside: (() => { const r = sub.getBoundingClientRect();
            return r.left >= 0 && r.top >= 0 && r.right <= innerWidth && r.bottom <= innerHeight; })(),
          activeKey: document.activeElement && document.activeElement.dataset
            ? (document.activeElement.dataset.variantKey || '') : ''
        } : { open: false },
        dialog: dialog && dialog.classList.contains('on') ? {
          open: true,
          title: document.getElementById('ui-dialog-title').textContent.trim(),
          message: document.getElementById('ui-dialog-message').textContent.trim(),
          input: document.getElementById('ui-dialog-input') ? document.getElementById('ui-dialog-input').value : null
        } : { open: false },
        toast: document.getElementById('status-toast').textContent,
        steps: JSON.parse(JSON.stringify({
          startup: Timeline.getStartupSteps(), loop: Timeline.getLoopSteps()
        })),
        active: Timeline.getActive(),
        canUndo: Timeline.canUndo(),
        canRedo: Timeline.canRedo(),
        revision: Timeline.getRevision(),
        events: window.__cbEvents.length,
        nonViewEvents: window.__cbEvents.filter(e => !e.viewOnly).length,
        writes: JSON.parse(JSON.stringify(window.__cbWrites))
      };
    },
    step(index, segment) {
      const seg = segment || 'loop';
      const list = seg === 'startup' ? Timeline.getStartupSteps() : Timeline.getLoopSteps();
      return JSON.parse(JSON.stringify(list[index]));
    },
    imgSrc(index, segment) {
      const seg = segment || 'loop';
      const el = document.querySelector('.tl-step[data-segment="' + seg + '"][data-index="' + index + '"]');
      const img = el ? el.querySelector('.lane-image') : null;
      return img ? img.getAttribute('src') || '' : '';
    },
    setDialogValue(value) {
      const input = document.getElementById('ui-dialog-input');
      input.value = value;
      input.dispatchEvent(new Event('input', { bubbles: true }));
      return true;
    },
    clickDialog(ok) {
      const btn = document.getElementById(ok ? 'ui-dialog-ok' : 'ui-dialog-cancel');
      if (btn) btn.click();
      return true;
    },
    clickSel(id) {
      const btn = document.getElementById(id);
      if (btn) btn.click();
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
    // 右键菜单在窗口失焦时关闭。让 CDP 操作期间的测试页保持前台状态。
    await win.webContents.debugger.sendCommand('Emulation.setFocusEmulationEnabled', { enabled: true });
  }
}

async function cdp(method, params) {
  await ensureCdp();
  return win.webContents.debugger.sendCommand('Input.' + method, params);
}

async function mouseClick(x, y, opts) {
  const o = opts || {};
  const button = o.button === 'right' ? 'right' : 'left';
  const modifiers = o.modifiers || 0;
  const buttons = button === 'right' ? 2 : 1;
  await cdp('dispatchMouseEvent', { type: 'mouseMoved', x, y, button, buttons: 0, modifiers, clickCount: 0 });
  await cdp('dispatchMouseEvent', { type: 'mousePressed', x, y, button, buttons, modifiers, clickCount: 1 });
  await cdp('dispatchMouseEvent', { type: 'mouseReleased', x, y, button, buttons: 0, modifiers, clickCount: 1 });
}

async function keyTap(key, code, vk, modifiers) {
  const m = modifiers || 0;
  await cdp('dispatchKeyEvent', { type: 'keyDown', key, code, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk, modifiers: m });
  await cdp('dispatchKeyEvent', { type: 'keyUp', key, code, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk, modifiers: m });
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

const snap = () => run('window.__cb.snap()');
const center = (index, segment) => run(`window.__cb.stepCenter(${index}, ${JSON.stringify(segment || 'loop')})`);
const ctrlClick = async (index, segment) => {
  const p = await center(index, segment);
  if (!p) throw new Error('找不到步骤中心: ' + (segment || 'loop') + ':' + index);
  await mouseClick(p.x, p.y, { modifiers: 2 });
  await sleep(90);
};
const shiftClick = async (index, segment) => {
  const p = await center(index, segment);
  if (!p) throw new Error('找不到步骤中心: ' + (segment || 'loop') + ':' + index);
  await mouseClick(p.x, p.y, { modifiers: 8 });
  await sleep(90);
};
const rightClick = async (index, segment) => {
  const p = await center(index, segment);
  if (!p) throw new Error('找不到步骤中心: ' + (segment || 'loop') + ':' + index);
  await mouseClick(p.x, p.y, { button: 'right' });
  await sleep(150);
};

async function clickMenuAct(act) {
  const pos = await run(`(() => {
    const b = document.querySelector('.ae-step-menu.on button[data-act="${act}"]');
    if (!b) return null;
    const r = b.getBoundingClientRect();
    return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
  })()`);
  if (!pos) throw new Error('菜单项不可用: ' + act);
  await mouseClick(pos.x, pos.y);
  await sleep(150);
}

async function clickSubKey(key) {
  const pos = await run(`(() => {
    const b = document.querySelector('#step-variant-submenu .step-variant-item[data-variant-key="${key}"]');
    if (!b) return null;
    const r = b.getBoundingClientRect();
    return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
  })()`);
  if (!pos) throw new Error('形态选项不可用: ' + key);
  await mouseClick(pos.x, pos.y);
  await sleep(180);
}

async function resetAxis() {
  await run('window.__cb.reset(); true');
  await sleep(220);
  await sleep(260);
  await run('window.__cb.resetEvents(); true');
}

async function closeMenu() {
  await keyTap('Escape', 'Escape', 27, 0);
  await sleep(90);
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
      activeId: 'ctrl',
      teams: [{ id: 'ctrl', name: '多选测试', members: ${JSON.stringify(TEAM)} }]
    }));
    localStorage.setItem('wuthering_axis_team_axes_v1', JSON.stringify({ ctrl: ${JSON.stringify(AXIS)} }));
    return true;
  })()`);
  const loaded = new Promise(resolve => win.webContents.once('did-finish-load', resolve));
  win.webContents.reload();
  await loaded;
  if (!await waitFor("typeof StepBatchMenu !== 'undefined' && document.querySelectorAll('.lane-step').length === 8", 15000)) {
    throw new Error('分轨样例未就绪');
  }
  await run(HELPER_SOURCE);
  win.setIgnoreMouseEvents(true);
  await sleep(260);

  /* ============================================================
   * 一、Ctrl 多选
   * ============================================================ */
  console.log('\n一、按住 Ctrl 左键点击多个图标多选');
  await ensureCdp();
  await resetAxis();
  // 首次附加调试器可能引发布局更新。等待图标连续两帧可命中再发送第一组真实鼠标事件。
  if (!await waitFor(`(async () => {
    const first = window.__cb.stepCenter(0, 'loop');
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    const p = window.__cb.stepCenter(0, 'loop');
    return first && p && p.x === first.x && p.y === first.y &&
      !!document.elementFromPoint(p.x, p.y)?.closest('.tl-step[data-index="0"][data-segment="loop"]');
  })()`, 5000)) throw new Error('首步图标未稳定或被遮挡');
  const beforeSel = await snap();
  await ctrlClick(0);
  const sel1 = await snap();
  await ctrlClick(1);
  await ctrlClick(5);
  const sel3 = await snap();
  await ctrlClick(1);
  const sel2 = await snap();
  await ctrlClick(1);
  await shiftClick(2);
  const sel4 = await snap();
  await ctrlClick(2);
  const sel3b = await snap();
  check('Ctrl 左键点击多个图标累加多选，再次点击取消，Shift 多选仍兼容',
    sel1.selection.join() === 'loop:0' && sel1.barOn && sel1.barCount === '已选 1 步' &&
    sel3.selection.join() === 'loop:0,loop:1,loop:5' && sel3.barCount === '已选 3 步' &&
    sel3.selectedCards === 3 && sel3.canUndo === false && sel3.revision === beforeSel.revision &&
    sel2.selection.join() === 'loop:0,loop:5' && sel2.barCount === '已选 2 步' &&
    sel4.selection.join() === 'loop:0,loop:1,loop:2,loop:5' && sel4.barCount === '已选 4 步' &&
    sel3b.selection.join() === 'loop:0,loop:1,loop:5' && sel3b.barCount === '已选 3 步' &&
    sel3b.events === 0 && sel3b.writes.saves === 0 && sel3b.writes.raw === 0,
    JSON.stringify({ sel1: sel1.selection, sel3: sel3.selection, sel2: sel2.selection, sel4: sel4.selection }));

  /* ============================================================
   * 二、右键批量菜单与批量更换图标
   * ============================================================ */
  console.log('\n二、右键多选图标：批量菜单与一起更换图标');
  await resetAxis();
  await ctrlClick(0);
  await ctrlClick(1);
  await ctrlClick(5);
  await run('window.__cb.resetEvents(); true');
  await rightClick(1);
  const menu = await snap();
  check('右键多选集合中的图标打开批量菜单（更换图标 / 批量耗时 / 批量批注 / 删除所选）',
    menu.menu.on && menu.menu.acts.join() === 'variant,duration,hint,delete' &&
    menu.menu.labels.join() === '更换图标,批量耗时,批量批注,删除所选' &&
    menu.menu.head === '已选 3 步 · 批量操作' &&
    menu.menu.allHit && menu.menu.inside && menu.menu.activeAct === 'variant' &&
    menu.selection.join() === 'loop:0,loop:1,loop:5' && menu.barCount === '已选 3 步' &&
    !menu.submenu.open && menu.events === 0,
    JSON.stringify({ menu: menu.menu, sel: menu.selection }));
  await clickMenuAct('variant');
  const sub = await snap();
  check('批量更换图标子面板：同一角色同技能形态选项、基础形态当前勾选、标明已选 3 步',
    sub.submenu.open && sub.submenu.ariaLabel === '更换图标（已选 3 步）' &&
    sub.submenu.keys.join() === ',ultimate2,ultimate3' &&
    sub.submenu.labels.join() === '共鸣解放,共鸣解放二段,共鸣解放三段' &&
    sub.submenu.checked.join() === 'true,false,false' &&
    sub.submenu.currentKeys.join() === '' && sub.submenu.allHit && sub.submenu.inside &&
    sub.menu.on && sub.selection.join() === 'loop:0,loop:1,loop:5',
    JSON.stringify(sub.submenu));
  await clickSubKey('ultimate2');
  await sleep(360);
  const changed = await snap();
  const variants = [0, 1, 5].map(i => changed.steps.loop[i]);
  const others = [2, 3, 4, 6, 7].map(i => changed.steps.loop[i]);
  check('批量更换图标一次写入 3 步并保留选区 / 其它步骤，一次撤销一次通知',
    variants.every(s => s.variant === 'ultimate2' && s.action === 'ultimate') &&
    variants.map(s => s.id).join() === 'l0,l1,l5' &&
    others.every(s => !Object.prototype.hasOwnProperty.call(s, 'variant')) &&
    changed.selection.join() === 'loop:0,loop:1,loop:5' && changed.barOn && changed.barCount === '已选 3 步' &&
    changed.selectedCards === 3 && !changed.menu.on && !changed.submenu.open &&
    changed.canUndo === true && changed.nonViewEvents === 1 &&
    changed.toast.includes('已将 3 步更换为「共鸣解放二段」') &&
    (await run('window.__cb.imgSrc(0)')).endsWith('assets/skills/augusta/ultimate2.png') &&
    (await run('window.__cb.imgSrc(1)')).endsWith('assets/skills/augusta/ultimate2.png') &&
    (await run('window.__cb.imgSrc(5)')).endsWith('assets/skills/augusta/ultimate2.png'),
    JSON.stringify({ variants: variants.map(s => s.variant), sel: changed.selection, toast: changed.toast, ev: changed.nonViewEvents }));
  await keyTap('z', 'KeyZ', 90, 2);
  await sleep(220);
  const undone = await snap();
  check('一次 Ctrl+Z 恢复 3 步基础形态与图标',
    [0, 1, 5].every(i => !Object.prototype.hasOwnProperty.call(undone.steps.loop[i], 'variant')) &&
    (await run('window.__cb.imgSrc(0)')).endsWith('assets/skills/augusta/ultimate.png') &&
    undone.canRedo === true);
  await keyTap('z', 'KeyZ', 90, 2 | 8);
  await sleep(220);
  const redone = await snap();
  check('重做再次整批应用 ultimate2',
    [0, 1, 5].every(i => redone.steps.loop[i].variant === 'ultimate2'));
  await keyTap('z', 'KeyZ', 90, 2);
  await sleep(200);

  // 混合当前形态 → 子面板无当前项；批量恢复基础形态
  await resetAxis();
  await run(`Timeline.setStepVariant('loop', 0, 'ultimate2'); Timeline.clearSelection(); true`);
  await sleep(160);
  await run('window.__cb.resetEvents(); true');
  await ctrlClick(0);
  await ctrlClick(1);
  await rightClick(0);
  await clickMenuAct('variant');
  const mixedSub = await snap();
  check('所选步骤形态不一致时子面板不标当前项',
    mixedSub.submenu.open && mixedSub.submenu.keys.join() === ',ultimate2,ultimate3' &&
    mixedSub.submenu.currentKeys.length === 0 &&
    mixedSub.submenu.checked.join() === 'false,false,false',
    JSON.stringify(mixedSub.submenu));
  await clickSubKey('');
  await sleep(380);
  const restored = await snap();
  check('批量点基础图标恢复全部所选步骤并清除 variant 字段',
    !Object.prototype.hasOwnProperty.call(restored.steps.loop[0], 'variant') &&
    !Object.prototype.hasOwnProperty.call(restored.steps.loop[1], 'variant') &&
    restored.selection.join() === 'loop:0,loop:1' &&
    restored.toast.includes('已恢复 1 步基础图标') && restored.nonViewEvents === 1,
    JSON.stringify({ toast: restored.toast, sel: restored.selection }));
  await keyTap('z', 'KeyZ', 90, 2);
  await sleep(200);
  check('撤销恢复混合原形态', (await run('window.__cb.step(0)')).variant === 'ultimate2' &&
    !Object.prototype.hasOwnProperty.call(await run('window.__cb.step(1)'), 'variant'));

  // 不同角色 / 技能不提供批量更换图标
  await resetAxis();
  await ctrlClick(0);
  await ctrlClick(4);
  await rightClick(0);
  const incompatible = await snap();
  check('所选步骤为不同角色 / 技能时批量菜单不提供更换图标，但可批量耗时 / 批注 / 删除',
    incompatible.menu.on && incompatible.menu.acts.join() === 'duration,hint,delete' &&
    incompatible.menu.labels.join() === '批量耗时,批量批注,删除所选' &&
    incompatible.menu.head === '已选 2 步 · 批量操作' &&
    incompatible.selection.join() === 'loop:0,loop:4',
    JSON.stringify(incompatible.menu));
  await closeMenu();

  // 右键未选中步骤保持原单击菜单且不清空现有多选
  await resetAxis();
  await ctrlClick(0);
  await ctrlClick(1);
  await ctrlClick(5);
  await rightClick(2);
  const unselectedMenu = await snap();
  check('多选后右键未选中步骤仍按原单击菜单处理，保留现有多选',
    unselectedMenu.menu.on && unselectedMenu.menu.head === '' &&
    unselectedMenu.menu.acts.join() === 'variant,split,duration,hint,delete' &&
    unselectedMenu.menu.labels.join() === '更换图标,从该步拆分,耗时,批注,删除步骤' &&
    unselectedMenu.selection.join() === 'loop:0,loop:1,loop:5' &&
    unselectedMenu.barCount === '已选 3 步',
    JSON.stringify({ menu: unselectedMenu.menu, sel: unselectedMenu.selection }));
  await closeMenu();
  await run('window.__cb.clearSel(); true');
  await sleep(100);
  await ctrlClick(0);
  await rightClick(0);
  const singleMenu = await snap();
  check('仅选中一步时右键仍为原五项单击菜单',
    singleMenu.menu.on && singleMenu.menu.head === '' &&
    singleMenu.menu.acts.join() === 'variant,split,duration,hint,delete' &&
    singleMenu.menu.labels.join() === '更换图标,从该步拆分,耗时,批注,删除步骤' &&
    singleMenu.selection.join() === 'loop:0',
    JSON.stringify(singleMenu.menu));
  await closeMenu();

  /* ============================================================
   * 三、批量耗时
   * ============================================================ */
  console.log('\n三、批量耗时 / 批量批注 / 批量删除');
  await resetAxis();
  await ctrlClick(0);
  await ctrlClick(3);
  await ctrlClick(7);
  await run('window.__cb.resetEvents(); true');
  await rightClick(0);
  await clickMenuAct('duration');
  const durationDialog = await snap();
  check('批量耗时弹窗一次设置所选步数与首步默认值',
    durationDialog.dialog.open && durationDialog.dialog.title === '批量设置耗时' &&
    durationDialog.dialog.message.includes('批量设置 3 步耗时') &&
    durationDialog.dialog.input === '2.8' &&
    durationDialog.selection.join() === 'loop:0,loop:3,loop:7',
    JSON.stringify(durationDialog.dialog));
  await run("window.__cb.setDialogValue('1.2'); window.__cb.clickDialog(true); true");
  await sleep(420);
  const durations = await snap();
  check('批量耗时一次写入 3 步（含切人 / 不同角色），保留选区与一次撤销',
    durations.steps.loop[0].duration === 1.2 && durations.steps.loop[3].duration === 1.2 &&
    durations.steps.loop[7].duration === 1.2 && durations.steps.loop[1].duration === 2.8 &&
    durations.steps.loop[2].duration === 0.3 && durations.steps.loop[4].duration === 1.6 &&
    durations.steps.loop[6].duration === 0.5 &&
    durations.selection.join() === 'loop:0,loop:3,loop:7' &&
    durations.barCount === '已选 3 步' && durations.nonViewEvents === 1 &&
    durations.toast.includes('已将 3 步耗时设为 1.2s'),
    JSON.stringify({ d: durations.steps.loop.map(s => s.duration), toast: durations.toast }));
  await keyTap('z', 'KeyZ', 90, 2);
  await sleep(220);
  const durationsUndo = await snap();
  check('一次撤销恢复三步原耗时',
    durationsUndo.steps.loop[0].duration === 2.8 && durationsUndo.steps.loop[3].duration === 0.5 &&
    durationsUndo.steps.loop[7].duration === 0.3);

  // 取消 / 非法输入不改动
  await resetAxis();
  await ctrlClick(0);
  await ctrlClick(1);
  await rightClick(0);
  await clickMenuAct('duration');
  await sleep(120);
  await run('window.__cb.clickDialog(false); true');
  await sleep(140);
  const cancelDur = await snap();
  check('取消批量耗时弹窗不改动步骤并保留选区',
    cancelDur.steps.loop[0].duration === 2.8 && cancelDur.steps.loop[1].duration === 2.8 &&
    cancelDur.selection.join() === 'loop:0,loop:1' && cancelDur.nonViewEvents === 0);
  await rightClick(0);
  await clickMenuAct('duration');
  await sleep(120);
  await run("window.__cb.setDialogValue('abc'); window.__cb.clickDialog(true); true");
  await sleep(160);
  const badDur = await snap();
  check('批量耗时非法输入提示范围且不改步骤',
    badDur.steps.loop[0].duration === 2.8 && badDur.toast.includes('0.1 – 60') &&
    badDur.selection.join() === 'loop:0,loop:1');

  /* ============================================================
   * 四、批量批注（含 params 同步与清除）
   * ============================================================ */
  await resetAxis();
  await ctrlClick(0);
  await ctrlClick(1);
  await ctrlClick(5);
  await run('window.__cb.resetEvents(); true');
  await rightClick(0);
  await clickMenuAct('hint');
  const hintDialog = await snap();
  check('批量批注弹窗在混合批注时默认空值',
    hintDialog.dialog.open && hintDialog.dialog.title === '批量批注' &&
    hintDialog.dialog.message.includes('批量批注（3 步') && hintDialog.dialog.input === '',
    JSON.stringify(hintDialog.dialog));
  await run("window.__cb.setDialogValue('等冷却'); window.__cb.clickDialog(true); true");
  await sleep(420);
  const hinted = await snap();
  check('批量批注一次写入 3 步并同步已有 params.hint，保留选区',
    hinted.steps.loop[0].hint === '等冷却' && hinted.steps.loop[1].hint === '等冷却' &&
    hinted.steps.loop[5].hint === '等冷却' && hinted.steps.loop[5].params &&
    hinted.steps.loop[5].params.hint === '等冷却' &&
    hinted.steps.loop[0].params === undefined && hinted.steps.loop[1].params === undefined &&
    hinted.selection.join() === 'loop:0,loop:1,loop:5' && hinted.nonViewEvents === 1 &&
    hinted.toast.includes('已为 3 步保存批注'),
    JSON.stringify({ hints: hinted.steps.loop.map(s => s.hint), toast: hinted.toast }));
  await keyTap('z', 'KeyZ', 90, 2);
  await sleep(220);
  const hintedUndo = await snap();
  check('一次撤销恢复批注与 params 原状态',
    hintedUndo.steps.loop[0].hint === undefined && hintedUndo.steps.loop[1].hint === undefined &&
    hintedUndo.steps.loop[5].hint === undefined && hintedUndo.steps.loop[5].params.hint === '旧批注');

  await resetAxis();
  await ctrlClick(0);
  await ctrlClick(1);
  await ctrlClick(5);
  await rightClick(0);
  await clickMenuAct('hint');
  await sleep(120);
  await run("window.__cb.setDialogValue('统一'); window.__cb.clickDialog(true); true");
  await sleep(360);
  await rightClick(0);
  await clickMenuAct('hint');
  const clearDialog = await snap();
  await run("window.__cb.setDialogValue(''); window.__cb.clickDialog(true); true");
  await sleep(420);
  const cleared = await snap();
  check('全部批注一致时默认回填，留空批量清除顶层与 params.hint',
    clearDialog.dialog.open && clearDialog.dialog.input === '统一' &&
    cleared.steps.loop[0].hint === undefined && cleared.steps.loop[1].hint === undefined &&
    cleared.steps.loop[5].hint === undefined &&
    cleared.steps.loop[5].params && !Object.prototype.hasOwnProperty.call(cleared.steps.loop[5].params, 'hint') &&
    cleared.selection.join() === 'loop:0,loop:1,loop:5' &&
    cleared.toast.includes('已清除 3 步批注'),
    JSON.stringify({ dialog: clearDialog.dialog, cleared: cleared.steps.loop[5].params, toast: cleared.toast }));

  /* ============================================================
   * 五、批量删除 / 跨段 / 扁平视图
   * ============================================================ */
  await resetAxis();
  await ctrlClick(1);
  await ctrlClick(4);
  await run('window.__cb.resetEvents(); true');
  await rightClick(1);
  await clickMenuAct('delete');
  await sleep(420);
  const deleted = await snap();
  check('批量删除所选 2 步一次完成并清空选区，启动轴不变',
    deleted.steps.loop.length === 6 &&
    deleted.steps.loop.map(s => s.id).join() === 'l0,l2,l3,l5,l6,l7' &&
    deleted.steps.startup.length === 1 && deleted.selection.length === 0 && !deleted.barOn &&
    deleted.nonViewEvents === 1 && deleted.toast.includes('已删除所选 2 步（Ctrl+Z 可撤销）'),
    JSON.stringify({ ids: deleted.steps.loop.map(s => s.id), toast: deleted.toast }));
  await keyTap('z', 'KeyZ', 90, 2);
  await sleep(220);
  const delUndo = await snap();
  check('一次撤销恢复被删 2 步原位置与内容',
    JSON.stringify(delUndo.steps.loop) === JSON.stringify(AXIS.loopSteps) &&
    delUndo.steps.startup.length === 1);

  // 跨段批量耗时
  await resetAxis();
  await run(`document.querySelector('.seg-btn[data-segment="startup"]').click(); true`);
  await sleep(180);
  await ctrlClick(0, 'startup');
  await run(`document.querySelector('.seg-btn[data-segment="loop"]').click(); true`);
  await sleep(180);
  await ctrlClick(0, 'loop');
  const crossSel = await snap();
  await run('window.__cb.resetEvents(); true');
  await rightClick(0, 'loop');
  const crossMenu = await snap();
  await clickMenuAct('duration');
  await sleep(120);
  await run("window.__cb.setDialogValue('0.9'); window.__cb.clickDialog(true); true");
  await sleep(420);
  const crossDone = await snap();
  check('启动轴 + 循环轴跨段多选后右键批量耗时，一次撤销恢复两段',
    crossSel.selection.join() === 'loop:0,startup:0' && crossSel.barCount === '已选 2 步' &&
    crossMenu.menu.on && crossMenu.menu.head === '已选 2 步 · 批量操作' &&
    crossMenu.menu.acts.join() === 'duration,hint,delete' &&
    crossDone.steps.startup[0].duration === 0.9 && crossDone.steps.loop[0].duration === 0.9 &&
    crossDone.selection.join() === 'loop:0,startup:0' && crossDone.nonViewEvents === 1,
    JSON.stringify({ sel: crossSel.selection, menu: crossMenu.menu, d: [crossDone.steps.startup[0].duration, crossDone.steps.loop[0].duration] }));
  await keyTap('z', 'KeyZ', 90, 2);
  await sleep(220);
  const crossUndo = await snap();
  check('跨段批量修改一次撤销同时恢复两段',
    crossUndo.steps.startup[0].duration === 0.5 && crossUndo.steps.loop[0].duration === 2.8);

  for (const [mode, label] of Object.entries({ flat: '扁平', keys: '按键谱', time: '时间轴' })) {
    await resetAxis();
    await run(`document.querySelector('#mode-toggle [data-mode="${mode}"]').click(); true`);
    await sleep(240);
    await ctrlClick(0);
    await ctrlClick(1);
    await rightClick(1);
    const s = await snap();
    check(label + '视图同样支持 Ctrl 多选与右键批量菜单',
      s.selection.join() === 'loop:0,loop:1' && s.barCount === '已选 2 步' &&
      s.menu.on && s.menu.head === '已选 2 步 · 批量操作' &&
      s.menu.acts.join() === 'variant,duration,hint,delete',
      JSON.stringify({ sel: s.selection, menu: s.menu }));
    await closeMenu();
  }
  await run(`document.querySelector('#mode-toggle [data-mode="lanes"]').click(); true`);
  await sleep(220);

  check('运行期间无未处理的页面脚本错误', pageErrors.length === 0, pageErrors.join(' | '));

  console.log('\n' + '-'.repeat(56));
  console.log(`Ctrl 多选与右键批量操作集成测试: ${pass + fail} 项 · 通过 ${pass} · 失败 ${fail}`);
  console.log('临时目录: ' + TMP);
  console.log('-'.repeat(56));
}

const watchdog = setTimeout(() => {
  console.error('\n✗ 测试超时（240s）');
  app.exit(1);
}, 240000);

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
