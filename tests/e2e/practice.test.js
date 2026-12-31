'use strict';

const { app, BrowserWindow, ipcMain } = require('electron');
const path = require('node:path');
const fs = require('node:fs');
const os = require('node:os');
const root = path.resolve(__dirname, '../..');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'wwaxis-practice-'));
app.commandLine.appendSwitch('force-device-scale-factor', '1');
app.setPath('userData', tmp);
process.env.WW_AXIS_DATA_DIR = path.join(tmp, 'data');
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
let pass = 0, fail = 0;
function check(name, ok, detail) {
  if (ok) { pass++; console.log('  ✓ ' + name); }
  else { fail++; console.error('  ✗ ' + name, detail || ''); }
}
async function until(fn, message, timeoutMs = 8000) {
  const start = Date.now();
  do {
    if (await fn()) return;
    await delay(40);
  } while (Date.now() - start < timeoutMs);
  throw new Error(message);
}

const team = ['camellya', 'sanhua', 'shorekeeper'];
const skill = (charId, action, duration) => ({ type: 'skill', charId, action, duration });
const swap = to => ({ type: 'switch', to, duration: 0.5 });
const sample = {
  team, loop: true, loopCount: 2, variables: { ready: 0 },
  conditions: [{ name: 'ok', var: 'ready', op: 'eq', value: 1 }],
  startupSteps: [skill(team[2], 'normal', 0.2), skill(team[2], 'resonance', 1.6),
    skill(team[2], 'echo', 0.1), skill(team[2], 'ultimate', 2.8)],
  loopSteps: [swap(team[2]), skill(team[2], 'resonance', 1.6), skill(team[2], 'ultimate', 2.8),
    swap(team[1]), skill(team[1], 'resonance', 1.6), skill(team[1], 'ultimate', 2.8),
    swap(team[0]), skill(team[0], 'resonance', 1.6), skill(team[0], 'echo', 0.1), skill(team[0], 'ultimate', 2.8)]
};
const mapping = { switch: ['Digit1', 'KeyV', 'Digit3'] };
const hotkeys = { play: 'Ctrl+F6', lock: 'Ctrl+F8', peek: 'F9' };

async function main() {
  const { createAppServer } = require('../../server/server.js');
  const backend = await createAppServer({ port: 0 });
  const Settings = require('../../desktop/settings.js');
  const Windows = require('../../desktop/window-manager.js');
  const { AxisRuntime } = require('../../desktop/axis-runtime.js');
  Settings.init();
  Settings.patch({ keymap: mapping });
  Windows.init(backend.port);
  const rt = new AxisRuntime({ mode: 'input', countdownMs: 0, keymap: mapping, bufferMs: 0 });
  const progress = [];
  const send = (channel, data) => Windows.getOverlayWindow()?.webContents.send(channel, data);
  rt.on('state', state => send('axis:state', state));
  rt.on('progress', event => { progress.push(event); send('axis:progress', event); });
  rt.on('warning', event => send('axis:warning', event));
  ipcMain.handle('overlay:init', () => ({
    axis: Windows.getCurrentAxis(), settings: Settings.get(), editing: Windows.getStatus().editing
  }));
  ipcMain.handle('overlay:list-axes', () => ({ ok: true, files: [] }));
  ipcMain.handle('overlay:set-editing', (_, v) => Windows.setEditing(v));
  ipcMain.handle('overlay:set-interactive', (_, v) => Windows.setInteractive(v));
  ipcMain.handle('overlay:save-settings', (_, patch) => Settings.patch({ overlay: patch }).overlay);
  ipcMain.handle('hotkey:get', (_, action = 'play') => ({
    ok: true, action, hotkey: hotkeys[action], label: hotkeys[action], active: hotkeys[action]
  }));
  ipcMain.handle('runtime:status', () => rt.snapshot());
  ipcMain.handle('runtime:control', (_, action) => {
    if (['pause', 'resume', 'start', 'stop'].includes(action)) rt[action]();
    return rt.snapshot();
  });
  let updates = 0;
  ipcMain.handle('practice-show', (_, axis) => {
    Windows.showOverlay(axis);
    rt.load(Windows.getCurrentAxis());
    return true;
  });
  ipcMain.handle('practice-update', (_, axis) => {
    updates++;
    Windows.updateAxis(axis);
    rt.load(Windows.getCurrentAxis());
  });
  const preload = path.join(tmp, 'practice-preload.js');
  fs.writeFileSync(preload, `
    const { ipcRenderer } = require('electron');
    localStorage.setItem('wwaxis-first-run-v1', '1');
    localStorage.setItem('wwaxis_editor_layout', 'studio');
    localStorage.setItem('wuthering_axis_teams_v1', JSON.stringify({
      activeId:'sample', teams:[{id:'sample', name:'椿散守', members:${JSON.stringify(team)}}]
    }));
    localStorage.setItem('wuthering_axis_team_axes_v1', JSON.stringify({sample:${JSON.stringify(sample)}}));
    window.wwDesktop = {
      minimizeWindow() {},
      getKeymap: async () => (${JSON.stringify(mapping)}),
      getOverlayStatus: async () => ({visible:false, editing:false}),
      updateAxis: axis => ipcRenderer.invoke('practice-update', axis),
      showOverlay: axis => ipcRenderer.invoke('practice-show', axis),
      getRecordStatus: async () => ({recording:false}),
      onRecordDone() {},
      packs: { list: async () => ({ok:true,packs:[]}) }
    };
  `);
  const win = new BrowserWindow({
    width: 1180, height: 760, frame: false, useContentSize: true,
    webPreferences: { preload, contextIsolation: false, sandbox: false, backgroundThrottling: false }
  });
  const errors = [];
  win.webContents.on('console-message', event => {
    if ((event.level === 'error' || event.level === 3) && !/frame-ancestors/.test(event.message)) {
      errors.push(event.message);
      console.error(event.message, event.sourceId, event.lineNumber);
    }
  });
  await win.loadFile(path.join(root, 'index.html'));
  const run = source => win.webContents.executeJavaScript(source);
  await until(() => run('document.querySelectorAll(".lane-step").length === 10'), '工作区未就绪');
  const sync = await run(`(() => {
    const members = App.getTeam();
    const row = document.querySelector('#char-list .char-item[data-char-id="camellya"]');
    const button = row.querySelector('.char-toggle');
    const selected = () => row.classList.contains('selected') && button.classList.contains('on') &&
      button.textContent === '✓' && button.title === '移出队伍';
    const before = selected();
    App.applyTeam(members.slice(1));
    const removed = !row.classList.contains('selected') && !button.classList.contains('on') &&
      button.textContent === '＋' && button.title === '加入队伍';
    App.applyTeam(members);
    return before && removed && selected() && row.isConnected && button.isConnected;
  })()`);
  check('切队同步选中状态与按钮文案，原角色节点保持挂载', sync);
  await run(`(() => {
    window.q = selector => document.querySelector(selector);
    window.click = selector => q(selector).click();
    window.testStart = () => click('#practice-start');
    window.testExit = () => click('#practice-stop');
    window.stopped = () => q('#practice-strip').hidden && !q('#timeline-container').inert &&
      !q('.pr-meter div') && !q('.pr-chip');
    window.snap = () => JSON.stringify([Timeline.getActive(), Timeline.cursorIndex(), Timeline.getSelection(),
      Timeline.canUndo(), Timeline.canRedo(), App.getTeam(), Timeline.getAllSteps(), App.getAxisMeta()]);
    window.writes = 0;
    const save = Storage.saveDraft;
    Storage.saveDraft = data => { window.writes++; return save(data); };
    AppStepPanel.setSelectedIndex(7);
    AppStepPanel.renderStepPanel();
  })()`);
  await delay(450);
  const shots = process.env.PRACTICE_SCREENSHOT_DIR;
  for (const [width, height] of [[1180, 760], [820, 560]]) {
    win.setContentSize(width, height);
    await delay(250);
    const startOk = await run(`(() => {
      const r = q('#practice-start').getBoundingClientRect();
      window.writes = 0;
      window.original = snap();
      return { room: q('.studio-history').getBoundingClientRect().left - q('#team-bar-name').getBoundingClientRect().right,
        ok: r.width > 0 && q('#practice-start').contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2)) };
    })()`);
    check(width + ' 预览入口可点，保留顶栏拖动区域', startOk.ok && startOk.room > 40, startOk);
    await run('testStart()');
    if (await run('q("#practice-strip").hidden')) throw new Error(await run('q("#status-toast").textContent + " / " + document.querySelector(".modal-overlay.on")?.id'));
    await until(() => run('q("#practice-strip").dataset.index === "1"'), '计时未推进到第二步');
    await run('document.body.dispatchEvent(new KeyboardEvent("keydown",{key:" ",code:"Space",bubbles:true,cancelable:true}))');
    await delay(130);
    const paused = await run(`(() => {
      const items = [...document.querySelectorAll('.pr-next kbd')].map(k => k.textContent);
      const visible = ['#practice-stop','#practice-toggle','.pr-now','.pr-next','.pr-info'].every(sel => {
        const r = q(sel).getBoundingClientRect();
        return r.width && r.x >= 0 && r.right <= innerWidth && r.bottom <= innerHeight;
      });
      return { items, visible, text: q('.pr-status').textContent, index: q('.lane-column.current')?.dataset.index,
        key: q('.pr-now kbd')?.textContent, cursor: Timeline.cursorIndex() };
    })()`);
    check(width + ' 暂停显示守岸人 E 及后三键，保留第 8 步编辑指针',
      paused.visible && paused.items.join() === 'R,V,E' && paused.key === 'E' &&
      paused.index === '1' && paused.text.includes('已暂停') && paused.cursor === 7, paused);
    if (shots) {
      fs.mkdirSync(shots, { recursive: true });
      fs.writeFileSync(path.join(shots, 'f1-practice-' + width + '.png'), (await win.webContents.capturePage()).toPNG());
    }
    const safe = await run(`(() => {
      for (const key of ['Delete','Backspace','z']) document.body.dispatchEvent(new KeyboardEvent('keydown',
        {key,ctrlKey:key==='z',cancelable:true,bubbles:true}));
      click('[data-mode="keys"]');
      const hit = q('.keys-step.current')?.dataset.index;
      click('[data-mode="lanes"]');
      click('#practice-toggle');
      const playing = q('.pr-status').textContent.includes('预览中');
      testExit();
      return hit === '1' && playing && stopped() && !writes && original === snap() &&
        q('.lane-column.current')?.dataset.index === '7';
    })()`);
    check(width + ' 暂停、换视图、继续和退出不改选区/历史/草稿', safe);
  }
  win.setContentSize(1180, 760);
  await delay(200);
  const long = await run(`(async () => {
    const items = Array.from({length:200}, (_,i) => ({type:'skill',charId:'camellya',action:'normal',duration:1,id:'s'+i}));
    Timeline.load({startupSteps:[],loopSteps:items});
    AppStepPanel.setSelectedIndex(185);
    AppStepPanel.renderStepPanel();
    const box = q('#timeline-container');
    Timeline.toggleSelection('loop', 5);
    Timeline.toggleSelection('loop', 185);
    await new Promise(r => setTimeout(r,400));
    box.scrollLeft = box.scrollWidth;
    const x = box.scrollLeft, before = snap();
    window.writes = 0;
    testStart();
    const followed = box.scrollLeft < x;
    document.body.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true,cancelable:true}));
    await new Promise(r => setTimeout(r,370));
    return {x, after:box.scrollLeft, same:snap()===before, followed, stopped:stopped(), writes};
  })()`);
  check('200 步滚动跟随且 Esc 还原原位置、多选和编辑历史', long.x > 0 && long.followed &&
    long.same && long.stopped && !long.writes && Math.abs(long.x - long.after) < 2, long);
  const cycle = count => run(`(() => {
    const original = snap();
    const nodes = document.querySelectorAll('*').length;
    for (let i = 0; i < ${count}; i++) {
      testStart();
      if (q('#practice-strip').hidden) return false;
      click('#practice-toggle');
      testExit();
      if (!stopped()) return false;
    }
    return original === snap() && !writes && nodes === document.querySelectorAll('*').length;
  })()`);
  // 单独采样预览退出后的渲染堆。全量性能门槛仍由 tests/perf 统一检查。
  if (process.env.PRACTICE_MEMORY) {
    const client = win.webContents.debugger;
    client.attach('1.3');
    try {
      for (const count of [3, 20, 20]) {
        if (!await cycle(count)) throw new Error('反复预览后页面状态改变');
        await delay(350);
        await client.sendCommand('HeapProfiler.collectGarbage');
        const heap = await client.sendCommand('Runtime.getHeapUsage');
        const dom = await client.sendCommand('Memory.getDOMCounters');
        console.log('预览退出采样', count, '次', Math.round(heap.usedSize / 1024), 'KiB', dom);
      }
    } finally { client.detach(); }
  }
  check('200 步长轴反复预览退出后 DOM 数量稳定且不写草稿', await cycle(8));
  const lifecycle = await run(`(async () => {
    const results = [];
    const load = () => Timeline.load({startupSteps:[{type:'note',text:'仅启动',duration:0.1}],
      loopSteps:[{type:'skill',charId:'camellya',action:'resonance',duration:5}]},{active:'startup'});
    load(); testStart();
    const solo = q('.pr-status').textContent.includes('启动轴') && !q('.pr-next kbd');
    await new Promise(r => setTimeout(r,300));
    results.push(solo && stopped());
    Timeline.setActive('loop');
    testStart(); Timeline.setActive('startup'); results.push(stopped());
    testStart(); load(); results.push(stopped());
    testStart(); App.applyTeam(['sanhua','camellya','shorekeeper']); results.push(stopped());
    testStart(); AppShell.showPage('home'); results.push(stopped());
    AppShell.showPage('editor');
    Timeline.load({startupSteps:[],loopSteps:[]}); testStart(); results.push(stopped());
    Timeline.load({loopSteps:[{type:'note',condition:'ok'}]}); testStart(); results.push(stopped());
    return results;
  })()`);
  ['启动轴自然结束不串段','切段','导入替换','切队','离页','空段','无可执行步骤'].forEach((name,i) =>
    check(name + '后无残留预览', lifecycle[i]));
  await require('./practice-overlay.js')({ run, check, rt, Windows, progress, until, delay, send, team,
    mapping, hotkeys, updates: () => updates });

  // Exercise the real settings renderer against a monitor snapshot, not a permission probe.
  const permissionShots = process.env.B1_PERMISSION_EVIDENCE === '1'
    ? path.join(root, 'docs', '1.1.0', 'permissions-batch1', 'B1-evidence') : '';
  await run("AppShell.showPage('settings')");
  for (const [name, width, height, background, language] of [
    ['light', 1180, 760, '#f2f5fb', 'zh'],
    ['dark', 820, 560, '#141923', 'en'],
    ['custom', 820, 560, '#392538', 'en']
  ]) {
    win.setContentSize(width, height);
    await delay(260);
    const result = await run(`
      (() => {
        Theme.save({ preset: 'custom', bg: ${JSON.stringify(background)}, accent: '#7657d6' });
        I18n.setLang(${JSON.stringify(language)});
        const snap = { requested: true, gameCompatibility: true, compatibility: 'needsElevation',
          available: true, gamepad: { source: 'mixed', active: true } };
        AppSettings.renderInputFollowStatus(snap);
        const hint = document.getElementById('set-input-follow-status');
        const input = document.getElementById('set-input-follow');
        hint.scrollIntoView({ block: 'center', behavior: 'instant' });
        input.focus({ preventScroll: true });
        const h = hint.getBoundingClientRect(), i = input.getBoundingClientRect();
        return { text: hint.textContent, focus: document.activeElement === input, visible: h.width > 0 &&
          h.left >= 0 && h.right <= innerWidth && h.top >= i.bottom && h.bottom <= innerHeight &&
          hint.scrollWidth <= hint.clientWidth && hint.scrollHeight <= hint.clientHeight };
      })()
    `);
    check('兼容提示设置界面 ' + name + ' ' + width + '×' + height + ' 完整可读，开关保留键盘焦点',
      result.visible && result.focus && (language === 'en' ? /did not start.*still available/.test(result.text) :
        /未启动.*手柄仍可用/.test(result.text)), result);
    if (permissionShots) {
      // The compositor may still hold the previous theme's frame after DOM measurement.
      await delay(200);
      fs.mkdirSync(permissionShots, { recursive: true });
      fs.writeFileSync(path.join(permissionShots, 'settings-' + name + '-' + width + '.png'),
        (await win.webContents.capturePage()).toPNG());
    }
  }
  await run("AppShell.showPage('editor')");
  await until(() => run("!document.getElementById('set-input-follow-status').textContent"), '离开设置未清除提示');
  check('离开设置清除上次兼容提示', true);
  check('编辑器无脚本异常', !errors.length, errors);
  rt.dispose();
  Windows.closeOverlay();
  win.destroy();
  console.log('跟练预览与悬浮窗集成测试: ' + (pass + fail) + ' 项 · 通过 ' + pass + ' · 失败 ' + fail);
  app.exit(fail ? 1 : 0);
}

app.whenReady().then(main).catch(err => { console.error(err); app.exit(1); });
