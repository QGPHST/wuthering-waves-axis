/* ============================================================
 * Electron 集成测试 · 透明悬浮窗（P0 自动验收）
 *
 * 覆盖:
 *   - 窗口参数: alwaysOnTop / 背景全透明 / 打开时默认可调（可聚焦）
 *   - 渲染: 5 步卡片、轴名、三层透明度变量、整块面板底色
 *   - 指针对齐: 锁定步中心与指针中心误差 < 1px（含编辑态重算）
 *   - 穿透开关: setIgnoreMouseEvents(true|false, { forward: true })
 *   - 设置落盘: overlay-settings.json（含上/下限钳制）
 *   - 位置持久化: 移动窗口后写入 x / y
 *
 * 运行: node tests/run-all.mjs 或 electron tests/e2e/overlay.test.js
 * 说明: 会在桌面短暂弹出一次悬浮窗；使用临时 userData，不污染真实配置。
 * ============================================================ */

'use strict';

const electronModule = require('electron');
if (typeof electronModule === 'string' || !electronModule.app) {
  console.error([
    '✗ 这个测试必须在 Electron 主进程里跑。',
    '  当前进程拿到的 electron 是 npm 包路径（说明按纯 Node 运行了）。',
    '  常见原因: 环境变量 ELECTRON_RUN_AS_NODE=1 未清除。',
    '  正确入口: npm test  或  npx electron tests/e2e/overlay.test.js'
  ].join('\n'));
  process.exit(1);
}

const { app, ipcMain, screen } = electronModule;
const path = require('path');
const fs = require('fs');
const os = require('os');

const ROOT = path.resolve(__dirname, '..', '..');
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'wwaxis-e2e-'));
const USER_DATA = path.join(TMP, 'userData');
const SETTINGS_FILE = path.join(USER_DATA, 'overlay-settings.json');

fs.mkdirSync(USER_DATA, { recursive: true });
process.env.WW_AXIS_DATA_DIR = path.join(TMP, 'data');   // 后端 store.json 也落临时目录
process.env.WW_OVERLAY_RECYCLE_MS = '180';             // 加速测试隐藏后空闲回收悬浮窗
app.setPath('userData', USER_DATA);
// 回收测试会销毁唯一的测试窗口, 阻止 Electron 默认的「全部窗口关闭即退出」提前结束用例
app.on('window-all-closed', () => {});

/* ---------- 迷你断言 ---------- */

let pass = 0;
let fail = 0;
const failures = [];
const controlCalls = [];

function check(name, cond, detail) {
  if (cond) {
    pass += 1;
    console.log('  \u2713 ' + name);
  } else {
    fail += 1;
    failures.push(name);
    console.log('  \u2717 ' + name + (detail ? ' \u2192 ' + detail : ''));
  }
}

function eq(name, actual, expected) {
  const same = Object.is(actual, expected) ||
    JSON.stringify(actual) === JSON.stringify(expected);
  check(name, same, '期望 ' + JSON.stringify(expected) + '，实际 ' + JSON.stringify(actual));
}

const sleep = ms => new Promise(r => setTimeout(r, ms));

/* ---------- 测试数据 ---------- */

const AXIS = {
  name: 'E2E 测试轴',
  team: ['yinlin', 'changli', 'jiyan'],
  // 启动轴只打一遍（2 步）, 循环轴循环（3 步）
  startupSteps: [
    { type: 'skill', charId: 'yinlin', action: 'resonance', hint: '需先叠层' },
    { type: 'switch', to: 'changli' }
  ],
  loopSteps: [
    { type: 'skill', charId: 'changli', action: 'ultimate' },
    { type: 'skill', charId: 'jiyan', action: 'resonance' },
    { type: 'note', text: '等变奏条满再切', advance: 'manual' }
  ]
};

/* ---------- 主流程 ---------- */

async function main() {
  const { createAppServer } = require(path.join(ROOT, 'server', 'server.js'));
  const Settings = require(path.join(ROOT, 'desktop', 'settings.js'));
  const Windows = require(path.join(ROOT, 'desktop', 'window-manager.js'));
  const { AxisRuntime } = require(path.join(ROOT, 'desktop', 'axis-runtime.js'));
  const InputMonitor = require(path.join(ROOT, 'desktop', 'input-monitor.js'));

  /* 1. 后端 + 设置 + IPC（与 desktop/main.js 同路径的薄封装） */

  const backend = await createAppServer({ port: 0 });
  check('内嵌后端启动', backend.port > 0, 'port=' + backend.port);

  Settings.init();
  Windows.init(backend.port);
  registerIpc(Windows, Settings);

  /* 2. 打开悬浮窗 */

  Windows.showOverlay(AXIS);
  const win = Windows.getOverlayWindow();
  check('悬浮窗已创建', !!win);
  if (!win) return;

  // 轴级播放设置（超时 / 按错反馈）应透传到悬浮窗数据
  Windows.updateAxis(Object.assign({}, AXIS, {
    settings: { timeoutSec: 5, ignoreMismatch: true, advanceOnMismatch: true, scale: 0.5, pointerRatio: 0.3 }
  }));
  eq('轴级设置透传', Windows.getCurrentAxis().settings,
    { timeoutSec: 5, ignoreMismatch: true, advanceOnMismatch: true, scale: 0.5, pointerRatio: 0.3 });
  Windows.updateAxis(Object.assign({}, AXIS, {
    variables: { x: '1' },
    conditions: [{ name: 'c', var: 'x', op: 'truthy' }],
    loopCount: 3
  }));
  eq('v4 元数据透传变量', Windows.getCurrentAxis().variables, { x: '1' });
  eq('v4 元数据透传条件', Windows.getCurrentAxis().conditions, [{ name: 'c', var: 'x', op: 'truthy' }]);
  eq('v4 元数据透传循环轮数', Windows.getCurrentAxis().loopCount, 3);
  Windows.updateAxis(Object.assign({}, AXIS, {
    settings: { timeoutSec: 'x', ignoreMismatch: 'y', advanceOnMismatch: 1, scale: 99, pointerRatio: 'bad' }
  }));
  eq('非法轴级设置回落 null', Windows.getCurrentAxis().settings,
    { timeoutSec: null, ignoreMismatch: null, advanceOnMismatch: null, scale: 1.5, pointerRatio: null });
  Windows.updateAxis(AXIS);

  await new Promise((resolve, reject) => {
    if (!win.webContents.isLoading()) return resolve();
    const timer = setTimeout(() => reject(new Error('悬浮窗加载超时')), 20000);
    win.webContents.once('did-finish-load', () => { clearTimeout(timer); resolve(); });
  });

  const stepsReady = await waitFor(() => win.webContents.executeJavaScript(
    "document.querySelectorAll('#track .step').length"
  ), 15000);
  eq('渲染 5 个步骤卡片', stepsReady, 5);

  /* 3. 窗口参数（主进程侧可断言的部分） */

  console.log('\n窗口参数');
  check('alwaysOnTop = true', win.isAlwaysOnTop() === true);
  check('窗口底色基座为黑色', String(win.getBackgroundColor()).toLowerCase() === '#000000',
    String(win.getBackgroundColor()));

  // Electron 的 getBackgroundColor() 只回读 #RRGGBB（实测透明窗口 #00000000 与半透明
  // #11223344 都丢 alpha），所以「透明」只能靠创建参数 + 渲染层 + 人工观感共同确认。
  const wmSource = fs.readFileSync(path.join(ROOT, 'desktop', 'window-manager.js'), 'utf8');
  check('创建参数含 transparent: true', /transparent:\s*true/.test(wmSource));
  check("创建参数含 backgroundColor: '#00000000'", /backgroundColor:\s*'#00000000'/.test(wmSource));
  // 1.0.1: 主窗口底色跟随主题，避免深色主题启动闪白
  check('主窗口底色取自 settings.theme.bg',
    /Settings\.get\(\)\.theme/.test(wmSource) && /backgroundColor:/.test(wmSource));

  const indexHtml = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
  // 悬浮窗桥接已从 main.js 拆到 app-overlay-bridge.js
  const overlayBridge = fs.readFileSync(path.join(ROOT, 'js', 'app-overlay-bridge.js'), 'utf8');
  check('状态栏有常驻全屏提示入口', /id="status-fullscreen-hint"/.test(indexHtml));
  check('首次显示悬浮窗会提示全屏遮挡', /maybeFullscreenHint/.test(overlayBridge));

  check('默认进入可调态 focusable = true', win.isFocusable() === true);
  check('窗口可见', win.isVisible() === true);

  const bounds = win.getBounds();
  const area = screen.getDisplayNearestPoint({ x: bounds.x, y: bounds.y }).workArea;
  check('窗口在屏幕工作区内',
    bounds.x >= area.x && bounds.y >= area.y &&
    bounds.x + bounds.width <= area.x + area.width &&
    bounds.y + bounds.height <= area.y + area.height,
    JSON.stringify(bounds) + ' vs ' + JSON.stringify(area));

  /* 4. 渲染层：透明度 / 轴名 / 对齐 / 图片 */

  console.log('\n渲染层');
  const snap = await win.webContents.executeJavaScript(`(async () => {
    await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
    const root = document.getElementById('overlay-root');
    const track = document.getElementById('track');
    const steps = [...track.querySelectorAll('.step')];
    const locked = track.querySelector('.step.locked');
    const pointer = document.getElementById('pointer');
    const pr = pointer.getBoundingClientRect();
    const sr = locked ? locked.getBoundingClientRect() : null;
    const arrowTop = pointer.querySelector('.pointer-arrow-top');
    const arrowBottom = pointer.querySelector('.pointer-arrow-bottom');
    const atr = arrowTop ? arrowTop.getBoundingClientRect() : null;
    const abr = arrowBottom ? arrowBottom.getBoundingClientRect() : null;
    const imgs = [...track.querySelectorAll('img')];
    const nextStep = track.querySelector('.step.next');
    const nextConnector = nextStep ? getComputedStyle(nextStep, '::before') : null;
    const nextTopMarker = nextStep ? getComputedStyle(nextStep, '::after') : null;
    return {
      stepCount: steps.length,
      skin: root.dataset.skin,
      name: document.getElementById('axis-name').textContent,
      bgVar: root.style.getPropertyValue('--overlay-bg-alpha'),
      contentVar: root.style.getPropertyValue('--overlay-content-alpha'),
      pointerVar: root.style.getPropertyValue('--overlay-pointer-alpha'),
      panelBg: getComputedStyle(document.querySelector('.overlay-panel')).backgroundColor,
      topBg: getComputedStyle(document.getElementById('panel-top')).backgroundColor,
      topBgImage: getComputedStyle(document.getElementById('panel-top')).backgroundImage,
      statusBg: getComputedStyle(document.getElementById('play-status')).backgroundColor,
      statusBgImage: getComputedStyle(document.getElementById('play-status')).backgroundImage,
      bodyFont: getComputedStyle(document.body).fontFamily,
      pointerLabelHeight: document.getElementById('pointer-label').getBoundingClientRect().height,
      bodyBg: getComputedStyle(document.body).backgroundColor,
      lockedIndex: locked ? Number(locked.dataset.index) : -1,
      alignError: sr ? Math.abs((sr.left + sr.width / 2) - (pr.left + pr.width / 2)) : -1,
      pointerLabel: document.getElementById('pointer-label').textContent,
      keycap: locked && locked.querySelector('.keycap') ? locked.querySelector('.keycap').textContent : '',
      firstHint: locked && locked.querySelector('.step-hint') ? locked.querySelector('.step-hint').textContent : '',
      imgTotal: imgs.length,
      imgLoaded: imgs.filter(i => i.complete && i.naturalWidth > 0).length,
      lazyImgs: [...track.querySelectorAll('.thumb img, .skill-badge img')]
        .every(i => i.getAttribute('loading') === 'lazy' && i.getAttribute('decoding') === 'async'),
      trackTransform: track.style.transform,
      trackWillChange: getComputedStyle(track).willChange,
      editingClass: root.classList.contains('editing'),
      stepGlow: locked ? getComputedStyle(locked).getPropertyValue('--step-glow').trim() : '',
      pointerInk: getComputedStyle(pointer).getPropertyValue('--pointer-ink').trim(),
      dividerCount: track.querySelectorAll('.segment-divider').length,
      phaseChip: document.getElementById('phase-chip').textContent,
      phaseProgress: document.getElementById('phase-progress').textContent,
      pointerArrowCount: pointer.querySelectorAll('.pointer-arrow').length,
      arrowTopGap: sr && atr ? sr.top - atr.bottom : -1,
      arrowBottomGap: sr && abr ? abr.top - sr.bottom : -1,
      nextBadgeRemoved: !track.querySelector('.step-next-badge'),
      nextConnector: nextConnector ? {
        content: nextConnector.content,
        width: nextConnector.width,
        borderLeftWidth: nextConnector.borderLeftWidth,
        borderLeftColor: nextConnector.borderLeftColor,
        filter: nextConnector.filter
      } : null,
      nextTopMarkerRemoved: !!nextTopMarker && nextTopMarker.content === 'none'
    };
  })()`);

  eq('轴名渲染', snap.name, AXIS.name);
  eq('背景透明度变量 = 0', snap.bgVar, '0');
  eq('内容透明度变量 = 0.9', snap.contentVar, '0.9');
  eq('指针透明度变量 = 1', snap.pointerVar, '1');
  eq('背景最低档完全透明（面板无底色）', snap.panelBg, 'rgba(13, 15, 26, 0)');
  eq('默认皮肤为通用音乐弹窗风格', snap.skin, 'music');
  eq('顶栏不单独铺底色（跟随整面板背景滑杆）', snap.topBg, 'rgba(0, 0, 0, 0)');
  eq('状态条不单独铺底色（跟随整面板背景滑杆）', snap.statusBg, 'rgba(0, 0, 0, 0)');
  check('顶栏使用局部 scrim（亮场景可读）',
    /linear-gradient/.test(snap.topBgImage), snap.topBgImage);
  check('界面字体跟随主窗口 MiSans 栈',
    /MiSans/.test(snap.bodyFont), snap.bodyFont);
  check('指针键帽标签放大到 24px',
    snap.pointerLabelHeight >= 23.5, snap.pointerLabelHeight.toFixed(1) + 'px');

  const hitArea = await win.webContents.executeJavaScript(`(() => {
    const s = getComputedStyle(document.getElementById('btn-peek'), '::after');
    return { top: parseFloat(s.top), bottom: parseFloat(s.bottom) };
  })()`);
  check('控制按钮热区上下各扩大 5px',
    hitArea.top <= -5 && hitArea.bottom <= -5, JSON.stringify(hitArea));
  eq('body 背景透明', snap.bodyBg, 'rgba(0, 0, 0, 0)');
  eq('默认进入可调态（根节点带 editing）', snap.editingClass, true);
  eq('启动轴与循环轴之间有分界标识', snap.dividerCount, 1);
  eq('待机时阶段徽标', snap.phaseChip, '待机');
  eq('待机进度停在启动轴第 1 步', snap.phaseProgress, '1 / 2');
  eq('锁定步为启动轴第 0 步', snap.lockedIndex, 0);
  eq('锁定卡片光圈使用导电属性色', snap.stepGlow, '#4a9eff');
  eq('指针颜色跟随当前卡片属性色', snap.pointerInk, '#4a9eff');
  check('指针与锁定步中心对齐（误差 < 1px）', snap.alignError >= 0 && snap.alignError < 1,
    '误差 ' + snap.alignError.toFixed(2) + 'px');
  eq('指针标签显示该步键帽', snap.pointerLabel, snap.keycap);
  eq('步骤提示渲染到卡片', snap.firstHint, '需先叠层');
  eq('指针带上下两个方向箭头', snap.pointerArrowCount, 2);
  check('卡片间连接点改为向右小三角，且无文字角标 / 顶部三角',
    snap.nextConnector && snap.nextConnector.content !== 'none' && snap.nextConnector.width === '0px' &&
    parseFloat(snap.nextConnector.borderLeftWidth) >= 5 &&
    snap.nextConnector.borderLeftColor !== 'rgba(170, 200, 240, 0.4)' &&
    (snap.nextConnector.filter.match(/drop-shadow/g) || []).length === 1 &&
    snap.nextTopMarkerRemoved && snap.nextBadgeRemoved,
    JSON.stringify(snap.nextConnector));
  check('上下指针箭头紧贴当前卡片边缘',
    snap.arrowTopGap >= -5 && snap.arrowTopGap <= 10 &&
    snap.arrowBottomGap >= -5 && snap.arrowBottomGap <= 10,
    JSON.stringify({ topGap: snap.arrowTopGap, bottomGap: snap.arrowBottomGap }));
  check('轨道静止时不常驻 will-change 合成层（改用 2D translate）',
    snap.trackWillChange !== 'transform' && /^translate\(/.test(snap.trackTransform),
    JSON.stringify({ willChange: snap.trackWillChange, transform: snap.trackTransform }));
  check('卡片头像与技能角标启用懒加载 / 异步解码', snap.lazyImgs === true);

  const imgsOk = await waitFor(() => win.webContents.executeJavaScript(`(() => {
    const imgs = [...document.querySelectorAll('#track img')];
    return imgs.length >= 5 && imgs.every(i => i.complete && i.naturalWidth > 0);
  })()`), 8000);
  check('卡片头像/技能图标全部加载成功', imgsOk === true);

  const iconBefore = await win.webContents.executeJavaScript(`(() => {
    const img = document.querySelector('#track .step .skill-badge img');
    return img ? img.getAttribute('src') : '';
  })()`);
  win.webContents.send('overlay:icon-style', 'action');
  const iconAction = await waitFor(() => win.webContents.executeJavaScript(`(() => {
    const img = document.querySelector('#track .step .skill-badge img');
    return img && /assets\\/icons\\/actions\\//.test(img.getAttribute('src') || '')
      ? img.getAttribute('src') : '';
  })()`), 5000);
  await waitFor(() => win.webContents.executeJavaScript(
    "!!document.querySelector('#track .step.locked')"), 2000);
  const iconActionState = await win.webContents.executeJavaScript(`(() => ({
    steps: document.querySelectorAll('#track .step').length,
    locked: !!document.querySelector('#track .step.locked')
  }))()`);
  win.webContents.send('overlay:icon-style', 'game');
  const iconRestored = await waitFor(() => win.webContents.executeJavaScript(`(() => {
    const img = document.querySelector('#track .step .skill-badge img');
    return img && img.getAttribute('src') === ${JSON.stringify(iconBefore)}
      ? img.getAttribute('src') : '';
  })()`), 5000);
  check('切换图标风格即时重建悬浮窗且保留当前步骤',
    !!iconAction && !!iconRestored && iconAction !== iconBefore &&
    iconActionState.steps === 5 && iconActionState.locked === true,
    JSON.stringify({ iconBefore, iconAction, iconActionState }));

  /* 4.5 等比缩放：拉动窗口边缘 + 内容放大都不重叠 */

  console.log('\n等比缩放');
  check('可拉动边缘缩放（resizable = true）', win.isResizable() === true);

  const baseBounds = win.getBounds();
  check('窗口按 980:200 基准比例创建',
    Math.abs(baseBounds.width / baseBounds.height - 4.9) < 0.05,
    baseBounds.width + '×' + baseBounds.height +
    ' = ' + (baseBounds.width / baseBounds.height).toFixed(3));

  const baseTopHeight = await win.webContents.executeJavaScript(
    "document.querySelector('.panel-top').getBoundingClientRect().height"
  );
  const baseCardWidth = await win.webContents.executeJavaScript(
    "document.querySelector('#track .step').getBoundingClientRect().width"
  );

  // 缩放滑杆 = 改窗口尺寸, 整块面板一起放大; 相邻卡片不能叠在一起
  const scaled150 = Windows.setOverlayScale(1.5);
  // 窗口 resize → 渲染层 ResizeObserver 有延迟: 轮询等待 --ui-scale 同步, 避免机器忙时误判
  let scaledBounds = win.getBounds();
  let expectedScale = scaledBounds.width / 980;
  for (let i = 0; i < 25; i += 1) {
    await sleep(100);
    scaledBounds = win.getBounds();
    expectedScale = scaledBounds.width / 980;
    const current = Number(await win.webContents.executeJavaScript(
      `document.getElementById('overlay-root').style.getPropertyValue('--ui-scale')`
    ));
    if (Math.abs(current - expectedScale) < 0.01) break;
  }
  const scaled = await win.webContents.executeJavaScript(`(() => {
    const steps = [...document.querySelectorAll('#track .step')];
    const rects = steps.map(s => s.getBoundingClientRect());
    let minGap = Infinity;
    for (let i = 1; i < rects.length; i += 1) {
      minGap = Math.min(minGap, rects[i].left - rects[i - 1].right);
    }
    const locked = document.querySelector('#track .step.locked');
    const pointer = document.getElementById('pointer');
    const lr = locked ? locked.getBoundingClientRect() : null;
    const pr = pointer.getBoundingClientRect();
    return {
      minGap,
      alignError: lr ? Math.abs((lr.left + lr.width / 2) - (pr.left + pr.width / 2)) : -1,
      uiScale: document.getElementById('overlay-root').style.getPropertyValue('--ui-scale'),
      topHeight: document.querySelector('.panel-top').getBoundingClientRect().height,
      cardWidth: document.querySelector('#track .step').getBoundingClientRect().width
    };
  })()`);
  check('整体缩放变量与窗口宽度同步', Math.abs(Number(scaled.uiScale) - expectedScale) < 0.01,
    '--ui-scale=' + scaled.uiScale + ' 期望 ' + expectedScale.toFixed(3));
  // CI 小屏（1024×768）会把 1.5 倍缩放钳制到约 1.045，断言必须按实际窗口宽度校准，
  // 不能写死 ≥1.2；宽屏下仍会校验到完整 1.5 倍。
  const canScaleUp = expectedScale > 1.005;
  check('缩放比例按滑杆放大（受工作区限制）',
    Math.abs(Number(scaled150.scale) - expectedScale) < 0.03 && (!canScaleUp || Number(scaled150.scale) > 1),
    '实际 ' + Number(scaled150.scale).toFixed(3) + ' 期望 ' + expectedScale.toFixed(3));
  check('顶栏随面板一起放大（不是只缩卡片）',
    !canScaleUp || Math.abs(scaled.topHeight - baseTopHeight * expectedScale) <= 2.5,
    baseTopHeight.toFixed(1) + 'px → ' + scaled.topHeight.toFixed(1) +
    'px（期望 ' + (baseTopHeight * expectedScale).toFixed(1) + 'px）');
  check('卡片随面板一起放大',
    !canScaleUp || scaled.cardWidth > baseCardWidth * 1.02,
    baseCardWidth.toFixed(1) + 'px → ' + scaled.cardWidth.toFixed(1) + 'px');
  check('放大后相邻卡片不重叠（间距 > 0）', scaled.minGap > 0,
    '最小间距 ' + Number(scaled.minGap).toFixed(2) + 'px');
  check('放大后指针仍对准锁定卡片（误差 < 1px）',
    scaled.alignError >= 0 && scaled.alignError < 1,
    '误差 ' + Number(scaled.alignError).toFixed(2) + 'px');

  // 150% 缩放后编辑栏不能溢出: 所有滑杆都要留在面板内
  Windows.setEditing(true);
  await sleep(300);
  const editFit = await win.webContents.executeJavaScript(`(() => {
    const panel = document.getElementById('overlay-panel');
    const bar = document.getElementById('edit-bar');
    const pr = panel.getBoundingClientRect();
    const ids = ['slider-bg', 'slider-content', 'slider-pointer', 'slider-ratio'];
    const sliders = ids.map(id => {
      const r = document.getElementById(id).getBoundingClientRect();
      return { id, left: Math.round(r.left), right: Math.round(r.right) };
    });
    const arrows = [...document.querySelectorAll('#track .step + .step, #track .segment-divider + .step')]
      .map(el => getComputedStyle(el, '::before').left);
    const name = getComputedStyle(document.getElementById('axis-name'));
    return {
      scrollWidth: bar.scrollWidth,
      clientWidth: bar.clientWidth,
      panelRight: Math.round(pr.right),
      sliders,
      arrows,
      nameSize: parseFloat(name.fontSize),
      nameWeight: Number(name.fontWeight) || 0
    };
  })()`);
  Windows.setEditing(false);
  await sleep(200);
  check('放大后编辑栏不横向溢出（滑杆不丢失）',
    editFit.scrollWidth <= editFit.clientWidth + 1 &&
    editFit.sliders.every(s => s.right <= editFit.panelRight + 1),
    JSON.stringify({ scrollWidth: editFit.scrollWidth, clientWidth: editFit.clientWidth, panelRight: editFit.panelRight, sliders: editFit.sliders }));
  check('衔接小三角间距一致',
    editFit.arrows.length > 0 && new Set(editFit.arrows).size === 1,
    JSON.stringify(editFit.arrows));
  check('左上角队伍名清晰可见（≥12px / 半粗体）',
    editFit.nameSize >= 12 && editFit.nameWeight >= 600,
    JSON.stringify({ size: editFit.nameSize, weight: editFit.nameWeight }));

  // 拉动窗口变大（程序化 setSize 不受 aspectRatio 限制, 用等比数值模拟）
  const biggerW = Math.min(1225, area.width - 40);
  const biggerH = Math.round(biggerW / 4.9);
  win.setSize(biggerW, biggerH);
  await sleep(600);
  // 同样等待渲染层 --ui-scale 跟上新宽度
  for (let i = 0; i < 20; i += 1) {
    const b = win.getBounds();
    const current = Number(await win.webContents.executeJavaScript(
      `document.getElementById('overlay-root').style.getPropertyValue('--ui-scale')`
    ));
    if (Math.abs(current - b.width / 980) < 0.01) break;
    await sleep(100);
  }
  const bigBounds = win.getBounds();
  check('拉伸后窗口保持 980:200 比例',
    Math.abs(bigBounds.width / bigBounds.height - 4.9) < 0.05,
    bigBounds.width + '×' + bigBounds.height);

  const bigSnap = await win.webContents.executeJavaScript(`(() => {
    const locked = document.querySelector('#track .step.locked');
    const pointer = document.getElementById('pointer');
    const lr = locked ? locked.getBoundingClientRect() : null;
    const pr = pointer.getBoundingClientRect();
    return {
      alignError: lr ? Math.abs((lr.left + lr.width / 2) - (pr.left + pr.width / 2)) : -1,
      uiScale: Number(document.getElementById('overlay-root').style.getPropertyValue('--ui-scale'))
    };
  })()`);
  check('窗口拉伸后整体缩放同步到新宽度',
    Math.abs(bigSnap.uiScale - bigBounds.width / 980) < 0.01,
    '--ui-scale=' + bigSnap.uiScale + ' 期望 ' + (bigBounds.width / 980).toFixed(3));
  check('窗口放大后指针仍对准锁定卡片（误差 < 1px）',
    bigSnap.alignError >= 0 && bigSnap.alignError < 1,
    '误差 ' + Number(bigSnap.alignError).toFixed(2) + 'px');

  await sleep(400);
  const sized = JSON.parse(fs.readFileSync(SETTINGS_FILE, 'utf8')).overlay;
  check('缩放后的窗口尺寸写入设置（重开恢复同样大小）',
    sized.width === bigBounds.width && sized.height === bigBounds.height,
    JSON.stringify({ saved: [sized.width, sized.height], actual: [bigBounds.width, bigBounds.height] }));

  Windows.setOverlayScale(1);
  await sleep(500);

  /* 5. 穿透开关 + 编辑态 */

  console.log('\n穿透与编辑态');
  const ignoreCalls = [];
  const originalIgnore = win.setIgnoreMouseEvents.bind(win);
  win.setIgnoreMouseEvents = (flag, options) => {
    ignoreCalls.push({ flag, options });
    return originalIgnore(flag, options);
  };

  Windows.setEditing(true);
  check('进入编辑态: 关闭穿透 (false, forward:true)',
    ignoreCalls.length > 0 && ignoreCalls[0].flag === false &&
    ignoreCalls[0].options && ignoreCalls[0].options.forward === true,
    JSON.stringify(ignoreCalls[0]));
  check('编辑态可聚焦', win.isFocusable() === true);

  const editingReady = await waitFor(() => win.webContents.executeJavaScript(
    "document.getElementById('overlay-root').classList.contains('editing')"
  ), 5000);
  check('渲染层进入编辑模式（编辑栏出现）', editingReady === true);

  const editSnap = await win.webContents.executeJavaScript(`(async () => {
    await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
    const track = document.getElementById('track');
    const locked = track.querySelector('.step.locked');
    const pointer = document.getElementById('pointer');
    const pr = pointer.getBoundingClientRect();
    const sr = locked ? locked.getBoundingClientRect() : null;
    return {
      alignError: sr ? Math.abs((sr.left + sr.width / 2) - (pr.left + pr.width / 2)) : -1,
      barVisible: getComputedStyle(document.getElementById('edit-bar')).display !== 'none',
      topDisplay: getComputedStyle(document.querySelector('.panel-top')).display,
      controlsDisplay: getComputedStyle(document.getElementById('overlay-controls')).display,
      revealDisplay: getComputedStyle(document.getElementById('btn-lock-reveal')).display
    };
  })()`);
  check('编辑态编辑栏可见', editSnap.barVisible === true);
  check('编辑态顶栏与控制按钮可见、锁头浮钮隐藏',
    editSnap.topDisplay !== 'none' && editSnap.controlsDisplay !== 'none' &&
    editSnap.revealDisplay === 'none', JSON.stringify(editSnap));
  check('编辑态高度变化后仍对齐（误差 < 1px）', editSnap.alignError >= 0 && editSnap.alignError < 1,
    '误差 ' + editSnap.alignError.toFixed(2) + 'px');

  await win.webContents.executeJavaScript("document.getElementById('btn-lock-toggle').click(); true");
  const lockedAgain = await waitFor(() => Windows.getStatus().editing === false, 5000);
  check('点悬浮窗锁头回到锁定态', lockedAgain === true);
  const lastIgnore = ignoreCalls[ignoreCalls.length - 1];
  check('锁定后恢复穿透 (true, forward:true)',
    lastIgnore && lastIgnore.flag === true && lastIgnore.options && lastIgnore.options.forward === true,
    JSON.stringify(lastIgnore));
  check('锁定后不可聚焦', win.isFocusable() === false);

  // 背景透明度 0 + 锁定: 只保留技能轨道, 所有控制按钮隐藏
  await sleep(250);
  const bgClear = await win.webContents.executeJavaScript(`(() => {
    const root = document.getElementById('overlay-root');
    const top = document.querySelector('.panel-top');
    const controls = document.getElementById('overlay-controls');
    const status = document.getElementById('play-status');
    const reveal = document.getElementById('btn-lock-reveal');
    const locked = document.querySelector('#track .step.locked');
    const label = document.getElementById('pointer-label');
    const viewport = document.getElementById('viewport');
    const arrowTop = document.querySelector('#pointer .pointer-arrow-top');
    const arrowBottom = document.querySelector('#pointer .pointer-arrow-bottom');
    const nextStep = document.querySelector('.step.next');
    const nextConnector = nextStep ? getComputedStyle(nextStep, '::before') : null;
    const nextTopMarker = nextStep ? getComputedStyle(nextStep, '::after') : null;
    const sr = locked.getBoundingClientRect();
    const lr = label.getBoundingClientRect();
    const vr = viewport.getBoundingClientRect();
    const atr = arrowTop ? arrowTop.getBoundingClientRect() : null;
    const abr = arrowBottom ? arrowBottom.getBoundingClientRect() : null;
    return {
      cls: root.classList.contains('bg-clear'),
      editing: root.classList.contains('editing'),
      topDisplay: getComputedStyle(top).display,
      controlsDisplay: getComputedStyle(controls).display,
      statusDisplay: getComputedStyle(status).display,
      revealDisplay: getComputedStyle(reveal).display,
      labelGapAboveCard: sr.top - lr.bottom,
      labelTopInViewport: lr.top - vr.top,
      arrowTopGap: atr ? sr.top - atr.bottom : -1,
      arrowBottomGap: abr ? abr.top - sr.bottom : -1,
      nextConnector: nextConnector ? {
        content: nextConnector.content,
        borderLeftWidth: nextConnector.borderLeftWidth,
        borderLeftColor: nextConnector.borderLeftColor,
        filter: nextConnector.filter
      } : null,
      nextTopMarkerRemoved: !!nextTopMarker && nextTopMarker.content === 'none',
      nextBadgeRemoved: !document.querySelector('.step-next-badge')
    };
  })()`);
  check('背景全透明且锁定时只保留技能模块（顶栏/控制/状态条隐藏）',
    bgClear.cls && !bgClear.editing &&
    bgClear.topDisplay === 'none' && bgClear.controlsDisplay === 'none' &&
    bgClear.statusDisplay === 'none', JSON.stringify(bgClear));
  check('锁定态锁头默认不显示', bgClear.revealDisplay === 'none', JSON.stringify(bgClear));
  check('锁定态指针键帽仍贴合当前卡片上沿（不再跳到窗口顶部）',
    bgClear.labelGapAboveCard > 0 && bgClear.labelGapAboveCard <= 10 &&
    bgClear.labelTopInViewport >= 20,
    JSON.stringify({ gap: bgClear.labelGapAboveCard, top: bgClear.labelTopInViewport }));
  check('锁定态上下指针箭头仍紧贴当前卡片边缘',
    bgClear.arrowTopGap >= -5 && bgClear.arrowTopGap <= 10 &&
    bgClear.arrowBottomGap >= -5 && bgClear.arrowBottomGap <= 10,
    JSON.stringify({ topGap: bgClear.arrowTopGap, bottomGap: bgClear.arrowBottomGap }));
  check('锁定态卡片间向右小三角保持可见',
    bgClear.nextConnector && bgClear.nextConnector.content !== 'none' &&
    parseFloat(bgClear.nextConnector.borderLeftWidth) >= 5 &&
    bgClear.nextConnector.borderLeftColor !== 'rgba(170, 200, 240, 0.4)' &&
    (bgClear.nextConnector.filter.match(/drop-shadow/g) || []).length === 1 &&
    bgClear.nextTopMarkerRemoved && bgClear.nextBadgeRemoved,
    JSON.stringify(bgClear.nextConnector));

  // 锁定态: 鼠标停留不足 1 秒不显示; 满 1 秒出现锁头并临时接管点击; 移出后恢复穿透
  await win.webContents.executeJavaScript(
    "document.getElementById('overlay-root').dispatchEvent(new MouseEvent('mouseenter')); true");
  await sleep(400);
  const revealEarly = await win.webContents.executeJavaScript(`(() => ({
    on: document.getElementById('overlay-root').classList.contains('lock-reveal-on'),
    display: getComputedStyle(document.getElementById('btn-lock-reveal')).display
  }))()`);
  check('停留不足 1 秒不显示锁头',
    revealEarly.on === false && revealEarly.display === 'none', JSON.stringify(revealEarly));

  const revealReady = await waitFor(async () => {
    const snap = await win.webContents.executeJavaScript(`(() => {
      const reveal = document.getElementById('btn-lock-reveal');
      return {
        on: document.getElementById('overlay-root').classList.contains('lock-reveal-on'),
        display: getComputedStyle(reveal).display,
        title: reveal.title
      };
    })()`);
    return snap.on && snap.display !== 'none' ? snap : null;
  }, 4000);
  await sleep(120);
  const revealIgnore = ignoreCalls[ignoreCalls.length - 1];
  check('悬停 1 秒显示锁头浮钮',
    !!revealReady && revealReady.display !== 'none' && revealReady.title.includes('F6'),
    JSON.stringify(revealReady));
  check('显示锁头后临时接管点击 (false, forward:true)',
    !!revealIgnore && revealIgnore.flag === false &&
    revealIgnore.options && revealIgnore.options.forward === true,
    JSON.stringify(revealIgnore));

  await win.webContents.executeJavaScript(
    "document.getElementById('overlay-root').dispatchEvent(new MouseEvent('mouseleave')); true");
  await waitFor(async () => {
    const hidden = await win.webContents.executeJavaScript(
      "!document.getElementById('overlay-root').classList.contains('lock-reveal-on')");
    const last = ignoreCalls[ignoreCalls.length - 1];
    return hidden && !!last && last.flag === true;
  }, 3000);
  const revealHidden = await win.webContents.executeJavaScript(
    "getComputedStyle(document.getElementById('btn-lock-reveal')).display === 'none'");
  const leaveIgnore = ignoreCalls[ignoreCalls.length - 1];
  check('鼠标移出后锁头隐藏并恢复穿透',
    revealHidden === true && !!leaveIgnore && leaveIgnore.flag === true,
    JSON.stringify({ revealHidden, leaveIgnore }));

  await win.webContents.executeJavaScript(
    "document.getElementById('overlay-root').dispatchEvent(new MouseEvent('mouseenter')); true");
  const revealAgain = await waitFor(() => win.webContents.executeJavaScript(
    "document.getElementById('overlay-root').classList.contains('lock-reveal-on')"), 4000);
  await win.webContents.executeJavaScript(
    "document.getElementById('btn-lock-reveal').click(); true");
  const unlockedByReveal = await waitFor(() => Windows.getStatus().editing === true, 5000);
  check('点击锁头浮钮解锁（进入编辑态）',
    revealAgain === true && unlockedByReveal === true);
  Windows.setEditing(false);
  await sleep(200);

  // 锁定态没有可点按钮: F7 由主进程转发, 渲染层应发出 start 控制
  controlCalls.length = 0;
  win.webContents.send('axis:state', {
    state: 'idle', mode: 'timed', phase: 'loop', index: 0, total: 5, loop: true
  });
  await sleep(80);
  win.webContents.send('overlay:hotkey', { action: 'toggle-play' });
  await sleep(120);
  check('锁定态 F7 可开始播放',
    controlCalls.some(call => call.action === 'start'),
    JSON.stringify(controlCalls));

  // 初始快捷键角标: 播放 / 眼睛 / 锁头
  const badgeInit = await win.webContents.executeJavaScript(`(() => ({
    play: document.getElementById('oc-key-play').textContent,
    peek: document.getElementById('oc-key-peek').textContent,
    lock: document.getElementById('oc-key-lock').textContent
  }))()`);
  check('播放 / 眼睛 / 锁头显示快捷键角标（F7 / F5 / F6）',
    badgeInit.play === 'F7' && badgeInit.peek === 'F5' && badgeInit.lock === 'F6',
    JSON.stringify(badgeInit));

  // 设置里改成自定义快捷键后, 播放按钮提示与角标同步更新
  win.webContents.send('overlay:hotkey-config', { hotkey: 'Ctrl+F6', label: 'Ctrl+F6' });
  await sleep(120);
  const hotkeyPlay = await win.webContents.executeJavaScript(`({
    title: document.getElementById('btn-play').title,
    badge: document.getElementById('oc-key-play').textContent
  })`);
  check('播放按钮快捷键角标跟随自定义快捷键',
    hotkeyPlay.title.includes('Ctrl+F6') && hotkeyPlay.badge === 'Ctrl+F6',
    JSON.stringify(hotkeyPlay));

  win.webContents.send('overlay:hotkey-config', { action: 'lock', hotkey: 'Ctrl+F8', label: 'Ctrl+F8' });
  await sleep(120);
  const badgeLock = await win.webContents.executeJavaScript(`(() => ({
    badge: document.getElementById('oc-key-lock').textContent,
    title: document.getElementById('btn-lock-toggle').title
  }))()`);
  check('锁头角标随锁定快捷键实时更新',
    badgeLock.badge === 'Ctrl+F8' && badgeLock.title.includes('Ctrl+F8'),
    JSON.stringify(badgeLock));

  win.webContents.send('overlay:hotkey-config', { action: 'peek', hotkey: 'F9', label: 'F9' });
  await sleep(120);
  const badgePeek = await win.webContents.executeJavaScript(`(() => ({
    badge: document.getElementById('oc-key-peek').textContent,
    title: document.getElementById('btn-peek').title
  }))()`);
  check('眼睛角标随临时隐藏快捷键实时更新',
    badgePeek.badge === 'F9' && badgePeek.title.includes('F9'),
    JSON.stringify(badgePeek));

  win.webContents.send('overlay:hotkey', { action: 'toggle-peek' });
  await sleep(120);
  check('临时隐藏快捷键可切换内容显隐',
    await win.webContents.executeJavaScript(
      "document.getElementById('overlay-root').classList.contains('peek')"),
    'peek 未生效');
  win.webContents.send('overlay:hotkey', { action: 'toggle-peek' });
  await sleep(120);

  // 锁定快捷键: 主进程转发 toggle-lock → 解锁 → 再锁定
  win.webContents.send('overlay:hotkey', { action: 'toggle-lock' });
  await sleep(180);
  const hotkeyUnlocked = await win.webContents.executeJavaScript(
    "document.getElementById('overlay-root').classList.contains('editing')"
  );
  win.webContents.send('overlay:hotkey', { action: 'toggle-lock' });
  await sleep(180);
  const hotkeyRelocked = await win.webContents.executeJavaScript(
    "!document.getElementById('overlay-root').classList.contains('editing')"
  );
  check('锁定快捷键可解锁并重新锁定',
    hotkeyUnlocked === true && hotkeyRelocked === true,
    JSON.stringify({ hotkeyUnlocked, hotkeyRelocked }));

  /* 5.5 P2: 状态机模块 + 只读监听可用性 */

  console.log('\nP2 模块');
  check('uiohook-napi 在 Electron 主进程可加载', InputMonitor.available(),
    InputMonitor.status().error);
  check('默认识别键鼠（输入跟随开启）', Settings.get().inputFollow.enabled === true);
  check('默认不启用鼠标队伍栏切人', Settings.get().inputFollow.mouseSwitch.enabled === false);
  check('默认未提示过全屏提示（首次显示悬浮窗会提示一次）',
    Settings.get().overlay.fullscreenHint === false);
  check('主题底色默认写入 settings（薄雾）',
    /^#[0-9a-f]{6}$/i.test(Settings.get().theme.bg || ''),
    String(Settings.get().theme && Settings.get().theme.bg));
  check('默认键位映射存在（P3）', Settings.get().keymap.resonance === 'KeyE');
  check('默认重击长按 300ms（P3）', Settings.get().play.heavyHoldMs === 300);
  check('默认超时推进关闭（P3）', Settings.get().play.timeoutSec === 0);
  check('默认循环轴结束后立即继续（不插 3 秒倒计时）',
    Settings.get().play.loopCountdown === false);

  const rt = new AxisRuntime({ countdownMs: 20 });
  rt.load({
    team: AXIS.team,
    startupSteps: AXIS.startupSteps,
    loopSteps: AXIS.loopSteps
  });
  rt.start();
  await sleep(70);
  check('倒计时后进入 running', rt.state === 'running', rt.state);
  eq('状态机从启动轴开始', rt.phase, 'startup');
  rt.feed({ type: 'keydown', code: 'KeyE' });
  check('输入事件命中启动轴第 0 步并推进', rt.index === 1, 'index=' + rt.index);
  rt.dispose();

  /* 5.6 P2: 悬浮窗反馈（倒计时 / 等待 / 进度 / 按错 / 暂停） */

  console.log('\nP2 悬浮窗反馈');
  const sendAxis = (channel, payload) => win.webContents.send(channel, payload);

  sendAxis('axis:monitor', {
    requested: true, active: true, available: true, running: true,
    backend: 'uiohook-napi', mode: 'input', error: null
  });
  sendAxis('axis:state', {
    state: 'armed', phase: 'startup', index: 0, total: AXIS.startupSteps.length, loop: true,
    mode: 'input', remaining: 3, step: { input: 'KeyE' }
  });

  const armedPill = await waitFor(() => win.webContents.executeJavaScript(
    "document.getElementById('play-status').textContent"
  ), 2000);
  check('armed 显示 3-2-1 倒计时', /秒后开始/.test(armedPill || ''), armedPill);
  check('倒计时文案标明启动轴', /启动轴/.test(armedPill || ''), armedPill);

  const statusScrim = await win.webContents.executeJavaScript(
    "getComputedStyle(document.getElementById('play-status')).backgroundImage"
  );
  check('状态条使用局部 scrim（亮场景可读）',
    /linear-gradient/.test(statusScrim), statusScrim);

  sendAxis('axis:countdown', { remaining: 2 });
  const countdownText = await waitFor(() => win.webContents.executeJavaScript(
    "document.getElementById('play-status').textContent.includes('2 秒')"
  ), 2000);
  check('倒计时数字实时更新', countdownText === true);

  sendAxis('axis:state', {
    state: 'running', phase: 'startup', index: 0, total: AXIS.startupSteps.length, loop: true,
    mode: 'input', step: { input: 'KeyE' }
  });
  const runningPill = await waitFor(() => win.webContents.executeJavaScript(
    "document.getElementById('play-status').textContent"
  ), 2000);
  check('running 显示等待按键 + 只读监听',
    /等待/.test(runningPill || '') && /只读监听/.test(runningPill || ''), runningPill);
  check('running 文案标明启动轴', /启动轴/.test(runningPill || ''), runningPill);

  sendAxis('axis:state', {
    state: 'running', phase: 'startup', index: 0, total: AXIS.startupSteps.length, loop: true,
    mode: 'input', step: { input: 'KeyE', hint: '需先叠层' }
  });
  const hintPill = await waitFor(() => win.webContents.executeJavaScript(
    "document.getElementById('play-status').textContent"
  ), 2000);
  check('等待文案使用步骤提示',
    /等待 E/.test(hintPill || '') && /需先叠层/.test(hintPill || ''), hintPill);

  sendAxis('axis:progress', {
    from: 0, index: 1, phase: 'startup', matched: true, total: AXIS.startupSteps.length
  });
  const movedIndex = await waitFor(() => win.webContents.executeJavaScript(`(() => {
    const el = document.querySelector('#track .step.locked');
    return el ? { phase: el.dataset.phase, index: Number(el.dataset.index) } : null;
  })()`), 4000);
  eq('进度事件把指针推到启动轴第 1 步', movedIndex, { phase: 'startup', index: 1 });

  // 启动轴结束 → 循环轴第 0 步（DOM 下标偏移启动段长度）
  sendAxis('axis:progress', {
    from: 1, index: 0, phase: 'loop', fromPhase: 'startup', phaseChanged: true,
    matched: true, total: AXIS.loopSteps.length
  });
  const loopIndex = await waitFor(() => win.webContents.executeJavaScript(`(() => {
    const el = document.querySelector('#track .step.locked');
    return el ? { phase: el.dataset.phase, index: Number(el.dataset.index) } : null;
  })()`), 4000);
  eq('启动轴结束后指针进入循环段', loopIndex, { phase: 'loop', index: 0 });

  const loopChrome = await win.webContents.executeJavaScript(`({
    chip: document.getElementById('phase-chip').textContent,
    progress: document.getElementById('phase-progress').textContent
  })`);
  eq('阶段徽标切换为循环', loopChrome.chip, '循环 ↻');
  eq('循环轴进度重新从 1 开始', loopChrome.progress, '1 / 3');

  sendAxis('axis:warning', { kind: 'mismatch', message: '按错啦 · 应等待 E' });
  await sleep(60);
  const shaking = await win.webContents.executeJavaScript(
    "document.getElementById('pointer').classList.contains('shake')"
  );
  check('按错时指针抖动反馈', shaking === true);
  const warnPill = await win.webContents.executeJavaScript(
    "document.getElementById('play-status').textContent"
  );
  check('按错提示文案可见', /按错/.test(warnPill || ''), warnPill);

  sendAxis('axis:state', {
    state: 'paused', phase: 'loop', index: 2, total: AXIS.loopSteps.length, loop: true,
    mode: 'timed', step: { input: 'KeyE' }
  });
  const playText = await waitFor(() => win.webContents.executeJavaScript(
    "document.getElementById('btn-play').textContent"
  ), 2000);
  check('暂停后按钮显示继续', /继续/.test(playText || ''), playText);

  // P3: 临时隐藏快捷键（默认 F5，可自定义）切换内容显隐
  sendAxis('overlay:hotkey', { action: 'toggle-peek' });
  await sleep(80);
  check('临时隐藏快捷键切换后悬浮窗进入临时隐藏',
    await win.webContents.executeJavaScript(
      "document.getElementById('overlay-root').classList.contains('peek')"
    ) === true);

  // 等 0.15s 透明度过渡结束: 内容必须完全透明, 不能残留鬼影
  await sleep(320);
  const peekSnap = await win.webContents.executeJavaScript(`({
    track: getComputedStyle(document.getElementById('track')).opacity,
    pointer: getComputedStyle(document.getElementById('pointer')).opacity,
    panel: getComputedStyle(document.querySelector('.overlay-panel')).backgroundColor,
    shadow: getComputedStyle(document.querySelector('.overlay-panel')).boxShadow
  })`);
  eq('临时隐藏时内容完全透明（opacity 0）', peekSnap.track, '0');
  eq('临时隐藏时指针完全透明（opacity 0）', peekSnap.pointer, '0');
  eq('临时隐藏时面板无底色', peekSnap.panel, 'rgba(0, 0, 0, 0)');
  eq('临时隐藏时面板无投影', peekSnap.shadow, 'none');

  sendAxis('overlay:hotkey', { action: 'toggle-peek' });
  await sleep(80);
  check('再次按临时隐藏快捷键恢复显示',
    await win.webContents.executeJavaScript(
      "document.getElementById('overlay-root').classList.contains('peek')"
    ) === false);

  sendAxis('axis:state', {
    state: 'idle', phase: 'startup', index: 0, total: AXIS.startupSteps.length, loop: true,
    mode: 'timed', step: null
  });
  await sleep(120);

  /* 6. 设置落盘（含钳制） */

  console.log('\n设置落盘');
  await win.webContents.executeJavaScript(
    "window.overlayAPI.saveSettings({ bgAlpha: 0.25, contentAlpha: 0.5, pointerAlpha: 0.9, pointerRatio: 0.05, scale: 9, animation: false, showCharName: false }); true"
  );
  await sleep(400);

  let saved = null;
  try {
    saved = JSON.parse(fs.readFileSync(SETTINGS_FILE, 'utf8')).overlay;
  } catch (err) {
    check('overlay-settings.json 已写入', false, err.message);
  }
  if (saved) {
    check('overlay-settings.json 已写入', true);
    eq('bgAlpha 落盘', saved.bgAlpha, 0.25);
    eq('contentAlpha 落盘', saved.contentAlpha, 0.5);
    eq('pointerAlpha 落盘', saved.pointerAlpha, 0.9);
    eq('pointerRatio 下限钳制为 0.2', saved.pointerRatio, 0.2);
    eq('scale 上限钳制为 1.5', saved.scale, 1.5);
    eq('animation 落盘', saved.animation, false);
    eq('showCharName 落盘', saved.showCharName, false);
  }

  check('关闭动画类名同步到悬浮窗',
    await win.webContents.executeJavaScript(
      "document.getElementById('overlay-root').classList.contains('no-anim')"
    ) === true);
  check('隐藏角色名类名同步到悬浮窗',
    await win.webContents.executeJavaScript(
      "document.getElementById('overlay-root').classList.contains('hide-char-name')"
    ) === true);

  const panelAfter = await win.webContents.executeJavaScript(
    "getComputedStyle(document.querySelector('.overlay-panel')).backgroundColor"
  );
  const panelAfterAlpha = Number((String(panelAfter).match(/^rgba\(13, 15, 26, ([\d.]+)\)$/) || [])[1]);
  check('背景滑杆 0.25 → 整块面板 alpha 0.25',
    Math.abs(panelAfterAlpha - 0.25) < 0.01, panelAfter);

  await win.webContents.executeJavaScript(
    "window.overlayAPI.saveSettings({ contentAlpha: 0, pointerAlpha: 0 }); true"
  );
  await sleep(350);
  const zeroSaved = JSON.parse(fs.readFileSync(SETTINGS_FILE, 'utf8')).overlay;
  eq('内容透明度最低档允许 0', zeroSaved.contentAlpha, 0);
  eq('指针透明度最低档允许 0', zeroSaved.pointerAlpha, 0);

  /* 6.5 玩家自定义外观（预留框架） */

  console.log('\n玩家自定义外观');
  await win.webContents.executeJavaScript(
    "window.overlayAPI.saveSettings({ appearance: { fontScale: 1.1, accent: '#ffcc00', hud: '#00ff88', cardRadius: 12, cardHeight: 80 } }); true"
  );
  await sleep(400);
  const look = await win.webContents.executeJavaScript(`(() => {
    const root = document.documentElement;
    const style = getComputedStyle(document.querySelector('#track .step'));
    return {
      fs: root.style.getPropertyValue('--fs-scale').trim(),
      accent: root.style.getPropertyValue('--accent').trim(),
      hud: root.style.getPropertyValue('--hud').trim(),
      radius: style.borderRadius,
      height: parseFloat(style.height)
    };
  })()`);
  check('外观配置写入 CSS 变量',
    look.fs === '1.1' && look.accent === '#ffcc00' && look.hud === '#00ff88',
    JSON.stringify(look));
  check('卡片圆角与高度跟随外观配置',
    look.radius === '12px' && Math.abs(look.height - 80) < 0.5,
    JSON.stringify(look));

  let lookSaved = null;
  try {
    lookSaved = JSON.parse(fs.readFileSync(SETTINGS_FILE, 'utf8')).overlay.appearance;
  } catch {}
  check('外观配置落盘到 overlay-settings.json',
    !!lookSaved && lookSaved.fontScale === 1.1 && lookSaved.accent === '#ffcc00',
    JSON.stringify(lookSaved));

  await win.webContents.executeJavaScript(
    "window.overlayAPI.saveSettings({ appearance: { fontScale: 1, accent: '', hud: '', cardRadius: 0, cardHeight: 0 } }); true"
  );
  await sleep(350);
  const resetLook = await win.webContents.executeJavaScript(`(() => {
    const root = document.documentElement;
    const style = getComputedStyle(document.querySelector('#track .step'));
    return {
      accent: root.style.getPropertyValue('--accent').trim(),
      height: parseFloat(style.height)
    };
  })()`);
  check('重置外观回到默认卡片高度',
    resetLook.accent === '' && Math.abs(resetLook.height - 74) < 0.5,
    JSON.stringify(resetLook));

  /* 7. 位置持久化 */

  console.log('\n位置持久化');
  const [x0, y0] = win.getPosition();
  win.setPosition(x0 + 20, y0 + 20);
  await sleep(800);
  // DPI 缩放会把移动量取整到物理像素，故以移动后的真实位置为准
  const [x1, y1] = win.getPosition();
  check('窗口确实移动了', x1 !== x0 || y1 !== y0, JSON.stringify({ from: [x0, y0], to: [x1, y1] }));
  let moved = null;
  try {
    moved = JSON.parse(fs.readFileSync(SETTINGS_FILE, 'utf8')).overlay;
  } catch {}
  check('移动后位置写入 x/y（与真实位置一致）',
    !!moved && moved.x === x1 && moved.y === y1,
    moved ? JSON.stringify({ x: moved.x, y: moved.y }) + ' 期望 ' + x1 + ',' + y1 : '文件缺失');

  const bounds1 = win.getBounds();
  const display = screen.getDisplayNearestPoint({
    x: Math.round(bounds1.x + bounds1.width / 2),
    y: Math.round(bounds1.y + bounds1.height / 2)
  });
  const displayKey = String(display.id);
  check('按显示器记忆位置（displayId + positions）',
    !!moved && moved.displayId === displayKey && !!moved.positions &&
    !!moved.positions[displayKey] &&
    moved.positions[displayKey].x === x1 && moved.positions[displayKey].y === y1,
    moved ? JSON.stringify({ displayId: moved.displayId, positions: moved.positions }) : '文件缺失');
  check('位置同时保存工作区比例与 scaleFactor',
    !!moved && !!moved.positions[displayKey] &&
    Number.isFinite(moved.positions[displayKey].rx) &&
    Number.isFinite(moved.positions[displayKey].ry) &&
    Number.isFinite(moved.positions[displayKey].scaleFactor),
    moved ? JSON.stringify(moved.positions[displayKey]) : '文件缺失');

  /* 7.5 1.0.1: 布局切换 / 倒计时环 / 切轴入口 */

  console.log('\n布局与倒计时（1.0.1）');
  const layoutSnap = await win.webContents.executeJavaScript(`(() => {
    const select = document.getElementById('layout-select');
    if (!select) return null;
    select.value = 'mini';
    select.dispatchEvent(new Event('change', { bubbles: true }));
    return {
      layout: document.getElementById('overlay-root').dataset.layout,
      options: select.options.length
    };
  })()`);
  check('布局可切换到极简', !!layoutSnap && layoutSnap.layout === 'mini', JSON.stringify(layoutSnap));
  check('布局提供三档选项', !!layoutSnap && layoutSnap.options === 3, JSON.stringify(layoutSnap));

  const miniSnap = await win.webContents.executeJavaScript(`(() => {
    const step = document.querySelector('#track .step');
    const track = document.getElementById('track');
    const thumb = step.querySelector('.thumb');
    const main = step.querySelector('.step-main');
    const ico = step.querySelector('.keycap-ico');
    return {
      height: parseFloat(getComputedStyle(step).height),
      gap: getComputedStyle(track).getPropertyValue('--step-gap').trim(),
      thumbShown: !!thumb && getComputedStyle(thumb).display !== 'none',
      textHidden: !main || getComputedStyle(main).display === 'none',
      hasKeyIcon: !!ico
    };
  })()`);
  check('极简布局只保留头像 + 按键图标',
    miniSnap.height <= 48.5 && miniSnap.gap === '16px' &&
    miniSnap.thumbShown && miniSnap.textHidden && miniSnap.hasKeyIcon,
    JSON.stringify(miniSnap));

  const selectRegion = await win.webContents.executeJavaScript(`(() => {
    const root = document.getElementById('overlay-root');
    const wasEditing = root.classList.contains('editing');
    root.classList.add('editing');
    const region = el => getComputedStyle(el).getPropertyValue('-webkit-app-region');
    const result = {
      axis: region(document.getElementById('axis-select')),
      layout: region(document.getElementById('layout-select'))
    };
    if (!wasEditing) root.classList.remove('editing');
    return result;
  })()`);
  check('切轴 / 布局下拉不在窗口拖动区（可点击）',
    selectRegion.axis === 'no-drag' && selectRegion.layout === 'no-drag', JSON.stringify(selectRegion));

  await win.webContents.executeJavaScript(`(() => {
    const select = document.getElementById('layout-select');
    select.value = 'track';
    select.dispatchEvent(new Event('change', { bubbles: true }));
    return true;
  })()`);

  /* 7.6 缩小态: 顶栏常驻下一步键帽 */

  console.log('\n缩小态下一步键帽');
  Windows.setCompact(true);
  await sleep(450);
  const compactSnap = await waitFor(() => win.webContents.executeJavaScript(`(() => {
    const key = document.getElementById('compact-key');
    const step = document.querySelector('#track .step.locked');
    const cardKey = step ? step.querySelector('.keycap') : null;
    return {
      compact: document.getElementById('overlay-root').classList.contains('compact'),
      display: key ? getComputedStyle(key).display : 'missing',
      text: key ? key.textContent.trim() : '',
      cardText: cardKey ? cardKey.textContent.trim() : ''
    };
  })()`), 3000);
  check('缩小态顶栏显示下一步键帽',
    !!compactSnap && compactSnap.compact && compactSnap.display !== 'none' && compactSnap.text.length > 0,
    JSON.stringify(compactSnap));
  check('缩小态键帽与当前步骤一致',
    !!compactSnap && compactSnap.text === compactSnap.cardText, JSON.stringify(compactSnap));

  Windows.setCompact(false);
  await sleep(450);
  const compactRestored = await win.webContents.executeJavaScript(`(() => {
    const key = document.getElementById('compact-key');
    return {
      compact: document.getElementById('overlay-root').classList.contains('compact'),
      display: key ? getComputedStyle(key).display : 'missing'
    };
  })()`);
  check('恢复窗口后隐藏缩小态键帽',
    compactRestored.compact === false && compactRestored.display === 'none',
    JSON.stringify(compactRestored));

  sendAxis('axis:state', {
    state: 'armed', phase: 'loop', index: 0, total: AXIS.loopSteps.length, loop: true,
    mode: 'timed', remaining: 3, step: null
  });
  sendAxis('axis:countdown', { remaining: 2, total: 3 });
  // IPC 与 executeJavaScript 的投递顺序不保证固定, 轮询到圆环数字真正变为 2 再断言
  const ring = await waitFor(async () => {
    const snap = await win.webContents.executeJavaScript(`(() => {
      const el = document.getElementById('countdown-ring');
      return {
        on: !!(el && el.classList.contains('on')),
        num: document.getElementById('countdown-num').textContent,
        progress: el ? getComputedStyle(el).getPropertyValue('--cd-progress').trim() : ''
      };
    })()`);
    return snap && snap.num === '2' ? snap : null;
  }, 2500);
  check('armed 时显示倒计时圆环', !!ring && ring.on === true, JSON.stringify(ring));
  check('圆环数字跟随剩余秒数', !!ring && ring.num === '2', JSON.stringify(ring));

  const axisUi = await win.webContents.executeJavaScript(`({
    hasSelect: !!document.getElementById('axis-select'),
    defaultOption: document.getElementById('axis-select') ? document.getElementById('axis-select').value : null,
    hasRestart: !!document.getElementById('btn-restart'),
    hasSound: !!document.getElementById('btn-sound')
  })`);
  check('悬浮窗内提供切轴下拉', axisUi.hasSelect === true && axisUi.defaultOption === '', JSON.stringify(axisUi));
  check('提供回到开头与提示音按钮', axisUi.hasRestart && axisUi.hasSound, JSON.stringify(axisUi));

  sendAxis('axis:state', {
    state: 'running', phase: 'loop', index: 0, total: AXIS.loopSteps.length, loop: true,
    mode: 'timed', step: null
  });
  const ringHidden = await waitFor(() => win.webContents.executeJavaScript(
    "!document.getElementById('countdown-ring').classList.contains('on')"
  ), 2000);
  check('运行中隐藏倒计时圆环', ringHidden === true);

  /* 7.5 操作录制面板 */

  console.log('\n操作录制面板');
  sendAxis('record:state', {
    recording: true,
    startedAt: Date.now(),
    elapsedMs: 0,
    slot: 2,
    charId: AXIS.team[1],
    team: AXIS.team,
    count: 2,
    recent: [
      { type: 'skill', charId: AXIS.team[1], action: 'resonance', duration: 1.2 },
      { type: 'switch', to: AXIS.team[0], duration: 0.5 }
    ],
    hint: ''
  });
  const recordSnap = await waitFor(() => win.webContents.executeJavaScript(`(() => {
    const panel = document.getElementById('record-panel');
    const root = document.getElementById('overlay-root');
    if (!panel || panel.hidden) return null;
    const alphaOf = color => {
      const m = String(color).match(/rgba?\\(([^)]+)\\)/);
      if (!m) return 0;
      const parts = m[1].split(',').map(Number);
      return parts.length > 3 ? parts[3] : 1;
    };
    return {
      recording: root.classList.contains('recording'),
      count: document.getElementById('record-count').textContent,
      chips: document.querySelectorAll('#record-steps .record-chip').length,
      slot: document.getElementById('record-slot').textContent,
      stopText: document.getElementById('record-stop').textContent,
      hint: document.getElementById('record-hint').textContent,
      panelAlpha: alphaOf(getComputedStyle(panel).backgroundColor),
      trackHidden: getComputedStyle(document.getElementById('viewport')).display === 'none'
    };
  })()`), 3000);
  check('录制状态显示录制面板', !!recordSnap && recordSnap.recording === true, JSON.stringify(recordSnap));
  check('录制面板显示步数与最近操作',
    !!recordSnap && recordSnap.count === '2 步' && recordSnap.chips === 2, JSON.stringify(recordSnap));
  check('录制面板显示当前号位', !!recordSnap && recordSnap.slot === '2', JSON.stringify(recordSnap));
  check('录制时隐藏轨道与播放栏', !!recordSnap && recordSnap.trackHidden === true, JSON.stringify(recordSnap));
  check('录制面板提供停止按钮', !!recordSnap && /停止/.test(recordSnap.stopText), JSON.stringify(recordSnap));
  check('录制面板自带深色底板（亮色画面可读）',
    !!recordSnap && recordSnap.panelAlpha >= 0.6, JSON.stringify(recordSnap));
  check('录制面板提示 F9 停止', !!recordSnap && /F9/.test(recordSnap.hint), JSON.stringify(recordSnap));

  sendAxis('record:state', { recording: false, count: 0, team: AXIS.team, recent: [], hint: '' });
  const recordHidden = await waitFor(() => win.webContents.executeJavaScript(
    "document.getElementById('record-panel').hidden === true && !document.getElementById('overlay-root').classList.contains('recording')"
  ), 3000);
  check('停止后自动收起录制面板', recordHidden === true);

  /* 7.7 极简布局: 跳跃空格 / 闪避左 Shift 键帽图标 */

  console.log('\n闪避 / 跳跃键帽图标');
  Windows.updateAxis({
    name: '键帽图标测试',
    team: AXIS.team,
    startupSteps: [
      { type: 'skill', charId: AXIS.team[0], action: 'jump' },
      { type: 'skill', charId: AXIS.team[0], action: 'dodge' }
    ],
    loopSteps: [{ type: 'skill', charId: AXIS.team[0], action: 'resonance' }]
  });
  await win.webContents.executeJavaScript(`(() => {
    const select = document.getElementById('layout-select');
    select.value = 'mini';
    select.dispatchEvent(new Event('change', { bubbles: true }));
    return true;
  })()`);
  const keySnap = await waitFor(() => win.webContents.executeJavaScript(`(() => {
    const steps = [...document.querySelectorAll('#track .step')];
    if (steps.length < 2) return null;
    const icons = steps.slice(0, 2).map(step => {
      const img = step.querySelector('.keycap-ico');
      const keycap = step.querySelector('.keycap');
      if (!img) return null;
      const rect = img.getBoundingClientRect();
      return {
        src: img.getAttribute('src') || '',
        loaded: img.complete && img.naturalWidth > 0,
        width: Math.round(rect.width),
        height: Math.round(rect.height),
        text: keycap ? keycap.textContent.trim() : ''
      };
    });
    return icons.every(icon => icon && icon.loaded && icon.width > 0) ? icons : null;
  })()`), 4000);
  check('极简布局跳跃步显示空格键帽图标',
    !!keySnap && /assets\/icons\/keys\/key-space\.png/.test(keySnap[0].src) &&
    keySnap[0].loaded && keySnap[0].text === '空格',
    JSON.stringify(keySnap));
  check('极简布局闪避步显示左 Shift 键帽图标',
    !!keySnap && /assets\/icons\/keys\/key-shift\.png/.test(keySnap[1].src) &&
    keySnap[1].loaded && keySnap[1].text === 'Shift / RMB',
    JSON.stringify(keySnap));
  check('宽键帽保持原始比例渲染（不再压成小方块）',
    !!keySnap && keySnap[0].width > keySnap[0].height * 1.5 &&
    keySnap[1].width > keySnap[1].height * 1.5,
    JSON.stringify(keySnap));
  await win.webContents.executeJavaScript(`(() => {
    const select = document.getElementById('layout-select');
    select.value = 'track';
    select.dispatchEvent(new Event('change', { bubbles: true }));
    return true;
  })()`);

  /* 7.8 长轴窗口化: 200 步只渲染当前附近卡片 */

  console.log('\n悬浮窗长轴窗口化');
  const longSteps = [];
  for (let i = 0; i < 200; i += 1) {
    longSteps.push({ type: 'skill', charId: AXIS.team[i % 3], action: i % 2 ? 'resonance' : 'normal' });
  }
  Windows.updateAxis({ name: '长轴窗口化测试', team: AXIS.team, startupSteps: [], loopSteps: longSteps });
  const longSnap = await waitFor(() => win.webContents.executeJavaScript(`(() => {
    const all = [...document.querySelectorAll('#track .step')];
    const locked = document.querySelector('#track .step.locked');
    if (!all.length || !locked) return null;
    return {
      count: all.length,
      lockedGi: locked.dataset.gi,
      hasZero: !!document.querySelector('#track .step[data-gi="0"]')
    };
  })()`), 4000);
  check('200 步长轴只渲染当前附近卡片（≤49 张）',
    !!longSnap && longSnap.count > 0 && longSnap.count <= 49 && longSnap.lockedGi === '0',
    JSON.stringify(longSnap));
  sendAxis('axis:state', {
    state: 'running', phase: 'loop', index: 100, total: 200, loop: true, mode: 'input', step: null
  });
  const shiftedSnap = await waitFor(() => win.webContents.executeJavaScript(`(() => {
    const locked = document.querySelector('#track .step.locked');
    if (!locked || locked.dataset.gi !== '100') return null;
    return {
      count: document.querySelectorAll('#track .step').length,
      lockedGi: locked.dataset.gi,
      hasZero: !!document.querySelector('#track .step[data-gi="0"]'),
      has100: !!document.querySelector('#track .step[data-gi="100"]')
    };
  })()`), 4000);
  check('跳到第 101 步时窗口重建到目标附近并移除旧卡片',
    !!shiftedSnap && shiftedSnap.count <= 49 && shiftedSnap.has100 && !shiftedSnap.hasZero,
    JSON.stringify(shiftedSnap));
  sendAxis('axis:progress', { from: 100, index: 101, phase: 'loop', matched: true, total: 200 });
  const stepSnap = await waitFor(() => win.webContents.executeJavaScript(`(() => {
    const locked = document.querySelector('#track .step.locked');
    const next = document.querySelector('#track .step.next');
    return locked && next && locked.dataset.gi === '101' && next.dataset.gi === '102'
      ? { locked: locked.dataset.gi, next: next.dataset.gi } : null;
  })()`), 3000);
  check('窗口内相邻步骤正常切换锁定 / 下一步高亮',
    stepSnap !== null, JSON.stringify(stepSnap));

  /* 8. 悬浮窗内自解锁 / 关闭 */

  console.log('\n悬浮窗内自解锁与关闭');
  Windows.setEditing(false);
  await sleep(200);
  await win.webContents.executeJavaScript(
    "document.getElementById('overlay-root').dispatchEvent(new MouseEvent('mouseenter')); true");
  await waitFor(() => win.webContents.executeJavaScript(
    "document.getElementById('overlay-root').classList.contains('lock-reveal-on')"), 4000);
  await win.webContents.executeJavaScript("document.getElementById('btn-lock-reveal').click(); true");
  const unlockedByOverlay = await waitFor(() => Windows.getStatus().editing === true, 5000);
  check('点悬浮窗锁头可解锁（进入编辑态）', unlockedByOverlay === true);

  Windows.setEditing(false);
  await sleep(200);
  Windows.setInteractive(true);
  let lastIgnoreCall = ignoreCalls[ignoreCalls.length - 1];
  check('锁定态悬停控制按钮时临时接管点击',
    !!lastIgnoreCall && lastIgnoreCall.flag === false, JSON.stringify(lastIgnoreCall));
  Windows.setInteractive(false);
  lastIgnoreCall = ignoreCalls[ignoreCalls.length - 1];
  check('移出控制按钮后恢复穿透',
    !!lastIgnoreCall && lastIgnoreCall.flag === true, JSON.stringify(lastIgnoreCall));

  // 退出编辑一律回到穿透锁定态（悬停接管只属于锁定态）
  Windows.setInteractive(true);
  Windows.setEditing(true);
  await sleep(120);
  Windows.setEditing(false);
  await sleep(120);
  lastIgnoreCall = ignoreCalls[ignoreCalls.length - 1];
  check('退出编辑后回到锁定穿透态',
    !!lastIgnoreCall && lastIgnoreCall.flag === true &&
    Windows.getStatus().interactive === false, JSON.stringify(lastIgnoreCall));
  Windows.setInteractive(false);

  await win.webContents.executeJavaScript("document.getElementById('btn-overlay-close').click(); true");
  const closedByOverlay = await waitFor(() => Windows.getStatus().visible === false, 5000);
  check('点悬浮窗 X 可关闭悬浮窗', closedByOverlay === true);
  check('关闭后回到锁定态', Windows.getStatus().editing === false);

  const recycled = await waitFor(() => Windows.getOverlayWindow() === null, 5000);
  check('隐藏后空闲超时回收销毁悬浮窗窗口', recycled === true);
  Windows.showOverlay(AXIS);
  const recreated = await waitFor(() => {
    const w = Windows.getOverlayWindow();
    return w && !w.isDestroyed() && w !== win ? w : null;
  }, 5000);
  check('再次显示可重新创建悬浮窗', !!recreated);
  if (recreated) Windows.closeOverlay();

  /* 9. 收尾 */

  try { backend.server.close(); } catch {}
}

/* ---------- IPC 薄封装（与 desktop/main.js 的 overlay 段一致） ---------- */

function registerIpc(Windows, Settings) {
  const clamp = (v, min, max) => Math.min(Math.max(v, min), max);

  ipcMain.handle('overlay:init', () => ({
    settings: Settings.get(),
    axis: Windows.getCurrentAxis(),
    editing: Windows.getStatus().editing
  }));

  // 悬浮窗快捷键初始值（渲染层用于播放按钮提示 / 右上角快捷键角标）
  ipcMain.handle('hotkey:get', (_event, action) => {
    const key = action === 'lock' ? 'F6' : (action === 'peek' ? 'F5' : 'F7');
    const name = action === 'lock' ? 'lock' : (action === 'peek' ? 'peek' : 'play');
    return {
      ok: true,
      action: name,
      hotkey: key, active: key, visible: true, label: key, defaultHotkey: key
    };
  });

  // 1.1.4: 悬浮窗内切换轴（测试环境无轴文件, 返回空列表）
  ipcMain.handle('overlay:list-axes', () => ({ ok: true, files: [] }));
  ipcMain.handle('overlay:switch-axis', () => ({ ok: false, error: '测试环境无轴文件' }));

  // F7 快捷键只验证渲染层是否发出控制指令, 不启动真实状态机
  ipcMain.handle('runtime:control', (_e, action, value) => {
    controlCalls.push({ action, value });
    return { ok: true };
  });
  ipcMain.handle('runtime:status', () => ({ state: 'idle' }));

  ipcMain.handle('overlay:set-editing', (_event, value) => Windows.setEditing(!!value));
  ipcMain.handle('overlay:set-interactive', (_event, value) => Windows.setInteractive(!!value));
  ipcMain.handle('overlay:set-compact', (_event, value) => Windows.setCompact(!!value));
  ipcMain.handle('overlay:set-scale', (_event, value) => Windows.setOverlayScale(value));
  ipcMain.handle('overlay:close', () => Windows.closeOverlay());

  ipcMain.handle('overlay:save-settings', (_event, patch) => {
    const p = patch && typeof patch === 'object' ? patch : {};
    const next = {};
    if (Number.isFinite(p.bgAlpha)) next.bgAlpha = clamp(p.bgAlpha, 0, 1);
    if (Number.isFinite(p.contentAlpha)) next.contentAlpha = clamp(p.contentAlpha, 0, 1);
    if (Number.isFinite(p.pointerAlpha)) next.pointerAlpha = clamp(p.pointerAlpha, 0, 1);
    if (Number.isFinite(p.pointerRatio)) next.pointerRatio = clamp(p.pointerRatio, 0.2, 0.4);
    if (Number.isFinite(p.scale)) next.scale = clamp(p.scale, 0.8, 1.5);
    if (typeof p.animation === 'boolean') next.animation = p.animation;
    if (typeof p.showCharName === 'boolean') next.showCharName = p.showCharName;
    if (p.appearance && typeof p.appearance === 'object') next.appearance = p.appearance;

    const saved = Settings.patch({ overlay: next }).overlay;
    const overlay = Windows.getOverlayWindow();
    if (overlay && !overlay.isDestroyed()) {
      overlay.webContents.send('overlay:settings', saved);
    }
    return saved;
  });
}

/* ---------- 辅助 ---------- */

function waitFor(fn, timeout = 8000, interval = 120) {
  const started = Date.now();
  return (async () => {
    while (Date.now() - started < timeout) {
      try {
        const value = await fn();
        if (value) return value;
      } catch {}
      await sleep(interval);
    }
    return null;
  })();
}

/* ---------- 启动 ---------- */

const watchdog = setTimeout(() => {
  console.error('\n✗ 测试超时（120s）');
  app.exit(1);
}, 120000);

app.whenReady()
  .then(main)
  .catch(err => {
    fail += 1;
    console.error('\n✗ 测试异常: ' + (err && err.stack ? err.stack : err));
  })
  .then(async () => {
    clearTimeout(watchdog);
    console.log('\n' + '-'.repeat(56));
    console.log('集成测试总计: ' + (pass + fail) + ' 项 · 通过 ' + pass + ' · 失败 ' + fail);
    if (fail) {
      console.log('失败项:');
      failures.forEach(name => console.log('  - ' + name));
    } else {
      console.log('全部通过');
    }
    console.log('临时目录: ' + TMP);
    console.log('-'.repeat(56));
    app.exit(fail ? 1 : 0);
  });
