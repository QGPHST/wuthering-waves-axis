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
const { spawn } = require('child_process');
const enableTestMotion = require('./enable-test-motion');

const ROOT = path.resolve(__dirname, '..', '..');
const SHOT_DIR = process.env.O16_SCREENSHOT_DIR ? path.resolve(process.env.O16_SCREENSHOT_DIR) : '';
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

/* ---------- UI-01: 完整滑轨相邻步骤三角连接几何审计 ---------- */

const LINK_AUDIT = `(() => {
  const root = document.getElementById('overlay-root');
  const track = document.getElementById('track');
  const layout = root.dataset.layout;
  const scale = (root.getBoundingClientRect().width || 980) / 980;
  const rectOf = el => {
    const r = el.getBoundingClientRect();
    return { l: r.left, t: r.top, r: r.right, b: r.bottom, w: r.width, h: r.height, cx: r.left + r.width / 2, cy: r.top + r.height / 2 };
  };
  const nextStep = el => {
    let n = el.nextElementSibling;
    while (n && !n.matches('.step, .step-ghost')) n = n.nextElementSibling;
    return n;
  };
  const links = [...track.querySelectorAll('[data-link]')].map(el => {
    const after = getComputedStyle(el, '::after');
    const before = getComputedStyle(el, '::before');
    const er = el.getBoundingClientRect();
    const left = parseFloat(after.left) || 0;
    const top = parseFloat(after.top) || 0;
    const w = parseFloat(after.width) || 0;
    const h = parseFloat(after.height) || 0;
    const target = nextStep(el);
    const tr = target ? rectOf(target) : null;
    const src = rectOf(el);
    const expectedCenterY = el.classList.contains('segment-divider') && tr
      ? (tr.t + tr.b) / 2
      : (src.t + src.b) / 2;
    const lx = er.left + (el.clientLeft * scale) + left * scale;
    const cy = er.top + (el.clientTop * scale) + top * scale;
    const rect = { l: lx, t: cy - (h * scale) / 2, r: lx + w * scale, b: cy + (h * scale) / 2, cx: lx + (w * scale) / 2, cy };
    return {
      link: el.dataset.link,
      node: el.classList.contains('segment-divider') ? 'divider' : (el.dataset.type || 'skill'),
      isGhost: el.classList.contains('step-ghost'),
      content: after.content,
      beforeContent: before.content,
      clip: after.clipPath || after.webkitClipPath || '',
      background: after.backgroundImage && after.backgroundImage !== 'none' ? after.backgroundImage : after.backgroundColor,
      backgroundColor: after.backgroundColor,
      design: { w, h },
      rect,
      source: src,
      target: tr,
      gapCenterX: tr ? (er.right + tr.l) / 2 : null,
      gapCenterError: tr ? Math.abs(rect.cx - (er.right + tr.l) / 2) : -1,
      centerError: Math.abs(rect.cy - expectedCenterY),
      inGap: !!(tr && rect.l >= er.right - 0.75 && rect.r <= tr.l + 0.75),
      hasNext: !!tr
    };
  });
  const stepBefore = [...track.querySelectorAll('.step')].map(el => getComputedStyle(el, '::before').content);
  const stepText = track.textContent || '';
  const visibleGhosts = [...track.querySelectorAll('.step-ghost')].filter(el => getComputedStyle(el).display !== 'none');
  return {
    layout,
    scale,
    linkCount: links.length,
    links,
    lockedLink: (() => {
      const locked = track.querySelector('.step.locked');
      const l = locked ? links.find(item => item.source.l === rectOf(locked).l) : null;
      return l ? l.link : '';
    })(),
    arrivingLink: (() => {
      const arriving = track.querySelector('.step-ghost.arriving');
      const l = arriving ? links.find(item => item.source.l === rectOf(arriving).l) : null;
      return l ? l.link : '';
    })(),
    lastGhostLinked: (() => {
      const ghosts = [...track.querySelectorAll('.step-ghost')];
      const last = ghosts[ghosts.length - 1];
      return !!(last && last.dataset.link);
    })(),
    oldBefore: stepBefore,
    noOldShaft: stepBefore.every(c => c === 'none'),
    noBadge: !track.querySelector('.step-next-badge'),
    noTextArrow: !/[▸▶➜➔]/.test(stepText) && !/→\\s*下一步/.test(stepText),
    ghostCount: visibleGhosts.length,
    divider: (() => {
      const d = track.querySelector('.segment-divider');
      if (!d) return null;
      return { link: d.dataset.link || '', after: getComputedStyle(d, '::after').content };
    })(),
    realLinks: [...track.querySelectorAll('.step[data-link], .step-ghost[data-link], .segment-divider[data-link]')]
      .map(el => el.className + '|' + (el.dataset.type || '') + '|' + el.dataset.index + '|' + el.dataset.ghost)
  };
})()`;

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
  win.webContents.setBackgroundThrottling(false);
  await enableTestMotion(win);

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
    const art = locked ? locked.querySelector('.step-art') : null;
    const keycap = locked ? locked.querySelector('.keycap') : null;
    const ar = art ? art.getBoundingClientRect() : null;
    const kr = keycap ? keycap.getBoundingClientRect() : null;
    const imgs = [...track.querySelectorAll('.step img')];
    const nextStep = track.querySelector('.step.next');
    const nextConnector = nextStep ? getComputedStyle(nextStep, '::before') : null;
    const nextTopMarker = nextStep ? getComputedStyle(nextStep, '::after') : null;
    const divider = track.querySelector('.segment-divider');
    const dividerAfter = divider ? getComputedStyle(divider, '::after') : null;
    return {
      stepCount: steps.length,
      ghostCount: track.querySelectorAll('.step-ghost').length,
      skin: root.dataset.skin,
      layout: root.dataset.layout,
      density: root.dataset.density,
      name: document.getElementById('axis-name').textContent,
      bgSlider: document.getElementById('slider-bg').value,
      bgLabel: document.getElementById('adj-bg-val').textContent,
      bgClear: root.classList.contains('bg-clear'),
      bgVar: root.style.getPropertyValue('--overlay-bg-alpha'),
      contentVar: root.style.getPropertyValue('--overlay-content-alpha'),
      pointerVar: root.style.getPropertyValue('--overlay-pointer-alpha'),
      panelBg: getComputedStyle(document.querySelector('.overlay-panel')).backgroundColor,
      topBg: getComputedStyle(document.getElementById('panel-top')).backgroundColor,
      topBgImage: getComputedStyle(document.getElementById('panel-top')).backgroundImage,
      statusBg: getComputedStyle(document.getElementById('play-status')).backgroundColor,
      statusBgImage: getComputedStyle(document.getElementById('play-status')).backgroundImage,
      bodyFont: getComputedStyle(document.body).fontFamily,
      pointerLabelDisplay: getComputedStyle(document.getElementById('pointer-label')).display,
      bodyBg: getComputedStyle(document.body).backgroundColor,
      lockedIndex: locked ? Number(locked.dataset.index) : -1,
      alignError: sr ? Math.abs((sr.left + sr.width / 2) - (pr.left + pr.width / 2)) : -1,
      columnError: ar && kr ? Math.abs((ar.left + ar.width / 2) - (kr.left + kr.width / 2)) : -1,
      artAboveKey: !!(ar && kr && ar.bottom <= kr.top + 2),
      keycap: keycap ? keycap.textContent.trim() : '',
      firstHint: locked && locked.querySelector('.step-hint') ? locked.querySelector('.step-hint').textContent : '',
      headChar: document.getElementById('head-char').textContent,
      headAction: document.getElementById('head-action').textContent,
      headNext: document.getElementById('head-next').textContent,
      headAvatar: document.getElementById('head-avatar-img').getAttribute('src') || '',
      imgTotal: imgs.length,
      lazyImgs: [...track.querySelectorAll('.step .art-face, .step .art-skill')]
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
      nextBadgeRemoved: !track.querySelector('.step-next-badge'),
      nextConnector: nextConnector ? { content: nextConnector.content } : null,
      nextTopMarkerRemoved: !!nextTopMarker && nextTopMarker.content === 'none',
      dividerConnector: dividerAfter ? dividerAfter.content : 'none'
    };
  })()`);

  eq('轴名渲染', snap.name, AXIS.name);
  eq('首次打开背景不透明度为 35%', snap.bgVar, '0.35');
  eq('默认背景调节条', [snap.bgSlider, snap.bgLabel, snap.bgClear], ['35', '35%', false]);
  eq('默认面板底色', snap.panelBg, 'rgba(13, 15, 26, 0.35)');
  eq('内容透明度变量 = 0.9', snap.contentVar, '0.9');
  eq('指针透明度变量 = 1', snap.pointerVar, '1');
  eq('默认皮肤为通用音乐弹窗风格', snap.skin, 'music');
  eq('顶栏不单独铺底色（跟随整面板背景滑杆）', snap.topBg, 'rgba(0, 0, 0, 0)');
  eq('状态条不单独铺底色（跟随整面板背景滑杆）', snap.statusBg, 'rgba(0, 0, 0, 0)');
  check('顶栏使用局部 scrim（亮场景可读）',
    /linear-gradient/.test(snap.topBgImage), snap.topBgImage);
  check('界面字体跟随主窗口 MiSans 栈',
    /MiSans/.test(snap.bodyFont), snap.bodyFont);
  check('顶栏显示当前角色与动作',
    snap.headChar === '吟霖' && snap.headAction === '共鸣技能' &&
    /yinlin\.png/.test(snap.headAvatar),
    JSON.stringify({ char: snap.headChar, action: snap.headAction, avatar: snap.headAvatar }));
  check('顶栏临近切人预告目标',
    snap.headNext === '下步切长离', snap.headNext);
  check('完整布局常规宽度 8 格', snap.layout === 'track' && snap.density === '8',
    JSON.stringify({ layout: snap.layout, density: snap.density }));
  check('当前模块图标在上、键帽在下且同列',
    snap.artAboveKey && snap.columnError >= 0 && snap.columnError < 1,
    JSON.stringify({ above: snap.artAboveKey, columnError: snap.columnError }));
  check('当前键帽不再重复显示独立指针标签',
    snap.pointerLabelDisplay === 'none' && snap.pointerArrowCount === 0,
    JSON.stringify({ label: snap.pointerLabelDisplay, arrows: snap.pointerArrowCount }));

  const hitArea = await win.webContents.executeJavaScript(`(() => {
    const s = getComputedStyle(document.getElementById('btn-peek'), '::after');
    return { top: parseFloat(s.top), bottom: parseFloat(s.bottom) };
  })()`);
  check('控制按钮热区上下各扩大 5px',
    hitArea.top <= -5 && hitArea.bottom <= -5, JSON.stringify(hitArea));
  eq('body 背景透明', snap.bodyBg, 'rgba(0, 0, 0, 0)');
  eq('默认进入可调态（根节点带 editing）', snap.editingClass, true);

  async function setBackground(alpha) {
    await win.webContents.executeJavaScript(`window.overlayAPI.saveSettings({ bgAlpha: ${alpha} })`);
    const synced = await waitFor(() => win.webContents.executeJavaScript(`(() => {
      const root = document.getElementById('overlay-root');
      return root.style.getPropertyValue('--overlay-bg-alpha') === '${alpha}' &&
        root.classList.contains('bg-clear') === ${alpha === 0} &&
        document.getElementById('slider-bg').value === '${alpha * 100}' &&
        document.getElementById('adj-bg-val').textContent === '${alpha * 100}%';
    })()`), 5000);
    check('背景设置与调节条同步 ' + alpha, synced);
    return win.webContents.executeJavaScript(
      "getComputedStyle(document.querySelector('.overlay-panel')).backgroundColor"
    );
  }

  eq('背景最低档完全透明（面板无底色）', await setBackground(0), 'rgba(13, 15, 26, 0)');

  // 窗口与面板等大：面板外阴影会被窗口边界裁成圆角外的残留色块，必须完全清除
  const cornerShadow = await win.webContents.executeJavaScript(`(() => {
    const root = document.getElementById('overlay-root');
    const panel = document.querySelector('.overlay-panel');
    const outerShadows = s => {
      if (!s || s === 'none') return [];
      return s.split(/,(?![^(]*\\))/).map(part => part.trim()).filter(part =>
        !/\\binset\\b/.test(part) && !/rgba?\\([^)]*,\\s*0\\)/.test(part));
    };
    const wasEditing = root.classList.contains('editing');
    const editing = outerShadows(getComputedStyle(panel).boxShadow).length;
    root.classList.remove('editing');
    const locked = outerShadows(getComputedStyle(panel).boxShadow).length;
    if (wasEditing) root.classList.add('editing');
    return { editing, locked, radius: parseFloat(getComputedStyle(panel).borderRadius) };
  })()`);
  check('面板圆角外无外阴影（可调态 / 锁定态都只保留内高光）',
    cornerShadow.editing === 0 && cornerShadow.locked === 0 && cornerShadow.radius >= 16,
    JSON.stringify(cornerShadow));
  const cornerShot = await win.webContents.capturePage();
  const cornerBitmap = cornerShot.toBitmap();
  const cornerSize = cornerShot.getSize();
  const cornerAlphaAt = (x, y) => cornerBitmap[(y * cornerSize.width + x) * 4 + 3];
  const cornerAlphas = [
    cornerAlphaAt(0, 0), cornerAlphaAt(cornerSize.width - 1, 0),
    cornerAlphaAt(0, cornerSize.height - 1), cornerAlphaAt(cornerSize.width - 1, cornerSize.height - 1)
  ];
  check('窗口四角完全透明（alpha = 0，无残留底色 / 投影色块）',
    cornerSize.width > 100 && cornerSize.height > 100 && cornerAlphas.every(a => a <= 1),
    JSON.stringify({ size: cornerSize, alphas: cornerAlphas }));

  const headerSafe = await win.webContents.executeJavaScript(`(() => {
    const root = document.getElementById('overlay-root');
    const top = document.querySelector('.panel-top');
    const progress = document.getElementById('phase-progress');
    const was = { editing: root.classList.contains('editing'), bgClear: root.classList.contains('bg-clear'), peek: root.classList.contains('peek') };
    root.classList.remove('bg-clear', 'peek', 'editing');
    const panel = document.querySelector('.overlay-panel').getBoundingClientRect();
    const pr = progress.getBoundingClientRect();
    const inset = panel.right - pr.right;
    const scale = panel.width / 980;
    if (was.editing) root.classList.add('editing');
    if (was.bgClear) root.classList.add('bg-clear');
    if (was.peek) root.classList.add('peek');
    return { inset, paddingRight: parseFloat(getComputedStyle(top).paddingRight), scale };
  })()`);
  check('右上角进度数字内收到圆角安全区（右侧留白 ≥ 16px 设计宽度）',
    headerSafe.scale > 0 && headerSafe.paddingRight >= 16 &&
    headerSafe.inset >= 16 * headerSafe.scale - 0.5,
    JSON.stringify(headerSafe));
  eq('启动轴与循环轴之间有分界标识', snap.dividerCount, 1);
  eq('待机时阶段徽标', snap.phaseChip, '待机');
  eq('待机进度停在启动轴第 1 步', snap.phaseProgress, '1 / 2');
  eq('锁定步为启动轴第 0 步', snap.lockedIndex, 0);
  eq('锁定卡片光圈使用导电属性色', snap.stepGlow, '#4a9eff');
  eq('指针颜色跟随当前卡片属性色', snap.pointerInk, '#4a9eff');
  check('指针与锁定步中心对齐（误差 < 1px）', snap.alignError >= 0 && snap.alignError < 1,
    '误差 ' + snap.alignError.toFixed(2) + 'px');
  eq('当前步骤键帽显示实际按键', snap.keycap, 'E');
  eq('步骤提示渲染到卡片', snap.firstHint, '需先叠层');
  const initialLinks = await win.webContents.executeJavaScript(LINK_AUDIT);
  check('步骤之间用右向小三角按顺序连接（无旧箭杆 / 顶部三角 / 文字箭头）',
    initialLinks.linkCount >= 4 && initialLinks.lockedLink === 'next' &&
    initialLinks.links.every(l => l.content !== 'none' && /polygon/.test(l.clip) &&
      l.hasNext && l.inGap && l.gapCenterError < 1.2 && l.centerError < 1.2) &&
    initialLinks.noOldShaft && initialLinks.noBadge && initialLinks.noTextArrow &&
    snap.nextTopMarkerRemoved && snap.dividerConnector !== 'none',
    JSON.stringify({ count: initialLinks.linkCount, locked: initialLinks.lockedLink,
      bad: initialLinks.links.filter(l => !(l.inGap && l.gapCenterError < 1.2 && l.centerError < 1.2)),
      old: initialLinks.noOldShaft, divider: initialLinks.divider }));
  check('轨道静止时不常驻 will-change 合成层（改用 2D translate）',
    snap.trackWillChange !== 'transform' && /^translate\(/.test(snap.trackTransform),
    JSON.stringify({ willChange: snap.trackWillChange, transform: snap.trackTransform }));
  check('步骤技能图 / 头像启用懒加载 / 异步解码', snap.lazyImgs === true);

  const imgsOk = await waitFor(() => win.webContents.executeJavaScript(`(() => {
    const imgs = [...document.querySelectorAll('#track .step img')]
      .filter(img => getComputedStyle(img).display !== 'none');
    return imgs.length >= 5 && imgs.every(i => i.complete && i.naturalWidth > 0);
  })()`), 8000);
  check('可见技能图标与头像全部加载成功', imgsOk === true);

  const iconBefore = await win.webContents.executeJavaScript(`(() => {
    const img = document.querySelector('#track .step .art-skill');
    return img ? img.getAttribute('src') : '';
  })()`);
  win.webContents.send('overlay:icon-style', 'action');
  const iconAction = await waitFor(() => win.webContents.executeJavaScript(`(() => {
    const img = document.querySelector('#track .step .art-skill');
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
    const img = document.querySelector('#track .step .art-skill');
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

  // 150% 缩放后编辑栏与调整面板不能溢出: 透明度 / 指针位置 / 缩放滑杆都要可操作
  Windows.setEditing(true);
  await sleep(300);
  const editFit = await win.webContents.executeJavaScript(`(() => {
    const panel = document.getElementById('overlay-panel');
    const bar = document.getElementById('edit-bar');
    const pr = panel.getBoundingClientRect();
    const adjustBtn = document.getElementById('btn-adjust');
    if (adjustBtn) adjustBtn.click();
    const adj = document.getElementById('adjust-panel');
    const adjVisible = !!adj && !adj.hidden && getComputedStyle(adj).display !== 'none';
    const ar = adj ? adj.getBoundingClientRect() : null;
    const ids = ['slider-bg', 'slider-content', 'slider-pointer', 'slider-ratio', 'slider-scale'];
    const sliders = ids.map(id => {
      const r = document.getElementById(id).getBoundingClientRect();
      return { id, left: Math.round(r.left), right: Math.round(r.right), width: Math.round(r.width) };
    });
    const pseudo = [...document.querySelectorAll('#track .step + .step, #track .segment-divider + .step')]
      .map(el => getComputedStyle(el, '::before').content);
    const linkPseudo = [...document.querySelectorAll('#track [data-link]')]
      .map(el => getComputedStyle(el, '::after').content);
    const name = getComputedStyle(document.getElementById('axis-name'));
    return {
      scrollWidth: bar.scrollWidth,
      clientWidth: bar.clientWidth,
      panelRight: Math.round(pr.right),
      panelBottom: Math.round(pr.bottom),
      adjustVisible: adjVisible,
      adjustRect: ar ? { right: Math.round(ar.right), bottom: Math.round(ar.bottom), left: Math.round(ar.left), top: Math.round(ar.top) } : null,
      adjustRight: ar ? Math.round(ar.right) : -1,
      adjustBottom: ar ? Math.round(ar.bottom) : -1,
      sliders,
      pseudo,
      linkPseudo,
      nameSize: parseFloat(name.fontSize),
      nameWeight: Number(name.fontWeight) || 0
    };
  })()`);
  Windows.setEditing(false);
  await sleep(200);
  check('放大后编辑栏不横向溢出（滑杆收进调整面板）',
    editFit.scrollWidth <= editFit.clientWidth + 1 && editFit.adjustVisible &&
    editFit.sliders.every(s => s.width > 0 && s.left >= editFit.adjustRect.left - 1 &&
      s.right <= editFit.adjustRight + 1) &&
    editFit.adjustRight <= editFit.panelRight + 1 && editFit.adjustBottom <= editFit.panelBottom + 1,
    JSON.stringify({ scrollWidth: editFit.scrollWidth, clientWidth: editFit.clientWidth,
      panelRight: editFit.panelRight, adjust: editFit.adjustRect, sliders: editFit.sliders }));
  check('放大后相邻步骤的小三角仍保留（无旧箭杆）',
    editFit.pseudo.length > 0 && editFit.pseudo.every(content => content === 'none') &&
    editFit.linkPseudo.length > 0 && editFit.linkPseudo.every(content => content !== 'none'),
    JSON.stringify({ before: editFit.pseudo, after: editFit.linkPseudo }));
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
    const pointer = document.getElementById('pointer');
    const nextStep = document.querySelector('.step.next');
    const nextConnector = nextStep ? getComputedStyle(nextStep, '::before') : null;
    const nextTopMarker = nextStep ? getComputedStyle(nextStep, '::after') : null;
    const sr = locked.getBoundingClientRect();
    const pr = pointer.getBoundingClientRect();
    const key = locked.querySelector('.keycap');
    const art = locked.querySelector('.step-art');
    const otherKey = nextStep ? nextStep.querySelector('.keycap') : null;
    return {
      cls: root.classList.contains('bg-clear'),
      editing: root.classList.contains('editing'),
      topDisplay: getComputedStyle(top).display,
      controlsDisplay: getComputedStyle(controls).display,
      statusDisplay: getComputedStyle(status).display,
      revealDisplay: getComputedStyle(reveal).display,
      pointerLabelDisplay: getComputedStyle(label).display,
      alignError: Math.abs((sr.left + sr.width / 2) - (pr.left + pr.width / 2)),
      lockedKeyBg: key ? getComputedStyle(key).backgroundImage : '',
      lockedKeyColor: key ? getComputedStyle(key).color : '',
      lockedArtBg: art ? getComputedStyle(art).backgroundImage : '',
      otherKeyBg: otherKey ? getComputedStyle(otherKey).backgroundColor : '',
      nextConnector: nextConnector ? { content: nextConnector.content } : null,
      nextTopMarkerRemoved: !!nextTopMarker && nextTopMarker.content === 'none',
      nextBadgeRemoved: !document.querySelector('.step-next-badge')
    };
  })()`);
  check('背景全透明且锁定时只保留技能模块（顶栏/控制/状态条隐藏）',
    bgClear.cls && !bgClear.editing &&
    bgClear.topDisplay === 'none' && bgClear.controlsDisplay === 'none' &&
    bgClear.statusDisplay === 'none', JSON.stringify(bgClear));
  check('锁定态锁头默认不显示', bgClear.revealDisplay === 'none', JSON.stringify(bgClear));
  check('锁定态指针中心仍对准当前卡片（误差 < 1px）',
    bgClear.alignError >= 0 && bgClear.alignError < 1 &&
    bgClear.pointerLabelDisplay === 'none',
    JSON.stringify({ error: bgClear.alignError, label: bgClear.pointerLabelDisplay }));
  check('全透明锁定态当前键帽仍为香槟金且模块自带暗底',
    /linear-gradient/.test(bgClear.lockedKeyBg) &&
    /rgb\(26, 22, 16\)/.test(bgClear.lockedKeyColor) &&
    /gradient/.test(bgClear.lockedArtBg) &&
    /rgba\(8, 12, 22/.test(bgClear.otherKeyBg),
    JSON.stringify({ keyBg: bgClear.lockedKeyBg, color: bgClear.lockedKeyColor,
      art: bgClear.lockedArtBg, other: bgClear.otherKeyBg }));
  const bgLinks = await win.webContents.executeJavaScript(LINK_AUDIT);
  check('锁定态步骤之间保留三角指向，当前到下一步为高亮金色',
    bgLinks.lockedLink === 'next' && bgLinks.linkCount >= 4 &&
    bgLinks.links.every(l => l.content !== 'none' && /polygon/.test(l.clip) && l.inGap) &&
    bgLinks.links.some(l => l.link === 'next') &&
    bgLinks.links.some(l => l.link === 'chain' && l.backgroundColor !==
      bgLinks.links.find(item => item.link === 'next').backgroundColor) &&
    bgClear.nextConnector && bgClear.nextConnector.content === 'none' &&
    bgClear.nextTopMarkerRemoved && bgClear.nextBadgeRemoved,
    JSON.stringify({ lockedLink: bgLinks.lockedLink, count: bgLinks.linkCount,
      colors: bgLinks.links.map(l => [l.link, l.backgroundColor]) }));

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
      const rr = reveal.getBoundingClientRect();
      const pr = document.querySelector('.overlay-panel').getBoundingClientRect();
      return {
        on: document.getElementById('overlay-root').classList.contains('lock-reveal-on'),
        display: getComputedStyle(reveal).display,
        title: reveal.title,
        centerError: Math.abs((rr.left + rr.width / 2) - (pr.left + pr.width / 2)),
        topInset: rr.top - pr.top,
        rightGap: pr.right - rr.right
      };
    })()`);
    return snap.on && snap.display !== 'none' ? snap : null;
  }, 4000);
  await sleep(120);
  const revealIgnore = ignoreCalls[ignoreCalls.length - 1];
  check('悬停 1 秒显示锁头浮钮，位置在顶部中央而非右上角',
    !!revealReady && revealReady.display !== 'none' && revealReady.title.includes('F6') &&
    revealReady.centerError < 1 && revealReady.topInset >= 0 && revealReady.rightGap > 200,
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

  eq('恢复默认背景', await setBackground(0.35), 'rgba(13, 15, 26, 0.35)');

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

  await win.webContents.executeJavaScript('window.overlayAPI.saveSettings({ appearance: { cardHeight: 60 } })');
  const compactCard = await waitFor(() => win.webContents.executeJavaScript(`(() => {
    const step = document.querySelector('#track .step.locked');
    const box = step.getBoundingClientRect();
    const art = step.querySelector('.step-art').getBoundingClientRect();
    const key = step.querySelector('.keycap').getBoundingClientRect();
    return Math.abs(box.height - 60) < 0.5 && art.top >= box.top && art.bottom <= key.top && key.bottom <= box.bottom;
  })()`), 2000);
  check('自定义 60px 卡片内图标与键帽不重叠、不越界', !!compactCard);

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
    resetLook.accent === '' && Math.abs(resetLook.height - 94) < 0.5,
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

  await sleep(240);
  const miniSnap = await win.webContents.executeJavaScript(`(() => {
    const modules = [...document.querySelectorAll('#track .step, #track .step-ghost')]
      .filter(el => getComputedStyle(el).display !== 'none');
    const locked = modules.find(el => el.classList.contains('locked'));
    const art = locked ? locked.querySelector('.step-art') : null;
    const face = locked ? locked.querySelector('.art-face') : null;
    const skill = locked ? locked.querySelector('.art-skill') : null;
    const info = locked ? locked.querySelector('.step-info') : null;
    const keycap = locked ? locked.querySelector('.keycap') : null;
    const previewSwitch = modules.find(el => !el.classList.contains('locked') && el.classList.contains('switch'));
    const previewSkill = modules.find(el => !el.classList.contains('locked') && el.classList.contains('skill'));
    return {
      visibleCount: modules.length,
      maxHeight: Math.max(...modules.map(el => el.getBoundingClientRect().height)),
      flexDir: locked ? getComputedStyle(locked).flexDirection : '',
      artShown: !!art && getComputedStyle(art).display !== 'none',
      faceShown: !!face && getComputedStyle(face).display !== 'none',
      skillHidden: !!skill && getComputedStyle(skill).display === 'none',
      infoHidden: !info || getComputedStyle(info).display === 'none',
      keyGold: keycap ? getComputedStyle(keycap).backgroundImage : '',
      keyColor: keycap ? getComputedStyle(keycap).color : '',
      previewSwitchFace: previewSwitch
        ? getComputedStyle(previewSwitch.querySelector('.art-face')).display !== 'none' : false,
      previewSkillArtHidden: previewSkill
        ? getComputedStyle(previewSkill.querySelector('.step-art')).display === 'none' : false,
      density: document.getElementById('overlay-root').dataset.density,
      planTotal: OverlayView.miniPlan(document.getElementById('overlay-root').clientWidth).total
    };
  })()`);
  check('极简布局单行显示历史与更多预告，容量随窗口宽度变化',
    miniSnap.visibleCount >= 6 && miniSnap.visibleCount <= 16 &&
    miniSnap.maxHeight <= 50 && miniSnap.flexDir === 'row' &&
    miniSnap.density === String(miniSnap.planTotal),
    JSON.stringify({ count: miniSnap.visibleCount, height: miniSnap.maxHeight,
      dir: miniSnap.flexDir, density: miniSnap.density, plan: miniSnap.planTotal }));
  check('极简当前模块保留头像 + 香槟金键帽，隐藏文字',
    miniSnap.artShown && miniSnap.faceShown && miniSnap.skillHidden && miniSnap.infoHidden &&
    /linear-gradient/.test(miniSnap.keyGold) && /rgb\(26, 22, 16\)/.test(miniSnap.keyColor),
    JSON.stringify(miniSnap));
  check('极简切人预告显示小头像，普通后续技能只留简短键名',
    miniSnap.previewSwitchFace === true && miniSnap.previewSkillArtHidden === true,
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
      const locked = step.classList.contains('locked');
      return {
        src: img.getAttribute('src') || '',
        loaded: img.complete && img.naturalWidth > 0,
        naturalRatio: img.naturalWidth / Math.max(1, img.naturalHeight),
        width: Math.round(rect.width),
        height: Math.round(rect.height),
        shown: getComputedStyle(img).display !== 'none',
        locked,
        text: keycap ? keycap.textContent.trim() : '',
        keyBg: keycap ? getComputedStyle(keycap).backgroundImage : ''
      };
    });
    return icons.every(icon => icon && icon.loaded) ? icons : null;
  })()`), 4000);
  check('极简布局跳跃步保留空格键帽（当前金色键帽显示空格文字）',
    !!keySnap && /assets\/icons\/keys\/key-space\.png/.test(keySnap[0].src) &&
    keySnap[0].loaded && keySnap[0].text === '空格' && keySnap[0].locked &&
    !keySnap[0].shown && /linear-gradient/.test(keySnap[0].keyBg),
    JSON.stringify(keySnap));
  check('极简布局闪避步显示左 Shift 键帽图标',
    !!keySnap && /assets\/icons\/keys\/key-shift\.png/.test(keySnap[1].src) &&
    keySnap[1].loaded && keySnap[1].text === 'Shift / RMB' && keySnap[1].shown,
    JSON.stringify(keySnap));
  check('宽键帽保持原始比例渲染（不再压成小方块）',
    !!keySnap && keySnap[0].naturalRatio > 1.5 && keySnap[1].naturalRatio > 1.5 &&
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

  /* 7.9 O1–O5 悬浮窗 UI 改版验收（布局 / 滑轨 / 跨轮 / 缩放 / 中英文 / 缺图） */

  console.log('\nO1–O5 悬浮窗改版');
  const readWin = source => win.webContents.executeJavaScript(source);
  await readWin(`window.overlayAPI.saveSettings({
    bgAlpha: 0.9, contentAlpha: 0.9, pointerAlpha: 1, pointerRatio: 0.3,
    scale: 1, animation: true, showCharName: true, layout: 'track', layoutsByWidth: {},
    sound: false, appearance: { fontScale: 1, accent: '', hud: '', cardRadius: 0, cardHeight: 0 }
  })`);
  await sleep(500);
  Windows.setEditing(true);
  await sleep(220);
  const scaleBefore = win.getBounds();
  await readWin(`(() => {
    document.getElementById('btn-adjust').click();
    const s = document.getElementById('slider-scale');
    s.value = '110';
    s.dispatchEvent(new Event('input', { bubbles: true }));
    return true;
  })()`);
  await sleep(600);
  const scaleUi = await readWin(`({
    panelOpen: !document.getElementById('adjust-panel').hidden,
    scaleVal: document.getElementById('slider-scale').value,
    scaleLabel: document.getElementById('adj-scale-val').textContent
  })`);
  const scaleAfter = win.getBounds();
  check('调整面板缩放滑杆可缩放窗口并同步数值',
    scaleUi.panelOpen && scaleUi.scaleVal === '110' && scaleUi.scaleLabel === '110%' &&
    Math.abs(scaleAfter.width / scaleBefore.width - 1.1) < 0.06,
    JSON.stringify({ before: scaleBefore.width, after: scaleAfter.width, ui: scaleUi }));
  await readWin(`(() => {
    const s = document.getElementById('slider-scale');
    s.value = '100';
    s.dispatchEvent(new Event('input', { bubbles: true }));
    return true;
  })()`);
  await sleep(600);
  Windows.setEditing(false);
  await sleep(220);

  const team32 = ['camellya', 'sanhua', 'shorekeeper'];
  const actMap = { A: 'normal', E: 'resonance', Q: 'echo', H: 'heavy', R: 'ultimate' };
  let curChar = team32[0];
  const loop32 = [];
  for (const ch of '3AAEQHR 2AEHR 1EQAHAARAAH 2AEAHA 1AH'.split(' ').join('')) {
    if (/\d/.test(ch)) {
      curChar = team32[Number(ch) - 1];
      loop32.push({ type: 'switch', to: curChar });
    } else {
      loop32.push({ type: 'skill', charId: curChar, action: actMap[ch] });
    }
  }
  const startup4 = [
    { type: 'skill', charId: 'shorekeeper', action: 'normal' },
    { type: 'skill', charId: 'shorekeeper', action: 'resonance' },
    { type: 'skill', charId: 'shorekeeper', action: 'echo' },
    { type: 'skill', charId: 'shorekeeper', action: 'ultimate' }
  ];
  const GENERIC = {
    name: '通用样例', team: team32, startupSteps: startup4,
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
    ],
    loop: true
  };
  const PROTOTYPE = { name: '原型 32 步循环', team: team32, startupSteps: startup4, loopSteps: loop32, loop: true };
  const alignErrorExpr = `(() => {
    const locked = document.querySelector('#track .step.locked');
    const pointer = document.getElementById('pointer');
    if (!locked || !pointer) return -1;
    const lr = locked.getBoundingClientRect();
    const pr = pointer.getBoundingClientRect();
    return Math.abs((lr.left + lr.width / 2) - (pr.left + pr.width / 2));
  })()`;

  // 同一位置仅替换形态，验证悬浮窗实际显示的图片、名称和基础按键。
  for (const [variant, label] of [['ultimate2', '共鸣解放二段'], ['ultimate3', '共鸣解放三段'], ['', '共鸣解放']]) {
    const step = { type: 'skill', charId: 'augusta', action: 'ultimate', input: 'KeyR', duration: 2.8 };
    if (variant) step.variant = variant;
    Windows.updateAxis({ name: '形态替换', team: ['augusta'], startupSteps: [step], loopSteps: [], loop: false });
    const shown = await waitFor(() => readWin(`(() => {
      const card = document.querySelector('#track .step.locked');
      const img = card?.querySelector('.art-skill');
      return img?.naturalWidth > 0 && img.getAttribute('src').endsWith('assets/skills/augusta/${variant || 'ultimate'}.png') &&
        card.querySelector('.keycap')?.textContent.trim() === 'R' &&
        document.getElementById('head-action').textContent === '${label}';
    })()`), 4000);
    check('悬浮窗同一步切换到' + label + '，图标与名称同步且保留 R', shown === true);
  }

  Windows.updateAxis(GENERIC);
  const genericOk = await waitFor(() => readWin(`(() => {
    const locked = document.querySelector('#track .step.locked');
    if (document.querySelectorAll('#track .step').length !== 14 || !locked) return null;
    return {
      progress: document.getElementById('phase-progress').textContent,
      head: [document.getElementById('head-char').textContent, document.getElementById('head-action').textContent],
      err: ${alignErrorExpr}
    };
  })()`), 4000);
  check('通用样例启动 4 + 循环 10 步正常渲染并对齐',
    !!genericOk && genericOk.progress === '1 / 4' && genericOk.head.join('/') === '守岸人/普攻' &&
    genericOk.err >= 0 && genericOk.err < 1, JSON.stringify(genericOk));

  Windows.updateAxis(PROTOTYPE);
  await waitFor(() => readWin(`document.querySelectorAll('#track .step').length === 36 && !!document.querySelector('#track .step.locked')`), 4000);
  sendAxis('axis:state', { state: 'running', phase: 'loop', index: 11, total: 32, loop: true, mode: 'input', step: null });
  await waitFor(() => readWin(`document.querySelector('#track .step.locked')?.dataset.index === '11'`), 4000);
  await sleep(320);
  const step12 = await readWin(`(() => {
    const locked = document.querySelector('#track .step.locked');
    const art = locked.querySelector('.step-art');
    const key = locked.querySelector('.keycap');
    const fill = document.getElementById('panel-progress-fill');
    const bar = document.getElementById('panel-progress');
    const ar = art.getBoundingClientRect();
    const kr = key.getBoundingClientRect();
    const lr = locked.getBoundingClientRect();
    const vr = document.getElementById('viewport').getBoundingClientRect();
    const visible = [...document.querySelectorAll('#track .step')]
      .filter(el => { const r = el.getBoundingClientRect(); return getComputedStyle(el).display !== 'none' && r.right > vr.left + 1 && r.left < vr.right - 1; });
    const order = [1, 2, 3, 4, 5].map(ahead => {
      const el = document.querySelector('#track .step[data-ahead="' + ahead + '"]');
      if (!el) return null;
      return {
        index: Number(el.dataset.index),
        type: el.dataset.type,
        action: el.dataset.action || '',
        text: el.querySelector('.keycap') ? el.querySelector('.keycap').textContent.trim() : '',
        hold: !!el.querySelector('.step-hold'),
        holdText: el.querySelector('.step-hold') ? el.querySelector('.step-hold').textContent.trim() : ''
      };
    });
    const next = [...document.querySelectorAll('#track .step + .step')]
      .map(el => getComputedStyle(el, '::before').content);
    return {
      headChar: document.getElementById('head-char').textContent,
      headAction: document.getElementById('head-action').textContent,
      headNext: document.getElementById('head-next').textContent,
      progress: document.getElementById('phase-progress').textContent,
      keycap: key.textContent.trim(),
      artAbove: ar.bottom <= kr.top + 2,
      columnError: Math.abs((ar.left + ar.width / 2) - (kr.left + kr.width / 2)),
      alignError: ${alignErrorExpr},
      progressRatio: fill.getBoundingClientRect().width / bar.getBoundingClientRect().width,
      visibleCount: visible.length,
      order,
      connectors: next,
      doneInView: visible.filter(el => el.classList.contains('done')).length
    };
  })()`);
  const step12Links = await readWin(LINK_AUDIT);
  check('第 12 步散华 R：顶栏角色动作 / 下步切椿 / 12 / 32',
    step12.headChar === '散华' && step12.headAction === '共鸣解放' &&
    step12.headNext === '下步切椿' && step12.progress === '12 / 32' &&
    step12.keycap === 'R', JSON.stringify(step12));
  check('完整滑轨图标在上、键帽在下且同列，指针误差 < 1px',
    step12.artAbove && step12.columnError < 1 && step12.alignError >= 0 && step12.alignError < 1,
    JSON.stringify({ above: step12.artAbove, col: step12.columnError, align: step12.alignError }));
  check('完整滑轨默认可见 8 格左右，已完成步骤淡出',
    step12.visibleCount >= 7 && step12.visibleCount <= 9 && step12.doneInView >= 2,
    JSON.stringify({ visible: step12.visibleCount, done: step12.doneInView }));
  check('完整滑轨相邻动作由右向小三角串联，当前到下一步金色、其余降亮',
    step12Links.lockedLink === 'next' && step12Links.linkCount >= 4 &&
    step12Links.links.every(l => l.content !== 'none' && l.clip.includes('polygon') &&
      l.hasNext && l.inGap && l.gapCenterError < 1.2 && l.centerError < 1.2 &&
      l.design.w >= 5.5 && l.design.w <= 10.5 && l.design.h >= 7.5 && l.design.h <= 14.5) &&
    step12Links.links.some(l => l.link === 'next' && /rgb/.test(l.backgroundColor)) &&
    step12Links.links.some(l => l.link === 'chain' &&
      l.backgroundColor !== step12Links.links.find(item => item.link === 'next').backgroundColor) &&
    step12Links.noOldShaft && step12Links.noBadge && step12Links.noTextArrow,
    JSON.stringify({ count: step12Links.linkCount, locked: step12Links.lockedLink,
      bad: step12Links.links.filter(l => !(l.inGap && l.gapCenterError < 1.2 && l.centerError < 1.2)),
      designs: step12Links.links.map(l => l.design) }));
  check('后续五步预告顺序：切椿 → E → Q → 普攻 → 重击长按',
    JSON.stringify(step12.order.map(item => item && [item.index, item.type, item.action])) ===
    JSON.stringify([[12, 'switch', ''], [13, 'skill', 'resonance'], [14, 'skill', 'echo'],
      [15, 'skill', 'normal'], [16, 'skill', 'heavy']]) &&
    step12.order[0].text === '1' && step12.order[1].text === 'E' && step12.order[2].text === 'Q' &&
    step12.order[4].hold && step12.order[4].holdText === '长按' && !step12.order[3].hold,
    JSON.stringify(step12.order));
  check('底部细线显示段内进度 12 / 32',
    Math.abs(step12.progressRatio - 12 / 32) < 0.03, step12.progressRatio.toFixed(3));

  await readWin(`window.overlayAPI.saveSettings({ pointerRatio: 0.4 })`);
  await sleep(420);
  const pointer40 = await readWin(`(() => {
    const vr = document.getElementById('viewport').getBoundingClientRect();
    const pr = document.getElementById('pointer').getBoundingClientRect();
    const lr = document.querySelector('#track .step.locked').getBoundingClientRect();
    return {
      ratio: ((pr.left + pr.width / 2) - vr.left) / vr.width,
      alignError: Math.abs((lr.left + lr.width / 2) - (pr.left + pr.width / 2)),
      locked: document.querySelector('#track .step.locked').dataset.index
    };
  })()`);
  check('指针位置设为 40% 时固定高亮跟随且仍保持对齐',
    Math.abs(pointer40.ratio - 0.4) < 0.02 && pointer40.alignError >= 0 &&
    pointer40.alignError < 1 && pointer40.locked === '11',
    JSON.stringify(pointer40));
  await readWin(`window.overlayAPI.saveSettings({ pointerRatio: 0.3 })`);
  await sleep(420);

  sendAxis('axis:state', { state: 'running', phase: 'loop', index: 12, total: 32, loop: true, mode: 'input', step: null });
  await waitFor(() => readWin(`document.querySelector('#track .step.locked')?.dataset.index === '12'`), 4000);
  await sleep(300);
  const step13 = await readWin(`(() => {
    const locked = document.querySelector('#track .step.locked');
    const face = locked.querySelector('.art-face');
    const art = locked.querySelector('.step-art');
    return {
      headChar: document.getElementById('head-char').textContent,
      headAction: document.getElementById('head-action').textContent,
      headNext: document.getElementById('head-next').textContent,
      isSwitch: locked.classList.contains('switch'),
      to: locked.dataset.to,
      face: face ? face.getAttribute('src') || '' : '',
      faceShown: !!face && getComputedStyle(face).display !== 'none',
      keycap: locked.querySelector('.keycap').textContent.trim(),
      color: getComputedStyle(locked).getPropertyValue('--step-color').trim(),
      border: getComputedStyle(art).borderColor,
      alignError: ${alignErrorExpr}
    };
  })()`);
  check('第 13 步切入椿：目标头像 + 实际切人键 1 + 属性色边界',
    step13.headChar === '椿' && step13.headAction === '切入' && step13.isSwitch &&
    step13.to === 'camellya' && /camellya\.png/.test(step13.face) && step13.faceShown &&
    step13.keycap === '1' && step13.color === '#a855f7' && step13.border !== 'rgba(0, 0, 0, 0)',
    JSON.stringify(step13));
  check('切人步骤指针中心对齐误差 < 1px', step13.alignError >= 0 && step13.alignError < 1, String(step13.alignError));

  sendAxis('axis:state', { state: 'running', phase: 'loop', index: 31, total: 32, loop: true, mode: 'input', step: null });
  await waitFor(() => readWin(`document.querySelector('#track .step.locked')?.dataset.index === '31'`), 4000);
  const ghostsLoaded = await waitFor(() => readWin(`(() => {
    const ghosts = [...document.querySelectorAll('#track .step-ghost')];
    if (ghosts.length !== 8) return null;
    const imgs = ghosts.flatMap(g => [...g.querySelectorAll('.step-art img')])
      .filter(img => getComputedStyle(img).display !== 'none');
    return imgs.length === ghosts.length && imgs.every(i => i.complete && i.naturalWidth > 0)
      && ghosts.every(g => g.querySelector('.keycap')?.textContent.trim())
      ? { ghostCount: ghosts.length, imgCount: imgs.length } : null;
  })()`), 4000);
  await sleep(220);
  const step32 = await readWin(`(() => {
    const locked = document.querySelector('#track .step.locked');
    const hold = locked.querySelector('.step-hold');
    const ghosts = [...document.querySelectorAll('#track .step-ghost')];
    const g0 = ghosts[0];
    const gFace = g0 ? g0.querySelector('.art-face') : null;
    return {
      headChar: document.getElementById('head-char').textContent,
      headAction: document.getElementById('head-action').textContent,
      headNext: document.getElementById('head-next').textContent,
      progress: document.getElementById('phase-progress').textContent,
      heavy: locked.dataset.action === 'heavy',
      holdText: hold ? hold.textContent.trim() : '',
      holdShown: !!hold && getComputedStyle(hold).display !== 'none',
      holdInside: !!hold && hold.getBoundingClientRect().bottom <= locked.getBoundingClientRect().bottom &&
        hold.getBoundingClientRect().right <= locked.getBoundingClientRect().right,
      ghostCount: ghosts.length,
      ghost0: g0 ? {
        index: Number(g0.dataset.index), type: g0.dataset.type, to: g0.dataset.to || '',
        ahead: g0.dataset.ahead,
        face: gFace ? gFace.getAttribute('src') || '' : '',
        faceShown: !!gFace && getComputedStyle(gFace).display !== 'none'
      } : null,
      ghostOrder: ghosts.slice(0, 4).map(g => [Number(g.dataset.index), g.dataset.type, g.dataset.action || '']),
      holdInGhost: !!ghosts.find(g => g.dataset.action === 'heavy' && g.querySelector('.step-hold')),
      alignError: ${alignErrorExpr}
    };
  })()`);
  check('第 32 步重击：长按提示 + 下轮切守岸人 + 32 / 32',
    step32.headChar === '椿' && step32.headAction === '重击 · 长按' &&
    step32.headNext === '下轮切守岸人' && step32.progress === '32 / 32' &&
    step32.heavy && step32.holdShown && step32.holdInside && step32.holdText === '长按',
    JSON.stringify(step32));
  check('循环末尾渲染 8 个下一轮预告副本且图片就绪，副本不进入真实步骤计数',
    !!ghostsLoaded && step32.ghostCount === 8 &&
    step32.ghost0 && step32.ghost0.index === 0 && step32.ghost0.type === 'switch' &&
    step32.ghost0.ahead === '1' && /shorekeeper\.png/.test(step32.ghost0.face) &&
    step32.ghost0.faceShown && step32.holdInGhost &&
    JSON.stringify(step32.ghostOrder) === JSON.stringify([[0, 'switch', ''], [1, 'skill', 'normal'],
      [2, 'skill', 'normal'], [3, 'skill', 'resonance']]),
    JSON.stringify({ loaded: ghostsLoaded, g0: step32.ghost0, order: step32.ghostOrder }));
  check('第 32 步对齐误差 < 1px', step32.alignError >= 0 && step32.alignError < 1, String(step32.alignError));
  const loopEndLinks = await readWin(LINK_AUDIT);
  check('循环末步通过金色三角连接下一轮首步，预告链末端不画悬空链接',
    loopEndLinks.lockedLink === 'next' && loopEndLinks.ghostCount === 8 &&
    loopEndLinks.links.every(l => l.content !== 'none' && /polygon/.test(l.clip) &&
      l.hasNext && l.inGap && l.gapCenterError < 1.2 && l.centerError < 1.2) &&
    loopEndLinks.links.some(l => l.node === 'skill' && !l.isGhost && l.link === 'next') &&
    loopEndLinks.links.some(l => l.isGhost && l.link === 'chain') &&
    loopEndLinks.lastGhostLinked === false && loopEndLinks.noOldShaft &&
    loopEndLinks.noBadge && loopEndLinks.noTextArrow,
    JSON.stringify({ locked: loopEndLinks.lockedLink, count: loopEndLinks.linkCount,
      ghosts: loopEndLinks.ghostCount, lastGhost: loopEndLinks.lastGhostLinked,
      bad: loopEndLinks.links.filter(l => !(l.inGap && l.gapCenterError < 1.2 && l.centerError < 1.2)) }));

  const wrapBefore = await readWin(`new DOMMatrix(getComputedStyle(document.getElementById('track')).transform).m41`);
  sendAxis('axis:progress', { from: 31, index: 0, phase: 'loop', matched: true, total: 32, loopRestart: true });
  // 与 runtime/engine.js 一致，progress 之后立即推送同一步的 state。
  sendAxis('axis:state', { state: 'running', phase: 'loop', index: 0, total: 32, loop: true, mode: 'input', step: null });
  await sleep(60);
  const wrapMid = await readWin(`(() => ({
    arriving: !!document.querySelector('.step-ghost.arriving'),
    arrivingLink: document.querySelector('.step-ghost.arriving')?.dataset.link || '',
    locked: !!document.querySelector('.step.locked'),
    x: new DOMMatrix(getComputedStyle(document.getElementById('track')).transform).m41
  }))()`);
  await sleep(420);
  const wrapAfter = await readWin(`(() => {
    const locked = document.querySelector('#track .step.locked');
    return {
      lockedIndex: locked ? locked.dataset.index : null,
      phase: locked ? locked.dataset.phase : null,
      arriving: !!document.querySelector('.step-ghost.arriving'),
      headChar: document.getElementById('head-char').textContent,
      headAction: document.getElementById('head-action').textContent,
      progress: document.getElementById('phase-progress').textContent,
      alignError: ${alignErrorExpr}
    };
  })()`);
  check('末步 → 首步通过预告副本继续向左衔接（不整轨倒滑），滑入中的副本接管金色三角',
    wrapMid.arriving && !wrapMid.locked && wrapMid.x < wrapBefore - 0.5 &&
    wrapMid.arrivingLink === 'next',
    JSON.stringify({ before: wrapBefore, mid: wrapMid }));
  check('衔接结束后切回真实首步且状态正确',
    wrapAfter.lockedIndex === '0' && wrapAfter.phase === 'loop' && !wrapAfter.arriving &&
    wrapAfter.headChar === '守岸人' && wrapAfter.headAction === '切入' &&
    wrapAfter.progress === '1 / 32' && wrapAfter.alignError >= 0 && wrapAfter.alignError < 1,
    JSON.stringify(wrapAfter));

  const sameFrame = await readWin(`(async () => {
    OverlayRender.renderAxis(OverlayCore.state.axis);
    OverlayPlay.applyRuntimeState({ state: 'running', phase: 'loop', index: 11, total: 32, loop: true, mode: 'input' });
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    return document.querySelector('#track .step.locked')?.dataset.index;
  })()`);
  check('同帧重绘后收到运行时快照，下一帧仍高亮快照指定步骤', sameFrame === '11', sameFrame);

  // 跨段：启动轴末步 → 循环轴首步
  sendAxis('axis:state', { state: 'running', phase: 'startup', index: 3, total: 4, loop: true, mode: 'input', step: null });
  // locked 类在动画起点即更新。等待 CSS 过渡与 O7 JS 位移都结束，再测几何位置。
  const trackStill = `(!document.getElementById('track').getAnimations().some(a => a.transitionProperty === 'transform') &&
    (typeof OverlayRoleMotion === 'undefined' || !OverlayRoleMotion.stats().animating))`;
  const startupEnd = await waitFor(() => readWin(`!!document.querySelector('#track .step.locked[data-phase="startup"][data-index="3"]') && ${trackStill}`), 3000);
  const crossLinks = await readWin(LINK_AUDIT);
  check('启动轴末步到循环轴首步跨分界只画一个金色三角，不压分界条也不重复',
    startupEnd && crossLinks.divider && crossLinks.divider.link === 'next' &&
    crossLinks.links.filter(l => l.node === 'divider').length === 1 &&
    crossLinks.links.filter(l => l.link === 'next').length === 1 &&
    crossLinks.links.every(l => l.content !== 'none' && /polygon/.test(l.clip) &&
      l.hasNext && l.inGap && l.gapCenterError < 1.2 && l.centerError < 1.2) &&
    crossLinks.noOldShaft && crossLinks.noBadge && crossLinks.noTextArrow,
    JSON.stringify({ divider: crossLinks.divider,
      links: crossLinks.links.map(l => [l.node, l.link, l.gapCenterError, l.centerError]) }));
  sendAxis('axis:progress', { from: 3, index: 0, phase: 'loop', fromPhase: 'startup', phaseChanged: true, matched: true, total: 32 });
  const crossSeg = await waitFor(() => readWin(`(() => {
    const locked = document.querySelector('#track .step.locked');
    if (!locked || locked.dataset.phase !== 'loop' || locked.dataset.index !== '0' || !(${trackStill})) return null;
    return {
      progress: document.getElementById('phase-progress').textContent,
      chip: document.getElementById('phase-chip').dataset.phase,
      alignError: ${alignErrorExpr}
    };
  })()`), 3000);
  check('启动轴末步进入循环轴首步：跨段对齐与进度更新',
    startupEnd && !!crossSeg && crossSeg.progress === '1 / 32' && crossSeg.chip === 'loop' &&
    crossSeg.alignError >= 0 && crossSeg.alignError < 1, JSON.stringify(crossSeg));

  // 关闭循环：末尾不显示下一轮预告副本
  Windows.updateAxis({ ...PROTOTYPE, loop: false });
  await waitFor(() => readWin(`document.querySelectorAll('#track .step').length === 36`), 3000);
  sendAxis('axis:state', { state: 'running', phase: 'loop', index: 31, total: 32, loop: false, mode: 'input', step: null });
  const loopOff = await waitFor(() => readWin(`(() => {
    const locked = document.querySelector('#track .step.locked');
    if (!locked || locked.dataset.index !== '31') return null;
    return {
      ghosts: document.querySelectorAll('#track .step-ghost').length,
      next: document.getElementById('head-next').textContent,
      loopOn: document.getElementById('btn-loop').classList.contains('on'),
      progress: document.getElementById('phase-progress').textContent
    };
  })()`), 4000);
  const loopOffLinks = await readWin(LINK_AUDIT);
  check('关闭循环时末步不显示下一轮预告副本，末步不画悬空三角',
    !!loopOff && loopOff.ghosts === 0 && loopOff.next === '' && loopOff.loopOn === false &&
    loopOff.progress === '32 / 32' &&
    loopOffLinks.linkCount > 0 && loopOffLinks.links.every(l => l.hasNext && l.inGap) &&
    !loopOffLinks.realLinks.some(entry => /\|31\|/.test(entry)),
    JSON.stringify({ loopOff, linkCount: loopOffLinks.linkCount,
      last: loopOffLinks.realLinks.filter(x => /\|31\|/.test(x)) }));

  Windows.updateAxis(PROTOTYPE);
  await waitFor(() => readWin(`document.querySelectorAll('#track .step').length === 36`), 3000);
  sendAxis('axis:state', { state: 'running', phase: 'loop', index: 11, total: 32, loop: true, mode: 'input', step: null });
  await waitFor(() => readWin(`document.querySelector('#track .step.locked')?.dataset.index === '11'`), 3000);

  // 连续快速推进与回退，以及关闭动画立即对齐
  await readWin(`window.overlayAPI.saveSettings({ animation: false })`);
  await sleep(350);
  for (const idx of [12, 13, 14, 15, 14, 13, 12]) {
    sendAxis('axis:state', { state: 'running', phase: 'loop', index: idx, total: 32, loop: true, mode: 'input', step: null });
    await sleep(18);
  }
  const rapid = await waitFor(() => readWin(`(() => {
    const locked = document.querySelector('#track .step.locked');
    if (!locked || locked.dataset.index !== '12') return null;
    return {
      headChar: document.getElementById('head-char').textContent,
      headAction: document.getElementById('head-action').textContent,
      animated: document.getElementById('track').classList.contains('animated'),
      alignError: ${alignErrorExpr}
    };
  })()`), 3000);
  check('连续快速推进 / 回退后追上最新状态且关闭动画立即对齐',
    !!rapid && rapid.headChar === '椿' && rapid.headAction === '切入' &&
    rapid.animated === false && rapid.alignError >= 0 && rapid.alignError < 1,
    JSON.stringify(rapid));
  await readWin(`window.overlayAPI.saveSettings({ animation: true })`);
  await sleep(320);
  sendAxis('axis:state', { state: 'running', phase: 'loop', index: 11, total: 32, loop: true, mode: 'input', step: null });
  await waitFor(() => readWin(`document.querySelector('#track .step.locked')?.dataset.index === '11'`), 3000);
  await sleep(300);

  // 79 / 80 / 81 / 200 步窗口化与跨窗口边界
  const makeLong = n => Array.from({ length: n }, (_, i) => ({
    type: 'skill', charId: team32[i % 3], action: i % 2 ? 'resonance' : 'normal'
  }));
  for (const n of [79, 80, 81]) {
    Windows.updateAxis({ name: n + ' 步轴', team: team32, startupSteps: [], loopSteps: makeLong(n), loop: false });
    const snap = await waitFor(() => readWin(`(() => {
      const locked = document.querySelector('#track .step.locked');
      if (!locked) return null;
      return {
        steps: document.querySelectorAll('#track .step').length,
        hasFirst: !!document.querySelector('#track .step[data-gi="0"]'),
        progress: document.getElementById('phase-progress').textContent
      };
    })()`), 4000);
    if (n <= 80) {
      check(n + ' 步轴完整渲染且首步对齐', !!snap && snap.steps === n && snap.hasFirst && snap.progress === '1 / ' + n,
        JSON.stringify(snap));
    } else {
      check('81 步轴触发窗口化（≤49 张）且首步存在', !!snap && snap.steps > 0 && snap.steps <= 49 && snap.hasFirst,
        JSON.stringify(snap));
    }
    if (n === 81) {
      sendAxis('axis:state', { state: 'running', phase: 'loop', index: 80, total: 81, loop: false, mode: 'input', step: null });
      await waitFor(() => readWin(`document.querySelector('#track .step.locked')?.dataset.gi === '80'`), 4000);
      await sleep(280);
      const tail = await readWin(`(() => {
        const locked = document.querySelector('#track .step.locked');
        return {
          steps: document.querySelectorAll('#track .step').length,
          hasLast: !!document.querySelector('#track .step[data-gi="80"]'),
          progress: document.getElementById('phase-progress').textContent,
          alignError: ${alignErrorExpr}
        };
      })()`);
      check('81 步轴跨窗口定位末步并保持对齐',
        !!tail && tail.steps <= 49 && tail.hasLast && tail.progress === '81 / 81' &&
        tail.alignError >= 0 && tail.alignError < 1, JSON.stringify(tail));
    }
  }

  Windows.updateAxis({ name: '200 步轴', team: team32, startupSteps: [], loopSteps: makeLong(200), loop: true });
  await waitFor(() => readWin(`!!document.querySelector('#track .step.locked')`), 3000);
  sendAxis('axis:state', { state: 'running', phase: 'loop', index: 100, total: 200, loop: true, mode: 'input', step: null });
  await waitFor(() => readWin(`document.querySelector('#track .step.locked')?.dataset.gi === '100'`), 4000);
  sendAxis('axis:progress', { from: 100, index: 125, phase: 'loop', matched: true, total: 200 });
  await waitFor(() => readWin(`document.querySelector('#track .step.locked')?.dataset.gi === '125'`), 4000);
  await sleep(280);
  const crossWin = await readWin(`(() => {
    const locked = document.querySelector('#track .step.locked');
    return {
      steps: document.querySelectorAll('#track .step').length,
      has125: !!document.querySelector('#track .step[data-gi="125"]'),
      has100: !!document.querySelector('#track .step[data-gi="100"]'),
      alignError: ${alignErrorExpr}
    };
  })()`);
  check('200 步轴跨窗口边界重建（≥80 步窗口化，≤49 张）',
    !!crossWin && crossWin.steps <= 49 && crossWin.has125 && !crossWin.has100 &&
    crossWin.alignError >= 0 && crossWin.alignError < 1, JSON.stringify(crossWin));
  sendAxis('axis:progress', { from: 125, index: 145, phase: 'loop', matched: true, total: 200 });
  const edgeReady = await waitFor(() => readWin(`(() => {
    const locked = document.querySelector('#track .step.locked');
    return locked?.dataset.gi === '145' && !!document.querySelector('#track .step[data-gi="150"]') &&
      document.querySelectorAll('#track .step').length <= 49 && ${alignErrorExpr} < 1;
  })()`), 4000);
  check('200 步轴抵达窗口边缘前仍保留后续五步并对齐', !!edgeReady);
  sendAxis('axis:state', { state: 'running', phase: 'loop', index: 199, total: 200, loop: true, mode: 'input', step: null });
  await waitFor(() => readWin(`document.querySelector('#track .step.locked')?.dataset.gi === '199'`), 4000);
  await sleep(280);
  const tail200 = await readWin(`(() => {
    const locked = document.querySelector('#track .step.locked');
    return {
      steps: document.querySelectorAll('#track .step').length,
      ghostCount: document.querySelectorAll('#track .step-ghost').length,
      progress: document.getElementById('phase-progress').textContent,
      next: document.getElementById('head-next').textContent,
      alignError: ${alignErrorExpr}
    };
  })()`);
  check('200 步轴末步定位、预告副本与对齐',
    !!tail200 && tail200.steps <= 49 && tail200.ghostCount === 8 &&
    tail200.progress === '200 / 200' && tail200.alignError >= 0 && tail200.alignError < 1,
    JSON.stringify(tail200));

  // 三种布局共享状态：切换不重置轴 / 不暂停 / 不丢当前步
  Windows.updateAxis(PROTOTYPE);
  await waitFor(() => readWin(`document.querySelectorAll('#track .step').length === 36`), 3000);
  sendAxis('axis:state', { state: 'running', phase: 'loop', index: 11, total: 32, loop: true, mode: 'input', step: null });
  await waitFor(() => readWin(`document.querySelector('#track .step.locked')?.dataset.index === '11'`), 3000);
  await sleep(320);
  const setLayout = async layout => {
    await readWin(`(() => {
      const select = document.getElementById('layout-select');
      select.value = ${JSON.stringify(layout)};
      select.dispatchEvent(new Event('change', { bubbles: true }));
      return true;
    })()`);
    await sleep(280);
  };
  const trackLayout = await readWin(`(() => {
    const locked = document.querySelector('#track .step.locked');
    return {
      locked: locked ? locked.dataset.index : null,
      density: document.getElementById('overlay-root').dataset.density,
      head: [document.getElementById('head-char').textContent, document.getElementById('head-action').textContent],
      next: document.getElementById('head-next').textContent,
      progress: document.getElementById('phase-progress').textContent,
      alignError: ${alignErrorExpr}
    };
  })()`);
  await setLayout('focus');
  const focusLayout = await readWin(`(() => {
    const vis = [...document.querySelectorAll('#track .step')].filter(el => getComputedStyle(el).display !== 'none');
    const locked = document.querySelector('#track .step.locked');
    const preview = vis.find(el => el !== locked);
    return {
      visible: vis.map(el => Number(el.dataset.index)),
      locked: locked ? locked.dataset.index : null,
      avatarShown: locked ? getComputedStyle(locked.querySelector('.art-face')).display !== 'none' : false,
      lockedKeyH: locked ? locked.querySelector('.keycap').getBoundingClientRect().height : 0,
      previewKeyH: preview ? preview.querySelector('.keycap').getBoundingClientRect().height : 0,
      head: [document.getElementById('head-char').textContent, document.getElementById('head-action').textContent],
      next: document.getElementById('head-next').textContent,
      progress: document.getElementById('phase-progress').textContent,
      linkCount: document.querySelectorAll('#track [data-link]').length,
      alignError: ${alignErrorExpr}
    };
  })()`);
  check('聚焦布局突出当前头像与主键帽，常规宽度只预告后三步',
    JSON.stringify(focusLayout.visible) === JSON.stringify([11, 12, 13, 14]) &&
    focusLayout.locked === '11' && focusLayout.avatarShown &&
    focusLayout.lockedKeyH > focusLayout.previewKeyH + 8 &&
    focusLayout.head.join('/') === '散华/共鸣解放' && focusLayout.next === '下步切椿' &&
    focusLayout.progress === '12 / 32' && focusLayout.linkCount === 0 &&
    focusLayout.alignError >= 0 && focusLayout.alignError < 1,
    JSON.stringify(focusLayout));
  await setLayout('mini');
  const miniLayout = await readWin(`(() => {
    const vis = [...document.querySelectorAll('#track .step')].filter(el => getComputedStyle(el).display !== 'none');
    const locked = document.querySelector('#track .step.locked');
    const heavy = vis.find(el => el.dataset.action === 'heavy');
    const sw = vis.find(el => el.classList.contains('switch'));
    const skillPreview = vis.find(el => Number(el.dataset.index) > Number(locked?.dataset.index || -1) &&
      el !== locked && el.dataset.type === 'skill' && !el.classList.contains('switch'));
    return {
      visible: vis.map(el => Number(el.dataset.index)),
      locked: locked ? locked.dataset.index : null,
      density: document.getElementById('overlay-root').dataset.density,
      stripOnly: getComputedStyle(document.querySelector('.overlay-panel')).backgroundImage === 'none' &&
        getComputedStyle(document.getElementById('track'), '::before').content !== 'none',
      heavyHold: heavy && heavy.querySelector('.step-hold')
        ? heavy.querySelector('.step-hold').textContent.trim() : '',
      switchFace: sw ? getComputedStyle(sw.querySelector('.art-face')).display !== 'none' : false,
      previewArtHidden: skillPreview ? getComputedStyle(skillPreview.querySelector('.step-art')).display === 'none' : false,
      progress: document.getElementById('phase-progress').textContent,
      linkCount: document.querySelectorAll('#track [data-link]').length,
      alignError: ${alignErrorExpr}
    };
  })()`);
  check('极简布局保留历史 + 当前 + 更多预告，重击长按与切人头像且不画三角',
    miniLayout.visible.length >= 10 && miniLayout.visible.length <= 16 &&
    [8, 9].includes(miniLayout.visible[0]) && miniLayout.visible.includes(12) &&
    miniLayout.visible.every((index, i) => index === miniLayout.visible[0] + i) &&
    miniLayout.locked === '11' && Number(miniLayout.density) >= 10 && miniLayout.heavyHold === '长按' &&
    miniLayout.switchFace && miniLayout.previewArtHidden && miniLayout.stripOnly &&
    miniLayout.progress === '12 / 32' && miniLayout.linkCount === 0 &&
    miniLayout.alignError >= 0 && miniLayout.alignError < 1,
    JSON.stringify(miniLayout));
  await setLayout('track');
  const stateKept = await readWin(`(() => ({
    layout: document.getElementById('overlay-root').dataset.layout,
    runtimePhase: OverlayCore.state.runtimePhase,
    runtimeIndex: OverlayCore.state.runtimeIndex,
    locked: document.querySelector('#track .step.locked')?.dataset.index,
    progress: document.getElementById('phase-progress').textContent,
    head: document.getElementById('head-char').textContent
  }))()`);
  check('切换完整 / 聚焦 / 极简不重置轴、不丢当前步',
    stateKept.layout === 'track' && stateKept.runtimePhase === 'loop' && stateKept.runtimeIndex === 11 &&
    stateKept.locked === '11' && stateKept.progress === '12 / 32' && stateKept.head === '散华' &&
    trackLayout.locked === '11' && trackLayout.density === '8',
    JSON.stringify({ stateKept, trackLayout }));

  // 极简与缩小到顶栏分别保留
  Windows.setCompact(true);
  const compactMode = await waitFor(() => readWin(`(() => ({
    compact: document.getElementById('overlay-root').classList.contains('compact'),
    layout: document.getElementById('overlay-root').dataset.layout,
    viewport: getComputedStyle(document.getElementById('viewport')).display,
    key: document.getElementById('compact-key').textContent.trim()
  }))()`), 3000);
  Windows.setCompact(false);
  await sleep(350);
  check('极简布局与缩小到顶栏分别保留',
    !!compactMode && compactMode.compact && compactMode.layout === 'track' &&
    compactMode.viewport === 'none' && compactMode.key === 'R' &&
    await readWin(`document.getElementById('overlay-root').dataset.layout === 'track' &&
      getComputedStyle(document.getElementById('viewport')).display !== 'none'`),
    JSON.stringify(compactMode));

  // 缩放 100% / 125% / 150% 与窄窗密度
  const scaleChecks = [];
  for (const target of [1, 1.25, 1.5]) {
    Windows.setOverlayScale(target);
    await sleep(520);
    const b = win.getBounds();
    const expected = b.width / 980;
    for (let i = 0; i < 20; i += 1) {
      const current = Number(await readWin(`document.getElementById('overlay-root').style.getPropertyValue('--ui-scale')`));
      if (Math.abs(current - expected) < 0.012) break;
      await sleep(100);
    }
    const snap = await readWin(`(() => {
      const locked = document.querySelector('#track .step.locked');
      const art = locked.querySelector('.step-art').getBoundingClientRect();
      const key = locked.querySelector('.keycap').getBoundingClientRect();
      return {
        uiScale: Number(document.getElementById('overlay-root').style.getPropertyValue('--ui-scale')),
        alignError: ${alignErrorExpr},
        columnError: Math.abs((art.left + art.width / 2) - (key.left + key.width / 2))
      };
    })()`);
    scaleChecks.push({ target, width: b.width, height: b.height, expected, ...snap });
  }
  Windows.setOverlayScale(1);
  await sleep(500);
  check('100% / 125% / 150% 缩放均保持指针与图标键帽对齐',
    scaleChecks.every(s => s.alignError >= 0 && s.alignError < 1 && s.columnError < 1 &&
      Math.abs(s.uiScale - s.expected) < 0.02),
    JSON.stringify(scaleChecks));

  const setWidth = async w => {
    win.setSize(w, Math.round(w / 4.9));
    await sleep(650);
  };
  await setWidth(700);
  const narrow700 = await readWin(`(() => {
    const root = document.getElementById('overlay-root');
    return { w: root.clientWidth, density: root.dataset.density, focusAhead: root.dataset.focusAhead, miniAhead: root.dataset.miniAhead };
  })()`);
  await setLayout('focus');
  const narrowFocus = await readWin(`(() => ({
    visible: [...document.querySelectorAll('#track .step')]
      .filter(el => getComputedStyle(el).display !== 'none').length,
    ahead: document.getElementById('overlay-root').dataset.focusAhead
  }))()`);
  await setLayout('mini');
  const narrowMini = await readWin(`(() => ({
    visible: [...document.querySelectorAll('#track .step, #track .step-ghost')]
      .filter(el => getComputedStyle(el).display !== 'none').length,
    density: document.getElementById('overlay-root').dataset.density
  }))()`);
  await setLayout('track');
  await setWidth(500);
  const narrow500 = await readWin(`(() => {
    const root = document.getElementById('overlay-root');
    return {
      w: root.clientWidth, density: root.dataset.density,
      focusAhead: root.dataset.focusAhead, miniAhead: root.dataset.miniAhead,
      alignError: ${alignErrorExpr}
    };
  })()`);
  await setLayout('focus');
  const narrowFocusNarrow = await readWin(`[...document.querySelectorAll('#track .step')].filter(el => getComputedStyle(el).display !== 'none').length`);
  await setLayout('mini');
  const narrowMiniNarrow = await readWin(`[...document.querySelectorAll('#track .step, #track .step-ghost')].filter(el => getComputedStyle(el).display !== 'none').length`);
  await setLayout('track');
  win.setSize(980, 200);
  await sleep(650);
  check('窄窗 700 宽：完整 6 格 / 聚焦后二（共 3 步）/ 极简 10+ 个操作',
    narrow700.density === '6' && narrow700.focusAhead === '2' &&
    narrowFocus.visible === 3 && narrowFocus.ahead === '2' &&
    narrowMini.visible >= 10 && narrowMini.visible <= 16 &&
    Number(narrowMini.density) === narrowMini.visible,
    JSON.stringify({ narrow700, narrowFocus, narrowMini }));
  check('窄窗 500 宽：完整 4 格 / 聚焦预告一步 / 极简 7–10 个操作',
    narrow500.density === '4' && narrow500.focusAhead === '1' &&
    narrowFocusNarrow === 2 && narrowMiniNarrow >= 7 && narrowMiniNarrow <= 10 &&
    narrow500.alignError >= 0 && narrow500.alignError < 1,
    JSON.stringify({ narrow500, narrowFocusNarrow, narrowMiniNarrow }));

  // 全透明锁定：无背板仍读清图标 / 键帽
  await readWin(`window.overlayAPI.saveSettings({ bgAlpha: 0, contentAlpha: 0.9, pointerAlpha: 1, pointerRatio: 0.3, animation: true, showCharName: true, layout: 'track' })`);
  Windows.setEditing(false);
  await sleep(450);
  const clearLocked = await readWin(`(() => {
    const root = document.getElementById('overlay-root');
    const locked = document.querySelector('#track .step.locked');
    const key = locked.querySelector('.keycap');
    const art = locked.querySelector('.step-art');
    const otherKey = document.querySelector('#track .step.next .keycap');
    return {
      bgClear: root.classList.contains('bg-clear'),
      editing: root.classList.contains('editing'),
      top: getComputedStyle(document.querySelector('.panel-top')).display,
      progressBar: getComputedStyle(document.querySelector('.panel-progress')).display,
      keyBg: getComputedStyle(key).backgroundImage,
      keyColor: getComputedStyle(key).color,
      artBg: getComputedStyle(art).backgroundImage,
      otherKeyBg: otherKey ? getComputedStyle(otherKey).backgroundColor : '',
      trackOpacity: getComputedStyle(document.getElementById('track')).opacity,
      alignError: ${alignErrorExpr}
    };
  })()`);
  check('全透明锁定时保留模块暗底与香槟金当前键帽，仍清晰可读',
    clearLocked.bgClear && !clearLocked.editing && clearLocked.top === 'none' && clearLocked.progressBar === 'none' &&
    /linear-gradient/.test(clearLocked.keyBg) && /rgb\(26, 22, 16\)/.test(clearLocked.keyColor) &&
    /gradient/.test(clearLocked.artBg) && /rgba\(8, 12, 22/.test(clearLocked.otherKeyBg) &&
    Number(clearLocked.trackOpacity) > 0.5 && clearLocked.alignError >= 0 && clearLocked.alignError < 1,
    JSON.stringify(clearLocked));

  // 中英文切换（顶栏文案、动作、长按、预告模板）
  sendAxis('overlay:language', 'en');
  const enSnap = await waitFor(() => readWin(`(() => {
    if (document.documentElement.lang !== 'en') return null;
    return {
      status: document.getElementById('play-status').textContent,
      lang: document.documentElement.lang,
      char: document.getElementById('head-char').textContent,
      action: document.getElementById('head-action').textContent,
      next: document.getElementById('head-next').textContent,
      hold: document.querySelector('.step-hold') ? document.querySelector('.step-hold').textContent.trim() : '',
      layout: document.querySelector('#layout-select option[value="track"]').textContent.trim()
    };
  })()`), 3000);
  sendAxis('overlay:language', 'zh');
  const zhSnap = await waitFor(() => readWin(`(() => {
    if (document.documentElement.lang !== 'zh-CN') return null;
    return {
      lang: document.documentElement.lang,
      char: document.getElementById('head-char').textContent,
      action: document.getElementById('head-action').textContent,
      next: document.getElementById('head-next').textContent,
      hold: document.querySelector('.step-hold') ? document.querySelector('.step-hold').textContent.trim() : ''
    };
  })()`), 3000);
  check('英文界面顶栏 / 切人预告 / 长按 / 布局选项同步翻译',
    !!enSnap && enSnap.lang === 'en' && enSnap.char === 'Sanhua' &&
    enSnap.action === 'Resonance Liberation' && enSnap.next === 'Next: switch to Camellya' &&
    enSnap.hold === 'Hold' && enSnap.layout === 'Full',
    JSON.stringify(enSnap));
  check('英文底栏同步显示当前段落与用时', /Loop/.test(enSnap.status) &&
    /Used/.test(enSnap.status) && !/[\u4e00-\u9fff]/.test(enSnap.status), enSnap.status);
  check('切回中文后恢复原文',
    !!zhSnap && zhSnap.lang === 'zh-CN' && zhSnap.char === '散华' &&
    zhSnap.action === '共鸣解放' && zhSnap.next === '下步切椿' && zhSnap.hold === '长按',
    JSON.stringify(zhSnap));

  // 长键名与缺图回退
  Windows.updateAxis({
    name: '长键名与缺图', team: ['camellya', 'sanhua', 'ghost-char'],
    startupSteps: [
      { type: 'skill', charId: 'camellya', action: 'dodge', inputs: ['ShiftLeft', 'Mouse2', 'KeyE'] },
      { type: 'skill', charId: 'ghost-char', action: 'resonance' },
      { type: 'switch', to: 'ghost-char' },
      { type: 'note', text: '等待变奏条充满后切换角色', advance: 'manual', hint: '手动确认' }
    ],
    loopSteps: []
  });
  await waitFor(() => readWin(`document.querySelectorAll('#track .step').length === 4 && !!document.querySelector('#track .step.locked')`), 4000);
  await sleep(500);
  const fallbackSnap = await readWin(`(() => {
    const steps = [...document.querySelectorAll('#track .step')];
    const first = steps[0];
    const ghostSkill = steps[1];
    const ghostSwitch = steps[2];
    const broken = [...document.querySelectorAll('#track .step img')]
      .filter(img => img.isConnected && getComputedStyle(img).display !== 'none' && img.complete && !img.naturalWidth);
    const key0 = first.querySelector('.keycap');
    const keyRect = key0.getBoundingClientRect();
    const stepRect = first.getBoundingClientRect();
    return {
      keyText: key0.textContent.trim(),
      title: first.title,
      keyFits: keyRect.left >= stepRect.left - 1 && keyRect.right <= stepRect.right + 1,
      keyEllipsis: key0.scrollWidth >= key0.clientWidth,
      widths: steps.map(el => Math.round(el.getBoundingClientRect().width)),
      ghostSkillFallback: ghostSkill.querySelector('.art-fallback').textContent.trim(),
      ghostSkillFallbackShown: getComputedStyle(ghostSkill.querySelector('.art-fallback')).display !== 'none',
      ghostSkillKey: ghostSkill.querySelector('.keycap').textContent.trim(),
      ghostSwitchFallback: ghostSwitch.querySelector('.art-fallback').textContent.trim(),
      ghostSwitchKey: ghostSwitch.querySelector('.keycap').textContent.trim(),
      brokenCount: broken.length,
      height: Math.round(first.getBoundingClientRect().height)
    };
  })()`);
  check('长键名（Shift / RMB / E）键帽在格内截断且不撑破布局',
    fallbackSnap.keyText === 'Shift / RMB / E' && fallbackSnap.title.includes(fallbackSnap.keyText) && fallbackSnap.keyFits &&
    new Set(fallbackSnap.widths).size === 1,
    JSON.stringify(fallbackSnap));
  check('缺图角色显示动作简称 / 首字占位，保留键帽且无破图',
    fallbackSnap.ghostSkillFallback === '技' && fallbackSnap.ghostSkillFallbackShown &&
    fallbackSnap.ghostSkillKey === 'E' && fallbackSnap.ghostSwitchFallback === 'g' &&
    fallbackSnap.ghostSwitchKey === '3' && fallbackSnap.brokenCount === 0 &&
    fallbackSnap.height === 94,
    JSON.stringify(fallbackSnap));

  sendAxis('axis:state', { state: 'running', phase: 'startup', index: 3, total: 4, mode: 'input', step: null });
  const noteReady = await waitFor(() => readWin(`(() => {
    const note = document.querySelector('#track .step.note.locked');
    const status = document.getElementById('play-status');
    return note?.querySelector('.keycap')?.textContent.trim() === 'F10' &&
      status.textContent.includes('等待变奏条充满后切换角色') && status.textContent.includes('手动确认') &&
      getComputedStyle(status).display !== 'none' && getComputedStyle(note.querySelector('.step-hint')).display === 'none';
  })()`), 2500);
  check('全透明手动注释保留 F10、注释和提示，不与底栏重复叠字', !!noteReady);

  // 单步循环与空轴
  Windows.updateAxis({
    name: '单步循环', team: team32,
    startupSteps: [],
    loopSteps: [{ type: 'skill', charId: 'camellya', action: 'resonance' }],
    loop: true
  });
  await waitFor(() => readWin(`document.querySelectorAll('#track .step').length === 1 && !!document.querySelector('#track .step.locked')`), 3000);
  sendAxis('axis:progress', { from: 0, index: 0, phase: 'loop', matched: true, total: 1, loopRestart: true });
  await sleep(320);
  const single = await readWin(`(() => ({
    steps: document.querySelectorAll('#track .step').length,
    ghosts: document.querySelectorAll('#track .step-ghost').length,
    locked: document.querySelector('#track .step.locked')?.dataset.index,
    link: document.querySelector('#track .step.locked')?.dataset.link || '',
    arriving: !!document.querySelector('.step-ghost.arriving'),
    progress: document.getElementById('phase-progress').textContent,
    alignError: ${alignErrorExpr}
  }))()`);
  check('单步循环与空轴不会重复重建或错位，循环步仍连接下一轮副本',
    single.steps === 1 && single.ghosts === 1 && single.locked === '0' && !single.arriving &&
    single.link === 'next' && single.progress === '1 / 1' &&
    single.alignError >= 0 && single.alignError < 1,
    JSON.stringify(single));
  Windows.updateAxis({ name: '', team: [], startupSteps: [], loopSteps: [], loop: true });
  const empty = await waitFor(() => readWin(`(() => {
    if (document.querySelectorAll('#track .step').length !== 0) return null;
    return {
      hint: getComputedStyle(document.getElementById('empty-hint')).display,
      head: document.getElementById('head-char').textContent,
      progress: document.getElementById('phase-progress').textContent
    };
  })()`), 3000);
  const emptyLinks = await readWin(LINK_AUDIT);
  check('空轴显示占位且顶栏不残留旧步骤，不画悬空三角',
    !!empty && empty.hint !== 'none' && empty.head === '' && empty.progress === '' &&
    emptyLinks.linkCount === 0,
    JSON.stringify({ empty, links: emptyLinks.linkCount }));

  // 注释步骤不产生假链接；相同按键连续步骤仍由三角分辨为两步
  Windows.updateAxis({
    name: '注释与连续同键', team: team32, startupSteps: [],
    loopSteps: [
      { type: 'skill', charId: 'camellya', action: 'resonance' },
      { type: 'note', text: '等待变奏', advance: 'manual' },
      { type: 'skill', charId: 'sanhua', action: 'resonance' },
      { type: 'skill', charId: 'sanhua', action: 'resonance' },
      { type: 'switch', to: 'camellya' }
    ],
    loop: false
  });
  const noteLinkReady = await waitFor(() => readWin(`(() => {
    const steps = [...document.querySelectorAll('#track .step')];
    if (steps.length !== 5 || !steps[0].classList.contains('locked')) return null;
    return {
      links: [...document.querySelectorAll('#track [data-link]')].map(el => ({
        idx: el.dataset.index, cls: el.className, link: el.dataset.link,
        type: el.dataset.type || (el.classList.contains('note') ? 'note' : '')
      })),
      noteLinked: !!steps[1].dataset.link,
      prevLinked: !!steps[0].dataset.link,
      sameKeyCards: steps.filter(el => /skill/.test(el.className) && el.querySelector('.keycap') &&
        el.querySelector('.keycap').textContent.trim() === 'E').length
    };
  })()`), 3000);
  check('注释与虚拟占位不产生假链接；连续同键步骤各自保留三角连接',
    !!noteLinkReady && noteLinkReady.links.length === 2 &&
    !noteLinkReady.noteLinked && !noteLinkReady.prevLinked &&
    noteLinkReady.links.every(l => l.idx === '2' || l.idx === '3') &&
    noteLinkReady.sameKeyCards === 3,
    JSON.stringify(noteLinkReady));

  /* 7.10 P0 调整面板滑块真实鼠标拖动（CDP Input，127% 缩放） */

  console.log('\n调整面板滑块鼠标拖动（P0）');
  Windows.updateAxis(PROTOTYPE);
  await waitFor(() => readWin(`document.querySelectorAll('#track .step').length > 0 && !!document.querySelector('#track .step.locked')`), 4000);
  await readWin(`window.overlayAPI.saveSettings({
    bgAlpha: 0.9, contentAlpha: 0.9, pointerAlpha: 1, pointerRatio: 0.3,
    animation: true, showCharName: true, layout: 'track', layoutsByWidth: {},
    sound: false, appearance: { fontScale: 1, accent: '', hud: '', cardRadius: 0, cardHeight: 0 }
  })`);
  await sleep(320);
  Windows.setEditing(true);
  Windows.setOverlayScale(1.27);
  // 独立于前面的位置记忆用例，避免测试窗覆盖桌面中心的鼠标活动区。
  const work = screen.getPrimaryDisplay().workArea;
  win.setPosition(work.x, work.y);
  await waitFor(async () => {
    const b = win.getBounds();
    const s = Number(await readWin(`document.getElementById('overlay-root').style.getPropertyValue('--ui-scale')`));
    return Math.abs(s - b.width / 980) < 0.012;
  }, 4000);
  await sleep(260);
  await readWin(`(() => {
    const p = document.getElementById('adjust-panel');
    if (p.hidden) document.getElementById('btn-adjust').click();
    return true;
  })()`);
  await sleep(260);

  const sliderOrder = await readWin(`(() => {
    const panel = document.getElementById('adjust-panel');
    const siblings = [...panel.parentElement.children];
    const panelIdx = siblings.indexOf(panel);
    const afterDrag = ['viewport', 'panel-progress', 'play-status', 'btn-lock-reveal']
      .map(id => panelIdx > siblings.findIndex(el => el.id === id));
    const region = id => getComputedStyle(document.getElementById(id)).webkitAppRegion;
    return {
      last: panelIdx === siblings.length - 1,
      afterDrag,
      panelRegion: region('adjust-panel'),
      sliderRegions: ['slider-bg', 'slider-content', 'slider-pointer', 'slider-ratio', 'slider-scale'].map(region)
    };
  })()`);
  check('调整面板位于轨道 / 状态条之后，面板与五个滑块均为 no-drag（Windows 拖拽区域不再覆盖）',
    sliderOrder.last && sliderOrder.afterDrag.every(Boolean) &&
    sliderOrder.panelRegion === 'no-drag' && sliderOrder.sliderRegions.every(r => r === 'no-drag'),
    JSON.stringify(sliderOrder));

  // Electron 原生窗口层（Windows WM_NCHITTEST）命中验证：滑块应为 HTCLIENT(1)，编辑栏空白仍为 HTCAPTION(2)
  if (process.platform === 'win32') {
    const hitPoints = await readWin(`(() => {
      const out = {};
      for (const id of ['slider-bg', 'slider-content', 'slider-pointer', 'slider-ratio', 'slider-scale']) {
        const r = document.getElementById(id).getBoundingClientRect();
        out[id] = { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) };
      }
      const bar = document.getElementById('edit-bar').getBoundingClientRect();
      out.editBarBlank = { x: Math.round(bar.left + bar.width * 0.55), y: Math.round(bar.top + bar.height / 2) };
      return out;
    })()`);
    const wb = win.getContentBounds();
    // 当前 PowerShell 探针使用逻辑坐标，不能再给内容区偏移乘一次显示缩放。
    const nativeHits = await nativeWindowHitTest(
      win,
      Object.entries(hitPoints).map(([name, p]) => ({ name, x: Math.round(wb.x + p.x), y: Math.round(wb.y + p.y) }))
    );
    const hitMap = Object.fromEntries(nativeHits.map(h => [h.name, h.hit]));
    check('Windows 原生命中：127% 缩放下五个滑块为 HTCLIENT(1)，编辑栏空白仍可拖动窗口(2)',
      ['slider-bg', 'slider-content', 'slider-pointer', 'slider-ratio', 'slider-scale']
        .every(id => hitMap[id] === 1) && hitMap.editBarBlank === 2,
      JSON.stringify({ nativeHits, before: wb, after: win.getContentBounds() }));
  }

  const dbg = win.webContents.debugger;
  if (!dbg.isAttached()) dbg.attach('1.3');
  const dispatchMouse = (type, x, y, extra = {}) => dbg.sendCommand('Input.dispatchMouseEvent', {
    type, x, y, button: 'left', clickCount: 1, ...extra
  });
  const dragSlider = async (id, labelId, cssVar, fromFrac, toFrac, steps = 8) => {
    const before = await readWin(`(() => {
      const el = document.getElementById(${JSON.stringify(id)});
      const r = el.getBoundingClientRect();
      return {
        left: r.left, top: r.top, width: r.width, height: r.height,
        value: el.value, label: document.getElementById(${JSON.stringify(labelId)}).textContent
      };
    })()`);
    const boundsBefore = win.getBounds();
    const y = before.top + before.height / 2;
    const x0 = before.left + before.width * fromFrac;
    const x1 = before.left + before.width * toFrac;
    await dispatchMouse('mousePressed', x0, y, { buttons: 1 });
    const mid = [];
    for (let i = 1; i <= steps; i += 1) {
      const x = x0 + (x1 - x0) * (i / steps);
      await dispatchMouse('mouseMoved', x, y, { buttons: 1 });
      await sleep(70);
      const cur = await readWin(`(() => {
        const el = document.getElementById(${JSON.stringify(id)});
        const root = document.getElementById('overlay-root');
        return {
          value: el.value,
          label: document.getElementById(${JSON.stringify(labelId)}).textContent,
          css: ${cssVar ? `root.style.getPropertyValue(${JSON.stringify(cssVar)})` : "''"}
        };
      })()`);
      mid.push({ ...cur, bounds: win.getBounds() });
    }
    await dispatchMouse('mouseReleased', x1, y, { buttons: 0 });
    await sleep(650);
    const after = await readWin(`(() => {
      const el = document.getElementById(${JSON.stringify(id)});
      const root = document.getElementById('overlay-root');
      return {
        value: el.value,
        label: document.getElementById(${JSON.stringify(labelId)}).textContent,
        css: ${cssVar ? `root.style.getPropertyValue(${JSON.stringify(cssVar)})` : "''"},
        panelOpen: !document.getElementById('adjust-panel').hidden
      };
    })()`);
    const boundsAfter = win.getBounds();
    const unique = [...new Set(mid.map(m => m.value))];
    return { before, mid, after, boundsBefore, boundsAfter, unique };
  };
  const midBoundsStable = (drag) => drag.mid.every(m =>
    m.bounds.x === drag.boundsBefore.x && m.bounds.y === drag.boundsBefore.y &&
    m.bounds.width === drag.boundsBefore.width && m.bounds.height === drag.boundsBefore.height);
  const boundsTrace = drag => drag.mid.map(m => [m.bounds.x, m.bounds.y, m.bounds.width, m.bounds.height]);
  const cssMatches = (value, css) => Math.abs(Number(css) - Number(value) / 100) < 0.011;

  try {
    // 首次拖动前明确激活测试窗口，避免窗口被其他应用遮挡时第一次按下只用于激活
    win.focus();
    await sleep(200);
    const bgDrag = await dragSlider('slider-bg', 'adj-bg-val', '--overlay-bg-alpha', 0.15, 0.75);
    check('背景透明度滑块可真实鼠标拖动：中间值连续、数字 / CSS 同步、不移动窗口',
      bgDrag.unique.length >= 4 && midBoundsStable(bgDrag) &&
      bgDrag.mid.every(m => m.label === m.value + '%' && cssMatches(m.value, m.css)) &&
      Number(bgDrag.after.value) >= 70 && Number(bgDrag.after.value) <= 86 &&
      bgDrag.after.label === bgDrag.after.value + '%' && cssMatches(bgDrag.after.value, bgDrag.after.css) &&
      bgDrag.after.panelOpen,
      JSON.stringify({ unique: bgDrag.unique, before: bgDrag.boundsBefore,
        bounds: boundsTrace(bgDrag), after: bgDrag.after }));

    const contentDrag = await dragSlider('slider-content', 'adj-content-val', '--overlay-content-alpha', 0.85, 0.3);
    check('内容透明度滑块可真实鼠标拖动：中间值连续、数字 / CSS 同步、不移动窗口',
      contentDrag.unique.length >= 4 && midBoundsStable(contentDrag) &&
      contentDrag.mid.every(m => m.label === m.value + '%' && cssMatches(m.value, m.css)) &&
      Number(contentDrag.after.value) >= 18 && Number(contentDrag.after.value) <= 35 &&
      contentDrag.after.label === contentDrag.after.value + '%' &&
      cssMatches(contentDrag.after.value, contentDrag.after.css) && contentDrag.after.panelOpen,
      JSON.stringify({ unique: contentDrag.unique, before: contentDrag.boundsBefore,
        bounds: boundsTrace(contentDrag), after: contentDrag.after }));

    const pointerDrag = await dragSlider('slider-pointer', 'adj-pointer-val', '--overlay-pointer-alpha', 0.9, 0.25);
    check('指针透明度滑块可真实鼠标拖动（从 100% 边界开始）：中间值连续、CSS 同步',
      pointerDrag.unique.length >= 4 && midBoundsStable(pointerDrag) &&
      pointerDrag.mid.every(m => m.label === m.value + '%' && cssMatches(m.value, m.css)) &&
      Number(pointerDrag.after.value) >= 12 && Number(pointerDrag.after.value) <= 30 &&
      pointerDrag.after.label === pointerDrag.after.value + '%' &&
      cssMatches(pointerDrag.after.value, pointerDrag.after.css) && pointerDrag.after.panelOpen,
      JSON.stringify({ unique: pointerDrag.unique, after: pointerDrag.after }));

    const ratioDrag = await dragSlider('slider-ratio', 'adj-ratio-val', '--pointer-ratio', 0.45, 0.85);
    check('指针位置滑块可真实鼠标拖动（20–40% 范围）：中间值连续、CSS 同步',
      ratioDrag.unique.length >= 4 && midBoundsStable(ratioDrag) &&
      ratioDrag.mid.every(m => m.label === m.value + '%' && cssMatches(m.value, m.css)) &&
      Number(ratioDrag.after.value) >= 35 && Number(ratioDrag.after.value) <= 40 &&
      ratioDrag.after.label === ratioDrag.after.value + '%' &&
      cssMatches(ratioDrag.after.value, ratioDrag.after.css) && ratioDrag.after.panelOpen,
      JSON.stringify({ unique: ratioDrag.unique, before: ratioDrag.boundsBefore,
        bounds: boundsTrace(ratioDrag), mid: ratioDrag.mid, after: ratioDrag.after }));

    const scaleDrag = await dragSlider('slider-scale', 'adj-scale-val', '', 0.75, 0.45, 10);
    const targetScale = Number(scaleDrag.after.value) / 100;
    const savedAfterDrag = JSON.parse(fs.readFileSync(SETTINGS_FILE, 'utf8')).overlay;
    // 初始处于 127%（滑杆按 5% 步进显示 125）；首次未改变值的采样保留 127% 标签，值变化后必须与滑杆一致
    const scalePreviewLabelsOk = scaleDrag.mid.every(m =>
      m.label === m.value + '%' || (m.value === scaleDrag.before.value && m.label === scaleDrag.before.label));
    check('缩放滑块拖动期间不改变窗口尺寸与滑块坐标（无漂移 / 无回弹），松手后一次提交并同步数值',
      scaleDrag.unique.length >= 4 && midBoundsStable(scaleDrag) && scalePreviewLabelsOk &&
      Number(scaleDrag.after.value) >= 85 && Number(scaleDrag.after.value) <= 100 &&
      scaleDrag.after.label === scaleDrag.after.value + '%' && scaleDrag.after.panelOpen &&
      Math.abs(scaleDrag.boundsAfter.width - 980 * targetScale) <= 4 &&
      Math.abs(scaleDrag.boundsAfter.width / scaleDrag.boundsAfter.height - 4.9) < 0.06 &&
      Math.abs(Number(savedAfterDrag.scale) - targetScale) < 0.015,
      JSON.stringify({ unique: scaleDrag.unique, labels: scaleDrag.mid.map(m => [m.value, m.label]),
        before: scaleDrag.boundsBefore, bounds: boundsTrace(scaleDrag),
        after: scaleDrag.after, boundsAfter: scaleDrag.boundsAfter,
        savedScale: savedAfterDrag.scale }));

    // 设置落盘 + 调整面板关闭重开保持
    const savedInteractive = JSON.parse(fs.readFileSync(SETTINGS_FILE, 'utf8')).overlay;
    check('四个外观滑块最终值写入 overlay-settings.json',
      Math.abs(savedInteractive.bgAlpha - Number(bgDrag.after.value) / 100) < 0.011 &&
      Math.abs(savedInteractive.contentAlpha - Number(contentDrag.after.value) / 100) < 0.011 &&
      Math.abs(savedInteractive.pointerAlpha - Number(pointerDrag.after.value) / 100) < 0.011 &&
      Math.abs(savedInteractive.pointerRatio - Number(ratioDrag.after.value) / 100) < 0.011,
      JSON.stringify(savedInteractive));

    await readWin(`document.getElementById('btn-adjust-close').click(); true`);
    await sleep(160);
    const closedPanel = await readWin(`document.getElementById('adjust-panel').hidden`);
    await readWin(`document.getElementById('btn-adjust').click(); true`);
    await sleep(220);
    const reopenValues = await readWin(`(() => {
      const v = id => document.getElementById(id).value;
      const t = id => document.getElementById(id).textContent;
      return {
        hidden: document.getElementById('adjust-panel').hidden,
        bg: v('slider-bg'), content: v('slider-content'), pointer: v('slider-pointer'),
        ratio: v('slider-ratio'), scale: v('slider-scale'), scaleLabel: t('adj-scale-val')
      };
    })()`);
    check('关闭并重新打开调整面板后五个滑块保持最终设置',
      closedPanel === true && reopenValues.hidden === false &&
      reopenValues.bg === bgDrag.after.value && reopenValues.content === contentDrag.after.value &&
      reopenValues.pointer === pointerDrag.after.value && reopenValues.ratio === ratioDrag.after.value &&
      reopenValues.scale === scaleDrag.after.value, JSON.stringify(reopenValues));

    // 锁定 / 解锁往返后仍可操作（穿透开关不回归）
    Windows.setEditing(false);
    await sleep(240);
    const lockHit = ignoreCalls[ignoreCalls.length - 1];
    const lockedFocusable = win.isFocusable();
    Windows.setEditing(true);
    await sleep(260);
    win.focus();
    await sleep(160);
    const unlockHit = ignoreCalls[ignoreCalls.length - 1];
    await readWin(`(() => { const p = document.getElementById('adjust-panel'); if (p.hidden) document.getElementById('btn-adjust').click(); return true; })()`);
    await sleep(200);
    const afterLockDrag = await dragSlider('slider-bg', 'adj-bg-val', '--overlay-bg-alpha', 0.75, 0.4);
    check('锁定穿透 → 解锁后调整面板滑块仍可鼠标拖动',
      !!lockHit && lockHit.flag === true && lockedFocusable === false &&
      !!unlockHit && unlockHit.flag === false && win.isFocusable() === true &&
      afterLockDrag.unique.length >= 4 && midBoundsStable(afterLockDrag) &&
      Number(afterLockDrag.after.value) < Number(bgDrag.after.value) && afterLockDrag.after.panelOpen,
      JSON.stringify({ lockHit, unlockHit, lockedFocusable, before: bgDrag.after.value, after: afterLockDrag.after.value, unique: afterLockDrag.unique }));

    // 内容透明度 0% 后仍可鼠标拖动恢复
    await readWin(`window.overlayAPI.saveSettings({ contentAlpha: 0 })`);
    await sleep(300);
    const contentZero = await readWin(`(() => {
      const root = document.getElementById('overlay-root');
      return {
        css: root.style.getPropertyValue('--overlay-content-alpha'),
        value: document.getElementById('slider-content').value,
        label: document.getElementById('adj-content-val').textContent
      };
    })()`);
    const contentRestore = await dragSlider('slider-content', 'adj-content-val', '--overlay-content-alpha', 0.05, 0.55);
    check('内容透明度 0% 时仍可拖动滑块恢复可见内容',
      contentZero.css === '0' && contentZero.value === '0' && contentZero.label === '0%' &&
      contentRestore.unique.length >= 3 &&
      Number(contentRestore.after.value) >= 42 && Number(contentRestore.after.value) <= 60 &&
      cssMatches(contentRestore.after.value, contentRestore.after.css) &&
      contentRestore.after.panelOpen,
      JSON.stringify({ contentZero, unique: contentRestore.unique, after: contentRestore.after }));

    // 缩放滑块专项：50 / 75 / 100 / 125 / 150% 通过滑杆输入路径提交，127% 通过窗口缩放路径覆盖
    const readScaleSnapshot = () => readWin(`(() => {
      const panel = document.getElementById('adjust-panel');
      if (panel.hidden) document.getElementById('btn-adjust').click();
      const pr = panel.getBoundingClientRect();
      const ids = ['slider-bg', 'slider-content', 'slider-pointer', 'slider-ratio', 'slider-scale'];
      const sliders = ids.map(id => {
        const el = document.getElementById(id);
        const r = el.getBoundingClientRect();
        const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
        return { id, width: r.width, left: r.left, right: r.right, top: r.top, bottom: r.bottom, hit: hit ? hit.id : '' };
      });
      return {
        panel: { left: pr.left, top: pr.top, right: pr.right, bottom: pr.bottom },
        panelBottom: pr.bottom, innerHeight: innerHeight,
        uiScale: Number(document.getElementById('overlay-root').style.getPropertyValue('--ui-scale')),
        scaleLabel: document.getElementById('adj-scale-val').textContent,
        scaleValue: document.getElementById('slider-scale').value,
        sliders
      };
    })()`);
    const setScaleThroughSlider = async percent => {
      await readWin(`(() => {
        const s = document.getElementById('slider-scale');
        s.value = ${JSON.stringify(String(percent))};
        s.dispatchEvent(new Event('input', { bubbles: true }));
        return true;
      })()`);
      await sleep(620);
      await waitFor(async () => {
        const b = win.getBounds();
        const s = Number(await readWin(`document.getElementById('overlay-root').style.getPropertyValue('--ui-scale')`));
        return Math.abs(s - b.width / 980) < 0.012;
      }, 3000);
    };
    const scaleMatrix = [];
    for (const percent of [50, 75, 100, 125, 150]) {
      await setScaleThroughSlider(percent);
      const snap = await readScaleSnapshot();
      const bounds = win.getBounds();
      const expectedScale = bounds.width / 980;
      const inside = snap.sliders.every(s => s.width > 0 &&
        s.left >= snap.panel.left - 1 && s.right <= snap.panel.right + 1 &&
        s.top >= snap.panel.top - 1 && s.bottom <= snap.panel.bottom + 1 && s.hit === s.id);
      scaleMatrix.push({
        target: percent + '%', width: bounds.width, height: bounds.height, ratio: bounds.width / bounds.height,
        uiScale: snap.uiScale, expectedScale, scaleLabel: snap.scaleLabel, inside,
        panelBottom: snap.panelBottom, innerHeight: snap.innerHeight
      });
    }
    Windows.setOverlayScale(1.27);
    await sleep(560);
    await waitFor(async () => {
      const b = win.getBounds();
      const s = Number(await readWin(`document.getElementById('overlay-root').style.getPropertyValue('--ui-scale')`));
      return Math.abs(s - b.width / 980) < 0.012;
    }, 3000);
    {
      const snap = await readScaleSnapshot();
      const bounds = win.getBounds();
      const expectedScale = bounds.width / 980;
      const inside = snap.sliders.every(s => s.width > 0 &&
        s.left >= snap.panel.left - 1 && s.right <= snap.panel.right + 1 &&
        s.top >= snap.panel.top - 1 && s.bottom <= snap.panel.bottom + 1 && s.hit === s.id);
      scaleMatrix.push({
        target: '127%', width: bounds.width, height: bounds.height, ratio: bounds.width / bounds.height,
        uiScale: snap.uiScale, expectedScale, scaleLabel: snap.scaleLabel, inside,
        panelBottom: snap.panelBottom, innerHeight: snap.innerHeight
      });
    }
    check('50% / 75% / 100% / 125% / 127% / 150% 缩放下面板、五个滑块命中与窗口比例正常',
      scaleMatrix.every(s => Math.abs(s.uiScale - s.expectedScale) < 0.02 &&
        Math.abs(s.ratio - 4.9) < 0.08 && s.inside &&
        s.panelBottom <= s.innerHeight + 1 &&
        Math.abs(parseFloat(s.scaleLabel) - Math.round(s.expectedScale * 100)) <= 1),
      JSON.stringify(scaleMatrix));

    // 键盘方向键微调缩放滑块 (100% → 105% → 100%)
    await setScaleThroughSlider(100);
    const widthAt100 = win.getBounds().width;
    await readWin(`(() => {
      const p = document.getElementById('adjust-panel');
      if (p.hidden) document.getElementById('btn-adjust').click();
      document.getElementById('slider-scale').focus();
      return true;
    })()`);
    await sleep(160);
    const keyInfo = async (key, code, vk) => {
      await dbg.sendCommand('Input.dispatchKeyEvent', { type: 'keyDown', key, code, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk });
      await dbg.sendCommand('Input.dispatchKeyEvent', { type: 'keyUp', key, code, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk });
      await sleep(480);
      return readWin(`(() => ({
        value: document.getElementById('slider-scale').value,
        label: document.getElementById('adj-scale-val').textContent
      }))()`).then(v => Object.assign(v, { width: win.getBounds().width }));
    };
    const keyUp = await keyInfo('ArrowRight', 'ArrowRight', 39);
    const keyDown = await keyInfo('ArrowLeft', 'ArrowLeft', 37);
    check('缩放滑块支持键盘方向键微调并同步窗口尺寸（100% ↔ 105%）',
      keyUp.value === '105' && keyUp.label === '105%' &&
      Math.abs(keyUp.width / widthAt100 - 1.05) < 0.025 &&
      keyDown.value === '100' && keyDown.label === '100%' &&
      Math.abs(keyDown.width - widthAt100) <= 3,
      JSON.stringify({ widthAt100, keyUp, keyDown }));
  } finally {
    if (dbg.isAttached()) dbg.detach();
  }

  // 重载渲染进程后按落盘设置恢复（不依赖内存状态）
  const persistBeforeReload = JSON.parse(fs.readFileSync(SETTINGS_FILE, 'utf8')).overlay;
  await new Promise(resolve => {
    win.webContents.once('did-finish-load', resolve);
    win.webContents.reload();
  });
  await waitFor(() => win.webContents.executeJavaScript(
    `document.querySelectorAll('#track .step').length > 0 && typeof OverlayEditBar !== 'undefined'`), 6000);
  Windows.setEditing(true);
  await sleep(420);
  const reloadedSliders = await win.webContents.executeJavaScript(`(() => {
    const p = document.getElementById('adjust-panel');
    if (p.hidden) document.getElementById('btn-adjust').click();
    const v = id => document.getElementById(id).value;
    const t = id => document.getElementById(id).textContent;
    return {
      bg: v('slider-bg'), bgLabel: t('adj-bg-val'),
      content: v('slider-content'), contentLabel: t('adj-content-val'),
      pointer: v('slider-pointer'), pointerLabel: t('adj-pointer-val'),
      ratio: v('slider-ratio'), ratioLabel: t('adj-ratio-val'),
      scale: v('slider-scale'), scaleLabel: t('adj-scale-val')
    };
  })()`);
  check('关闭悬浮窗渲染进程重载后按持久化设置恢复五个滑块',
    Number(reloadedSliders.bg) === Math.round(persistBeforeReload.bgAlpha * 100) &&
    Number(reloadedSliders.content) === Math.round(persistBeforeReload.contentAlpha * 100) &&
    Number(reloadedSliders.pointer) === Math.round(persistBeforeReload.pointerAlpha * 100) &&
    Number(reloadedSliders.ratio) === Math.round(persistBeforeReload.pointerRatio * 100) &&
    Math.abs(parseFloat(reloadedSliders.scaleLabel) - Math.round(persistBeforeReload.scale * 100)) <= 1,
    JSON.stringify({ reloadedSliders, persistBeforeReload }));

  // 恢复正常设置，避免影响后续自解锁 / 截图用例
  await win.webContents.executeJavaScript(`window.overlayAPI.saveSettings({
    bgAlpha: 0.9, contentAlpha: 0.9, pointerAlpha: 1, pointerRatio: 0.3,
    animation: true, showCharName: true, layout: 'track', layoutsByWidth: {},
    sound: false, appearance: { fontScale: 1, accent: '', hud: '', cardRadius: 0, cardHeight: 0 }
  })`);
  Windows.setOverlayScale(1);
  await sleep(420);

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

  /* 9. O1–O6 截图（O16_SCREENSHOT_DIR 指定时生成） */

  if (SHOT_DIR) {
    await captureO16Screenshots(Windows, PROTOTYPE);
  }

  /* 9. 收尾 */

  try { backend.server.close(); } catch {}
}

/* ---------- O1–O6 代表性截图 ---------- */

async function captureO16Screenshots(Windows, axis) {
  fs.mkdirSync(SHOT_DIR, { recursive: true });
  Windows.showOverlay(axis);
  const win = Windows.getOverlayWindow();
  if (!win) return;
  if (win.webContents.isLoading()) {
    await new Promise(resolve => win.webContents.once('did-finish-load', resolve));
  }
  const read = source => win.webContents.executeJavaScript(source);
  const record = [];
  const shot = async name => {
    const img = await win.webContents.capturePage();
    const size = img.getSize();
    fs.writeFileSync(path.join(SHOT_DIR, name), img.toPNG());
    record.push({ name, width: size.width, height: size.height, bounds: win.getBounds() });
    console.log('  截图 ' + name + ' ' + size.width + '×' + size.height + ' · 窗口 ' +
      win.getBounds().width + '×' + win.getBounds().height);
  };
  const send = (channel, payload) => win.webContents.send(channel, payload);
  const settle = ms => sleep(ms || 480);
  const setLayout = async layout => {
    await read(`(() => {
      const select = document.getElementById('layout-select');
      select.value = ${JSON.stringify(layout)};
      select.dispatchEvent(new Event('change', { bubbles: true }));
      return true;
    })()`);
    await settle(1050);
  };

  await sleep(900);
  await read(`window.overlayAPI.saveSettings({
    bgAlpha: 0.9, contentAlpha: 0.9, pointerAlpha: 1, pointerRatio: 0.3,
    scale: 1, animation: true, showCharName: true, layout: 'track', layoutsByWidth: {},
    sound: false, appearance: { fontScale: 1, accent: '', hud: '', cardRadius: 0, cardHeight: 0 }
  })`);
  await settle(520);
  Windows.setEditing(false);
  await settle(280);
  send('axis:state', { state: 'running', phase: 'loop', index: 11, total: 32, loop: true, mode: 'input', step: null });
  await settle(560);

  await shot('o16-track-step12.png');
  win.setSize(560, Math.round(560 / 4.9));
  await settle(760);
  await shot('o16-track-step12-narrow.png');
  win.setSize(980, 200);
  await settle(760);

  send('axis:state', { state: 'running', phase: 'loop', index: 12, total: 32, loop: true, mode: 'input', step: null });
  await settle(520);
  await shot('o16-track-switch-step13.png');

  send('axis:state', { state: 'running', phase: 'loop', index: 31, total: 32, loop: true, mode: 'input', step: null });
  await settle(700);
  await shot('o16-track-heavy-step32-next-round.png');

  send('axis:progress', { from: 31, index: 0, phase: 'loop', matched: true, total: 32, loopRestart: true });
  send('axis:state', { state: 'running', phase: 'loop', index: 0, total: 32, loop: true, mode: 'timed', step: null });
  await sleep(85);
  await shot('o16-track-wrap-step32-to-1.png');
  await settle(520);

  send('axis:state', { state: 'running', phase: 'loop', index: 11, total: 32, loop: true, mode: 'input', step: null });
  await settle(520);
  await setLayout('focus');
  await shot('o16-focus-step12.png');
  win.setSize(560, Math.round(560 / 4.9));
  await settle(760);
  await shot('o16-focus-step12-narrow.png');
  win.setSize(980, 200);
  await settle(760);

  await setLayout('mini');
  await shot('o16-mini-step12.png');
  win.setSize(560, Math.round(560 / 4.9));
  await settle(760);
  await shot('o16-mini-step12-narrow.png');
  win.setSize(980, 200);
  await settle(760);
  send('axis:state', { state: 'running', phase: 'loop', index: 31, total: 32, loop: true, mode: 'input', step: null });
  await settle(620);
  await shot('o16-mini-heavy-step32.png');

  await setLayout('track');
  send('axis:state', { state: 'running', phase: 'loop', index: 11, total: 32, loop: true, mode: 'input', step: null });
  await settle(520);
  await read(`window.overlayAPI.saveSettings({ bgAlpha: 0 })`);
  await settle(520);
  await shot('o16-transparent-locked.png');
  await read(`document.body.style.setProperty('background', 'linear-gradient(135deg, #e7dcc4, #a9c1d1 55%, #7d8fa5)', 'important'); true`);
  await settle(200);
  await shot('o16-transparent-locked-bright-bg.png');
  await read(`document.body.style.removeProperty('background'); true`);
  await settle(200);

  await read(`window.overlayAPI.saveSettings({ bgAlpha: 0.9, layout: 'track' })`);
  Windows.setEditing(true);
  await settle(420);
  await read(`document.getElementById('btn-adjust').click(); true`);
  await settle(260);
  await shot('o16-edit-adjust-panel.png');
  await read(`document.getElementById('btn-adjust-close').click(); true`);
  Windows.setEditing(false);
  await settle(260);

  send('overlay:language', 'en');
  await settle(520);
  await shot('o16-track-step12-en.png');
  send('overlay:language', 'zh');
  await settle(420);

  console.log('  截图输出目录: ' + SHOT_DIR + '（共 ' + record.length + ' 张）');
  if (win && !win.isDestroyed()) Windows.closeOverlay();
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
    if (p.layout === 'track' || p.layout === 'focus' || p.layout === 'mini') next.layout = p.layout;
    if (p.layoutsByWidth && typeof p.layoutsByWidth === 'object') next.layoutsByWidth = p.layoutsByWidth;
    if (typeof p.sound === 'boolean') next.sound = p.sound;
    if (Number.isFinite(p.soundVolume)) next.soundVolume = clamp(p.soundVolume, 0, 1);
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

// Windows 原生窗口层 WM_NCHITTEST 命中探测: 返回每个点的 HT 值 (1=HTCLIENT, 2=HTCAPTION)
// 必须在主进程事件循环可响应时异步执行（同步阻塞会导致 Chromium 无法回应 WM_NCHITTEST）
function nativeWindowHitTest(win, points) {
  return new Promise((resolve, reject) => {
    if (process.platform !== 'win32') return resolve([]);
    const buf = win.getNativeWindowHandle();
    const hwnd = (buf.length >= 8 ? buf.readBigUInt64LE(0) : BigInt(buf.readUInt32LE(0))).toString();
    const ps1 = path.join(TMP, 'native-window-hit.ps1');
    const script = [
      'Add-Type @"',
      'using System;',
      'using System.Runtime.InteropServices;',
      'public static class WWNativeHit {',
      '  [DllImport("user32.dll", SetLastError=true)]',
      '  public static extern IntPtr SendMessage(IntPtr hWnd, uint Msg, IntPtr wParam, IntPtr lParam);',
      '}',
      '"@',
      `$hwnd = [IntPtr]::new([int64]${hwnd})`,
      `$pts = '${JSON.stringify(points)}' | ConvertFrom-Json`,
      '$out = @()',
      'foreach ($p in $pts) {',
      '  $x = [int]$p.x; $y = [int]$p.y',
      '  $lp = [IntPtr]::new([int64]((($y -band 0xFFFF) * 65536) + ($x -band 0xFFFF)))',
      '  $r = [WWNativeHit]::SendMessage($hwnd, 0x0084, [IntPtr]::Zero, $lp)',
      '  $out += [pscustomobject]@{ name = $p.name; hit = [int64]$r }',
      '}',
      '$out | ConvertTo-Json -Compress'
    ].join('\r\n');
    fs.writeFileSync(ps1, script, 'utf8');
    const exe = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
    const child = spawn(fs.existsSync(exe) ? exe : 'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', ps1]);
    let stdout = '';
    let stderr = '';
    let settled = false;
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      try { child.kill(); } catch {}
      reject(new Error('WM_NCHITTEST 探测超时'));
    }, 15000);
    child.stdout.on('data', d => { stdout += d.toString(); });
    child.stderr.on('data', d => { stderr += d.toString(); });
    child.on('error', err => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      reject(err);
    });
    child.on('close', code => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (code !== 0) return reject(new Error(stderr || stdout || ('powershell exit ' + code)));
      try {
        const parsed = JSON.parse(stdout.trim());
        resolve(Array.isArray(parsed) ? parsed : [parsed]);
      } catch (err) {
        reject(new Error('WM_NCHITTEST 输出解析失败: ' + stdout + stderr));
      }
    });
  });
}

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
