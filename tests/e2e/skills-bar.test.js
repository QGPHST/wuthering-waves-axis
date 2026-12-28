/* ============================================================
 * Electron 集成测试 · 1.1.0 C2 底部技能栏与技能插入
 *
 * 覆盖: 单行当前角色技能栏 / 头像切换不写轴 / 空队入口 / 缺包占位 /
 *       选中步骤后插入 E、Q 与两次撤销 / 显式切人 / 空段与无选中追加 /
 *       拖拽载荷与首尾中间间隙 / 跨段插入 / 199→200 与满段拒绝 /
 *       注释取消、提交与队伍变化复核 / 经典布局回退
 *
 * 运行: npm run test:e2e:skills，可选 D1_SCREENSHOT_DIR 输出两种尺寸截图
 * 说明: 使用临时 userData，不读取 examples/ 下的个人样例。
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
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'wwaxis-c2-e2e-'));
app.commandLine.appendSwitch('force-device-scale-factor', '1');
// 测试窗口被终端遮挡时仍持续渲染，避免抽屉过渡 / rAF 在无人值守时停摆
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
    if (typeof AppSkillsPanel === 'undefined' || typeof SkillsPanelModel === 'undefined') return false;
    if (!document.querySelector('#skills-panel.c2-bar')) return false;
    if (document.querySelectorAll('#team-slots .team-slot').length !== 3) return false;
    return document.querySelectorAll('.char-item').length > 0;
  })()`, 12000);
}

async function resizeNarrow(win) {
  if (win.isMinimized()) win.restore();
  win.setContentSize(820, 560);
  const resized = await waitFor(win, 'innerWidth === 820 && innerHeight === 560', 5000);
  if (resized !== true) {
    const size = await win.webContents.executeJavaScript('[innerWidth, innerHeight]');
    throw new Error('窄窗未切换到 820×560，实际为 ' + size.join('×'));
  }
}

async function reload(win) {
  const loaded = new Promise(resolve => win.webContents.once('did-finish-load', resolve));
  win.webContents.reload();
  await loaded;
  return ready(win);
}

const SAMPLE_AXIS = `(() => {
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
  return axis;
})()`;

async function main() {
  const win = new BrowserWindow({
    width: 1180,
    height: 760,
    useContentSize: true,
    frame: false,
    show: true,
    backgroundColor: '#f4f6fa',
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
  if (!await waitFor(win, "typeof AppSkillsPanel !== 'undefined' && typeof App !== 'undefined'")) {
    throw new Error('初始页面未就绪');
  }

  // 准备通用样例：椿 / 散华 / 守岸人 + 启动 4 步 / 循环 10 步（循环第 8 步为椿的 E）
  await win.webContents.executeJavaScript(`(() => {
    const members = ['camellya', 'sanhua', 'shorekeeper'];
    const axis = ${SAMPLE_AXIS};
    localStorage.clear();
    localStorage.setItem('wwaxis_editor_layout', 'studio');
    localStorage.setItem('wwaxis-first-run-v1', '1');
    localStorage.setItem('wuthering_axis_teams_v1', JSON.stringify({
      activeId: 'sample',
      teams: [{ id: 'sample', name: '椿散守', members }]
    }));
    localStorage.setItem('wuthering_axis_team_axes_v1', JSON.stringify({ sample: axis }));
  })()`);
  if (!await reload(win)) throw new Error('样例数据重载后未就绪');
  await sleep(320);

  const initial = await win.webContents.executeJavaScript(`(() => {
    const panel = document.getElementById('skills-panel');
    const grid = panel.querySelector('.skills-grid.c2-grid');
    const cards = grid ? [...grid.querySelectorAll('.skill-card')] : [];
    const pr = panel.getBoundingClientRect();
    return {
      layout: document.querySelector('.page-editor').dataset.layout,
      rows: panel.querySelectorAll('.skills-grid').length,
      actions: cards.map(card => card.dataset.c2Action),
      icons: cards.every(card => !!card.querySelector('.sk-icon') && !!card.querySelector('.sk-name')),
      iconsClean: cards.map(card => {
        const icon = card.querySelector('.sk-icon');
        const img = icon ? icon.querySelector('img') : null;
        const span = icon ? [...icon.children].find(child => child.tagName === 'SPAN') : null;
        const ir = img ? img.getBoundingClientRect() : null;
        return {
          hasImg: !!img,
          imgVisible: !!img && getComputedStyle(img).display !== 'none' && ir.width > 0 && ir.height > 0,
          spanDisplay: span ? getComputedStyle(span).display : 'missing'
        };
      }),
      selected: AppSkillsPanel.getSelectedCharacter(),
      title: panel.querySelector('.skills-character')?.textContent || '',
      hint: panel.querySelector('.c2-insert-hint')?.textContent || '',
      draggable: cards.map(card => card.draggable),
      inside: cards.every(card => {
        const r = card.getBoundingClientRect();
        return r.width > 0 && r.height > 0 && r.left >= pr.left - 1 && r.right <= pr.right + 1;
      }),
      loop: Timeline.getLoopSteps().length,
      startup: Timeline.getStartupSteps().length,
      panelFits: panel.scrollHeight <= panel.clientHeight + 1,
      timelineH: document.getElementById('timeline-container').clientHeight
    };
  })()`);
  check('统一工作区只渲染当前角色一行 9 个动作（已移除协奏技能）',
    initial.layout === 'studio' && initial.rows === 1 &&
    initial.actions.join() === 'switch,resonance,echo,ultimate,normal,heavy,dodge,jump,note' &&
    initial.icons && initial.inside,
    JSON.stringify(initial));
  check('技能卡有真实图标时不再叠加按键文字（回退文字隐藏，图标完整可见）',
    initial.iconsClean.every(item => item.hasImg && item.imgVisible && item.spanDisplay === 'none'),
    JSON.stringify(initial.iconsClean));
  check('初次进入默认选第一个有效槽位且为椿',
    initial.selected === 'camellya' && initial.title.includes('椿') &&
    initial.hint.includes('追加到段尾') && initial.loop === 10 && initial.startup === 4,
    JSON.stringify(initial));
  check('注释卡不参与拖拽，其余动作卡可拖拽',
    initial.draggable.slice(0, 8).every(Boolean) && initial.draggable[8] === false);
  check('1180 宽度单行技能栏自身不溢出并留足时间轴高度',
    initial.panelFits && initial.timelineH >= 246,
    JSON.stringify({ panelFits: initial.panelFits, timelineH: initial.timelineH }));

  // 实际截图（1180×760 / 820×560）
  const shotDir = process.env.D1_SCREENSHOT_DIR;
  const lanes = await win.webContents.executeJavaScript(`(() => {
    const box = document.querySelector('#timeline-container');
    const before = JSON.stringify(Timeline.getAllSteps());
    const avatars = [...box.querySelectorAll('.lane-avatar')];
    avatars[1].click();
    const sanhua = AppSkillsPanel.getSelectedCharacter() === 'sanhua' &&
      avatars[1].getAttribute('aria-pressed') === 'true' && !AppCharacterDrawer.isOpen();
    avatars[0].click();
    const eighth = box.querySelector('.lane-step[data-index="7"]');
    eighth.click();
    return {
      avatars: avatars.map(b => b.dataset.charId), sanhua,
      same: before === JSON.stringify(Timeline.getAllSteps()) && !Timeline.canUndo(),
      key: eighth.dataset.key, row: eighth.dataset.row,
      time: box.querySelector('.current .lane-time').textContent,
      solid: box.querySelectorAll('[data-link=continue]').length,
      dashed: box.querySelectorAll('[data-link=switch]').length
    };
  })()`);
  check('三行头像切换实际技能栏，保持轴、撤销记录和抽屉状态',
    lanes.avatars.join() === 'camellya,sanhua,shorekeeper' && lanes.sanhua && lanes.same, JSON.stringify(lanes));
  check('分轨指针定位椿 E，起点 10.3s、七段实线和两段虚线',
    lanes.key === 'E' && lanes.row === '0' && lanes.time === '10.3' &&
    lanes.solid === 7 && lanes.dashed === 2, JSON.stringify(lanes));
  if (shotDir) fs.mkdirSync(shotDir, { recursive: true });
  for (const [width, height] of [[1180, 760], [820, 560]]) {
    win.setContentSize(width, height);
    await waitFor(win, 'innerWidth === ' + width + ' && innerHeight === ' + height, 2500);
    await sleep(320);
    const fit = await win.webContents.executeJavaScript(`(() => {
      const panel = document.getElementById('skills-panel');
      const cards = [...panel.querySelectorAll('.skill-card')];
      const pr = panel.getBoundingClientRect();
      const steps = [...document.querySelectorAll('.lane-step, .lane-avatar, #step-edit button, #step-seconds')];
      const visible = steps.length === 19 && steps.every(el => {
        const r = el.getBoundingClientRect();
        return el.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2));
      });
      return visible && cards.length === 9 && panel.scrollHeight <= panel.clientHeight + 1 &&
        cards.every(c => {
          const r = c.getBoundingClientRect();
          return r.width > 0 && r.height > 0 && r.left >= pr.left - 1 && r.right <= pr.right + 1;
        });
    })()`);
    check(width + ' 宽度下 9 个技能、三行头像、十步均可见', fit);
    if (shotDir) {
      const png = (await win.webContents.capturePage()).toPNG();
      fs.writeFileSync(path.join(shotDir, 'd1-edit-' + width + '.png'), png);
    }
    const drawer = await win.webContents.executeJavaScript(`(async () => {
      document.querySelector('.cd-trigger').click();
      await new Promise(r => setTimeout(r, 300));
      const at = sel => {
        const r = document.querySelector(sel).getBoundingClientRect();
        return document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
      };
      const z = sel => getComputedStyle(document.querySelector(sel)).zIndex;
      const above = at('.lane-avatar').matches('.cd-backdrop') &&
        !!at('.current .lane-step').closest('.cd-drawer') && !!at('#cd-close-btn').closest('#cd-close-btn');
      const layers = ['.cd-root', '#modal-team-list', '#modal-ui-dialog'].map(z);
      document.querySelector('#cd-close-btn').click();
      return { above, layers, closed: !AppCharacterDrawer.isOpen() };
    })()`);
    check(width + ' 抽屉遮挡分轨、关闭按钮可点，层级低于普通弹窗与确认框',
      drawer.above && drawer.closed && drawer.layers.join() === '930,960,1100', JSON.stringify(drawer));
  }
  win.setContentSize(1180, 760);
  await sleep(300);
  await require('./with-page-focus.js')(win, () => require('./step-edit.js')(win, check));
  await require('./with-page-focus.js')(win, () => require('./lane-timing.js')(win, check));

  // 快照与恢复工具（仅测试使用）
  await win.webContents.executeJavaScript(`(() => {
    window.__c2Orig = ${SAMPLE_AXIS};
    window.__c2Snapshot = () => JSON.stringify({
      startup: Timeline.getStartupSteps(), loop: Timeline.getLoopSteps(), active: Timeline.getActive()
    });
    window.__c2Reset = (opts) => {
      const o = opts || {};
      const orig = JSON.parse(JSON.stringify(window.__c2Orig));
      if (o.lead) {
        for (const step of orig.loopSteps) {
          if (step.charId === 'camellya') step.charId = o.lead;
          if (step.to === 'camellya') step.to = o.lead;
        }
      }
      Timeline.load(orig, { active: o.active || 'loop' });
      const index = o.selected?.[Timeline.getActive()] ?? -1;
      if (index >= 0) document.querySelector('.lane-step[data-index="' + index + '"]').click();
    };
    window.__c2Calls = [];
    // 从真实卡片取载荷，通过屏幕坐标命中轨道，由实际 dragover/drop 监听器处理。
    window.__dropSkill = (gap, action = 'resonance') => {
      const track = document.querySelector('.lane-track');
      const source = document.querySelector('#skills-panel [data-c2-action="' + action + '"]');
      const rect = track.getBoundingClientRect();
      const x = rect.left + rect.width * gap / Number(track.dataset.length) + (gap ? -2 : 2);
      const y = rect.top + rect.height / 2;
      const target = document.elementFromPoint(x, y);
      if (!track.contains(target)) throw new Error('落点未命中分轨 ' + gap);
      const dataTransfer = new DataTransfer();
      const send = (el, type) => el.dispatchEvent(new DragEvent(type, {
        bubbles: true, cancelable: true, dataTransfer, clientX: x, clientY: y
      }));
      const count = window.__c2Calls.length;
      send(source, 'dragstart');
      const accepted = !send(target, 'dragover');
      const handled = !send(target, 'drop');
      send(source, 'dragend');
      if (!accepted || !handled) throw new Error('未接收到拖放事件');
      return window.__c2Calls.length === count + 1 &&
        window.__c2Calls.at(-1)[1] === gap;
    };
    const select = AppStepPanel.selectInsertedStep;
    AppStepPanel.selectInsertedStep = (segment, index) => {
      window.__c2Calls.push([segment, index]);
      return select(segment, index);
    };
  })()`);

  // 详情默认显示第一步也不得当作选中，点击追加段尾
  const fallbackAppend = await win.webContents.executeJavaScript(`(async () => {
    window.__c2Reset();
    AppStepPanel.renderStepPanel();
    const before = window.__c2Snapshot();
    document.querySelector('#skills-panel .skill-card[data-c2-action="resonance"]').click();
    await new Promise(r => setTimeout(r, 120));
    const loop = Timeline.getLoopSteps();
    const added = loop.length === 11 && loop[10].type === 'skill' &&
      loop[10].charId === 'camellya' && loop[10].action === 'resonance' &&
      Timeline.getStartupSteps().length === 4;
    Timeline.undo();
    await new Promise(r => setTimeout(r, 80));
    const restored = window.__c2Snapshot() === before;
    return { added, restored };
  })()`);
  check('无选区时点击技能追加段尾，不被详情默认首步误导，撤销一次恢复原轴',
    fallbackAppend.added && fallbackAppend.restored, JSON.stringify(fallbackAppend));

  const selectedInsert = await win.webContents.executeJavaScript(`(async () => {
    window.__c2Reset({ selected: { startup: -1, loop: 7 } });
    window.__c2Calls.length = 0;
    const before = window.__c2Snapshot();
    const hintBefore = document.querySelector('.c2-insert-hint').textContent;
    document.querySelector('#skills-panel .skill-card[data-c2-action="resonance"]').click();
    await new Promise(r => setTimeout(r, 120));
    const afterE = Timeline.getLoopSteps();
    const eOk = afterE.length === 11 && afterE[7].action === 'resonance' && afterE[7].charId === 'camellya' &&
      afterE[8].action === 'resonance' && afterE[8].charId === 'camellya' &&
      AppStepPanel.getInsertAfterIndex('loop') === 8;
    document.querySelector('#skills-panel .skill-card[data-c2-action="echo"]').click();
    await new Promise(r => setTimeout(r, 120));
    const afterQ = Timeline.getLoopSteps();
    const qOk = afterQ.length === 12 && afterQ[8].action === 'resonance' &&
      afterQ[9].action === 'echo' && afterQ[9].charId === 'camellya' &&
      afterQ[10].action === 'echo' && afterQ[10].charId === 'camellya' &&
      Timeline.getStartupSteps().length === 4 && AppStepPanel.getInsertAfterIndex('loop') === 9;
    const calls = window.__c2Calls.slice();
    const hintAfter = document.querySelector('.c2-insert-hint').textContent;
    Timeline.undo();
    const undoOne = Timeline.getLoopSteps().length === 11 && AppStepPanel.getInsertAfterIndex('loop') === 8;
    Timeline.undo();
    const undoTwo = window.__c2Snapshot() === before && AppStepPanel.getInsertAfterIndex('loop') === 7;
    return { hintBefore, eOk, qOk, calls, hintAfter, undoOne, undoTwo };
  })()`);
  check('选中循环第 8 步后点击 E、Q 依次成为第 9、10 步',
    selectedInsert.hintBefore.includes('插入第 8 步后') && selectedInsert.eOk && selectedInsert.qOk,
    JSON.stringify(selectedInsert));
  check('B2 选中回调每次只调用一次，提示随选区更新',
    selectedInsert.calls.length === 2 && selectedInsert.calls[0].join() === 'loop,8' &&
    selectedInsert.calls[1].join() === 'loop,9' && selectedInsert.hintAfter.includes('插入第 10 步后'),
    JSON.stringify(selectedInsert));
  check('连续两次插入撤销两次逐项恢复原 10 步且启动轴不变',
    selectedInsert.undoOne && selectedInsert.undoTwo, JSON.stringify(selectedInsert));

  // 显式切人：点头像只换技能栏不写轴；点「切换」才写入
  const switchFlow = await win.webContents.executeJavaScript(`(async () => {
    window.__c2Reset({ selected: { startup: -1, loop: 7 } });
    const before = window.__c2Snapshot();
    const selectedOk = AppSkillsPanel.selectCharacter('sanhua') === true &&
      AppSkillsPanel.getSelectedCharacter() === 'sanhua' &&
      document.querySelector('.skills-character').textContent.includes('散华');
    const switchedNoWrite = window.__c2Snapshot() === before;
    const invalid = AppSkillsPanel.selectCharacter('not-in-team') === false &&
      AppSkillsPanel.getSelectedCharacter() === 'sanhua';
    const drawerClosed = !document.querySelector('.cd-root.on');
    document.querySelector('#skills-panel .skill-card[data-c2-action="switch"]').click();
    await new Promise(r => setTimeout(r, 100));
    const loop = Timeline.getLoopSteps();
    const inserted = loop.length === 11 && loop[8].type === 'switch' && loop[8].to === 'sanhua';
    Timeline.undo();
    const undone = window.__c2Snapshot() === before;
    return { selectedOk, switchedNoWrite, invalid, drawerClosed, inserted, undone };
  })()`);
  check('点头像只切换技能栏不写轴，点「切换」才写入切人步骤',
    switchFlow.selectedOk && switchFlow.switchedNoWrite && switchFlow.invalid &&
    switchFlow.drawerClosed && switchFlow.inserted && switchFlow.undone,
    JSON.stringify(switchFlow));

  // 当前角色保留 / 移除回落 / 空队 / 缺包占位 / 切段重绘不写轴
  const teamFlow = await win.webContents.executeJavaScript(`(async () => {
    window.__c2Reset({ selected: { startup: -1, loop: 7 } });
    const before = window.__c2Snapshot();
    AppSkillsPanel.selectCharacter('shorekeeper');
    App.applyTeam(['camellya', 'shorekeeper']);
    await new Promise(r => setTimeout(r, 80));
    const keptById = AppSkillsPanel.getSelectedCharacter() === 'shorekeeper';
    App.applyTeam(['camellya']);
    await new Promise(r => setTimeout(r, 80));
    const fallback = AppSkillsPanel.getSelectedCharacter() === 'camellya';
    const afterTeamOps = window.__c2Snapshot() === before;
    App.applyTeam(['camellya', 'sanhua', 'shorekeeper']);
    await new Promise(r => setTimeout(r, 450));

    const proto = Object.getPrototypeOf(localStorage);
    const setItem = proto.setItem;
    const writes = [];
    proto.setItem = function (key, value) {
      if (key !== 'wwaxis_editor_layout') writes.push(key);
      return setItem.call(this, key, value);
    };
    try {
      AppSkillsPanel.selectCharacter('sanhua');
      AppSkillsPanel.render();
      Timeline.setActive('startup');
      await new Promise(r => setTimeout(r, 80));
      const charAtStartup = AppSkillsPanel.getSelectedCharacter();
      Timeline.setActive('loop');
      AppSkillsPanel.render();
      await new Promise(r => setTimeout(r, 380));
      return {
        keptById, fallback, afterTeamOps, writes, charAtStartup,
        stepsSame: window.__c2Snapshot() === before
      };
    } finally {
      proto.setItem = setItem;
    }
  })()`);
  check('选中角色在队内按 ID 保留，移除后回落有效槽位',
    teamFlow.keptById && teamFlow.fallback, JSON.stringify(teamFlow));
  check('切换角色、重绘与切段不写步骤也不触发草稿保存',
    teamFlow.stepsSame && teamFlow.writes.length === 0 && teamFlow.charAtStartup === 'sanhua',
    JSON.stringify(teamFlow));

  const states = await win.webContents.executeJavaScript(`(async () => {
    const before = window.__c2Snapshot();
    App.applyTeam([]);
    await new Promise(r => setTimeout(r, 80));
    const emptyText = document.getElementById('skills-panel').textContent;
    const pick = document.querySelector('#skills-panel [data-c2-action="pick-team"]');
    const hasPick = !!pick && emptyText.includes('队伍为空');
    let drawerOpened = false;
    if (pick) {
      pick.click();
      await new Promise(r => setTimeout(r, 120));
      drawerOpened = !!document.querySelector('.cd-root.on');
      if (typeof AppCharacterDrawer !== 'undefined' && AppCharacterDrawer.isOpen()) AppCharacterDrawer.close();
    }
    App.applyTeam(['camellya', 'ghost-char']);
    await new Promise(r => setTimeout(r, 80));
    AppSkillsPanel.selectCharacter('ghost-char');
    await new Promise(r => setTimeout(r, 80));
    const missing = document.querySelector('.c2-missing-placeholder');
    const missingOk = !!missing && missing.textContent.includes('ghost-char') &&
      AppSkillsPanel.getSelectedCharacter() === 'ghost-char' &&
      !document.querySelector('#skills-panel .c2-grid');
    App.applyTeam(['camellya']);
    await new Promise(r => setTimeout(r, 80));
    const restored = AppSkillsPanel.getSelectedCharacter() === 'camellya' &&
      !!document.querySelector('#skills-panel .c2-grid');
    const noWrite = window.__c2Snapshot() === before;
    App.applyTeam(['camellya', 'sanhua', 'shorekeeper']);
    await new Promise(r => setTimeout(r, 60));
    return { hasPick, drawerOpened, missingOk, restored, noWrite };
  })()`);
  check('空队显示选人入口并可打开角色抽屉', states.hasPick && states.drawerOpened, JSON.stringify(states));
  check('缺包角色保留占位，补回/切回有效角色恢复技能栏', states.missingOk && states.restored && states.noWrite, JSON.stringify(states));

  // 拖拽载荷与首 / 中 / 尾 / 跨段间隙插入
  const drag = await win.webContents.executeJavaScript(`(async () => {
    window.__c2Reset({ selected: { startup: -1, loop: -1 } });
    const card = document.querySelector('#skills-panel .skill-card[data-c2-action="resonance"]');
    const dt = new DataTransfer();
    card.dispatchEvent(new DragEvent('dragstart', { bubbles: true, cancelable: true, dataTransfer: dt }));
    const raw = dt.getData('text/plain');
    card.dispatchEvent(new DragEvent('dragend', { bubbles: true, dataTransfer: dt }));
    const parsed = JSON.parse(raw || 'null');
    const payloadOk = parsed && parsed.source === 'skill-card' && parsed.payload &&
      parsed.payload.type === 'skill' && parsed.payload.charId === 'camellya' &&
      parsed.payload.action === 'resonance';
    const payload = parsed && parsed.payload;
    const orig = window.__c2Orig;

    const first = window.__dropSkill(0);
    const firstOk = first && Timeline.getLoopSteps().length === 11 &&
      Timeline.getLoopSteps()[0].action === 'resonance' &&
      Timeline.getLoopSteps()[1].type === 'switch' &&
      Timeline.getStartupSteps().length === 4;

    window.__c2Reset({ selected: { startup: -1, loop: -1 } });
    const middle = window.__dropSkill(4);
    const midSteps = Timeline.getLoopSteps();
    const midOk = middle && midSteps[4].action === 'resonance' &&
      midSteps[5].type === 'skill' && midSteps[5].charId === 'sanhua' &&
      midSteps[5].action === 'resonance';

    window.__c2Reset({ selected: { startup: -1, loop: -1 } });
    const end = window.__dropSkill(10);
    const endOk = end && Timeline.getLoopSteps().length === 11 &&
      Timeline.getLoopSteps()[10].action === 'resonance';

    window.__c2Reset({ selected: { startup: -1, loop: -1 } });
    const cross = AppSkillsPanel.insertAction(payload, { segment: 'startup', index: 2 }) === true;
    const startup = Timeline.getStartupSteps();
    const crossOk = cross && Timeline.getActive() === 'startup' && startup.length === 5 &&
      startup[2].action === 'resonance' && Timeline.getLoopSteps().length === 10;
    Timeline.undo();
    const crossUndo = Timeline.getStartupSteps().length === orig.startupSteps.length &&
      Timeline.getLoopSteps().length === orig.loopSteps.length;

    window.__c2Reset({ selected: { startup: -1, loop: -1 } });
    const beforeInvalid = window.__c2Snapshot();
    const badSegment = AppSkillsPanel.insertAction(payload, { segment: 'other', index: 0 }) === false;
    const badIndex = AppSkillsPanel.insertAction(payload, { segment: 'loop', index: -1 }) === false &&
      AppSkillsPanel.insertAction(payload, { segment: 'loop', index: 11 }) === false &&
      AppSkillsPanel.insertAction(payload, { segment: 'loop', index: 1.5 }) === false;
    const invalidNoChange = window.__c2Snapshot() === beforeInvalid;

    window.__c2Reset({ selected: { startup: -1, loop: -1 }, active: 'startup' });
    Timeline.setSegmentSteps('startup', []);
    document.querySelector('#skills-panel .skill-card[data-c2-action="resonance"]').click();
    await new Promise(r => setTimeout(r, 100));
    const emptySeg = Timeline.getStartupSteps().length === 1 &&
      Timeline.getStartupSteps()[0].action === 'resonance' &&
      Timeline.getLoopSteps().length === 10;

    window.__c2Reset({ selected: { startup: -1, loop: -1 } });
    return { payloadOk, firstOk, midOk, endOk, crossOk, crossUndo, badSegment, badIndex, invalidNoChange, emptySeg };
  })()`);
  check('技能卡发出既有 skill-card text/plain 拖拽载荷', drag.payloadOk, JSON.stringify(drag));
  check('拖入段首 / 中间 / 段尾间隙位置正确', drag.firstOk && drag.midOk && drag.endOk, JSON.stringify(drag));
  check('拖入启动轴跨段插入并切换目标段，撤销一次恢复', drag.crossOk && drag.crossUndo, JSON.stringify(drag));
  check('非法目标段 / 落点被拒绝且不改轴，空段可添加第一步',
    drag.badSegment && drag.badIndex && drag.invalidNoChange && drag.emptySeg, JSON.stringify(drag));

  // 199→200 与满段拒绝（点击 + 拖入）
  const limit = await win.webContents.executeJavaScript(`(async () => {
    const notes = n => Array.from({ length: n }, (_, i) => ({ type: 'note', text: 'n' + i }));
    Timeline.load({ startupSteps: [], loopSteps: notes(199) }, { active: 'loop' });
    AppSkillsPanel.render();
    await new Promise(r => setTimeout(r, 120));
    document.querySelector('#skills-panel .skill-card[data-c2-action="resonance"]').click();
    await new Promise(r => setTimeout(r, 120));
    const reached = Timeline.getLoopSteps().length === 200 &&
      Timeline.getLoopSteps()[199].action === 'resonance';
    await new Promise(r => setTimeout(r, 450));
    const fullBefore = window.__c2Snapshot();

    const proto = Object.getPrototypeOf(localStorage);
    const setItem = proto.setItem;
    const writes = [];
    proto.setItem = function (key, value) {
      if (key !== 'wwaxis_editor_layout') writes.push(key);
      return setItem.call(this, key, value);
    };
    let clickAgain = false;
    let dragAgain = false;
    try {
      document.querySelector('#skills-panel .skill-card[data-c2-action="echo"]').click();
      await new Promise(r => setTimeout(r, 120));
      clickAgain = window.__c2Snapshot() === fullBefore && Timeline.getLoopSteps().length === 200;
      const calls = window.__c2Calls.length;
      dragAgain = !window.__dropSkill(199, 'echo') && window.__c2Calls.length === calls &&
        AppStepPanel.getInsertAfterIndex('loop') === 199 &&
        window.__c2Snapshot() === fullBefore && Timeline.getLoopSteps().length === 200;
      await new Promise(r => setTimeout(r, 400));
      const toast = document.getElementById('status-toast')?.textContent || '';
      Timeline.undo();
      await new Promise(r => setTimeout(r, 80));
      const undoOnce = Timeline.getLoopSteps().length === 199;
      return {
        reached, clickAgain, dragAgain, writes, toast, undoOnce,
        stepsAfterUndo: Timeline.getLoopSteps().length
      };
    } finally {
      proto.setItem = setItem;
    }
  })()`);
  check('199 步可点击增至 200 步，撤销一次回到 199 步',
    limit.reached && limit.undoOnce, JSON.stringify(limit));
  check('满段再次点击或拖入均失败，不截断/不改轴/不写草稿并提示上限',
    limit.clickAgain && limit.dragAgain && limit.writes.length === 0 && limit.toast.includes('上限'),
    JSON.stringify(limit));

  // 注释：取消不写入；提交按选区插入；提交前队伍变化则取消
  const note = await win.webContents.executeJavaScript(`(async () => {
    window.__c2Reset({ selected: { startup: -1, loop: 7 } });
    const before = window.__c2Snapshot();
    document.querySelector('#skills-panel .skill-card[data-c2-action="note"]').click();
    await new Promise(r => setTimeout(r, 100));
    const opened = document.getElementById('modal-ui-dialog').classList.contains('on');
    document.getElementById('ui-dialog-cancel').click();
    await new Promise(r => setTimeout(r, 100));
    const cancelled = window.__c2Snapshot() === before && Timeline.getLoopSteps().length === 10;

    document.querySelector('#skills-panel .skill-card[data-c2-action="note"]').click();
    await new Promise(r => setTimeout(r, 100));
    document.getElementById('ui-dialog-input').value = '  等 CD  ';
    document.getElementById('ui-dialog-ok').click();
    await new Promise(r => setTimeout(r, 140));
    const loop = Timeline.getLoopSteps();
    const inserted = loop.length === 11 && loop[8].type === 'note' && loop[8].text === '等 CD' &&
      Timeline.getStartupSteps().length === 4;
    const afterSubmit = window.__c2Snapshot();

    // 弹窗期间队伍变化（移除当前角色）→ 提交时复核失败，不写入
    document.querySelector('#skills-panel .skill-card[data-c2-action="note"]').click();
    await new Promise(r => setTimeout(r, 90));
    App.applyTeam(['sanhua']);
    await new Promise(r => setTimeout(r, 60));
    document.getElementById('ui-dialog-input').value = '不应写入';
    document.getElementById('ui-dialog-ok').click();
    await new Promise(r => setTimeout(r, 140));
    const afterTeamChange = window.__c2Snapshot() === afterSubmit &&
      Timeline.getLoopSteps().length === 11;
    const toast = document.getElementById('status-toast')?.textContent || '';
    App.applyTeam(['camellya', 'sanhua', 'shorekeeper']);
    await new Promise(r => setTimeout(r, 80));
    AppSkillsPanel.selectCharacter('camellya');
    await new Promise(r => setTimeout(r, 60));
    document.querySelector('.lane-step[data-index="7"]').click();
    document.querySelector('#skills-panel .skill-card[data-c2-action="note"]').click();
    await new Promise(r => setTimeout(r, 90));
    Timeline.setActive('startup');
    await new Promise(r => setTimeout(r, 60));
    document.getElementById('ui-dialog-input').value = '不应写入二';
    document.getElementById('ui-dialog-ok').click();
    await new Promise(r => setTimeout(r, 140));
    const segmentChanged = Timeline.getStartupSteps().length === 4 &&
      Timeline.getLoopSteps().length === 11;
    Timeline.setActive('loop');
    return { opened, cancelled, inserted, afterTeamChange, toast, segmentChanged };
  })()`);
  check('注释弹窗取消不写入，确认后按选中步骤之后插入',
    note.opened && note.cancelled && note.inserted, JSON.stringify(note));
  check('注释提交时复核目标段与队伍，状态变化则放弃写入',
    note.afterTeamChange && note.toast.includes('队伍已变化') && note.segmentChanged, JSON.stringify(note));

  const longAxis = await win.webContents.executeJavaScript(`(async () => {
    const box = document.querySelector('#timeline-container');
    const list = Array.from({ length: 200 }, (_, i) =>
      ({ type: 'skill', action: 'normal', charId: i % 2 ? 'camellya' : 'sanhua' }));
    list[199].inputs = ['KeyT', 'Mouse2'];
    Timeline.load({ startupSteps: window.__c2Orig.startupSteps, loopSteps: list });
    const left = box.querySelector('.lane-avatar').getBoundingClientRect().left;
    box.scrollLeft = box.scrollWidth;
    // 虚拟分轨在滚动后按 rAF 重绘：按可观察条件等待末步挂载并进入可视区，代替固定延时
    const last = await new Promise(resolve => {
      const deadline = performance.now() + 2500;
      const tick = () => {
        const el = box.querySelector('.lane-step[data-index="199"]');
        if (el) {
          const br = box.getBoundingClientRect();
          const r = el.getBoundingClientRect();
          const cx = r.left + r.width / 2;
          const cy = r.top + r.height / 2;
          const h = document.elementFromPoint(cx, cy);
          if (r.width > 0 && cx >= br.left && cx <= br.right && cy >= br.top && cy <= br.bottom &&
              h && (h === el || el.contains(h))) {
            resolve(el);
            return;
          }
        }
        if (performance.now() >= deadline) { resolve(null); return; }
        requestAnimationFrame(tick);
      };
      tick();
    });
    const fixed = Math.abs(box.querySelector('.lane-avatar').getBoundingClientRect().left - left) < 1;
    const count = box.querySelectorAll('.lane-step').length;
    if (!last) {
      return { count, fixed, key: null, lastTimeout: true, scrollLeft: box.scrollLeft,
        scrollWidth: box.scrollWidth, clientWidth: box.clientWidth };
    }
    last.click();
    const key = last.dataset.key;
    const x = box.scrollLeft;
    document.querySelector('.seg-btn[data-segment=startup]').click();
    const clean = !box.scrollLeft && !box.querySelector('.current') &&
      AppStepPanel.getInsertAfterIndex('startup') === -1;
    box.querySelector('.lane-step[data-index="3"]').click();
    document.querySelector('.seg-btn[data-segment=loop]').click();
    const chosen = box.querySelector('.current .lane-step');
    const back = chosen?.dataset.index === '199' && Math.abs(box.scrollLeft - x) <= 1 &&
      chosen.getBoundingClientRect().right <= box.getBoundingClientRect().right;
    const dropped = window.__dropSkill(199) === false && Timeline.getSteps().length === 200;
    Timeline.setActive('startup');
    const startup = box.querySelector('.current .lane-step')?.dataset.index === '3' && !Timeline.canUndo();
    Timeline.setActive('loop');
    Timeline.load({ loopSteps: list });
    const fresh = !box.scrollLeft && !box.querySelector('.current') &&
      ['startup','loop'].every(seg => AppStepPanel.getInsertAfterIndex(seg) === -1);
    Timeline.load({ loopSteps: list.slice(0, 150) });
    box.scrollLeft = box.scrollWidth;
    await new Promise(r => setTimeout(r, 100));
    const scrolled = window.__dropSkill(147) && Timeline.getSteps()[147].action === 'resonance' &&
      box.querySelector('.current .lane-step')?.dataset.index === '147';
    Timeline.undo();
    const undone = Timeline.getSteps().length === 150 && !Timeline.canUndo();
    return { count, fixed, key, clean, back, dropped, startup, fresh, scrolled, undone };
  })()`);
  check('200 步只挂载可见窗口附近卡片，头像固定且末步显示自定义多键',
    longAxis.count > 0 && longAxis.count < 50 && longAxis.fixed && longAxis.key === 'T / RMB', JSON.stringify(longAxis));
  check('两段分别记住末步与滚动位置，重载后无旧选区',
    longAxis.clean && longAxis.back && longAxis.startup && longAxis.fresh, JSON.stringify(longAxis));
  check('长轴滚动后拖入第 148 步，满段拒绝，成功时一步撤销',
    longAxis.dropped && longAxis.scrolled && longAxis.undone, JSON.stringify(longAxis));

  const other = await win.webContents.executeJavaScript(`(() => {
    App.applyTeam(['camellya', 'ghost-char']);
    Timeline.load({ loopSteps: [
      { type: 'switch', to: 'ghost-char', input: 'KeyG' },
      { type: 'note', text: '等待' },
      { type: 'skill', charId: 'sanhua', action: 'heavy' }
    ] });
    const avatars = document.querySelectorAll('.lane-avatar');
    const cards = [...document.querySelectorAll('.lane-step')];
    avatars[1].click();
    const ok = avatars[1].textContent.includes('ghost-char') &&
      document.querySelector('.c2-missing-placeholder') && cards[0].dataset.key === 'G' &&
      cards[0].dataset.row === '1' && cards[1].textContent.includes('等待') &&
      cards[2].dataset.row === 'other' && !document.querySelector('.lane-grid path');
    App.applyTeam(['camellya','sanhua','shorekeeper']);
    window.__c2Reset();
    return !!ok;
  })()`);
  check('缺包槽位、注释、队外角色和自定义切人键在对应列保留', other);

  // 经典布局保持原有多行技能面板
  const classic = await win.webContents.executeJavaScript(`(async () => {
    document.querySelector('[data-editor-layout="classic"]').click();
    await new Promise(r => setTimeout(r, 120));
    const panel = document.getElementById('skills-panel');
    const rows = panel.querySelectorAll('.skills-grid').length;
    const cards = panel.querySelectorAll('.skill-card').length;
    const noBar = !panel.classList.contains('c2-bar');
    document.querySelector('[data-editor-layout="studio"]').click();
    await new Promise(r => setTimeout(r, 120));
    const back = !!document.querySelector('#skills-panel.c2-bar .c2-grid');
    return { rows, cards, noBar, back };
  })()`);
  check('经典布局保留三行角色技能面板（含专属招式卡），切回工作区恢复单行栏',
    classic.noBar && classic.rows === 3 && classic.cards === 27 && classic.back,
    JSON.stringify(classic));

  // ===== 数据驱动技能分支：合并入口 / 悬停 / 点击 / 拖拽 / 键盘 / 关闭清理 / 主题语言窄窗 =====
  const branchShotDir = process.env.SKILL_BRANCH_SHOT_DIR;
  if (branchShotDir) fs.mkdirSync(branchShotDir, { recursive: true });
  const branchShot = async (name) => {
    if (!branchShotDir) return;
    // 上一组的 200 步容量提示可能仍在淡出，等状态栏恢复后再记录新样例。
    await waitFor(win, "getComputedStyle(document.getElementById('status-toast')).opacity === '0'", 4000);
    await sleep(200);
    const png = (await win.webContents.capturePage()).toPNG();
    fs.writeFileSync(path.join(branchShotDir, name + '.png'), png);
  };
  let dbgReady = false;
  try {
    win.webContents.debugger.attach('1.3');
    dbgReady = true;
  } catch (err) {
    dbgReady = !!(win.webContents.debugger && win.webContents.debugger.isAttached && win.webContents.debugger.isAttached());
  }
  const cdpSend = (method, params) => win.webContents.debugger.sendCommand('Input.' + method, params);
  const moveMouse = async (x, y) => {
    await cdpSend('dispatchMouseEvent', { type: 'mouseMoved', x, y });
    await sleep(100);
  };
  const clickMouse = async (x, y) => {
    await moveMouse(x, y);
    await cdpSend('dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', buttons: 1, clickCount: 1 });
    await cdpSend('dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', buttons: 0, clickCount: 1 });
    await sleep(130);
  };
  const keyTap = async (key, code, vk) => {
    await cdpSend('dispatchKeyEvent', { type: 'keyDown', key, code, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk });
    await cdpSend('dispatchKeyEvent', { type: 'keyUp', key, code, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk });
    await sleep(100);
  };
  const rectOf = sel => win.webContents.executeJavaScript(`(() => {
    const el = document.querySelector(${JSON.stringify(sel)});
    if (!el) return null;
    const r = el.getBoundingClientRect();
    return { x: r.x + r.width / 2, y: r.y + r.height / 2, left: r.left, top: r.top,
      right: r.right, bottom: r.bottom, width: r.width, height: r.height };
  })()`);
  const waitMenuOpen = () => waitFor(win, `(() => { const m = document.getElementById('skill-branch-menu'); return !!m && !m.hidden; })()`, 2000);
  const waitMenuClosed = () => waitFor(win, `(() => { const m = document.getElementById('skill-branch-menu'); return !m || m.hidden; })()`, 2000);
  const waitIcons = () => waitFor(win, `(() => { const imgs = [...document.querySelectorAll('#skill-branch-menu .branch-icon img')]; return imgs.length > 0 && imgs.every(img => img.complete && img.naturalWidth > 0); })()`, 2000);
  const resetEmptyLoop = () => win.webContents.executeJavaScript(`(async () => {
    const raf = () => new Promise(r => requestAnimationFrame(() => r()));
    Timeline.load({ startupSteps: [], loopSteps: [] }, { active: 'loop' });
    AppSkillsPanel.selectCharacter('zani');
    AppSkillsPanel.render();
    await raf(); await raf();
    return true;
  })()`);
  const hoverCardByScript = async (action) => {
    await win.webContents.executeJavaScript(`(() => {
      SkillsBranches.close();
      const trig = document.querySelector('#skills-panel .skill-card[data-c2-action="${action}"]');
      document.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, pointerType: 'mouse' }));
      trig.dispatchEvent(new PointerEvent('pointerenter', { pointerType: 'mouse' }));
      return true;
    })()`);
    await sleep(130);
  };
  const origThemeForBranch = await win.webContents.executeJavaScript('Theme.get()');
  try {
    if (!dbgReady) throw new Error('CDP 调试器未连接');

    // 1. 赞妮：4 个专属图标只合并为 3 个分支入口，其余动作保持原交互
    const zaniBar = await win.webContents.executeJavaScript(`(async () => {
      const raf = () => new Promise(r => requestAnimationFrame(() => r()));
      window.__c2Reset({ lead: 'zani' });
      App.applyTeam(['zani', 'sanhua', 'shorekeeper']);
      AppSkillsPanel.selectCharacter('zani');
      AppSkillsPanel.render();
      await raf(); await raf();
      const panel = document.getElementById('skills-panel');
      const grid = panel.querySelector('.c2-grid');
      const cards = grid ? [...grid.querySelectorAll('.skill-card')] : [];
      const pr = panel.getBoundingClientRect();
      const team = ['zani', 'sanhua', 'shorekeeper'];
      const keyOf = action => AppSettingsInput.stepKeyLabel({ type: 'skill', charId: 'zani', action }, team);
      const info = cards.map(c => {
        const img = c.querySelector('.sk-icon img');
        const ir = img ? img.getBoundingClientRect() : null;
        return {
          action: c.dataset.c2Action || '',
          variant: c.dataset.c2Variant || '',
          extra: c.classList.contains('sk-extra'),
          branch: c.classList.contains('sk-branch'),
          count: c.dataset.branchCount || '',
          tab: c.getAttribute('tabindex'),
          haspopup: c.getAttribute('aria-haspopup'),
          expanded: c.getAttribute('aria-expanded'),
          name: (c.querySelector('.sk-name')?.textContent || '').trim(),
          cd: (c.querySelector('.sk-cd')?.textContent || '').trim(),
          kbd: (c.querySelector('.sk-cd kbd')?.textContent || '').trim(),
          title: c.title || '',
          iconOk: !!img && !!ir && ir.width > 0 && ir.height > 0,
          height: Math.round(c.getBoundingClientRect().height)
        };
      });
      return {
        info, keys: { resonance: keyOf('resonance'), echo: keyOf('echo'), ultimate: keyOf('ultimate'),
          normal: keyOf('normal'), heavy: keyOf('heavy'), dodge: keyOf('dodge'), jump: keyOf('jump') },
        metrics: {
          count: cards.length,
          cols: grid ? getComputedStyle(grid).gridTemplateColumns.split(' ').length : 0,
          singleRow: cards.length > 0 && cards.every(c => Math.round(c.offsetTop) === Math.round(cards[0].offsetTop)),
          fits: panel.scrollHeight <= panel.clientHeight + 1,
          inside: cards.every(c => {
            const r = c.getBoundingClientRect();
            return r.width > 0 && r.height > 0 && r.left >= pr.left - 1 && r.right <= pr.right + 1;
          }),
          timelineH: document.getElementById('timeline-container').clientHeight,
          overflow: document.documentElement.scrollWidth - innerWidth
        }
      };
    })()`);
    check('赞妮 4 个专属图标只合并为 3 个分支入口，主卡仍 9 张且单行不溢出',
      zaniBar.metrics.count === 9 && zaniBar.metrics.cols === 9 && zaniBar.metrics.singleRow &&
      zaniBar.metrics.fits && zaniBar.metrics.inside && zaniBar.metrics.timelineH >= 246 &&
      zaniBar.metrics.overflow <= 1 &&
      zaniBar.info.every(c => !c.extra && !c.variant && c.height >= 66) &&
      zaniBar.info.filter(c => c.branch).map(c => c.action).join() === 'resonance,ultimate,normal' &&
      zaniBar.info.filter(c => c.branch).map(c => c.count).join() === '1,1,2',
      JSON.stringify(zaniBar));
    check('分支主卡可聚焦并声明菜单关系，无分支动作保持原交互；键位与冷却取自现有数据',
      zaniBar.info.filter(c => c.branch).every(c => c.tab === '0' && c.haspopup === 'menu' && c.expanded === 'false') &&
      zaniBar.info.filter(c => !c.branch).every(c => c.tab === null && c.haspopup === null && c.expanded === null) &&
      zaniBar.info.every(c => c.iconOk) &&
      zaniBar.info[1].kbd === zaniBar.keys.resonance && zaniBar.info[3].kbd === zaniBar.keys.ultimate &&
      zaniBar.info[4].kbd === zaniBar.keys.normal && zaniBar.info[5].kbd.includes(zaniBar.keys.heavy) &&
      zaniBar.info[6].kbd === zaniBar.keys.dodge && zaniBar.info[7].kbd === zaniBar.keys.jump &&
      zaniBar.info[1].cd.includes('CD 5s') && zaniBar.info[3].cd.includes('CD 25s') &&
      zaniBar.info[1].title.includes(zaniBar.info[1].name) && zaniBar.info[1].title.includes(zaniBar.info[1].cd),
      JSON.stringify({ info: zaniBar.info, keys: zaniBar.keys }));
    await branchShot('zani-bar-1180');
    const quickExit = await win.webContents.executeJavaScript(`(async () => {
      const cards = [...document.querySelectorAll('.c2-card')];
      const markers = cards.filter(c => getComputedStyle(c, '::after').borderTopStyle === 'solid');
      document.dispatchEvent(new PointerEvent('pointermove', { bubbles: true }));
      cards[1].dispatchEvent(new PointerEvent('pointerenter', { pointerType: 'mouse' }));
      cards[1].dispatchEvent(new PointerEvent('pointerleave', { pointerType: 'mouse' }));
      await new Promise(resolve => setTimeout(resolve, 130));
      return { open: SkillsBranches.isOpen(), markers: markers.map(c => c.dataset.action) };
    })()`);
    check('只有带分支的主卡显示上折角，快速划过后不出现过期菜单',
      !quickExit.open && quickExit.markers.join() === 'resonance,ultimate,normal', JSON.stringify(quickExit));

    // 2. 真实鼠标悬停展开：向上、间距 13px、尖角对准、基础项在前、48px 图标、层级低于抽屉/弹窗
    await moveMouse(8, 8);
    const resCenter = await rectOf('#skills-panel .skill-card[data-c2-action="resonance"]');
    await moveMouse(resCenter.x, resCenter.y);
    const openedRes = await waitMenuOpen();
    await waitIcons();
    const menuInfo = await win.webContents.executeJavaScript(`(async () => {
      const menu = document.getElementById('skill-branch-menu');
      const card = document.querySelector('#skills-panel .skill-card[data-c2-action="resonance"]');
      if (!menu || menu.hidden) return { open: false };
      // 等弹层入场完成，再用当前布局测量间隙，避免沿用展开前的坐标。
      await Promise.allSettled(menu.getAnimations().map(a => a.finished));
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      const mr = menu.getBoundingClientRect();
      const cr = card.getBoundingClientRect();
      const cs = getComputedStyle(menu);
      const items = [...menu.querySelectorAll('.skill-branch-item')];
      const itemInfo = items.map(it => {
        const r = it.getBoundingClientRect();
        const hit = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
        const icon = it.querySelector('.branch-icon');
        const img = icon ? icon.querySelector('img') : null;
        const ir = icon ? icon.getBoundingClientRect() : null;
        const span = icon ? icon.querySelector('span') : null;
        return {
          label: (it.querySelector('.branch-name')?.textContent || '').trim(),
          kind: it.dataset.branchKind || '', action: it.dataset.branchAction || '',
          variant: it.dataset.branchVariant || '',
          width: Math.round(r.width), hit: !!hit && (hit === it || it.contains(hit)),
          iconW: ir ? Math.round(ir.width) : 0,
          imgSrc: img ? img.getAttribute('src') : '',
          imgLoaded: !!img && img.complete && img.naturalWidth > 0,
          fallbackHidden: span ? getComputedStyle(span).display === 'none' : false
        };
      });
      const bridgePoint = document.elementFromPoint(cr.x + cr.width / 2, cr.top - 6);
      return {
        open: true, parentIsBody: menu.parentElement === document.body,
        zIndex: cs.zIndex, padding: cs.padding, bg: cs.backgroundColor, position: cs.position,
        rect: { left: mr.left, right: mr.right, top: mr.top, bottom: mr.bottom, width: mr.width, height: mr.height },
        card: { left: cr.left, top: cr.top, centerX: cr.x + cr.width / 2 },
        gap: Math.round((cr.top - mr.bottom) * 10) / 10,
        centerDelta: Math.round(((mr.left + mr.width / 2) - (cr.x + cr.width / 2)) * 10) / 10,
        arrow: menu.style.getPropertyValue('--branch-arrow'),
        itemInfo, bridgeHitsMenu: !!bridgePoint && (bridgePoint === menu || menu.contains(bridgePoint)),
        expanded: card.getAttribute('aria-expanded'), ariaLabel: menu.getAttribute('aria-label')
      };
    })()`);
    check('悬停主卡向上展开：基础项在前，合法变体按登记顺序、72→48px 图标与 13px 间距',
      !!openedRes && menuInfo.open && menuInfo.parentIsBody && menuInfo.position === 'fixed' &&
      menuInfo.zIndex === '900' && menuInfo.padding === '7px' && menuInfo.bg !== 'rgba(0, 0, 0, 0)' &&
      menuInfo.itemInfo.length === 2 &&
      menuInfo.itemInfo.map(i => i.label).join() === '共鸣技能,强化共鸣技能' &&
      menuInfo.itemInfo.map(i => i.kind).join() === 'base,variant' &&
      menuInfo.itemInfo.every(i => i.action === 'resonance' && i.width === 112 && i.hit && i.iconW === 48 && i.imgLoaded && i.fallbackHidden) &&
      menuInfo.itemInfo[0].variant === '' && menuInfo.itemInfo[1].variant === 'enhanced-resonance' &&
      menuInfo.itemInfo[0].imgSrc.endsWith('assets/skills/zani/resonance.png') &&
      menuInfo.itemInfo[1].imgSrc.endsWith('assets/skills/zani/enhanced-resonance.png') &&
      menuInfo.gap >= 10 && menuInfo.gap <= 15 && Math.abs(menuInfo.centerDelta) <= 2 &&
      Math.abs(parseFloat(menuInfo.arrow) - (menuInfo.card.centerX - menuInfo.rect.left)) <= 2 &&
      menuInfo.rect.top >= 7 && menuInfo.rect.bottom <= menuInfo.card.top &&
      menuInfo.bridgeHitsMenu && menuInfo.expanded === 'true' && menuInfo.ariaLabel === '技能分支',
      JSON.stringify(menuInfo));
    const branchLayout = await win.webContents.executeJavaScript(`(() => {
      const menu = document.querySelector('#skill-branch-menu');
      const mr = menu.getBoundingClientRect();
      return [...document.querySelectorAll('.c2-skills-head > *')].every(el => {
        const r = el.getBoundingClientRect();
        return r.right <= mr.left || r.left >= mr.right || r.top >= mr.bottom;
      }) && [...menu.querySelectorAll('button')].every(b => b.draggable && !b.querySelector('img').draggable);
    })()`);
    check('弹层不遮挡角色和插入位置，整张选项可拖动且图片不会抢占拖拽', branchLayout);

    // 悬停到间隙桥接区、弹层内部不关闭；移出后关闭且不写轴
    const noWriteHover = await win.webContents.executeJavaScript('({ rev: Timeline.getRevision(), undo: Timeline.canUndo(), len: Timeline.getLoopSteps().length })');
    await require('./with-page-focus.js')(win, async () => {
      await win.webContents.executeJavaScript(`(() => {
        const menu = document.getElementById('skill-branch-menu');
        let changes = 0;
        const observer = new MutationObserver(records => { changes += records.length; });
        observer.observe(menu, { attributes: true, attributeFilter: ['hidden'] });
        window.__branchHoverSnapshot = finish => {
          if (finish) { observer.disconnect(); delete window.__branchHoverSnapshot; }
          return {
            open: SkillsBranches.isOpen() && !menu.hidden, changes,
            focused: document.hasFocus(), hovered: menu.matches(':hover'),
            target: [...document.querySelectorAll(':hover')].at(-1)?.className
          };
        };
      })()`);
      const bridgeCard = await rectOf('#skills-panel .skill-card[data-c2-action="resonance"]');
      await moveMouse(bridgeCard.x, bridgeCard.top - 6);
      await sleep(320);
      const bridge = await win.webContents.executeJavaScript('window.__branchHoverSnapshot(false)');
      const resMenuRect = await rectOf('#skill-branch-menu .skill-branch-item[data-branch-kind="variant"]');
      if (resMenuRect) await moveMouse(resMenuRect.x, resMenuRect.y);
      await sleep(320);
      const inside = await win.webContents.executeJavaScript('window.__branchHoverSnapshot(true)');
      await moveMouse(12, 120);
      const closedAfterLeave = await waitMenuClosed();
      const afterLeaveState = await win.webContents.executeJavaScript(`(() => ({
        open: SkillsBranches.isOpen(),
        expanded: document.querySelector('#skills-panel .skill-card[data-c2-action="resonance"]').getAttribute('aria-expanded'),
        rev: Timeline.getRevision(), undo: Timeline.canUndo(), len: Timeline.getLoopSteps().length
      }))()`);
      check('悬停跨间隙 13px 与移入弹层不闪烁；移出后收起且悬停/移动不写轴也不入历史',
        bridge.open && bridge.hovered && inside.open && inside.hovered && inside.changes === 0 &&
        !!closedAfterLeave && !afterLeaveState.open &&
        afterLeaveState.expanded === 'false' &&
        afterLeaveState.rev === noWriteHover.rev && afterLeaveState.undo === noWriteHover.undo &&
        afterLeaveState.len === noWriteHover.len,
        JSON.stringify({ bridge, inside, bridgeCard, resMenuRect, afterLeaveState }));
    });

    // 3. 横移到普攻卡立即切换（3 项：基础 + 强化普攻 + 重斩·终夜，按基础动作 normal 分组）
    const normalCenter = await rectOf('#skills-panel .skill-card[data-c2-action="normal"]');
    await moveMouse(normalCenter.x, normalCenter.y);
    const switchedNormal = await waitFor(win, `(() => {
      const m = document.getElementById('skill-branch-menu');
      const first = m && !m.hidden ? m.querySelector('.skill-branch-item') : null;
      return !!first && first.dataset.branchAction === 'normal';
    })()`, 2000);
    const normalMenu = await win.webContents.executeJavaScript(`(() => {
      const menu = document.getElementById('skill-branch-menu');
      if (!menu || menu.hidden) return { open: false };
      const normal = document.querySelector('#skills-panel .skill-card[data-c2-action="normal"]');
      const res = document.querySelector('#skills-panel .skill-card[data-c2-action="resonance"]');
      const mr = menu.getBoundingClientRect();
      const cr = normal.getBoundingClientRect();
      return {
        open: true,
        labels: [...menu.querySelectorAll('.branch-name')].map(n => n.textContent.trim()),
        kinds: [...menu.querySelectorAll('.skill-branch-item')].map(i => i.dataset.branchKind).join(),
        variants: [...menu.querySelectorAll('.skill-branch-item[data-branch-kind="variant"]')].map(i => i.dataset.branchVariant),
        resExpanded: res.getAttribute('aria-expanded'), normalExpanded: normal.getAttribute('aria-expanded'),
        menuCount: document.querySelectorAll('#skill-branch-menu').length,
        gap: Math.round((cr.top - mr.bottom) * 10) / 10,
        arrowNear: Math.abs(parseFloat(menu.style.getPropertyValue('--branch-arrow')) - ((cr.x + cr.width / 2) - mr.left)) <= 2
      };
    })()`);
    check('横移到另一组立即切换弹层：重斩·终夜按登记基础动作归入普攻组，旧卡 aria-expanded 复位',
      !!switchedNormal && normalMenu.open &&
      normalMenu.labels.join() === '普攻,强化普攻,重斩·终夜' &&
      normalMenu.kinds === 'base,variant,variant' &&
      normalMenu.variants.join() === 'enhanced-normal1,heavy-finale' &&
      normalMenu.resExpanded === 'false' && normalMenu.normalExpanded === 'true' &&
      normalMenu.menuCount === 1 && normalMenu.gap >= 10 && normalMenu.gap <= 15 && normalMenu.arrowNear,
      JSON.stringify(normalMenu));
    await branchShot('zani-normal-1180');

    // 4. 移到无分支的重击卡不展开；悬停其它分支卡可再次展开（共鸣解放 2 项）
    const heavyCenter = await rectOf('#skills-panel .skill-card[data-c2-action="heavy"]');
    await moveMouse(heavyCenter.x, heavyCenter.y);
    const closedOnHeavy = await waitMenuClosed();
    await sleep(160);
    const heavyState = await win.webContents.executeJavaScript(`(() => ({
      open: SkillsBranches.isOpen(), branch: document.querySelector('#skills-panel .skill-card[data-c2-action="heavy"]').classList.contains('sk-branch')
    }))()`);
    await moveMouse(normalCenter.x, normalCenter.y);
    await sleep(200);
    await moveMouse(resCenter.x, resCenter.y);
    const reopenedRes = await waitMenuOpen();
    await sleep(120);
    const resAgain = await win.webContents.executeJavaScript(`(() => {
      const menu = document.getElementById('skill-branch-menu');
      return { open: SkillsBranches.isOpen(), labels: menu ? [...menu.querySelectorAll('.branch-name')].map(n => n.textContent.trim()) : [] };
    })()`);
    check('无额外形态的重击悬停不展开，回到有分支主卡可重新展开',
      !!closedOnHeavy && !heavyState.open && !heavyState.branch &&
      !!reopenedRes && resAgain.open && resAgain.labels.join() === '共鸣技能,强化共鸣技能',
      JSON.stringify({ heavyState, resAgain }));

    // 5. 点击外部收起且不插入；悬停弹层不产生历史
    await branchShot('zani-resonance-1180');
    const headCenter = await rectOf('.c2-skills-head');
    await clickMouse(headCenter.x, headCenter.y);
    const closedByOutside = await waitMenuClosed();
    const outsideState = await win.webContents.executeJavaScript(`(() => ({
      open: SkillsBranches.isOpen(), len: Timeline.getLoopSteps().length, canUndo: Timeline.canUndo()
    }))()`);
    check('点击弹层外部立即收起且不改动轴与历史',
      !!closedByOutside && !outsideState.open && outsideState.len === noWriteHover.len && outsideState.canUndo === noWriteHover.undo,
      JSON.stringify(outsideState));

    // 6. 点击主卡（即使弹层已展开）始终插入基础技能，一次撤销可恢复
    await resetEmptyLoop();
    const baseState = await win.webContents.executeJavaScript('({ rev: Timeline.getRevision(), len: Timeline.getLoopSteps().length, undo: Timeline.canUndo() })');
    await moveMouse(resCenter.x, resCenter.y);
    await waitMenuOpen();
    const hoverOnly = await win.webContents.executeJavaScript('({ rev: Timeline.getRevision(), len: Timeline.getLoopSteps().length, undo: Timeline.canUndo() })');
    await clickMouse(resCenter.x, resCenter.y);
    await waitMenuClosed();
    const baseInsert = await win.webContents.executeJavaScript(`(() => {
      const steps = Timeline.getLoopSteps();
      const card = document.querySelector('#skills-panel .skill-card[data-c2-action="resonance"]');
      const menu = document.getElementById('skill-branch-menu');
      return {
        len: steps.length, step: steps[0] || null, canUndo: Timeline.canUndo(),
        open: SkillsBranches.isOpen(), hidden: !menu || menu.hidden, expanded: card.getAttribute('aria-expanded')
      };
    })()`);
    await win.webContents.executeJavaScript('Timeline.undo(); true');
    await sleep(120);
    const baseUndo = await win.webContents.executeJavaScript('({ len: Timeline.getLoopSteps().length, canUndo: Timeline.canUndo() })');
    check('展开状态下点击主卡仍只插入基础技能，弹层收起且一次撤销恢复',
      hoverOnly.rev === baseState.rev && hoverOnly.len === baseState.len &&
      baseInsert.len === 1 && baseInsert.step && baseInsert.step.type === 'skill' &&
      baseInsert.step.charId === 'zani' && baseInsert.step.action === 'resonance' &&
      !Object.prototype.hasOwnProperty.call(baseInsert.step, 'variant') && baseInsert.canUndo &&
      baseInsert.open === false && baseInsert.hidden && baseInsert.expanded === 'false' &&
      baseUndo.len === 0 && baseUndo.canUndo === false,
      JSON.stringify({ baseState, hoverOnly, baseInsert, baseUndo }));

    // 7. 点击分支选项只写入所选项一次，弹层收起，撤销 / 重做保留 variant 与基础键位
    await resetEmptyLoop();
    await moveMouse(8, 8);
    await moveMouse(resCenter.x, resCenter.y);
    await waitMenuOpen();
    await waitIcons();
    const variantCenter = await rectOf('#skill-branch-menu .skill-branch-item[data-branch-variant="enhanced-resonance"]');
    const beforeVariant = await win.webContents.executeJavaScript('({ rev: Timeline.getRevision(), len: Timeline.getLoopSteps().length })');
    await clickMouse(variantCenter.x, variantCenter.y);
    await sleep(140);
    const variantInsert = await win.webContents.executeJavaScript(`(() => {
      const steps = Timeline.getLoopSteps();
      const lane = document.querySelector('#timeline-container .lane-step');
      const menu = document.getElementById('skill-branch-menu');
      return {
        len: steps.length, step: steps[0] || null, canUndo: Timeline.canUndo(),
        open: SkillsBranches.isOpen(), hidden: !menu || menu.hidden,
        laneLabel: lane?.dataset.label || '', laneTip: lane?.dataset.tip || '',
        laneKey: lane?.querySelector('.lane-key')?.textContent || '',
        laneIcon: lane?.querySelector('.lane-image')?.getAttribute('src') || ''
      };
    })()`);
    const variantHistory = await win.webContents.executeJavaScript(`(async () => {
      const undo1 = Timeline.undo();
      const afterUndo = { len: Timeline.getLoopSteps().length, canUndo: Timeline.canUndo(), canRedo: Timeline.canRedo() };
      const redo1 = Timeline.redo();
      const reStep = Timeline.getLoopSteps()[0] || null;
      const afterRedo = { len: Timeline.getLoopSteps().length, variant: reStep ? reStep.variant : null,
        action: reStep ? reStep.action : null, canUndo: Timeline.canUndo(), canRedo: Timeline.canRedo() };
      Timeline.undo();
      return { undo1, afterUndo, redo1, afterRedo, finalLen: Timeline.getLoopSteps().length };
    })()`);
    const roundTrip = await win.webContents.executeJavaScript(`(() => {
      const file = AxisFile.create({ team: ['zani', 'sanhua', 'shorekeeper'],
        loopSteps: [${JSON.stringify(baseInsert.step)}, ${JSON.stringify(variantInsert.step)}] });
      const parsed = AxisFile.parse(AxisFile.serialize(file));
      const shared = Share.decodeAxis(Share.encodeAxis(file));
      return [parsed.axis, shared].every(axis => axis && axis.loopSteps.length === 2 &&
        axis.loopSteps.every(step => step.charId === 'zani' && step.action === 'resonance') &&
        !axis.loopSteps[0].variant && axis.loopSteps[1].variant === 'enhanced-resonance');
    })()`);
    check('主卡与强化技能实际写入的步骤经 v4 文件和分享编解码后仍能区分', roundTrip);
    check('单击分支项只插入对应形态一次并收起弹层，分轨沿用基础动作键位与形态图标',
      variantInsert.len === 1 && variantInsert.step && variantInsert.step.type === 'skill' &&
      variantInsert.step.charId === 'zani' && variantInsert.step.action === 'resonance' &&
      variantInsert.step.variant === 'enhanced-resonance' && variantInsert.canUndo &&
      variantInsert.open === false && variantInsert.hidden &&
      variantInsert.laneLabel.includes('强化共鸣技能') && variantInsert.laneTip.includes('强化共鸣技能') &&
      variantInsert.laneKey === 'E' && variantInsert.laneIcon.endsWith('assets/skills/zani/enhanced-resonance.png') &&
      variantHistory.undo1 && variantHistory.afterUndo.len === 0 && variantHistory.afterUndo.canUndo === false &&
      variantHistory.afterUndo.canRedo === true && variantHistory.redo1 &&
      variantHistory.afterRedo.action === 'resonance' && variantHistory.afterRedo.variant === 'enhanced-resonance' &&
      variantHistory.finalLen === 0,
      JSON.stringify({ beforeVariant, variantInsert, variantHistory }));
    await resetEmptyLoop();

    // 8. 键盘：Tab 可聚焦 → ↑ 打开并聚焦基础项 → 方向键选项 → Enter/Space 选择 → Esc 只关弹层并回焦
    const focusRes = () => win.webContents.executeJavaScript(`(() => {
      SkillsBranches.close();
      const card = document.querySelector('#skills-panel .skill-card[data-c2-action="resonance"]');
      card.focus();
      return document.activeElement === card;
    })()`);
    const focusOk = await focusRes();
    await keyTap('ArrowUp', 'ArrowUp', 38);
    const keyOpen = await win.webContents.executeJavaScript(`(() => {
      const a = document.activeElement;
      return { open: SkillsBranches.isOpen(),
        activeKind: a && a.dataset ? a.dataset.branchKind : null,
        activeAction: a && a.dataset ? a.dataset.branchAction : null,
        expanded: document.querySelector('#skills-panel .skill-card[data-c2-action="resonance"]').getAttribute('aria-expanded') };
    })()`);
    await keyTap('ArrowRight', 'ArrowRight', 39);
    const keyRight = await win.webContents.executeJavaScript(`(() => {
      const a = document.activeElement;
      return { kind: a && a.dataset ? a.dataset.branchKind : null, variant: a && a.dataset ? a.dataset.branchVariant : null,
        len: Timeline.getLoopSteps().length, canUndo: Timeline.canUndo() };
    })()`);
    await keyTap('ArrowLeft', 'ArrowLeft', 37);
    const keyLeft = await win.webContents.executeJavaScript(`(() => { const a = document.activeElement; return a && a.dataset ? a.dataset.branchIndex : null; })()`);
    await keyTap('ArrowRight', 'ArrowRight', 39);
    await keyTap('Enter', 'Enter', 13);
    await waitMenuClosed();
    const keyEnter = await win.webContents.executeJavaScript(`(() => {
      const s = Timeline.getLoopSteps()[0] || null;
      return { len: Timeline.getLoopSteps().length, action: s ? s.action : null, variant: s ? s.variant : null,
        open: SkillsBranches.isOpen(), canUndo: Timeline.canUndo() };
    })()`);
    await win.webContents.executeJavaScript('Timeline.undo(); true');
    await resetEmptyLoop();
    await focusRes();
    await keyTap('ArrowUp', 'ArrowUp', 38);
    await keyTap('ArrowRight', 'ArrowRight', 39);
    await keyTap(' ', 'Space', 32);
    await waitMenuClosed();
    const keySpace = await win.webContents.executeJavaScript(`(() => {
      const s = Timeline.getLoopSteps()[0] || null;
      return { len: Timeline.getLoopSteps().length, action: s ? s.action : null, variant: s ? s.variant : null,
        open: SkillsBranches.isOpen() };
    })()`);
    await win.webContents.executeJavaScript('Timeline.undo(); true');
    check('键盘可聚焦主卡，↑ 展开并聚焦基础项，方向键切换，Enter / 空格选择对应形态',
      focusOk && keyOpen.open && keyOpen.activeKind === 'base' && keyOpen.activeAction === 'resonance' &&
      keyOpen.expanded === 'true' && keyRight.kind === 'variant' && keyRight.variant === 'enhanced-resonance' &&
      keyRight.len === 0 && keyRight.canUndo === false && keyLeft === '0' &&
      keyEnter.len === 1 && keyEnter.action === 'resonance' && keyEnter.variant === 'enhanced-resonance' &&
      keyEnter.open === false && keyEnter.canUndo &&
      keySpace.len === 1 && keySpace.action === 'resonance' && keySpace.variant === 'enhanced-resonance' && keySpace.open === false,
      JSON.stringify({ focusOk, keyOpen, keyRight, keyLeft, keyEnter, keySpace }));

    // Esc 一次只关当前层：不清理时间轴选区，焦点回到触发主卡；焦点在弹层内时指针移出不关闭
    const escSetup = await win.webContents.executeJavaScript(`(async () => {
      const raf = () => new Promise(r => requestAnimationFrame(() => r()));
      window.__c2Reset();
      App.applyTeam(['zani', 'sanhua', 'shorekeeper']);
      AppSkillsPanel.selectCharacter('zani');
      await raf(); await raf();
      const step = document.querySelector('.lane-step[data-index="2"]');
      if (step) step.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, shiftKey: true }));
      await raf();
      const card = document.querySelector('#skills-panel .skill-card[data-c2-action="resonance"]');
      card.focus();
      return { selection: Timeline.getSelection().length, focus: document.activeElement === card, steps: Timeline.getSteps().length };
    })()`);
    await keyTap('ArrowUp', 'ArrowUp', 38);
    await keyTap('ArrowRight', 'ArrowRight', 39);
    await moveMouse(18, 140);
    await sleep(360);
    const focusHoldsMenu = await win.webContents.executeJavaScript('SkillsBranches.isOpen()');
    await keyTap('Escape', 'Escape', 27);
    await sleep(120);
    const afterEsc = await win.webContents.executeJavaScript(`(() => {
      const a = document.activeElement;
      return { open: SkillsBranches.isOpen(), selection: Timeline.getSelection().length,
        activeAction: a && a.dataset ? a.dataset.c2Action : null, activeTag: a ? a.tagName : null,
        expanded: document.querySelector('#skills-panel .skill-card[data-c2-action="resonance"]').getAttribute('aria-expanded'),
        steps: Timeline.getSteps().length };
    })()`);
    check('焦点在弹层内时指针移出不关闭；Esc 只关弹层并回到触发主卡，不清空时间轴选区',
      escSetup.selection === 1 && escSetup.focus && focusHoldsMenu &&
      !afterEsc.open && afterEsc.selection === 1 && afterEsc.activeAction === 'resonance' &&
      afterEsc.expanded === 'false' && afterEsc.steps === escSetup.steps,
      JSON.stringify({ escSetup, focusHoldsMenu, afterEsc }));
    await win.webContents.executeJavaScript('Timeline.clearSelection(); SkillsBranches.close(); true');
    const sameKey = await win.webContents.executeJavaScript(`(async () => {
      const desktop = window.wwDesktop;
      try {
        window.wwDesktop = { getKeymap: async () => ({ resonance: 'KeyF', ultimate: 'KeyF' }) };
        await AppSettingsInput.loadKeymapIntoForm();
        AppSkillsPanel.render();
        return ['resonance', 'ultimate'].map(action => {
          const card = document.querySelector('.c2-card[data-action="' + action + '"]');
          card.focus();
          card.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true }));
          const option = document.querySelector('#skill-branch-menu [data-branch-variant]');
          const result = [card.querySelector('kbd').textContent, option?.dataset.branchVariant];
          SkillsBranches.close();
          return result.join('/');
        });
      } finally {
        if (desktop) window.wwDesktop = desktop;
        else delete window.wwDesktop;
        await AppSettingsInput.loadKeymapIntoForm();
        AppSkillsPanel.render();
      }
    })()`);
    check('共鸣技能和解放临时同绑 F，入口和形态仍按基础动作分别匹配',
      sameKey.join() === 'F/enhanced-resonance,F/ultimate2', JSON.stringify(sameKey));

    // 用 Chromium 鼠标输入从文字区域启动拖动，在 dragstart 冒泡后取消，避免进入系统拖放循环。
    await hoverCardByScript('resonance');
    const dragText = await rectOf('#skill-branch-menu [data-branch-variant="enhanced-resonance"] .branch-name');
    await moveMouse(dragText.x, dragText.y);
    await win.webContents.executeJavaScript(`(() => {
      window.__branchDrag = null;
      document.querySelector('#skill-branch-menu').addEventListener('dragstart', e => {
        e.preventDefault();
        window.__branchDrag = { trusted: e.isTrusted, tag: e.target.tagName,
          data: JSON.parse(e.dataTransfer.getData('text/plain')) };
      }, { once: true });
    })()`);
    try {
      await cdpSend('dispatchMouseEvent', { type: 'mousePressed', x: dragText.x, y: dragText.y, button: 'left', buttons: 1, clickCount: 1 });
      await cdpSend('dispatchMouseEvent', { type: 'mouseMoved', x: dragText.x + 18, y: dragText.y - 15, button: 'left', buttons: 1 });
    } finally {
      await cdpSend('dispatchMouseEvent', { type: 'mouseReleased', x: dragText.x + 18, y: dragText.y - 15, button: 'left', buttons: 0, clickCount: 1 });
    }
    await sleep(120);
    const nativeDrag = await win.webContents.executeJavaScript(`({ drag: window.__branchDrag, open: SkillsBranches.isOpen(),
      steps: Timeline.getSteps().length, dragging: !!document.querySelector('.dragging') })`);
    check('Chromium 原生拖动文字区域发出分支载荷，取消拖动后无残留、无写轴',
      nativeDrag.drag?.trusted && nativeDrag.drag.tag === 'BUTTON' && nativeDrag.drag.data.source === 'skill-card' &&
      nativeDrag.drag.data.payload.variant === 'enhanced-resonance' && !nativeDrag.open &&
      nativeDrag.steps === escSetup.steps && !nativeDrag.dragging, JSON.stringify(nativeDrag));

    // 9. 主卡与分支项均可拖拽插入；分支拖拽过程中弹层不提前卸载，结束后清理
    const dragResult = await win.webContents.executeJavaScript(`(async () => {
      const wait = ms => new Promise(r => setTimeout(r, ms));
      window.__c2Reset({ selected: { startup: -1, loop: -1 } });
      App.applyTeam(['zani', 'sanhua', 'shorekeeper']);
      AppSkillsPanel.selectCharacter('zani');
      await wait(160);
      const mainOk = window.__dropSkill(0, 'resonance');
      const mainSteps = Timeline.getLoopSteps();
      const mainStep = mainSteps[0] || null;
      const mainLen = mainSteps.length;
      Timeline.undo();
      await wait(120);
      SkillsBranches.close();
      const trigger = document.querySelector('#skills-panel .skill-card[data-c2-action="normal"]');
      document.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, pointerType: 'mouse' })); trigger.dispatchEvent(new PointerEvent('pointerenter', { pointerType: 'mouse' }));
      await wait(160);
      const item = document.querySelector('#skill-branch-menu .skill-branch-item[data-branch-variant="enhanced-normal1"]');
      if (!item) return { mainOk, mainStep, mainLen, error: 'no-item' };
      const track = document.querySelector('.lane-track');
      const tr = track.getBoundingClientRect();
      const x = tr.left + 2;
      const y = tr.top + tr.height / 2;
      const target = document.elementFromPoint(x, y);
      const dt = new DataTransfer();
      const send = (el, type) => el.dispatchEvent(new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer: dt, clientX: x, clientY: y }));
      const callsBefore = window.__c2Calls.length;
      send(item, 'dragstart');
      const aliveDuringDrag = item.isConnected && !document.getElementById('skill-branch-menu').hidden &&
        item.classList.contains('dragging');
      let payload = null;
      try { payload = JSON.parse(dt.getData('text/plain')); } catch (err) { payload = null; }
      const accepted = !send(target, 'dragover');
      const handled = !send(target, 'drop');
      send(item, 'dragend');
      await wait(180);
      const branchSteps = Timeline.getLoopSteps();
      const branchStep = branchSteps[0] || null;
      const lane = document.querySelector('#timeline-container .lane-step');
      const menuHidden = (() => { const m = document.getElementById('skill-branch-menu'); return !m || m.hidden; })();
      const draggingLeft = document.querySelectorAll('.dragging').length;
      const insertedOnce = window.__c2Calls.length === callsBefore + 1;
      const canUndo = Timeline.canUndo();
      Timeline.undo();
      await wait(120);
      return { mainOk, mainStep, mainLen, aliveDuringDrag, payload, accepted, handled, insertedOnce,
        branchStep, menuHidden, draggingLeft, canUndo,
        laneKey: lane?.querySelector('.lane-key')?.textContent || '',
        laneIcon: lane?.querySelector('.lane-image')?.getAttribute('src') || '',
        laneLabel: lane?.dataset.label || '', undoneLen: Timeline.getLoopSteps().length };
    })()`);
    check('主卡与分支项均可拖拽插入：分支载荷带 variant，拖动中弹层保留来源，松手后清理',
      dragResult.mainOk && dragResult.mainLen === 11 && dragResult.mainStep &&
      dragResult.mainStep.action === 'resonance' && !dragResult.mainStep.variant &&
      dragResult.aliveDuringDrag && dragResult.payload && dragResult.payload.source === 'skill-card' &&
      dragResult.payload.payload && dragResult.payload.payload.action === 'normal' &&
      dragResult.payload.payload.variant === 'enhanced-normal1' &&
      dragResult.accepted && dragResult.handled && dragResult.insertedOnce && dragResult.canUndo &&
      dragResult.branchStep && dragResult.branchStep.action === 'normal' &&
      dragResult.branchStep.variant === 'enhanced-normal1' &&
      dragResult.laneKey === 'LMB' &&
      dragResult.laneIcon.endsWith('assets/skills/zani/enhanced-normal1.png') &&
      dragResult.laneLabel.includes('强化普攻') &&
      dragResult.menuHidden && dragResult.draggingLeft === 0 && dragResult.undoneLen === 10,
      JSON.stringify(dragResult));

    // 10. 完全数据驱动：临时给任意角色登记即出现分支，非法/重复登记被过滤且整栏不消失
    const generic = await win.webContents.executeJavaScript(`(async () => {
      const wait = ms => new Promise(r => setTimeout(r, ms));
      const hadKey = Object.prototype.hasOwnProperty.call(CHARACTER_EXTRA_ICONS, 'camellya');
      const saved = hadKey ? CHARACTER_EXTRA_ICONS.camellya : null;
      const out = {};
      const forceRender = async () => {
        AppSkillsPanel.selectCharacter('sanhua');
        await wait(40);
        AppSkillsPanel.selectCharacter('camellya');
        await wait(120);
      };
      const openMenu = async action => {
        SkillsBranches.close();
        await wait(30);
        const trig = document.querySelector('#skills-panel .skill-card[data-c2-action="' + action + '"]');
        document.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, pointerType: 'mouse' }));
        trig.dispatchEvent(new PointerEvent('pointerenter', { pointerType: 'mouse' }));
        await wait(140);
        const menu = document.getElementById('skill-branch-menu');
        return menu && !menu.hidden ? menu : null;
      };
      try {
        window.__c2Reset();
        App.applyTeam(['camellya', 'sanhua', 'shorekeeper']);
        AppSkillsPanel.selectCharacter('camellya');
        await wait(140);
        CHARACTER_EXTRA_ICONS.camellya = [
          ['camellya-echo1', '测试形态一', 'echo'],
          ['camellya-echo2', '测试形态二', 'echo'],
          ['camellya-echo2', '重复形态', 'echo'],
          ['camellya-bad', '非法协奏', 'assist'],
          ['camellya-bad2', '未知动作', 'unknown'],
          ['Bad Key', '非法键', 'normal'],
          null
        ];
        await forceRender();
        const panel = document.getElementById('skills-panel');
        const cards = [...panel.querySelectorAll('.c2-grid .skill-card')];
        const echo = panel.querySelector('.skill-card[data-c2-action="echo"]');
        const normal = panel.querySelector('.skill-card[data-c2-action="normal"]');
        out.count = cards.length;
        out.echoBranch = !!echo && echo.classList.contains('sk-branch') && echo.dataset.branchCount === '2';
        out.normalBranch = !!normal && normal.classList.contains('sk-branch');
        out.noExtras = cards.every(c => !c.classList.contains('sk-extra'));
        let menu = await openMenu('echo');
        out.echoItems = menu ? [...menu.querySelectorAll('.skill-branch-item')].map(it => ({
          kind: it.dataset.branchKind, variant: it.dataset.branchVariant || '',
          label: (it.querySelector('.branch-name')?.textContent || '').trim()
        })) : null;
        const echoVariant = menu ? menu.querySelector('.skill-branch-item[data-branch-variant="camellya-echo1"]') : null;
        if (echoVariant) echoVariant.click();
        await wait(130);
        const steps = Timeline.getLoopSteps();
        const step = steps[steps.length - 1] || null;
        out.inserted = step ? { action: step.action, charId: step.charId, variant: step.variant } : null;
        out.insertLen = steps.length;
        Timeline.undo();
        await wait(90);
        SkillsBranches.close();
        CHARACTER_EXTRA_ICONS.camellya = [
          ['camellya-bad', '非法协奏', 'assist'],
          ['camellya-bad2', '未知动作', 'unknown'],
          ['Bad Key', '非法键', 'normal'],
          ['camellya-bad3', '缺失动作', '']
        ];
        await forceRender();
        const cards2 = [...panel.querySelectorAll('.c2-grid .skill-card')];
        out.invalidCards = cards2.length;
        out.invalidBranches = cards2.filter(c => c.classList.contains('sk-branch')).length;
        out.normalPresent = !!panel.querySelector('.skill-card[data-c2-action="normal"]');
        SkillsBranches.close();
        CHARACTER_EXTRA_ICONS.camellya = [
          ['dup-key', '首个登记', 'normal'],
          ['dup-key', '跨动作重复', 'resonance'],
          ['same-label-a', '同名形态', 'resonance'],
          ['same-label-b', '同名形态', 'resonance']
        ];
        await forceRender();
        menu = await openMenu('resonance');
        out.resMenu = menu ? [...menu.querySelectorAll('.skill-branch-item')].map(it => it.dataset.branchKind + ':' + (it.dataset.branchVariant || '')) : null;
        menu = await openMenu('normal');
        out.normalMenu = menu ? [...menu.querySelectorAll('.skill-branch-item')].map(it => it.dataset.branchKind + ':' + (it.dataset.branchVariant || '')) : null;
      } finally {
        try {
          if (hadKey) CHARACTER_EXTRA_ICONS.camellya = saved;
          else delete CHARACTER_EXTRA_ICONS.camellya;
        } catch (err) { /* 页面清理 */ }
        SkillsBranches.close();
        await forceRender();
      }
      window.__c2Reset();
      App.applyTeam(['camellya', 'sanhua', 'shorekeeper']);
      AppSkillsPanel.selectCharacter('camellya');
      await wait(120);
      return out;
    })()`);
    check('追加数据即可生成任意角色的分支，非法 / 重复登记被过滤且不会误并入普攻或使整栏消失',
      generic.count === 9 && generic.echoBranch && !generic.normalBranch && generic.noExtras &&
      generic.echoItems && generic.echoItems.map(i => i.kind + ':' + i.variant).join() === 'base:,variant:camellya-echo1,variant:camellya-echo2' &&
      generic.echoItems.map(i => i.label).join() === '声骸技能,测试形态一,测试形态二' &&
      generic.inserted && generic.inserted.action === 'echo' && generic.inserted.charId === 'camellya' &&
      generic.inserted.variant === 'camellya-echo1' && generic.insertLen === 11 &&
      generic.invalidCards === 9 && generic.invalidBranches === 0 && generic.normalPresent &&
      generic.resMenu && generic.resMenu.join() === 'base:,variant:same-label-a,variant:same-label-b' &&
      generic.normalMenu && generic.normalMenu.join() === 'base:,variant:dup-key',
      JSON.stringify(generic));

    // 10b. 选项较多时自动换行 / 弹层内滚动，不能漏项
    const many = await win.webContents.executeJavaScript(`(async () => {
      const wait = ms => new Promise(r => setTimeout(r, ms));
      const hadKey = Object.prototype.hasOwnProperty.call(CHARACTER_EXTRA_ICONS, 'camellya');
      const saved = hadKey ? CHARACTER_EXTRA_ICONS.camellya : null;
      const out = {};
      try {
        Timeline.load({ startupSteps: [], loopSteps: [] }, { active: 'loop' });
        App.applyTeam(['camellya', 'sanhua', 'shorekeeper']);
        AppSkillsPanel.selectCharacter('camellya');
        await wait(120);
        CHARACTER_EXTRA_ICONS.camellya = Array.from({ length: 12 }, (_, i) =>
          ['camellya-many-' + (i + 1), '测试形态' + (i + 1), 'echo']);
        AppSkillsPanel.selectCharacter('sanhua');
        await wait(40);
        AppSkillsPanel.selectCharacter('camellya');
        await wait(140);
        SkillsBranches.close();
        await wait(40);
        document.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, pointerType: 'mouse' }));
        const trig = document.querySelector('#skills-panel .skill-card[data-c2-action="echo"]');
        trig.dispatchEvent(new PointerEvent('pointerenter', { pointerType: 'mouse' }));
        await wait(160);
        const menu = document.getElementById('skill-branch-menu');
        if (menu && !menu.hidden) {
          const mr = menu.getBoundingClientRect();
          const items = [...menu.querySelectorAll('.skill-branch-item')];
          out.open = true;
          out.count = items.length;
          out.labels = items.map(it => (it.querySelector('.branch-name')?.textContent || '').trim());
          out.inside = mr.left >= 7 && mr.right <= innerWidth - 7 && mr.top >= 7 && mr.bottom <= innerHeight - 7;
          out.scrollable = menu.classList.contains('is-scroll');
          out.wrapped = mr.height > 120;
          out.allInsideBox = items.every(it => {
            const r = it.getBoundingClientRect();
            const vertical = out.scrollable || (r.top >= mr.top - 1 && r.bottom <= mr.bottom + 1);
            return r.width > 0 && r.height > 0 && r.left >= mr.left - 1 && r.right <= mr.right + 1 && vertical;
          });
          const last = items[items.length - 1];
          if (last) {
            if (out.scrollable) last.scrollIntoView({ block: 'nearest' });
            last.click();
          }
        } else {
          out.open = false;
        }
      } finally {
        SkillsBranches.close();
        try {
          if (hadKey) CHARACTER_EXTRA_ICONS.camellya = saved;
          else delete CHARACTER_EXTRA_ICONS.camellya;
        } catch (err) { /* 页面清理 */ }
      }
      await wait(120);
      const steps = Timeline.getLoopSteps();
      const step = steps[0] || null;
      out.inserted = step ? { action: step.action, variant: step.variant } : null;
      Timeline.undo();
      AppSkillsPanel.selectCharacter('sanhua');
      await wait(40);
      AppSkillsPanel.selectCharacter('camellya');
      await wait(100);
      return out;
    })()`);
    check('选项很多时自动换行或在弹层内滚动，全部选项可见可点且不漏项',
      many.open && many.count === 13 &&
      many.labels[0] === '声骸技能' && many.labels[12] === '测试形态12' &&
      many.inside && (many.wrapped || many.scrollable) && many.allInsideBox &&
      many.inserted && many.inserted.action === 'echo' && many.inserted.variant === 'camellya-many-12',
      JSON.stringify(many));

    // 临时数据仅注入测试页，缺图与超长菜单都走正式注册和渲染逻辑。
    await win.webContents.executeJavaScript(`(() => {
      window.__c2Reset();
      window.__previousExtras = CHARACTER_EXTRA_ICONS.camellya;
      CHARACTER_EXTRA_ICONS.camellya = [['test-missing-icon', '声骸技能二段', 'echo']];
      AppSkillsPanel.selectCharacter('sanhua');
      AppSkillsPanel.selectCharacter('camellya');
    })()`);
    try {
      await hoverCardByScript('echo');
      const missing = await waitFor(win, `(() => {
        const button = document.querySelector('[data-branch-variant="test-missing-icon"]');
        const fallback = button?.querySelector('.branch-icon > span');
        return !!fallback && !button.querySelector('img') && fallback.offsetWidth > 0 &&
          fallback.textContent === '声' && button.querySelector('.branch-name').textContent === '声骸技能二段';
      })()`, 2000);
      await branchShot('camellya-missing-1180');
      const missingStep = await win.webContents.executeJavaScript(`(() => {
        document.querySelector('[data-branch-variant="test-missing-icon"]')?.click();
        return Timeline.getLoopSteps().at(-1);
      })()`);
      check('缺 PNG 时仅显示首字与完整名称，点击保留原动作及形态键',
        missing === true && missingStep.action === 'echo' && missingStep.variant === 'test-missing-icon', JSON.stringify(missingStep));
      // 键盘导航依赖窗口焦点。仅此用例固定焦点，独立的失焦用例仍由真实事件驱动。
      await win.webContents.debugger.sendCommand('Emulation.setFocusEmulationEnabled', { enabled: true });
      try {
        await win.webContents.executeJavaScript(`(() => {
          CHARACTER_EXTRA_ICONS.camellya = Array.from({ length: 80 }, (_, i) => ['test-many-' + i, '测试形态' + i, 'jump']);
          AppSkillsPanel.selectCharacter('sanhua');
          AppSkillsPanel.selectCharacter('camellya');
          document.querySelector('.c2-card[data-action="jump"]').focus();
        })()`);
        await keyTap('ArrowUp', 'ArrowUp', 38);
        await keyTap('End', 'End', 35);
        const visibleFocus = index => waitFor(win, `(() => {
          const focused = document.activeElement;
          const list = focused.closest('.is-scroll .skill-branch-list');
          if (!list) return null;
          const r = focused.getBoundingClientRect(), box = list.getBoundingClientRect();
          return focused.dataset.branchIndex === ${JSON.stringify(index)} &&
            r.top >= box.top - 1 && r.bottom <= box.bottom + 1;
        })()`, 2000);
        const lastFocus = await visibleFocus('80');
        await keyTap('Home', 'Home', 36);
        const firstFocus = await visibleFocus('0');
        await keyTap('Escape', 'Escape', 27);
        check('81 项溢出菜单按 End / Home 自动滚动，末项和首项均在可视区',
          lastFocus === true && firstFocus === true, JSON.stringify({ lastFocus, firstFocus }));
      } finally {
        await win.webContents.debugger.sendCommand('Emulation.setFocusEmulationEnabled', { enabled: false });
      }
    } finally {
      await win.webContents.executeJavaScript(`(() => {
        SkillsBranches.close();
        if (window.__previousExtras === undefined) delete CHARACTER_EXTRA_ICONS.camellya;
        else CHARACTER_EXTRA_ICONS.camellya = window.__previousExtras;
        delete window.__previousExtras;
      })()`);
    }

    // 11. 奥古斯塔：多动作分组 + 共鸣技能三段插入沿用基础动作键位
    const augusta = await win.webContents.executeJavaScript(`(async () => {
      const wait = ms => new Promise(r => setTimeout(r, ms));
      const raf = () => new Promise(r => requestAnimationFrame(() => r()));
      window.__c2Reset();
      App.applyTeam(['augusta', 'sanhua', 'shorekeeper']);
      AppSkillsPanel.selectCharacter('augusta');
      await raf(); await raf();
      await wait(120);
      const panel = document.getElementById('skills-panel');
      const branchLabels = async action => {
        SkillsBranches.close();
        await wait(30);
        const trig = panel.querySelector('.skill-card[data-c2-action="' + action + '"]');
        const branch = !!trig && trig.classList.contains('sk-branch');
        if (!branch) return { branch: false, labels: [] };
        document.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, pointerType: 'mouse' })); trig.dispatchEvent(new PointerEvent('pointerenter', { pointerType: 'mouse' }));
        await wait(140);
        const menu = document.getElementById('skill-branch-menu');
        return { branch: true, labels: menu && !menu.hidden ? [...menu.querySelectorAll('.branch-name')].map(n => n.textContent.trim()) : [] };
      };
      const heavy = await branchLabels('heavy');
      const resonance = await branchLabels('resonance');
      const ultimate = await branchLabels('ultimate');
      const normal = await branchLabels('normal');
      const echo = await branchLabels('echo');
      const branches = [...panel.querySelectorAll('.c2-grid .skill-card.sk-branch')].map(c => c.dataset.c2Action).join();
      const count = panel.querySelectorAll('.c2-grid .skill-card').length;
      SkillsBranches.close();
      Timeline.load({ startupSteps: [], loopSteps: [] }, { active: 'loop' });
      AppSkillsPanel.selectCharacter('augusta');
      await wait(150);
      const trig = document.querySelector('#skills-panel .skill-card[data-c2-action="resonance"]');
      document.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, pointerType: 'mouse' })); trig.dispatchEvent(new PointerEvent('pointerenter', { pointerType: 'mouse' }));
      await wait(150);
      const item = document.querySelector('#skill-branch-menu .skill-branch-item[data-branch-variant="resonance3"]');
      if (item) item.click();
      await wait(150);
      const steps = Timeline.getLoopSteps();
      const step = steps[0] || null;
      const lane = document.querySelector('#timeline-container .lane-step');
      return { count, branches, heavy, resonance, ultimate, normal, echo,
        step: step ? { type: step.type, charId: step.charId, action: step.action, variant: step.variant } : null,
        laneKey: lane?.querySelector('.lane-key')?.textContent || '',
        laneLabel: lane?.dataset.label || '', laneTip: lane?.dataset.tip || '',
        laneIcon: lane?.querySelector('.lane-image')?.getAttribute('src') || '' };
    })()`);
    check('奥古斯塔重击 / 共鸣技能 / 共鸣解放 / 普攻分别聚合强化形态，点击三段写入 variant 并沿用基础键位',
      augusta.count === 9 && augusta.branches === 'resonance,ultimate,normal,heavy' &&
      augusta.heavy.labels.join() === '重击,强化重击' &&
      augusta.resonance.labels.join() === '共鸣技能,强化共鸣技能1,强化共鸣技能2,强化共鸣技能3' &&
      augusta.ultimate.labels.join() === '共鸣解放,共鸣解放二段,共鸣解放三段' &&
      augusta.normal.branch && augusta.normal.labels.join() === '普攻,共鸣解放普攻,升拳' &&
      !augusta.echo.branch &&
      augusta.step && augusta.step.type === 'skill' && augusta.step.charId === 'augusta' &&
      augusta.step.action === 'resonance' && augusta.step.variant === 'resonance3' &&
      augusta.laneKey === 'E' && augusta.laneLabel.includes('强化共鸣技能2') &&
      augusta.laneTip.includes('强化共鸣技能2') &&
      augusta.laneIcon.endsWith('assets/skills/augusta/resonance3.png'),
      JSON.stringify(augusta));
    await win.webContents.executeJavaScript("window.__c2Reset({ lead: 'augusta' }); AppSkillsPanel.selectCharacter('augusta'); true");
    await sleep(160);
    await hoverCardByScript('resonance');
    await waitIcons();
    await branchShot('augusta-resonance-1180');
    await win.webContents.executeJavaScript('SkillsBranches.close(); true');
    await win.webContents.executeJavaScript('Timeline.undo(); true');
    await sleep(100);

    // 12. 关闭场景：切角色 / 换队 / 切段 / 切布局 / 隐藏编辑页 / 抽屉 / 弹窗 / 失焦 / 缩放 / 重建 / 30 轮开关
    await win.webContents.executeJavaScript(`(async () => {
      const raf = () => new Promise(r => requestAnimationFrame(() => r()));
      window.__c2Reset();
      App.applyTeam(['zani', 'sanhua', 'shorekeeper']);
      AppSkillsPanel.selectCharacter('zani');
      await raf(); await raf();
      await new Promise(r => setTimeout(r, 120));
      return true;
    })()`);
    await hoverCardByScript('resonance');
    const open1 = await waitMenuOpen();
    const closeChar = await win.webContents.executeJavaScript(`(async () => {
      document.querySelectorAll('.lane-avatar')[1].click();
      await new Promise(r => setTimeout(r, 180));
      const menu = document.getElementById('skill-branch-menu');
      const selected = AppSkillsPanel.getSelectedCharacter();
      AppSkillsPanel.selectCharacter('zani');
      await new Promise(r => setTimeout(r, 120));
      return { selected, open: SkillsBranches.isOpen(), hidden: !menu || menu.hidden };
    })()`);
    check('切换角色立即收起分支弹层并切换到新角色技能栏',
      !!open1 && closeChar.selected === 'sanhua' && !closeChar.open && closeChar.hidden, JSON.stringify(closeChar));

    await hoverCardByScript('resonance');
    const open2 = await waitMenuOpen();
    const closeTeam = await win.webContents.executeJavaScript(`(async () => {
      App.applyTeam(['camellya', 'sanhua']);
      await new Promise(r => setTimeout(r, 160));
      const hiddenAfterTeam = (() => { const m = document.getElementById('skill-branch-menu'); return !m || m.hidden; })();
      App.applyTeam(['zani', 'sanhua', 'shorekeeper']);
      AppSkillsPanel.selectCharacter('zani');
      await new Promise(r => setTimeout(r, 140));
      return { hiddenAfterTeam, open: SkillsBranches.isOpen() };
    })()`);
    check('更换队伍收起弹层，不把上一角色的菜单写入新队伍', !!open2 && closeTeam.hiddenAfterTeam && !closeTeam.open, JSON.stringify(closeTeam));

    await hoverCardByScript('resonance');
    const open3 = await waitMenuOpen();
    const closeSegment = await win.webContents.executeJavaScript(`(async () => {
      document.querySelector('.seg-btn[data-segment="startup"]').click();
      await new Promise(r => setTimeout(r, 150));
      const hidden = (() => { const m = document.getElementById('skill-branch-menu'); return !m || m.hidden; })();
      document.querySelector('.seg-btn[data-segment="loop"]').click();
      await new Promise(r => setTimeout(r, 150));
      AppSkillsPanel.selectCharacter('zani');
      await new Promise(r => setTimeout(r, 100));
      return { hidden, active: Timeline.getActive(), open: SkillsBranches.isOpen() };
    })()`);
    check('切换启动 / 循环段收起弹层', !!open3 && closeSegment.hidden && closeSegment.active === 'loop' && !closeSegment.open, JSON.stringify(closeSegment));

    await hoverCardByScript('resonance');
    const open4 = await waitMenuOpen();
    const closeLayout = await win.webContents.executeJavaScript(`(async () => {
      const wait = ms => new Promise(r => setTimeout(r, ms));
      document.querySelector('[data-editor-layout="classic"]').click();
      await wait(180);
      const panel = document.getElementById('skills-panel');
      const classic = { hidden: (() => { const m = document.getElementById('skill-branch-menu'); return !m || m.hidden; })(),
        rows: panel.querySelectorAll('.skills-grid').length, cards: panel.querySelectorAll('.skill-card').length,
        noBar: !panel.classList.contains('c2-bar') };
      document.querySelector('[data-editor-layout="studio"]').click();
      await wait(180);
      AppSkillsPanel.selectCharacter('zani');
      await wait(120);
      const studio = { cards: panel.querySelectorAll('.c2-grid .skill-card').length,
        branch: panel.querySelectorAll('.c2-grid .skill-card.sk-branch').length };
      return { classic, studio, open: SkillsBranches.isOpen() };
    })()`);
    check('切到经典布局收起弹层并保留原三行角色技能面板（含赞妮专属卡），切回工作区恢复 9 主卡',
      !!open4 && closeLayout.classic.hidden && closeLayout.classic.rows === 3 &&
      closeLayout.classic.cards === 28 && closeLayout.classic.noBar &&
      closeLayout.studio.cards === 9 && closeLayout.studio.branch === 3 && !closeLayout.open,
      JSON.stringify(closeLayout));

    await hoverCardByScript('resonance');
    const open5 = await waitMenuOpen();
    const closeNav = await win.webContents.executeJavaScript(`(async () => {
      document.querySelector('.nav-item[data-page="settings"]').click();
      await new Promise(r => setTimeout(r, 180));
      const hidden = (() => { const m = document.getElementById('skill-branch-menu'); return !m || m.hidden; })();
      document.querySelector('.nav-item[data-page="editor"]').click();
      await new Promise(r => setTimeout(r, 200));
      AppSkillsPanel.selectCharacter('zani');
      await new Promise(r => setTimeout(r, 120));
      return { hidden, open: SkillsBranches.isOpen() };
    })()`);
    check('隐藏编辑页（切到设置页）收起弹层，返回编辑页后技能栏正常',
      !!open5 && closeNav.hidden && !closeNav.open, JSON.stringify(closeNav));

    await hoverCardByScript('resonance');
    const open6 = await waitMenuOpen();
    const closeOverlays = await win.webContents.executeJavaScript(`(async () => {
      const wait = ms => new Promise(r => setTimeout(r, ms));
      document.querySelector('.cd-trigger').click();
      await wait(220);
      const hiddenDrawer = (() => { const m = document.getElementById('skill-branch-menu'); return !m || m.hidden; })();
      const drawerOpen = AppCharacterDrawer.isOpen();
      document.querySelector('#cd-close-btn').click();
      await wait(180);
      SkillsBranches.close();
      const trig = document.querySelector('#skills-panel .skill-card[data-c2-action="resonance"]');
      document.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, pointerType: 'mouse' })); trig.dispatchEvent(new PointerEvent('pointerenter', { pointerType: 'mouse' }));
      await wait(140);
      const openedAgain = SkillsBranches.isOpen();
      AppCharacterDrawer.open();
      const closedOnOpen = !SkillsBranches.isOpen();
      trig.dispatchEvent(new PointerEvent('pointerenter', { pointerType: 'mouse' }));
      await wait(180);
      const hiddenProgramDrawer = closedOnOpen && !SkillsBranches.isOpen() && document.getElementById('skill-branch-menu').hidden;
      document.querySelector('#cd-close-btn').click();
      await wait(180);
      const trig2 = document.querySelector('#skills-panel .skill-card[data-c2-action="resonance"]');
      document.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, pointerType: 'mouse' })); trig2.dispatchEvent(new PointerEvent('pointerenter', { pointerType: 'mouse' }));
      await wait(140);
      const openedForDialog = SkillsBranches.isOpen();
      AppShell.promptDialog('测试弹窗', '').catch(() => {});
      trig2.dispatchEvent(new PointerEvent('pointerenter', { pointerType: 'mouse' }));
      await wait(180);
      const dialogOn = document.getElementById('modal-ui-dialog').classList.contains('on');
      const hiddenDialog = !SkillsBranches.isOpen();
      document.getElementById('ui-dialog-cancel').click();
      await wait(160);
      return { hiddenDrawer, drawerOpen, openedAgain, hiddenProgramDrawer, openedForDialog, dialogOn, hiddenDialog };
    })()`);
    check('开启角色抽屉或更高层弹窗时收起弹层（含程序化打开）',
      !!open6 && closeOverlays.hiddenDrawer && closeOverlays.drawerOpen && closeOverlays.openedAgain &&
      closeOverlays.hiddenProgramDrawer && closeOverlays.openedForDialog && closeOverlays.dialogOn &&
      closeOverlays.hiddenDialog, JSON.stringify(closeOverlays));

    await hoverCardByScript('resonance');
    const open7 = await waitMenuOpen();
    const closeMisc = await win.webContents.executeJavaScript(`(async () => {
      const wait = ms => new Promise(r => setTimeout(r, ms));
      window.dispatchEvent(new Event('blur'));
      await wait(80);
      const hiddenBlur = (() => { const m = document.getElementById('skill-branch-menu'); return !m || m.hidden; })();
      const trig = document.querySelector('#skills-panel .skill-card[data-c2-action="resonance"]');
      document.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, pointerType: 'mouse' })); trig.dispatchEvent(new PointerEvent('pointerenter', { pointerType: 'mouse' }));
      await wait(140);
      const reopened = SkillsBranches.isOpen();
      AppSkillsPanel.render();
      await wait(80);
      const hiddenRender = !SkillsBranches.isOpen() && (() => { const m = document.getElementById('skill-branch-menu'); return !m || m.hidden; })();
      document.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, pointerType: 'mouse' })); trig.dispatchEvent(new PointerEvent('pointerenter', { pointerType: 'mouse' }));
      await wait(140);
      return { hiddenBlur, reopened, hiddenRender, openBeforeResize: SkillsBranches.isOpen() };
    })()`);
    win.setContentSize(820, 560);
    await sleep(420);
    const resizeClosed = await win.webContents.executeJavaScript('({ open: SkillsBranches.isOpen(), innerWidth, innerHeight })');
    win.setContentSize(1180, 760);
    await sleep(360);
    await win.webContents.executeJavaScript(`(async () => {
      const raf = () => new Promise(r => requestAnimationFrame(() => r()));
      AppSkillsPanel.selectCharacter('zani');
      await raf(); await raf();
      return true;
    })()`);
    check('窗口失焦或技能栏重建时收起弹层，窗口缩放时收起（820×560 → 1180×760 恢复）',
      !!open7 && closeMisc.hiddenBlur && closeMisc.reopened && closeMisc.hiddenRender && closeMisc.openBeforeResize &&
      !resizeClosed.open && resizeClosed.innerWidth === 820 && resizeClosed.innerHeight === 560,
      JSON.stringify({ closeMisc, resizeClosed }));

    const cycles = await win.webContents.executeJavaScript(`(async () => {
      const wait = ms => new Promise(r => setTimeout(r, ms));
      const trigger = () => document.querySelector('#skills-panel .skill-card[data-c2-action="resonance"]');
      SkillsBranches.close();
      await wait(40);
      const bodyBase = document.body.children.length;
      let maxMenus = 0;
      let allClosed = true;
      let expandedOk = true;
      for (let i = 0; i < 30; i += 1) {
        document.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, pointerType: 'mouse' })); trigger().dispatchEvent(new PointerEvent('pointerenter', { pointerType: 'mouse' }));
        let guard = 0;
        while (!SkillsBranches.isOpen() && guard < 12) { await wait(20); guard += 1; }
        maxMenus = Math.max(maxMenus, document.querySelectorAll('#skill-branch-menu').length);
        if (i % 2 === 0) {
          document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
        } else {
          SkillsBranches.close();
        }
        await wait(25);
        if (SkillsBranches.isOpen()) allClosed = false;
        if (trigger().getAttribute('aria-expanded') !== 'false') expandedOk = false;
      }
      // 打开后马上关闭，等待超过延迟时间确认旧定时器不会再次展开
      document.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, pointerType: 'mouse' })); trigger().dispatchEvent(new PointerEvent('pointerenter', { pointerType: 'mouse' }));
      await wait(80);
      SkillsBranches.close();
      await wait(300);
      const revived = SkillsBranches.isOpen();
      const lenBefore = Timeline.getLoopSteps().length;
      const revBefore = Timeline.getRevision();
      document.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, pointerType: 'mouse' })); trigger().dispatchEvent(new PointerEvent('pointerenter', { pointerType: 'mouse' }));
      await wait(150);
      const item = document.querySelector('#skill-branch-menu .skill-branch-item[data-branch-variant="enhanced-resonance"]');
      if (item) item.click();
      await wait(130);
      const afterClickLen = Timeline.getLoopSteps().length;
      let undoCount = 0;
      while (Timeline.undo()) undoCount += 1;
      const menu = document.getElementById('skill-branch-menu');
      return { maxMenus, allClosed, expandedOk, bodyDelta: document.body.children.length - bodyBase,
        menuNodes: document.querySelectorAll('#skill-branch-menu').length, revived,
        delta: afterClickLen - lenBefore, undoCount, revChanged: Timeline.getRevision() > revBefore,
        menuChildren: menu ? menu.querySelectorAll('*').length : -1, open: SkillsBranches.isOpen() };
    })()`);
    check('连续开关 30 轮无残留节点、无重复回调、无遗留定时器重新展开',
      cycles.maxMenus === 1 && cycles.allClosed && cycles.expandedOk && cycles.bodyDelta === 0 &&
      cycles.menuNodes === 1 && cycles.revived === false && cycles.delta === 1 &&
      cycles.undoCount === 1 && cycles.menuChildren === 0 && cycles.open === false,
      JSON.stringify(cycles));

    // 13. 主题（浅色 / 深色 / 自定义）与语言（中 / 英）
    await win.webContents.executeJavaScript(`(async () => {
      const raf = () => new Promise(r => requestAnimationFrame(() => r()));
      window.__c2Reset({ lead: 'zani' });
      App.applyTeam(['zani', 'sanhua', 'shorekeeper']);
      AppSkillsPanel.selectCharacter('zani');
      await raf(); await raf();
      return true;
    })()`);
    const themeCases = [
      { id: 'dawn', cfg: { preset: 'dawn' } },
      { id: 'mist', cfg: { preset: 'mist' } },
      { id: 'midnight', cfg: { preset: 'midnight' } },
      { id: 'custom', cfg: { preset: 'custom', bg: '#1b2436', accent: '#e8a45c' } }
    ];
    const themeResults = [];
    for (const tc of themeCases) {
      await win.webContents.executeJavaScript(`(async () => {
        const raf = () => new Promise(r => requestAnimationFrame(() => r()));
        Theme.apply(${JSON.stringify(tc.cfg)});
        await raf(); await raf();
        SkillsBranches.close();
        return true;
      })()`);
      await sleep(120);
      await hoverCardByScript('resonance');
      const opened = await waitMenuOpen();
      const info = await win.webContents.executeJavaScript(`(() => {
        const menu = document.getElementById('skill-branch-menu');
        if (!menu || menu.hidden) return { open: false };
        const mr = menu.getBoundingClientRect();
        const item = menu.querySelector('.skill-branch-item');
        const ir = item.getBoundingClientRect();
        const hit = document.elementFromPoint(ir.x + ir.width / 2, ir.y + ir.height / 2);
        const name = menu.querySelector('.branch-name');
        const card = document.querySelector('#skills-panel .skill-card[data-c2-action="resonance"]');
        const ms = getComputedStyle(menu);
        return { open: true, preset: Theme.get().preset, bg: ms.backgroundColor, border: ms.borderTopColor,
          color: name ? getComputedStyle(name).color : '',
          cardBg: getComputedStyle(card).backgroundColor,
          inside: mr.left >= 7 && mr.right <= innerWidth - 7 && mr.top >= 7 && mr.bottom <= innerHeight - 7,
          hit: !!hit && (hit === item || item.contains(hit)) };
      })()`);
      themeResults.push(Object.assign({ id: tc.id }, info, { opened: !!opened }));
      if (tc.id === 'dawn') {
        const variant = await rectOf('#skill-branch-menu [data-branch-kind="variant"]');
        await moveMouse(variant.x, variant.y);
      }
      await branchShot('zani-resonance-' + tc.id + '-1180');
      await win.webContents.executeJavaScript('SkillsBranches.close(); true');
      await sleep(80);
    }
    check('浅色 / 深色 / 自定义主题下弹层与主卡随主题变量着色、选项可点且不越界',
      themeResults.every(t => t.opened && t.open && t.inside && t.hit &&
        t.bg !== 'rgba(0, 0, 0, 0)' && t.border !== 'rgba(0, 0, 0, 0)' && t.color && t.color !== t.bg) &&
      new Set(themeResults.filter(t => t.id !== 'dawn').map(t => t.bg)).size === 3 &&
      new Set(themeResults.map(t => t.cardBg)).size === themeCases.length &&
      new Set(themeResults.map(t => t.border)).size === themeCases.length,
      JSON.stringify(themeResults));

    // 英文界面（默认主题恢复）
    await win.webContents.executeJavaScript(`(async () => {
      const raf = () => new Promise(r => requestAnimationFrame(() => r()));
      Theme.apply(${JSON.stringify(origThemeForBranch)});
      if (I18n.getLang() !== 'en') AppLanguage.setLang('en');
      await raf(); await raf();
      AppSkillsPanel.selectCharacter('zani');
      await raf(); await raf();
      return true;
    })()`);
    await sleep(150);
    await moveMouse(8, 8);
    await moveMouse(resCenter.x, resCenter.y);
    await waitMenuOpen();
    const english = await win.webContents.executeJavaScript(`(() => {
      const menu = document.getElementById('skill-branch-menu');
      const card = document.querySelector('#skills-panel .skill-card[data-c2-action="resonance"]');
      return {
        lang: I18n.getLang(),
        cardName: (card.querySelector('.sk-name')?.textContent || '').trim(),
        ariaLabel: menu ? menu.getAttribute('aria-label') : '',
        labels: menu ? [...menu.querySelectorAll('.branch-name')].map(n => (n.textContent || '').trim()) : []
      };
    })()`);
    check('英文界面下主卡、弹层选项与无障碍标签同步翻译',
      english.lang === 'en' && english.cardName === 'Resonance Skill' &&
      english.ariaLabel === 'Skill variants' &&
      english.labels.join() === 'Resonance Skill,Enhanced Resonance Skill',
      JSON.stringify(english));
    await branchShot('zani-resonance-en-1180');

    // 14. 820×560 窄窗（英文长文本 + 中文三选项弹层）
    await resizeNarrow(win);
    await win.webContents.executeJavaScript(`(async () => {
      const raf = () => new Promise(r => requestAnimationFrame(() => r()));
      SkillsBranches.close();
      AppSkillsPanel.selectCharacter('zani');
      await raf(); await raf();
      const trig = document.querySelector('#skills-panel .skill-card[data-c2-action="normal"]');
      document.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, pointerType: 'mouse' })); trig.dispatchEvent(new PointerEvent('pointerenter', { pointerType: 'mouse' }));
      await raf();
      return true;
    })()`);
    await sleep(160);
    const narrowEn = await win.webContents.executeJavaScript(`(() => {
      const panel = document.getElementById('skills-panel');
      const cards = [...panel.querySelectorAll('.c2-grid .skill-card')];
      const pr = panel.getBoundingClientRect();
      const menu = document.getElementById('skill-branch-menu');
      if (!menu || menu.hidden) return { open: false };
      const mr = menu.getBoundingClientRect();
      const items = [...menu.querySelectorAll('.skill-branch-item')];
      const itemInfo = items.map(it => {
        const r = it.getBoundingClientRect();
        const hit = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
        const icon = it.querySelector('.branch-icon');
        return { w: Math.round(r.width), iconW: icon ? Math.round(icon.getBoundingClientRect().width) : 0,
          inMenu: r.left >= mr.left - 1 && r.right <= mr.right + 1 && r.top >= mr.top - 1 && r.bottom <= mr.bottom + 1,
          hit: !!hit && (hit === it || it.contains(hit)),
          label: (it.querySelector('.branch-name')?.textContent || '').trim() };
      });
      const cardRects = cards.map(c => c.getBoundingClientRect());
      return {
        open: true, innerWidth, innerHeight, count: cards.length,
        labels: itemInfo.map(i => i.label), items: itemInfo,
        menuInside: mr.left >= 7 && mr.right <= innerWidth - 7 && mr.top >= 7 && mr.bottom <= innerHeight - 7,
        menuAbove: mr.bottom <= cards[4].getBoundingClientRect().top + 1,
        cardsInside: cardRects.every(r => r.width > 0 && r.height > 0 && r.left >= pr.left - 1 && r.right <= pr.right + 1 && r.bottom <= innerHeight + 1),
        panelFits: panel.scrollHeight <= panel.clientHeight + 1,
        timelineH: document.getElementById('timeline-container').clientHeight,
        pageOverflow: document.documentElement.scrollWidth - innerWidth
      };
    })()`);
    await win.webContents.executeJavaScript(`(async () => {
      const raf = () => new Promise(r => requestAnimationFrame(() => r()));
      SkillsBranches.close();
      if (I18n.getLang() !== 'zh') AppLanguage.setLang('zh');
      await raf(); await raf();
      AppSkillsPanel.selectCharacter('zani');
      await raf(); await raf();
      const trig = document.querySelector('#skills-panel .skill-card[data-c2-action="normal"]');
      document.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, pointerType: 'mouse' })); trig.dispatchEvent(new PointerEvent('pointerenter', { pointerType: 'mouse' }));
      await raf();
      return true;
    })()`);
    await sleep(180);
    const narrowZh = await win.webContents.executeJavaScript(`(() => {
      const menu = document.getElementById('skill-branch-menu');
      if (!menu || menu.hidden) return { open: false };
      const mr = menu.getBoundingClientRect();
      const items = [...menu.querySelectorAll('.skill-branch-item')];
      return {
        open: true, lang: I18n.getLang(),
        labels: items.map(it => (it.querySelector('.branch-name')?.textContent || '').trim()),
        allInside: items.every(it => {
          const r = it.getBoundingClientRect();
          const hit = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
          return r.left >= mr.left - 1 && r.right <= mr.right + 1 &&
            mr.left >= 7 && mr.right <= innerWidth - 7 && mr.top >= 7 && mr.bottom <= innerHeight - 7 &&
            !!hit && (hit === it || it.contains(hit));
        })
      };
    })()`);
    check('820×560 窄窗下 9 张主卡完整可读不挤压时间轴，英文 / 中文弹层选项均在视口内可点',
      narrowEn.open && narrowEn.innerWidth === 820 && narrowEn.innerHeight === 560 &&
      narrowEn.count === 9 && narrowEn.cardsInside && narrowEn.panelFits &&
      narrowEn.timelineH >= 150 && narrowEn.pageOverflow <= 1 &&
      narrowEn.labels.join() === 'Basic Attack,Enhanced Basic Attack,Heavy Slash · Endless Night' &&
      narrowEn.items.every(i => i.w === 96 && i.iconW === 40 && i.inMenu && i.hit) && narrowEn.menuInside && narrowEn.menuAbove &&
      narrowZh.open && narrowZh.lang === 'zh' &&
      narrowZh.labels.join() === '普攻,强化普攻,重斩·终夜' && narrowZh.allInside,
      JSON.stringify({ narrowEn, narrowZh }));
    await branchShot('zani-normal-zh-820');
    // 避免窗口还原后鼠标恰好停在下一组角色的技能分支上。
    await moveMouse(8, 8);
    await win.webContents.executeJavaScript('SkillsBranches.close(); true');
  } catch (err) {
    check('技能分支测试段无未捕获异常', false, err && err.stack ? err.stack : String(err));
  } finally {
    try { await win.webContents.executeJavaScript('window.__branchHoverSnapshot?.(true); if (typeof SkillsBranches !== "undefined") SkillsBranches.close(); true'); } catch (err) { /* 清理 */ }
    if (dbgReady) { try { win.webContents.debugger.detach(); } catch (err) { /* 已分离 */ } }
    try {
      await win.webContents.executeJavaScript(`(async () => {
        const raf = () => new Promise(r => requestAnimationFrame(() => r()));
        try {
          if (I18n.getLang() !== 'zh') AppLanguage.setLang('zh');
          Theme.apply(${JSON.stringify(origThemeForBranch)});
          App.applyTeam(['camellya', 'sanhua', 'shorekeeper']);
          await raf(); await raf();
        } catch (err) { /* 恢复默认 */ }
        return true;
      })()`);
    } catch (err) { /* 清理 */ }
    try { win.setContentSize(1180, 760); } catch (err) { /* 清理 */ }
    await sleep(320);
    try { await win.webContents.executeJavaScript('window.__c2Reset(); true'); } catch (err) { /* 清理 */ }
    await sleep(120);
  }

  const modes = await win.webContents.executeJavaScript(`(async () => {
    const team = ['xin', 'luosela', 'buling'];
    localStorage.setItem('wuthering_axis_teams_v1', JSON.stringify({
      teams: ['mode-a', 'mode-b'].map(id => ({id, members: team, name: id}))
    }));
    AppTeams.switchTeam('mode-a');
    Timeline.load({ startupSteps: [], loopSteps: team.map(charId => ({
      type: 'skill', charId, action: 'normal', duration: 1.2
    })) }, { active: 'loop' });
    AppSkillsPanel.selectCharacter('xin');
    const before = window.__c2Snapshot();
    const button = id => document.querySelector('#skills-panel .character-modes [data-mode="' + id + '"]');
    const effects = () => StepWarnings.analyzeCurrent(team).snapshots.map(s => s.effect?.name || '-').join();
    const start = effects();
    const first = button('concert').getAttribute('aria-pressed');
    button('electro').click();
    const middle = effects();
    const tip = document.querySelector('.lane-step[data-index="0"]').dataset.tip;
    AppSkillsPanel.selectCharacter('luosela');
    button('echo').click();
    const last = effects();
    const unchanged = before === window.__c2Snapshot();
    await new Promise(resolve => setTimeout(resolve, 450));
    const draft = Storage.getDraft();
    const saved = TeamAxis.snapshot(draft);
    const file = AxisFile.create({ ...saved, team, name: 'modes' });
    const decoded = Share.decodeAxis(Share.encodeAxis(file));
    AppSkillsPanel.selectCharacter('buling');
    const absent = !document.querySelector('#skills-panel .character-modes');
    AppTeams.switchTeam('mode-b');
    const other = App.getCharacterModes();
    AppTeams.switchTeam('mode-a');
    const restored = effects();
    AppSkillsPanel.selectCharacter('xin');
    return { other, restored, start, first, middle, last, tip, unchanged, absent,
      saved: [draft, saved, file, decoded].map(axis => axis?.settings?.characterModes) };
  })()`);
  check('同奏和霜渐是两位角色各自的默认模态', modes.first === 'true' && modes.start === '-,霜渐,电磁', JSON.stringify(modes));
  check('原位切换电磁刷新分轨提示和模拟缓存', modes.middle === '电磁,霜渐,电磁' && modes.tip?.includes('电磁'), JSON.stringify(modes));
  check('声骸只移除洛瑟菈的霜渐，双段步骤不变', modes.last === '电磁,-,电磁' && modes.unchanged, JSON.stringify(modes));
  check('草稿、队伍快照、轴文件和分享均保留独立模态', modes.saved.every(m => m?.xin === 'electro' && m?.luosela === 'echo'), JSON.stringify(modes));
  check('普通角色不显示开关，相同编成的两队独立恢复模态和提示', modes.absent &&
    modes.other.xin === 'concert' && modes.other.luosela === 'glacio' && modes.restored === modes.last, JSON.stringify(modes));
  const clearMode = await win.webContents.executeJavaScript(`(() => {
    const card = document.querySelector('#skills-panel .skill-card[data-c2-action="resonance"]');
    card.focus();
    card.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true }));
    const menu = document.getElementById('skill-branch-menu').getBoundingClientRect();
    const modes = document.querySelector('.character-modes').getBoundingClientRect();
    return SkillsBranches.isOpen() && (menu.bottom <= modes.top || menu.left >= modes.right);
  })()`);
  check('心的共鸣技能分支避让模态开关', clearMode);
  await branchShot('xin-mode');
  await win.webContents.executeJavaScript("AppSkillsPanel.selectCharacter('luosela'); true");
  await branchShot('luosela-mode');

  const tuneModes = await win.webContents.executeJavaScript(`(async () => {
    const team = ['aemeath', 'denia', 'lynas'];
    App.applyTeam(team);
    Timeline.load({ startupSteps: [], loopSteps: team.map(charId => ({
      type: 'skill', charId, action: 'normal', duration: 1.2
    })) }, { active: 'loop' });
    const before = window.__c2Snapshot();
    const select = id => AppSkillsPanel.selectCharacter(id);
    const button = (id, mode) => document.querySelector('[data-mode-char="' + id + '"] [data-mode="' + mode + '"]');
    const summary = () => {
      const sim = StepWarnings.analyzeCurrent(team);
      return [sim.warnings.some(w => w.type === 'resonance'),
        sim.snapshots.map(s => s.effect?.next || 0).join(), !!document.querySelector('#chain-status .mech-note.danger')];
    };
    select('aemeath');
    const initial = summary();
    button('aemeath', 'fusion').click();
    const mixed = summary();
    select('lynas');
    button('lynas', 'jixie').click();
    const single = summary();
    select('denia');
    button('denia', 'fusion').click();
    const both = summary();
    const file = AppAxisIO.currentAxisData();
    const share = Share.decodeAxis(Share.encodeAxis(file));
    const unchanged = before === window.__c2Snapshot();
    select('aemeath');
    return { initial, mixed, single, both, unchanged, saved: share.settings.characterModes,
      active: button('aemeath', 'fusion').getAttribute('aria-pressed') };
  })()`);
  check('爱弥斯和达妮娅各自切换聚爆，琳奈切换集谐，互斥提示与机制面板同步',
    JSON.stringify([tuneModes.initial, tuneModes.mixed, tuneModes.single, tuneModes.both]) ===
      JSON.stringify([[true, '0,0,0', true], [true, '1,0,0', true], [false, '1,0,0', false], [false, '1,2,0', false]]),
    JSON.stringify(tuneModes));
  check('相同的聚爆按钮独立选中且分享往返不改变步骤', tuneModes.active === 'true' && tuneModes.unchanged &&
    tuneModes.saved.aemeath === 'fusion' && tuneModes.saved.denia === 'fusion' && tuneModes.saved.lynas === 'jixie',
    JSON.stringify(tuneModes));
  await branchShot('aemeath-mode');
  const annaMode = await win.webContents.executeJavaScript(`(async () => {
    App.applyTeam(['lynas', 'anna', 'aemeath']);
    AppSkillsPanel.selectCharacter('anna');
    const hasAnna = () => [...document.querySelectorAll('#chain-status .mech-card')]
      .some(card => card.querySelector('b')?.textContent === '恒谐' && card.textContent.includes('安娜'));
    const initial = hasAnna();
    document.querySelector('[data-editor-layout="classic"]').click();
    await new Promise(resolve => setTimeout(resolve, 180));
    document.querySelector('[data-mode-char="anna"] [data-mode="zhenxie"]').click();
    const focus = document.activeElement.closest('[data-mode-char]')?.dataset.modeChar;
    const current = App.getCharacterModes();
    const removed = !hasAnna();
    document.querySelector('[data-editor-layout="studio"]').click();
    await new Promise(resolve => setTimeout(resolve, 180));
    return { initial, focus, current, removed };
  })()`);
  check('安娜独立切换恒谐和震谐，经典布局同名按钮不会把焦点交给队友',
    annaMode.initial && annaMode.removed && annaMode.focus === 'anna' && annaMode.current.anna === 'zhenxie' &&
    annaMode.current.lynas === 'jixie' && annaMode.current.aemeath === 'fusion', JSON.stringify(annaMode));

  await resizeNarrow(win);
  const narrowModes = await win.webContents.executeJavaScript(`(async () => {
    AppLanguage.setLang('en');
    const results = [];
    for (const team of [['aemeath', 'denia', 'lynas'], ['anna', 'xin', 'luosela']]) {
      App.applyTeam(team);
      for (const id of team) {
        AppSkillsPanel.selectCharacter(id);
        await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
        const buttons = document.querySelectorAll('#skills-panel [data-mode-char="' + id + '"] button');
        results.push({ id, labels: [...buttons].map(b => b.textContent), fits: [...buttons].every(b => {
          const r = b.getBoundingClientRect();
          return r.left >= 0 && r.right <= innerWidth && r.bottom <= innerHeight &&
            b.scrollWidth <= b.clientWidth + 1 && document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2) === b;
        }) });
      }
    }
    AppLanguage.setLang('zh');
    return results;
  })()`);
  check('820×560 英文界面六名角色的模态按钮均完整可点',
    narrowModes.every(r => r.fits && r.labels.length === 2 && r.labels.every(s => /[A-Za-z]/.test(s))),
    JSON.stringify(narrowModes));

  check('运行期间无未处理的页面错误', pageErrors.length === 0, pageErrors.join(' | '));

  console.log('\n' + '-'.repeat(56));
  console.log(`分轨、技能栏与单步编辑集成测试: ${pass + fail} 项 · 通过 ${pass} · 失败 ${fail}`);
  console.log('临时目录: ' + TMP);
  console.log('-'.repeat(56));
  app.exit(fail ? 1 : 0);
}

const watchdog = setTimeout(() => {
  console.error('\n✗ 测试超时（120s）');
  app.exit(1);
}, 120000);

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
