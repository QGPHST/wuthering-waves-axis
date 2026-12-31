/* ============================================================
 * 模块契约单测（跨模块逻辑完整性）
 *
 * 校验前端各模块之间的「隐式契约」，这些契约一旦被改动就会在运行时
 * 才暴露（比如 getElementById 拿到 null、脚本没被引入、调用不存在的导出）：
 *
 *   1. index.html 无重复 id
 *   2. JS 里 getElementById 的 id 必须存在于 HTML 或由 JS 模板动态生成
 *   3. <script src> 指向的文件必须存在
 *   4. js/ 与 data/ 下的脚本必须全部被 index.html 引入（且顺序上 data 在前）
 *   5. 每个全局模块只允许声明一次（const X = (function ...)()）
 *   6. 跨模块调用的 AppXxx.方法 必须在该模块的 return {...} 里导出
 *   7. cacheEls 键覆盖所有 els.xxx 访问
 *   8. preload 调用的 IPC 通道必须有主进程 handler，且 handler 都有入口
 *   9. preload 监听的推送事件必须有主进程发送方
 *  10. 自定义 ww:* 事件的触发方与监听方必须成对
 *  11. 导出 init / bindEvents 的模块必须在 main.js 里完成装配
 *
 * 纯 Node，无需 Electron / DOM。
 * ============================================================ */

const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.resolve(__dirname, '..', '..');
const HTML_PATH = path.join(ROOT, 'index.html');

let passed = 0;
let failed = 0;

function check(name, fn) {
  try {
    fn();
    passed++;
    console.log('  ✔ ' + name);
  } catch (err) {
    failed++;
    console.log('  ✘ ' + name + ' — ' + err.message);
  }
}

function assert(cond, msg) {
  if (!cond) throw new Error(msg);
}

const html = fs.readFileSync(HTML_PATH, 'utf8');

function readDir(rel) {
  const abs = path.join(ROOT, rel);
  if (!fs.existsSync(abs)) return [];
  return fs.readdirSync(abs).filter(f => f.endsWith('.js'));
}

const frontJs = readDir('js').map(f => 'js/' + f);
const dataJs = readDir('data').map(f => 'data/' + f);

function readAll(list) {
  return list.map(rel => ({ rel, src: fs.readFileSync(path.join(ROOT, rel), 'utf8') }));
}

const allFront = readAll([...dataJs, ...frontJs]);

// 脚本引用顺序
const scriptSrcs = [...html.matchAll(/<script src="([^"]+)"><\/script>/g)].map(m => m[1]);

/* ---------- 1. 重复 id ---------- */

check('index.html 没有重复 id', () => {
  const ids = [...html.matchAll(/\bid="([^"]+)"/g)].map(m => m[1]);
  const dup = [...new Set(ids.filter((id, i) => ids.indexOf(id) !== i))];
  assert(dup.length === 0, '重复 id: ' + dup.join(', '));
});

/* ---------- 2. getElementById 契约 ---------- */

check('getElementById 的 id 都存在（HTML 或 JS 动态生成）', () => {
  const htmlIds = new Set([...html.matchAll(/\bid="([^"]+)"/g)].map(m => m[1]));

  // JS 模板里动态拼出的 id（如 `<div id="cd-status">`）
  const dynamicIds = new Set();
  allFront.forEach(({ src }) => {
    [...src.matchAll(/\bid="([A-Za-z][\w-]*)"/g)].forEach(m => dynamicIds.add(m[1]));
  });

  const referenced = new Set();
  allFront.forEach(({ src }) => {
    [...src.matchAll(/getElementById\(\s*['"]([^'"]+)['"]\s*\)/g)].forEach(m => referenced.add(m[1]));
  });

  const missing = [...referenced].filter(id => !htmlIds.has(id) && !dynamicIds.has(id));
  assert(missing.length === 0, '缺失: ' + missing.join(', '));
});

/* ---------- 3. script 文件存在 ---------- */

check('所有 <script src> 指向的文件存在', () => {
  const missing = scriptSrcs.filter(rel => !fs.existsSync(path.join(ROOT, rel)));
  assert(missing.length === 0, '缺失: ' + missing.join(', '));
});

/* ---------- 4. 脚本全部被引入，且 data 在 js 之前 ---------- */

check('js/ 与 data/ 下的脚本都被 index.html 引入', () => {
  // 悬浮窗专用精简数据只在 overlay.html 加载, 主窗口加载完整角色档案
  const overlayHtml = fs.readFileSync(path.join(ROOT, 'overlay/overlay.html'), 'utf8');
  const overlayDataSrcs = [...overlayHtml.matchAll(/<script src="\.\.\/(data\/[^"]+)"><\/script>/g)]
    .map(m => m[1]);
  const overlayOnly = new Set(['data/i18n-en-overlay.js', 'data/overlay-data.js']);
  const indexData = dataJs.filter(rel => !overlayOnly.has(rel));
  const notIncluded = [...frontJs, ...indexData].filter(rel => !scriptSrcs.includes(rel));
  const overlayMissing = [...overlayOnly].filter(rel => !overlayDataSrcs.includes(rel));
  assert(notIncluded.length === 0, '未引入: ' + notIncluded.join(', '));
  assert(overlayMissing.length === 0, 'overlay.html 未引入: ' + overlayMissing.join(', '));
});

check('脚本顺序正确（data 在前、关键依赖先后、无重复）', () => {
  // theme.js 在 head 里先行加载（不依赖 data），其余业务模块都必须排在 data 之后
  const businessJs = frontJs.filter(rel => rel !== 'js/theme.js');
  const lastData = Math.max(...dataJs.map(rel => scriptSrcs.indexOf(rel)));
  const firstBusiness = Math.min(...businessJs
    .map(rel => scriptSrcs.indexOf(rel))
    .filter(i => i >= 0));
  assert(lastData < firstBusiness, `data 最后 ${lastData} 应在业务模块首个 ${firstBusiness} 之前`);

  assert(new Set(scriptSrcs).size === scriptSrcs.length,
    '存在重复引入: ' + scriptSrcs.filter((s, i) => scriptSrcs.indexOf(s) !== i).join(', '));

  const before = (a, b) => {
    const ia = scriptSrcs.indexOf(a);
    const ib = scriptSrcs.indexOf(b);
    return ia >= 0 && ib >= 0 && ia < ib;
  };
  for (const { rel, src } of allFront) {
    if (/\bBrowserFile\./.test(src)) {
      assert(before('js/browser-file.js', rel), '浏览器文件模块应先于 ' + rel + ' 加载');
    }
  }
  assert(before('js/timeline-virtual.js', 'js/timeline-render.js'),
    'timeline-virtual.js 必须在 timeline-render.js 之前');
  assert(before('js/timeline-time-view.js', 'js/timeline-render.js'),
    'timeline-time-view.js 必须在 timeline-render.js 之前');
  assert(before('js/axis-v4.js', 'js/practice.js') && before('js/practice.js', 'js/app-practice.js') &&
    before('js/app-practice.js', 'js/main.js'), '跟练预览依赖加载顺序错误');
  assert(before('js/timeline.js', 'js/app-step-edit.js') &&
    before('js/app-step-edit.js', 'js/app-step-panel.js'), '单步编辑条加载顺序错误');
  assert(before('js/timeline-virtual.js', 'js/timeline-lane-patch.js') &&
    before('js/timeline-lane-patch.js', 'js/timeline-lane-view.js') &&
    before('js/timeline-time-view.js', 'js/timeline-time-patch.js') &&
    before('js/timeline-time-patch.js', 'js/timeline-render.js') &&
    before('js/timeline-virtual.js', 'js/timeline-lane-view.js') &&
    before('js/timeline-lane-view.js', 'js/timeline-render.js') &&
    before('js/timeline-lane-marquee.js', 'js/timeline-lane-view.js') &&
    before('js/skills-panel-model.js', 'js/app-skills-panel.js') &&
    before('js/skills-panel-model.js', 'js/skills-branches.js') &&
    before('js/skills-branches.js', 'js/app-skills-panel.js'), '分轨绘制与技能栏脚本加载顺序错误');
  const laneViewSrc = fs.readFileSync(path.join(ROOT, 'js/timeline-lane-view.js'), 'utf8');
  assert(/TimelineLaneMarquee\./.test(laneViewSrc), 'timeline-lane-view.js 未调用 TimelineLaneMarquee');
  assert(before('js/step-model.js', 'js/step-variant.js') &&
    before('js/skills-panel-model.js', 'js/step-variant.js') &&
    before('js/step-variant.js', 'js/step-variant-menu.js') &&
    before('js/step-variant-menu.js', 'js/step-batch-menu.js') &&
    before('js/step-batch-menu.js', 'js/app-axis-editor-tools.js'),
    '技能形态原地替换脚本加载顺序错误');
  const editorToolsSrc = fs.readFileSync(path.join(ROOT, 'js/app-axis-editor-tools.js'), 'utf8');
  assert(/StepBatchMenu\./.test(editorToolsSrc), 'app-axis-editor-tools.js 未调用 StepBatchMenu');
  assert(before('js/simulator.js', 'js/timeline-lanes.js') &&
    before('js/timeline-lanes.js', 'js/timeline.js'),
    '分轨模块必须在 simulator.js 之后、timeline.js 之前加载');
  assert(before('js/app-roster-tooltip.js', 'js/app-roster.js'),
    'app-roster-tooltip.js 必须在 app-roster.js 之前');
  assert(before('js/app-timeline-tooltip.js', 'js/app-axis-editor.js'),
    'app-timeline-tooltip.js 必须在 app-axis-editor.js 之前');
  assert(before('js/image-fallback.js', 'js/main.js'),
    'image-fallback.js 必须在 main.js 之前');

  const renderSrc = fs.readFileSync(path.join(ROOT, 'js/timeline-render.js'), 'utf8');
  const rosterSrc = fs.readFileSync(path.join(ROOT, 'js/app-roster.js'), 'utf8');
  assert(/TimelineVirtual\./.test(renderSrc), 'timeline-render.js 未调用 TimelineVirtual');
  assert(/AppRosterTooltip\./.test(rosterSrc), 'app-roster.js 未调用 AppRosterTooltip');
});

check('main.js 是最后一个脚本', () => {
  assert(scriptSrcs[scriptSrcs.length - 1] === 'js/main.js',
    '末尾实际是 ' + scriptSrcs[scriptSrcs.length - 1]);
});

/* ---------- 5. 全局模块唯一声明 ---------- */

check('每个全局模块只声明一次', () => {
  const names = new Set();
  const dupes = [];
  allFront.forEach(({ rel, src }) => {
    [...src.matchAll(/^\s*(?:const|var|let)\s+([A-Z][\w$]*)\s*=\s*\(function/gm)].forEach(m => {
      if (names.has(m[1])) dupes.push(m[1] + '（重复于 ' + rel + '）');
      names.add(m[1]);
    });
  });
  assert(dupes.length === 0, dupes.join(', '));
  assert(names.size >= 15, '识别到的模块数量异常: ' + names.size);
});

/* ---------- 6. 跨模块调用必须在导出表里 ---------- */

// 解析模块 IIFE 末尾 `return { ... }` 的导出键名
// 支持简写（`a, b,`）与别名（`a: b,`），并忽略注释与函数值里的逗号
function parseExports(src) {
  const starts = [...src.matchAll(/^  return \{/gm)];
  if (!starts.length) return null;

  const from = starts[starts.length - 1].index + '  return {'.length;
  const rest = src.slice(from);

  // 兼容两种写法: 多行 `return {\n ...\n  };` 与单行 `return { a, b };`
  const multiEnd = rest.search(/^  \};/m);
  const singleEnd = rest.search(/\};/);
  const candidates = [multiEnd, singleEnd].filter(i => i >= 0);
  const cut = candidates.length ? Math.min(...candidates) : rest.length;
  let block = rest.slice(0, cut);

  block = block.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '');

  const keys = new Set();
  block.split(',').forEach(piece => {
    const text = piece.trim();
    if (!text) return;
    const head = (text.includes(':') ? text.slice(0, text.indexOf(':')) : text).trim();
    const m = head.match(/^([A-Za-z_$][\w$]*)$/);
    if (m) keys.add(m[1]);
  });
  return keys;
}

check('跨模块调用的方法都已导出', () => {
  const modules = {};
  allFront.forEach(({ src }) => {
    const decl = src.match(/^\s*const\s+([A-Z][\w$]*)\s*=\s*\(function/gm) || [];
    decl.forEach(() => {
      const nameMatch = src.match(/^\s*const\s+([A-Z][\w$]*)\s*=\s*\(function/m);
      if (!nameMatch) return;
      const exports = parseExports(src);
      if (exports) modules[nameMatch[1]] = exports;
    });
  });

  const problems = [];
  allFront.forEach(({ rel, src }) => {
    Object.keys(modules).forEach(mod => {
      const re = new RegExp('\\b' + mod + '\\.([A-Za-z_$][\\w$]*)', 'g');
      let m;
      while ((m = re.exec(src))) {
        const prop = m[1];
        // 跳过模块自身文件
        if (new RegExp('^\\s*const\\s+' + mod + '\\s*=').test(src)) continue;
        if (!modules[mod].has(prop)) problems.push(`${rel} → ${mod}.${prop}`);
      }
    });
  });

  const uniq = [...new Set(problems)];
  assert(uniq.length === 0, '未导出却被调用:\n    ' + uniq.join('\n    '));
});

/* ---------- 7. DOM 缓存键契约 ---------- */

// cacheEls() 返回的键必须覆盖所有业务模块里 els.xxx 的访问；
// 否则运行时会静默拿到 undefined（例如新增按钮忘了加缓存）。
check('cacheEls 键覆盖所有 els.xxx 访问', () => {
  const shell = allFront.find(item => item.rel === 'js/app-shell.js');
  assert(shell, '未找到 js/app-shell.js');

  const start = shell.src.indexOf('function cacheEls()');
  assert(start >= 0, 'app-shell.js 里没有 cacheEls()');
  const end = shell.src.indexOf('return els;', start);
  assert(end > start, 'cacheEls() 缺少 return els');
  const block = shell.src.slice(start, end);

  const cached = new Set([...block.matchAll(/^\s{6}([A-Za-z_$][\w$]*):/gm)].map(m => m[1]));
  // 由 cacheEls 内部额外挂上的非 DOM 状态
  if (/els\.filters\s*=/.test(block)) cached.add('filters');

  assert(cached.size >= 50, 'cacheEls 识别到的缓存键过少: ' + cached.size);

  const used = new Set();
  allFront.forEach(({ rel, src }) => {
    if (rel === 'js/app-shell.js') return;
    [...src.matchAll(/\bels\.([A-Za-z_$][\w$]*)/g)].forEach(m => used.add(m[1]));
  });

  const missing = [...used].filter(key => !cached.has(key)).sort();
  assert(missing.length === 0, '未缓存却被访问: ' + missing.join(', '));
});

/* ---------- 8. Electron IPC 通道契约 ---------- */

const readDesktop = rel => {
  const abs = path.join(ROOT, rel);
  return fs.existsSync(abs) ? fs.readFileSync(abs, 'utf8') : '';
};

// desktop/ 可能按 IPC 分组拆到子目录：递归读取全部 .js
function readDesktopTree(rel) {
  const abs = path.join(ROOT, rel);
  if (!fs.existsSync(abs)) return '';
  return fs.readdirSync(abs, { withFileTypes: true }).map(entry => {
    const child = rel + '/' + entry.name;
    if (entry.isDirectory()) return readDesktopTree(child);
    return entry.name.endsWith('.js') ? readDesktop(child) : '';
  }).join('\n');
}

const mainProcessSrc = readDesktopTree('desktop');
const mainPreloadSrc = readDesktop('desktop/main-preload.js');
const overlayPreloadSrc = readDesktop('desktop/overlay-preload.js');

const invokedChannels = new Set([
  ...[...mainPreloadSrc.matchAll(/ipcRenderer\.invoke\(\s*'([^']+)'/g)].map(m => m[1]),
  ...[...overlayPreloadSrc.matchAll(/ipcRenderer\.invoke\(\s*'([^']+)'/g)].map(m => m[1])
]);
const handledChannels = new Set(
  [...mainProcessSrc.matchAll(/ipcMain\.handle\(\s*'([^']+)'/g)].map(m => m[1])
);

check('preload 调用的 IPC 通道都有主进程 handler', () => {
  const missing = [...invokedChannels].filter(ch => !handledChannels.has(ch));
  assert(missing.length === 0, '缺少 handler: ' + missing.join(', '));
});

check('主进程 IPC handler 都有 preload 入口', () => {
  const orphan = [...handledChannels].filter(ch => !invokedChannels.has(ch));
  assert(orphan.length === 0, '没有 preload 调用: ' + orphan.join(', '));
});

const listenedEvents = new Set([
  ...[...mainPreloadSrc.matchAll(/ipcRenderer\.on\(\s*'([^']+)'/g)].map(m => m[1]),
  ...[...overlayPreloadSrc.matchAll(/ipcRenderer\.on\(\s*'([^']+)'/g)].map(m => m[1])
]);
const processSources = mainProcessSrc;
const sentEvents = new Set(
  [...processSources.matchAll(/(?:\.send|sendToOverlay|sendToMain)\(\s*'([^']+)'/g)].map(m => m[1])
);

check('preload 监听的推送事件都有主进程发送方', () => {
  const missing = [...listenedEvents].filter(ch => !sentEvents.has(ch));
  assert(missing.length === 0, '没有发送方: ' + missing.join(', '));
});

check('主进程推送事件都有 preload 监听', () => {
  const orphan = [...sentEvents].filter(ch => !listenedEvents.has(ch));
  assert(orphan.length === 0, '没有监听方: ' + orphan.join(', '));
});

/* ---------- 9. 自定义事件契约 ---------- */

check('ww:* 自定义事件的触发方与监听方成对', () => {
  const dispatched = new Set();
  const listened = new Set();
  allFront.forEach(({ src }) => {
    [...src.matchAll(/new CustomEvent\(\s*'([^']+)'/g)].forEach(m => dispatched.add(m[1]));
    [...src.matchAll(/addEventListener\(\s*'(ww:[^']+)'/g)].forEach(m => listened.add(m[1]));
  });

  const noListener = [...dispatched].filter(name => !listened.has(name));
  const noSender = [...listened].filter(name => !dispatched.has(name));
  assert(noListener.length === 0, '触发后无人监听: ' + noListener.join(', '));
  assert(noSender.length === 0, '监听的事件无人触发: ' + noSender.join(', '));
});

/* ---------- 10. 模块装配契约 ---------- */

const mainModuleSrc = allFront.find(item => item.rel === 'js/main.js');

check('导出 init 的模块都被上层装配', () => {
  assert(mainModuleSrc, '未找到 js/main.js');
  const missing = [];
  allFront.forEach(({ rel, src }) => {
    if (rel === 'js/main.js') return;
    const decl = src.match(/^\s*const\s+([A-Z][\w$]*)\s*=\s*\(function/m);
    const exports = parseExports(src);
    if (!decl || !exports || !exports.has('init')) return;
    // 允许由 main.js 统一装配，也允许被上层模块（如 AppSettings → AppUpdate）装配
    const wired = allFront.some(other => other.rel !== rel &&
      new RegExp('\\b' + decl[1] + '\\.init\\(').test(other.src));
    if (!wired) missing.push(decl[1] + '（' + rel + '）');
  });
  assert(missing.length === 0, '未装配: ' + missing.join(', '));
});

check('导出 bindEvents 的模块都被上层绑定事件', () => {
  assert(mainModuleSrc, '未找到 js/main.js');
  const missing = [];
  allFront.forEach(({ rel, src }) => {
    if (rel === 'js/main.js') return;
    const decl = src.match(/^\s*const\s+([A-Z][\w$]*)\s*=\s*\(function/m);
    const exports = parseExports(src);
    if (!decl || !exports || !exports.has('bindEvents')) return;
    const wired = allFront.some(other => other.rel !== rel &&
      new RegExp('\\b' + decl[1] + '\\.bindEvents\\(').test(other.src));
    if (!wired) missing.push(decl[1] + '（' + rel + '）');
  });
  assert(missing.length === 0, '未绑定事件: ' + missing.join(', '));
});

/* ---------- 11. 页面安全契约 ---------- */

check('主窗口与悬浮窗均声明 CSP', () => {
  assert(/http-equiv="Content-Security-Policy"/.test(html), 'index.html 缺少 CSP meta');
  const overlayHtml = fs.readFileSync(path.join(ROOT, 'overlay/overlay.html'), 'utf8');
  assert(/http-equiv="Content-Security-Policy"/.test(overlayHtml), 'overlay.html 缺少 CSP meta');
});

check('escape.js 提供全局 esc() 且先于业务脚本加载', () => {
  const tplIdx = scriptSrcs.indexOf('js/timeline-render.js');
  const escIdx = scriptSrcs.indexOf('js/escape.js');
  assert(tplIdx !== -1 && escIdx !== -1 && escIdx < tplIdx, 'escape.js 必须在业务渲染脚本之前加载');
  const sandbox = { window: {} };
  vm.runInNewContext(fs.readFileSync(path.join(ROOT, 'js/escape.js'), 'utf8'), sandbox);
  const esc = sandbox.window.esc;
  assert(typeof esc === 'function', 'window.esc 未定义');
  assert(esc('<img src=x onerror="a\'b&">') === '&lt;img src=x onerror=&quot;a&#39;b&amp;&quot;&gt;', 'esc() 转义结果不正确');
  assert(esc(null) === '' && esc(undefined) === '', 'esc() 空值处理不正确');
});

/* ---------- 12. 主窗口透明品牌图标契约 ---------- */

check('主窗口左上角使用透明矢量品牌图标，其他入口保留完整背景版本', () => {
  const brandImgs = [...html.matchAll(/<img class="brand-mark" src="([^"]+)"[^>]*>/g)];
  assert(brandImgs.length === 2, '左上角品牌图标引用数量异常: ' + brandImgs.length);
  assert(brandImgs.every(m => m[1] === 'assets/brand/logo-transparent.svg'),
    '左上角应引用透明品牌图标: ' + brandImgs.map(m => m[1]).join(', '));
  assert(/<link rel="icon" href="assets\/brand\/favicon\.ico">/.test(html),
    'favicon 应继续使用完整背景版本');
  const svgPath = path.join(ROOT, 'assets/brand/logo-transparent.svg');
  assert(fs.existsSync(svgPath), '缺少 assets/brand/logo-transparent.svg');
  const svg = fs.readFileSync(svgPath, 'utf8');
  assert(/viewBox="[^"]+"/.test(svg) && /xmlns="http:\/\/www\.w3\.org\/2000\/svg"/.test(svg),
    '透明品牌图标应为合法 SVG');
  const drawn = svg.replace(/<defs>[\s\S]*?<\/defs>/g, '');
  assert(!/<rect\b/i.test(drawn), '透明品牌图标不应绘制不透明底板或背景矩形');
  assert(!/url\(#(?:graphite|sheen)\)/.test(svg) && !/id="(?:graphite|sheen)"/.test(svg),
    '透明品牌图标不应包含原深色背景渐变 / 光照层');
  assert(!/<script\b|<image\b|(?:xlink:)?href\s*=|@import|url\(\s*['"]?https?:/i.test(svg),
    '透明品牌图标不应依赖脚本、外部图片或网络资源');
  for (const id of ['resonance', 'wwaxis', 'left-w', 'right-w', 'playhead']) {
    assert(svg.includes('id="' + id + '"'), '透明品牌图标缺少原有核心元素: ' + id);
  }
});

/* ---------- 汇总 ---------- */

console.log('\n' + '-'.repeat(48));
console.log(`模块契约测试: ${passed + failed} 项 · 通过 ${passed} · 失败 ${failed}`);
if (failed) {
  console.log('存在失败项');
  process.exit(1);
}
console.log('全部通过');
