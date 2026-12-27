/* ============================================================
 * Electron 集成测试 · 1.1.0 E1 按键谱与 E2 警告定位
 *
 * 覆盖: 按键谱分组与定位（重复出场 / 连续普攻 / 重击 / 双键闪避 /
 *       自定义键 / F10 / 注释 / 缺包）、分轨 ↔ 按键谱往返（选区 / 指针 /
 *       历史 / 草稿 / 浮窗推送增量 0）、经典布局回退与恢复、搜索与多选、
 *       旧 DOM 与滚动容器清理；警告段内定位、跨段冷却冲突、插入 / 撤销 /
 *       重做 / 修正间隔、缺包与无效目标区分、角色包恢复、队伍级警告无跳转、
 *       200 步虚拟末步定位、两种尺寸四张截图。
 *
 * 运行: electron tests/e2e/editor-keys-warnings.test.js
 *      可选 E1E2_SCREENSHOT_DIR=docs/1.1.0 输出 e1-keys-*.png / e2-warning-*.png。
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
const withPageFocus = require('./with-page-focus.js');

const ROOT = path.resolve(__dirname, '..', '..');
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'wwaxis-e1e2-e2e-'));
app.commandLine.appendSwitch('force-device-scale-factor', '1');
// 遮挡测试窗口时仍需按帧派发滚动事件和更新虚拟分组。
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

/* ---------- 可控桌面桥替身（含角色包列表） ---------- */

const PRELOAD_SOURCE = `
const state = { calls: [], packs: [], visible: false };
window.__d2Desktop = {
  calls: state.calls,
  axisCalls: () => state.calls.filter(c => c[0] === 'updateAxis').map(c => c[1]),
  overlayCalls: () => state.calls.filter(c => c[0] === 'showOverlay' || c[0] === 'hideOverlay'),
  setPacks: list => { state.packs = Array.isArray(list) ? list : []; },
  setVisible: visible => { state.visible = visible; },
  triggerFocus: () => window.dispatchEvent(new Event('focus'))
};
window.wwDesktop = {
  updateAxis(axis) {
    state.calls.push(['updateAxis', JSON.parse(JSON.stringify(axis))]);
    return true;
  },
  showOverlay(axis) {
    state.visible = true;
    state.calls.push(['showOverlay', JSON.parse(JSON.stringify(axis))]);
    return Promise.resolve(true);
  },
  hideOverlay() {
    state.visible = false;
    state.calls.push(['hideOverlay']);
    return Promise.resolve(true);
  },
  getOverlayStatus() {
    state.calls.push(['getOverlayStatus']);
    return Promise.resolve({ visible: state.visible, editing: false });
  },
  getRecordStatus() { return Promise.resolve({ recording: false }); },
  onRecordDone() {},
  packs: {
    list() {
      state.calls.push(['packsList']);
      return Promise.resolve({ ok: true, packs: state.packs });
    },
    import() { return Promise.resolve({ ok: false, canceled: true }); },
    openFolder() { return Promise.resolve({ ok: false }); }
  }
};
`;
const preloadPath = path.join(TMP, 'e12-preload.js');
fs.writeFileSync(preloadPath, PRELOAD_SOURCE, 'utf8');

/* ---------- 通用样例 ---------- */

const skill = (charId, action, extra) => Object.assign({
  type: 'skill', charId, action: action || 'normal'
}, extra || {});
const swap = (to, extra) => Object.assign({ type: 'switch', to }, extra || {});
const note = (text, extra) => Object.assign({ type: 'note', text }, extra || {});

function sampleAxis() {
  return {
    loop: true,
    loopCount: 2,
    variables: {},
    conditions: [],
    settings: {},
    startupSteps: ['normal', 'resonance', 'echo', 'ultimate'].map(a => skill('shorekeeper', a)),
    loopSteps: [
      swap('shorekeeper'),
      skill('shorekeeper', 'resonance'),
      skill('shorekeeper', 'ultimate'),
      swap('sanhua'),
      skill('sanhua', 'resonance'),
      skill('sanhua', 'ultimate'),
      swap('camellya'),
      skill('camellya', 'resonance'),
      skill('camellya', 'echo'),
      skill('camellya', 'ultimate')
    ]
  };
}

const SAMPLE = sampleAxis();

function richAxis() {
  return {
    loop: true, loopCount: 0, variables: {}, conditions: [], settings: {},
    startupSteps: [note('起始'), skill('shorekeeper', 'normal')],
    loopSteps: [
      skill('camellya', 'normal'),
      skill('camellya', 'normal'),
      skill('camellya', 'heavy', { holdMs: 350, duration: 0.8 }),
      skill('camellya', 'dodge'),
      skill('camellya', 'resonance', {
        params: { duration: 1.4, hint: '旧提示', input: 'KeyT' },
        anchor: 'a1', condition: 'c1'
      }),
      note('等声骸结束'),
      swap('sanhua', { input: 'KeyG' }),
      skill('sanhua', 'resonance'),
      swap('camellya'),
      skill('camellya', 'normal'),
      skill('camellya', 'resonance', { input: 'F10' }),
      swap('ghost-x'),
      skill('ghost-x', 'resonance')
    ]
  };
}

/* ---------- 页面工具注入 ---------- */

const seedSource = axis => `
(() => {
  localStorage.clear();
  localStorage.setItem('wwaxis_editor_layout', 'studio');
  localStorage.setItem('wwaxis-first-run-v1', '1');
  localStorage.setItem('wuthering_axis_teams_v1', JSON.stringify({
    activeId: 'sample',
    teams: [{ id: 'sample', name: '椿散守', members: ['camellya', 'sanhua', 'shorekeeper'] }]
  }));
  localStorage.setItem('wuthering_axis_team_axes_v1', JSON.stringify({ sample: ${JSON.stringify(axis)} }));
  return true;
})()`;

const SPY_SOURCE = `
(() => {
  const orig = Storage.saveDraft;
  window.__d2Draft = { saves: [], raw: [] };
  Storage.saveDraft = function (data) {
    window.__d2Draft.saves.push(JSON.parse(JSON.stringify(data)));
    return orig.call(this, data);
  };
  const proto = Object.getPrototypeOf(localStorage);
  const setItem = proto.setItem;
  proto.setItem = function (key, value) {
    if (key !== 'wwaxis_editor_layout') window.__d2Draft.raw.push(key);
    return setItem.call(this, key, value);
  };
  window.__d2ResetWrites = () => {
    window.__d2Draft.saves.length = 0;
    window.__d2Draft.raw.length = 0;
  };
  window.__d2Writes = () => JSON.parse(JSON.stringify(window.__d2Draft));
  return true;
})()`;

const helperSource = axis => `
(() => {
  window.__d2Orig = ${JSON.stringify(axis)};
  window.__d2Wait = ms => new Promise(r => setTimeout(r, ms));
  window.__d2Snap = () => JSON.stringify({
    startup: Timeline.getStartupSteps(),
    loop: Timeline.getLoopSteps(),
    active: Timeline.getActive(),
    cs: Timeline.cursorIndex('startup'),
    cl: Timeline.cursorIndex('loop'),
    sel: Timeline.getSelection(),
    canUndo: Timeline.canUndo(),
    canRedo: Timeline.canRedo()
  });
  window.__d2AxisOnly = () => JSON.stringify({
    startup: Timeline.getStartupSteps(), loop: Timeline.getLoopSteps(),
    canUndo: Timeline.canUndo(), canRedo: Timeline.canRedo()
  });
  window.__d2Seg = seg => {
    document.querySelector('.seg-btn[data-segment="' + seg + '"]').click();
    return true;
  };
  window.__d2Mode = mode => {
    document.querySelector('#mode-toggle [data-mode="' + mode + '"]').click();
    return true;
  };
  window.__d2ClickLane = (index, shift) => {
    const el = document.querySelector('.lane-step[data-index="' + index + '"]');
    if (!el) throw new Error('分轨步卡未挂载: ' + index);
    el.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, shiftKey: !!shift }));
    return true;
  };
  window.__d2ClickKey = (index, shift) => {
    const el = document.querySelector('.keys-step[data-index="' + index + '"]');
    if (!el) throw new Error('按键谱步卡未挂载: ' + index);
    el.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, shiftKey: !!shift }));
    return true;
  };
  window.__d2Key = (target, key, init) => target.dispatchEvent(new KeyboardEvent('keydown',
    Object.assign({ key: key, bubbles: true, cancelable: true }, init || {})));
  window.__d2Search = value => {
    const input = document.getElementById('ae-step-search');
    input.value = value;
    input.dispatchEvent(new Event('input', { bubbles: true }));
    return true;
  };
  window.__d2Calls = () => JSON.parse(JSON.stringify(window.__d2Desktop.calls));
  window.__d2OverlayCounts = () => {
    const calls = window.__d2Desktop.calls;
    return {
      updateAxis: calls.filter(c => c[0] === 'updateAxis').length,
      showOverlay: calls.filter(c => c[0] === 'showOverlay').length,
      hideOverlay: calls.filter(c => c[0] === 'hideOverlay').length
    };
  };
  window.__d2OpenWarnings = () => {
    const btn = document.querySelector('.tl-summary .sum-warn');
    if (btn) btn.click();
    return !!btn;
  };
  window.__d2WarnState = () => ({
    summary: document.querySelector('.tl-summary .sum-warn b')?.textContent || '',
    title: document.querySelector('.tl-summary .sum-warn')?.title || '',
    panel: document.querySelectorAll('#panel-warnings .warning-item').length,
    links: document.querySelectorAll('#panel-warnings button.warning-link').length,
    items: [...document.querySelectorAll('#panel-warnings .warning-item')].map(el => ({
      seg: el.dataset.segment || '', index: el.dataset.index === undefined ? -1 : Number(el.dataset.index),
      loc: el.querySelector('.warning-loc')?.textContent || '',
      msg: el.querySelector('.warning-msg')?.textContent || '',
      cls: el.className
    })),
    marked: [...document.querySelectorAll('.tl-step.has-warning')].map(el =>
      el.dataset.segment + ':' + el.dataset.index).sort(),
    badges: document.querySelectorAll('.tl-step .step-warn-badge').length
  });
  return true;
})()`;

let win = null;
const run = code => win.webContents.executeJavaScript(code);

async function waitFor(script, timeout = 12000) {
  const started = Date.now();
  let last = null;
  while (Date.now() - started < timeout) {
    try {
      last = await run(script);
      if (last) return last;
    } catch (err) {
      last = err.message;
    }
    await sleep(100);
  }
  return last;
}

async function waitReady() {
  return waitFor(`(() => {
    if (typeof AppRecorder === 'undefined' || typeof StepWarnings === 'undefined') return false;
    if (typeof TimelineKeys === 'undefined' || typeof TimelineKeysView === 'undefined') return false;
    if (!window.__d2Desktop) return false;
    if (document.querySelectorAll('.char-item').length === 0) return false;
    const box = document.getElementById('timeline-container');
    return !!box && box.childElementCount > 0;
  })()`, 15000);
}

async function reloadPage() {
  const loaded = new Promise(resolve => win.webContents.once('did-finish-load', resolve));
  win.webContents.reload();
  await loaded;
  if (!await waitReady()) throw new Error('页面重载后未就绪');
  await sleep(430);
}

async function installHelpers(axis) {
  await run(SPY_SOURCE);
  await run(helperSource(axis));
  await run('window.__d2ResetWrites(); true');
}

async function seedAndReload(axis) {
  await run(seedSource(axis));
  await reloadPage();
  await installHelpers(axis);
}

/* ---------- 主流程 ---------- */

async function main() {
  win = new BrowserWindow({
    width: 1180,
    height: 760,
    useContentSize: true,
    frame: false,
    show: true,
    backgroundColor: '#f4f6fa',
    webPreferences: {
      contextIsolation: false,
      sandbox: false,
      spellcheck: false,
      backgroundThrottling: false,
      preload: preloadPath
    }
  });
  // 点击均由页面脚本发出，隔离桌面上的物理鼠标输入。
  win.setIgnoreMouseEvents(true);
  win.show();
  win.webContents.on('console-message', (event) => {
    const level = event && event.level;
    const message = event && event.message ? event.message : String(event);
    if ((level === 'error' || level === 3) && !/frame-ancestors/.test(message)) pageErrors.push(message);
  });
  await win.loadFile(path.join(ROOT, 'index.html'));
  if (!await waitFor("typeof Timeline !== 'undefined' && typeof AppRecorder !== 'undefined'")) {
    throw new Error('初始页面未就绪');
  }
  await seedAndReload(SAMPLE);

  /* ---------- 1. 警告口径与步骤定位 ---------- */

  console.log('\n警告口径与步骤定位（通用样例）');
  const initialWarn = await run(`(async () => {
    window.__d2OpenWarnings();
    await window.__d2Wait(120);
    const state = window.__d2WarnState();
    return {
      state,
      active: Timeline.getActive(),
      cursor: Timeline.cursorIndex('loop'),
      panelTab: document.querySelector('.inspector-tab.active')?.dataset.tab || '',
      startupWarnings: window.__d2WarnState().marked.filter(x => x.startsWith('startup:'))
    };
  })()`);
  check('样例摘要、警告面板与步骤标记同口径：1 条共鸣解放冷却警告位于循环第 3 步',
    initialWarn.state.summary === '1' && initialWarn.state.panel === 1 &&
    initialWarn.state.links === 1 && initialWarn.state.marked.join() ===
      'loop:2' && initialWarn.state.badges === 1 &&
    initialWarn.startupWarnings.length === 0,
    JSON.stringify(initialWarn.state));
  const warnText = JSON.stringify(initialWarn.state.items);
  check('警告按段与段内步号显示，仅保留共鸣解放冷却且不再出现变奏提示',
    initialWarn.state.items.length === 1 &&
    initialWarn.state.items.some(w => w.seg === 'loop' && w.index === 2 && w.loc === '循环轴 第 3 步' &&
      w.msg.includes('守岸人') && w.msg.includes('共鸣解放') && w.msg.includes('还需冷却 20.1 秒')) &&
    !warnText.includes('未满变奏') && !warnText.includes('协奏技能') &&
    !warnText.includes('第 8 步') && !warnText.includes('第 11 步') &&
    initialWarn.state.title.includes('循环轴 第 3 步'),
    warnText);

  const locateWarn = await run(`(async () => {
    const before = window.__d2AxisOnly();
    window.__d2ResetWrites();
    const callsBefore = window.__d2OverlayCounts();
    const btn = document.querySelector('#panel-warnings button.warning-link[data-segment="loop"][data-index="2"]');
    if (!btn) return { missing: true };
    btn.click();
    await window.__d2Wait(120);
    const row = document.querySelector('.current .lane-step');
    return {
      missing: false,
      active: Timeline.getActive(),
      cursor: Timeline.cursorIndex('loop'),
      indexText: document.querySelector('.se-index')?.textContent || '',
      name: document.querySelector('.se-name')?.textContent || '',
      barHidden: document.getElementById('step-edit').hidden,
      panelTab: document.querySelector('.inspector-tab.active')?.dataset.tab || '',
      rowIndex: row ? row.dataset.index : null,
      marked: document.querySelector('.lane-step[data-index="2"]')?.classList.contains('has-warning'),
      sameAxis: window.__d2AxisOnly() === before,
      canUndo: Timeline.canUndo(),
      writes: window.__d2Writes(),
      overlayDelta: {
        updateAxis: window.__d2OverlayCounts().updateAxis - callsBefore.updateAxis,
        showOverlay: window.__d2OverlayCounts().showOverlay - callsBefore.showOverlay,
        hideOverlay: window.__d2OverlayCounts().hideOverlay - callsBefore.hideOverlay
      }
    };
  })()`);
  check('点击步骤级警告切段、滚动定位、选中并刷新详情与编辑条，不写轴/历史/草稿/浮窗',
    !locateWarn.missing && locateWarn.active === 'loop' && locateWarn.cursor === 2 &&
    locateWarn.indexText === '3 / 10' && locateWarn.name.includes('守岸人') &&
    locateWarn.barHidden === false && locateWarn.panelTab === 'step' &&
    locateWarn.rowIndex === '2' && locateWarn.marked === true &&
    locateWarn.sameAxis && !locateWarn.canUndo &&
    locateWarn.writes.saves.length === 0 && locateWarn.writes.raw.length === 0 &&
    locateWarn.overlayDelta.updateAxis === 0 && locateWarn.overlayDelta.showOverlay === 0 &&
    locateWarn.overlayDelta.hideOverlay === 0, JSON.stringify(locateWarn));

  /* ---------- 2. E1 按键谱视图 ---------- */

  console.log('\n按键谱视图与分轨往返');
  const keysBase = await run(`(async () => {
    window.__d2Desktop.setVisible(true);
    await AppOverlay.refreshOverlayStatus();
    window.__d2Mode('keys');
    await window.__d2Wait(160);
    const box = document.getElementById('timeline-container');
    const board = box.querySelector('.keys-board');
    const groups = [...box.querySelectorAll('.keys-group')];
    const chips = [...box.querySelectorAll('.keys-step')];
    return {
      view: Timeline.getViewMode(),
      mode: box.classList.contains('show-keys'),
      keysButtonActive: document.querySelector('#mode-toggle [data-mode="keys"]').classList.contains('active'),
      groups: groups.map(g => g.dataset.charId),
      groupNames: groups.map(g => g.querySelector('.keys-name')?.textContent || ''),
      groupIndices: groups.map(g => [...g.querySelectorAll('.keys-step')].map(c => Number(c.dataset.index))),
      chips: chips.length,
      chipSegments: chips.every(c => c.dataset.segment === 'loop'),
      keys: chips.map(c => c.querySelector('.keys-keycap')?.textContent || ''),
      labels: chips.map(c => c.querySelector('.keys-action')?.textContent || ''),
      warningKeys: [...box.querySelectorAll('.keys-step.has-warning')].map(c => c.dataset.index).sort(),
      summary: box.querySelector('.sum-warn b')?.textContent || '',
      emptyHidden: !box.querySelector('.keys-empty')
    };
  })()`);
  check('按键谱按出场顺序显示守岸人 / 散华 / 椿三组，切人键归目标组，步骤索引与原轴一致',
    keysBase.view === 'keys' && keysBase.mode && keysBase.keysButtonActive &&
    keysBase.groups.join() === 'shorekeeper,sanhua,camellya' &&
    keysBase.groupNames.join() === '守岸人,散华,椿' &&
    JSON.stringify(keysBase.groupIndices) === JSON.stringify([[0, 1, 2], [3, 4, 5], [6, 7, 8, 9]]) &&
    keysBase.chips === 10 && keysBase.chipSegments &&
    keysBase.keys.join() === '3,E,R,2,E,R,1,E,Q,R' &&
    keysBase.labels.join() === '切换,共鸣,解放,切换,共鸣,解放,切换,共鸣,声骸,解放' &&
    keysBase.warningKeys.join() === '2' && keysBase.summary === '1', JSON.stringify(keysBase));

  const roundTrip = await run(`(async () => {
    const wait = window.__d2Wait;
    window.__d2Mode('lanes');
    await wait(120);
    window.__d2ClickLane(7, false);
    await wait(80);
    const selected = {
      name: document.querySelector('.se-name')?.textContent || '',
      index: document.querySelector('.se-index')?.textContent || '',
      cursor: Timeline.cursorIndex('loop')
    };
    window.__d2ResetWrites();
    const calls0 = window.__d2OverlayCounts();
    const snap0 = window.__d2Snap();
    const results = [];
    for (let i = 0; i < 3; i += 1) {
      window.__d2Mode('keys');
      await wait(100);
      const box = document.getElementById('timeline-container');
      const key7 = box.querySelector('.keys-step[data-index="7"]');
      const rect = key7 && key7.getBoundingClientRect();
      const boxRect = box.getBoundingClientRect();
      const keysState = {
        view: Timeline.getViewMode(),
        cursor: Timeline.cursorIndex('loop'),
        active: Timeline.getActive(),
        current: box.querySelector('.keys-step.current')?.dataset.index || null,
        inView: !!rect && rect.left >= boxRect.left - 1 && rect.right <= boxRect.right + 1 &&
          rect.top >= boxRect.top - 1 && rect.bottom <= boxRect.bottom + 1,
        keyText: key7?.querySelector('.keys-action')?.textContent || '',
        keycap: key7?.querySelector('.keys-keycap')?.textContent || '',
        boards: box.querySelectorAll('.keys-board').length,
        laneBoards: box.querySelectorAll('.lane-board').length,
        snap: window.__d2Snap()
      };
      window.__d2Mode('lanes');
      await wait(100);
      const lane7 = box.querySelector('.lane-step[data-index="7"]');
      const lr = lane7 && lane7.getBoundingClientRect();
      const lbox = box.getBoundingClientRect();
      const laneState = {
        view: Timeline.getViewMode(),
        cursor: Timeline.cursorIndex('loop'),
        current: box.querySelector('.current .lane-step')?.dataset.index || null,
        inView: !!lr && lr.left >= lbox.left - 1 && lr.right <= lbox.right + 1,
        keysBoards: box.querySelectorAll('.keys-board').length,
        laneBoards: box.querySelectorAll('.lane-board').length,
        snap: window.__d2Snap()
      };
      results.push({ keysState, laneState });
    }
    const lastMode = Timeline.getViewMode();
    const writes = window.__d2Writes();
    const calls1 = window.__d2OverlayCounts();
    return {
      selected, results, lastMode, writes,
      snapSame: window.__d2Snap() === snap0,
      overlayDelta: {
        updateAxis: calls1.updateAxis - calls0.updateAxis,
        showOverlay: calls1.showOverlay - calls0.showOverlay,
        hideOverlay: calls1.hideOverlay - calls0.hideOverlay
      },
      overlayVisible: AppOverlay.getOverlayVisible()
    };
  })()`);
  check('选中循环第 8 步椿 E，在分轨与按键谱往返始终为索引 7 且仍在视野内',
    roundTrip.selected.cursor === 7 && roundTrip.selected.index === '8 / 10' &&
    roundTrip.selected.name.includes('椿') && roundTrip.selected.name.includes('共鸣') &&
    roundTrip.results.every(r =>
      r.keysState.view === 'keys' && r.keysState.cursor === 7 && r.keysState.active === 'loop' &&
      r.keysState.current === '7' && r.keysState.inView &&
      r.keysState.keyText === '共鸣' && r.keysState.keycap === 'E' &&
      r.keysState.boards === 1 && r.keysState.laneBoards === 0 &&
      r.laneState.view === 'lanes' && r.laneState.cursor === 7 &&
      r.laneState.current === '7' && r.laneState.inView &&
      r.laneState.keysBoards === 0 && r.laneState.laneBoards === 1),
    JSON.stringify(roundTrip.results.map(r => [r.keysState, r.laneState])));
  check('视图切换不改轴 / 指针 / 历史 / 草稿，不增加浮窗推送或播放重载',
    roundTrip.lastMode === 'lanes' && roundTrip.snapSame &&
    roundTrip.writes.saves.length === 0 && roundTrip.writes.raw.length === 0 &&
    roundTrip.overlayDelta.updateAxis === 0 && roundTrip.overlayDelta.showOverlay === 0 &&
    roundTrip.overlayDelta.hideOverlay === 0 && roundTrip.overlayVisible === true,
    JSON.stringify({ last: roundTrip.lastMode, writes: roundTrip.writes,
      delta: roundTrip.overlayDelta, visible: roundTrip.overlayVisible }));

  const selectAcross = await run(`(async () => {
    const wait = window.__d2Wait;
    window.__d2Mode('keys');
    await wait(120);
    window.__d2ClickKey(7, true);
    window.__d2ClickKey(4, true);
    await wait(60);
    const keysSel = {
      count: Timeline.getSelection().length,
      barOn: document.getElementById('ae-selection-bar').classList.contains('on'),
      selectedDom: document.querySelectorAll('.keys-step.selected').length,
      editHidden: document.getElementById('step-edit').hidden
    };
    window.__d2Mode('lanes');
    await wait(100);
    const lanesSel = {
      count: Timeline.getSelection().length,
      barOn: document.getElementById('ae-selection-bar').classList.contains('on'),
      selectedDom: [...document.querySelectorAll('.lane-step.selected')].map(el => Number(el.dataset.index)).sort()
    };
    window.__d2Seg('startup');
    await wait(80);
    window.__d2ClickLane(3, true);
    await wait(60);
    const cross = Timeline.getSelection().map(r => r.segment + ':' + r.index);
    window.__d2Seg('loop');
    await wait(80);
    window.__d2Mode('keys');
    await wait(100);
    const back = {
      count: Timeline.getSelection().length,
      selectedDom: [...document.querySelectorAll('.keys-step.selected')].map(el => Number(el.dataset.index)).sort()
    };
    document.getElementById('ae-sel-clear').click();
    return { keysSel, lanesSel, cross, back, cleared: Timeline.getSelection().length === 0 };
  })()`);
  check('按键谱与分轨共用多选：Shift 选择跨视图保留，D1 编辑条让出，批量工具条仍可用',
    selectAcross.keysSel.count === 2 && selectAcross.keysSel.barOn &&
    selectAcross.keysSel.selectedDom === 2 && selectAcross.keysSel.editHidden &&
    selectAcross.lanesSel.count === 2 && selectAcross.lanesSel.barOn &&
    selectAcross.lanesSel.selectedDom.join() === '4,7' &&
    selectAcross.cross.includes('startup:3') && selectAcross.cross.length === 3 &&
    selectAcross.back.count === 3 && selectAcross.back.selectedDom.join() === '4,7' &&
    selectAcross.cleared, JSON.stringify(selectAcross));

  const keySearch = await withPageFocus(win, async () => {
    await run("document.getElementById('ae-step-search').focus(); true");
    return run(`(async () => {
    const wait = window.__d2Wait;
    window.__d2Search('共鸣技能');
    await wait(80);
    const input = document.getElementById('ae-step-search');
    const box = document.getElementById('timeline-container');
    const first = {
      count: document.getElementById('ae-step-search-count')?.textContent || '',
      hits: box.querySelectorAll('.keys-step.search-hit').length,
      dim: box.querySelectorAll('.keys-step.search-dim').length
    };
    window.__d2Key(input, 'Enter');
    await wait(100);
    const located = {
      active: Timeline.getActive(),
      cs: Timeline.cursorIndex('startup'),
      current: box.querySelector('.keys-step.search-current')?.dataset.segment + ':' +
        box.querySelector('.keys-step.search-current')?.dataset.index,
      groupName: box.querySelector('.keys-group .keys-name')?.textContent || '',
      seIndex: document.querySelector('.se-index')?.textContent || ''
    };
    window.__d2Key(input, 'Escape');
    await wait(80);
    window.__d2Seg('loop');
    await wait(80);
    return { first, located, cleared: input.value === '' && box.querySelectorAll('.search-hit').length === 0 };
  })()`);
  });
  check('按键谱内搜索命中同段并回车切段定位，Esc 清空后仍留在按键谱',
    keySearch.first.count === '4 处' && keySearch.first.hits === 3 && keySearch.first.dim === 7 &&
    keySearch.located.active === 'startup' && keySearch.located.cs === 1 &&
    keySearch.located.current === 'startup:1' && keySearch.located.groupName === '守岸人' &&
    keySearch.located.seIndex === '2 / 4' && keySearch.cleared, JSON.stringify(keySearch));

  /* ---------- 3. 复杂按键谱 + 修改 / 撤销 / 重做 / 重载 ---------- */

  console.log('\n复杂按键谱、v4 字段与重载');
  await seedAndReload(SAMPLE);
  const rich = await run(`(async () => {
    const wait = window.__d2Wait;
    const rich = ${JSON.stringify(richAxis())};
    window.__d2Mode('keys');
    await wait(120);
    Timeline.load(rich, { active: 'loop' });
    await wait(430);
    window.__d2ResetWrites();
    const box = document.getElementById('timeline-container');
    const groups = [...box.querySelectorAll('.keys-group')];
    const chips = [...box.querySelectorAll('.keys-step')];
    const chip = index => box.querySelector('.keys-step[data-index="' + index + '"]');
    const keycaps = index => [...chip(index).querySelectorAll('.keys-keycap')].map(el => el.textContent.trim());
    const initial = {
      groups: groups.map(g => g.dataset.charId),
      groupSizes: groups.map(g => g.querySelectorAll('.keys-step').length),
      missingGroups: groups.filter(g => g.classList.contains('keys-missing')).map(g => g.dataset.charId),
      missingTag: groups.at(-1)?.querySelector('.keys-tag')?.textContent || '',
      chips: chips.length,
      compact: [chip(0).classList.contains('keys-compact'), chip(1).classList.contains('keys-compact')],
      heavy: {
        text: chip(2).textContent,
        flag: chip(2).querySelector('.keys-flag')?.textContent || '',
        hold: chip(2).dataset.hold,
        title: chip(2).dataset.tip || ''
      },
      dodge: {
        keycaps: keycaps(3),
        or: chip(3).querySelector('.keys-or')?.textContent || '',
        title: chip(3).dataset.tip || ''
      },
      custom: { keycaps: keycaps(4), label: chip(4).querySelector('.keys-action')?.textContent || '' },
      note: {
        cls: chip(5).className,
        text: chip(5).querySelector('.keys-note-text')?.textContent || ''
      },
      customSwitch: { keycaps: keycaps(6), label: chip(6).querySelector('.keys-action')?.textContent || '' },
      secondCamellyaGroup: groups[2]?.dataset.charId || '',
      f10: keycaps(10),
      ghostChip: !!chip(12) && chip(12).dataset.charId === 'ghost-x'
    };
    // 独立定位每一步：连续普攻、注释、缺包角色
    window.__d2ClickKey(1, false);
    const cursorA = Timeline.cursorIndex('loop');
    const nameA = document.querySelector('.se-name')?.textContent || '';
    const idxA = document.querySelector('.se-index')?.textContent || '';
    window.__d2ClickKey(5, false);
    const cursorB = Timeline.cursorIndex('loop');
    const nameB = document.querySelector('.se-name')?.textContent || '';
    const idxB = document.querySelector('.se-index')?.textContent || '';
    window.__d2ClickKey(12, false);
    const cursorC = Timeline.cursorIndex('loop');
    const nameC = document.querySelector('.se-name')?.textContent || '';
    const idxC = document.querySelector('.se-index')?.textContent || '';
    // 选中 v4 params 步骤，详情显示提示与自定义键；改为 F10 后撤销 / 重做
    document.querySelector('[data-editor-panel="details"]').click();
    await wait(120);
    window.__d2ClickKey(4, false);
    await wait(100);
    const beforeEdit = {
      hint: document.getElementById('step-hint')?.value || '',
      seKey: document.querySelector('.se-key')?.textContent || '',
      cursor: Timeline.cursorIndex('loop')
    };
    document.getElementById('step-input-manual').click();
    await wait(140);
    const rawAfter = Timeline.getLoopSteps()[4];
    const edited = {
      keycap: keycaps(4).join(''),
      rawInput: rawAfter.input,
      paramsInput: rawAfter.params && rawAfter.params.input,
      paramsHint: rawAfter.params && rawAfter.params.hint,
      paramsDuration: rawAfter.params && rawAfter.params.duration,
      anchor: rawAfter.anchor,
      condition: rawAfter.condition,
      cursor: Timeline.cursorIndex('loop'),
      current: box.querySelector('.keys-step.current')?.dataset.index || null
    };
    document.getElementById('studio-undo').click();
    await wait(100);
    const undoneRaw = Timeline.getLoopSteps()[4];
    const undone = {
      keycap: keycaps(4).join(''),
      paramsInput: undoneRaw.params && undoneRaw.params.input,
      paramsHint: undoneRaw.params && undoneRaw.params.hint,
      cursor: Timeline.cursorIndex('loop')
    };
    document.getElementById('studio-redo').click();
    await wait(100);
    const redone = { keycap: keycaps(4).join(''), normInput: AppAxisIO.currentAxisData().loopSteps[4].input };
    // 启动轴注释组
    window.__d2Seg('startup');
    await wait(100);
    const startupGroups = [...box.querySelectorAll('.keys-group')].map(g => ({
      charId: g.dataset.charId, name: g.querySelector('.keys-name')?.textContent || '',
      steps: [...g.querySelectorAll('.keys-step')].map(c => Number(c.dataset.index))
    }));
    window.__d2Seg('loop');
    await wait(80);
    window.__d2ClickKey(4, false);
    await wait(60);
    await wait(430);
    const writes = window.__d2Writes();
    return { initial, cursors: { cursorA, nameA, idxA, cursorB, nameB, idxB, cursorC, nameC, idxC },
      beforeEdit, edited, undone, redone, startupGroups, writes };
  })()`);
  check('同一角色重复出场新起一组；连续普攻、重击、双键闪避、自定义 / F10 键、注释、缺包均可读可独立定位',
    rich.initial.groups.join() === 'camellya,sanhua,camellya,ghost-x' &&
    rich.initial.groupSizes.join() === '6,2,3,2' &&
    rich.initial.missingGroups.join() === 'ghost-x' && rich.initial.missingTag === '缺数据' &&
    rich.initial.chips === 13 &&
    rich.initial.compact[0] === false && rich.initial.compact[1] === true &&
    rich.initial.heavy.text.includes('重击') && rich.initial.heavy.flag === '长按' &&
    rich.initial.heavy.hold === '350' && rich.initial.heavy.title.includes('长按 350ms') &&
    rich.initial.dodge.keycaps.join() === 'Shift,RMB' && rich.initial.dodge.or === '或' &&
    rich.initial.dodge.title.includes('第 4 步') &&
    rich.initial.custom.keycaps.join() === 'T' && rich.initial.custom.label === '共鸣' &&
    rich.initial.note.cls.includes('keys-note') && rich.initial.note.text === '等声骸结束' &&
    rich.initial.customSwitch.keycaps.join() === 'G' && rich.initial.customSwitch.label === '切换' &&
    rich.initial.secondCamellyaGroup === 'camellya' &&
    rich.initial.f10.join() === 'F10' && rich.initial.ghostChip &&
    rich.cursors.cursorA === 1 && rich.cursors.nameA.includes('普攻') && rich.cursors.idxA === '2 / 13' &&
    rich.cursors.cursorB === 5 && rich.cursors.nameB.includes('等声骸结束') && rich.cursors.idxB === '6 / 13' &&
    rich.cursors.cursorC === 12 && rich.cursors.nameC.includes('ghost-x') && rich.cursors.idxC === '13 / 13' &&
    rich.startupGroups.length === 2 && rich.startupGroups[0].name === '注释' &&
    JSON.stringify(rich.startupGroups[0].steps) === JSON.stringify([0]) &&
    rich.startupGroups[1].charId === 'shorekeeper' &&
    JSON.stringify(rich.startupGroups[1].steps) === JSON.stringify([1]),
    JSON.stringify({ initial: rich.initial, cursors: rich.cursors, startup: rich.startupGroups }));
  check('v4 params 步骤在按键谱修改为 F10 后同步 chip 与参数，撤销 / 重做恢复键位且保留提示 / 时长 / 锚点 / 条件',
    rich.beforeEdit.hint === '旧提示' && rich.beforeEdit.seKey === 'T' && rich.beforeEdit.cursor === 4 &&
    rich.edited.keycap === 'F10' && rich.edited.rawInput === 'F10' &&
    rich.edited.paramsInput === 'F10' && rich.edited.paramsHint === '旧提示' &&
    rich.edited.paramsDuration === 1.4 && rich.edited.anchor === 'a1' &&
    rich.edited.condition === 'c1' && rich.edited.cursor === 4 && rich.edited.current === '4' &&
    rich.undone.keycap === 'T' && rich.undone.paramsInput === 'KeyT' &&
    rich.undone.paramsHint === '旧提示' && rich.undone.cursor === 4 &&
    rich.redone.keycap === 'F10' && rich.redone.normInput === 'F10' &&
    rich.writes.saves.length >= 1 &&
    rich.writes.saves.at(-1).loopSteps[4].params.input === 'F10',
    JSON.stringify({ before: rich.beforeEdit, edited: rich.edited, undone: rich.undone, redone: rich.redone }));

  await reloadPage();
  await installHelpers(SAMPLE);
  const richReload = await run(`(async () => {
    const wait = window.__d2Wait;
    const raw = Timeline.getLoopSteps()[4];
    const norm = AppAxisIO.currentAxisData().loopSteps[4];
    const before = {
      layout: document.querySelector('.page-editor').dataset.layout,
      active: Timeline.getActive(),
      steps: [Timeline.getStartupSteps().length, Timeline.getLoopSteps().length],
      cursor: Timeline.cursorIndex('loop'),
      paramsInput: raw.params && raw.params.input,
      paramsHint: raw.params && raw.params.hint,
      paramsDuration: raw.params && raw.params.duration,
      anchor: raw.anchor, condition: raw.condition,
      normInput: norm.input, normHint: norm.hint, normDuration: norm.duration
    };
    window.__d2Mode('keys');
    await wait(140);
    const box = document.getElementById('timeline-container');
    const chip4 = box.querySelector('.keys-step[data-index="4"]');
    const reloaded = {
      view: Timeline.getViewMode(),
      keycap4: chip4?.querySelector('.keys-keycap')?.textContent || '',
      groups: [...box.querySelectorAll('.keys-group')].map(g => g.dataset.charId),
      chips: box.querySelectorAll('.keys-step').length
    };
    window.__d2ClickKey(4, false);
    await wait(80);
    const selected = { cursor: Timeline.cursorIndex('loop'), seKey: document.querySelector('.se-key')?.textContent || '' };
    return { before, reloaded, selected };
  })()`);
  check('重载后按键谱与 v4 参数 / 自定义键位完整保留，按键谱仍可定位原索引',
    richReload.before.layout === 'studio' && richReload.before.active === 'loop' &&
    richReload.before.steps.join() === '2,13' && richReload.before.cursor === -1 &&
    richReload.before.paramsInput === 'F10' && richReload.before.paramsHint === '旧提示' &&
    richReload.before.paramsDuration === 1.4 && richReload.before.anchor === 'a1' &&
    richReload.before.condition === 'c1' && richReload.before.normInput === 'F10' &&
    richReload.before.normHint === '旧提示' && richReload.before.normDuration === 1.4 &&
    richReload.reloaded.view === 'keys' && richReload.reloaded.keycap4 === 'F10' &&
    richReload.reloaded.groups.join() === 'camellya,sanhua,camellya,ghost-x' &&
    richReload.reloaded.chips === 13 && richReload.selected.cursor === 4 &&
    richReload.selected.seKey === 'F10', JSON.stringify(richReload));

  /* ---------- 4. 经典布局回退与恢复按键谱 ---------- */

  console.log('\n经典布局与视图恢复');
  await seedAndReload(SAMPLE);
  const layout = await run(`(async () => {
    const wait = window.__d2Wait;
    window.__d2ClickLane(7, false);
    await wait(80);
    window.__d2Mode('keys');
    await wait(100);
    const baseline = window.__d2Snap();
    window.__d2ResetWrites();
    const calls0 = window.__d2OverlayCounts();
    document.querySelector('[data-editor-layout="classic"]').click();
    await wait(180);
    const classic = {
      layout: document.querySelector('.page-editor').dataset.layout,
      view: Timeline.getViewMode(),
      keysHidden: getComputedStyle(document.querySelector('#mode-toggle [data-mode="keys"]')).display === 'none',
      active: Timeline.getActive(),
      cursor: Timeline.cursorIndex('loop'),
      keysBoards: document.querySelectorAll('#timeline-container .keys-board').length
    };
    AppAxisEditor.open();
    await wait(200);
    const entry = {
      layout: document.querySelector('.page-editor').dataset.layout,
      oldPanel: !!document.getElementById('axis-editor-overlay'),
      view: Timeline.getViewMode(),
      keysBoards: document.querySelectorAll('#timeline-container .keys-board').length,
      laneBoards: document.querySelectorAll('#timeline-container .lane-board').length,
      current: document.querySelector('#timeline-container .keys-step.current')?.dataset.index || null,
      cursor: Timeline.cursorIndex('loop'),
      seIndex: document.querySelector('.se-index')?.textContent || '',
      snapSame: window.__d2Snap() === baseline
    };
    const beforeIdempotent = window.__d2Snap();
    document.querySelector('[data-editor-layout="studio"]').click();
    await wait(100);
    const idempotentSame = window.__d2Snap() === beforeIdempotent;
    const back = {
      layout: document.querySelector('.page-editor').dataset.layout,
      view: Timeline.getViewMode(),
      keysActive: document.querySelector('#mode-toggle [data-mode="keys"]').classList.contains('active'),
      keysBoards: document.querySelectorAll('#timeline-container .keys-board').length,
      laneBoards: document.querySelectorAll('#timeline-container .lane-board').length,
      current: document.querySelector('#timeline-container .keys-step.current')?.dataset.index || null,
      cursor: Timeline.cursorIndex('loop'),
      seIndex: document.querySelector('.se-index')?.textContent || '',
      snapSame: window.__d2Snap() === baseline
    };
    window.__d2Mode('lanes');
    await wait(80);
    const calls1 = window.__d2OverlayCounts();
    const writes = window.__d2Writes();
    Timeline.setViewMode('bogus');
    const fallback = Timeline.getViewMode();
    return { classic, entry, back, idempotentSame, writes, fallback,
      overlayDelta: { updateAxis: calls1.updateAxis - calls0.updateAxis,
        showOverlay: calls1.showOverlay - calls0.showOverlay,
        hideOverlay: calls1.hideOverlay - calls0.hideOverlay } };
  })()`);
  check('经典布局隐藏按键谱并回退扁平；经典「编辑轴」直达工作区并恢复按键谱与所选步骤，不写轴或推送播放',
    layout.classic.layout === 'classic' && layout.classic.view === 'flat' &&
    layout.classic.keysHidden && layout.classic.active === 'loop' && layout.classic.cursor === 7 &&
    layout.classic.keysBoards === 0 &&
    layout.entry.layout === 'studio' && layout.entry.oldPanel === false &&
    layout.entry.view === 'keys' && layout.entry.keysBoards === 1 && layout.entry.laneBoards === 0 &&
    layout.entry.current === '7' && layout.entry.cursor === 7 && layout.entry.seIndex === '8 / 10' &&
    layout.entry.snapSame && layout.idempotentSame &&
    layout.back.layout === 'studio' && layout.back.view === 'keys' && layout.back.keysActive &&
    layout.back.keysBoards === 1 && layout.back.laneBoards === 0 &&
    layout.back.current === '7' && layout.back.cursor === 7 && layout.back.seIndex === '8 / 10' &&
    layout.back.snapSame && layout.fallback === 'flat' &&
    layout.writes.saves.length === 0 && layout.writes.raw.length === 0 &&
    layout.overlayDelta.updateAxis === 0 && layout.overlayDelta.showOverlay === 0 &&
    layout.overlayDelta.hideOverlay === 0, JSON.stringify(layout));

  /* ---------- 5. E2 插入 / 撤销 / 重做 / 修正 === */

  console.log('\n冷却冲突插入、撤销重做与修正反馈');
  await seedAndReload(SAMPLE);
  const insertFlow = await run(`(async () => {
    const wait = window.__d2Wait;
    window.__d2Desktop.setVisible(true);
    await AppOverlay.refreshOverlayStatus();
    window.__d2Seg('loop');
    await wait(80);
    window.__d2ClickLane(7, false);
    await wait(80);
    AppSkillsPanel.selectCharacter('camellya');
    window.__d2ResetWrites();
    const calls0 = window.__d2OverlayCounts();
    document.querySelector('#skills-panel .skill-card[data-c2-action="ultimate"]').click();
    await wait(160);
    const loop = Timeline.getLoopSteps();
    const inserted = {
      len: loop.length, eighth: loop[7].action, ninth: loop[8].action,
      ninthChar: loop[8].charId, oldEcho: loop[9].action, cursor: Timeline.cursorIndex('loop'),
      canUndo: Timeline.canUndo(), canRedo: Timeline.canRedo()
    };
    window.__d2OpenWarnings();
    await wait(120);
    const conflict = window.__d2WarnState();
    const cooldown = conflict.items.find(w => w.seg === 'loop' && w.index === 10);
    // 切到启动轴后点击警告：应切回循环轴并精确选中第 11 步
    window.__d2Seg('startup');
    await wait(80);
    window.__d2ResetWrites();
    const calls1 = window.__d2OverlayCounts();
    const btn = document.querySelector('#panel-warnings button.warning-link[data-segment="loop"][data-index="10"]');
    if (!btn) return { missingButton: true };
    btn.click();
    await wait(120);
    const located = {
      active: Timeline.getActive(), cursor: Timeline.cursorIndex('loop'),
      seIndex: document.querySelector('.se-index')?.textContent || '',
      seName: document.querySelector('.se-name')?.textContent || '',
      currentRow: document.querySelector('.current .lane-step')?.dataset.index || null,
      row9Current: document.querySelector('.lane-step[data-index="9"]')?.closest('.lane-column')?.classList.contains('current') || false,
      marked10: document.querySelector('.lane-step[data-index="10"]')?.classList.contains('has-warning') || false,
      barHidden: document.getElementById('step-edit').hidden,
      activeTab: document.querySelector('.inspector-tab.active')?.dataset.tab || '',
      axisSame: Timeline.getLoopSteps().length === 11 && Timeline.getLoopSteps()[8].action === 'ultimate',
      canUndo: Timeline.canUndo(), canRedo: Timeline.canRedo(),
      writes: window.__d2Writes(),
      overlayDelta: {
        updateAxis: window.__d2OverlayCounts().updateAxis - calls1.updateAxis,
        showOverlay: window.__d2OverlayCounts().showOverlay - calls1.showOverlay,
        hideOverlay: window.__d2OverlayCounts().hideOverlay - calls1.hideOverlay
      },
      overlayVisible: AppOverlay.getOverlayVisible()
    };
    // 撤销 / 重做
    window.__d2Key(document.body, 'z', { ctrlKey: true });
    await wait(120);
    window.__d2OpenWarnings();
    await wait(80);
    const undone = {
      len: Timeline.getLoopSteps().length,
      state: window.__d2WarnState(),
      canUndo: Timeline.canUndo(), canRedo: Timeline.canRedo()
    };
    window.__d2Key(document.body, 'z', { ctrlKey: true, shiftKey: true });
    await wait(120);
    window.__d2OpenWarnings();
    await wait(80);
    const redone = {
      len: Timeline.getLoopSteps().length,
      state: window.__d2WarnState(),
      canUndo: Timeline.canUndo(), canRedo: Timeline.canRedo()
    };
    // 拉长第一次共鸣解放的间隔到刚好 25 秒
    Timeline.setStepDuration('loop', 8, 25);
    await wait(140);
    window.__d2OpenWarnings();
    await wait(80);
    const fixed = {
      state: window.__d2WarnState(),
      noNinthWarning: !window.__d2WarnState().items.some(w => w.seg === 'loop' && w.index === 10),
      marked10: document.querySelector('.lane-step[data-index="10"]')?.classList.contains('has-warning') || false,
      markedKeys: window.__d2WarnState().marked
    };
    return { inserted, conflict, cooldown, missingButton: false, located, undone, redone, fixed,
      overlayCallsBase: calls0 };
  })()`);
  check('在第 8 步后插入椿共鸣解放成为第 9 步，冷却警告精确指向循环第 11 步（索引 10），摘要 / 面板 / 标记一致',
    !insertFlow.missingButton && insertFlow.inserted.len === 11 &&
    insertFlow.inserted.eighth === 'resonance' && insertFlow.inserted.ninth === 'ultimate' &&
    insertFlow.inserted.ninthChar === 'camellya' && insertFlow.inserted.oldEcho === 'echo' &&
    insertFlow.inserted.cursor === 8 && insertFlow.inserted.canUndo &&
    insertFlow.conflict.summary === '2' && insertFlow.conflict.panel === 2 &&
    insertFlow.conflict.marked.join() === 'loop:10,loop:2' &&
    insertFlow.cooldown && insertFlow.cooldown.loc === '循环轴 第 11 步' &&
    insertFlow.cooldown.msg.includes('椿·共鸣解放还需冷却 22.1 秒') &&
    insertFlow.cooldown.msg.includes('冷却 25 秒，间隔 2.9 秒'),
    JSON.stringify({ inserted: insertFlow.inserted, conflict: insertFlow.conflict.items,
      cooldown: insertFlow.cooldown }));
  check('点击第 11 步冷却警告切段、精确选中索引 10，不跳到第 9 步；不写轴 / 历史 / 草稿 / 浮窗',
    insertFlow.located && insertFlow.located.active === 'loop' &&
    insertFlow.located.cursor === 10 && insertFlow.located.seIndex === '11 / 11' &&
    insertFlow.located.seName.includes('椿') && insertFlow.located.seName.includes('共鸣') &&
    insertFlow.located.currentRow === '10' && insertFlow.located.row9Current === false &&
    insertFlow.located.marked10 && insertFlow.located.barHidden === false &&
    insertFlow.located.activeTab === 'step' && insertFlow.located.axisSame &&
    insertFlow.located.canUndo && !insertFlow.located.canRedo &&
    insertFlow.located.writes.saves.length === 0 && insertFlow.located.writes.raw.length === 0 &&
    insertFlow.located.overlayDelta.updateAxis === 0 &&
    insertFlow.located.overlayDelta.showOverlay === 0 &&
    insertFlow.located.overlayDelta.hideOverlay === 0 &&
    insertFlow.located.overlayVisible === true, JSON.stringify(insertFlow.located));
  check('撤销恢复原 10 步并清除冲突，重做恢复冲突，拉长间隔后只消除冷却提示并保留守岸人警告',
    insertFlow.undone.len === 10 && insertFlow.undone.state.summary === '1' &&
    insertFlow.undone.state.marked.join() === 'loop:2' &&
    !insertFlow.undone.state.items.some(w => w.msg.includes('还需冷却 22.1 秒')) &&
    !insertFlow.undone.canUndo && insertFlow.undone.canRedo &&
    insertFlow.redone.len === 11 && insertFlow.redone.state.summary === '2' &&
    insertFlow.redone.state.marked.join() === 'loop:10,loop:2' &&
    insertFlow.redone.state.items.some(w => w.msg.includes('还需冷却 22.1 秒')) &&
    insertFlow.redone.canUndo && !insertFlow.redone.canRedo &&
    insertFlow.fixed.state.summary === '1' && insertFlow.fixed.state.marked.join() === 'loop:2' &&
    insertFlow.fixed.noNinthWarning && insertFlow.fixed.marked10 === false &&
    insertFlow.fixed.state.items.filter(w => w.msg.includes('未满变奏')).length === 0 &&
    insertFlow.fixed.state.items.filter(w => w.msg.includes('守岸人')).length === 1,
    JSON.stringify({ undone: insertFlow.undone.state, redone: insertFlow.redone.state,
      fixed: insertFlow.fixed.state }));

  await reloadPage();
  await installHelpers(SAMPLE);
  const warnReload = await run(`(async () => {
    const wait = window.__d2Wait;
    window.__d2OpenWarnings();
    await wait(140);
    const loop = Timeline.getLoopSteps();
    return {
      len: loop.length, eighth: loop[8] && loop[8].duration, ninth: loop[9] && loop[9].action,
      state: window.__d2WarnState()
    };
  })()`);
  check('重新载入后再次计算警告：第 11 步冷却已解决不再出现，守岸人共鸣解放提示保留',
    warnReload.len === 11 && warnReload.eighth === 25 && warnReload.ninth === 'echo' &&
    warnReload.state.summary === '1' && warnReload.state.panel === 1 &&
    warnReload.state.marked.join() === 'loop:2' &&
    !warnReload.state.items.some(w => w.seg === 'loop' && w.index === 10) &&
    warnReload.state.items.filter(w => w.msg.includes('未满变奏')).length === 0 &&
    warnReload.state.items.filter(w => w.msg.includes('守岸人')).length === 1,
    JSON.stringify(warnReload));

  /* ---------- 6. 200 步长轴：警告末步、视图切换与内存清理 ---------- */

  console.log('\n200 步长轴警告定位与反复切换');
  await seedAndReload(SAMPLE);
  const longFlow = await run(`(async () => {
    const wait = window.__d2Wait;
    const team = ['camellya', 'sanhua', 'shorekeeper'];
    const steps = [];
    for (let g = 0; g < 40; g += 1) {
      const char = team[g % 3];
      for (let k = 0; k < 5; k += 1) {
        const lastTwo = g === 39 && k >= 3;
        steps.push({
          type: 'skill', charId: char,
          action: lastTwo ? 'ultimate' : 'normal',
          duration: lastTwo ? 2.8 : 0.2
        });
      }
    }
    Timeline.load({ startupSteps: [], loopSteps: steps }, { active: 'loop' });
    await wait(430);
    window.__d2ResetWrites();
    const box = document.getElementById('timeline-container');
    const beforeLanes = {
      virtual: !!box.querySelector('.lane-track.virtual'),
      mounted: box.querySelectorAll('.lane-step').length,
      summary: document.querySelector('.tl-summary .sum-warn b')?.textContent || '',
      panel: (window.__d2OpenWarnings(), window.__d2WarnState().panel),
      loc: document.querySelector('#panel-warnings .warning-loc')?.textContent || '',
      msg: document.querySelector('#panel-warnings .warning-msg')?.textContent || ''
    };
    const btn = () => document.querySelector('#panel-warnings button.warning-link[data-segment="loop"][data-index="199"]');
    const clicks = {};
    // 分轨虚拟：点击警告定位末步
    window.__d2ResetWrites();
    if (btn()) btn().click();
    await wait(180);
    const lane = box.querySelector('.lane-step[data-index="199"]');
    const lRect = lane?.getBoundingClientRect();
    const bRect = box.getBoundingClientRect();
    clicks.lanes = {
      cursor: Timeline.cursorIndex('loop'),
      seIndex: document.querySelector('.se-index')?.textContent || '',
      exists: !!lane, marked: lane?.classList.contains('has-warning') || false,
      current: lane?.closest('.lane-column')?.classList.contains('current') || false,
      inView: !!lRect && lRect.left >= bRect.left - 1 && lRect.right <= bRect.right + 1,
      scrollLeft: box.scrollLeft,
      writes: window.__d2Writes().saves.length
    };
    // 扁平虚拟
    window.__d2Mode('flat');
    await wait(140);
    window.__d2OpenWarnings();
    await wait(60);
    if (btn()) btn().click();
    await wait(180);
    const flatStep = box.querySelector('.tl-step[data-segment="loop"][data-index="199"]');
    const fRect = flatStep?.getBoundingClientRect();
    const fbRect = box.getBoundingClientRect();
    clicks.flat = {
      cursor: Timeline.cursorIndex('loop'),
      seIndex: document.querySelector('.se-index')?.textContent || '',
      exists: !!flatStep, marked: flatStep?.classList.contains('has-warning') || false,
      inView: !!fRect && fRect.left >= fbRect.left - 1 && fRect.right <= fbRect.right + 1,
      scrollLeft: box.scrollLeft,
      mounted: box.querySelectorAll('.tl-step').length
    };
    // 时间轴虚拟
    window.__d2Mode('time');
    await wait(140);
    window.__d2OpenWarnings();
    await wait(60);
    if (btn()) btn().click();
    await wait(180);
    const timeStep = box.querySelector('.tl-step.time-block[data-segment="loop"][data-index="199"]');
    const tRect = timeStep?.getBoundingClientRect();
    const tbRect = box.getBoundingClientRect();
    clicks.time = {
      cursor: Timeline.cursorIndex('loop'),
      exists: !!timeStep, marked: timeStep?.classList.contains('has-warning') || false,
      inView: !!tRect && tRect.left >= tbRect.left - 1 && tRect.right <= tbRect.right + 1,
      scrollLeft: box.scrollLeft,
      mounted: box.querySelectorAll('.tl-step').length
    };
    // 按键谱：警告末步 + 搜索 + 多选
    window.__d2Mode('keys');
    await wait(140);
    window.__d2OpenWarnings();
    await wait(60);
    if (btn()) btn().click();
    await wait(180);
    const key199 = box.querySelector('.keys-step[data-index="199"]');
    const kRect = key199?.getBoundingClientRect();
    const kbRect = box.getBoundingClientRect();
    clicks.keys = {
      cursor: Timeline.cursorIndex('loop'),
      seIndex: document.querySelector('.se-index')?.textContent || '',
      exists: !!key199, marked: key199?.classList.contains('has-warning') || false,
      current: key199?.classList.contains('current') || false,
      inView: !!kRect && kRect.top >= kbRect.top - 1 && kRect.bottom <= kbRect.bottom + 1,
      chips: box.querySelectorAll('.keys-step').length,
      logical: Number(box.querySelector('.keys-board')?.dataset.total || 0),
      virtual: box.querySelector('.keys-board')?.dataset.virtual === '1',
      groups: Number(box.querySelector('.keys-board')?.dataset.groups || 0)
    };
    window.__d2Seg('startup');
    await wait(100);
    const emptyKeys = {
      board: !!box.querySelector('.keys-empty'),
      chips: box.querySelectorAll('.keys-step').length,
      text: box.querySelector('.keys-empty')?.textContent || ''
    };
    window.__d2Seg('loop');
    await wait(100);
    window.__d2Search('共鸣解放');
    await wait(80);
    const search = {
      count: document.getElementById('ae-step-search-count')?.textContent || '',
      hits: box.querySelectorAll('.keys-step.search-hit').length
    };
    document.getElementById('ae-step-search').value = '';
    document.getElementById('ae-step-search').dispatchEvent(new Event('input', { bubbles: true }));
    await wait(60);
    window.__d2ClickKey(198, true);
    window.__d2ClickKey(199, true);
    await wait(60);
    const multi = {
      selection: Timeline.getSelection().map(r => r.segment + ':' + r.index),
      barOn: document.getElementById('ae-selection-bar').classList.contains('on')
    };
    document.getElementById('ae-sel-clear').click();
    // 虚拟按键谱真实滚动遍历全部 200 个原始索引
    const scrollToFrame = pos => new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('按键谱滚动帧超时 ' + pos)), 2500);
      box.scrollTop = pos;
      requestAnimationFrame(() => requestAnimationFrame(() => {
        clearTimeout(timer);
        resolve();
      }));
    });
    await scrollToFrame(0);
    const traverseMax = Math.max(0, box.scrollHeight - box.clientHeight);
    const summaryBar = box.querySelector('.tl-summary');
    const traverseStride = Math.max(1, Math.floor((box.clientHeight - (summaryBar?.offsetHeight || 0)) * 0.7));
    const traversePos = [];
    for (let p = 0; p <= traverseMax; p += traverseStride) traversePos.push(p);
    if (traversePos[traversePos.length - 1] !== traverseMax) traversePos.push(traverseMax);
    const seen = new Set();
    let duplicates = 0;
    let emptyFrames = 0;
    let blankVisible = 0;
    let minMounted = Infinity;
    let maxMounted = 0;
    for (const pos of traversePos) {
      await scrollToFrame(pos);
      const cards = [...box.querySelectorAll('.keys-step')];
      const ids = cards.map(card => Number(card.dataset.index));
      if (new Set(ids).size !== ids.length) duplicates += 1;
      if (!ids.length) emptyFrames += 1;
      minMounted = Math.min(minMounted, ids.length);
      maxMounted = Math.max(maxMounted, ids.length);
      const br = box.getBoundingClientRect();
      const top = summaryBar?.getBoundingClientRect().bottom ?? br.top;
      const visible = cards.filter(card => {
        const r = card.getBoundingClientRect();
        return r.width > 0 && r.height > 0 && r.bottom > top + 1 && r.top < br.bottom - 1 &&
          r.right > br.left + 1 && r.left < br.right - 1 && getComputedStyle(card).visibility === 'visible';
      });
      if (!visible.length) blankVisible += 1;
      visible.forEach(card => seen.add(card.dataset.segment + ':' + card.dataset.index));
    }
    await scrollToFrame(traverseMax);
    const endBox = box.getBoundingClientRect();
    const lastCard = box.querySelector('.keys-step[data-index="199"]');
    const lastRect = lastCard?.getBoundingClientRect();
    const lastInView = !!lastRect && lastRect.top >= endBox.top - 1 && lastRect.bottom <= endBox.bottom + 1;
    if (lastCard) lastCard.click();
    await wait(80);
    const lastSelect = {
      cursor: Timeline.cursorIndex('loop'),
      current: box.querySelector('.keys-step.current')?.dataset.index || null,
      seIndex: document.querySelector('.se-index')?.textContent || ''
    };
    await scrollToFrame(0);
    const topBox = box.getBoundingClientRect();
    const firstCard = box.querySelector('.keys-step[data-index="0"]');
    const firstRect = firstCard?.getBoundingClientRect();
    const firstInView = !!firstRect && firstRect.top >= topBox.top - 1 && firstRect.bottom <= topBox.bottom + 1;
    const traversal = {
      positions: traversePos.length, seen: seen.size, duplicates, emptyFrames, blankVisible,
      complete: steps.every((_, index) => seen.has('loop:' + index)),
      minMounted: Number.isFinite(minMounted) ? minMounted : 0, maxMounted,
      lastInView, lastSelectable: !!lastCard && lastCard.tabIndex === 0 &&
        lastCard.getAttribute('role') === 'button', lastSelect, firstInView
    };
    // 反复切换视图检查旧 DOM / 滚动容器不累积
    const counts = [];
    for (let i = 0; i < 3; i += 1) {
      for (const mode of ['lanes', 'keys', 'flat', 'time']) {
        window.__d2Mode(mode);
        await wait(80);
        counts.push({
          mode,
          keysBoards: box.querySelectorAll('.keys-board').length,
          laneBoards: box.querySelectorAll('.lane-board').length,
          segments: box.querySelectorAll('.tl-segment').length,
          summaries: box.querySelectorAll('.tl-summary').length,
          totalSteps: box.querySelectorAll('.tl-step').length,
          logical: Number(box.querySelector('.keys-board')?.dataset.total || 0),
          childCount: box.childElementCount
        });
      }
    }
    window.__d2Mode('keys');
    await wait(80);
    window.__d2ClickKey(199, false);
    await wait(80);
    const final = {
      cursor: Timeline.cursorIndex('loop'),
      current: box.querySelector('.keys-step.current')?.dataset.index || null,
      seIndex: document.querySelector('.se-index')?.textContent || '',
      snapOk: Timeline.getLoopSteps().length === 200 && Timeline.getStartupSteps().length === 0
    };
    const writes = window.__d2Writes();
    return { beforeLanes, clicks, search, multi, traversal, counts, final, writes, emptyKeys };
  })()`);
  check('空启动轴 200 步长轴：警告映射为循环第 200 步，摘要 / 面板 / 末步定位一致',
    longFlow.beforeLanes.virtual && longFlow.beforeLanes.mounted < 200 &&
    longFlow.beforeLanes.summary === '1' && longFlow.beforeLanes.panel === 1 &&
    longFlow.beforeLanes.loc === '循环轴 第 200 步' &&
    longFlow.beforeLanes.msg.includes('还需冷却 22.2 秒'),
    JSON.stringify(longFlow.beforeLanes));
  check('分轨 / 扁平 / 时间轴 / 按键谱均能从警告定位到虚拟渲染之外的末步并滚动选中，不写草稿',
    longFlow.clicks.lanes.cursor === 199 && longFlow.clicks.lanes.seIndex === '200 / 200' &&
    longFlow.clicks.lanes.exists && longFlow.clicks.lanes.marked &&
    longFlow.clicks.lanes.current && longFlow.clicks.lanes.inView &&
    longFlow.clicks.lanes.scrollLeft > 0 && longFlow.clicks.lanes.writes === 0 &&
    longFlow.clicks.flat.cursor === 199 && longFlow.clicks.flat.seIndex === '200 / 200' &&
    longFlow.clicks.flat.exists && longFlow.clicks.flat.marked &&
    longFlow.clicks.flat.inView && longFlow.clicks.flat.scrollLeft > 0 &&
    longFlow.clicks.time.cursor === 199 && longFlow.clicks.time.exists &&
    longFlow.clicks.time.marked && longFlow.clicks.time.inView &&
    longFlow.clicks.time.scrollLeft > 0 &&
    longFlow.clicks.keys.cursor === 199 && longFlow.clicks.keys.seIndex === '200 / 200' &&
    longFlow.clicks.keys.exists && longFlow.clicks.keys.marked &&
    longFlow.clicks.keys.current && longFlow.clicks.keys.inView &&
    longFlow.clicks.keys.virtual && longFlow.clicks.keys.logical === 200 &&
    longFlow.clicks.keys.groups === 40 &&
    longFlow.clicks.keys.chips > 0 && longFlow.clicks.keys.chips < 200,
    JSON.stringify({ lanes: longFlow.clicks.lanes, flat: longFlow.clicks.flat,
      time: longFlow.clicks.time, keys: longFlow.clicks.keys }));
  check('200 步按键谱搜索与多选仍可用，空启动轴有可读提示，反复切换视图不累积旧 DOM / 滚动容器',
    longFlow.search.count === '2 处' && longFlow.search.hits === 2 &&
    longFlow.emptyKeys.board && longFlow.emptyKeys.chips === 0 && longFlow.emptyKeys.text.length > 0 &&
    longFlow.multi.selection.join() === 'loop:198,loop:199' && longFlow.multi.barOn &&
    longFlow.counts.every(c =>
      c.summaries === 1 && c.childCount === 2 &&
      c.keysBoards === (c.mode === 'keys' ? 1 : 0) &&
      c.laneBoards === (c.mode === 'lanes' ? 1 : 0) &&
      c.segments === ((c.mode === 'flat' || c.mode === 'time') ? 2 : 0) &&
      (c.mode === 'keys'
        ? c.logical === 200 && c.totalSteps > 0 && c.totalSteps < 200
        : true)) &&
    longFlow.traversal.seen === 200 && longFlow.traversal.complete && longFlow.traversal.duplicates === 0 &&
    longFlow.traversal.emptyFrames === 0 && longFlow.traversal.blankVisible === 0 &&
    longFlow.traversal.minMounted > 0 && longFlow.traversal.maxMounted < 200 &&
    longFlow.traversal.firstInView && longFlow.traversal.lastInView &&
    longFlow.traversal.lastSelectable &&
    longFlow.traversal.lastSelect.cursor === 199 &&
    longFlow.traversal.lastSelect.current === '199' &&
    longFlow.traversal.lastSelect.seIndex === '200 / 200' &&
    longFlow.final.cursor === 199 && longFlow.final.current === '199' &&
    longFlow.final.seIndex === '200 / 200' && longFlow.final.snapOk &&
    longFlow.writes.saves.length === 0, JSON.stringify({ search: longFlow.search,
      multi: longFlow.multi, traversal: longFlow.traversal,
      counts: longFlow.counts.slice(0, 8), final: longFlow.final,
      writes: longFlow.writes }));

  const boundaries = await run(`(async () => {
    const box = document.getElementById('timeline-container');
    window.__d2Mode('keys');
    const load = async steps => {
      Timeline.load({ startupSteps: [], loopSteps: steps }, { active: 'loop' });
      await window.__d2Wait(100);
      const board = box.querySelector('.keys-board');
      return {
        total: Number(board.dataset.total), groups: Number(board.dataset.groups),
        virtual: board.dataset.virtual === '1', mounted: board.querySelectorAll('.keys-step').length
      };
    };
    const group = (n, charId) => Array.from({ length: n }, () => ({ type: 'skill', charId, action: 'normal' }));
    const counts = [];
    for (const n of [79, 80, 81]) {
      counts.push(await load(Array.from({ length: n }, (_, i) => ({
        type: 'skill', charId: Math.floor(i / 5) % 2 ? 'camellya' : 'sanhua', action: 'normal'
      }))));
    }
    const forty = await load([...group(40, 'camellya'), ...group(40, 'sanhua')]);
    const over = await load([...group(41, 'camellya'), ...group(39, 'sanhua')]);
    const single = await load(group(200, 'camellya'));
    const notes = await load([...Array.from({ length: 198 }, () => ({ type: 'note', text: '等待' })),
      ...group(2, 'camellya')]);
    const end = box.querySelector('.keys-step[data-index="199"]');
    end?.focus();
    const focused = !!end && document.activeElement === end;
    end?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
    await window.__d2Wait(100);
    const cursor = Timeline.cursorIndex('loop');
    const first = box.querySelector('.keys-step[data-index="0"]');
    first?.click();
    await window.__d2Wait(100);
    const current = box.querySelector('.keys-step.current');
    return { counts, forty, over, single, notes, focused, cursor, firstVisible: current?.dataset.index === '0' &&
      current.getBoundingClientRect().top >= box.querySelector('.tl-summary').getBoundingClientRect().bottom - 1 };
  })()`);
  check('按键谱 79 步完整显示，80 / 81 步启用分组虚拟渲染',
    boundaries.counts.every((v, i) => v.total === 79 + i && (i === 0
      ? !v.virtual && v.mounted === 79 : v.virtual && v.mounted > 0 && v.mounted < v.total)), JSON.stringify(boundaries.counts));
  check('按键谱最大组 40 步仍虚拟，41 步恢复整段挂载',
    boundaries.forty.virtual && !boundaries.over.virtual && boundaries.over.mounted === 80, JSON.stringify(boundaries));
  check('同一角色连续 200 步为单组，完整挂载全部步骤',
    !boundaries.single.virtual && boundaries.single.mounted === 200 && boundaries.single.groups === 1,
    JSON.stringify(boundaries.single));
  check('198 条连续注释与两步技能保留全部卡片，末步可用 Enter 选择，返回首步不被摘要遮挡',
    !boundaries.notes.virtual && boundaries.notes.mounted === 200 && boundaries.notes.groups === 2 &&
    boundaries.focused && boundaries.cursor === 199 && boundaries.firstVisible, JSON.stringify(boundaries));

  console.log('\n按键谱时长编辑原地更新');
  const keysEdit = await run(`(async () => {
    const wait = window.__d2Wait;
    const box = document.getElementById('timeline-container');
    const team = ['camellya', 'sanhua', 'shorekeeper'];
    const loopSteps = [];
    for (let g = 0; g < 40; g += 1) {
      const char = team[g % 3];
      loopSteps.push({ type: 'switch', to: char, duration: 0.5 });
      ['normal', 'resonance', 'echo', 'ultimate'].forEach(action =>
        loopSteps.push({ type: 'skill', charId: char, action, duration: 0.8 }));
    }
    window.__d2Mode('keys');
    Timeline.load({ startupSteps: [], loopSteps }, { active: 'loop' });
    await wait(150);
    const pick = i => box.querySelector('.keys-step[data-index="' + i + '"]');
    const summaryEl = box.querySelector('.tl-summary');
    window.__keepBoard = box.querySelector('.keys-board');
    window.__keepCard0 = pick(0);
    window.__keepCard1 = pick(1);
    const snap = () => {
      const cards = Array.from(box.querySelectorAll('.keys-board .keys-step'));
      const total = summaryEl.querySelector('.sum-chip[data-total]');
      return {
        total: Number(total ? total.dataset.total : NaN),
        totalText: summaryEl.querySelector('.sum-total') ? summaryEl.querySelector('.sum-total').textContent : '',
        loopText: summaryEl.querySelector('.sum-chip.seg[data-seg="loop"]')
          ? summaryEl.querySelector('.sum-chip.seg[data-seg="loop"]').textContent : '',
        warnText: summaryEl.querySelector('.sum-warn b') ? summaryEl.querySelector('.sum-warn b').textContent : '',
        mounted: cards.length,
        sameBoard: box.querySelector('.keys-board') === window.__keepBoard,
        sameCard0: pick(0) === window.__keepCard0,
        sameCard1: pick(1) === window.__keepCard1,
        marks: cards.map(card => {
          const badge = card.querySelector('.step-warn-badge');
          return [Number(card.dataset.index), card.classList.contains('has-warning') ? '1' : '0',
            badge ? badge.textContent : '', card.dataset.tip || '', card.getAttribute('aria-label') || ''].join('|');
        }).join('\\n')
      };
    };
    const initial = snap();
    Timeline.setStepDuration('loop', 1, 1.5);
    await wait(120);
    const edited = snap();
    Timeline.undo();
    await wait(120);
    const undone = snap();
    Timeline.redo();
    await wait(120);
    const redone = snap();
    // 强制全新渲染（新 documentId）作等价基准：警告标记与摘要应与原地刷新一致
    Timeline.load({ startupSteps: [], loopSteps: JSON.parse(JSON.stringify(Timeline.getLoopSteps())) }, { active: 'loop' });
    await wait(150);
    const expected = snap();
    const beforeStructure = box.querySelector('.keys-board');
    const removed = Timeline.removeStep(1);
    await wait(140);
    const structural = {
      rebuilt: box.querySelector('.keys-board') !== beforeStructure,
      removed: !!removed,
      total: Number(box.querySelector('.keys-board').dataset.total),
      firstSteps: [0, 1, 2].map(i => pick(i) ? pick(i).className : '')
    };
    // 单独加载带注释的长轴，避免末步定位影响前面的同视口对照。
    const note = '⚠ 切人前  ⚠ 等待共鸣';
    loopSteps[199] = { type: 'note', text: note };
    Timeline.load({ startupSteps: [], loopSteps }, { active: 'loop' });
    const notesBoard = box.querySelector('.keys-board');
    Timeline.setStepDuration('loop', 1, 1.6);
    const wasOffscreen = !pick(199);
    TimelineKeysView.syncCursor(box, 199);
    const last = pick(199);
    const notePreserved = wasOffscreen && notesBoard === box.querySelector('.keys-board') &&
      last?.dataset.tip.startsWith(note) && last.getAttribute('aria-label') === last.dataset.tip;
    return {
      initial, edited, undone, redone, expected, structural, notePreserved,
      summaryKept: box.querySelector('.tl-summary') !== null
    };
  })()`);
  check('按键谱时长编辑原地刷新摘要，已挂载卡片与看板节点不重建',
    keysEdit.edited.sameBoard && keysEdit.edited.sameCard0 && keysEdit.edited.sameCard1 &&
    keysEdit.edited.mounted === keysEdit.initial.mounted &&
    Math.abs(keysEdit.edited.total - (keysEdit.initial.total + 0.7)) < 1e-6 &&
    keysEdit.edited.totalText.includes(keysEdit.edited.total.toFixed(1)) &&
    keysEdit.edited.loopText.includes(keysEdit.edited.total.toFixed(1)) &&
    keysEdit.edited.total !== keysEdit.initial.total,
    JSON.stringify({ initial: keysEdit.initial.total, edited: keysEdit.edited }));
  check('按键谱时长编辑原地刷新的警告标记与摘要和全新渲染一致',
    keysEdit.expected.marks === keysEdit.redone.marks &&
    keysEdit.expected.total === keysEdit.redone.total &&
    keysEdit.expected.loopText === keysEdit.redone.loopText &&
    keysEdit.expected.warnText === keysEdit.redone.warnText,
    JSON.stringify({ expected: keysEdit.expected.total, redone: keysEdit.redone.total,
      expectedMarks: keysEdit.expected.marks.length, redoneMarks: keysEdit.redone.marks.length }));
  check('按键谱时长编辑一次撤销恢复原值，重做回到新值，节点持续复用',
    keysEdit.undone.sameBoard && keysEdit.undone.sameCard1 &&
    keysEdit.undone.total === keysEdit.initial.total &&
    keysEdit.undone.loopText === keysEdit.initial.loopText &&
    keysEdit.undone.marks === keysEdit.initial.marks &&
    keysEdit.redone.sameBoard && keysEdit.redone.sameCard1 &&
    keysEdit.redone.total === keysEdit.edited.total &&
    keysEdit.redone.marks === keysEdit.edited.marks,
    JSON.stringify({ undone: keysEdit.undone, redone: keysEdit.redone }));
  check('调时后滚入末步，注释中的警告符号和全文保留在悬停及无障碍提示中', keysEdit.notePreserved);
  check('按键谱结构变化回退为重建，步骤数与卡片更新',
    keysEdit.structural.rebuilt && keysEdit.structural.removed && keysEdit.structural.total === 199 &&
    keysEdit.structural.firstSteps[1].includes('keys-step'),
    JSON.stringify(keysEdit.structural));

  console.log('\n时间轴与分轨长轴原地更新');
  const movedWarning = await run(`(async () => {
    const box = document.getElementById('timeline-container');
    window.__d2Mode('time');
    Timeline.load({ startupSteps: [], loopSteps: [1, 1, 1, 30, 1].map((duration, i) => ({
      type: 'skill', charId: 'camellya', action: i % 2 ? 'normal' : 'ultimate', duration
    })) }, { active: 'loop' });
    await window.__d2Wait(150);
    const card = i => box.querySelector('.time-block[data-index="' + i + '"]');
    const initial = card(2);
    const valid = i => [2, 4].every(j => {
      const el = card(j);
      return el.classList.contains('has-warning') === (i === j) &&
        el.querySelectorAll('.step-warn-badge').length === Number(i === j) &&
        el.dataset.tip.includes('⚠') === (i === j) && el.getAttribute('aria-label') === el.dataset.tip;
    });
    const before = valid(2);
    Timeline.setSelection([1, 3].map(index => ({segment: 'loop', index})));
    Timeline.updateSelected((step, ref) => ({ ...step, duration: ref.index === 1 ? 30 : 1 }));
    await window.__d2Wait(150);
    const after = valid(4);
    const reused = card(2) === initial;
    Timeline.undo();
    await window.__d2Wait(150);
    return { before, after, reused, undo: valid(2) };
  })()`);
  check('批量调时保持警告总数时，原地移除旧冷却标记、提示并支持撤销',
    Object.values(movedWarning).every(Boolean), JSON.stringify(movedWarning));
  const timePatch = await run(`(async () => {
    const wait = window.__d2Wait;
    const box = document.getElementById('timeline-container');
    const team = ['camellya', 'sanhua', 'shorekeeper'];
    const loopSteps = Array.from({ length: 200 }, (_, i) => ({
      type: 'skill', charId: team[i % 3], action: ['normal', 'resonance', 'echo', 'ultimate'][i % 4], duration: 0.8
    }));
    const startupSteps = [{ type: 'skill', charId: 'camellya', action: 'normal', duration: 0.5 }];
    window.__d2Mode('time');
    Timeline.load({ startupSteps, loopSteps }, { active: 'loop' });
    await wait(200);
    const card = i => box.querySelector('.time-block[data-segment="loop"][data-index="' + i + '"]');
    const loopRuler = () => box.querySelector('.tl-segment[data-segment="loop"] .time-ruler');
    const snap = () => {
      const summary = box.querySelector('.tl-summary');
      const ruler = loopRuler();
      const cards = Array.from(box.querySelectorAll('.time-block'));
      return {
        total: summary.querySelector('.sum-chip[data-total]')?.dataset.total,
        loopSeg: summary.querySelector('.sum-chip.seg[data-seg="loop"]')?.textContent,
        metas: Array.from(box.querySelectorAll('.tl-seg-meta')).map(el => el.textContent).join(' / '),
        ticks: ruler ? Array.from(ruler.children).map(t => t.style.left + ':' + t.textContent).join('|') : '',
        cards: cards.map(c => [c.dataset.segment, c.dataset.index, c.style.left, c.style.width,
          c.querySelector('.step-dur')?.textContent, c.dataset.tip, c.getAttribute('aria-label'), c.className].join('|')).join('\\n')
      };
    };
    const before = snap();
    const track = box.querySelector('.tl-segment[data-segment="loop"] .time-track');
    const ruler = loopRuler();
    const card0 = card(0);
    const tick0 = ruler.children[0];
    Timeline.setStepDuration('loop', 0, 1.6);
    await wait(150);
    const edited = snap();
    const kept = card(0) === card0 && box.querySelector('.tl-segment[data-segment="loop"] .time-track') === track &&
      loopRuler() === ruler && ruler.children[0] === tick0;
    Timeline.undo();
    await wait(120);
    const undone = snap();
    Timeline.redo();
    await wait(120);
    const redone = snap();
    Timeline.load({ startupSteps: JSON.parse(JSON.stringify(Timeline.getStartupSteps())),
      loopSteps: JSON.parse(JSON.stringify(Timeline.getLoopSteps())) }, { active: 'loop' });
    await wait(200);
    const expected = snap();
    const trackBeforeRemove = box.querySelector('.tl-segment[data-segment="loop"] .time-track');
    Timeline.removeStep(1);
    await wait(150);
    const totalAfterRemove = Number(box.querySelector('.tl-summary .sum-chip[data-total]')?.dataset.total);
    const rebuilt = box.querySelector('.tl-segment[data-segment="loop"] .time-track') !== trackBeforeRemove;
    Timeline.load({ startupSteps, loopSteps }, { active: 'loop' });
    await wait(180);
    box.scrollLeft = box.scrollWidth;
    await wait(120);
    Timeline.setStepDuration('loop', 199, 1.5);
    await wait(150);
    const last = card(199);
    const endKept = box.scrollLeft > 0 &&
      box.scrollLeft + box.clientWidth >= box.scrollWidth - 4 &&
      !!last && last.querySelector('.step-dur')?.textContent === '1.5s' &&
      (last.dataset.tip || '').includes('1.5s');
    const trackBeforeZoom = box.querySelector('.tl-segment[data-segment="loop"] .time-track');
    Timeline.setPxPerSec(60);
    Timeline.render(box);
    await wait(120);
    const zoomRebuilt = box.querySelector('.tl-segment[data-segment="loop"] .time-track') !== trackBeforeZoom;
    Timeline.setPxPerSec(40);
    Timeline.render(box);
    await wait(100);
    return { before, edited, undone, redone, expected, kept, rebuilt, totalAfterRemove, endKept,
      zoomRebuilt };
  })()`);
  check('时间轴 200 步调时原地刷新卡片 / 刻度 / 摘要并保持节点复用',
    timePatch.kept &&
    Number(timePatch.edited.total) > Number(timePatch.before.total) &&
    timePatch.edited.metas !== timePatch.before.metas &&
    timePatch.edited.ticks !== timePatch.before.ticks &&
    timePatch.edited.cards !== timePatch.before.cards,
    JSON.stringify({ kept: timePatch.kept, before: timePatch.before.total, edited: timePatch.edited.total }));
  check('时间轴原地刷新的摘要 / 刻度 / 卡片与全新渲染完全一致',
    timePatch.redone.total === timePatch.expected.total &&
    timePatch.redone.loopSeg === timePatch.expected.loopSeg &&
    timePatch.redone.metas === timePatch.expected.metas &&
    timePatch.redone.ticks === timePatch.expected.ticks &&
    timePatch.redone.cards === timePatch.expected.cards &&
    timePatch.undone.cards === timePatch.before.cards,
    JSON.stringify({ expected: timePatch.expected.total, redone: timePatch.redone.total }));
  check('时间轴结构变化与缩放回退重建，末步调时保持贴右滚动锚点',
    timePatch.rebuilt && timePatch.totalAfterRemove < Number(timePatch.expected.total) &&
    timePatch.endKept && timePatch.zoomRebuilt,
    JSON.stringify({ rebuilt: timePatch.rebuilt, afterRemove: timePatch.totalAfterRemove,
      endKept: timePatch.endKept, zoomRebuilt: timePatch.zoomRebuilt }));

  const lanePatch = await run(`(async () => {
    const wait = window.__d2Wait;
    const box = document.getElementById('timeline-container');
    const team = ['camellya', 'sanhua', 'shorekeeper'];
    const loopSteps = Array.from({ length: 200 }, (_, i) => ({
      type: 'skill', charId: team[i % 3], action: ['normal', 'heavy', 'resonance', 'echo', 'ultimate'][i % 5], duration: 0.8
    }));
    window.__d2Mode('lanes');
    Timeline.load({ startupSteps: [], loopSteps }, { active: 'loop' });
    await wait(220);
    const snap = () => {
      const summary = box.querySelector('.tl-summary');
      const cols = Array.from(box.querySelectorAll('.lane-column')).map(item => {
        const card = item.querySelector('.lane-step');
        return [item.dataset.index, item.querySelector('.lane-time')?.textContent, card?.dataset.interval,
          card?.querySelector('.step-dur')?.textContent, card?.dataset.tip, card?.className].join('|');
      }).join('\\n');
      return { total: summary.querySelector('.sum-chip[data-total]')?.dataset.total, cols };
    };
    const before = snap();
    const col0 = box.querySelector('.lane-column[data-index="0"]');
    Timeline.setStepDuration('loop', 0, 1.6);
    await wait(150);
    const edited = snap();
    const keptColumn = box.querySelector('.lane-column[data-index="0"]') === col0;
    Timeline.undo();
    await wait(120);
    const undone = snap();
    Timeline.redo();
    await wait(120);
    const redone = snap();
    Timeline.load({ startupSteps: [], loopSteps: JSON.parse(JSON.stringify(Timeline.getLoopSteps())) }, { active: 'loop' });
    await wait(220);
    const expected = snap();
    box.scrollLeft = 1100;
    await wait(180);
    const expectedScrolled = snap();
    Timeline.load({ startupSteps: [], loopSteps }, { active: 'loop' });
    await wait(200);
    Timeline.setStepDuration('loop', 0, 1.6);
    await wait(120);
    box.scrollLeft = 1100;
    await wait(180);
    const scrolled = Object.assign(snap(), {
      virtual: !!box.querySelector('.lane-track.virtual'),
      mounted: box.querySelectorAll('.lane-column').length
    });
    const colAfter = box.querySelector('.lane-column');
    const idx = Number(colAfter.dataset.index);
    Timeline.setStepDuration('loop', idx, 1.4);
    await wait(150);
    const afterScrollEdit = box.querySelector('.lane-column[data-index="' + idx + '"]') === colAfter;
    return { before, edited, undone, redone, expected, expectedScrolled, scrolled,
      keptColumn, afterScrollEdit, idx };
  })()`);
  check('分轨 200 步调时原地刷新并保持虚拟列节点复用',
    lanePatch.keptColumn &&
    Number(lanePatch.edited.total) > Number(lanePatch.before.total) &&
    lanePatch.edited.cols !== lanePatch.before.cols,
    JSON.stringify({ kept: lanePatch.keptColumn, before: lanePatch.before.total, edited: lanePatch.edited.total }));
  check('分轨原地刷新的摘要 / 已挂载列与全新渲染一致，撤销重做恢复原值',
    lanePatch.redone.total === lanePatch.expected.total &&
    lanePatch.redone.cols === lanePatch.expected.cols &&
    lanePatch.undone.cols === lanePatch.before.cols,
    JSON.stringify({ expected: lanePatch.expected.total, redone: lanePatch.redone.total }));
  check('分轨调时后滚动虚拟窗口挂载新时长，滚动后继续调时仍原地更新',
    lanePatch.scrolled.virtual && lanePatch.scrolled.mounted > 0 && lanePatch.scrolled.mounted < 200 &&
    lanePatch.scrolled.cols === lanePatch.expectedScrolled.cols &&
    lanePatch.afterScrollEdit,
    JSON.stringify({ mounted: lanePatch.scrolled.mounted, same: lanePatch.scrolled.cols === lanePatch.expectedScrolled.cols,
      afterScrollEdit: lanePatch.afterScrollEdit }));

  const keysVirtual = await run(`(async () => {
    const wait = window.__d2Wait;
    const box = document.getElementById('timeline-container');
    const team = ['camellya', 'sanhua', 'shorekeeper'];
    const loopSteps = [];
    for (let g = 0; g < 40; g += 1) {
      const char = team[g % 3];
      loopSteps.push({ type: 'switch', to: char, duration: 0.5 });
      ['normal', 'resonance', 'echo', 'ultimate'].forEach(action =>
        loopSteps.push({ type: 'skill', charId: char, action, duration: 0.8 }));
    }
    window.__d2Mode('keys');
    Timeline.load({ startupSteps: [], loopSteps }, { active: 'loop' });
    await wait(240);
    const board = box.querySelector('.keys-board');
    const groups = Array.from(board.querySelectorAll('.keys-group'));
    const mounted = groups.filter(g => g.dataset.mounted === '1');
    const unmounted = groups.filter(g => g.dataset.mounted !== '1');
    const initial = {
      virtual: board.dataset.virtual === '1',
      groups: groups.length,
      mounted: mounted.length,
      unmountedContent: unmounted.filter(g => g.querySelector('.keys-rail') || g.querySelector('.keys-step')).length,
      mountedRails: mounted.filter(g => g.querySelector('.keys-rail')).length,
      cv: getComputedStyle(unmounted[0] || groups[0]).contentVisibility,
      cvMounted: getComputedStyle(mounted[0] || groups[0]).contentVisibility,
      minHeights: unmounted.every(g => parseFloat(g.style.minHeight) > 0)
    };
    box.scrollTop = box.scrollHeight;
    await wait(220);
    const endGroups = Array.from(board.querySelectorAll('.keys-group'));
    const end = {
      lastMounted: endGroups[39]?.dataset.mounted === '1',
      lastRails: endGroups[39]?.querySelectorAll('.keys-rail').length || 0,
      lastCard: !!board.querySelector('.keys-step[data-index="199"]'),
      topStripped: endGroups[0]?.dataset.mounted === '0' && !endGroups[0]?.querySelector('.keys-rail')
    };
    box.scrollTop = 0;
    await wait(200);
    const back = Array.from(board.querySelectorAll('.keys-group'));
    const restored = {
      firstMounted: back[0]?.dataset.mounted === '1',
      firstRails: back[0]?.querySelectorAll('.keys-rail').length || 0,
      lastRails: back[39]?.querySelector('.keys-rail') ? 1 : 0
    };
    Timeline.load({ startupSteps: [], loopSteps: Array.from({ length: 200 }, (_, i) => ({
      type: 'skill', charId: 'camellya', action: i % 2 ? 'normal' : 'resonance'
    })) }, { active: 'loop' });
    await wait(180);
    const single = box.querySelector('.keys-board');
    const nonVirtual = {
      virtual: single.dataset.virtual === '1',
      rails: single.querySelectorAll('.keys-rail').length,
      steps: single.querySelectorAll('.keys-step').length
    };
    return { initial, end, restored, nonVirtual };
  })()`);
  check('按键谱虚拟看板离屏组仅保留等高占位并启用 content-visibility',
    keysVirtual.initial.virtual && keysVirtual.initial.groups === 40 &&
    keysVirtual.initial.mounted > 0 && keysVirtual.initial.mounted < 40 &&
    keysVirtual.initial.unmountedContent === 0 &&
    keysVirtual.initial.mountedRails === keysVirtual.initial.mounted &&
    keysVirtual.initial.cv === 'auto' && keysVirtual.initial.cvMounted === 'visible' &&
    keysVirtual.initial.minHeights,
    JSON.stringify(keysVirtual.initial));
  check('按键谱滚动到末步重新挂载末组侧栏与卡片，返回顶部卸载并保持单组非虚拟完整挂载',
    keysVirtual.end.lastMounted && keysVirtual.end.lastRails === 1 && keysVirtual.end.lastCard &&
    keysVirtual.end.topStripped &&
    keysVirtual.restored.firstMounted && keysVirtual.restored.firstRails >= 1 &&
    keysVirtual.restored.lastRails === 0 &&
    !keysVirtual.nonVirtual.virtual && keysVirtual.nonVirtual.rails === 1 &&
    keysVirtual.nonVirtual.steps === 200,
    JSON.stringify({ end: keysVirtual.end, restored: keysVirtual.restored, nonVirtual: keysVirtual.nonVirtual }));

  /* ---------- 7. 缺包 / 无效目标 / 队伍级警告 / 角色包恢复 ---------- */

  console.log('\n缺包、无效目标、队伍级警告与角色包恢复');
  await seedAndReload(SAMPLE);
  const packFlow = await run(`(async () => {
    const wait = window.__d2Wait;
    App.applyTeam(['camellya', 'sanhua', 'd2-ghost']);
    Timeline.load({
      startupSteps: [],
      loopSteps: [
        { type: 'skill', charId: 'camellya', action: 'normal' },
        { type: 'switch', to: 'd2-ghost' },
        { type: 'skill', charId: 'd2-ghost', action: 'ultimate', duration: 1.2 },
        { type: 'skill', charId: 'd2-ghost', action: 'ultimate', duration: 1.2 },
        { type: 'switch', to: '' },
        { type: 'skill', charId: 'yinlin', action: 'resonance', duration: 1.2 },
        { type: 'skill', charId: 'camellya', action: 'normal' }
      ]
    }, { active: 'loop' });
    await wait(430);
    window.__d2ResetWrites();
    window.__d2OpenWarnings();
    await wait(120);
    const state = window.__d2WarnState();
    const stepsBefore = JSON.stringify(Timeline.getLoopSteps());
    const missing = state.items.filter(w => w.msg.includes('角色包缺失'));
    const targets = state.items.filter(w => w.msg.includes('无效目标') || w.msg.includes('缺少有效目标角色'));
    const unknownCdWarning = state.items.some(w => w.index === 4 && w.msg.includes('还需冷却'));
    // 点击缺包警告定位第 4 步（索引 3）
    const missBtn = [...document.querySelectorAll('#panel-warnings button.warning-link')]
      .find(b => Number(b.dataset.index) === 3);
    if (missBtn) missBtn.click();
    await wait(100);
    const clicked = {
      cursor: Timeline.cursorIndex('loop'),
      seIndex: document.querySelector('.se-index')?.textContent || '',
      seName: document.querySelector('.se-name')?.textContent || '',
      activeTab: document.querySelector('.inspector-tab.active')?.dataset.tab || ''
    };
    // 点击无效目标（空目标索引 4）
    window.__d2OpenWarnings();
    await wait(60);
    const emptyBtn = [...document.querySelectorAll('#panel-warnings button.warning-link')]
      .find(b => Number(b.dataset.index) === 4);
    if (emptyBtn) emptyBtn.click();
    await wait(100);
    const clickedEmpty = {
      cursor: Timeline.cursorIndex('loop'),
      seIndex: document.querySelector('.se-index')?.textContent || '',
      seName: document.querySelector('.se-name')?.textContent || ''
    };
    // 恢复角色包（未提供冷却 → 回退默认但来源为 default，不报冷却）
    window.__d2Desktop.setPacks([{
      fileName: 'd2-ghost.json', source: 'user',
      data: {
        format: 'wwcharacters', version: 1, pack: 'd2-pack',
        characters: [{ id: 'd2-ghost', name: '回归角色', rarity: 4, element: 'aero',
          weapon: 'sword', role: 'buffer', roles: ['support'], notes: [] }]
      }
    }]);
    await AppPacks.reload(true);
    await wait(200);
    window.__d2OpenWarnings();
    await wait(80);
    const restoredState = window.__d2WarnState();
    const restored = {
      state: restoredState,
      known: !!getChar('d2-ghost'),
      seqSame: JSON.stringify(Timeline.getLoopSteps()) === stepsBefore,
      fallbackCd: getChar('d2-ghost').skills.ultimate.cd,
      fallbackKnown: getChar('d2-ghost').ultimateCdKnown,
      stillUnknownNoCd: !restoredState.items.some(w => w.index === 3 && w.msg.includes('还需冷却'))
    };
    // 提供可信冷却 → 同角色重复使用应出现共鸣解放冷却冲突
    window.__d2Desktop.setPacks([{
      fileName: 'd2-ghost.json', source: 'user',
      data: {
        format: 'wwcharacters', version: 1, pack: 'd2-pack',
        characters: [{ id: 'd2-ghost', name: '回归角色', rarity: 4, element: 'aero',
          weapon: 'sword', role: 'buffer', roles: ['support'], notes: [], ultimateCd: 25 }]
      }
    }]);
    await AppPacks.reload(true);
    await wait(200);
    window.__d2OpenWarnings();
    await wait(80);
    const dataCd = {
      state: window.__d2WarnState(),
      known: getChar('d2-ghost').ultimateCdKnown,
      source: getChar('d2-ghost').ultimateCdSource
    };
    // 清空角色包回到样本队伍准备队伍级警告
    window.__d2Desktop.setPacks([]);
    await AppPacks.reload(true);
    await wait(150);
    App.applyTeam(['aemeath', 'denia', 'shorekeeper']);
    Timeline.load({
      startupSteps: [],
      loopSteps: [
        { type: 'skill', charId: 'shorekeeper', action: 'normal' }
      ]
    }, { active: 'loop' });
    await wait(380);
    window.__d2OpenWarnings();
    await wait(100);
    const teamState = window.__d2WarnState();
    const snapBefore = window.__d2Snap();
    const teamItem = document.querySelector('#panel-warnings .warning-item');
    if (teamItem) teamItem.click();
    await wait(80);
    const teamWarn = {
      teamState,
      hasNoLink: teamState.links === 0 && teamState.marked.length === 0 && teamState.panel === 1,
      text: teamState.items[0]?.msg || '',
      clickNoJump: window.__d2Snap() === snapBefore
    };
    return { state, missingCount: missing.length, targetCount: targets.length, unknownCdWarning,
      stepsBeforeLen: JSON.parse(stepsBefore).length, clicked, clickedEmpty, restored, dataCd, teamWarn };
  })()`);
  check('缺包与无效目标区分提示，未知冷却（回退 10s）不生成冷却秒数，步骤与角色 ID 保持原样',
    packFlow.state.summary === '5' && packFlow.state.panel === 5 &&
    packFlow.state.marked.join() === 'loop:1,loop:2,loop:3,loop:4,loop:5' &&
    packFlow.missingCount === 3 && packFlow.targetCount === 2 &&
    packFlow.state.items.filter(w => w.msg.includes('角色包缺失'))
      .every(w => w.msg.includes('d2-ghost') && w.msg.includes('保留原步骤与槽位')) &&
    packFlow.state.items.some(w => w.loc === '循环轴 第 2 步' && w.msg.includes('角色包缺失')) &&
    packFlow.state.items.some(w => w.msg.includes('缺少有效目标角色')) &&
    packFlow.state.items.some(w => w.msg.includes('无效目标') && w.msg.includes('吟霖') && w.msg.includes('yinlin')) &&
    packFlow.unknownCdWarning === false && packFlow.stepsBeforeLen === 7,
    JSON.stringify(packFlow.state));
  check('点击缺包 / 无效目标警告都能定位到对应动作并刷新详情与编辑条',
    packFlow.clicked.cursor === 3 && packFlow.clicked.seIndex === '4 / 7' &&
    packFlow.clicked.seName.includes('d2-ghost') && packFlow.clicked.activeTab === 'step' &&
    packFlow.clickedEmpty.cursor === 4 && packFlow.clickedEmpty.seIndex === '5 / 7' &&
    packFlow.clickedEmpty.seName.length > 0, JSON.stringify({ a: packFlow.clicked, b: packFlow.clickedEmpty }));
  check('缺失角色包补回后重新判断：缺包提示消失，步骤序列不变；未给冷却仍不报冷却秒数',
    packFlow.restored.known && packFlow.restored.seqSame &&
    packFlow.restored.fallbackCd === 180 && packFlow.restored.fallbackKnown === false &&
    packFlow.restored.state.summary === '2' && packFlow.restored.state.panel === 2 &&
    packFlow.restored.state.marked.join() === 'loop:4,loop:5' &&
    !packFlow.restored.state.items.some(w => w.msg.includes('角色包缺失')) &&
    packFlow.restored.stillUnknownNoCd &&
    packFlow.restored.state.items.filter(w => w.msg.includes('无效目标') || w.msg.includes('缺少有效目标角色')).length === 2,
    JSON.stringify({ restored: packFlow.restored }));
  check('角色包提供可信冷却后，同一角色重复使用共鸣解放重新出现冷却冲突并带确定剩余秒数',
    packFlow.dataCd.known && packFlow.dataCd.source === 'data' &&
    packFlow.dataCd.state.summary === '3' && packFlow.dataCd.state.panel === 3 &&
    packFlow.dataCd.state.marked.join() === 'loop:3,loop:4,loop:5' &&
    packFlow.dataCd.state.items.some(w => w.seg === 'loop' && w.index === 3 &&
      w.loc === '循环轴 第 4 步' && w.msg.includes('回归角色·共鸣解放还需冷却 23.8 秒')),
    JSON.stringify(packFlow.dataCd));
  check('队伍级偏谐互斥警告保留说明但不虚构跳转：无步骤标记、无定位按钮、点击不改变选区',
    packFlow.teamWarn.hasNoLink && packFlow.teamWarn.text.includes('偏谐互斥') &&
    packFlow.teamWarn.text.includes('震谐') && packFlow.teamWarn.text.includes('集谐') &&
    packFlow.teamWarn.text.includes('同一敌人只能存在一种偏移') &&
    packFlow.teamWarn.clickNoJump, JSON.stringify(packFlow.teamWarn));

  /* ---------- 8. 四张截图与两种尺寸可达性 ---------- */

  console.log('\n两种尺寸截图与操作入口');
  const shotDir = process.env.E1E2_SCREENSHOT_DIR;
  if (shotDir) fs.mkdirSync(shotDir, { recursive: true });

  for (const [width, height] of [[1180, 760], [820, 560]]) {
    win.setContentSize(width, height);
    await waitFor('innerWidth === ' + width + ' && innerHeight === ' + height, 3000);
    await sleep(380);
    // 按键谱截图：样例循环轴，选中第 8 步椿 E
    await seedAndReload(SAMPLE);
    const keysSnap = await run(`(async () => {
      const wait = window.__d2Wait;
      window.__d2Mode('keys');
      await wait(160);
      window.__d2ClickKey(7, false);
      await wait(100);
      const box = document.getElementById('timeline-container');
      const groups = [...box.querySelectorAll('.keys-group')];
      const chips = [...box.querySelectorAll('.keys-step')];
      const hitTest = el => {
        const r = el.getBoundingClientRect();
        if (!r.width || !r.height || r.left < -1 || r.top < -1 || r.right > innerWidth + 1 || r.bottom > innerHeight + 1) return false;
        const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
        return !!hit && (hit === el || el.contains(hit) || hit.contains(el));
      };
      const visibleStep = box.querySelector('.keys-step.current');
      const boxRect = box.getBoundingClientRect();
      const vRect = visibleStep?.getBoundingClientRect();
      return {
        view: Timeline.getViewMode(),
        groups: groups.length,
        chips: chips.length,
        allKeysHit: chips.every(hitTest),
        current: visibleStep?.dataset.index || null,
        currentInView: !!vRect && vRect.left >= boxRect.left - 1 && vRect.right <= boxRect.right + 1 &&
          vRect.top >= boxRect.top - 1 && vRect.bottom <= boxRect.bottom + 1,
        seIndex: document.querySelector('.se-index')?.textContent || '',
        seName: document.querySelector('.se-name')?.textContent || '',
        editBarVisible: !document.getElementById('step-edit').hidden &&
          document.getElementById('step-edit').getBoundingClientRect().height > 0,
        keysModeHit: hitTest(document.querySelector('#mode-toggle [data-mode="keys"]')),
        searchHit: hitTest(document.getElementById('ae-step-search')),
        canvas: [innerWidth, innerHeight]
      };
    })()`);
    check(width + '×' + height + ' 按键谱三组十步与选中第 8 步可见可点，编辑条与搜索入口不裁切',
      keysSnap.view === 'keys' && keysSnap.groups === 3 && keysSnap.chips === 10 &&
      keysSnap.allKeysHit && keysSnap.current === '7' && keysSnap.currentInView &&
      keysSnap.seIndex === '8 / 10' && keysSnap.seName.includes('椿') &&
      keysSnap.seName.includes('共鸣') && keysSnap.editBarVisible &&
      keysSnap.keysModeHit && keysSnap.searchHit &&
      keysSnap.canvas.join() === width + ',' + height, JSON.stringify(keysSnap));
    if (shotDir) {
      const png = (await win.webContents.capturePage()).toPNG();
      fs.writeFileSync(path.join(shotDir, 'e1-keys-' + width + '.png'), png);
    }

    // 警告定位截图：插入椿共鸣解放后打开警告列表并选中冲突步
    const warnSnap = await run(`(async () => {
      const wait = window.__d2Wait;
      window.__d2Mode('lanes');
      await wait(120);
      window.__d2Seg('loop');
      await wait(80);
      AppSkillsPanel.selectCharacter('camellya');
      const steps = window.__d2Orig.loopSteps.slice();
      steps.splice(8, 0, { type: 'skill', charId: 'camellya', action: 'ultimate', duration: 2.8 });
      Timeline.load({ startupSteps: window.__d2Orig.startupSteps, loopSteps: steps }, { active: 'loop' });
      await wait(200);
      window.__d2OpenWarnings();
      await wait(140);
      const btn = document.querySelector('#panel-warnings button.warning-link[data-segment="loop"][data-index="10"]');
      if (btn) btn.click();
      await wait(140);
      // 保持选中并切回警告标签，显示定位后的警告列表
      const tab = document.querySelector('.inspector-tab[data-tab="warnings"]');
      if (tab) tab.click();
      await wait(160);
      const box = document.getElementById('timeline-container');
      const panel = document.getElementById('panel-warnings');
      const cooldownItem = [...panel.querySelectorAll('.warning-item')]
        .find(el => Number(el.dataset.index) === 10 && (el.textContent || '').includes('还需冷却 22.1 秒'));
      if (cooldownItem) cooldownItem.scrollIntoView({ block: 'nearest' });
      await wait(80);
      const current = box.querySelector('.current .lane-step');
      const cRect = current?.getBoundingClientRect();
      const boxRect = box.getBoundingClientRect();
      const itemRect = cooldownItem?.getBoundingClientRect();
      const panelRect = panel.getBoundingClientRect();
      const hitTest = el => {
        const r = el.getBoundingClientRect();
        if (!r.width || !r.height || r.left < -1 || r.top < -1 || r.right > innerWidth + 1 || r.bottom > innerHeight + 1) return false;
        const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
        return !!hit && (hit === el || el.contains(hit) || hit.contains(el));
      };
      return {
        summary: box.querySelector('.sum-warn b')?.textContent || '',
        panelCount: panel.querySelectorAll('.warning-item').length,
        warningsTabActive: document.querySelector('.inspector-tab.active')?.dataset.tab === 'warnings' &&
          panel.classList.contains('active'),
        cooldownFound: !!cooldownItem,
        cooldownText: cooldownItem?.textContent || '',
        cooldownVisible: !!itemRect && itemRect.top >= panelRect.top - 1 && itemRect.bottom <= panelRect.bottom + 1 &&
          itemRect.right <= innerWidth + 1 && itemRect.left >= 0,
        current: current?.dataset.index || null,
        currentWarning: current?.classList.contains('has-warning') || false,
        currentInView: !!cRect && cRect.left >= boxRect.left - 1 && cRect.right <= boxRect.right + 1,
        seIndex: document.querySelector('.se-index')?.textContent || '',
        seName: document.querySelector('.se-name')?.textContent || '',
        summaryHit: hitTest(box.querySelector('.sum-warn')),
        canvas: [innerWidth, innerHeight]
      };
    })()`);
    check(width + '×' + height + ' 警告定位：循环第 11 步冷却提示在面板可见，选中步高亮且入口可点',
      warnSnap.summary === '2' && warnSnap.panelCount === 2 && warnSnap.warningsTabActive &&
      warnSnap.cooldownFound && warnSnap.cooldownText.includes('循环轴 第 11 步') &&
      warnSnap.cooldownText.includes('还需冷却 22.1 秒') && warnSnap.cooldownVisible &&
      warnSnap.current === '10' && warnSnap.currentWarning && warnSnap.currentInView &&
      warnSnap.seIndex === '11 / 11' && warnSnap.seName.includes('椿') &&
      warnSnap.seName.includes('共鸣') && warnSnap.summaryHit &&
      warnSnap.canvas.join() === width + ',' + height, JSON.stringify(warnSnap));
    if (shotDir) {
      const png = (await win.webContents.capturePage()).toPNG();
      fs.writeFileSync(path.join(shotDir, 'e2-warning-' + width + '.png'), png);
    }
  }
  win.setContentSize(1180, 760);
  await sleep(200);

  const localized = await run(`(async () => {
    I18n.setLang('en');
    window.__d2OpenWarnings();
    await window.__d2Wait(100);
    const en = window.__d2WarnState();
    I18n.setLang('zh');
    await window.__d2Wait(100);
    return { en, zh: window.__d2WarnState() };
  })()`);
  check('中英文切换同步更新步骤位置与共鸣解放冷却警告，保留目标索引',
    localized.en.items.some(w => w.index === 10 && w.loc === 'Loop Step 11' && w.msg.includes('22.1') &&
      w.msg.includes('cooldown')) &&
    !localized.en.items.some(w => w.msg.includes('Concerto') || w.msg.includes('未满变奏')) &&
    !/[\u4e00-\u9fff]/.test(localized.en.title + localized.en.items.map(w => w.loc + w.msg).join('')) &&
    localized.zh.items.some(w => w.index === 10 && w.loc === '循环轴 第 11 步' && w.msg.includes('还需冷却 22.1 秒')),
    JSON.stringify(localized.en.items));
  check('运行期间无未处理的页面错误', pageErrors.length === 0, pageErrors.join(' | '));

  console.log('\n' + '-'.repeat(56));
  console.log(`E1 按键谱与 E2 警告定位集成测试: ${pass + fail} 项 · 通过 ${pass} · 失败 ${fail}`);
  console.log('临时目录: ' + TMP);
  console.log('-'.repeat(56));
  app.exit(fail ? 1 : 0);
}

const watchdog = setTimeout(() => {
  console.error('\n✗ 测试超时（300s）');
  app.exit(1);
}, 300000);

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
