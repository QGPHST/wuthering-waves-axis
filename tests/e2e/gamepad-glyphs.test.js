/* ============================================================
 * Electron 集成测试 · CSP-2 Xbox / PlayStation 公共键帽
 *
 * 独立测试页 docs/1.1.0/gamepad/CSP-2/glyph-test-page.html 加载真实
 * js/gamepad-glyphs.js 与 css/gamepad-glyphs.css，不接入正式入口。
 *
 * 覆盖: 16 位置码 × 两套图例渲染与几何不裁切、图例互换、X 与 × 区别、
 *       组合键加号与步骤小三角分离、长按 / 紧凑 / 双键、16/20/24/32px、
 *       深浅 / 透明 / 金色 / 自定义主题、562 / 420 窄窗、灰度、高 DPI 1.5 / 2、
 *       截图输出与无页面错误。
 *
 * 运行: electron tests/e2e/gamepad-glyphs.test.js
 * 可选 CSP2_SCREENSHOT_DIR=docs/1.1.0/gamepad/CSP-2 输出截图。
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
const PAGE = path.join(ROOT, 'docs', '1.1.0', 'gamepad', 'CSP-2', 'glyph-test-page.html');
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'wwaxis-csp2-e2e-'));
app.commandLine.appendSwitch('force-device-scale-factor', '1');
app.commandLine.appendSwitch('disable-backgrounding-occluded-windows');
app.commandLine.appendSwitch('disable-renderer-backgrounding');
app.setPath('userData', path.join(TMP, 'userData'));

const SHOT_DIR = process.env.CSP2_SCREENSHOT_DIR ? path.resolve(process.env.CSP2_SCREENSHOT_DIR) : '';
const shots = [];

let pass = 0;
let fail = 0;
const pageErrors = [];

function check(name, cond, detail) {
  if (cond) pass += 1;
  else fail += 1;
  console.log((cond ? '  \u2713 ' : '  \u2717 ') + name + (cond || !detail ? '' : ' \u2192 ' + detail));
}

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

let win = null;
const run = code => win.webContents.executeJavaScript(code);

async function ensureDebugger() {
  if (!win.webContents.debugger.isAttached()) win.webContents.debugger.attach('1.3');
}

async function cdp(method, params) {
  await ensureDebugger();
  return win.webContents.debugger.sendCommand(method, params);
}

async function shotSection(selector, file) {
  if (!SHOT_DIR) return;
  fs.mkdirSync(SHOT_DIR, { recursive: true });
  const rect = await run(`(() => {
    const el = document.querySelector(${JSON.stringify(selector)});
    if (!el) return null;
    const r = el.getBoundingClientRect();
    return { x: Math.floor(r.left + scrollX), y: Math.floor(r.top + scrollY), width: Math.ceil(r.width), height: Math.ceil(r.height) };
  })()`);
  if (!rect) throw new Error('截图目标不存在: ' + selector);
  const result = await cdp('Page.captureScreenshot', {
    format: 'png', captureBeyondViewport: true,
    clip: { x: rect.x, y: rect.y, width: rect.width, height: rect.height, scale: 1 }
  });
  const target = path.join(SHOT_DIR, file);
  fs.writeFileSync(target, Buffer.from(result.data, 'base64'));
  shots.push({ file, width: rect.width, height: rect.height });
}

async function waitFor(script, timeout) {
  const started = Date.now();
  const limit = timeout || 12000;
  while (Date.now() - started < limit) {
    try {
      if (await run(script)) return true;
    } catch (err) { /* 页面尚未就绪 */ }
    await sleep(80);
  }
  return false;
}

async function main() {
  if (!fs.existsSync(PAGE)) throw new Error('缺少独立测试页: ' + PAGE);

  win = new BrowserWindow({
    width: 1180, height: 860, useContentSize: true, frame: false, show: true,
    backgroundColor: '#0b0e16',
    webPreferences: { contextIsolation: true, sandbox: true, spellcheck: false, backgroundThrottling: false }
  });
  win.webContents.on('console-message', event => {
    const level = event && event.level;
    const message = event && event.message ? event.message : String(event);
    if ((level === 'error' || level === 3) && !/frame-ancestors/.test(message)) {
      pageErrors.push(message);
    }
  });
  await win.loadFile(PAGE);
  if (!await waitFor("window.__csp2 && window.__csp2.ready === true && typeof GamepadGlyphs === 'object'", 15000)) {
    throw new Error('测试页未就绪');
  }
  await sleep(180);

  /* ---------- 1. 接口与页面 ---------- */

  console.log('\n接口与测试页');

  const api = await run(`(() => {
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    return {
      render: typeof GamepadGlyphs.render, label: typeof GamepadGlyphs.label,
      windowSame: window.GamepadGlyphs === GamepadGlyphs,
      renderFn: typeof window.GamepadGlyphs.render === 'function',
      labelFn: typeof window.GamepadGlyphs.label === 'function',
      labelText: window.GamepadGlyphs.label({ family: 'xbox', binding: 'lb+west', hold: true }),
      invalid: window.GamepadGlyphs.render({ family: 'xbox', binding: 'guide' }),
      invalidLabel: window.GamepadGlyphs.label({ family: 'xbox', binding: 'guide' }),
      ns: svg.namespaceURI
    };
  })()`);
  check('GamepadGlyphs.render / label 在页面全局可用（window 与词法全局同一对象）',
    api.render === 'function' && api.label === 'function' && api.windowSame && api.renderFn && api.labelFn,
    JSON.stringify(api));
  check('页面内调用 label / 非法输入返回空串',
    api.labelText === '长按 LB + X' && api.invalid === '' && api.invalidLabel === '',
    JSON.stringify(api));

  /* ---------- 2. 图例完整性与几何 ---------- */

  console.log('\n两套图例与几何');

  const legends = await run(`(() => {
    const collect = family => [...document.querySelectorAll('#legend-' + family + ' .gp-glyph')].map(svg => {
      const vb = svg.viewBox.baseVal;
      const box = svg.getBBox();
      const rect = svg.getBoundingClientRect();
      const keys = svg.querySelectorAll('.gp-key').length;
      return {
        family: svg.dataset.family, binding: svg.dataset.binding,
        cls: svg.getAttribute('class'), label: svg.getAttribute('aria-label'),
        vb: [vb.width, vb.height], box: [box.x, box.y, box.width, box.height],
        w: rect.width, h: rect.height, keys,
        hold: svg.classList.contains('gp-glyph--hold'),
        compact: svg.classList.contains('gp-glyph--compact'),
        chord: svg.classList.contains('gp-glyph--chord'),
        syms: [...svg.querySelectorAll('.gp-sym')].map(el => el.getAttribute('class')),
        texts: [...svg.querySelectorAll('text')].map(el => el.textContent),
        plus: !!svg.querySelector('.gp-plus'),
        ids: svg.querySelectorAll('[id]').length
      };
    });
    return { xbox: collect('xbox'), playstation: collect('playstation'),
      tilesXbox: document.querySelectorAll('#legend-xbox .tile').length,
      tilesPs: document.querySelectorAll('#legend-playstation .tile').length,
      docIds: [...document.querySelectorAll('[id]')].map(el => el.id) };
  })()`);

  check('Xbox 图例 24 项（16 位置码 + 4 组合 + 2 长按 + 2 紧凑）',
    legends.xbox.length === 24 && legends.tilesXbox === 24, String(legends.xbox.length));
  check('PlayStation 图例 24 项（16 位置码 + 4 组合 + 2 长按 + 2 紧凑）',
    legends.playstation.length === 24 && legends.tilesPs === 24, String(legends.playstation.length));
  check('页面无重复 DOM id（卡片不依赖 SVG id）', new Set(legends.docIds).size === legends.docIds.length,
    legends.docIds.filter((id, i) => legends.docIds.indexOf(id) !== i).join(','));

  const CODES = ['south', 'east', 'west', 'north', 'lb', 'rb', 'lt', 'rt',
    'ls', 'rs', 'up', 'right', 'down', 'left', 'back', 'start'];
  for (const family of ['xbox', 'playstation']) {
    const singles = legends[family].filter(g => !g.chord && !g.compact && !g.hold);
    check(family + ' 16 个位置码全部渲染且无 SVG id',
      CODES.every(code => singles.some(g => g.binding === code)) && legends[family].every(g => g.ids === 0),
      JSON.stringify(singles.map(g => g.binding)));
    const clipped = legends[family].filter(g =>
      g.box[0] < -0.8 || g.box[1] < -0.8 ||
      g.box[0] + g.box[2] > g.vb[0] + 0.8 || g.box[1] + g.box[3] > g.vb[1] + 0.8 ||
      g.w < 10 || g.h < 10);
    check(family + ' 全部键帽图形位于 viewBox 内、无裁切且尺寸有效', clipped.length === 0,
      JSON.stringify(clipped.map(g => [g.binding, g.box, g.vb, g.w, g.h])));
    check(family + ' 单键为 24×24 viewBox 且只有一个键帽本体',
      singles.every(g => g.vb[0] === 24 && g.vb[1] === 24 && g.keys === 1),
      JSON.stringify(singles.filter(g => g.vb[0] !== 24 || g.keys !== 1)));
  }

  /* ---------- 3. 图例互换与 X / × ---------- */

  console.log('\n图例互换与 X / × 区别');

  const xboxWest = legends.xbox.find(g => g.binding === 'west' && !g.chord && !g.compact && !g.hold);
  const psWest = legends.playstation.find(g => g.binding === 'west' && !g.chord && !g.compact && !g.hold);
  const xboxSouth = legends.xbox.find(g => g.binding === 'south' && !g.chord && !g.compact && !g.hold);
  const psSouth = legends.playstation.find(g => g.binding === 'south' && !g.chord && !g.compact && !g.hold);
  check('west: Xbox 显示 X，PlayStation 显示 □，符号类名不同',
    xboxWest.label === 'X' && psWest.label === '□' &&
    xboxWest.syms.join().includes('gp-sym--xbox-x') && psWest.syms.join().includes('gp-sym--ps-square'),
    JSON.stringify([xboxWest.label, psWest.label, xboxWest.syms, psWest.syms]));
  check('south: Xbox 显示 A，PlayStation 显示 ×，符号类名不同',
    xboxSouth.label === 'A' && psSouth.label === '×' &&
    xboxSouth.syms.join().includes('gp-sym--xbox-a') && psSouth.syms.join().includes('gp-sym--ps-cross'),
    JSON.stringify([xboxSouth.label, psSouth.label, xboxSouth.syms, psSouth.syms]));
  check('X（U+0058）与 ×（U+00D7）文本不同', xboxWest.label !== psSouth.label &&
    xboxWest.label.charCodeAt(0) === 0x58 && psSouth.label.charCodeAt(0) === 0xd7);

  const xShape = await run(`(() => {
    const xb = document.querySelector('#legend-xbox .gp-glyph[data-binding="west"] .gp-sym--xbox-x').getBBox();
    const ps = document.querySelector('#legend-playstation .gp-glyph[data-binding="south"] .gp-sym--ps-cross').getBBox();
    return { xb: [xb.width, xb.height], ps: [ps.width, ps.height] };
  })()`);
  check('X 字母更高窄、× 叉号近似等宽（灰度可区分）',
    xShape.xb[1] > xShape.xb[0] * 1.35 && Math.abs(xShape.ps[0] - xShape.ps[1]) < 0.5,
    JSON.stringify(xShape));

  const psFace = ['south', 'east', 'west', 'north'].map(code =>
    legends.playstation.find(g => g.binding === code && !g.chord && !g.compact && !g.hold));
  check('PS 四形状为独立的三角 / 圆圈 / 叉 / 方块类名',
    ['gp-sym--ps-cross', 'gp-sym--ps-circle', 'gp-sym--ps-square', 'gp-sym--ps-triangle']
      .every(cls => psFace.some(g => g.syms.join().includes(cls))),
    JSON.stringify(psFace.map(g => g.syms)));

  /* ---------- 4. 组合键 / 长按 / 紧凑 ---------- */

  console.log('\n组合键、长按与紧凑');

  const chordXb = legends.xbox.find(g => g.binding === 'lb+west' && !g.compact && !g.hold);
  const chordPs = legends.playstation.find(g => g.binding === 'lb+west' && !g.compact && !g.hold);
  check('LB + X / L1 + □ 同一键帽内两个符号与加号',
    chordXb.label === 'LB + X' && chordXb.chord && chordXb.plus && chordXb.keys === 1 &&
    chordXb.texts.includes('LB') && chordXb.syms.join().includes('gp-sym--xbox-x') &&
    chordPs.label === 'L1 + □' && chordPs.chord && chordPs.plus &&
    chordPs.texts.includes('L1') && chordPs.syms.join().includes('gp-sym--ps-square'),
    JSON.stringify([chordXb, chordPs]));
  check('组合键加号位于两符号之间（水平居中，左右各有符号）',
    chordXb.vb[0] === 54 && chordXb.plus && chordXb.texts.length === 1 && chordXb.syms.length === 1,
    JSON.stringify([chordXb.vb, chordXb.texts, chordXb.syms]));

  const plusGeo = await run(`(() => {
    const svg = document.querySelector('#legend-xbox .gp-glyph[data-binding="lb+west"]');
    const rect = el => {
      const r = el.getBoundingClientRect();
      return [r.left, r.top, r.width, r.height];
    };
    return {
      plus: rect(svg.querySelector('.gp-plus')),
      sym: rect(svg.querySelector('.gp-sym--xbox-x')),
      text: rect(svg.querySelector('.gp-txt--pad')),
      plusD: svg.querySelector('.gp-plus').getAttribute('d')
    };
  })()`);
  check('加号横竖两笔、夹在 LB 文本与 X 符号之间',
    /\bH/.test(plusGeo.plusD) && /\bV/.test(plusGeo.plusD) &&
    plusGeo.text[0] + plusGeo.text[2] < plusGeo.plus[0] &&
    plusGeo.plus[0] + plusGeo.plus[2] < plusGeo.sym[0],
    JSON.stringify(plusGeo));

  const holdXb = legends.xbox.find(g => g.binding === 'west' && g.hold);
  const holdChord = legends.xbox.find(g => g.binding === 'lb+west' && g.hold && !g.compact);
  const holdPs = legends.playstation.find(g => g.binding === 'lb+west' && g.hold && !g.compact);
  check('长按标记与标签（单键 / 组合 / PS）',
    holdXb && holdXb.label === '长按 X' && holdXb.hold &&
    holdChord && holdChord.label === '长按 LB + X' && holdChord.hold &&
    holdPs && holdPs.label === '长按 L1 + □' && holdPs.hold &&
    legends.xbox.find(g => g.binding === 'west' && !g.hold && !g.compact).label === 'X',
    JSON.stringify([holdXb && holdXb.label, holdChord && holdChord.label, holdPs && holdPs.label]));

  const holdBadge = await run(`(() => {
    const svg = document.querySelector('#legend-xbox .gp-glyph[data-binding="west"].gp-glyph--hold');
    const badge = svg.querySelector('.gp-hold');
    if (!badge) return null;
    const vb = svg.viewBox.baseVal;
    const box = badge.getBBox();
    return { box: [box.x, box.y, box.width, box.height], vb: [vb.width, vb.height] };
  })()`);
  check('长按圆点位于键帽右上角且不超出 viewBox',
    holdBadge && holdBadge.box[0] >= 0 && holdBadge.box[1] >= 0 &&
    holdBadge.box[0] + holdBadge.box[2] <= holdBadge.vb[0] + 0.2 &&
    holdBadge.box[1] + holdBadge.box[3] <= holdBadge.vb[1] + 0.2 &&
    holdBadge.box[0] > holdBadge.vb[0] * 0.55,
    JSON.stringify(holdBadge));

  const compactXb = legends.xbox.find(g => g.binding === 'lb+west' && g.compact && !g.hold);
  const compactSingle = legends.xbox.find(g => g.binding === 'west' && g.compact && !g.hold);
  check('紧凑组合键与紧凑单键: viewBox 收窄且符号保留',
    compactXb && compactXb.vb[0] === 46 && compactXb.plus && compactXb.chord &&
    compactXb.texts.includes('LB') && compactXb.syms.join().includes('gp-sym--xbox-x') &&
    compactSingle && compactSingle.vb[0] === 22 && compactSingle.syms.join().includes('gp-sym--xbox-x') &&
    compactXb.w < chordXb.w && compactSingle.w < xboxWest.w,
    JSON.stringify([compactXb && compactXb.vb, compactSingle && compactSingle.vb]));

  /* ---------- 5. 尺寸 16 / 20 / 24 / 32 ---------- */

  console.log('\n尺寸 16 / 20 / 24 / 32 px');

  const sizes = await run(`(() => {
    const out = {};
    document.querySelectorAll('#sizes .size-row').forEach(row => {
      out[row.dataset.size] = [...row.querySelectorAll('.gp-glyph')].map(svg => {
        const r = svg.getBoundingClientRect();
        return { binding: svg.dataset.binding, w: r.width, h: r.height,
          chord: svg.classList.contains('gp-glyph--chord') };
      });
    });
    return out;
  })()`);
  for (const size of ['16', '20', '24', '32']) {
    const items = sizes[size] || [];
    const n = Number(size);
    const okHeight = items.length === 12 && items.every(i => Math.abs(i.h - n) <= 0.6);
    const singles = items.filter(i => !i.chord);
    const chords = items.filter(i => i.chord);
    const okSingle = singles.length === 10 && singles.every(i => Math.abs(i.w - i.h) <= 0.6);
    const okChord = chords.length === 2 && chords.every(i => Math.abs(i.w - i.h * 54 / 24) <= 0.8);
    check(size + 'px 行: 12 个键帽等比缩放（单键 1:1、组合键 54:24）',
      okHeight && okSingle && okChord, JSON.stringify({ items: items.slice(0, 3), okHeight, okSingle, okChord }));
  }

  /* ---------- 6. 底色与主题 ---------- */

  console.log('\n深色 / 浅色 / 透明 / 金色 / 自定义 / 降亮');

  const styles = await run(`(() => {
    const pick = (surface, sel) => {
      const host = document.querySelector('[data-surface="' + surface + '"]');
      const svg = host && host.querySelector(sel);
      if (!svg) return null;
      const key = svg.querySelector('.gp-key');
      const sym = svg.querySelector('.gp-sym');
      return {
        color: getComputedStyle(svg).color,
        keyFill: key ? getComputedStyle(key).fill : '',
        keyStroke: key ? getComputedStyle(key).stroke : '',
        symStroke: sym ? getComputedStyle(sym).stroke : '',
        filter: getComputedStyle(svg).filter,
        label: svg.getAttribute('aria-label'),
        cls: svg.getAttribute('class')
      };
    };
    return {
      dark: pick('dark', '.gp-glyph[data-family="xbox"][data-binding="west"]'),
      darkA: pick('dark', '.gp-glyph[data-family="xbox"][data-binding="south"]'),
      light: pick('light', '.gp-glyph[data-family="xbox"][data-binding="west"]'),
      lightA: pick('light', '.gp-glyph[data-family="xbox"][data-binding="south"]'),
      transparent: pick('transparent', '.gp-glyph[data-family="xbox"][data-binding="west"]'),
      gold: pick('gold', '.gp-glyph[data-family="xbox"][data-binding="west"]'),
      goldA: pick('gold', '.gp-glyph[data-family="xbox"][data-binding="south"]'),
      custom: pick('custom', '.gp-glyph.is-current'),
      customNormal: pick('custom', '.gp-glyph[data-family="playstation"][data-binding="west"]'),
      dim: pick('dim', '.gp-glyph[data-family="xbox"][data-binding="west"]')
    };
  })()`);

  check('深色与浅色主题的键帽底色 / 符号颜色随主题变量变化',
    styles.dark.keyFill !== styles.light.keyFill &&
    styles.dark.symStroke !== styles.light.symStroke &&
    styles.light.keyFill === 'rgb(255, 255, 255)' &&
    styles.lightA.symStroke !== styles.darkA.symStroke,
    JSON.stringify({ dark: styles.dark, light: styles.light, la: styles.lightA, da: styles.darkA }));
  check('透明悬浮窗底使用 --ov-keycap-* 深底与浅色文字',
    styles.transparent.keyFill === 'rgba(10, 14, 24, 0.82)' &&
    styles.transparent.symStroke === 'rgb(78, 168, 255)' &&
    styles.transparent.color === 'rgb(238, 242, 248)',
    JSON.stringify(styles.transparent));
  check('金色当前键帽沿用主题金色变量: 金底 + 深墨色符号（含 Xbox 面键）',
    styles.gold.keyFill === 'rgb(255, 230, 185)' &&
    styles.gold.color === 'rgb(26, 22, 16)' &&
    styles.gold.symStroke === 'rgb(26, 22, 16)' &&
    styles.goldA.symStroke === 'rgb(26, 22, 16)' &&
    styles.gold.label === 'X',
    JSON.stringify({ gold: styles.gold, ga: styles.goldA }));
  check('自定义主题: 当前键帽使用自定义强调色，普通键帽使用自定义底色',
    styles.custom.keyFill === 'rgb(87, 232, 193)' &&
    styles.custom.color === 'rgb(6, 35, 28)' &&
    styles.customNormal.keyFill === 'rgb(22, 51, 44)',
    JSON.stringify({ custom: styles.custom, normal: styles.customNormal }));
  check('后续步骤降亮: .is-dim 应用降饱和 / 降亮度滤镜',
    styles.dim.filter !== 'none' && /saturate/.test(styles.dim.filter) &&
    styles.dark.filter === 'none',
    JSON.stringify({ dim: styles.dim.filter, dark: styles.dark.filter }));

  /* ---------- 7. 窄窗组合键 ---------- */

  console.log('\n窄窗组合键（562 / 420）');

  const narrow = await run(`(() => {
    const strips = [...document.querySelectorAll('.narrow-strip')].map(strip => {
      const sr = strip.getBoundingClientRect();
      const steps = [...strip.querySelectorAll('.mock-step')].map(el => {
        const r = el.getBoundingClientRect();
        return { left: r.left, right: r.right };
      });
      const glyphs = [...strip.querySelectorAll('.gp-glyph')].map(svg => {
        const r = svg.getBoundingClientRect();
        return { binding: svg.dataset.binding, left: r.left, right: r.right, width: r.width,
          chord: svg.classList.contains('gp-glyph--chord'),
          compact: svg.classList.contains('gp-glyph--compact'),
          hold: svg.classList.contains('gp-glyph--hold') };
      });
      return {
        width: Number(strip.dataset.width),
        scrollWidth: strip.scrollWidth, clientWidth: strip.clientWidth,
        left: sr.left, right: sr.right,
        steps: steps.length,
        arrows: strip.querySelectorAll('.mock-arrow').length,
        inside: steps.every(s => s.left >= sr.left - 0.5 && s.right <= sr.right + 0.5),
        glyphs
      };
    });
    return strips;
  })()`);

  for (const strip of narrow) {
    const chords = strip.glyphs.filter(g => g.chord);
    check(strip.width + ' 窄窗: ' + strip.steps + ' 步 + ' + strip.arrows + ' 个小三角不溢出、组合键完整',
      strip.scrollWidth <= strip.clientWidth + 1 && strip.inside &&
      strip.arrows === strip.steps - 1 && chords.length >= 2 &&
      chords.every(g => g.width > 20 && g.left >= strip.left - 0.5 && g.right <= strip.right + 0.5) &&
      strip.glyphs.every(g => g.left >= strip.left - 0.5 && g.right <= strip.right + 0.5),
      JSON.stringify({ width: strip.width, sw: strip.scrollWidth, cw: strip.clientWidth,
        inside: strip.inside, steps: strip.steps, arrows: strip.arrows, chords }));
  }
  const tightChords = narrow.find(s => s.width === 420).glyphs.filter(g => g.chord);
  check('420 极窄窗组合键使用紧凑变体',
    tightChords.length >= 2 && tightChords.every(g => g.compact),
    JSON.stringify(tightChords));

  const arrowVsPlus = await run(`(() => {
    const strip = document.querySelector('.narrow-strip');
    const arrow = strip.querySelector('.mock-arrow');
    const plus = strip.querySelector('.gp-plus');
    const cs = getComputedStyle(arrow);
    return {
      arrowInsideGlyph: !!arrow.closest('.gp-glyph'),
      arrowBorder: [cs.borderLeftWidth, cs.borderTopWidth, cs.borderBottomWidth],
      plusInsideGlyph: !!plus.closest('.gp-glyph'),
      plusStrokeWidth: plus ? plus.getAttribute('stroke-width') : ''
    };
  })()`);
  check('步骤小三角在键帽外，组合加号在键帽内（不会混淆）',
    arrowVsPlus.arrowInsideGlyph === false && arrowVsPlus.plusInsideGlyph === true &&
    arrowVsPlus.arrowBorder[0] === '6px' && arrowVsPlus.plusStrokeWidth === '1.7',
    JSON.stringify(arrowVsPlus));

  /* ---------- 8. 灰度 ---------- */

  console.log('\n灰度辨识');

  const gray = await run(`(() => {
    const root = document.querySelector('#grayscale');
    const tiles = [...root.querySelectorAll('.tile')];
    const filter = getComputedStyle(root.querySelector('.gray-row')).filter;
    return {
      count: tiles.length,
      filter,
      allGlyph: tiles.every(t => !!t.querySelector('.gp-glyph')),
      labels: tiles.map(t => t.querySelector('.cap').textContent)
    };
  })()`);
  check('灰度行 16 项全部渲染并应用 grayscale 滤镜',
    gray.count === 16 && gray.allGlyph && /grayscale/.test(gray.filter) &&
    gray.labels.includes('X') && gray.labels.includes('×') && gray.labels.includes('□'),
    JSON.stringify({ count: gray.count, filter: gray.filter }));

  /* ---------- 9. 截图（可选） ---------- */

  if (SHOT_DIR) {
    console.log('\n截图输出');
    await shotSection('#legend-xbox', 'xbox-legend.png');
    await shotSection('#legend-playstation', 'playstation-legend.png');
    await shotSection('#sizes', 'sizes-16-20-24-32.png');
    await shotSection('#surfaces', 'surfaces-dark-light-gold.png');
    await shotSection('#narrow', 'narrow-chords-562.png');
    await shotSection('#grayscale', 'grayscale-check.png');
    await shotSection('#labels', 'labels-table.png');
    check('分区截图已写入 ' + SHOT_DIR,
      ['xbox-legend.png', 'playstation-legend.png', 'sizes-16-20-24-32.png',
        'surfaces-dark-light-gold.png', 'narrow-chords-562.png', 'grayscale-check.png', 'labels-table.png']
        .every(name => fs.existsSync(path.join(SHOT_DIR, name))),
      shots.map(s => s.file).join(','));

    // 真实 562×115 窄窗截图
    win.setContentSize(562, 115);
    await waitFor('innerWidth <= 563 && innerHeight <= 116', 3000);
    await run(`(() => {
      const strip = document.querySelector('.narrow-strip[data-width="562"]');
      strip.scrollIntoView({ block: 'center', inline: 'start' });
      return true;
    })()`);
    await sleep(220);
    const narrowPng = (await win.webContents.capturePage()).toPNG();
    fs.writeFileSync(path.join(SHOT_DIR, 'narrow-window-562x115.png'), narrowPng);
    const narrowInfo = await run(`(() => ({
      innerWidth, innerHeight, dpr: devicePixelRatio,
      docScrollWidth: document.documentElement.scrollWidth
    }))()`);
    check('真实 562×115 窄窗无横向溢出且截图已保存',
      narrowInfo.innerWidth === 562 && narrowInfo.innerHeight === 115 &&
      narrowInfo.docScrollWidth <= 563 &&
      fs.existsSync(path.join(SHOT_DIR, 'narrow-window-562x115.png')),
      JSON.stringify(narrowInfo));
    win.setContentSize(1180, 860);
    await waitFor('innerWidth === 1180 && innerHeight === 860', 3000);
    await run('scrollTo(0, 0); true');
    await sleep(180);
  }

  /* ---------- 10. 高 DPI 1.5 / 2 ---------- */

  console.log('\n高 DPI');

  for (const dpr of [1.5, 2]) {
    await cdp('Emulation.setDeviceMetricsOverride', {
      width: 1100, height: 900, deviceScaleFactor: dpr, mobile: false
    });
    await sleep(220);
    const info = await run(`(() => {
      const svg = document.querySelector('#sizes .size-row[data-size="24"] .gp-glyph');
      const r = svg.getBoundingClientRect();
      const vb = svg.viewBox.baseVal;
      const box = svg.getBBox();
      return { dpr: devicePixelRatio, w: r.width, h: r.height,
        inside: box.x >= -0.8 && box.y >= -0.8 && box.x + box.width <= vb.width + 0.8 && box.y + box.height <= vb.height + 0.8 };
    })()`);
    check('设备像素比 ' + dpr + ': 矢量键帽保持 24 CSS px 且不裁切',
      info.dpr === dpr && Math.abs(info.h - 24) <= 0.6 && Math.abs(info.w - 24) <= 0.6 && info.inside,
      JSON.stringify(info));
    if (SHOT_DIR) {
      await shotSection('#sizes', 'high-dpi-' + String(dpr).replace('.', '') + '.png');
      check('高 DPI ' + dpr + ' 截图已保存',
        fs.existsSync(path.join(SHOT_DIR, 'high-dpi-' + String(dpr).replace('.', '') + '.png')));
    }
    await cdp('Emulation.clearDeviceMetricsOverride');
    await sleep(160);
  }

  const finalInfo = await run(`({ dpr: devicePixelRatio, w: innerWidth })`);
  check('清除高 DPI 模拟后恢复 1x 视口', finalInfo.dpr === 1 && finalInfo.w === 1180, JSON.stringify(finalInfo));

  /* ---------- 11. 页面错误 ---------- */

  check('运行期间无未处理的页面脚本错误', pageErrors.length === 0, pageErrors.join(' | '));

  console.log('\n' + '-'.repeat(56));
  console.log(`CSP-2 手柄键帽集成测试: ${pass + fail} 项 · 通过 ${pass} · 失败 ${fail}`);
  console.log('临时目录: ' + TMP);
  if (SHOT_DIR) console.log('截图目录: ' + SHOT_DIR + '（' + shots.length + ' 张分区截图 + 窄窗截图）');
  console.log('-'.repeat(56));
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
    if (pageErrors.length) console.error('  页面错误: ' + pageErrors.join(' | '));
  })
  .then(() => {
    clearTimeout(watchdog);
    if (win && !win.isDestroyed() && win.webContents.debugger.isAttached()) {
      try { win.webContents.debugger.detach(); } catch (err) { /* ignore */ }
    }
    app.exit(fail ? 1 : 0);
  });
