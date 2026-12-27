/* ============================================================
 * 手柄悬浮窗模型单测（CSP-6）
 *
 * 覆盖: 公共键帽组件接入 / 缺失与异常回退 / 缓存签名 / pad-only 轴比较 /
 *       三布局可见步数 / 跨段与跨循环预告 / 静态渲染契约。
 * 纯 Node，无 Electron / DOM。
 * ============================================================ */

'use strict';

const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..', '..');
const Glyphs = require(path.join(ROOT, 'js', 'gamepad-glyphs.js'));
const View = require(path.join(ROOT, 'overlay', 'view.js'));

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

function eq(name, actual, expected) {
  const same = Object.is(actual, expected) || JSON.stringify(actual) === JSON.stringify(expected);
  check(name, same, '期望 ' + JSON.stringify(expected) + '，实际 ' + JSON.stringify(actual));
}

const read = rel => fs.readFileSync(path.join(ROOT, rel), 'utf8');

console.log('\n1. 三布局可见步数（980 / 562）');
eq('完整布局 980 显示 8 格、562 窄窗 5 格', [View.trackVisibleCount(980), View.trackVisibleCount(562)], [8, 5]);
eq('聚焦布局 980 预告 3 步、562 窄窗 2 步', [View.focusAheadCount(980), View.focusAheadCount(562)], [3, 2]);
eq('极简布局 980 共 16 个操作、562 窄窗 10 个操作',
  [View.countsFor(980, 'mini').visible, View.countsFor(562, 'mini').visible], [16, 10]);
check('countsFor 返回与布局一致的可见数',
  View.countsFor(980, 'track').visible === 8 && View.countsFor(562, 'focus').visible === 3 &&
  View.countsFor(980, 'mini').history === 3 && View.countsFor(562, 'mini').history === 2);

console.log('\n2. 公共键帽组件接入与回退');
const xbox = View.padKeycap({ family: 'xbox', binding: 'west', hold: false }, Glyphs);
check('Xbox 单键输出手柄键帽与可读标签',
  !!xbox && xbox.label === 'X' && xbox.family === 'xbox' && xbox.binding === 'west' && !xbox.hold &&
  xbox.html.includes('class="keycap keycap-pad"') && xbox.html.includes('data-pad-family="xbox"') &&
  xbox.html.includes('data-pad-binding="west"') && xbox.html.includes('data-pad-hold="0"') &&
  xbox.html.includes('data-key-label="X"') && xbox.html.includes('<svg class="gp-glyph'),
  xbox ? xbox.html.slice(0, 120) : 'null');
const psChord = View.padKeycap({ family: 'playstation', binding: 'lb+west', hold: true }, Glyphs);
check('PS 组合键 + 长按仍为单个键帽，标签正确',
  !!psChord && psChord.label === '长按 L1 + □' && psChord.hold === true &&
  psChord.html.includes('gp-glyph--chord') && psChord.html.includes('gp-glyph--hold') &&
  psChord.html.includes('data-pad-hold="1"') && (psChord.html.match(/<svg/g) || []).length === 1 &&
  (psChord.html.match(/class="keycap keycap-pad"/g) || []).length === 1,
  psChord ? psChord.label : 'null');
const switchUp = View.padKeycap({ family: 'xbox', binding: 'up', hold: false }, Glyphs);
check('切人方向键输出十字键标签', !!switchUp && switchUp.label === '十字键 ↑' && switchUp.binding === 'up',
  switchUp ? switchUp.label : 'null');
const heavy = View.padKeycap({ family: 'xbox', binding: 'west', hold: true }, Glyphs);
check('长按重击带长按标签与徽标', !!heavy && /长按/.test(heavy.label) && heavy.html.includes('gp-glyph--hold'),
  heavy ? heavy.label : 'null');
check('无 pad / 无组件 / 缺方法均返回 null 交由键鼠回退',
  View.padKeycap(null, Glyphs) === null && View.padKeycap({ family: 'xbox', binding: 'west' }, null) === null &&
  View.padKeycap({ family: 'xbox', binding: 'west' }, {}) === null &&
  View.padKeycap({ family: 'xbox', binding: 'west' }, { render: () => '<svg></svg>' }) === null &&
  View.padKeycap({ family: 'xbox', binding: 'west' }, { render: () => '<svg></svg>', label: () => 'X' }).html.includes('<svg'));
check('组件抛错 / 空输出 / 非 SVG 输出均安全回退',
  View.padKeycap({ family: 'xbox', binding: 'west' }, { render: () => { throw new Error('x'); }, label: () => 'X' }) === null &&
  View.padKeycap({ family: 'xbox', binding: 'west' }, { render: () => '', label: () => 'X' }) === null &&
  View.padKeycap({ family: 'xbox', binding: 'west' }, { render: () => 'text', label: () => 'X' }) === null &&
  View.padKeycap({ family: 'xbox', binding: 'west' }, { render: () => '<svg></svg>', label: () => { throw new Error('x'); } }) === null &&
  View.padKeycap({ family: 'xbox', binding: 'west' }, { render: () => '<svg></svg>', label: () => '   ' }) === null);
const badPads = [
  { family: 'xbox', binding: 'guide' }, { family: 'xbox', binding: 'lb+guide' },
  { family: 'xbox', binding: 'lb+west+east' }, { family: 'xbox', binding: 'west+lb' },
  { family: 'xbox', binding: 'lb+lb' }, { family: 'xbox', binding: 'unknown' },
  { family: 'unknown', binding: 'west' }, { family: 'auto', binding: 'west' },
  { family: 'xbox" onmouseover="x', binding: 'west' }, { family: 'xbox', binding: 'west"><script>x</script>' }
];
check('非法绑定 / 未知图例 / 恶意字符串全部回退',
  badPads.every(pad => View.padKeycap(pad, Glyphs) === null),
  badPads.map(pad => JSON.stringify(pad)).join('; '));
const fake = View.padKeycap({ family: 'xbox', binding: 'west' }, {
  render: () => '<svg class="gp-glyph"></svg>',
  label: () => '"<&>'
});
check('标签转义写入属性与文本节点',
  !!fake && fake.html.includes('&quot;&lt;&amp;&gt;') && !fake.html.includes('"<&>'),
  fake ? fake.html : 'null');
let allCodesOk = true;
for (const family of ['xbox', 'playstation']) {
  for (const code of Glyphs ? ['south', 'east', 'west', 'north', 'back', 'start', 'ls', 'rs', 'lb', 'rb', 'up', 'right', 'down', 'left', 'lt', 'rt'] : []) {
    const item = View.padKeycap({ family, binding: code, hold: false }, Glyphs);
    if (!item || !item.label || !item.html.includes('data-pad-family="' + family + '"')) allCodesOk = false;
  }
}
check('16 个位置码 × 两套图例均生成有效键帽', allCodesOk);

console.log('\n3. 缓存签名与 pad-only 轴比较');
const sigA = View.padSignature({ family: 'xbox', binding: 'west', hold: false });
const sigB = View.padSignature({ family: 'playstation', binding: 'west', hold: false });
const sigC = View.padSignature({ family: 'xbox', binding: 'lb+west', hold: false });
const sigD = View.padSignature({ family: 'xbox', binding: 'west', hold: true });
check('缓存签名包含 family / binding / hold 且互不相同',
  sigA === 'xbox|west|0' && new Set([sigA, sigB, sigC, sigD]).size === 4 &&
  View.padSignature(null) === '' && View.padSignature({ family: 'xbox', binding: 'west', hold: 1 }) === 'xbox|west|0');

const axisA = {
  name: 'A', team: ['a', 'b'], loop: true,
  startupSteps: [{ type: 'skill', charId: 'a', action: 'normal', pad: { family: 'xbox', binding: 'west', hold: false } }],
  loopSteps: [
    { type: 'skill', charId: 'a', action: 'echo', pad: { family: 'xbox', binding: 'lb+west', hold: false } },
    { type: 'switch', to: 'b', pad: { family: 'xbox', binding: 'right', hold: false } }
  ]
};
const axisPadChanged = JSON.parse(JSON.stringify(axisA));
axisPadChanged.startupSteps[0].pad = { family: 'playstation', binding: 'west', hold: false };
axisPadChanged.loopSteps[0].pad = { family: 'playstation', binding: 'l1+west', hold: true };
const axisKeyboard = JSON.parse(JSON.stringify(axisA));
delete axisKeyboard.startupSteps[0].pad;
delete axisKeyboard.loopSteps[0].pad;
delete axisKeyboard.loopSteps[1].pad;
const axisStepChanged = JSON.parse(JSON.stringify(axisA));
axisStepChanged.loopSteps.push({ type: 'skill', charId: 'b', action: 'dodge' });
const axisActionChanged = JSON.parse(JSON.stringify(axisA));
axisActionChanged.startupSteps[0].action = 'heavy';
const axisLoopChanged = JSON.parse(JSON.stringify(axisA));
axisLoopChanged.loop = false;
check('仅 pad 变化（图例 / 绑定 / 长按 / 移除 pad）判定为同轴',
  View.sameAxisExceptPad(axisA, axisPadChanged) && View.sameAxisExceptPad(axisA, axisKeyboard) &&
  View.sameAxisExceptPad(axisPadChanged, axisKeyboard) && View.sameAxisExceptPad(axisA, axisA));
check('步骤 / 动作 / 循环开关变化不误判为 pad-only',
  !View.sameAxisExceptPad(axisA, axisStepChanged) && !View.sameAxisExceptPad(axisA, axisActionChanged) &&
  !View.sameAxisExceptPad(axisA, axisLoopChanged) && !View.sameAxisExceptPad(null, axisA) &&
  !View.sameAxisExceptPad(axisA, null));

console.log('\n4. 跨角色 / 跨段 / 跨循环预告');
const axis = {
  name: '跨段跨轮', team: ['a', 'b', 'c'], loop: true,
  startupSteps: [
    { type: 'skill', charId: 'c', action: 'ultimate', pad: { family: 'xbox', binding: 'rt', hold: false } },
    { type: 'switch', to: 'a', pad: { family: 'xbox', binding: 'up', hold: false } }
  ],
  loopSteps: [
    { type: 'switch', to: 'b', pad: { family: 'xbox', binding: 'right', hold: false } },
    { type: 'skill', charId: 'b', action: 'echo', pad: { family: 'xbox', binding: 'lb+west', hold: false } },
    { type: 'skill', charId: 'b', action: 'heavy', pad: { family: 'xbox', binding: 'west', hold: true } }
  ]
};
const crossSeg = View.upcoming(axis, 'startup', 1, true, 3);
check('启动段末步后进入循环首步',
  crossSeg.length === 3 && crossSeg[0].phase === 'loop' && crossSeg[0].index === 0 && !crossSeg[0].nextRound &&
  crossSeg[0].step.pad.binding === 'right',
  JSON.stringify(crossSeg.map(item => [item.phase, item.index, item.nextRound])));
const crossLoop = View.upcoming(axis, 'loop', 2, true, 3);
check('循环末步后跨轮预告副本标记 nextRound 且保留 pad',
  crossLoop.length === 3 && crossLoop[0].phase === 'loop' && crossLoop[0].index === 0 && crossLoop[0].nextRound &&
  crossLoop[0].step.pad.binding === 'right' && crossLoop[1].step.pad.binding === 'lb+west',
  JSON.stringify(crossLoop.map(item => [item.phase, item.index, item.nextRound, item.step.pad.binding])));
check('关闭循环时不产生下一轮预告',
  View.upcoming(axis, 'loop', 2, false, 2).length === 0);
const nextSwitch = View.findNextSwitch(axis, 'startup', 1, true, 4);
check('临近切人预告命中循环首步切人方向键',
  !!nextSwitch && nextSwitch.stepsAhead === 1 && nextSwitch.nextRound === false &&
  nextSwitch.step.to === 'b' && nextSwitch.step.pad.binding === 'right',
  JSON.stringify(nextSwitch));
const lastSwitch = View.findNextSwitch(axis, 'loop', 2, true, 4);
check('循环末步切人预告标记下轮',
  !!lastSwitch && lastSwitch.nextRound === true && lastSwitch.step.pad.binding === 'right');

console.log('\n5. 悬浮窗渲染静态契约');
const render = read('overlay/render.js');
const pointer = read('overlay/pointer.js');
const play = read('overlay/play.js');
const view = read('overlay/view.js');
const css = read('overlay/overlay.css');
check('render.js 复用公共键帽并处理 pad-only 刷新与语言',
  /OverlayView\.padKeycap/.test(render) && /typeof GamepadGlyphs !== 'undefined'/.test(render) &&
  /sameAxisExceptPad/.test(render) && /padSignature/.test(render) &&
  /refreshPadLanguage/.test(render) && /ww:language-changed/.test(render) &&
  /info\.pad \? info\.pad\.html/.test(render));
check('render.js 仅在 pad 有效时使用手柄键帽，缺失时保留键鼠回退分支',
  /const pad = step\.pad \? padGlyph\(step\.pad\) : null/.test(render) &&
  /keycap: pad \? '' : keycapHTML/.test(render) &&
  /pad \? '' : \(noteKey \? esc\(noteKey\) : ''\)/.test(render));
check('pointer.js 支持手柄键帽缩略复制与不打断滑动的刷新',
  /gp-glyph/.test(pointer) && /dataset\.keyLabel/.test(pointer) &&
  /function refreshDisplay/.test(pointer) && /refreshDisplay/.test(pointer) &&
  /if \(wrapping\) \{\s*updatePointerLabel\(\);/s.test(pointer));
check('play.js 展示主进程手柄断开原因与重连恢复提示',
  /payload\.kind === 'gamepad'/.test(play) && /手柄已恢复/.test(play) &&
  /gamepadNotice/.test(play) && /recovered/.test(play));
check('overlay.css 提供手柄键帽复位与三布局尺寸，不覆盖公共 .gp-key',
  /\.keycap\.keycap-pad/.test(css) && /--pad-key-h/.test(css) &&
  /data-layout="focus".*step\.has-pad/s.test(css) && /data-layout="mini".*step\.has-pad/s.test(css) &&
  !/\.gp-key\s*\{/.test(css));
check('渲染层不读取设备 / 不维护手柄状态 / 不调用主进程 IPC',
  !/wwDesktop|gamepad:state|SDL3|startTest|stopTest/.test(render + pointer + view) &&
  !/wwDesktop|gamepad:state|SDL3|startTest|stopTest/.test(play.replace(/startPlayback|stopPlayback/g, '')));

console.log('\n' + '-'.repeat(56));
console.log('手柄悬浮窗单测: ' + (pass + fail) + ' 项 · 通过 ' + pass + ' · 失败 ' + fail);
if (fail) process.exitCode = 1;
