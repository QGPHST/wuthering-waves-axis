/* ============================================================
 * Electron 集成测试 · 1.1.0 G1 兼容与体验验收
 *
 * 覆盖:
 *   一、54 组基础矩阵（820×560 / 1180×760 / 1920×1080 × 100% / 125% / 150%
 *       显示缩放 × 简中 / 英文 × 浅色 / 深色 / 自定义配色），每组分别检查
 *       三人分轨与按键谱：真实视口 / devicePixelRatio、主题对比度、语言标签、
 *       顶栏拖动区域与窗口按钮、编队 / 队伍 / 文件 / 保存 / 录制 / 搜索 /
 *       分段 / 视图切换 / 步骤详情 / 跟练预览 / 悬浮入口可点击、两个下拉菜单、
 *       全部步骤可见可点、编辑条 / 技能栏 / 摘要警告、第 8 步选中与文本溢出兜底；
 *       并区分显示缩放（CSS 视口不变，DPR 变化）与页面缩放（视口与 DPR 同时变化）。
 *   二、常用操作：视图切换保持选区/历史/草稿/悬浮窗，插入 E → 冷却警告定位
 *       第 9 步 → 撤销；中英文往返与动态提示/步号/按钮/标题/弹窗；键盘焦点、
 *       Tab / Shift+Tab / Enter / Esc 分层、输入法、删除键与撤销快捷键不误改轴；
 *       抽屉、弹窗、右键菜单、跟练预览、缺图占位、缺角色包占位、经典布局往返。
 *   三、200 步长轴：分轨 / 按键谱分别从第 1 步定位第 200 步（警告、搜索、
 *       跨段同名动作、切换视图、预览退出），核对段名 / 原始索引 / 无空白 /
 *       无重复卡片 / 不丢滚动位置。
 *
 * 运行: electron tests/e2e/editor-compatibility.test.js
 *      可选 G1_SCREENSHOT_DIR=docs/1.1.0 输出 g1-* 代表性截图。
 * 说明: 使用临时 userData 与通用样例，不读取 / 修改 examples/axes/。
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
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'wwaxis-g1-e2e-'));
const SHOT_DIR = process.env.G1_SCREENSHOT_DIR ? path.resolve(process.env.G1_SCREENSHOT_DIR) : '';
app.commandLine.appendSwitch('force-device-scale-factor', '1');
// 测试窗口被终端遮挡时仍持续渲染，避免 rAF / 截图流程停摆导致看门狗超时
app.commandLine.appendSwitch('disable-backgrounding-occluded-windows');
app.commandLine.appendSwitch('disable-renderer-backgrounding');
app.setPath('userData', path.join(TMP, 'userData'));
process.env.WW_AXIS_DATA_DIR = path.join(TMP, 'data');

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

const sleep = ms => new Promise(r => setTimeout(r, ms));

/* ---------- 通用样例（椿、散华、守岸人） ---------- */

const TEAM = ['camellya', 'sanhua', 'shorekeeper'];
const skill = (charId, action, extra) => Object.assign({ type: 'skill', charId, action }, extra || {});
const swap = to => ({ type: 'switch', to, duration: 0.5 });
const sampleAxis = () => ({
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
});

/* ---------- 可控桌面桥替身（每次加载重置通用样例） ---------- */

const PRELOAD_SOURCE = `
(() => {
  const team = ${JSON.stringify(TEAM)};
  const axis = ${JSON.stringify(sampleAxis())};
  localStorage.clear();
  localStorage.setItem('wwaxis-first-run-v1', '1');
  localStorage.setItem('wwaxis_editor_layout', 'studio');
  localStorage.setItem('wwaxis_lang', 'zh');
  localStorage.setItem('wuthering_axis_teams_v1', JSON.stringify({
    activeId: 'sample',
    teams: [{ id: 'sample', name: '椿散守', members: team }]
  }));
  localStorage.setItem('wuthering_axis_team_axes_v1', JSON.stringify({ sample: axis }));
  const state = { calls: [], packs: [] };
  window.__g1Desktop = {
    calls: state.calls,
    setPacks: list => { state.packs = Array.isArray(list) ? list : []; },
    counts: () => {
      const count = name => state.calls.filter(c => c[0] === name).length;
      return {
        updateAxis: count('updateAxis'), showOverlay: count('showOverlay'),
        hideOverlay: count('hideOverlay')
      };
    }
  };
  window.wwDesktop = {
    updateAxis(axisData) {
      state.calls.push(['updateAxis', JSON.parse(JSON.stringify(axisData || {}))]);
      return Promise.resolve(true);
    },
    showOverlay(axisData) {
      state.calls.push(['showOverlay', JSON.parse(JSON.stringify(axisData || {}))]);
      return Promise.resolve(true);
    },
    hideOverlay() {
      state.calls.push(['hideOverlay']);
      return Promise.resolve(true);
    },
    minimizeWindow() { state.calls.push(['minimize']); },
    toggleMaximizeWindow() { state.calls.push(['maximize']); },
    closeWindow() { state.calls.push(['close']); },
    onWindowState() {},
    isWindowMaximized() { return Promise.resolve({ maximized: false }); },
    getOverlayStatus() { return Promise.resolve({ visible: false, editing: false }); },
    getRecordStatus() { return Promise.resolve({ recording: false }); },
    onRecordDone() {},
    packs: {
      list() { return Promise.resolve({ ok: true, packs: state.packs }); },
      import() { return Promise.resolve({ ok: false, canceled: true }); },
      openFolder() { return Promise.resolve({ ok: false }); }
    }
  };
})()
`;
const preloadPath = path.join(TMP, 'g1-preload.js');
fs.writeFileSync(preloadPath, PRELOAD_SOURCE, 'utf8');

/* ---------- 页面工具注入 ---------- */

const HELPER_SOURCE = `
(() => {
  const q = sel => document.querySelector(sel);
  const waits = {
    ms: ms => new Promise(r => setTimeout(r, ms)),
    raf: () => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)))
  };
  window.__g1 = {
    wait: waits.ms,
    raf: waits.raf,
    hit(el) {
      if (!el) return { ok: false, missing: true };
      const r = el.getBoundingClientRect();
      const inView = r.width > 0 && r.height > 0 && r.left >= -1 && r.top >= -1 &&
        r.right <= innerWidth + 1 && r.bottom <= innerHeight + 1;
      const cx = Math.max(0, Math.min(innerWidth - 1, r.left + r.width / 2));
      const cy = Math.max(0, Math.min(innerHeight - 1, r.top + r.height / 2));
      const top = document.elementFromPoint(cx, cy);
      const hitOk = !!top && (top === el || el.contains(top) || top.contains(el));
      return {
        ok: inView && hitOk, inView, hitOk,
        box: [Math.round(r.left), Math.round(r.top), Math.round(r.width), Math.round(r.height)],
        text: (el.textContent || '').trim().replace(/\\s+/g, ' ').slice(0, 30)
      };
    },
    snap() {
      return JSON.stringify({
        startup: Timeline.getStartupSteps(), loop: Timeline.getLoopSteps(),
        active: Timeline.getActive(), cs: Timeline.cursorIndex('startup'),
        cl: Timeline.cursorIndex('loop'), sel: Timeline.getSelection(),
        canUndo: Timeline.canUndo(), canRedo: Timeline.canRedo()
      });
    },
    axis() {
      return JSON.stringify({
        startup: Timeline.getStartupSteps(), loop: Timeline.getLoopSteps(),
        active: Timeline.getActive(), cs: Timeline.cursorIndex('startup'),
        cl: Timeline.cursorIndex('loop'), canUndo: Timeline.canUndo(), canRedo: Timeline.canRedo()
      });
    },
    counts() {
      return window.__g1Desktop ? window.__g1Desktop.counts()
        : { updateAxis: 0, showOverlay: 0, hideOverlay: 0 };
    },
    resetWrites() {
      if (window.__g1Spy) window.__g1Spy.saves.length = 0;
      if (window.__g1Desktop) window.__g1Desktop.calls.length = 0;
    },
    saves() { return window.__g1Spy ? window.__g1Spy.saves.length : 0; },
    installSpy() {
      if (window.__g1Spy) return true;
      window.__g1Spy = { saves: [] };
      const original = Storage.saveDraft;
      Storage.saveDraft = function (data) {
        window.__g1Spy.saves.push(JSON.parse(JSON.stringify(data)));
        return original.call(this, data);
      };
      return true;
    },
    mode(mode) {
      const btn = q('#mode-toggle [data-mode="' + mode + '"]');
      if (!btn) throw new Error('missing mode ' + mode);
      btn.click();
      return true;
    },
    seg(seg) {
      const btn = q('.seg-btn[data-segment="' + seg + '"]');
      if (!btn) throw new Error('missing segment ' + seg);
      btn.click();
      return true;
    },
    click(sel, init) {
      const el = q(sel);
      if (!el) throw new Error('missing click target ' + sel);
      el.dispatchEvent(new MouseEvent('click', Object.assign({ bubbles: true, cancelable: true }, init || {})));
      return true;
    },
    key(target, key, init) {
      const el = typeof target === 'string' ? q(target) : target;
      if (!el) throw new Error('missing key target');
      el.dispatchEvent(new KeyboardEvent('keydown', Object.assign({
        key, bubbles: true, cancelable: true
      }, init || {})));
      return true;
    },
    async applyEnv(cfg) {
      if (I18n.getLang() !== cfg.lang) AppLanguage.setLang(cfg.lang);
      Theme.apply(cfg.theme);
      if (Timeline.getViewMode() !== cfg.view) {
        const btn = q('#mode-toggle [data-mode="' + cfg.view + '"]');
        if (btn) btn.click();
      }
      await waits.raf();
      await waits.ms(60);
      return true;
    },
    async audit(cfg) {
      const failures = [];
      const theme = Theme.get();
      const vars = Theme.derive(theme.mode, theme.bg, theme.accent);
      const rootStyle = getComputedStyle(document.documentElement);
      const cssVar = name => rootStyle.getPropertyValue('--' + name).trim().toLowerCase();
      const env = {
        innerWidth, innerHeight, dpr: +devicePixelRatio.toFixed(2),
        pageScale: visualViewport ? +visualViewport.scale.toFixed(2) : null,
        lang: I18n.getLang(), htmlLang: document.documentElement.lang,
        theme: { preset: theme.preset, mode: theme.mode, bg: theme.bg, accent: theme.accent },
        themeModeAttr: document.documentElement.getAttribute('data-theme-mode'),
        view: Timeline.getViewMode()
      };
      if (innerWidth !== cfg.width || innerHeight !== cfg.height) failures.push('viewport=' + innerWidth + 'x' + innerHeight);
      if (Math.abs(env.dpr - cfg.scale) > 0.02) failures.push('dpr=' + env.dpr);
      if (env.pageScale !== null && Math.abs(env.pageScale - 1) > 0.02) failures.push('pageScale=' + env.pageScale);
      if (I18n.getLang() !== cfg.lang) failures.push('lang=' + I18n.getLang());
      if (env.htmlLang !== (cfg.lang === 'en' ? 'en' : 'zh-CN')) failures.push('htmlLang=' + env.htmlLang);
      if (Timeline.getViewMode() !== cfg.view) failures.push('view=' + Timeline.getViewMode());
      if (theme.preset !== cfg.themeId) failures.push('theme=' + theme.preset);
      if (env.themeModeAttr !== theme.mode) failures.push('themeMode=' + env.themeModeAttr);
      if (cssVar('bg') !== String(vars.bg).toLowerCase()) failures.push('bgVar=' + cssVar('bg'));
      if (cssVar('accent') !== String(vars.accent).toLowerCase()) failures.push('accentVar=' + cssVar('accent'));
      if (Theme.contrast(vars.ink, vars['bg-panel']) < 6.9) failures.push('inkContrast');
      if (Theme.contrast(vars['ink-dim'], vars['bg-panel']) < 4.4) failures.push('dimContrast');
      if (Theme.contrast(vars['on-accent'], vars.accent) < 4.4) failures.push('accentContrast');

      const required = [
        '#studio-nav', '#studio-undo', '#studio-redo', '#btn-save', '#btn-team-menu',
        '#btn-export-menu', '#ae-record', '#ae-target-length', '#ae-step-search',
        '#practice-start', '#btn-overlay', '#btn-overlay-edit',
        '#win-min', '#win-max', '#win-close', '#btn-open-character-drawer',
        '.seg-btn[data-segment="startup"]', '.seg-btn[data-segment="loop"]',
        '#mode-toggle [data-mode="lanes"]', '#mode-toggle [data-mode="keys"]',
        '[data-editor-panel="details"]', '[data-editor-panel="roster"]',
        '#btn-add-switch', '#btn-add-note'
      ];
      const controlFails = [];
      required.forEach(sel => {
        const h = window.__g1.hit(q(sel));
        if (!h.ok) controlFails.push({ sel, box: h.box, missing: !!h.missing });
      });
      if (controlFails.length) failures.push('controls:' + JSON.stringify(controlFails));

      const topbar = q('.topbar');
      const tr = topbar.getBoundingClientRect();
      let dragX = null;
      for (let x = Math.round(tr.left) + 2; x < tr.right - 2; x += 4) {
        const el = document.elementFromPoint(x, tr.top + 8);
        if (!el || !topbar.contains(el)) continue;
        const reg = getComputedStyle(el).webkitAppRegion ||
          getComputedStyle(el).getPropertyValue('-webkit-app-region');
        if (reg === 'drag') { dragX = x; break; }
      }
      if (dragX === null) failures.push('topbarDragMissing');
      const winButtons = ['#win-min', '#win-max', '#win-close'].map(sel => {
        const el = q(sel);
        const reg = getComputedStyle(el).webkitAppRegion ||
          getComputedStyle(el).getPropertyValue('-webkit-app-region');
        return { sel, hit: window.__g1.hit(el).ok, noDrag: reg === 'no-drag' };
      });
      if (!winButtons.every(b => b.hit && b.noDrag)) failures.push('windowButtons:' + JSON.stringify(winButtons));

      const menuAudit = async (triggerSel, items) => {
        const trigger = q(triggerSel);
        if (!trigger) return { ok: false, missing: true };
        trigger.click();
        await waits.raf();
        const dd = trigger.closest('.dropdown');
        const open = !!(dd && dd.classList.contains('open'));
        const detail = items.map(sel => {
          const el = q(sel);
          const h = window.__g1.hit(el);
          return { sel, ok: h.ok, box: h.box };
        });
        trigger.click();
        await waits.raf();
        const closed = !(dd && dd.classList.contains('open'));
        return { ok: open && closed && detail.every(item => item.ok), open, closed, detail };
      };
      const teamMenu = await menuAudit('#btn-team-menu',
        ['#btn-team-list', '#btn-open-team-manager', '#btn-recommend', '#btn-generate', '#btn-clear-team']);
      const exportMenu = await menuAudit('#btn-export-menu',
        ['#btn-import', '#btn-lib', '[data-export="txt"]', '[data-export="img"]',
          '[data-export="axis"]', '[data-export="axis-v3"]', '[data-export="skydive"]', '#btn-share', '#btn-save-team-axis', '#btn-clear']);
      if (!teamMenu.ok) failures.push('teamMenu:' + JSON.stringify(teamMenu));
      if (!exportMenu.ok) failures.push('exportMenu:' + JSON.stringify(exportMenu));

      const box = q('#timeline-container');
      const br = box.getBoundingClientRect();
      const inBox = el => {
        const r = el.getBoundingClientRect();
        return r.width > 0 && r.height > 0 && r.left >= br.left - 1 && r.right <= br.right + 1 &&
          r.top >= br.top - 1 && r.bottom <= br.bottom + 1;
      };
      const hitBox = el => window.__g1.hit(el).ok && inBox(el);
      let viewStats = {};
      if (cfg.view === 'lanes') {
        const steps = [...box.querySelectorAll('.lane-step')];
        const avatars = [...box.querySelectorAll('.lane-avatar')];
        const badSteps = steps.filter(el => !hitBox(el)).map(el => el.dataset.index);
        const badAvatars = avatars.filter(el => !hitBox(el)).map(el => el.dataset.charId);
        viewStats = {
          shown: box.classList.contains('show-lanes'), board: !!box.querySelector('.lane-board'),
          steps: steps.length, unique: new Set(steps.map(el => el.dataset.index)).size,
          avatars: avatars.length, badSteps, badAvatars,
          overflowX: box.scrollWidth - box.clientWidth, overflowY: box.scrollHeight - box.clientHeight
        };
        if (!viewStats.shown || !viewStats.board || viewStats.steps !== 10 || viewStats.unique !== 10 ||
            viewStats.avatars !== 3 || badSteps.length || badAvatars.length ||
            viewStats.overflowX > 1 || viewStats.overflowY > 1) {
          failures.push('lanesView:' + JSON.stringify(viewStats));
        }
      } else {
        const groups = [...box.querySelectorAll('.keys-group')];
        const steps = [...box.querySelectorAll('.keys-step')];
        const badSteps = steps.filter(el => !hitBox(el)).map(el => el.dataset.index);
        for (const group of groups) {
          const count = group.querySelectorAll('.keys-step').length;
          const unit = cfg.lang === 'en' ? (count === 1 ? 'step' : 'steps') : '步';
          const label = group.querySelector('.keys-meta')?.textContent;
          if (label !== count + ' ' + unit) failures.push('keysCount:' + label);
        }
        for (const el of box.querySelectorAll('.keys-step + .keys-step')) {
          const arrow = getComputedStyle(el, '::after');
          if (arrow.display === 'none' || arrow.backgroundColor !== 'rgba(0, 0, 0, 0)' ||
              parseFloat(arrow.left) + parseFloat(arrow.width) > 0) {
            failures.push('keysArrow:' + el.dataset.index + '/' + arrow.backgroundColor + '/' + arrow.width);
          }
        }
        viewStats = {
          shown: box.classList.contains('show-keys'), board: !!box.querySelector('.keys-board'),
          groups: groups.length, steps: steps.length,
          unique: new Set(steps.map(el => el.dataset.index)).size, badSteps,
          overflowX: box.scrollWidth - box.clientWidth, overflowY: box.scrollHeight - box.clientHeight
        };
        if (!viewStats.shown || !viewStats.board || viewStats.groups !== 3 || viewStats.steps !== 10 ||
            viewStats.unique !== 10 || badSteps.length ||
            viewStats.overflowX > 1 || viewStats.overflowY > 1) {
          failures.push('keysView:' + JSON.stringify(viewStats));
        }
      }

      const sumWarn = box.querySelector('.sum-warn');
      const warnHit = window.__g1.hit(sumWarn);
      if (!warnHit.ok) failures.push('sumWarn:' + JSON.stringify(warnHit));

      const step7 = box.querySelector(cfg.view === 'lanes'
        ? '.lane-step[data-index="7"]' : '.keys-step[data-index="7"]');
      let selection = { ok: false };
      if (step7) {
        step7.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
        await waits.raf();
        const edit = q('#step-edit');
        const editControls = ['#step-seconds', '[data-edit="less"]', '[data-edit="more"]',
          '[data-edit="earlier"]', '[data-edit="later"]', '[data-edit="remove"]'].map(sel => ({
          sel, ok: window.__g1.hit(q(sel)).ok
        }));
        const expected = cfg.lang === 'en' ? ['Camellya', 'Resonance'] : ['椿', '共鸣'];
        const seName = (q('.se-name')?.textContent || '').trim();
        const seIndex = (q('.se-index')?.textContent || '').trim();
        const seKey = (q('.se-key')?.textContent || '').trim();
        const current = cfg.view === 'lanes'
          ? box.querySelector('.lane-column.current .lane-step')?.dataset.index
          : box.querySelector('.keys-step.current')?.dataset.index;
        selection = {
          cursor: Timeline.cursorIndex('loop'), indexText: seIndex, name: seName, key: seKey, current,
          editHidden: edit.hidden, editInView: window.__g1.hit(edit).ok, editControls,
          ok: Timeline.cursorIndex('loop') === 7 && seIndex === '8 / 10' &&
            expected.every(t => seName.includes(t)) && seKey === 'E' && current === '7' &&
            !edit.hidden && window.__g1.hit(edit).ok && editControls.every(item => item.ok)
        };
        if (!selection.ok) failures.push('selection:' + JSON.stringify(selection));
      } else {
        failures.push('step7Missing');
      }

      const panel = q('#skills-panel');
      const pr = panel.getBoundingClientRect();
      const cards = [...panel.querySelectorAll('.skill-card')];
      const cardFails = cards.filter(el => {
        const h = window.__g1.hit(el);
        const r = el.getBoundingClientRect();
        return !h.ok || r.left < pr.left - 1 || r.right > pr.right + 1 ||
          r.top < pr.top - 1 || r.bottom > pr.bottom + 1;
      }).map(el => (el.textContent || '').trim().slice(0, 16));
      if (cards.length < 8 || cardFails.length) {
        failures.push('skills:' + JSON.stringify({ count: cards.length, cardFails }));
      }

      const clipped = [];
      const textCheck = (root, sel) => {
        root.querySelectorAll(sel).forEach(el => {
          if (el.scrollWidth > el.clientWidth + 1 && el.clientWidth > 0) {
            const title = el.getAttribute('title') || el.closest('[title]')?.getAttribute('title') ||
              el.dataset.tip || el.closest('[data-tip]')?.dataset.tip || '';
            const text = (el.textContent || '').trim();
            if (!title.includes(text)) clipped.push({ sel, text, title });
          }
        });
      };
      textCheck(box, '.lane-name');
      textCheck(box, '.keys-name');
      textCheck(document, '.se-name');
      textCheck(document, '.se-hint');
      cards.forEach(el => {
        el.querySelectorAll('.sk-name, .sk-cd').forEach(child => {
          if (child.offsetWidth > 0 && child.scrollWidth > child.clientWidth + 1) {
            const text = (child.textContent || '').trim();
            if (!(el.title || '').includes(text)) clipped.push({ sel: 'skill', text, title: el.title });
          }
        });
      });
      if (clipped.length) failures.push('clipped:' + JSON.stringify(clipped));

      const labels = {
        save: (q('#btn-save')?.textContent || '').trim(),
        lanes: (q('#mode-toggle [data-mode="lanes"]')?.textContent || '').trim(),
        keys: (q('#mode-toggle [data-mode="keys"]')?.textContent || '').trim(),
        drawer: (q('#btn-open-character-drawer')?.textContent || '').trim(),
        search: q('#ae-step-search')?.getAttribute('placeholder') || ''
      };
      const exp = cfg.lang === 'en'
        ? { save: 'Save axis', lanes: 'Lanes', keys: 'Key chart', drawer: 'Edit team', search: 'Search steps' }
        : { save: '保存为轴', lanes: '分轨', keys: '按键谱', drawer: '编队', search: '搜索步骤' };
      if (Object.keys(exp).some(k => labels[k] !== exp[k])) {
        failures.push('labels:' + JSON.stringify(labels));
      }

      return { env, labels, failures, viewStats, selection, warnHit, teamMenu, exportMenu, clipped, cards: cards.length };
    }
  };
  return true;
})()
`;

let win = null;
const run = code => win.webContents.executeJavaScript(code);

async function waitFor(script, timeout = 15000) {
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
    if (typeof AppRecorder === 'undefined' || typeof TimelineKeysView === 'undefined' || typeof Theme === 'undefined') return false;
    if (!window.__g1Desktop) return false;
    if (document.querySelectorAll('.char-item').length === 0) return false;
    const box = document.getElementById('timeline-container');
    return !!box && box.childElementCount > 0;
  })()`, 15000);
}

async function installHelpers() {
  await run(HELPER_SOURCE);
  await run('window.__g1.installSpy(); window.__g1.resetWrites(); true');
}

async function reloadPage() {
  const loaded = new Promise(resolve => win.webContents.once('did-finish-load', resolve));
  win.webContents.reload();
  await loaded;
  if (!await waitReady()) throw new Error('页面重载后未就绪');
  await sleep(160);
  await installHelpers();
}

async function resize(width, height) {
  if (win.isMinimized()) win.restore();
  win.setContentSize(width, height);
  const ok = await waitFor(`innerWidth === ${width} && innerHeight === ${height}`, 3000);
  if (!ok) throw new Error(`窗口未调整到 ${width}×${height}: ${await run('[innerWidth, innerHeight]')}`);
  await sleep(180);
}

async function cdpScreenshot(name, width, height) {
  if (!SHOT_DIR) return;
  fs.mkdirSync(SHOT_DIR, { recursive: true });
  const shot = await win.webContents.debugger.sendCommand('Page.captureScreenshot', {
    format: 'png', clip: { x: 0, y: 0, width, height, scale: 1 }, captureBeyondViewport: false
  });
  fs.writeFileSync(path.join(SHOT_DIR, name), Buffer.from(shot.data, 'base64'));
}

/* ---------- 矩阵 ---------- */

const SIZES = [[820, 560], [1180, 760], [1920, 1080]];
const SCALES = [1, 1.25, 1.5];
const LANGS = ['zh', 'en'];
const THEMES = [
  { id: 'mist', config: { preset: 'mist' } },
  { id: 'midnight', config: { preset: 'midnight' } },
  { id: 'custom', config: { preset: 'custom', bg: '#e8a45c', accent: '#3b2f9e' } }
];
const VIEWS = ['lanes', 'keys'];

async function runMatrix() {
  console.log('\n一、54 组兼容矩阵（每组检查分轨与按键谱）');
  const dbg = win.webContents.debugger;
  dbg.attach('1.3');
  await run(HELPER_SOURCE + '; window.__g1.installSpy(); true');
  const records = [];
  let passed = 0;
  const shot = async (w, h, scale, lang, themeId, view, extra) => {
    if (!SHOT_DIR) return;
    const hit = w === 820 && h === 560 && scale === 1.5 && lang === 'en' && themeId === 'custom' ||
      w === 1180 && h === 760 && scale === 1.25 && lang === 'en' && themeId === 'custom' ||
      w === 1920 && h === 1080 && scale === 1 && lang === 'zh' && themeId === 'midnight';
    if (!hit) return;
    await sleep(220);
    const name = `g1-${view}-${w}x${h}-${Math.round(scale * 100)}-${lang}-${themeId}.png` + (extra || '');
    await cdpScreenshot(name, w, h);
  };

  for (const [w, h] of SIZES) {
    for (const scale of SCALES) {
      await dbg.sendCommand('Emulation.setDeviceMetricsOverride', {
        width: w, height: h, deviceScaleFactor: scale, mobile: false
      });
      await sleep(40);
      for (const lang of LANGS) {
        for (const theme of THEMES) {
          const comboFails = [];
          const viewResults = [];
          for (const view of VIEWS) {
            await run(`window.__g1.applyEnv(${JSON.stringify({
              lang, theme: theme.config, view
            })})`);
            const res = await run(`window.__g1.audit(${JSON.stringify({
              width: w, height: h, scale, lang, themeId: theme.id, view
            })})`);
            viewResults.push({ view, res });
            if (!res || res.failures.length) {
              comboFails.push({ view, failures: res ? res.failures : ['no result'] });
            }
            const nameBase = w === 1920 && view === 'keys' ? false : true;
            if (nameBase && res && res.failures.length === 0) {
              await shot(w, h, scale, lang, theme.id, view);
            }
          }
          // 语言往返：每组内中英切换后确认实际语言与界面标签
          const rt = await run(`(async () => {
            const before = I18n.getLang();
            AppLanguage.setLang(before === 'en' ? 'zh' : 'en');
            await window.__g1.raf();
            const mid = I18n.getLang();
            AppLanguage.setLang(before);
            await window.__g1.raf();
            await window.__g1.wait(30);
            return { before, mid, after: I18n.getLang(), html: document.documentElement.lang };
          })()`);
          if (!(rt.before === lang && rt.mid === (lang === 'en' ? 'zh' : 'en') && rt.after === lang)) {
            comboFails.push({ roundtrip: rt });
          }
          const env = viewResults[0]?.res?.env || {};
          const record = {
            size: `${w}×${h}`, scale: Math.round(scale * 100), lang, theme: theme.id,
            innerWidth: env.innerWidth, innerHeight: env.innerHeight, dpr: env.dpr,
            views: viewResults.map(item => item.view), ok: comboFails.length === 0
          };
          records.push(record);
          if (record.ok) passed += 1;
          check(`矩阵 ${record.size} ${record.scale}% ${lang}/${theme.id}（实际 ${record.innerWidth}×${record.innerHeight} dpr=${record.dpr}，分轨 + 按键谱）`,
            record.ok, JSON.stringify(comboFails));
        }
      }
    }
  }
  console.log('  矩阵记录（共 ' + records.length + ' 组，每组两视图）:');
  records.forEach(r => console.log(`    ${r.size} ${r.scale}% ${r.lang} ${r.theme} ` +
    `vp=${r.innerWidth}x${r.innerHeight} dpr=${r.dpr} views=${r.views.join('+')} ${r.ok ? '✓' : '✗'}`));
  check('54 组基础组合全部记录实际视口 / DPR / 语言 / 主题 / 两种视图', records.length === 54 && passed === 54,
    `${passed}/${records.length}`);

  // 区分显示缩放与页面缩放：显示缩放保持 CSS 视口不变只改 DPR；页面缩放同时缩小视口与增加 DPR
  await dbg.sendCommand('Emulation.clearDeviceMetricsOverride');
  win.webContents.setZoomFactor(1);
  await sleep(120);
  const baseMetrics = await run('({ w: innerWidth, h: innerHeight, dpr: devicePixelRatio, scale: visualViewport.scale })');
  win.webContents.setZoomFactor(1.25);
  await sleep(180);
  const zoomMetrics = await run('({ w: innerWidth, h: innerHeight, dpr: devicePixelRatio, scale: visualViewport.scale })');
  win.webContents.setZoomFactor(1);
  await sleep(150);
  const restored = await run('({ w: innerWidth, h: innerHeight, dpr: devicePixelRatio })');
  check('页面缩放 125% 同时缩小 CSS 视口并提高 DPR，与显示缩放（视口不变、仅 DPR 变化）可区分',
    baseMetrics.w === restored.w && baseMetrics.h === restored.h &&
    Math.abs(zoomMetrics.dpr - baseMetrics.dpr * 1.25) < 0.03 &&
    zoomMetrics.w < baseMetrics.w * 0.85 && zoomMetrics.h < baseMetrics.h * 0.85 &&
    Math.abs(restored.dpr - baseMetrics.dpr) < 0.02,
    JSON.stringify({ baseMetrics, zoomMetrics, restored }));
  dbg.detach();
  return records;
}

/* ---------- 常用操作 ---------- */

async function runFlow() {
  console.log('\n二-1 选区、视图切换、插入 E、冷却警告定位与撤销（820×560 英文）');
  await reloadPage();
  await resize(820, 560);
  await run(`window.__g1.applyEnv(${JSON.stringify({
    lang: 'en', theme: { preset: 'mist' }, view: 'lanes'
  })})`);
  const flow = await run(`(async () => {
    const g = window.__g1;
    g.resetWrites();
    const before = g.snap();
    g.click('.lane-step[data-index="7"]');
    await g.raf();
    const laneSel = {
      cursor: Timeline.cursorIndex('loop'), index: document.querySelector('.se-index').textContent,
      name: document.querySelector('.se-name').textContent, key: document.querySelector('.se-key').textContent,
      current: document.querySelector('.lane-column.current .lane-step')?.dataset.index
    };
    const selectedSnap = g.snap();
    g.mode('keys');
    await g.raf();
    const keysSel = {
      cursor: Timeline.cursorIndex('loop'), index: document.querySelector('.se-index').textContent,
      current: document.querySelector('.keys-step.current')?.dataset.index,
      sameAxis: g.snap() === selectedSnap, writes: g.saves(), calls: g.counts()
    };
    g.mode('lanes');
    await g.raf();
    const backLanes = {
      cursor: Timeline.cursorIndex('loop'), current: document.querySelector('.lane-column.current .lane-step')?.dataset.index,
      index: document.querySelector('.se-index').textContent, sameAxis: g.snap() === selectedSnap,
      writes: g.saves(), calls: g.counts()
    };
    // 点击椿头像切换底栏角色，再点击共鸣解放插入到第 8 步之后
    document.querySelector('.lane-avatar[data-char-id="camellya"]').click();
    await g.raf();
    const card = document.querySelector('#skills-panel .skill-card[data-action="ultimate"][data-char-id="camellya"]');
    if (!card) return { missingCard: true, laneSel, keysSel, backLanes };
    card.click();
    await g.raf();
    const inserted = {
      len: Timeline.getLoopSteps().length, ninth: Timeline.getLoopSteps()[8],
      cursor: Timeline.cursorIndex('loop'), index: document.querySelector('.se-index').textContent,
      canUndo: Timeline.canUndo()
    };
    await g.wait(380);
    // 插入后切换视图仍保持选区 / 历史，不写草稿 / 不推浮窗
    g.resetWrites();
    g.mode('keys');
    await g.raf();
    const afterInsertKeysCurrent = document.querySelector('.keys-step.current')?.dataset.index;
    const canUndoInKeys = Timeline.canUndo();
    g.mode('lanes');
    await g.raf();
    const switchAfterInsert = {
      current: document.querySelector('.lane-column.current .lane-step')?.dataset.index,
      canUndo: canUndoInKeys && Timeline.canUndo(), cursor: Timeline.cursorIndex('loop'),
      index: document.querySelector('.se-index').textContent, writes: g.saves(), calls: g.counts()
    };
    // 打开警告列表并点击第 11 步冷却警告
    g.resetWrites();
    const openWarn = () => document.querySelector('.tl-summary .sum-warn')?.click();
    openWarn();
    await g.wait(140);
    const warnLinks = [...document.querySelectorAll('#panel-warnings button.warning-link')];
    const target = warnLinks.find(b => b.dataset.segment === 'loop' && Number(b.dataset.index) === 10);
    const warnText = target ? target.textContent : '';
    const axisSteps = () => JSON.stringify({
      startup: Timeline.getStartupSteps(), loop: Timeline.getLoopSteps(),
      canUndo: Timeline.canUndo(), canRedo: Timeline.canRedo()
    });
    const axisBeforeLocate = axisSteps();
    if (target) target.click();
    await g.wait(160);
    const box = document.getElementById('timeline-container');
    const cur = box.querySelector('.lane-column.current .lane-step');
    const cRect = cur?.getBoundingClientRect();
    const bRect = box.getBoundingClientRect();
    const located = {
      found: !!target, warnText, cursor: Timeline.cursorIndex('loop'),
      index: document.querySelector('.se-index').textContent,
      name: document.querySelector('.se-name').textContent,
      key: document.querySelector('.se-key').textContent,
      panel: document.querySelector('.page-editor').dataset.panel,
      tab: document.querySelector('.inspector-tab.active')?.dataset.tab,
      current: cur?.dataset.index || null,
      inView: !!cRect && cRect.left >= bRect.left - 2 && cRect.right <= bRect.right + 2 &&
        cRect.top >= bRect.top - 2 && cRect.bottom <= bRect.bottom + 2,
      marked: cur?.classList.contains('has-warning') || false,
      sameAxis: axisSteps() === axisBeforeLocate, writes: g.saves(), calls: g.counts()
    };
    // 撤销恢复 10 步
    await g.wait(380);
    document.getElementById('studio-undo').click();
    await g.raf();
    const undone = {
      len: Timeline.getLoopSteps().length,
      ninthAction: Timeline.getLoopSteps()[8]?.action,
      index: document.querySelector('.se-index').textContent,
      summary: document.querySelector('.tl-summary .sum-warn b')?.textContent || '',
      canRedo: Timeline.canRedo()
    };
    return { laneSel, keysSel, backLanes, inserted, switchAfterInsert, located, undone, afterInsertKeysCurrent };
  })()`);
  check('820×560 英文：选中第 8 步椿 E，分轨 ↔ 按键谱往返保持索引 7、历史与草稿写入 0',
    flow.laneSel.cursor === 7 && flow.laneSel.index === '8 / 10' && flow.laneSel.name.includes('Camellya') &&
    flow.laneSel.name.includes('Resonance') && flow.laneSel.key === 'E' && flow.laneSel.current === '7' &&
    flow.keysSel.cursor === 7 && flow.keysSel.current === '7' && flow.keysSel.index === '8 / 10' &&
    flow.keysSel.sameAxis && flow.keysSel.writes === 0 &&
    flow.keysSel.calls.updateAxis === 0 && flow.keysSel.calls.showOverlay === 0 && flow.keysSel.calls.hideOverlay === 0 &&
    flow.backLanes.cursor === 7 && flow.backLanes.current === '7' && flow.backLanes.sameAxis &&
    flow.backLanes.writes === 0 && flow.backLanes.calls.updateAxis === 0,
    JSON.stringify({ a: flow.laneSel, b: flow.keysSel, c: flow.backLanes }));
  check('在第 8 步后插入椿共鸣解放成为第 9 步，切换视图保持选中 / 可撤销 / 不写草稿或推送悬浮窗',
    !flow.missingCard && flow.inserted.len === 11 && flow.inserted.ninth?.charId === 'camellya' &&
    flow.inserted.ninth?.action === 'ultimate' && flow.inserted.cursor === 8 &&
    flow.inserted.index === '9 / 11' && flow.inserted.canUndo === true &&
    flow.afterInsertKeysCurrent === '8' &&
    flow.afterInsertKeysCurrent === '8' && flow.switchAfterInsert.current === '8' &&
    flow.switchAfterInsert.canUndo && flow.switchAfterInsert.cursor === 8 &&
    flow.switchAfterInsert.index === '9 / 11' && flow.switchAfterInsert.writes === 0 &&
    flow.switchAfterInsert.calls.updateAxis === 0 && flow.switchAfterInsert.calls.showOverlay === 0,
    JSON.stringify({ ins: flow.inserted, sw: flow.switchAfterInsert }));
  check('点击冷却警告定位到第 11 步并高亮，不写草稿 / 历史 / 推送悬浮窗',
    flow.located?.found && flow.located.cursor === 10 && flow.located.index === '11 / 11' &&
    flow.located.name.includes('Camellya') && flow.located.name.includes('Resonance') &&
    flow.located.current === '10' && flow.located.inView && flow.located.marked &&
    flow.located.panel === 'details' && flow.located.tab === 'step' &&
    flow.located.sameAxis && flow.located.writes === 0 &&
    flow.located.calls.updateAxis === 0 && flow.located.calls.showOverlay === 0,
    JSON.stringify(flow.located));
  check('撤销恢复原 10 步顺序与摘要警告，重做可用',
    flow.undone.len === 10 && flow.undone.ninthAction === 'echo' &&
    flow.undone.index === '8 / 10' && flow.undone.summary === '1' && flow.undone.canRedo,
    JSON.stringify(flow.undone));
}

async function runLanguage() {
  console.log('\n二-2 中英文往返：动态提示、步号、按钮、标题与弹窗（1180×760）');
  await reloadPage();
  await resize(1180, 760);
  const lang = await run(`(async () => {
    const g = window.__g1;
    await g.applyEnv({ lang: 'zh', theme: { preset: 'mist' }, view: 'lanes' });
    await g.wait(40);
    g.click('.lane-step[data-index="7"]');
    g.click('[data-editor-panel="details"]');
    await g.raf();
    g.click('.inspector-tab[data-tab="warnings"]');
    await g.wait(140);
    g.click('.inspector-tab[data-tab="step"]');
    await g.wait(80);
    const read = () => ({
      save: document.querySelector('#btn-save').textContent.trim(),
      lanes: document.querySelector('#mode-toggle [data-mode="lanes"]').textContent.trim(),
      keys: document.querySelector('#mode-toggle [data-mode="keys"]').textContent.trim(),
      drawer: document.querySelector('#btn-open-character-drawer').textContent.trim(),
      placeholder: document.querySelector('#ae-step-search').getAttribute('placeholder'),
      index: document.querySelector('.se-index').textContent.trim(),
      name: document.querySelector('.se-name').textContent.trim(),
      key: document.querySelector('.se-key').textContent.trim(),
      sub: document.querySelector('.step-detail-sub')?.textContent.trim() || '',
      lang: I18n.getLang(), htmlLang: document.documentElement.lang
    });
    const zh = read();
    g.resetWrites();
    const axisBefore = g.axis();
    const select = document.getElementById('set-language');
    select.value = 'en';
    select.dispatchEvent(new Event('change', { bubbles: true }));
    await g.wait(220);
    const en = read();
    g.click('.inspector-tab[data-tab="warnings"]');
    await g.wait(160);
    const warnLocs = [...document.querySelectorAll('#panel-warnings .warning-loc')].map(el => el.textContent);
    g.click('.inspector-tab[data-tab="step"]');
    await g.wait(60);
    // 英文弹窗：角色详情
    AppCharDetail.open('camellya');
    // 等待弹窗的首帧聚焦与翻译完成，再读取当前可见内容。
    await g.raf();
    const modal = {
      on: document.getElementById('modal-char').classList.contains('on') &&
        document.getElementById('char-detail-body').getBoundingClientRect().height > 0,
      title: document.getElementById('char-detail-title').textContent.trim(),
      closeTitle: document.getElementById('modal-char-close').title,
      bodyCjk: /[\\u4e00-\\u9fff]/.test(document.getElementById('char-detail-body').innerText)
    };
    document.getElementById('modal-char-close').click();
    await g.wait(80);
    // 英文抽屉
    const trigger = document.getElementById('btn-open-character-drawer');
    trigger.focus();
    trigger.click();
    await g.wait(280);
    const drawer = {
      title: document.getElementById('character-drawer-title')?.textContent.trim() || '',
      placeholder: document.getElementById('cd-search-input')?.getAttribute('placeholder') || '',
      expanded: trigger.getAttribute('aria-expanded')
    };
    document.activeElement.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    await g.wait(150);
    select.value = 'zh';
    select.dispatchEvent(new Event('change', { bubbles: true }));
    await g.wait(220);
    const back = read();
    return {
      zh, en, back, warnLocs, modal, drawer,
      writes: g.saves(), sameAxis: g.axis() === axisBefore
    };
  })()`);
  const noCjk = text => !/[\u4e00-\u9fff]/.test(text || '');
  check('简体中文界面：按钮 / 步号 / 动态步骤说明 / 标题与步号同步',
    lang.zh.lang === 'zh' && lang.zh.htmlLang === 'zh-CN' &&
    lang.zh.save === '保存为轴' && lang.zh.lanes === '分轨' && lang.zh.keys === '按键谱' &&
    lang.zh.drawer === '编队' && lang.zh.placeholder === '搜索步骤' &&
    lang.zh.index === '8 / 10' && lang.zh.name.includes('椿') && lang.zh.name.includes('共鸣') &&
    lang.zh.key === 'E' && lang.zh.sub.includes('循环轴') && lang.zh.sub.includes('第 8 步'),
    JSON.stringify(lang.zh));
  check('切换 English：动态提示、步号、按钮、标题与警告定位文本跟随语言',
    lang.en.lang === 'en' && lang.en.htmlLang === 'en' &&
    lang.en.save === 'Save axis' && lang.en.lanes === 'Lanes' && lang.en.keys === 'Key chart' &&
    lang.en.drawer === 'Edit team' && lang.en.placeholder === 'Search steps' &&
    lang.en.index === '8 / 10' && lang.en.name.includes('Camellya') && lang.en.name.includes('Resonance') &&
    lang.en.key === 'E' && noCjk(lang.en.name) && noCjk(lang.en.sub) &&
    lang.en.sub.includes('Step 8') && lang.en.sub.includes('Loop') &&
    lang.warnLocs.length === 1 && lang.warnLocs.every(noCjk) &&
    lang.warnLocs[0].includes('Loop Step'),
    JSON.stringify({ en: lang.en, warns: lang.warnLocs }));
  check('英文角色详情弹窗与编队抽屉标题 / 占位符跟随语言',
    lang.modal.on && lang.modal.title === 'Camellya' && noCjk(lang.modal.closeTitle) &&
    !lang.modal.bodyCjk && lang.drawer.expanded === 'true' &&
    lang.drawer.title.length > 0 && noCjk(lang.drawer.title) &&
    lang.drawer.placeholder.length > 0 && noCjk(lang.drawer.placeholder),
    JSON.stringify({ modal: lang.modal, drawer: lang.drawer }));
  check('切回简体中文：按钮、步骤说明、步号恢复，语言切换不写草稿 / 不改轴 / 不改历史',
    lang.back.lang === 'zh' && lang.back.htmlLang === 'zh-CN' &&
    lang.back.save === '保存为轴' && lang.back.lanes === '分轨' && lang.back.keys === '按键谱' &&
    lang.back.drawer === '编队' && lang.back.placeholder === '搜索步骤' &&
    lang.back.index === '8 / 10' && lang.back.name.includes('椿') && lang.back.name.includes('共鸣') &&
    lang.back.sub.includes('循环轴') && lang.back.sub.includes('第 8 步') &&
    lang.writes === 0 && lang.sameAxis,
    JSON.stringify({ back: lang.back, writes: lang.writes, sameAxis: lang.sameAxis }));
}

/* ---------- 键盘 / 输入法 / Esc 分层 ---------- */

async function runKeyboard() {
  console.log('\n二-3 键盘焦点、Tab / Shift+Tab、输入法、Esc 分层（820×560 英文）');
  await reloadPage();
  await resize(820, 560);
  await run(`window.__g1.applyEnv(${JSON.stringify({
    lang: 'en', theme: { preset: 'midnight' }, view: 'lanes'
  })})`);
  await run(`(() => {
    const g = window.__g1;
    window.__focusInfo = () => {
      const a = document.activeElement;
      if (!a) return null;
      const s = getComputedStyle(a);
      return {
        tag: a.tagName, id: a.id, cls: String(a.className || '').slice(0, 36),
        text: (a.textContent || '').trim().slice(0, 24),
        inDrawer: !!a.closest('#character-drawer-root'),
        inDialog: !!a.closest('#modal-ui-dialog'),
        inModal: !!a.closest('#modal-char'),
        inEdit: !!a.closest('#step-edit'),
        fv: a.matches(':focus-visible'),
        ring: s.boxShadow && s.boxShadow !== 'none' || s.outlineStyle !== 'none'
      };
    };
    return true;
  })()`);

  let kbStage = 'init';
  const kb = await withPageFocus(win, async () => {
    const dbg = win.webContents.debugger;
    const stage = name => { kbStage = name; };
    const press = async (key, code, modifiers = 0) => {
      const vk = { Tab: 9, Enter: 13, Escape: 27, Space: 32, Delete: 46, Backspace: 8 }[key];
      await dbg.sendCommand('Input.dispatchKeyEvent', {
        type: 'rawKeyDown', key, code, windowsVirtualKeyCode: vk, modifiers
      });
      await dbg.sendCommand('Input.dispatchKeyEvent', {
        type: 'keyUp', key, code, windowsVirtualKeyCode: vk, modifiers
      });
      await sleep(70);
    };
    const out = {};

    // 搜索框焦点、Tab / Shift+Tab、输入法、删除键、撤销快捷键与 Esc
    stage('searchFocus');
    await run(`(() => {
      const i = document.getElementById('ae-step-search');
      i.focus();
      return true;
    })()`);
    out.searchFocus = await run('window.__focusInfo()');
    await press('Tab', 'Tab');
    out.searchTab = await run('window.__focusInfo()');
    await press('Tab', 'Tab', 8);
    out.searchShiftTab = await run('window.__focusInfo()');

    out.searchSafe = await run(`(async () => {
      const g = window.__g1;
      const input = document.getElementById('ae-step-search');
      const data = () => JSON.stringify([Timeline.getStartupSteps(), Timeline.getLoopSteps(),
        Timeline.canUndo(), Timeline.canRedo()]);
      input.focus();
      const before = data();
      const undoBefore = Timeline.canUndo();
      input.value = '共鸣';
      input.dispatchEvent(new Event('input', { bubbles: true }));
      await g.wait(80);
      const hits = document.querySelectorAll('.search-hit').length;
      // 输入法确认候选词（isComposing / keyCode 229）不定位
      input.dispatchEvent(new KeyboardEvent('keydown', {
        key: 'Enter', isComposing: true, keyCode: 229, bubbles: true, cancelable: true
      }));
      const afterIme = { cursor: Timeline.cursorIndex('loop'), active: Timeline.getActive() };
      // 原生删除 / 撤销快捷键不改轴
      for (const ev of [
        { key: 'Delete', ctrlKey: false },
        { key: 'Backspace', ctrlKey: false },
        { key: 'z', ctrlKey: true },
        { key: 'z', ctrlKey: true, shiftKey: true }
      ]) {
        input.dispatchEvent(new KeyboardEvent('keydown', Object.assign({
          bubbles: true, cancelable: true
        }, ev)));
      }
      const safe = { axisSame: data() === before, undoSame: Timeline.canUndo() === undoBefore,
        undoBefore, undoAfter: Timeline.canUndo(), hits };
      // 普通 Enter 定位命中项
      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
      await g.raf();
      const located = {
        active: Timeline.getActive(), cursor: Timeline.cursorIndex(Timeline.getActive()),
        current: document.querySelector('.tl-step.search-current')?.dataset.index || null
      };
      // Esc 只清空搜索
      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
      await g.raf();
      const cleared = {
        value: input.value, hits: document.querySelectorAll('.search-hit').length,
        active: Timeline.getActive(), cursor: Timeline.cursorIndex(Timeline.getActive())
      };
      return { afterIme, safe, located, cleared, sameAxis: data() === before };
    })()`);

    // 时长输入框：焦点环、Tab / Shift+Tab、Enter 提交、Esc 取消、焦点回到步骤卡
    stage('duration');
    await run(`(async () => {
      const g = window.__g1;
      g.seg('loop');
      await g.raf();
      g.click('.lane-step[data-index="7"]');
      g.click('#step-seconds');
      const s = document.getElementById('step-seconds');
      s.focus();
      return true;
    })()`);
    out.durationFocus = await run('window.__focusInfo()');
    await press('Tab', 'Tab');
    out.durationTab = await run('window.__focusInfo()');
    await press('Tab', 'Tab', 8);
    out.durationShiftTab = await run('window.__focusInfo()');
    await run(`(() => {
      const s = document.getElementById('step-seconds');
      s.focus(); s.select();
      document.execCommand('insertText', false, '1.8');
      return true;
    })()`);
    await press('Enter', 'Enter');
    out.durationEnter = await run(`(() => ({
      value: Timeline.getLoopSteps()[7].duration,
      index: document.querySelector('.se-index')?.textContent,
      focus: window.__focusInfo()
    }))()`);
    await run(`(() => {
      const s = document.getElementById('step-seconds');
      s.focus(); s.select();
      document.execCommand('insertText', false, '9.9');
      return true;
    })()`);
    await press('Escape', 'Escape');
    out.durationEsc = await run(`(() => ({
      value: Timeline.getLoopSteps()[7].duration,
      barValue: document.getElementById('step-seconds').value,
      focus: window.__focusInfo()
    }))()`);
    out.disabled = await run(`(async () => {
      const g = window.__g1;
      g.click('.lane-step[data-index="0"]');
      await g.raf();
      const btn = document.querySelector('[data-edit="earlier"]');
      return { disabled: btn.disabled, matches: btn.matches(':disabled') };
    })()`);
    // 按键谱步骤同样可通过 Tab / Enter 键盘操作
    stage('keysStep');
    await run(`(async () => {
      const g = window.__g1;
      g.mode('keys');
      await g.raf();
      const el = document.querySelector('.keys-step[data-index="5"]');
      if (!el) throw new Error('keys step 5 missing');
      el.focus();
      return true;
    })()`);
    out.keysFocus = await run(`(() => {
      const a = document.activeElement;
      const s = getComputedStyle(a);
      return {
        tag: a.tagName, cls: String(a.className || ''), fv: a.matches(':focus-visible'),
        outline: s.outlineStyle + ' ' + s.outlineWidth
      };
    })()`);
    await press('Enter', 'Enter');
    out.keysEnter = await run(`(() => ({
      cursor: Timeline.cursorIndex('loop'),
      index: document.querySelector('.se-index')?.textContent || '',
      focused: String(document.activeElement?.className || '').includes('keys-step')
    }))()`);
    await run(`(async () => {
      const g = window.__g1;
      g.mode('lanes');
      await g.raf();
      g.click('.lane-step[data-index="7"]');
      await g.raf();
      return true;
    })()`);

    // 抽屉：焦点进入搜索框、搜索中 Esc 分层、关闭后焦点回到入口
    stage('drawer');
    await run(`(() => {
      const t = document.getElementById('btn-open-character-drawer');
      t.focus(); t.click();
      return true;
    })()`);
    await sleep(320);
    out.drawerOpen = await run('window.__focusInfo()');
    await run(`(() => {
      const i = document.getElementById('cd-search-input');
      i.value = 'Shore'; i.dispatchEvent(new Event('input', { bubbles: true })); i.focus();
      return true;
    })()`);
    await press('Escape', 'Escape');
    out.drawerEscSearch = await run(`(() => ({
      open: document.getElementById('character-drawer-root').classList.contains('on'),
      value: document.getElementById('cd-search-input').value,
      focus: window.__focusInfo()
    }))()`);
    await press('Escape', 'Escape');
    out.drawerEscClosed = await run(`(() => ({
      open: document.getElementById('character-drawer-root').classList.contains('on'),
      focus: window.__focusInfo(),
      expanded: document.getElementById('btn-open-character-drawer').getAttribute('aria-expanded')
    }))()`);

    // 抽屉内弹窗：焦点进入弹窗、Tab 循环、Esc 只关闭弹窗、再关抽屉
    stage('modal');
    await run(`(() => {
      const t = document.getElementById('btn-open-character-drawer');
      t.focus(); t.click();
      return true;
    })()`);
    await sleep(320);
    await run(`(() => {
      const b = document.querySelector('#character-drawer-root .cd-char-detail');
      if (b) { b.focus(); b.click(); }
      return true;
    })()`);
    await sleep(180);
    out.modalOpen = await run(`(() => ({
      modal: document.getElementById('modal-char').classList.contains('on'),
      focus: window.__focusInfo()
    }))()`);
    await press('Tab', 'Tab');
    out.modalTab = await run('window.__focusInfo()');
    await press('Tab', 'Tab', 8);
    out.modalShiftTab = await run('window.__focusInfo()');
    await press('Escape', 'Escape');
    out.modalEsc = await run(`(() => ({
      modal: document.getElementById('modal-char').classList.contains('on'),
      drawer: document.getElementById('character-drawer-root').classList.contains('on'),
      focus: window.__focusInfo()
    }))()`);
    await press('Escape', 'Escape');
    out.afterDrawerEsc = await run(`(() => ({
      drawer: document.getElementById('character-drawer-root').classList.contains('on'),
      focus: window.__focusInfo()
    }))()`);

    // 通用输入弹窗：Tab 循环 + Esc 关闭且焦点回到入口
    stage('dialog');
    await run(`(() => {
      const input = document.getElementById('ae-step-search');
      input.focus();
      input.value = '';
      window.__prompt = AppShell.promptDialog('test prompt', 'abc', { title: 'Prompt' });
      return true;
    })()`);
    await sleep(140);
    out.dialogOpen = await run('window.__focusInfo()');
    await press('Tab', 'Tab');
    out.dialogTab1 = await run('window.__focusInfo()');
    await press('Tab', 'Tab');
    out.dialogTab2 = await run('window.__focusInfo()');
    await press('Tab', 'Tab');
    out.dialogTab3 = await run('window.__focusInfo()');
    await press('Tab', 'Tab', 8);
    out.dialogShiftTab = await run('window.__focusInfo()');
    await press('Escape', 'Escape');
    out.dialogEsc = await run(`(() => ({
      open: AppDialogs.isOpen(),
      focus: window.__focusInfo()
    }))()`);

    // 右键菜单与 Esc 分层：菜单先关、再清多选
    stage('menu');
    await run(`(async () => {
      const g = window.__g1;
      g.click('.lane-step[data-index="1"]', { shiftKey: true });
      g.click('.lane-step[data-index="2"]', { shiftKey: true });
      await g.raf();
      return true;
    })()`);
    await run(`(() => {
      const g = window.__g1;
      const el = document.querySelector('.lane-step[data-index="1"]');
      const r = el.getBoundingClientRect();
      el.dispatchEvent(new MouseEvent('contextmenu', {
        bubbles: true, cancelable: true, clientX: r.left + r.width / 2, clientY: r.top + r.height / 2
      }));
      return true;
    })()`);
    out.menu = await run(`(() => {
      const menu = document.querySelector('.ae-step-menu');
      const items = menu ? [...menu.querySelectorAll('button[data-act]')].map(el => ({
        act: el.dataset.act, ok: window.__g1.hit(el).ok
      })) : [];
      return {
        open: !!menu && menu.classList.contains('on'),
        count: items.length, allHit: items.length === 3 && items.every(i => i.ok),
        selection: Timeline.getSelection().length,
        barOn: document.getElementById('ae-selection-bar').classList.contains('on')
      };
    })()`);
    await press('Escape', 'Escape');
    out.menuEsc = await run(`(() => ({
      menuOpen: !!document.querySelector('.ae-step-menu.on'),
      selection: Timeline.getSelection().length,
      barOn: document.getElementById('ae-selection-bar').classList.contains('on')
    }))()`);
    await press('Escape', 'Escape');
    out.selectionEsc = await run(`(() => ({
      selection: Timeline.getSelection().length,
      barOn: document.getElementById('ae-selection-bar').classList.contains('on'),
      cursor: Timeline.cursorIndex('loop')
    }))()`);
    return out;
  }).catch(err => {
    throw new Error('键盘阶段 ' + kbStage + ': ' + (err && err.message ? err.message : err));
  });

  check('搜索框与 Tab / Shift+Tab 焦点可见并回到搜索框',
    kb.searchFocus?.tag === 'INPUT' && kb.searchFocus.id === 'ae-step-search' &&
    kb.searchFocus.fv && kb.searchFocus.ring &&
    kb.searchTab?.tag === 'BUTTON' && kb.searchTab.fv && kb.searchTab.ring &&
    kb.searchShiftTab?.id === 'ae-step-search' && kb.searchShiftTab.fv,
    JSON.stringify({ a: kb.searchFocus, b: kb.searchTab, c: kb.searchShiftTab }));
  check('中文输入法确认候选、Delete / Backspace / Ctrl+Z 不改轴；Enter 定位跨段命中、Esc 只清空搜索',
    kb.searchSafe?.safe.hits > 0 && kb.searchSafe.safe.axisSame && kb.searchSafe.safe.undoSame &&
    kb.searchSafe.afterIme.cursor === -1 && kb.searchSafe.afterIme.active === 'loop' &&
    kb.searchSafe.located.active === 'startup' && kb.searchSafe.located.cursor === 1 &&
    kb.searchSafe.located.current === '1' &&
    kb.searchSafe.cleared.value === '' && kb.searchSafe.cleared.hits === 0 &&
    kb.searchSafe.cleared.active === 'startup' && kb.searchSafe.cleared.cursor === 1 &&
    kb.searchSafe.sameAxis,
    JSON.stringify(kb.searchSafe));
  check('时长输入框焦点可见、Tab / Shift+Tab 留在编辑条内、Enter 提交、Esc 取消后焦点回到步骤卡',
    kb.durationFocus?.id === 'step-seconds' && kb.durationFocus.fv && kb.durationFocus.ring &&
    kb.durationTab?.inEdit === true && kb.durationTab.tag === 'BUTTON' && kb.durationTab.ring &&
    kb.durationShiftTab?.id === 'step-seconds' &&
    kb.durationEnter?.value === 1.8 && kb.durationEnter.index === '8 / 10' &&
    kb.durationEnter.focus?.cls.includes('lane-step') && kb.durationEnter.focus.fv &&
    kb.durationEsc?.value === 1.8 && kb.durationEsc.barValue === '1.8' &&
    kb.durationEsc.focus?.cls.includes('lane-step') && kb.durationEsc.focus.fv,
    JSON.stringify({ a: kb.durationFocus, b: kb.durationTab, c: kb.durationEnter, d: kb.durationEsc }));
  check('首步禁用态：前移按钮 disabled 且不可点击',
    kb.disabled?.disabled === true && kb.disabled.matches === true, JSON.stringify(kb.disabled));
  check('按键谱步骤可聚焦（焦点环可见），按 Enter 选中第 6 步',
    kb.keysFocus?.cls.includes('keys-step') && kb.keysFocus.fv &&
    kb.keysFocus.outline.includes('solid') && kb.keysEnter?.cursor === 5 &&
    kb.keysEnter.index === '6 / 10' && kb.keysEnter.focused,
    JSON.stringify({ focus: kb.keysFocus, enter: kb.keysEnter }));
  check('抽屉打开焦点进入搜索框且可见；搜索中 Esc 先清空、再 Escape 关闭抽屉并回到编队入口',
    kb.drawerOpen?.id === 'cd-search-input' && kb.drawerOpen.fv && kb.drawerOpen.ring &&
    kb.drawerEscSearch?.open === true && kb.drawerEscSearch.value === '' &&
    kb.drawerEscSearch.focus?.id === 'cd-search-input' &&
    kb.drawerEscClosed?.open === false &&
    kb.drawerEscClosed.focus?.id === 'btn-open-character-drawer' &&
    kb.drawerEscClosed.focus.fv && kb.drawerEscClosed.expanded === 'false',
    JSON.stringify({ a: kb.drawerOpen, b: kb.drawerEscSearch, c: kb.drawerEscClosed }));
  check('抽屉内弹窗：焦点进入弹窗、Tab / Shift+Tab 留在弹窗，Esc 只关弹窗并回焦点到抽屉，再关抽屉',
    kb.modalOpen?.modal && kb.modalOpen.focus?.id === 'modal-char-close' && kb.modalOpen.focus.fv &&
    kb.modalTab?.inModal && kb.modalTab.fv &&
    kb.modalShiftTab?.inModal && kb.modalShiftTab.fv &&
    kb.modalEsc?.modal === false && kb.modalEsc.drawer === true &&
    kb.modalEsc.focus?.cls.includes('cd-char-detail') && kb.modalEsc.focus.fv &&
    kb.afterDrawerEsc?.drawer === false &&
    kb.afterDrawerEsc.focus?.id === 'btn-open-character-drawer',
    JSON.stringify({ a: kb.modalOpen, b: kb.modalTab, c: kb.modalEsc, d: kb.afterDrawerEsc }));
  check('通用输入弹窗：输入框自动聚焦、Tab 在弹窗内循环、Esc 关闭后焦点回到原入口',
    kb.dialogOpen?.id === 'ui-dialog-input' && kb.dialogOpen.inDialog && kb.dialogOpen.fv &&
    kb.dialogTab1?.id === 'ui-dialog-cancel' && kb.dialogTab2?.id === 'ui-dialog-ok' &&
    kb.dialogTab3?.id === 'ui-dialog-input' &&
    kb.dialogShiftTab?.id === 'ui-dialog-ok' &&
    kb.dialogEsc?.open === false && kb.dialogEsc.focus?.id === 'ae-step-search' &&
    kb.dialogEsc.focus.fv,
    JSON.stringify({ a: kb.dialogOpen, b: [kb.dialogTab1?.id, kb.dialogTab2?.id, kb.dialogTab3?.id, kb.dialogShiftTab?.id], c: kb.dialogEsc }));
  check('多选后右键批量菜单 3 项可点；Esc 一次只关菜单保留多选，再按一次才清空多选',
    kb.menu?.open && kb.menu.count === 3 && kb.menu.allHit &&
    kb.menu.selection === 2 && kb.menu.barOn &&
    kb.menuEsc?.menuOpen === false && kb.menuEsc.selection === 2 && kb.menuEsc.barOn &&
    kb.selectionEsc?.selection === 0 && kb.selectionEsc.barOn === false &&
    kb.selectionEsc.cursor === 7,
    JSON.stringify({ a: kb.menu, b: kb.menuEsc, c: kb.selectionEsc }));
}

/* ---------- 跟练预览 ---------- */

async function runPreview() {
  console.log('\n二-4 跟练预览：当前键 / 后续键 / 长按提示 / 空格暂停 / 切换视图 / Esc 退出（820×560 英文）');
  await reloadPage();
  await resize(820, 560);
  const preview = await run(`(async () => {
    const g = window.__g1;
    await g.applyEnv({ lang: 'en', theme: { preset: 'custom', bg: '#e8a45c', accent: '#3b2f9e' }, view: 'keys' });
    await g.wait(40);
    Timeline.load({
      startupSteps: [],
      loopSteps: [
        { type: 'skill', charId: 'camellya', action: 'heavy', duration: 1.2, holdMs: 350, hint: 'Hold LMB until the ring fills' },
        { type: 'skill', charId: 'camellya', action: 'normal', duration: 0.4 },
        { type: 'skill', charId: 'camellya', action: 'echo', duration: 0.4 },
        { type: 'skill', charId: 'camellya', action: 'ultimate', duration: 0.6 },
        { type: 'skill', charId: 'camellya', action: 'resonance', duration: 0.6 }
      ]
    }, { active: 'loop' });
    await g.raf();
    g.click('.keys-step[data-index="3"]');
    await g.raf();
    await g.wait(380);
    const before = { snap: g.snap(), writes: 0, calls: g.counts() };
    g.resetWrites();
    document.getElementById('practice-start').click();
    await g.wait(220);
    const strip = document.getElementById('practice-strip');
    const nowKey = strip.querySelector('.pr-now kbd')?.textContent.trim() || '';
    const nextKeys = [...strip.querySelectorAll('.pr-next kbd')].map(k => k.textContent.trim());
    const hintText = strip.querySelector('.pr-hint')?.textContent.trim() || '';
    const hintTitle = strip.querySelector('.pr-hint')?.title || '';
    const stripHit = window.__g1.hit(strip).ok;
    const toggleHit = window.__g1.hit(document.getElementById('practice-toggle')).ok;
    const stopHit = window.__g1.hit(document.getElementById('practice-stop')).ok;
    const gatedBefore = {
      timeline: document.getElementById('timeline-container').inert,
      inspector: document.getElementById('inspector').inert,
      roster: document.getElementById('editor-roster').inert,
      search: document.querySelector('#studio-search .ae-search')?.inert
    };
    // 空格暂停 / 继续
    document.activeElement.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', code: 'Space', bubbles: true, cancelable: true }));
    await g.wait(80);
    const paused = {
      cls: strip.classList.contains('pr-paused'),
      status: strip.querySelector('.pr-status')?.textContent || '',
      toggle: document.getElementById('practice-toggle').textContent.trim(),
      cursor: Timeline.cursorIndex('loop')
    };
    document.activeElement.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', code: 'Space', bubbles: true, cancelable: true }));
    await g.wait(80);
    const resumed = {
      cls: strip.classList.contains('pr-paused'),
      toggle: document.getElementById('practice-toggle').textContent.trim()
    };
    // 预览中切换视图
    g.mode('lanes');
    await g.raf();
    await g.wait(80);
    const switched = {
      hidden: strip.hidden,
      cursor: Timeline.cursorIndex('loop'),
      indexLabel: document.querySelector('.se-index')?.textContent || '',
      currentLane: document.querySelector('.lane-column.current .lane-step')?.dataset.index ?? null,
      view: Timeline.getViewMode()
    };
    // Esc 退出并恢复选区 / 控件可用
    document.activeElement.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    await g.wait(180);
    const after = {
      hidden: strip.hidden,
      startVisible: !document.getElementById('practice-start').hidden,
      toggleHidden: document.getElementById('practice-toggle').hidden,
      stopHidden: document.getElementById('practice-stop').hidden,
      inert: {
        timeline: document.getElementById('timeline-container').inert,
        inspector: document.getElementById('inspector').inert,
        roster: document.getElementById('editor-roster').inert,
        search: document.querySelector('#studio-search .ae-search')?.inert
      },
      snap: g.snap(),
      cursor: Timeline.cursorIndex('loop'),
      indexLabel: document.querySelector('.se-index')?.textContent || '',
      laneCurrent: document.querySelector('.lane-column.current .lane-step')?.dataset.index ?? null,
      chipsLeft: strip.querySelectorAll('.pr-chip').length,
      focusStart: document.activeElement?.id || document.activeElement?.tagName || '',
      writes: g.saves(), calls: g.counts()
    };
    return { before, nowKey, nextKeys, hintText, hintTitle, stripHit, toggleHit, stopHit, gatedBefore, paused, resumed, switched, after };
  })()`);
  check('预览显示当前重击键、最多 3 个后续键、长按与提示文字，入口可点且编辑区 inert',
    preview.nowKey === 'LMB' && preview.nextKeys.length === 3 &&
    preview.nextKeys.join(',') === 'LMB,Q,R' &&
    preview.hintText.includes('350') && preview.hintText.includes('Hold LMB until the ring fills') &&
    preview.hintTitle.includes('Hold LMB until the ring fills') &&
    preview.stripHit && preview.toggleHit && preview.stopHit &&
    preview.gatedBefore.timeline && preview.gatedBefore.inspector &&
    preview.gatedBefore.roster && preview.gatedBefore.search,
    JSON.stringify({ now: preview.nowKey, next: preview.nextKeys, hint: preview.hintText, title: preview.hintTitle, gated: preview.gatedBefore }));
  check('空格暂停 / 继续不改编辑选区；预览中切换视图仍保持原选区且不中断',
    preview.paused.cls && preview.paused.status.length > 0 &&
    preview.paused.toggle === 'Resume' && preview.paused.cursor === 3 &&
    !preview.resumed.cls && preview.resumed.toggle === 'Pause' &&
    preview.switched.hidden === false && preview.switched.cursor === 3 &&
    preview.switched.indexLabel === '4 / 5' && preview.switched.currentLane === '0' &&
    preview.switched.view === 'lanes',
    JSON.stringify({ paused: preview.paused, resumed: preview.resumed, switched: preview.switched }));
  check('Esc 退出预览：恢复原选区与滚动、编辑控件重新可用，无额外草稿写入或悬浮窗推送',
    preview.after.hidden && preview.after.startVisible &&
    preview.after.toggleHidden && preview.after.stopHidden &&
    Object.values(preview.after.inert).every(v => v === false) &&
    preview.after.snap === preview.before.snap &&
    preview.after.cursor === 3 && preview.after.indexLabel === '4 / 5' &&
    preview.after.laneCurrent === '3' && preview.after.chipsLeft === 0 &&
    preview.after.focusStart === 'practice-start' &&
    preview.after.writes === 0 &&
    preview.after.calls.updateAxis === 0 &&
    preview.after.calls.showOverlay === 0 &&
    preview.after.calls.hideOverlay === 0,
    JSON.stringify({ after: preview.after, beforeCalls: preview.before.calls }));
}

/* ---------- 缺图 / 缺包 / 经典布局 ---------- */

async function runFallbackAndClassic() {
  console.log('\n二-5 缺图占位、角色包缺失与经典布局往返');
  await reloadPage();
  await resize(820, 560);
  const fallback = await run(`(async () => {
    const g = window.__g1;
    const box = document.getElementById('timeline-container');
    await g.applyEnv({ lang: 'zh', theme: { preset: 'mist' }, view: 'lanes' });
    await g.wait(40);
    const rectOf = sel => { const el = document.querySelector(sel); if (!el) return null; const r = el.getBoundingClientRect(); return [Math.round(r.width), Math.round(r.height)]; };
    const before = {
      avatar: rectOf('.lane-avatar[data-char-id="camellya"]'),
      skill: rectOf('#skills-panel .skill-card'),
      slot: rectOf('#team-slots .team-slot')
    };
    const imgs = [...document.querySelectorAll('#timeline-container img, #skills-panel img, #team-slots img')];
    const imgCount = imgs.length;
    imgs.forEach(img => { img.src = 'assets/__g1_missing__.png'; });
    await g.wait(700);
    const laneFace = document.querySelector('.lane-avatar[data-char-id="camellya"] .lane-face');
    const laneStepHit = window.__g1.hit(document.querySelector('.lane-step[data-index="7"]')).ok;
    const laneAvatarHit = window.__g1.hit(document.querySelector('.lane-avatar[data-char-id="camellya"]')).ok;
    const skillCard = document.querySelector('#skills-panel .skill-card');
    const skillSpan = skillCard?.querySelector('.sk-icon span');
    const afterLane = {
      remaining: document.querySelectorAll('#timeline-container img, #skills-panel img, #team-slots img').length,
      faceText: (laneFace?.textContent || '').trim(),
      avatarSize: rectOf('.lane-avatar[data-char-id="camellya"]'),
      skillSize: rectOf('#skills-panel .skill-card'),
      slotSize: rectOf('#team-slots .team-slot'),
      skillSpan: skillSpan ? { text: skillSpan.textContent.trim(), display: getComputedStyle(skillSpan).display } : null,
      stepKey: document.querySelector('.lane-step[data-index="7"] .lane-key')?.textContent || '',
      laneStepHit, laneAvatarHit,
      slotAlt: document.querySelector('#team-slots .team-slot img')?.getAttribute('alt') || '',
      slotName: (document.querySelector('#team-slots .team-slot span')?.textContent || '').trim()
    };
    // 按键谱图标 / 头像失败占位
    g.mode('keys');
    await g.raf();
    const keysBefore = { avatar: rectOf('.keys-avatar'), skill: rectOf('#skills-panel .skill-card') };
    const kImgs = [...document.querySelectorAll('#timeline-container img, #skills-panel img')];
    // 按键谱头像会在进入视口后从 data-src 设置 src，两个来源都要指向缺图。
    kImgs.forEach(img => {
      const missing = 'assets/__g1_missing__.png';
      if (img.dataset.src) img.dataset.src = missing;
      img.loading = 'eager';
      img.src = missing;
    });
    const deadline = performance.now() + 2500;
    while (kImgs.some(img => img.isConnected) && performance.now() < deadline) await g.wait(30);
    await g.raf();
    const keysFallback = {
      avatarText: (document.querySelector('.keys-avatar')?.textContent || '').trim(),
      imgsLeft: document.querySelectorAll('#timeline-container img, #skills-panel img').length,
      keycap: document.querySelector('.keys-step[data-index="7"] .keys-keycap')?.textContent || '',
      stepHit: window.__g1.hit(document.querySelector('.keys-step[data-index="7"]')).ok,
      avatarSize: rectOf('.keys-avatar'),
      avatarBefore: keysBefore.avatar,
      skillSize: rectOf('#skills-panel .skill-card'),
      skillBefore: keysBefore.skill,
      skillSpan: (() => { const s = document.querySelector('#skills-panel .sk-icon span'); return s ? { text: s.textContent.trim(), display: getComputedStyle(s).display } : null; })()
    };
    // 点击键帽仍可选中
    const key7 = document.querySelector('.keys-step[data-index="7"]');
    const debugKeys = key7 ? null : {
      active: Timeline.getActive(), view: Timeline.getViewMode(),
      keysSteps: box.querySelectorAll('.keys-step').length,
      keysBoard: !!box.querySelector('.keys-board'),
      laneBoard: !!box.querySelector('.lane-board'),
      loopLen: Timeline.getLoopSteps().length,
      startupLen: Timeline.getStartupSteps().length
    };
    if (key7) key7.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
    await g.raf();
    const clickable = Timeline.cursorIndex('loop') === 7 && document.querySelector('.se-index')?.textContent === '8 / 10';

    // 角色包缺失：保留 ID / 槽位 / 可点击，不抛错
    App.applyTeam(['camellya', 'sanhua', 'g1-ghost']);
    Timeline.load({
      startupSteps: [],
      loopSteps: [
        { type: 'switch', to: 'g1-ghost' },
        { type: 'skill', charId: 'g1-ghost', action: 'resonance', duration: 1.2 },
        { type: 'skill', charId: 'camellya', action: 'normal', duration: 0.4 }
      ]
    }, { active: 'loop' });
    await g.wait(180);
    g.mode('lanes');
    await g.raf();
    const missingLane = {
      avatar: !!document.querySelector('.lane-avatar[data-char-id="g1-ghost"]'),
      face: (document.querySelector('.lane-avatar[data-char-id="g1-ghost"] .lane-face')?.textContent || '').trim(),
      name: (document.querySelector('.lane-avatar[data-char-id="g1-ghost"] .lane-name')?.textContent || '').trim(),
      slot: (document.querySelector('#team-slots .team-slot[data-char-id="g1-ghost"] span')?.textContent || '').trim(),
      steps: document.querySelectorAll('.lane-step').length
    };
    g.mode('keys');
    await g.raf();
    const missingGroup = document.querySelector('.keys-group.keys-missing');
    const missingKeys = {
      group: !!missingGroup,
      avatar: (missingGroup?.querySelector('.keys-avatar')?.textContent || '').trim(),
      name: (missingGroup?.querySelector('.keys-name')?.textContent || '').trim(),
      tag: (missingGroup?.querySelector('.keys-tag')?.textContent || '').trim(),
      steps: document.querySelectorAll('.keys-missing-step').length,
      clickSelect: (() => { const el = document.querySelector('.keys-missing-step'); if (el) el.click(); return Timeline.cursorIndex('loop'); })()
    };
    return { before, imgCount, afterLane, keysFallback, clickable, debugKeys, missingLane, missingKeys };
  })()`);
  check('头像 / 技能图标加载失败：回退首字与图标文字可读、尺寸稳定、键帽与步骤仍可点击',
    fallback.imgCount > 10 && fallback.afterLane.remaining < fallback.imgCount &&
    fallback.afterLane.faceText.length > 0 &&
    fallback.afterLane.avatarSize.join() === fallback.before.avatar.join() &&
    fallback.afterLane.skillSize.join() === fallback.before.skill.join() &&
    fallback.afterLane.slotSize.join() === fallback.before.slot.join() &&
    fallback.afterLane.skillSpan?.display !== 'none' && fallback.afterLane.skillSpan?.text.length > 0 &&
    fallback.afterLane.stepKey === 'E' && fallback.afterLane.laneStepHit && fallback.afterLane.laneAvatarHit &&
    fallback.afterLane.slotAlt === '椿' && fallback.afterLane.slotName === '椿',
    JSON.stringify(fallback.afterLane));
  check('按键谱头像 / 图标失败同样显示占位，键帽可读且可点击选中',
    fallback.keysFallback.avatarText.length > 0 && fallback.keysFallback.imgsLeft === 0 &&
    fallback.keysFallback.keycap === 'E' && fallback.keysFallback.stepHit &&
    fallback.keysFallback.avatarSize.join() === fallback.keysFallback.avatarBefore.join() &&
    fallback.keysFallback.skillSize.join() === fallback.keysFallback.skillBefore.join() &&
    fallback.keysFallback.skillSpan?.display !== 'none' && fallback.keysFallback.skillSpan?.text.length > 0 &&
    fallback.clickable,
    JSON.stringify({ fallback: fallback.keysFallback, debugKeys: fallback.debugKeys }));
  check('角色包缺失：分轨 / 按键谱保留 ID 与槽位、缺数据标签与可点击步骤，不抛错',
    fallback.missingLane.avatar && fallback.missingLane.face === '?' &&
    fallback.missingLane.name.includes('g1-ghost') && fallback.missingLane.slot === 'g1-ghost' &&
    fallback.missingLane.steps === 3 && fallback.missingKeys.group &&
    fallback.missingKeys.avatar === '?' && fallback.missingKeys.name.includes('g1-ghost') &&
    fallback.missingKeys.tag === '缺数据' && fallback.missingKeys.steps === 2 &&
    fallback.missingKeys.clickSelect === 0,
    JSON.stringify({ lane: fallback.missingLane, keys: fallback.missingKeys }));

  if (SHOT_DIR) {
    await reloadPage();
    await resize(820, 560);
    await run(`(async () => {
      const g = window.__g1;
      await g.applyEnv({ lang: 'zh', theme: { preset: 'mist' }, view: 'lanes' });
      await g.wait(80);
      g.click('.lane-step[data-index="7"]');
      await g.raf();
      [...document.querySelectorAll('#timeline-container img, #skills-panel img, #team-slots img')]
        .forEach(img => { img.src = 'assets/__g1_missing__.png'; });
      await g.wait(650);
    })()`);
    const png = (await win.webContents.capturePage()).toPNG();
    fs.mkdirSync(SHOT_DIR, { recursive: true });
    fs.writeFileSync(path.join(SHOT_DIR, 'g1-fallback-820x560-100-zh-light.png'), png);
  }

  console.log('\n二-6 经典布局往返（隔离环境）');
  await reloadPage();
  await resize(1180, 760);
  const classic = await run(`(async () => {
    const g = window.__g1;
    await g.applyEnv({ lang: 'zh', theme: { preset: 'mist' }, view: 'keys' });
    await g.wait(40);
    g.click('.keys-step[data-index="7"]');
    await g.raf();
    const before = { snap: g.snap(), index: document.querySelector('.se-index').textContent };
    g.resetWrites();
    document.querySelector('[data-editor-layout="classic"]').click();
    await g.wait(260);
    const classicView = {
      layout: document.querySelector('.page-editor').dataset.layout,
      navVisible: getComputedStyle(document.getElementById('nav-rail')).display !== 'none',
      viewMode: Timeline.getViewMode(),
      timelineSteps: document.querySelectorAll('#timeline-container .tl-step').length,
      detailSub: document.querySelector('.step-detail-sub')?.textContent || '',
      entryHit: window.__g1.hit(document.getElementById('btn-open-axis-editor')).ok,
      cursor: Timeline.cursorIndex('loop')
    };
    // 经典布局下点击另一段步骤再选回第 8 步
    const other = document.querySelector('#timeline-container .tl-step[data-segment="loop"][data-index="5"]');
    if (other) other.click();
    await g.raf();
    const switched = {
      cursor: Timeline.cursorIndex('loop'),
      sub: document.querySelector('.step-detail-sub')?.textContent || ''
    };
    document.querySelector('#timeline-container .tl-step[data-segment="loop"][data-index="7"]')?.click();
    await g.raf();
    const backSub = document.querySelector('.step-detail-sub')?.textContent || '';
    // 经典「编辑轴」直达工作区（旧全屏编辑面板已移除），恢复最近工作区视图与第 8 步选区
    document.getElementById('btn-open-axis-editor').click();
    await g.wait(240);
    const viaEntry = {
      layout: document.querySelector('.page-editor').dataset.layout,
      oldPanel: !!document.getElementById('axis-editor-overlay'),
      oldZoom: !!document.getElementById('ae-zoom'),
      viewMode: Timeline.getViewMode(),
      currentKey: document.querySelector('.keys-step.current')?.dataset.index ?? null,
      index: document.querySelector('.se-index')?.textContent || '',
      cursor: Timeline.cursorIndex('loop'),
      navHidden: getComputedStyle(document.getElementById('nav-rail')).display === 'none',
      snap: g.snap(),
      writes: g.saves(), calls: g.counts()
    };
    // 经典布局仍可返回，再切回工作区
    document.querySelector('[data-editor-layout="classic"]').click();
    await g.wait(220);
    const classicAgain = {
      layout: document.querySelector('.page-editor').dataset.layout,
      viewMode: Timeline.getViewMode(),
      cursor: Timeline.cursorIndex('loop'),
      entryHit: window.__g1.hit(document.getElementById('btn-open-axis-editor')).ok,
      timelineSteps: document.querySelectorAll('#timeline-container .tl-step').length
    };
    document.querySelector('[data-editor-layout="studio"]').click();
    await g.wait(260);
    const studio = {
      layout: document.querySelector('.page-editor').dataset.layout,
      viewMode: Timeline.getViewMode(),
      currentKey: document.querySelector('.keys-step.current')?.dataset.index ?? null,
      index: document.querySelector('.se-index')?.textContent || '',
      navHidden: getComputedStyle(document.getElementById('nav-rail')).display === 'none',
      snap: g.snap(),
      writes: g.saves(), calls: g.counts()
    };
    return { before, classicView, switched, backSub, viaEntry, classicAgain, studio };
  })()`);
  check('切到经典布局：入口 / 三步内容 / 选区可用，经典「编辑轴」直达工作区且旧全屏面板不存在',
    classic.classicView.layout === 'classic' && classic.classicView.navVisible &&
    classic.classicView.viewMode === 'flat' && classic.classicView.timelineSteps === 14 &&
    classic.classicView.detailSub.includes('第 8 步') && classic.classicView.entryHit &&
    classic.classicView.cursor === 7 && classic.switched.cursor === 5 &&
    classic.switched.sub.includes('第 6 步') && classic.backSub.includes('第 8 步') &&
    classic.viaEntry.layout === 'studio' && classic.viaEntry.oldPanel === false &&
    classic.viaEntry.oldZoom === false && classic.viaEntry.viewMode === 'keys' &&
    classic.viaEntry.currentKey === '7' && classic.viaEntry.index === '8 / 10' &&
    classic.viaEntry.cursor === 7 && classic.viaEntry.navHidden &&
    classic.classicAgain.layout === 'classic' && classic.classicAgain.entryHit &&
    classic.classicAgain.cursor === 7 && classic.classicAgain.timelineSteps === 14,
    JSON.stringify({ a: classic.classicView, b: classic.switched, c: classic.classicAgain,
      viaEntry: classic.viaEntry }));
  check('经典「编辑轴」→ 工作区往返保留按键谱与第 8 步选区、历史不变，不写草稿 / 不推送悬浮窗',
    classic.studio.layout === 'studio' && classic.studio.viewMode === 'keys' &&
    classic.studio.currentKey === '7' && classic.studio.index === '8 / 10' &&
    classic.studio.navHidden &&
    classic.viaEntry.snap === classic.before.snap && classic.viaEntry.writes === 0 &&
    classic.viaEntry.calls.updateAxis === 0 && classic.viaEntry.calls.showOverlay === 0 &&
    classic.viaEntry.calls.hideOverlay === 0 && classic.studio.snap === classic.before.snap &&
    classic.studio.writes === 0 && classic.studio.calls.updateAxis === 0 &&
    classic.studio.calls.showOverlay === 0 && classic.studio.calls.hideOverlay === 0,
    JSON.stringify({ viaEntry: classic.viaEntry, studio: classic.studio }));
}

/* ---------- 200 步长轴 ---------- */

async function runLongAxis() {
  console.log('\n三、200 步长轴：分轨 / 按键谱首步 → 第 200 步、搜索、警告、跨段同名与预览退出');
  await reloadPage();
  await resize(1180, 760);
  await run(`window.__g1.applyEnv(${JSON.stringify({
    lang: 'en', theme: { preset: 'midnight' }, view: 'lanes'
  })})`);
  const setup = await run(`(async () => {
    const g = window.__g1;
    const team = ['camellya', 'sanhua', 'shorekeeper'];
    const loop = [];
    for (let group = 0; group < 40; group += 1) {
      const char = team[group % 3];
      for (let k = 0; k < 5; k += 1) {
        const lastTwo = group === 39 && k >= 3;
        loop.push({
          type: 'skill', charId: char,
          action: lastTwo ? 'ultimate' : 'normal',
          duration: lastTwo ? 2.8 : 0.2,
          ...(group === 39 && k === 4 ? { hint: 'last-step-marker' } : {})
        });
      }
    }
    Timeline.load({
      startupSteps: [
        { type: 'skill', charId: 'camellya', action: 'ultimate', duration: 2.8 },
        { type: 'skill', charId: 'shorekeeper', action: 'normal', duration: 0.2 },
        { type: 'skill', charId: 'shorekeeper', action: 'echo', duration: 0.1 },
        { type: 'skill', charId: 'shorekeeper', action: 'resonance', duration: 1.6 }
      ],
      loopSteps: loop
    }, { active: 'loop' });
    await g.raf();
    await g.wait(450);
    g.resetWrites();
    return { startup: Timeline.getStartupSteps().length, loop: Timeline.getLoopSteps().length };
  })()`);
  check('长轴准备：启动 4 步（含同名共鸣解放）+ 循环 200 步（末步带末步标记与冷却冲突）',
    setup.startup === 4 && setup.loop === 200, JSON.stringify(setup));

  for (const view of ['lanes', 'keys']) {
    const res = await run(`(async () => {
      const g = window.__g1;
      const box = document.getElementById('timeline-container');
      const wait = ms => g.wait(ms);
      const isLanes = ${JSON.stringify(view === 'lanes')};
      const currentEl = () => box.classList.contains('show-keys')
        ? box.querySelector('.keys-step.current')
        : box.querySelector('.lane-column.current .lane-step');
      const stepSelector = (seg, index) => '.tl-step[data-segment="' + seg + '"][data-index="' + index + '"]';
      const inBox = el => {
        if (!el) return false;
        const r = el.getBoundingClientRect();
        const b = box.getBoundingClientRect();
        return r.width > 0 && r.height > 0 && r.left >= b.left - 2 && r.right <= b.right + 2 &&
          r.top >= b.top - 2 && r.bottom <= b.bottom + 2;
      };
      const countStep = (seg, index) => box.querySelectorAll(stepSelector(seg, index)).length;
      const dataOnly = () => JSON.stringify([Timeline.getStartupSteps(), Timeline.getLoopSteps(),
        Timeline.canUndo(), Timeline.canRedo()]);
      const scrollToStart = async () => {
        AppStepPanel.locateStep('loop', 0);
        await g.raf();
        box.scrollLeft = 0;
        box.scrollTop = 0;
        await g.raf();
        await wait(80);
      };
      g.mode(${JSON.stringify(view)});
      await wait(160);
      await scrollToStart();
      const startState = {
        cursor: Timeline.cursorIndex('loop'), index: document.querySelector('.se-index')?.textContent || '',
        active: Timeline.getActive(), scroll: [Math.round(box.scrollLeft), Math.round(box.scrollTop)],
        current: currentEl()?.dataset.index ?? null
      };

      // 1) 警告定位第 200 步
      g.resetWrites();
      const axisBeforeWarn = dataOnly();
      document.querySelector('.tl-summary .sum-warn')?.click();
      await wait(180);
      const warningLinks = [...document.querySelectorAll('#panel-warnings button.warning-link')];
      const warns = warningLinks.map(el => ({
        seg: el.dataset.segment, index: Number(el.dataset.index),
        text: el.textContent.trim().slice(0, 120)
      }));
      const warnBtn = warningLinks.find(el => el.dataset.segment === 'loop' && Number(el.dataset.index) === 199);
      if (warnBtn) warnBtn.click();
      await wait(260);
      const warnState = {
        hasWarn: !!warnBtn, warnText: warnBtn ? warnBtn.textContent : '',
        active: Timeline.getActive(), cursor: Timeline.cursorIndex('loop'),
        indexLabel: document.querySelector('.se-index')?.textContent || '',
        sub: document.querySelector('.step-detail-sub')?.textContent || '',
        name: document.querySelector('.se-name')?.textContent || '',
        current: currentEl()?.dataset.index ?? null,
        currentInView: inBox(currentEl()),
        copies: countStep('loop', 199),
        marked: currentEl()?.classList.contains('has-warning') || false,
        scrollLeft: box.scrollLeft, scrollTop: box.scrollTop,
        sameAxis: dataOnly() === axisBeforeWarn, writes: g.saves(),
        calls: g.counts(),
        laneVirtual: !!box.querySelector('.lane-track.virtual'),
        laneMounted: box.querySelectorAll('.lane-track.virtual .lane-step').length,
        keyMounted: box.querySelectorAll('.keys-step').length,
        keyLogical: Number(box.querySelector('.keys-board')?.dataset.total || 0),
        keyGroups: Number(box.querySelector('.keys-board')?.dataset.groups || 0),
        keyVirtual: box.querySelector('.keys-board')?.dataset.virtual === '1',
        boards: box.querySelectorAll('.keys-board, .lane-board').length
      };

      // 2) 搜索末步标记，从首步定位第 200 步
      await scrollToStart();
      const input = document.getElementById('ae-step-search');
      input.focus();
      g.resetWrites();
      const axisBeforeSearch = dataOnly();
      input.value = 'last-step-marker';
      input.dispatchEvent(new Event('input', { bubbles: true }));
      await wait(140);
      const searchStart = {
        count: document.getElementById('ae-step-search-count')?.textContent || '',
        keyMounted: box.querySelectorAll('.keys-step').length,
        hits: box.querySelectorAll('.search-hit').length,
        cursor: Timeline.cursorIndex('loop')
      };
      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
      await wait(220);
      const searchHit = {
        active: Timeline.getActive(), cursor: Timeline.cursorIndex('loop'),
        indexLabel: document.querySelector('.se-index')?.textContent || '',
        current: currentEl()?.dataset.index ?? null,
        currentInView: inBox(currentEl()),
        searchCurrent: (() => {
          const el = box.querySelector('.search-current');
          return el ? el.dataset.segment + ':' + el.dataset.index : '';
        })(),
        searchCurrentCount: box.querySelectorAll('.search-current').length,
        copies: countStep('loop', 199),
        scrollLeft: box.scrollLeft, scrollTop: box.scrollTop
      };
      // Esc 清空搜索，虚拟渲染恢复
      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
      await wait(180);
      const searchCleared = {
        value: input.value, hits: box.querySelectorAll('.search-hit').length,
        keyVirtual: box.querySelector('.keys-board')?.dataset.virtual === '1',
        keyMounted: box.querySelectorAll('.keys-step').length,
        cursor: Timeline.cursorIndex('loop'), current: currentEl()?.dataset.index ?? null,
        currentInView: inBox(currentEl()),
        laneVirtual: !!box.querySelector('.lane-track.virtual'),
        laneMounted: box.querySelectorAll('.lane-track.virtual .lane-step').length,
        copies: countStep('loop', 199)
      };

      // 3) 跨段同名动作：搜索 resonance liberation，Enter 依次切换 startup:0 → loop:198 → loop:199
      input.focus();
      input.value = 'resonance liberation';
      input.dispatchEvent(new Event('input', { bubbles: true }));
      await wait(140);
      const crossCount = box.querySelectorAll('.search-hit').length;
      const crossCountText = document.getElementById('ae-step-search-count')?.textContent || '';
      const cycle = [];
      for (let i = 0; i < 3; i += 1) {
        input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
        await wait(220);
        const cur = currentEl();
        cycle.push({
          active: Timeline.getActive(), cursor: Timeline.cursorIndex(Timeline.getActive()),
          indexLabel: document.querySelector('.se-index')?.textContent || '',
          sub: document.querySelector('.step-detail-sub')?.textContent || '',
          current: cur?.dataset.index ?? null,
          currentInView: inBox(cur),
          segBtn: document.querySelector('.seg-btn.on')?.dataset.segment || '',
          searchCurrent: (() => {
            const el = box.querySelector('.search-current');
            return el ? el.dataset.segment + ':' + el.dataset.index : '';
          })(),
          searchCurrentCount: box.querySelectorAll('.search-current').length,
          copies: countStep(Timeline.getActive(), Timeline.cursorIndex(Timeline.getActive())),
          scrollLeft: box.scrollLeft, scrollTop: box.scrollTop,
          boards: box.querySelectorAll('.keys-board, .lane-board').length
        });
      }
      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
      await wait(180);
      const crossCleared = {
        value: input.value,
        keyVirtual: box.querySelector('.keys-board')?.dataset.virtual === '1',
        keyMounted: box.querySelectorAll('.keys-step').length,
        active: Timeline.getActive(), cursor: Timeline.cursorIndex('loop'),
        current: currentEl()?.dataset.index ?? null,
        currentInView: inBox(currentEl()),
        laneVirtual: !!box.querySelector('.lane-track.virtual'),
        laneMounted: box.querySelectorAll('.lane-track.virtual .lane-step').length,
        writes: g.saves(), sameAxis: dataOnly() === axisBeforeSearch
      };

      // 4) 切换视图后仍定位在第 200 步（不空白 / 不选错 / 不丢滚动）
      const beforeSwitch = {
        cursor: Timeline.cursorIndex('loop'), indexLabel: document.querySelector('.se-index')?.textContent || '',
        scroll: [box.scrollLeft, box.scrollTop]
      };
      g.mode(isLanes ? 'keys' : 'lanes');
      await wait(220);
      const switched = {
        view: Timeline.getViewMode(),
        active: Timeline.getActive(), cursor: Timeline.cursorIndex('loop'),
        indexLabel: document.querySelector('.se-index')?.textContent || '',
        current: currentEl()?.dataset.index ?? null,
        currentInView: inBox(currentEl()),
        copies: countStep('loop', 199),
        boards: box.querySelectorAll('.keys-board, .lane-board').length,
        scrollLeft: box.scrollLeft, scrollTop: box.scrollTop,
        hasBoard: !!box.querySelector('.keys-board, .lane-board')
      };
      g.mode(${JSON.stringify(view)});
      await wait(220);
      const switchedBack = {
        view: Timeline.getViewMode(), cursor: Timeline.cursorIndex('loop'),
        current: currentEl()?.dataset.index ?? null, currentInView: inBox(currentEl()),
        indexLabel: document.querySelector('.se-index')?.textContent || '',
        copies: countStep('loop', 199)
      };

      // 5) 预览退出：从末步开始预览后跟随回退，Esc 恢复原选区与滚动位置
      box.scrollLeft = box.scrollWidth;
      box.scrollTop = box.scrollHeight;
      await g.raf();
      await wait(80);
      const beforePreview = {
        snap: g.snap(), scroll: [Math.round(box.scrollLeft), Math.round(box.scrollTop)],
        current: currentEl()?.dataset.index ?? null
      };
      g.resetWrites();
      document.getElementById('practice-start').click();
      await wait(320);
      const during = {
        hidden: document.getElementById('practice-strip').hidden,
        scroll: [Math.round(box.scrollLeft), Math.round(box.scrollTop)],
        cursor: Timeline.cursorIndex('loop')
      };
      document.activeElement.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
      await wait(260);
      const afterPreview = {
        hidden: document.getElementById('practice-strip').hidden,
        snap: g.snap(), cursor: Timeline.cursorIndex('loop'),
        indexLabel: document.querySelector('.se-index')?.textContent || '',
        current: currentEl()?.dataset.index ?? null,
        currentInView: inBox(currentEl()),
        scroll: [Math.round(box.scrollLeft), Math.round(box.scrollTop)],
        inert: document.getElementById('timeline-container').inert,
        writes: g.saves(), calls: g.counts()
      };
      return {
        startState, warnState, warns, searchStart, searchHit, searchCleared,
        crossCount, crossCountText, cycle, crossCleared,
        beforeSwitch, switched, switchedBack,
        beforePreview, during, afterPreview
      };
    })()`);
    const label = view === 'lanes' ? '三人分轨' : '按键谱';
    check(label + ' 200 步：警告映射到第 200 步，从首步定位后滚动可见、卡片唯一且有警告标记',
      res.startState.cursor === 0 && res.startState.current === '0' &&
      res.warnState.hasWarn && res.warnState.warnText.includes('200') &&
      res.warns.some(w => w.seg === 'loop' && w.index === 199) &&
      res.warnState.active === 'loop' && res.warnState.cursor === 199 &&
      res.warnState.indexLabel === '200 / 200' &&
      res.warnState.sub.includes('Loop') && res.warnState.sub.includes('Step 200') &&
      res.warnState.current === '199' && res.warnState.currentInView &&
      res.warnState.copies === 1 && res.warnState.marked &&
      (view === 'lanes'
        ? res.warnState.laneVirtual && res.warnState.laneMounted > 0 && res.warnState.laneMounted < 200 && res.warnState.scrollLeft > 0
        : res.warnState.keyVirtual && res.warnState.keyMounted > 0 &&
          res.warnState.keyMounted < 200 && res.warnState.keyLogical === 200 &&
          res.warnState.keyGroups === 40 && res.warnState.scrollTop > 0) &&
      res.warnState.sameAxis && res.warnState.writes === 0 &&
      res.warnState.calls.updateAxis === 0 && res.warnState.calls.showOverlay === 0,
      JSON.stringify(res.warnState));
    check(label + ' 200 步：搜索末步标记从首步定位第 200 步，清空搜索恢复虚拟渲染',
      res.searchStart.hits === 1 && res.searchStart.cursor === 0 &&
      res.searchHit.active === 'loop' && res.searchHit.cursor === 199 &&
      res.searchHit.indexLabel === '200 / 200' && res.searchHit.current === '199' &&
      res.searchHit.currentInView && res.searchHit.searchCurrent === 'loop:199' &&
      res.searchHit.searchCurrentCount === 1 && res.searchHit.copies === 1 &&
      (res.searchHit.scrollLeft > 0 || res.searchHit.scrollTop > 0) &&
      res.searchCleared.value === '' && res.searchCleared.hits === 0 &&
      res.searchCleared.cursor === 199 && res.searchCleared.current === '199' &&
      res.searchCleared.currentInView && res.searchCleared.copies === 1 &&
      (view === 'lanes'
        ? res.searchCleared.laneVirtual && res.searchCleared.laneMounted > 0 && res.searchCleared.laneMounted < 200
        : res.searchStart.keyMounted === 200 && res.searchCleared.laneMounted === 0 &&
          res.searchCleared.keyVirtual && res.searchCleared.keyMounted > 0 && res.searchCleared.keyMounted < 200),
      JSON.stringify({ a: res.searchStart, b: res.searchHit, c: res.searchCleared }));
    check(label + ' 200 步：跨段同名动作按段 + 原始索引依次定位 startup:0 → loop:198 → loop:199，无重复 / 空白',
      res.crossCount >= 2 && res.cycle.length === 3 &&
      res.cycle[0].active === 'startup' && res.cycle[0].cursor === 0 &&
      res.cycle[0].indexLabel === '1 / 4' && res.cycle[0].currentInView &&
      res.cycle[0].searchCurrent === 'startup:0' && res.cycle[0].searchCurrentCount === 1 &&
      res.cycle[0].segBtn === 'startup' && res.cycle[0].sub.includes('Startup') &&
      res.cycle[1].active === 'loop' && res.cycle[1].cursor === 198 &&
      res.cycle[1].indexLabel === '199 / 200' && res.cycle[1].currentInView &&
      res.cycle[1].searchCurrent === 'loop:198' && res.cycle[1].searchCurrentCount === 1 &&
      res.cycle[1].sub.includes('Loop') && res.cycle[1].sub.includes('Step 199') &&
      res.cycle[2].active === 'loop' && res.cycle[2].cursor === 199 &&
      res.cycle[2].indexLabel === '200 / 200' && res.cycle[2].currentInView &&
      res.cycle[2].searchCurrent === 'loop:199' && res.cycle[2].searchCurrentCount === 1 &&
      res.cycle[2].sub.includes('Step 200') && res.cycle[2].copies === 1 &&
      res.cycle.every(c => c.boards === 1) &&
      res.crossCleared.value === '' && res.crossCleared.active === 'loop' &&
      res.crossCleared.cursor === 199 && res.crossCleared.current === '199' &&
      res.crossCleared.currentInView && res.crossCleared.sameAxis && res.crossCleared.writes === 0 &&
      (view === 'lanes'
        ? res.crossCleared.laneVirtual && res.crossCleared.laneMounted < 200
        : res.crossCleared.laneMounted === 0 && res.crossCleared.keyVirtual &&
          res.crossCleared.keyMounted > 0 && res.crossCleared.keyMounted < 200),
      JSON.stringify({ count: res.crossCount, cycle: res.cycle, cleared: res.crossCleared }));
    check(label + ' 200 步：切换视图后仍定位第 200 步且滚动位置跟随，不空白 / 不重复 / 不选错',
      res.beforeSwitch.cursor === 199 && res.beforeSwitch.indexLabel === '200 / 200' &&
      res.switched.active === 'loop' && res.switched.cursor === 199 &&
      res.switched.indexLabel === '200 / 200' && res.switched.current === '199' &&
      res.switched.currentInView && res.switched.copies === 1 &&
      res.switched.boards === 1 && res.switched.hasBoard &&
      (res.switched.scrollLeft > 0 || res.switched.scrollTop > 0) &&
      res.switchedBack.view === view && res.switchedBack.cursor === 199 &&
      res.switchedBack.current === '199' && res.switchedBack.currentInView &&
      res.switchedBack.indexLabel === '200 / 200' && res.switchedBack.copies === 1,
      JSON.stringify({ a: res.beforeSwitch, b: res.switched, c: res.switchedBack }));
    check(label + ' 200 步：预览跟随回退后按 Esc 退出，恢复第 200 步选区 / 滚动位置，无草稿写入或悬浮窗推送',
      !res.during.hidden && res.during.cursor === 199 &&
      (res.during.scroll[0] < res.beforePreview.scroll[0] || res.during.scroll[1] < res.beforePreview.scroll[1]) &&
      res.afterPreview.hidden && res.afterPreview.snap === res.beforePreview.snap &&
      res.afterPreview.cursor === 199 && res.afterPreview.indexLabel === '200 / 200' &&
      res.afterPreview.current === '199' && res.afterPreview.currentInView &&
      Math.abs(res.afterPreview.scroll[0] - res.beforePreview.scroll[0]) <= 2 &&
      Math.abs(res.afterPreview.scroll[1] - res.beforePreview.scroll[1]) <= 2 &&
      res.afterPreview.inert === false && res.afterPreview.writes === 0 &&
      res.afterPreview.calls.updateAxis === 0 && res.afterPreview.calls.showOverlay === 0 &&
      res.afterPreview.calls.hideOverlay === 0,
      JSON.stringify({ before: res.beforePreview, during: res.during, after: res.afterPreview }));
  }

  // 长轴截图：G1_SCREENSHOT_DIR 指定时在 1180×760 / 150% / en / dark 下保存末步截图
  if (SHOT_DIR) {
    const dbg = win.webContents.debugger;
    dbg.attach('1.3');
    try {
      await dbg.sendCommand('Emulation.setDeviceMetricsOverride', {
        width: 1180, height: 760, deviceScaleFactor: 1.5, mobile: false
      });
      await run(`(async () => {
        const g = window.__g1;
        await g.applyEnv({ lang: 'en', theme: { preset: 'midnight' }, view: 'lanes' });
        await g.wait(80);
        document.querySelector('.tl-summary .sum-warn')?.click();
        await g.wait(160);
        const btn = [...document.querySelectorAll('#panel-warnings button.warning-link')]
          .find(el => el.dataset.segment === 'loop' && Number(el.dataset.index) === 199);
        if (btn) btn.click();
        await g.wait(220);
        if (btn) document.querySelector('.inspector-tab[data-tab="warnings"]')?.click();
        await g.wait(180);
        document.querySelector('#panel-warnings button.warning-link[data-index="199"]')?.scrollIntoView({ block: 'nearest' });
        return true;
      })()`);
      await sleep(180);
      await cdpScreenshot('g1-long-lanes-1180x760-150-en-dark.png', 1180, 760);
      await run(`(async () => {
        const g = window.__g1;
        g.mode('keys');
        await g.wait(220);
        document.querySelector('.inspector-tab[data-tab="warnings"]')?.click();
        await g.wait(150);
        const btn = [...document.querySelectorAll('#panel-warnings button.warning-link')]
          .find(el => el.dataset.segment === 'loop' && Number(el.dataset.index) === 199);
        if (btn) btn.click();
        await g.wait(220);
        document.querySelector('.inspector-tab[data-tab="warnings"]')?.click();
        await g.wait(150);
        document.querySelector('#panel-warnings button.warning-link[data-index="199"]')?.scrollIntoView({ block: 'nearest' });
        return true;
      })()`);
      await sleep(180);
      await cdpScreenshot('g1-long-keys-1180x760-150-en-dark.png', 1180, 760);
    } finally {
      await dbg.sendCommand('Emulation.clearDeviceMetricsOverride');
      dbg.detach();
    }
  }
}

/* ---------- 键盘焦点截图（需 CDP 缩放） ---------- */

async function runFocusScreenshot() {
  if (!SHOT_DIR) return;
  await reloadPage();
  const dbg = win.webContents.debugger;
  dbg.attach('1.3');
  try {
    await dbg.sendCommand('Emulation.setDeviceMetricsOverride', {
      width: 820, height: 560, deviceScaleFactor: 1.25, mobile: false
    });
    await run(`(async () => {
      const g = window.__g1;
      await g.applyEnv({ lang: 'en', theme: { preset: 'midnight' }, view: 'keys' });
      await g.wait(80);
      g.click('.keys-step[data-index="7"]');
      await g.raf();
      const input = document.getElementById('step-seconds');
      input.focus();
      input.select();
      await g.raf();
      return true;
    })()`);
    await dbg.sendCommand('Emulation.setFocusEmulationEnabled', { enabled: true });
    await sleep(220);
    await cdpScreenshot('g1-focus-820x560-125-en-midnight.png', 820, 560);
  } finally {
    await dbg.sendCommand('Emulation.setFocusEmulationEnabled', { enabled: false });
    await dbg.sendCommand('Emulation.clearDeviceMetricsOverride');
    dbg.detach();
  }
}

/* ---------- 主流程 ---------- */

async function main() {
  if (SHOT_DIR) fs.mkdirSync(SHOT_DIR, { recursive: true });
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
  win.webContents.on('console-message', (event) => {
    const level = event && event.level;
    const message = event && event.message ? event.message : String(event);
    if ((level === 'error' || level === 3) &&
        !/frame-ancestors|Failed to load resource|__g1_missing__/.test(message)) {
      pageErrors.push(message);
    }
  });
  await win.loadFile(path.join(ROOT, 'index.html'));
  if (!await waitReady()) throw new Error('初始页面未就绪');
  await installHelpers();

  await runMatrix();
  await runFlow();
  await runLanguage();
  await runKeyboard();
  await runPreview();
  await runFallbackAndClassic();
  await runLongAxis();
  await runFocusScreenshot();

  check('运行期间无未处理的页面脚本错误', pageErrors.length === 0, pageErrors.join(' | '));

  console.log('\n' + '-'.repeat(56));
  console.log(`G1 兼容与体验验收集成测试: ${pass + fail} 项 · 通过 ${pass} · 失败 ${fail}`);
  console.log('临时目录: ' + TMP);
  console.log('-'.repeat(56));
  app.exit(fail ? 1 : 0);
}

const watchdog = setTimeout(() => {
  console.error('\n✗ 测试超时（360s）');
  app.exit(1);
}, 360000);

app.whenReady()
  .then(main)
  .catch(err => {
    fail += 1;
    console.error('  ✗ 测试异常: ' + (err && err.stack ? err.stack : err));
    if (pageErrors.length) console.error('  页面错误: ' + pageErrors.join(' | '));
  })
  .then(() => {
    clearTimeout(watchdog);
    app.exit(fail ? 1 : 0);
  });
