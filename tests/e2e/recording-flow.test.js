/* ============================================================
 * Electron 集成测试 · 悬浮窗操作录制准备 / 倒计时 / 正式录制全流程
 *
 * 使用真实 BrowserWindow + 真实 registerAllIpc（主窗口真实页面与
 * 透明悬浮窗），输入监听使用可注入的只读桩，仅验证事件链路与
 * 窗口/UI 生命周期；不注入游戏、不读取游戏内存。
 *
 * 环境变量:
 *   RECORDING_FIX_SHOT_DIR  截图输出目录（可选）
 *   RECORDING_FIX_OUT_DIR   证据 JSON 输出目录（可选）
 * ============================================================ */

'use strict';

const electronModule = require('electron');
if (typeof electronModule === 'string' || !electronModule.app) {
  console.error('这个测试必须在 Electron 主进程里运行。');
  process.exit(1);
}
const { app, screen } = electronModule;
// Let the promise rejection handler report failures after teardown closes the last window.
app.on('window-all-closed', () => {});
const fs = require('fs');
const os = require('os');
const path = require('path');
const { once } = require('events');

const ROOT = path.resolve(__dirname, '..', '..');
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'wwaxis-rec-'));
const SHOT_DIR = process.env.RECORDING_FIX_SHOT_DIR ? path.resolve(process.env.RECORDING_FIX_SHOT_DIR) : '';
const OUT_DIR = process.env.RECORDING_FIX_OUT_DIR ? path.resolve(process.env.RECORDING_FIX_OUT_DIR) : '';
app.setPath('userData', path.join(TMP, 'userData'));
process.env.WW_AXIS_DATA_DIR = path.join(TMP, 'data');

// 测试用光标坐标（模拟系统光标位置）；真实 BrowserWindow 的 isDestroyed()/getBounds() 仍由 Electron 提供。
let testCursorPoint = { x: 1, y: 1 };

let pass = 0;
let fail = 0;
function check(name, cond, detail) {
  if (cond) {
    pass += 1;
    console.log('  ✓ ' + name);
  } else {
    fail += 1;
    console.log('  ✗ ' + name + (detail ? ' → ' + detail : ''));
  }
}
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

async function waitFor(fn, name, timeout = 6000) {
  const end = Date.now() + timeout;
  let last = null;
  while (Date.now() < end) {
    try {
      last = await fn();
      if (last) return last;
    } catch (err) { last = err.message; }
    await sleep(40);
  }
  throw new Error('等待超时: ' + name + (last ? ' (' + JSON.stringify(last) + ')' : ''));
}

async function run() {
  const Windows = require('../../desktop/window-manager');
  const Settings = require('../../desktop/settings');
  const Recorder = require('../../desktop/recorder');
  const InputMonitor = require('../../desktop/input-monitor');
  const RecordIpc = require('../../desktop/ipc/record-ipc');
  const { createGamepadService } = require('../../desktop/gamepad/service');
  const { createRuntimeController } = require('../../desktop/runtime-controller');
  const registerAll = require('../../desktop/ipc/register-all');

  const backend = await require('../../server/server').createAppServer({ port: 0 });
  let hookCb = null;
  let hookRunning = false;
  let hookStartCalls = 0;
  let hookAvailable = true;
  let focused = false;
  let polls = 0;
  const pressed = new Set();
  const gameReader = {
    focused: () => focused,
    down: vk => { polls++; return pressed.has(vk); }
  };
  let hookStartOk = true;
  InputMonitor.available = () => hookAvailable;
  InputMonitor.prepareStart = () => hookAvailable;
  InputMonitor.status = () => ({ running: hookRunning, available: hookAvailable, backend: 'uiohook-napi' });
  InputMonitor.start = cb => {
    hookStartCalls += 1;
    if (!hookStartOk) return false;
    hookCb = cb;
    hookRunning = true;
    return true;
  };
  InputMonitor.stop = () => { hookRunning = false; hookCb = null; };

  const fakeSdl = {
    init: () => true, quit() {}, poll() {}, listIds: () => [],
    describeId: () => ({ type: 0, name: 'none' }), open: id => id, close() {},
    isConnected: () => false, readButton: () => false, readAxis: () => 0
  };
  const service = createGamepadService({ loadNative: () => ({ ok: true, sdl: fakeSdl }) });

  Settings.init();
  // Exercise ordinary hooks first, then opt in to game compatibility explicitly.
  Settings.patch({ record: { gameInput: false } });
  Windows.init(backend.port);
  const sendToOverlay = (channel, payload) => {
    const win = Windows.getOverlayWindow();
    if (!win || win.isDestroyed() || win.webContents.isLoading()) return;
    win.webContents.send(channel, payload);
  };
  const controller = createRuntimeController({ Settings, Windows, service, sendToOverlay });
  controller.initRuntime();
  const dataGuard = require('../../desktop/update-data').createDataGuard({
    userDataDir: app.getPath('userData'), storeDir: backend.storeDir, appVersion: app.getVersion(),
    port: backend.port, originalPort: backend.port
  });
  const { createCaptureBroker } = require('../../desktop/game-input-broker');
  const captureBroker = createCaptureBroker({
    permission: { inspect: () => ({ status: 'compatible', targetId: 'test' }) }
  });
  registerAll({
    captureBroker,
    app, backend, controller, sendToOverlay, dataGuard,
    recordOptions: { getCursorPoint: () => testCursorPoint, gameReader }
  });

  const mainWin = Windows.createMainWindow();
  const mainJs = code => mainWin.webContents.executeJavaScript(code);
  const snap = () => RecordIpc.getSnapshot();
  const captureWithRetry = async win => {
    let lastErr = null;
    for (let i = 0; i < 6; i += 1) {
      try {
        return await win.webContents.capturePage();
      } catch (err) {
        lastErr = err;
        await sleep(300);
      }
    }
    throw lastErr;
  };
  const mainShot = async name => {
    if (!SHOT_DIR) return;
    fs.mkdirSync(SHOT_DIR, { recursive: true });
    const img = await captureWithRetry(mainWin);
    fs.writeFileSync(path.join(SHOT_DIR, name), img.toPNG());
  };
  const overlayShot = async name => {
    if (!SHOT_DIR) return;
    const win = Windows.getOverlayWindow();
    if (!win) return;
    fs.mkdirSync(SHOT_DIR, { recursive: true });
    const img = await captureWithRetry(win);
    fs.writeFileSync(path.join(SHOT_DIR, name), img.toPNG());
  };
  const overlayReady = async () => {
    const win = Windows.getOverlayWindow();
    if (!win) return null;
    if (win.webContents.isLoading()) await once(win.webContents, 'did-finish-load');
    return win;
  };
  const overlayJs = code => Windows.getOverlayWindow().webContents.executeJavaScript(code);
  const waitPhase = (phase, timeout = 6000) =>
    waitFor(() => (snap() && snap().phase === phase ? snap() : null), 'phase=' + phase, timeout);
  const mainLabel = () => mainJs("document.getElementById('ae-record').textContent.trim()");
  const overlayElementPoint = async selector => {
    const rect = await overlayJs(`(() => {
      const el = document.querySelector(${JSON.stringify(selector)});
      const r = el.getBoundingClientRect();
      return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
    })()`);
    const b = Windows.getOverlayWindow().getBounds();
    return { x: b.x + rect.x, y: b.y + rect.y };
  };
  const moveCursorToOverlayElement = async selector => {
    testCursorPoint = await overlayElementPoint(selector);
    await sleep(50);
    return testCursorPoint;
  };
  const moveCursorOffOverlay = async () => {
    const b = Windows.getOverlayWindow().getBounds();
    testCursorPoint = { x: Math.max(1, b.x - 40), y: Math.max(1, b.y - 40) };
    await sleep(50);
    return testCursorPoint;
  };
  let mouseRegression = null;

  try {
    await once(mainWin.webContents, 'did-finish-load');
    await waitFor(() => mainJs("typeof App !== 'undefined' && !!document.querySelector('.char-item')"), '主窗口载入', 15000);
    await sleep(500);
    const hasFirstRun = await mainJs("!!document.getElementById('firstrun-start')");
    if (hasFirstRun) {
      await mainJs("document.getElementById('firstrun-start').click(); true");
      await sleep(400);
    }
    await mainJs(`(() => {
      window.__rfStates = [];
      if (wwDesktop.onRecordState) wwDesktop.onRecordState(s => window.__rfStates.push({
        phase: s.phase, sessionId: s.sessionId, countdown: s.countdown || 0,
        count: s.count || 0, recording: !!s.recording, startSlot: s.startSlot || 0, at: Date.now()
      }));
      App.applyTeam(['yinlin', 'changli', 'jiyan']);
      Timeline.load({
        startupSteps: [{ type: 'skill', charId: 'yinlin', action: 'resonance', duration: 1.2 }],
        loopSteps: [{ type: 'switch', to: 'changli', duration: 0.5 }]
      }, { active: 'loop' });
      AppAxisEditor.open();
      return true;
    })()`);
    await sleep(350);
    const axisBefore = await mainJs("JSON.stringify({s:Timeline.getStartupSteps(),l:Timeline.getLoopSteps()})");

    /* ---------- 1. 主程序录制弹窗 ---------- */
    console.log('\n1. 主程序录制弹窗');
    await mainJs("document.getElementById('ae-record').click(); true");
    await waitFor(() => mainJs("document.getElementById('modal-record').classList.contains('on')"), '打开录制弹窗');
    await sleep(250);
    const dialog = await mainJs(`(() => {
      const modal = document.getElementById('modal-record');
      const box = modal.querySelector('.modal');
      const actions = document.getElementById('record-start').getBoundingClientRect();
      const modes = [...document.querySelectorAll('#record-start-mode [data-slot]')];
      return {
        title: modal.querySelector('h2').textContent.trim(),
        startText: document.getElementById('record-start').textContent.trim(),
        activeSlot: modes.find(b => b.classList.contains('active'))?.dataset.slot,
        modeLabels: modes.map(b => b.textContent.trim()),
        disabled: modes.filter(b => b.disabled).length,
        rect: box.getBoundingClientRect().toJSON(),
        windowW: window.innerWidth,
        windowH: window.innerHeight,
        actionsVisible: actions.width > 0 && actions.height > 0 &&
          actions.bottom <= window.innerHeight && actions.right <= window.innerWidth,
        statusHidden: document.getElementById('record-status').hidden,
        note: modal.querySelector('.record-note').textContent.replace(/\\s+/g, ' ').trim()
      };
    })()`);
    check('录制弹窗标题与主按钮为「打开录制悬浮窗」',
      dialog.title.includes('记录操作') && dialog.startText.includes('打开录制悬浮窗'),
      JSON.stringify(dialog));
    check('默认起始角色为第一个有效号位，4 种起始方式均可选',
      dialog.activeSlot === '1' && dialog.disabled === 0 && dialog.modeLabels.length === 4 &&
      dialog.modeLabels.includes('等待首次切人'), JSON.stringify(dialog));
    check('弹窗明确说明准备/取消不改轴，仅停止生成后替换',
      dialog.note.includes('打开准备窗口或取消不会修改当前轴') &&
      dialog.note.includes('成功停止并生成轴后才会替换当前轴'), dialog.note);
    check('1180×760 下弹窗按钮完整可见',
      dialog.actionsVisible && dialog.rect.width <= dialog.windowW && dialog.rect.height <= dialog.windowH,
      JSON.stringify(dialog));
    await mainShot('01-main-record-dialog.png');

    // 820×560 与深色主题检查
    mainWin.setSize(820, 560);
    await sleep(300);
    const small = await mainJs(`(() => {
      const actions = document.getElementById('record-start').getBoundingClientRect();
      return { w: window.innerWidth, h: window.innerHeight, actionsVisible:
        actions.width > 0 && actions.bottom <= window.innerHeight && actions.right <= window.innerWidth };
    })()`);
    check('820×560 下弹窗仍可访问操作按钮', small.actionsVisible, JSON.stringify(small));
    await mainShot('11-main-record-dialog-820x560.png');
    mainWin.setSize(1180, 760);
    await sleep(250);
    await mainJs("Theme.apply({ preset: 'midnight' }); true");
    await sleep(180);
    const dark = await mainJs(`({
      mode: document.documentElement.getAttribute('data-theme-mode'),
      bg: getComputedStyle(document.querySelector('#modal-record .modal')).backgroundColor,
      visible: document.getElementById('modal-record').classList.contains('on')
    })`);
    check('深色主题下录制弹窗保持可读', dark.mode === 'dark' && dark.visible, JSON.stringify(dark));
    await mainShot('12-main-record-dialog-dark.png');
    await mainJs("Theme.apply({ preset: 'mist' }); true");
    await sleep(150);

    /* ---------- 2. 取消准备不改轴 ---------- */
    console.log('\n2. 准备阶段取消不覆盖原轴');
    await mainJs("document.getElementById('record-start').click(); true");
    await waitFor(() => mainJs("document.getElementById('modal-ui-dialog').classList.contains('on')"), '替换确认弹窗');
    const confirmText = await mainJs("document.getElementById('ui-dialog-message').textContent");
    check('保留替换确认逻辑并说明仅停止成功后替换', confirmText.includes('不会修改当前轴') &&
      confirmText.includes('替换当前轴'), confirmText);
    await mainJs("document.getElementById('ui-dialog-cancel').click(); true");
    await sleep(150);
    check('取消确认不打开录制悬浮窗', Windows.getStatus().visible === false &&
      snap().phase === 'idle');
    await mainJs("document.getElementById('ae-record').click(); true");
    await waitFor(() => mainJs("document.getElementById('modal-record').classList.contains('on')"), '再次打开弹窗');
    await mainJs("document.getElementById('record-start').click(); true");
    await waitFor(() => mainJs("document.getElementById('modal-ui-dialog').classList.contains('on')"), '确认替换');
    await mainJs("document.getElementById('ui-dialog-ok').click(); true");
    await waitPhase('preparing');
    const overlayWin = await overlayReady();
    check('主窗口打开处于 preparing 的悬浮窗', !!overlayWin && Windows.getStatus().visible === true &&
      Windows.getStatus().editing === true && Recorder.status().recording === false);
    await waitFor(() => overlayJs("!!document.getElementById('record-prepare') && !document.getElementById('record-prepare').hidden"), '准备面板渲染');
    await sleep(200);
    check('准备阶段不启动 Recorder 与输入监听',
      Recorder.status().recording === false && hookStartCalls === 0 && hookRunning === false);
    const runtime = controller.getRuntime();
    const followAxis = {
      team: ['yinlin'],
      loopSteps: ['resonance', 'echo'].map(action => ({
        type: 'skill', charId: 'yinlin', action, duration: 1
      }))
    };
    Windows.updateAxis(followAxis);
    overlayWin.webContents.send('overlay:hotkey', { action: 'toggle-peek' });
    overlayWin.webContents.send('overlay:hotkey', { action: 'toggle-lock' });
    overlayWin.webContents.send('overlay:hotkey', { action: 'toggle-play' });
    const prepPeek = await overlayJs("document.getElementById('overlay-root').classList.contains('peek')");
    await sleep(100);
    check('录制准备时跟练快捷键不隐藏、不锁定悬浮窗，也不播放',
      !prepPeek && Windows.getStatus().editing && runtime.state === 'idle');
    // 若回归触发，恢复测试前状态以便继续收集后续断言。
    runtime.stop();
    Windows.setEditing(true);
    check('主窗口按钮显示「录制准备中」，弹窗已关闭',
      (await mainLabel()) === '录制准备中' &&
      !(await mainJs("document.getElementById('modal-record').classList.contains('on')")));
    const prepUi = await overlayJs(`(() => {
      const panel = document.getElementById('record-prepare');
      const start = document.getElementById('record-prep-start').getBoundingClientRect();
      const cancel = document.getElementById('record-prep-cancel').getBoundingClientRect();
      const cards = [...document.querySelectorAll('#record-prep-team .record-team-card')];
      const root = document.getElementById('overlay-root');
      return {
        title: document.getElementById('record-prep-title').textContent,
        chip: document.getElementById('phase-chip').textContent,
        hint: document.getElementById('record-prep-hint').textContent,
        device: document.getElementById('record-prep-device').textContent,
        role: document.getElementById('record-prep-role').textContent,
        cards: cards.length,
        active: cards.findIndex(c => c.classList.contains('active')) + 1,
        disabled: cards.filter(c => c.disabled).length,
        startDisabled: document.getElementById('record-prep-start').disabled,
        startVisible: start.width > 0 && start.height > 0 && start.bottom <= window.innerHeight,
        cancelVisible: cancel.width > 0 && cancel.height > 0 && cancel.bottom <= window.innerHeight,
        overflow: document.documentElement.scrollWidth > window.innerWidth + 1,
        editing: root.classList.contains('editing'),
        preparing: root.classList.contains('preparing'),
        recordingClass: root.classList.contains('recording'),
        trackHidden: getComputedStyle(document.getElementById('viewport')).display === 'none',
        scaleVisible: !document.getElementById('record-scale-ctl').hidden,
        scale: document.getElementById('record-scale-value').textContent
      };
    })()`);
    check('准备面板显示录制准备/队伍/起始角色/输入设备',
      prepUi.title === '录制准备' && prepUi.chip === '录制准备' &&
      prepUi.cards === 3 && prepUi.active === 1 && prepUi.disabled === 0 &&
      prepUi.role.includes('1 号位') && prepUi.device.includes('键鼠'), JSON.stringify(prepUi));
    check('准备面板可操作且提供开始/取消/比例控件',
      prepUi.startVisible && prepUi.cancelVisible && !prepUi.startDisabled &&
      prepUi.scaleVisible && prepUi.scale === '100%' && prepUi.editing &&
      prepUi.preparing && !prepUi.recordingClass && prepUi.trackHidden &&
      !prepUi.overflow && prepUi.hint.includes('点击开始录制'), JSON.stringify(prepUi));
    await overlayShot('02-overlay-preparing.png');

    const defaultBounds = overlayWin.getBounds();
    const workArea = screen.getDisplayNearestPoint({ x: defaultBounds.x, y: defaultBounds.y }).workArea;
    check('首次打开默认位于水平居中、靠近屏幕上方的可调整位置',
      Math.abs(defaultBounds.x - Math.round(workArea.x + (workArea.width - defaultBounds.width) / 2)) <= 2 &&
      defaultBounds.y === workArea.y + 72, JSON.stringify({ defaultBounds, workArea }));
    check('默认窗口尺寸为 980×200（允许 Windows 非整数 DPI 的 1~2px 取整）',
      Math.abs(defaultBounds.width - 980) <= 3 && Math.abs(defaultBounds.height - 200) <= 3,
      JSON.stringify(defaultBounds));

    await overlayJs("document.getElementById('record-prep-cancel').click(); true");
    await waitFor(() => Windows.getStatus().visible === false && snap().phase === 'idle', '取消准备');
    check('取消准备不改原轴并恢复主窗口按钮',
      (await mainJs("JSON.stringify({s:Timeline.getStartupSteps(),l:Timeline.getLoopSteps()})")) === axisBefore &&
      (await mainLabel()) === '记录操作' && hookStartCalls === 0);

    /* ---------- 3. 重新打开并调整位置 / 大小 / 语言 ---------- */
    console.log('\n3. 准备阶段调整位置、大小、选角与语言');
    const prepareAgain = async (compat = false) => {
      await mainJs("document.getElementById('ae-record').click(); true");
      await waitFor(() => mainJs("document.getElementById('modal-record').classList.contains('on')"), '打开弹窗');
      if (compat) {
        await mainJs("document.getElementById('record-game-input').click(); true");
        await mainShot('14-game-mode.png');
      }
      await mainJs("document.getElementById('record-start').click(); true");
      await waitFor(() => mainJs("document.getElementById('modal-ui-dialog').classList.contains('on')"), '确认替换');
      await mainJs("document.getElementById('ui-dialog-ok').click(); true");
      await waitPhase('preparing');
      await waitFor(() => overlayJs("!document.getElementById('record-prepare').hidden"), '准备面板');
      await sleep(150);
    };
    await prepareAgain();
    const sameOverlay = Windows.getOverlayWindow() === overlayWin;
    check('再次打开复用已有悬浮窗', sameOverlay && Windows.getStatus().visible === true);

    const ignoreCalls = [];
    const origIgnore = overlayWin.setIgnoreMouseEvents.bind(overlayWin);
    overlayWin.setIgnoreMouseEvents = (flag, opts) => {
      ignoreCalls.push({ flag: !!flag, forward: !!(opts && opts.forward) });
      return origIgnore(flag, opts);
    };

    const b0 = overlayWin.getBounds();
    overlayWin.setPosition(b0.x + 70, b0.y + 40);
    await sleep(500);
    const b1 = overlayWin.getBounds();
    const savedPos = Settings.get().overlay;
    check('准备阶段可移动窗口并保存坐标',
      b1.x === b0.x + 70 && b1.y === b0.y + 40 &&
      savedPos.x === b1.x && savedPos.y === b1.y, JSON.stringify({ b0, b1, saved: savedPos }));
    await overlayShot('03-overlay-moved.png');

    overlayWin.setSize(1176, 240);
    await sleep(550);
    const b2 = overlayWin.getBounds();
    const savedSize = Settings.get().overlay;
    check('准备阶段可调整窗口大小并保存比例',
      Math.abs(b2.width - 1176) <= 3 && Math.abs(b2.height - 240) <= 3 &&
      Math.abs(savedSize.width - 1176) <= 3 && Math.abs(savedSize.height - 240) <= 3 &&
      Math.abs(savedSize.scale - 1.2) <= 0.02,
      JSON.stringify({ b2, width: savedSize.width, height: savedSize.height, scale: savedSize.scale }));
    await overlayShot('04-overlay-resized.png');

    // 起始角色选择与主进程同步
    await overlayJs("document.querySelector('#record-prep-team [data-slot=\"3\"]').click(); true");
    await waitFor(() => snap().startSlot === 3 && snap().charId === 'jiyan', '悬浮窗选择 3 号位');
    await overlayJs("document.getElementById('record-prep-wait').click(); true");
    await waitFor(() => snap().startSlot === 0 && snap().charId === '', '切换等待首次切人');
    const waitText = await overlayJs("document.getElementById('record-prep-warn').textContent");
    check('等待首次切人模式提示明确',
      waitText.includes('请先按 1 / 2 / 3 选择起始角色') &&
      waitText.includes('选择前的技能操作不会写入轴') && !(await overlayJs("document.getElementById('record-prep-warn').hidden")),
      waitText);
    await overlayJs("document.querySelector('#record-prep-team [data-slot=\"1\"]').click(); true");
    await waitFor(() => snap().startSlot === 1 && snap().charId === 'yinlin', '选回 1 号位');

    // 比例 +/- 按钮
    await overlayJs("document.getElementById('record-scale-out').click(); true");
    await sleep(450);
    const scaleOut = {
      bounds: overlayWin.getBounds(),
      label: await overlayJs("document.getElementById('record-scale-value').textContent"),
      scale: Settings.get().overlay.scale
    };
    await overlayJs("document.getElementById('record-scale-in').click(); true");
    await sleep(450);
    const scaleIn = {
      bounds: overlayWin.getBounds(),
      label: await overlayJs("document.getElementById('record-scale-value').textContent"),
      scale: Settings.get().overlay.scale
    };
    check('悬浮窗内比例 +/- 可调整大小并同步显示',
      scaleOut.bounds.width < b2.width && scaleIn.bounds.width === b2.width &&
      /%$/.test(scaleOut.label) && /%$/.test(scaleIn.label),
      JSON.stringify({ scaleOut, scaleIn, base: b2 }));
    // 恢复到已验证的自定义大小
    overlayWin.setSize(1176, 240);
    await sleep(500);

    // 窄窗口可访问性
    overlayWin.setSize(490, 100);
    await sleep(500);
    const narrow = await overlayJs(`(() => {
      const start = document.getElementById('record-prep-start').getBoundingClientRect();
      const cancel = document.getElementById('record-prep-cancel').getBoundingClientRect();
      return {
        w: window.innerWidth, h: window.innerHeight,
        startInside: start.width > 0 && start.height > 0 &&
          start.left >= 0 && start.top >= 0 && start.right <= window.innerWidth + 0.5 &&
          start.bottom <= window.innerHeight + 0.5,
        cancelInside: cancel.width > 0 && cancel.height > 0 &&
          cancel.left >= 0 && cancel.right <= window.innerWidth + 0.5 && cancel.bottom <= window.innerHeight + 0.5,
        overflowX: document.documentElement.scrollWidth > window.innerWidth + 1,
        overflowY: document.getElementById('overlay-root').scrollHeight > window.innerHeight + 1
      };
    })()`);
    check('最小宽度下开始/取消按钮仍完整可点击且无溢出',
      narrow.w >= 490 && narrow.w <= 494 && narrow.startInside && narrow.cancelInside &&
      !narrow.overflowX && !narrow.overflowY, JSON.stringify(narrow));
    await overlayShot('09-overlay-narrow.png');
    overlayWin.setSize(1176, 240);
    await sleep(500);
    const adjustedBounds = overlayWin.getBounds();

    // 英文界面
    await mainJs("wwDesktop.setLanguage('en'); true");
    await sleep(450);
    const enUi = await overlayJs(`({
      lang: document.documentElement.lang,
      chip: document.getElementById('phase-chip').textContent,
      title: document.getElementById('record-prep-title').textContent,
      hint: document.getElementById('record-prep-hint').textContent,
      start: document.getElementById('record-prep-start').textContent,
      cancel: document.getElementById('record-prep-cancel').textContent,
      device: document.getElementById('record-prep-device').textContent,
      role: document.getElementById('record-prep-role').textContent,
      wait: document.getElementById('record-prep-wait').textContent
    })`);
    check('英文界面准备面板完整翻译',
      enUi.lang === 'en' && enUi.chip === 'Recording setup' &&
      enUi.title === 'Recording setup' &&
      enUi.start === 'Start recording' && enUi.cancel === 'Cancel' &&
      /Input device:/i.test(enUi.device) && /Slot 1/i.test(enUi.role) &&
      enUi.wait === 'Wait for first switch' && /Adjust position/i.test(enUi.hint),
      JSON.stringify(enUi));
    await overlayShot('10-overlay-english.png');
    await mainJs("wwDesktop.setLanguage('zh'); true");
    await sleep(400);

    /* ---------- 4. 倒计时取消（不覆盖原轴） ---------- */
    console.log('\n4. 倒计时阶段取消');
    await overlayJs("document.getElementById('record-prep-start').click(); true");
    await waitPhase('countdown');
    await sleep(220);
    const cdCancelState = snap();
    check('主窗口同步显示即将开始', (await mainLabel()) === '即将开始');
    check('倒计时阶段尚未启动 Recorder 与输入监听',
      cdCancelState.phase === 'countdown' && cdCancelState.count === 0 &&
      Recorder.status().recording === false && hookRunning === false, JSON.stringify(cdCancelState));
    const countdownPlayback = await overlayJs("window.overlayAPI.control('start')");
    check('录制倒计时直接发送播放命令也不会启动跟练', countdownPlayback.state === 'idle');
    runtime.stop();
    await overlayJs("document.getElementById('record-cancel').click(); true");
    await waitFor(() => Windows.getStatus().visible === false && snap().phase === 'idle', '倒计时取消');
    check('倒计时取消不改原轴、不残留监听与锁定',
      (await mainJs("JSON.stringify({s:Timeline.getStartupSteps(),l:Timeline.getLoopSteps()})")) === axisBefore &&
      hookRunning === false && Recorder.status().recording === false &&
      (await mainLabel()) === '记录操作');

    /* ---------- 5. 正式录制全流程 ---------- */
    console.log('\n5. 开始录制 → 倒计时 → 输入记录 → 停止生成轴');
    await prepareAgain();
    const prepBounds = overlayWin.getBounds();
    check('取消倒计时后重开仍保持调整后的位置与大小',
      prepBounds.x === adjustedBounds.x && prepBounds.y === adjustedBounds.y &&
      prepBounds.width === adjustedBounds.width && prepBounds.height === adjustedBounds.height,
      JSON.stringify({ prepBounds, adjustedBounds }));

    await overlayJs("document.getElementById('record-prep-start').click(); true");
    await waitPhase('countdown');
    await sleep(180);
    const countdownUi = await overlayJs(`({
      counting: document.getElementById('overlay-root').classList.contains('counting'),
      panel: !document.getElementById('record-panel').hidden,
      num: document.getElementById('record-countdown-num').textContent,
      title: document.getElementById('record-title').textContent,
      hint: document.getElementById('record-hint').textContent,
      cancelVisible: !document.getElementById('record-cancel').hidden,
      stopHidden: document.getElementById('record-stop').hidden,
      editing: document.getElementById('overlay-root').classList.contains('editing')
    })`);
    check('倒计时界面独立显示 3-2-1 且可取消',
      countdownUi.counting && countdownUi.panel && countdownUi.cancelVisible &&
      countdownUi.stopHidden && !countdownUi.editing &&
      ['3', '2', '1'].includes(countdownUi.num) &&
      countdownUi.title === '即将开始' && countdownUi.hint.includes('倒计时'), JSON.stringify(countdownUi));
    check('倒计时锁定窗口并进入鼠标穿透',
      overlayWin.isFocusable() === false && Windows.getStatus().editing === false &&
      ignoreCalls.length > 0 && ignoreCalls[ignoreCalls.length - 1].flag === true,
      JSON.stringify({ focusable: overlayWin.isFocusable(), ignoreCalls }));
    check('倒计时期间主按钮显示即将开始', (await mainLabel()) === '即将开始');
    await overlayShot('05-overlay-countdown.png');
    const numSeen = new Set([countdownUi.num]);
    for (let i = 0; i < 44 && snap().phase === 'countdown'; i += 1) {
      await sleep(80);
      const n = await overlayJs("document.getElementById('record-countdown-num').textContent");
      numSeen.add(n);
    }
    check('倒计时数字按 3→2→1 递减', numSeen.has('3') && numSeen.has('2') && numSeen.has('1'),
      JSON.stringify([...numSeen]));
    await waitPhase('recording');
    await waitFor(() => hookRunning === true && typeof hookCb === 'function', '输入监听启动');
    check('倒计时结束才启动录制与只读监听',
      snap().recording === true && snap().count === 0 && hookStartCalls === 1 &&
      Recorder.status().recording === true && snap().startedAt > 0);
    check('录制开始自动锁定穿透且尺寸位置保持不变',
      Windows.getStatus().editing === false && overlayWin.isFocusable() === false &&
      ignoreCalls[ignoreCalls.length - 1].flag === true &&
      JSON.stringify(overlayWin.getBounds()) === JSON.stringify(prepBounds),
      JSON.stringify({ now: overlayWin.getBounds(), prepBounds }));
    const recUi0 = await overlayJs(`({
      recording: document.getElementById('overlay-root').classList.contains('recording'),
      chip: document.getElementById('phase-chip').textContent,
      title: document.getElementById('record-title').textContent,
      count: document.getElementById('record-count').textContent,
      elapsed: document.getElementById('record-elapsed').textContent,
      stopVisible: !document.getElementById('record-stop').hidden,
      canvasTag: document.getElementById('overlay-root').classList.contains('preparing')
    })`);
    check('录制面板显示记录中 / 0 步，且不显示待机冲突状态',
      recUi0.recording && recUi0.chip === '记录中' && recUi0.title === '记录中' &&
      recUi0.count.includes('0') && recUi0.stopVisible && !recUi0.canvasTag,
      JSON.stringify(recUi0));
    check('录制期间主按钮显示停止记录', (await mainLabel()) === '停止记录');
    await overlayShot('06-overlay-recording.png');

    const feed = async event => {
      hookCb(event);
      await sleep(55);
    };
    const tapKey = async code => {
      await feed({ type: 'keydown', code });
      await feed({ type: 'keyup', code });
    };
    const readHint = () => overlayJs("document.getElementById('record-hint').textContent");
    await waitFor(async () => (await readHint()).includes('未收到键鼠输入'), '0 步诊断', 8000);
    check('默认监听 5 秒无事件时提示兼容录制', !snap().count && (await readHint()).includes('鸣潮兼容录制'));
    await tapKey('KeyW');
    await waitFor(async () => (await readHint()).includes('检查键位'), '未绑定按键诊断');
    check('收到未绑定键时不生成步骤，提示检查键位', !snap().count && snap().diagnostics.fed === 2);
    // 键盘 E/Q/R、鼠标左键短按与长按重击、Shift、右键、空格、切人
    await tapKey('KeyE');
    await tapKey('KeyQ');
    await tapKey('KeyR');
    await feed({ type: 'mousedown', code: 'Mouse0' });
    await feed({ type: 'mouseup', code: 'Mouse0' });
    await feed({ type: 'mousedown', code: 'Mouse0' });
    await sleep(380);
    await feed({ type: 'mouseup', code: 'Mouse0' });
    await tapKey('ShiftLeft');
    await feed({ type: 'mousedown', code: 'Mouse2' });
    await feed({ type: 'mouseup', code: 'Mouse2' });
    await tapKey('Space');
    await tapKey('Digit2');
    await tapKey('KeyE');
    const beforeInteractive = snap().count;

    // 录制中悬停停止按钮临时接管鼠标：模拟光标位于按钮内，窗口坐标检查必须实际执行
    check('悬浮窗为真实 Electron BrowserWindow 且 isDestroyed 为方法',
      typeof overlayWin.isDestroyed === 'function');
    const inButtonPoint = await moveCursorToOverlayElement('#record-stop');
    const overlayBoundsNow = overlayWin.getBounds();
    check('模拟光标位于悬浮窗停止按钮内',
      inButtonPoint.x >= overlayBoundsNow.x && inButtonPoint.x <= overlayBoundsNow.x + overlayBoundsNow.width &&
      inButtonPoint.y >= overlayBoundsNow.y && inButtonPoint.y <= overlayBoundsNow.y + overlayBoundsNow.height,
      JSON.stringify({ inButtonPoint, bounds: overlayBoundsNow }));
    const beforeHoverDiag = snap().diagnostics;
    await overlayJs(`(() => {
      document.getElementById('record-stop').dispatchEvent(new MouseEvent('mouseenter', { bubbles: false }));
      return true;
    })()`);
    await waitFor(() => Windows.getStatus().interactive === true, '悬停停止按钮接管鼠标');
    check('仅操作按钮临时接管鼠标', ignoreCalls[ignoreCalls.length - 1].flag === false);
    await feed({ type: 'mousedown', code: 'Mouse0' });
    await waitFor(() => Windows.getStatus().interactive === true, '按钮按下时仍保持接管');
    await feed({ type: 'mouseup', code: 'Mouse0' });
    await tapKey('KeyE');
    const afterOverlayClick = snap();
    check('悬浮窗停止按钮点击不写入普攻，键盘输入照常记录',
      afterOverlayClick.count === beforeInteractive + 1 &&
      afterOverlayClick.recent[afterOverlayClick.recent.length - 1].action === 'resonance' &&
      afterOverlayClick.diagnostics.mouseDownSuppressed === beforeHoverDiag.mouseDownSuppressed + 1 &&
      afterOverlayClick.diagnostics.mouseUpSuppressed === beforeHoverDiag.mouseUpSuppressed + 1 &&
      afterOverlayClick.diagnostics.staleInteractiveReset === beforeHoverDiag.staleInteractiveReset &&
      afterOverlayClick.diagnostics.windowBoundsChecks === beforeHoverDiag.windowBoundsChecks + 2,
      JSON.stringify({ beforeInteractive, count: afterOverlayClick.count, diag: afterOverlayClick.diagnostics }));
    const hoverDiag = afterOverlayClick.diagnostics;
    await moveCursorOffOverlay();
    await overlayJs(`(() => {
      document.getElementById('record-stop').dispatchEvent(new MouseEvent('mouseleave', { bubbles: false }));
      return true;
    })()`);
    await waitFor(() => Windows.getStatus().interactive === false, '离开按钮恢复穿透');
    check('离开操作按钮后恢复鼠标穿透', ignoreCalls[ignoreCalls.length - 1].flag === true);

    // 已按下（记录中）的普攻释放跨到悬浮窗区域，仍必须送进录制器判定重击
    await feed({ type: 'mousedown', code: 'Mouse0' });
    await sleep(360);
    const crossPoint = await moveCursorToOverlayElement('#record-stop');
    const crossBounds = overlayWin.getBounds();
    check('跨区域释放前模拟光标位于悬浮窗按钮内',
      crossPoint.x >= crossBounds.x && crossPoint.x <= crossBounds.x + crossBounds.width &&
      crossPoint.y >= crossBounds.y && crossPoint.y <= crossBounds.y + crossBounds.height,
      JSON.stringify({ crossPoint, crossBounds }));
    await overlayJs(`(() => {
      document.getElementById('record-stop').dispatchEvent(new MouseEvent('mouseenter', { bubbles: false }));
      return true;
    })()`);
    await waitFor(() => Windows.getStatus().interactive === true, '再次悬停');
    await feed({ type: 'mouseup', code: 'Mouse0' });
    const afterCross = snap();
    const lastStep = afterCross.recent[afterCross.recent.length - 1];
    check('已记录按下的释放不被悬浮窗吞掉并正确判重击',
      lastStep && lastStep.action === 'heavy' && afterCross.diagnostics.mouseUpPassedAfterRecorded >= 1 &&
      afterCross.diagnostics.staleInteractiveReset === beforeHoverDiag.staleInteractiveReset,
      JSON.stringify({ lastStep, diagnostics: afterCross.diagnostics }));
    const crossDiag = afterCross.diagnostics;

    // 直接在主进程建立「光标在窗外但交互态残留」的短暂状态。
    // 不派发 DOM 事件或等待：系统 blur/leave 可能先恢复穿透，使同一分支未被测到。
    // 按钮 hover 的真实 IPC 路由已在上方验证；此处仍使用真实 BrowserWindow 做边界检查。
    const staleBounds = overlayWin.getBounds();
    testCursorPoint = { x: staleBounds.x + staleBounds.width + 40, y: staleBounds.y };
    Windows.setInteractive(true);
    const staleStartDiag = snap().diagnostics;
    const staleCountBefore = snap().count;
    check('异常场景前 cursor 在窗外且 interaction 残留为 true',
      Windows.getStatus().interactive === true, JSON.stringify(Windows.getStatus()));
    await feed({ type: 'mousedown', code: 'Mouse0' });
    await feed({ type: 'mouseup', code: 'Mouse0' });
    const afterStale = snap();
    const afterStaleBounds = Windows.getStatus();
    check('mouseleave 未触发时真实 BrowserWindow 坐标检查自动复位并记录鼠标',
      afterStale.count === staleCountBefore + 1 &&
      afterStale.diagnostics.windowBoundsChecks >= staleStartDiag.windowBoundsChecks + 1 &&
      afterStale.diagnostics.staleInteractiveReset === staleStartDiag.staleInteractiveReset + 1 &&
      afterStale.diagnostics.mouseDownSuppressed === staleStartDiag.mouseDownSuppressed &&
      afterStaleBounds.interactive === false &&
      afterStale.recent[afterStale.recent.length - 1].action === 'normal',
      JSON.stringify({ staleStartDiag, diag: afterStale.diagnostics, status: afterStaleBounds }));
    mouseRegression = {
      verifiedAt: new Date().toISOString(),
      realElectronBrowserWindow: true,
      isDestroyedIsFunction: typeof overlayWin.isDestroyed === 'function',
      checkedBefore: beforeHoverDiag,
      buttonHoverClickSuppressed: {
        windowBoundsChecksDelta: hoverDiag.windowBoundsChecks - beforeHoverDiag.windowBoundsChecks,
        staleInteractiveResetDelta: hoverDiag.staleInteractiveReset - beforeHoverDiag.staleInteractiveReset,
        mouseDownSuppressedDelta: hoverDiag.mouseDownSuppressed - beforeHoverDiag.mouseDownSuppressed,
        mouseUpSuppressedDelta: hoverDiag.mouseUpSuppressed - beforeHoverDiag.mouseUpSuppressed
      },
      crossRegionRelease: {
        mouseUpPassedAfterRecorded: crossDiag.mouseUpPassedAfterRecorded,
        lastAction: lastStep && lastStep.action,
        staleInteractiveReset: crossDiag.staleInteractiveReset
      },
      staleWithoutMouseLeave: {
        boundaryChecksBefore: staleStartDiag.windowBoundsChecks,
        boundaryChecksAfter: afterStale.diagnostics.windowBoundsChecks,
        staleResetBefore: staleStartDiag.staleInteractiveReset,
        staleResetAfter: afterStale.diagnostics.staleInteractiveReset,
        interactiveAfter: afterStaleBounds.interactive,
        stepsDelta: afterStale.count - staleCountBefore,
        lastAction: afterStale.recent[afterStale.recent.length - 1].action,
        keyboardStillRecorded: true
      }
    };
    await sleep(120);

    const beforeStopSnap = snap();
    const beforeStopUi = await overlayJs(`({
      count: document.getElementById('record-count').textContent,
      chips: document.querySelectorAll('#record-steps .record-chip').length,
      elapsed: document.getElementById('record-elapsed').textContent,
      slot: document.getElementById('record-slot').textContent,
      name: document.getElementById('record-name').textContent,
      latest: document.querySelector('#record-steps .record-chip.latest')?.textContent || ''
    })`);
    check('悬浮窗实时显示角色、步骤数、时间与最近操作',
      beforeStopSnap.count >= 12 && beforeStopUi.count.includes(String(beforeStopSnap.count)) &&
      beforeStopUi.chips >= 5 && beforeStopUi.chips <= 6 &&
      /^[0-9.]+s$/.test(beforeStopUi.elapsed) && beforeStopUi.slot === '2' &&
      beforeStopUi.latest.length > 0, JSON.stringify(beforeStopUi));
    await overlayShot('07-overlay-recorded-steps.png');
    const expectedActions = beforeStopSnap.recent.map(s => s.action || s.type);
    const diag = beforeStopSnap.diagnostics;
    const transitionsRaw = await mainJs('JSON.stringify(window.__rfStates || [])');
    await overlayJs("document.getElementById('record-stop').click(); true");
    await waitFor(() => snap().phase === 'idle' && Windows.getStatus().visible === false, '停止并恢复', 8000);
    await sleep(400);
    const afterRecording = await mainJs(`({
      startup: Timeline.getStartupSteps(),
      loop: Timeline.getLoopSteps(),
      label: document.getElementById('ae-record').textContent.trim(),
      toast: document.getElementById('status-toast').textContent
    })`);
    check('停止后生成轴替换原轴并清空循环轴',
      afterRecording.startup.length === beforeStopSnap.count &&
      afterRecording.loop.length === 0 && afterRecording.label === '记录操作' &&
      afterRecording.toast.includes('已生成'), JSON.stringify({
        startup: afterRecording.startup.length, expected: beforeStopSnap.count,
        loop: afterRecording.loop.length, label: afterRecording.label, toast: afterRecording.toast
      }));
    const recordedKinds = new Set(afterRecording.startup.map(s => s.type === 'switch' ? 'switch' : s.action));
    check('键鼠各动作映射正确（E/Q/R/普攻/重击/闪避/跳跃/切人）',
      ['resonance', 'echo', 'ultimate', 'normal', 'heavy', 'dodge', 'jump', 'switch']
        .every(kind => recordedKinds.has(kind)),
      JSON.stringify([...recordedKinds]));
    check('停止后释放只读监听且悬浮窗恢复隐藏/未锁定',
      hookRunning === false && Recorder.status().recording === false &&
      Windows.getStatus().editing === false && snap().phase === 'idle');
    await mainShot('08-recording-result.png');

    // 结束后普通悬浮窗仍可正常使用，且沿用调整后的位置/大小
    Windows.showOverlay(Windows.getCurrentAxis());
    const normalWin = Windows.getOverlayWindow();
    await waitFor(() => overlayJs(`({
      steps: document.querySelectorAll('#track .step').length,
      editBar: getComputedStyle(document.getElementById('edit-bar')).display,
      recordHidden: document.getElementById('record-panel').hidden &&
        document.getElementById('record-prepare').hidden,
      recording: document.getElementById('overlay-root').classList.contains('recording')
    })`).then(v => v.steps > 0 && v.editBar === 'flex' && v.recordHidden && !v.recording), '普通悬浮窗恢复');
    const normalBounds = normalWin.getBounds();
    check('录制结束后普通悬浮窗恢复且保留用户调整的位置/大小',
      normalBounds.x === prepBounds.x && normalBounds.y === prepBounds.y &&
      normalBounds.width === prepBounds.width && normalBounds.height === prepBounds.height,
      JSON.stringify({ normalBounds, prepBounds }));
    if (process.platform === 'win32') {
      hookAvailable = false;
      await prepareAgain(true);
      check('兼容模式无需钩子，准备阶段不读键', snap().gameInput && !polls);
      await overlayJs("document.getElementById('record-prep-start').click(); true");
      await waitPhase('recording');
      await waitFor(async () => (await readHint()).includes('等待鸣潮前台'), '兼容模式等待前台');
      check('兼容模式在游戏外不读键', !polls && !hookRunning);
      pressed.add(1);
      focused = true;
      await waitFor(async () => polls && (await readHint()).includes('鸣潮前台 · 状态轮询'), '已识别前台');
      pressed.clear();
      await sleep(60);
      check('切回游戏时按住的左键不算普攻', !snap().count);
      await waitFor(async () => (await readHint()).includes('尚未收到绑定键鼠操作'), '游戏前台 0 步诊断', 8000);
      check('前台无操作时显示绑定键鼠诊断', !snap().count && (await readHint()).includes('鸣潮前台'));
      pressed.add(69);
      await waitFor(() => snap().count === 1, '兼容模式 E');
      pressed.clear();
      await sleep(60);
      pressed.add(1);
      await waitFor(() => snap().count === 2, '兼容模式普攻');
      focused = false;
      await waitFor(() => !snap().gameFocused, '失焦清理');
      const paused = polls;
      pressed.clear();
      await sleep(600);
      check('切出游戏停止读取且保留步骤', paused === polls && snap().count === 2);
      let raw, detached = 0;
      gameReader.subscribe = receive => { raw = receive; return () => detached++; };
      focused = true;
      await waitFor(() => snap().gameFocused, '恢复前台');
      raw(1, true);
      raw(1, true);
      await waitFor(() => snap().count === 3, '重新按下左键');
      await sleep(650);
      raw(1, false);
      await waitFor(() => snap().recent.at(-1)?.action === 'heavy', '兼容模式重击');
      check('失焦没有误判重击，再次按住可正确判定', snap().recent.map(s => s.action).join() === 'resonance,normal,heavy');
      await overlayShot('15-game-mode-recording.png');
      raw(51, true);
      raw(51, false);
      raw(49, true);
      raw(49, false);
      await waitFor(async () => (await readHint()).includes('原始输入 · 按下 5 次'), '显示原始输入计数');
      check('原始输入连续切换 3、1 号位，不漏短按或重复记录', snap().count === 5 && snap().slot === 1);
      raw(120, true);
      await waitPhase('idle');
      const stoppedAt = polls;
      await sleep(100);
      check('兼容模式 F9 结束后不再读取', polls === stoppedAt && !hookRunning && detached === 1);
    }
    hookAvailable = true;
    Windows.showOverlay(followAxis);
    Settings.patch({ inputFollow: { enabled: true } });
    controller.applyInputFollow(true);
    runtime.countdownMs = 0;
    Windows.setEditing(false);
    const followWin = await overlayReady();
    check('普通悬浮窗锁定后可临时接管鼠标', Windows.setInteractive(true));
    await overlayJs("window.dispatchEvent(new Event('blur'))");
    await sleep(100);
    check('普通跟练失焦时录制面板不重置按钮的鼠标交互', Windows.getStatus().interactive);
    Windows.setInteractive(false);
    followWin.webContents.send('overlay:hotkey', { action: 'toggle-play' });
    await waitFor(() => runtime.state === 'running' && typeof hookCb === 'function', '录制后 F7 启动普通键鼠跟练');
    hookCb({ type: 'keydown', code: 'KeyE' });
    hookCb({ type: 'keyup', code: 'KeyE' });
    check('录制后键鼠跟练从第一步正常推进', runtime.index === 1 && snap().phase === 'idle');
    controller.handleRuntimeControl('stop');
    Windows.closeOverlay();

    // 汇总证据
    if (OUT_DIR) {
      fs.mkdirSync(OUT_DIR, { recursive: true });
      const transitions = [];
      let lastKey = '';
      for (const item of JSON.parse(transitionsRaw)) {
        const key = item.phase + (item.phase === 'countdown' ? ':' + item.countdown : '');
        if (key !== lastKey) {
          transitions.push(item);
          lastKey = key;
        }
      }
      fs.writeFileSync(path.join(OUT_DIR, 'state-transitions.json'), JSON.stringify({
        capturedAt: new Date().toISOString(),
        transitions
      }, null, 2));
      fs.writeFileSync(path.join(OUT_DIR, 'input-diagnostics.json'), JSON.stringify({
        capturedAt: new Date().toISOString(),
        mode: 'simulated-normalized-events-via-InputMonitor-stub',
        realOsHookVerified: false,
        recordingDiagnostics: diag,
        finalCount: beforeStopSnap.count,
        recentSteps: beforeStopSnap.recent,
        checkedActions: expectedActions,
        geometry: {
          defaultBounds, moved: b1, resized: b2, adjustedBounds, prepBounds, normalBounds,
          workArea
        }
      }, null, 2));
      if (mouseRegression) {
        fs.writeFileSync(path.join(OUT_DIR, 'mouse-regression.json'), JSON.stringify(mouseRegression, null, 2));
      }
    }
    console.log(`\n录制流程 E2E: ${pass + fail} 项 · 通过 ${pass} · 失败 ${fail}`);
    if (fail) process.exitCode = 1;
  } finally {
    try { Windows.closeOverlay(); } catch (err) { /* 忽略 */ }
    try { controller.dispose(); } catch (err) { /* 忽略 */ }
    try { if (mainWin && !mainWin.isDestroyed()) mainWin.destroy(); } catch (err) { /* 忽略 */ }
    try { backend.server.close(); } catch (err) { /* 忽略 */ }
  }
}

setTimeout(() => { console.error('录制流程 E2E 总超时'); app.exit(1); }, 90000).unref();
app.whenReady().then(run).then(() => app.exit(process.exitCode || 0), err => {
  console.error(err);
  app.exit(1);
});
