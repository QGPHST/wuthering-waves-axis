#!/usr/bin/env node
/* ============================================================
 * 纯逻辑单测 · CSP-2 手柄键帽（js/gamepad-glyphs.js）
 *
 * 覆盖: 16 个位置码 × 两套图例、guide 拒绝、非法组合、图例互换、
 *       X 与 × 区别、组合键 / 长按 / 紧凑 / 双键结构、中英文 label、
 *       异常对象与恶意字符串白名单、转义与无 id / 外链 / 脚本资源。
 *
 * 运行: node tests/unit/gamepad-glyphs.test.js
 * ============================================================ */

'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const ROOT = path.resolve(__dirname, '..', '..');
const FILE = path.join(ROOT, 'js', 'gamepad-glyphs.js');
const GamepadGlyphs = require(FILE);

let pass = 0;
let fail = 0;

function check(name, fn) {
  try {
    const result = fn();
    if (result === false) throw new Error('断言未通过');
    pass += 1;
    console.log('  \u2713 ' + name);
  } catch (err) {
    fail += 1;
    console.log('  \u2717 ' + name + (err && err.message ? ' \u2192 ' + err.message : ''));
  }
}

function section(title) {
  console.log('\n' + title);
}

const CODES = ['south', 'east', 'west', 'north', 'back', 'start', 'ls', 'rs',
  'lb', 'rb', 'up', 'right', 'down', 'left', 'lt', 'rt'];
const MODS = ['lb', 'rb', 'lt', 'rt'];
const FAMILIES = ['xbox', 'playstation'];

const render = (pad, options) => GamepadGlyphs.render(pad, options);
const label = pad => GamepadGlyphs.label(pad);

/* ---------- 接口与静态约束 ---------- */

section('接口与静态约束');

check('导出 render 与 label 两个函数', () => {
  assert.equal(typeof GamepadGlyphs.render, 'function');
  assert.equal(typeof GamepadGlyphs.label, 'function');
});

check('浏览器全局 window.GamepadGlyphs 与模块同一对象', () => {
  const sandbox = { window: {} };
  vm.runInNewContext(fs.readFileSync(FILE, 'utf8'), sandbox);
  assert.equal(typeof sandbox.window.GamepadGlyphs.render, 'function');
  assert.equal(typeof sandbox.window.GamepadGlyphs.label, 'function');
  assert.equal(sandbox.window.GamepadGlyphs.render({ family: 'xbox', binding: 'west' }),
    render({ family: 'xbox', binding: 'west' }));
});

check('模块源码无 DOM / 存储 / 网络 / 文件读取', () => {
  const src = fs.readFileSync(FILE, 'utf8');
  assert.ok(!/\bdocument\s*\./.test(src), '不应访问 document');
  assert.ok(!/localStorage|sessionStorage/.test(src), '不应访问存储');
  assert.ok(!/\bfetch\s*\(|XMLHttpRequest|WebSocket|navigator\./.test(src), '不应访问网络');
  assert.ok(!/\brequire\s*\(|\bprocess\.|\bfs\s*\./.test(src), '不应依赖 Node / 文件');
  assert.ok(!/\beval\s*\(|new\s+Function\b/.test(src), '不应动态求值');
});

check('输出不含外链资源、字体声明或重复 id 结构', () => {
  const src = fs.readFileSync(FILE, 'utf8');
  for (const family of FAMILIES) {
    for (const code of CODES) {
      const svg = render({ family, binding: code });
      assert.ok(svg, family + ' ' + code + ' 应输出');
      assert.ok(!/\bid\s*=/.test(svg), '不应输出 id: ' + family + ' ' + code);
      assert.ok(!/<defs|<use|<style|<script|<foreignObject|<image/i.test(svg), '不应含危险标签');
      assert.ok(!/href\s*=|url\s*\(|@import|@font-face/i.test(svg), '不应引用外部资源');
      const urls = svg.match(/https?:\/\/[^"' ]+/g) || [];
      assert.deepEqual(urls, ['http://www.w3.org/2000/svg'], '只允许 SVG 命名空间');
      const tags = [...svg.matchAll(/<\/?([a-zA-Z][\w-]*)/g)].map(m => m[1]);
      const allowed = new Set(['svg', 'g', 'rect', 'path', 'circle', 'text']);
      assert.ok(tags.every(t => allowed.has(t)), '出现白名单外标签: ' + tags.join(','));
    }
  }
  assert.ok(!/id\s*=/.test(src), '源码不应写死 id');
});

/* ---------- 全部有效位置码 ---------- */

section('全部有效位置码（16 × 2）');

for (const family of FAMILIES) {
  for (const code of CODES) {
    check(family + ' · ' + code + ' 输出合法 SVG 与可读 label', () => {
      const pad = { family, binding: code };
      const svg = render(pad);
      const text = label(pad);
      assert.ok(svg.startsWith('<svg '), '缺少 svg 根');
      assert.ok(svg.endsWith('</svg>'), '缺少 svg 结束');
      assert.ok(svg.includes('class="gp-glyph gp-glyph--' + (family === 'xbox' ? 'xbox' : 'ps') + ' gp-glyph--single"'));
      assert.ok(svg.includes('viewBox="0 0 24 24"'), '单键 viewBox 应为 24×24');
      assert.ok(svg.includes('data-family="' + family + '"'));
      assert.ok(svg.includes('data-binding="' + code + '"'));
      assert.ok(svg.includes('role="img"'));
      assert.ok(svg.includes('aria-label="' + text + '"'), 'aria-label 应等于 label');
      assert.ok(text.length > 0, 'label 不应为空');
      assert.ok(!/[<>"']/.test(text), 'label 不应含尖括号或引号');
      assert.ok(svg.includes('class="gp-key"'), '应含键帽本体');
      return true;
    });
  }
}

check('Xbox 面键标签: west X / south A / east B / north Y', () => {
  assert.equal(label({ family: 'xbox', binding: 'west' }), 'X');
  assert.equal(label({ family: 'xbox', binding: 'south' }), 'A');
  assert.equal(label({ family: 'xbox', binding: 'east' }), 'B');
  assert.equal(label({ family: 'xbox', binding: 'north' }), 'Y');
});

check('PlayStation 面键标签: west □ / south × / east ○ / north △', () => {
  assert.equal(label({ family: 'playstation', binding: 'west' }), '□');
  assert.equal(label({ family: 'playstation', binding: 'south' }), '×');
  assert.equal(label({ family: 'playstation', binding: 'east' }), '○');
  assert.equal(label({ family: 'playstation', binding: 'north' }), '△');
});

check('肩键 / 扳机 / 摇杆按下 / 菜单键标签', () => {
  assert.equal(label({ family: 'xbox', binding: 'lb' }), 'LB');
  assert.equal(label({ family: 'xbox', binding: 'rb' }), 'RB');
  assert.equal(label({ family: 'xbox', binding: 'lt' }), 'LT');
  assert.equal(label({ family: 'xbox', binding: 'rt' }), 'RT');
  assert.equal(label({ family: 'xbox', binding: 'ls' }), 'LS');
  assert.equal(label({ family: 'xbox', binding: 'rs' }), 'RS');
  assert.equal(label({ family: 'playstation', binding: 'lb' }), 'L1');
  assert.equal(label({ family: 'playstation', binding: 'rb' }), 'R1');
  assert.equal(label({ family: 'playstation', binding: 'lt' }), 'L2');
  assert.equal(label({ family: 'playstation', binding: 'rt' }), 'R2');
  assert.equal(label({ family: 'playstation', binding: 'ls' }), 'L3');
  assert.equal(label({ family: 'playstation', binding: 'rs' }), 'R3');
  assert.equal(label({ family: 'xbox', binding: 'back' }), '视图键');
  assert.equal(label({ family: 'xbox', binding: 'start' }), '菜单键');
  assert.equal(label({ family: 'playstation', binding: 'back' }), '创建键');
  assert.equal(label({ family: 'playstation', binding: 'start' }), '选项键');
});

check('方向键标签（十字键 + 方向箭头）', () => {
  assert.equal(label({ family: 'xbox', binding: 'up' }), '十字键 ↑');
  assert.equal(label({ family: 'xbox', binding: 'right' }), '十字键 →');
  assert.equal(label({ family: 'xbox', binding: 'down' }), '十字键 ↓');
  assert.equal(label({ family: 'xbox', binding: 'left' }), '十字键 ←');
  assert.equal(label({ family: 'playstation', binding: 'up' }), '十字键 ↑');
  assert.equal(label({ family: 'playstation', binding: 'left' }), '十字键 ←');
});

check('方向键渲染包含十字键底板、当前方向填充臂与方向小三角', () => {
  for (const dir of ['up', 'right', 'down', 'left']) {
    const svg = render({ family: 'xbox', binding: dir });
    assert.ok(svg.includes('class="gp-dpad-base"'), dir + ' 缺少底板');
    assert.ok(svg.includes('class="gp-dpad-on"'), dir + ' 缺少激活臂');
    assert.ok(svg.includes('class="gp-dpad-arrow"'), dir + ' 缺少方向三角');
  }
  const paths = new Set(['up', 'right', 'down', 'left'].map(dir => {
    const m = render({ family: 'xbox', binding: dir }).match(/class="gp-dpad-on" d="([^"]+)"/);
    return m && m[1];
  }));
  assert.equal(paths.size, 4, '四个方向应使用不同的激活臂路径');
});

check('摇杆按下含摇杆圆、按压箭头与 L / R 字母', () => {
  const ls = render({ family: 'xbox', binding: 'ls' });
  const rs = render({ family: 'playstation', binding: 'rs' });
  assert.ok(ls.includes('class="gp-sym gp-stick"') && ls.includes('gp-stick-press'));
  assert.ok(ls.includes('>L</text>'));
  assert.ok(rs.includes('>R</text>'));
});

check('菜单键（三横条）与返回键（叠层方框）图形不同', () => {
  const start = render({ family: 'xbox', binding: 'start' });
  const back = render({ family: 'xbox', binding: 'back' });
  assert.ok(start.includes('gp-sym--menu') && (start.match(/<rect [^>]*rx="1.1"/g) || []).length === 3);
  assert.ok(back.includes('gp-sym--view') && (back.match(/<rect [^>]*rx="1.8"/g) || []).length === 2);
});

/* ---------- 图例互换与 X / × 区别 ---------- */

section('图例互换与 X / × 区别');

check('同一 west 在 Xbox 为 X，在 PS 为 □，图形与文本都不同', () => {
  const xb = render({ family: 'xbox', binding: 'west' });
  const ps = render({ family: 'playstation', binding: 'west' });
  assert.ok(xb.includes('gp-sym--xbox-x'));
  assert.ok(ps.includes('gp-sym--ps-square'));
  assert.equal(label({ family: 'xbox', binding: 'west' }), 'X');
  assert.equal(label({ family: 'playstation', binding: 'west' }), '□');
  assert.notEqual(xb, ps);
});

check('同一 south 在 Xbox 为 A，在 PS 为 ×', () => {
  const xb = render({ family: 'xbox', binding: 'south' });
  const ps = render({ family: 'playstation', binding: 'south' });
  assert.ok(xb.includes('gp-sym--xbox-a'));
  assert.ok(ps.includes('gp-sym--ps-cross'));
  assert.equal(label({ family: 'xbox', binding: 'south' }), 'A');
  assert.equal(label({ family: 'playstation', binding: 'south' }), '×');
});

check('Xbox 的 X 与 PS 的 × 字符不同（U+0058 vs U+00D7）', () => {
  const x = label({ family: 'xbox', binding: 'west' });
  const cross = label({ family: 'playstation', binding: 'south' });
  assert.equal(x.charCodeAt(0), 0x58);
  assert.equal(cross.charCodeAt(0), 0xd7);
  assert.notEqual(x, cross);
});

check('Xbox 的 X 与 PS 的 × 图形不同: 字母 X 更高窄，叉号等宽', () => {
  const xb = render({ family: 'xbox', binding: 'west' });
  const ps = render({ family: 'playstation', binding: 'south' });
  const xPath = xb.match(/gp-sym--xbox-x[^>]*><path d="([^"]+)"/);
  const cPath = ps.match(/gp-sym--ps-cross[^>]*><path d="([^"]+)"/);
  assert.ok(xPath && cPath, '应能取到两条路径');
  assert.notEqual(xPath[1], cPath[1]);
  const xNums = xPath[1].match(/-?\d+(?:\.\d+)?/g).map(Number);
  const cNums = cPath[1].match(/-?\d+(?:\.\d+)?/g).map(Number);
  const xW = Math.max(...xNums.filter((_, i) => i % 2 === 0)) - Math.min(...xNums.filter((_, i) => i % 2 === 0));
  const xH = Math.max(...xNums.filter((_, i) => i % 2 === 1)) - Math.min(...xNums.filter((_, i) => i % 2 === 1));
  const cW = Math.max(...cNums.filter((_, i) => i % 2 === 0)) - Math.min(...cNums.filter((_, i) => i % 2 === 0));
  const cH = Math.max(...cNums.filter((_, i) => i % 2 === 1)) - Math.min(...cNums.filter((_, i) => i % 2 === 1));
  assert.ok(xH > xW * 1.4, '字母 X 应高窄: ' + xW + '×' + xH);
  assert.ok(Math.abs(cW - cH) < 0.6, '叉号应等宽: ' + cW + '×' + cH);
});

check('两套图例所有面键与肩键 / 扳机 / 摇杆标签均可互换', () => {
  for (const code of ['south', 'east', 'west', 'north', 'lb', 'rb', 'lt', 'rt', 'ls', 'rs']) {
    assert.notEqual(label({ family: 'xbox', binding: code }),
      label({ family: 'playstation', binding: code }), code + ' 两套图例应不同');
  }
  for (const code of ['up', 'right', 'down', 'left']) {
    assert.equal(label({ family: 'xbox', binding: code }),
      label({ family: 'playstation', binding: code }), code + ' 方向键标签一致');
  }
  for (const code of CODES) {
    assert.notEqual(render({ family: 'xbox', binding: code }),
      render({ family: 'playstation', binding: code }), code + ' 图形应带图例类名');
  }
});

/* ---------- 组合键与长按 ---------- */

section('组合键与长按');

check('修饰键在前的双键: lb+west / rt+south / lt+west / rb+west', () => {
  for (const mod of MODS) {
    for (const main of ['west', 'south', 'north', 'east', 'up', 'ls', 'rt']) {
      if (main === mod) continue;
      const pad = { family: 'xbox', binding: mod + '+' + main };
      const svg = render(pad);
      const text = label(pad);
      assert.ok(svg.includes('gp-glyph--chord'), mod + '+' + main + ' 应标记组合键');
      assert.ok(svg.includes('class="gp-plus"'), mod + '+' + main + ' 应含加号');
      assert.ok(svg.includes('data-binding="' + mod + '+' + main + '"'));
      assert.ok(text.includes(' + '), 'label 应带 + 分隔: ' + text);
      assert.ok(text.startsWith(label({ family: 'xbox', binding: mod })), '修饰键应在前');
      assert.ok(text.endsWith(label({ family: 'xbox', binding: main })), '主键应在后');
    }
  }
});

check('LB + X 与 L1 + □ 标签与两个符号完整', () => {
  const xb = render({ family: 'xbox', binding: 'lb+west' });
  const ps = render({ family: 'playstation', binding: 'lb+west' });
  assert.equal(label({ family: 'xbox', binding: 'lb+west' }), 'LB + X');
  assert.equal(label({ family: 'playstation', binding: 'lb+west' }), 'L1 + □');
  assert.ok(xb.includes('>LB</text>') && xb.includes('gp-sym--xbox-x'));
  assert.ok(ps.includes('>L1</text>') && ps.includes('gp-sym--ps-square'));
  assert.ok(xb.includes('viewBox="0 0 54 24"'));
  assert.equal((xb.match(/class="gp-key"/g) || []).length, 1, '组合键共用一个键帽本体');
});

check('加号为横竖两笔（不是步骤间小三角）', () => {
  const svg = render({ family: 'xbox', binding: 'lb+west' });
  const m = svg.match(/class="gp-plus" d="([^"]+)"/);
  assert.ok(m, '缺少加号路径');
  assert.ok(/\bH/.test(m[1]) && /\bV/.test(m[1]), '加号应由横线和竖线组成: ' + m[1]);
  assert.ok(!/<polygon|<path[^>]*\bL[^>]*\bZ\b/.test(m[1]), '加号不应是三角');
});

check('长按标记与标签（普通 / 组合 / PS）', () => {
  const xb = render({ family: 'xbox', binding: 'west', hold: true });
  const ps = render({ family: 'playstation', binding: 'lb+west', hold: true });
  assert.ok(xb.includes('gp-glyph--hold') && xb.includes('class="gp-hold"'));
  assert.ok(ps.includes('gp-glyph--hold') && ps.includes('class="gp-hold"'));
  assert.equal(label({ family: 'xbox', binding: 'west', hold: true }), '长按 X');
  assert.equal(label({ family: 'playstation', binding: 'lb+west', hold: true }), '长按 L1 + □');
  assert.ok(!render({ family: 'xbox', binding: 'west' }).includes('gp-hold'));
  assert.ok(!label({ family: 'xbox', binding: 'west' }).startsWith('长按'));
});

check('hold 仅接受布尔 true，其他真值不触发长按', () => {
  for (const hold of [1, 'true', 'yes', {}, [], null, undefined, 0]) {
    const svg = render({ family: 'xbox', binding: 'west', hold });
    assert.ok(!svg.includes('gp-glyph--hold'), '非布尔 hold 不应触发: ' + JSON.stringify(hold));
    assert.equal(label({ family: 'xbox', binding: 'west', hold }), 'X');
  }
});

check('紧凑变体: options.compact 与 pad.compact 均生效且宽度更窄', () => {
  const normal = render({ family: 'xbox', binding: 'lb+west' });
  const compactOpt = render({ family: 'xbox', binding: 'lb+west' }, { compact: true });
  const compactPad = render({ family: 'xbox', binding: 'lb+west', compact: true });
  assert.ok(normal.includes('viewBox="0 0 54 24"'));
  assert.ok(compactOpt.includes('gp-glyph--compact') && compactOpt.includes('viewBox="0 0 46 24"'));
  assert.equal(compactOpt, compactPad);
  const single = render({ family: 'xbox', binding: 'west' }, { compact: true });
  assert.ok(single.includes('gp-glyph--compact') && single.includes('viewBox="0 0 22 24"'));
  assert.ok(single.includes('gp-sym--xbox-x'), '紧凑单键仍保留符号');
  assert.equal(label({ family: 'xbox', binding: 'lb+west', compact: true }), 'LB + X');
});

check('紧凑组合键同样包含两个符号与加号', () => {
  const svg = render({ family: 'playstation', binding: 'lb+west' }, { compact: true });
  assert.ok(svg.includes('>L1</text>'));
  assert.ok(svg.includes('gp-sym--ps-square'));
  assert.ok(svg.includes('class="gp-plus"'));
  assert.ok(svg.includes('aria-label="L1 + □"'));
});

/* ---------- guide 与非法输入 ---------- */

section('guide 拒绝与非法输入');

check('guide 拒绝（单键 / 修饰组合 / 两套图例）', () => {
  for (const family of FAMILIES) {
    for (const binding of ['guide', 'lb+guide', 'rt+guide', 'lt+guide']) {
      assert.equal(render({ family, binding }), '', family + ' ' + binding + ' 应返回空串');
      assert.equal(label({ family, binding }), '', family + ' ' + binding + ' 应返回空串');
    }
  }
});

check('非法组合: 重复键 / 修饰键不在前 / 三键 / 空段 / 未知码', () => {
  const bad = [
    'lb+lb', 'rb+rb', 'lt+lt', 'rt+rt',
    'west+lb', 'south+rt', 'west+east', 'lb+west+east', 'lb+rt+west',
    'lb+', '+west', 'lb++west', 'lb+west+', 'west+', 'unknown', 'west+unknown',
    'lb+unknown', 'home', 'share', 'options', 'x', 'a', 'b', 'y', 'lb + west'
  ];
  for (const binding of bad) {
    for (const family of FAMILIES) {
      assert.equal(render({ family, binding }), '', family + ' ' + binding + ' render 应为空');
      assert.equal(label({ family, binding }), '', family + ' ' + binding + ' label 应为空');
    }
  }
});

check('大小写 / 空白 / 换行 / 超长字符串一律拒绝', () => {
  const bad = ['WEST', 'West', 'LB+west', 'lb+WEST', ' lb+west', 'lb+west ', 'lb\t+west',
    'lb+west\n', 'west\r\n', 'lb +west', 'w'.repeat(25), 'lb+' + 'x'.repeat(30)];
  for (const binding of bad) {
    assert.equal(render({ family: 'xbox', binding }), '', JSON.stringify(binding) + ' 应拒绝');
    assert.equal(label({ family: 'xbox', binding }), '');
  }
});

check('未知设备 / 缺失 family / 非字符串 family 返回空串', () => {
  const families = ['auto', 'unknown', 'ps', 'XBOX', 'PlayStation', 'nintendo', '', null, 0, {}, []];
  for (const family of families) {
    assert.equal(render({ family, binding: 'west' }), '', JSON.stringify(family) + ' 应拒绝');
    assert.equal(label({ family, binding: 'west' }), '');
  }
  assert.equal(render({ binding: 'west' }), '');
  assert.equal(label({ binding: 'west' }), '');
});

check('异常对象（null / 原始值 / 数组 / 函数 / 缺字段）返回空串', () => {
  const pads = [null, undefined, '', 'xbox', 0, 1, true, false, [], ['xbox', 'west'],
    {}, { family: 'xbox' }, { family: 'xbox', binding: null }, { family: 'xbox', binding: 7 },
    { family: 'xbox', binding: ['west'] }, { family: 'xbox', binding: { toString: () => 'west' } },
    () => ({ family: 'xbox', binding: 'west' })];
  for (const pad of pads) {
    assert.equal(render(pad), '', 'render 应拒绝: ' + String(pad));
    assert.equal(label(pad), '', 'label 应拒绝: ' + String(pad));
  }
});

check('读取属性抛错的对象不会外泄异常', () => {
  const pad = {};
  Object.defineProperty(pad, 'family', { get() { throw new Error('boom'); } });
  assert.equal(render(pad), '');
  assert.equal(label(pad), '');
  const pad2 = { family: 'xbox' };
  Object.defineProperty(pad2, 'binding', { get() { throw new Error('boom'); } });
  assert.equal(render(pad2), '');
  assert.equal(label(pad2), '');
  const pad3 = { family: 'xbox', binding: 'west' };
  Object.defineProperty(pad3, 'hold', { get() { throw new Error('boom'); } });
  assert.equal(render(pad3), '');
  assert.equal(label(pad3), '');
});

check('原型键与恶意字符串全部拒绝，不产生注入', () => {
  const bad = ['__proto__', 'constructor', 'prototype', 'toString', 'tostring', 'hasownproperty',
    'west" onload="alert(1)', 'west<script>alert(1)</script>', '<svg>', 'west&',
    "west' onmouseover='x", 'lb+west"', 'west;color:red', 'javascript:alert(1)',
    'lb+west\n<script>', 'lb+west\x00', 'lb+west%00', 'west/">', 'lb+west+'];
  for (const binding of bad) {
    const svg = render({ family: 'xbox', binding });
    assert.equal(svg, '', JSON.stringify(binding) + ' 应返回空串');
    assert.equal(label({ family: 'xbox', binding }), '');
  }
});

check('合法输出只包含白名单属性，不出现事件处理器', () => {
  for (const family of FAMILIES) {
    for (const code of CODES.concat(['lb+west', 'rt+south', 'lt+up'])) {
      for (const hold of [false, true]) {
        for (const compact of [false, true]) {
          const svg = render({ family, binding: code, hold, compact });
          assert.ok(!/\son[a-z]+\s*=/i.test(svg), '不应输出 on* 事件属性');
          assert.ok(!/javascript:/i.test(svg), '不应含 javascript:');
          const attrs = [...svg.matchAll(/\s([a-zA-Z][\w:-]*)="/g)].map(m => m[1]);
          const allowed = new Set(['class', 'xmlns', 'viewBox', 'width', 'height', 'role',
            'aria-label', 'data-family', 'data-binding', 'focusable', 'fill', 'stroke',
            'stroke-width', 'stroke-linecap', 'stroke-linejoin', 'd', 'x', 'y', 'rx', 'cx',
            'cy', 'r', 'transform', 'text-anchor', 'dominant-baseline', 'font-size', 'font-weight']);
          assert.ok(attrs.every(a => allowed.has(a)), '出现白名单外属性: ' + attrs.join(','));
          assert.ok(!/[<>&]/.test(svg.match(/aria-label="([^"]*)"/)[1]), 'aria-label 不应含未转义字符');
        }
      }
    }
  }
});

check('非法输入不改变原对象，合法输入也不修改', () => {
  const pad = Object.freeze({ family: 'xbox', binding: 'lb+west', hold: true });
  assert.ok(render(pad).length > 0);
  assert.equal(label(pad), '长按 LB + X');
  const bad = Object.freeze({ family: 'xbox', binding: 'guide' });
  assert.equal(render(bad), '');
  assert.equal(label(bad), '');
});

/* ---------- 中英文 ---------- */

section('中英文 label（I18n 机制）');

check('注入英文词典后输出英文（待加词条生效）', () => {
  const dict = {
    '长按': 'Hold',
    '十字键 ↑': 'D-pad ↑',
    '十字键 →': 'D-pad →',
    '十字键 ↓': 'D-pad ↓',
    '十字键 ←': 'D-pad ←',
    '视图键': 'View',
    '创建键': 'Create',
    '菜单键': 'Menu',
    '选项键': 'Options'
  };
  global.I18n = { t: key => dict[key] || key };
  try {
    assert.equal(label({ family: 'xbox', binding: 'west', hold: true }), 'Hold X');
    assert.equal(label({ family: 'xbox', binding: 'lb+west', hold: true }), 'Hold LB + X');
    assert.equal(label({ family: 'playstation', binding: 'up' }), 'D-pad ↑');
    assert.equal(label({ family: 'xbox', binding: 'start' }), 'Menu');
    assert.equal(label({ family: 'xbox', binding: 'back' }), 'View');
    assert.equal(label({ family: 'playstation', binding: 'start' }), 'Options');
    assert.equal(label({ family: 'playstation', binding: 'back' }), 'Create');
    assert.equal(label({ family: 'xbox', binding: 'west' }), 'X', '通用记号不翻译');
  } finally {
    delete global.I18n;
  }
});

check('I18n 缺失或抛错时回退中文词条', () => {
  assert.equal(label({ family: 'xbox', binding: 'up' }), '十字键 ↑');
  global.I18n = { t() { throw new Error('dict'); } };
  try {
    assert.equal(label({ family: 'xbox', binding: 'west', hold: true }), '长按 X');
    assert.equal(label({ family: 'xbox', binding: 'start' }), '菜单键');
  } finally {
    delete global.I18n;
  }
  global.I18n = { t: () => '' };
  try {
    assert.equal(label({ family: 'xbox', binding: 'back' }), '视图键');
  } finally {
    delete global.I18n;
  }
});

/* ---------- 汇总 ---------- */

console.log('\n' + '-'.repeat(56));
console.log(`手柄键帽单测: ${pass + fail} 项 · 通过 ${pass} · 失败 ${fail}`);
console.log('-'.repeat(56));
process.exit(fail ? 1 : 0);
