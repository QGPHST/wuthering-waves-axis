#!/usr/bin/env node
/* ============================================================
 * 纯逻辑单测 · 设置页手柄绑定与测试面板（CSP-4）
 *
 * 覆盖:
 *   默认值与旧配置迁移（保留未知字段）、非法值回落
 *   单键 / 组合键解析、guide 拒绝、捕获状态机
 *   冲突检测（普攻与重击可同键、组合键与基础键共存）
 *   保存增量、高级设置校验、测试面板归约与组合优先
 *   适配器状态归一化、设备摘要、UI 模块静态契约与词条完整性
 * 运行: node tests/unit/gamepad-settings.test.js
 * ============================================================ */

'use strict';

const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..', '..');
const Model = require(path.join(ROOT, 'js', 'gamepad-settings-model.js'));
const UI_SRC = fs.readFileSync(path.join(ROOT, 'js', 'app-settings-gamepad.js'), 'utf8');

let pass = 0;
let fail = 0;
const failures = [];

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
  const same = Object.is(actual, expected) || JSON.stringify(actual) === JSON.stringify(expected);
  check(name, same, '期望 ' + JSON.stringify(expected) + '，实际 ' + JSON.stringify(actual));
}

function section(title) {
  console.log('\n' + title);
}

/* ---------- 1. 默认值与旧配置 ---------- */

section('1. 默认值与旧配置迁移');

const defaults = Model.defaultSettings();
eq('默认输入设备为 keyboard（旧用户保持键鼠）', defaults.source, 'keyboard');
eq('默认图例为 auto', defaults.legend, 'auto');
eq('默认设备为 auto', defaults.device, 'auto');
eq('默认扳机阈值 press/release', [defaults.press, defaults.release], [0.3, 0.15]);
eq('默认组合键识别时间 80ms', defaults.chordMs, 80);
eq('默认动作绑定与共享约定一致', defaults.bindings, {
  normal: 'west', heavy: 'west', resonance: 'north', ultimate: 'rt', echo: 'lb+west',
  dodge: 'rb', jump: 'south', note: '', switch: ['up', 'right', 'down'], assist: ''
});
eq('normalize(null) 安全补默认', Model.normalize(null).bindings.normal, 'west');
eq('旧配置缺少 gamepad 字段时使用默认', Model.normalize({}).source, 'keyboard');
const migrated = Model.normalize({
  source: 'invalid', legend: 'nintendo', device: 'session-123',
  press: 2, release: 0.9, chordMs: 5,
  bindings: {
    normal: 'guide', heavy: 'lb+rb', echo: 'a+b+c', switch: ['up'],
    unknownAction: 'west', assist: 'lb+west'
  },
  extraField: { keep: true }
});
eq('非法 source 回落 keyboard', migrated.source, 'keyboard');
eq('非法 legend 回落 auto', migrated.legend, 'auto');
eq('非法 device 回落 auto', migrated.device, 'auto');
eq('press 超界裁剪到 0.95', migrated.press, 0.95);
eq('release 必须小于 press', migrated.release < migrated.press, true);
eq('chordMs 下限裁剪到 20', migrated.chordMs, 20);
eq('guide 绑定回落默认', migrated.bindings.normal, 'west');
eq('修饰键+修饰键回落默认', migrated.bindings.heavy, 'west');
eq('三键组合回落默认', migrated.bindings.echo, 'lb+west');
eq('switch 缺项补齐默认', migrated.bindings.switch, ['up', 'right', 'down']);
eq('保留未知动作字段', migrated.bindings.unknownAction, 'west');
eq('保留未知顶层字段', migrated.extraField, { keep: true });
eq('assist 合法组合键保留', migrated.bindings.assist, 'lb+west');
eq('chordMs 上限裁剪到 300', Model.normalize({ chordMs: 999 }).chordMs, 300);
eq('chordMs 非法字符串回落默认', Model.normalize({ chordMs: 'abc' }).chordMs, 80);
eq('press 非法回落默认', Model.normalize({ press: 'x' }).press, 0.3);

/* ---------- 2. 绑定解析 ---------- */

section('2. 绑定解析与标签');

eq('单键 west 合法', Model.parseBinding('west').value, 'west');
eq('组合键 lb+west 合法', Model.parseBinding('LB + WEST').value, 'lb+west');
eq('空绑定合法', Model.parseBinding('').ok, true);
eq('guide 拒绝', Model.parseBinding('guide').error, 'guide');
eq('guide+west 拒绝', Model.parseBinding('guide+west').error, 'guide');
eq('未知码拒绝', Model.parseBinding('touchpad').error, 'unknown');
eq('三键拒绝', Model.parseBinding('lb+west+north').error, 'three');
eq('修饰键不在前拒绝', Model.parseBinding('west+lb').error, 'modifier');
eq('修饰键+修饰键拒绝', Model.parseBinding('lb+rb').error, 'chord');
eq('相同键组合拒绝', Model.parseBinding('lb+lb').error, 'duplicate');
eq('空段拒绝', Model.parseBinding('lb+').error, 'format');

const psOpts = { legend: 'auto', family: 'playstation', lang: 'zh' };
const xboxOpts = { legend: 'xbox', family: 'playstation', lang: 'zh' };
eq('auto 图例按设备 family 解析为 PS', Model.resolveLegend('auto', 'playstation'), 'playstation');
eq('显式图例覆盖设备 family', Model.resolveLegend('xbox', 'playstation'), 'xbox');
eq('PS 组合键标签', Model.bindingLabel('lb+west', psOpts), 'L1 + □');
eq('显式 Xbox 标签覆盖 PS 设备', Model.bindingLabel('lb+west', xboxOpts), 'LB + X');
eq('west 在两套图例不同', [Model.codeLabel('west', 'xbox'), Model.codeLabel('west', 'playstation')], ['X', '□']);
eq('south 在两套图例不同', [Model.codeLabel('south', 'xbox'), Model.codeLabel('south', 'playstation')], ['A', '×']);
eq('未绑定标签（中/英）', [Model.bindingLabel('', { lang: 'zh' }), Model.bindingLabel('', { lang: 'en' })], ['未绑定', 'Unbound']);
eq('动作标签中/英', [Model.actionLabel('echo', 'zh'), Model.actionLabel('echo', 'en')], ['声骸', 'Echo Skill']);

/* ---------- 3. 冲突检测 ---------- */

section('3. 键位冲突检测');

eq('默认键位无冲突（普攻/重击同键允许、LB+X 与 X 共存）', Model.detectConflicts(defaults.bindings), []);
const dupConflict = Model.detectConflicts(Object.assign({}, defaults.bindings, { jump: 'rb' }));
eq('闪避与跳跃同键报冲突', dupConflict.length === 1 && dupConflict[0].actions.sort(), ['dodge', 'jump']);
eq('冲突文案包含中英文', dupConflict[0].zh.includes('冲突') && dupConflict[0].en.includes('conflict'), true);
const third = Model.detectConflicts(Object.assign({}, defaults.bindings, { jump: 'west' }));
eq('第三个动作与普攻/重击同键报冲突', third.length === 1 && third[0].actions.sort(), ['heavy', 'jump', 'normal']);
const switchDup = Model.detectConflicts(Object.assign({}, defaults.bindings, { switch: ['up', 'up', 'down'] }));
eq('切人槽位重复报冲突', switchDup.length === 1 && switchDup[0].actions.sort(), ['switch1', 'switch2']);
const chordCoexist = Model.detectConflicts(Object.assign({}, defaults.bindings, { dodge: 'lb+west', jump: 'south' }));
check('组合键与基础键共存不误报', chordCoexist.some(item => item.value === 'lb+west') && chordCoexist.every(item => item.value === 'lb+west'));
eq('冲突动作集合', [...Model.conflictActionSet(Object.assign({}, defaults.bindings, { jump: 'rb' }))].sort(), ['dodge', 'jump']);

/* ---------- 4. 绑定读写与保存增量 ---------- */

section('4. 绑定读写与保存增量');

eq('读取切人槽位', [Model.getBinding(defaults.bindings, 'switch1'), Model.getBinding(defaults.bindings, 'switch3')], ['up', 'down']);
const changed = Model.setBinding(defaults.bindings, 'switch2', 'lb+down');
eq('写入切人槽位不修改原对象', [changed.switch[1], defaults.bindings.switch[1]], ['lb+down', 'right']);
eq('清除绑定', Model.getBinding(Model.setBinding(defaults.bindings, 'echo', ''), 'echo'), '');
eq('图例变更只提交 legend 增量', Model.buildPatch(defaults, Model.normalize(Object.assign({}, defaults, { legend: 'playstation' }))), { legend: 'playstation' });
eq('输入源变更只提交 source 增量', Model.buildPatch(defaults, Model.normalize(Object.assign({}, defaults, { source: 'mixed' }))), { source: 'mixed' });
const patchBinding = Model.buildPatch(defaults, Model.normalize(Object.assign({}, defaults, { bindings: Model.setBinding(defaults.bindings, 'jump', 'lb+south') })));
eq('绑定变更只提交 bindings 增量', Object.keys(patchBinding), ['bindings']);
eq('无变更返回 null', Model.buildPatch(defaults, Model.normalize(Object.assign({}, defaults, { extra: 1 }))), null);
eq('不提交未知字段', 'extra' in (Model.buildPatch(defaults, Model.normalize(Object.assign({}, defaults, { source: 'auto', extra: 1 }))) || {}), false);

/* ---------- 5. 高级设置校验 ---------- */

section('5. 高级设置校验');

eq('默认设置校验通过', Model.validate(defaults).ok, true);
eq('释放阈值不小于按下阈值时报错', Model.validate(Object.assign({}, defaults, { press: 0.3, release: 0.3 })).errors[0].field, 'release');
eq('按下阈值越界报错', Model.validate(Object.assign({}, defaults, { press: 1.2 })).ok, false);
eq('释放阈值越界报错', Model.validate(Object.assign({}, defaults, { release: 0 })).ok, false);
eq('组合键时间非整数报错', Model.validate(Object.assign({}, defaults, { chordMs: 80.5 })).errors[0].field, 'chordMs');
eq('组合键时间越界报错', Model.validate(Object.assign({}, defaults, { chordMs: 500 })).ok, false);
eq('非法绑定 guide 报错', Model.validate(Object.assign({}, defaults, { bindings: Object.assign({}, defaults.bindings, { jump: 'guide' }) })).ok, false);
eq('切人槽位数量错误报错', Model.validate(Object.assign({}, defaults, { bindings: Object.assign({}, defaults.bindings, { switch: ['up'] }) })).ok, false);
eq('非法输入源报错', Model.validate(Object.assign({}, defaults, { source: 'x' })).ok, false);

/* ---------- 6. 捕获状态机 ---------- */

section('6. 捕获状态机');

const capSingle = Model.captureDown(Model.createCapture(), 'west');
eq('单键按下立即返回绑定', capSingle.binding, 'west');
const capMod = Model.captureDown(Model.createCapture(), 'lb');
eq('修饰键先进入等待', [capMod.binding, capMod.state.pending], [undefined, 'lb']);
const capChord = Model.captureDown(capMod.state, 'west');
eq('修饰键后按主键得到组合键', capChord.binding, 'lb+west');
const capTap = Model.captureUp(capMod.state, 'lb');
eq('单独按下并松开修饰键得到单键', capTap.binding, 'lb');
eq('松开非等待键无绑定', Model.captureUp(capMod.state, 'west').binding, undefined);
eq('等待修饰键时再按修饰键报错', Model.captureDown(capMod.state, 'rb').error, 'chord');
eq('guide 捕获报错', Model.captureDown(Model.createCapture(), 'guide').error, 'guide');
eq('未知键捕获报错', Model.captureDown(Model.createCapture(), 'touchpad').error, 'unknown');
eq('捕获错误文案中/英', [
  Model.captureErrorText('guide', 'zh').includes('Guide'),
  Model.captureErrorText('guide', 'en').includes('Guide')
], [true, true]);

/* ---------- 7. 测试面板状态 ---------- */

section('7. 测试面板归约与组合优先');

let ts = Model.createTestState();
ts = Model.reduceTestEvent(ts, { type: 'down', code: 'west' }, defaults);
eq('按下记录 pressed', ts.pressed, ['west']);
ts = Model.reduceTestEvent(ts, { type: 'up', code: 'west' }, defaults);
eq('松开清空 pressed', ts.pressed, []);
eq('滞回：0.30 按下', Model.applyHysteresis(false, 0.3, 0.3, 0.15), true);
eq('滞回：0.29 不触发', Model.applyHysteresis(false, 0.29, 0.3, 0.15), false);
eq('滞回：保持按下到释放阈值', Model.applyHysteresis(true, 0.2, 0.3, 0.15), true);
eq('滞回：<= 释放阈值松开', Model.applyHysteresis(true, 0.15, 0.3, 0.15), false);
let trig = Model.reduceTestEvent(Model.createTestState(), { type: 'analog', code: 'lt', value: 0.35 }, defaults);
eq('扳机模拟值达到按下阈值进入按下', [trig.triggers.lt, trig.pressed.includes('lt')], [0.35, true]);
trig = Model.reduceTestEvent(trig, { type: 'analog', code: 'lt', value: 0.2 }, defaults);
eq('扳机在滞回区保持按下', trig.pressed.includes('lt'), true);
trig = Model.reduceTestEvent(trig, { type: 'analog', code: 'lt', value: 0.1 }, defaults);
eq('扳机低于释放阈值松开', trig.pressed.includes('lt'), false);
trig = Model.reduceTestEvent(trig, { type: 'disconnect' }, defaults);
eq('断开清空按压与扳机', [trig.pressed, trig.triggers.lt], [[], 0]);

eq('LB+X 组合优先命中声骸且不误触普攻', Model.matchActions(['lb', 'west'], defaults.bindings).map(m => m.id), ['echo']);
eq('单按 X 同时命中普攻与重击', Model.matchActions(['west'], defaults.bindings).map(m => m.id).sort(), ['heavy', 'normal']);
eq('按 RT 命中共鸣解放', Model.matchActions(['rt'], defaults.bindings).map(m => m.id), ['ultimate']);
eq('按上方向键命中切人 1', Model.matchActions(['up'], defaults.bindings).map(m => m.id), ['switch1']);
eq('仅按 LB 不命中动作', Model.matchActions(['lb'], defaults.bindings).length, 0);
const viewZh = Model.testView({ pressed: ['lb', 'west'], triggers: { lt: 0, rt: 0.42 }, triggerDown: { lt: false, rt: true } }, defaults, 'zh', 'xbox');
eq('测试视图当前按键文本', viewZh.pressedText, 'LB + X');
eq('测试视图组合结果文本', viewZh.resultText, '声骸 (LB + X)');
eq('测试视图扳机百分比与阈值标记', [viewZh.triggers.rt.name, viewZh.triggers.rt.percent, viewZh.triggers.rt.pressLeft, viewZh.triggers.rt.releaseLeft], ['RT', 42, 30, 15]);
const viewEn = Model.testView({ pressed: ['lb', 'west'], triggers: { lt: 0, rt: 0 }, triggerDown: { lt: false, rt: false } }, Object.assign({}, defaults, { legend: 'playstation' }), 'en', 'xbox');
eq('英文 PS 图例测试视图', [viewEn.pressedText, viewEn.resultText, viewEn.triggers.lt.name], ['L1 + □', 'Echo Skill (L1 + □)', 'L2']);
eq('空测试视图显示占位', Model.testView(Model.createTestState(), defaults, 'zh', '').resultText, '—');

/* ---------- 8. 适配器状态与设备摘要 ---------- */

section('8. 适配器状态归一化与设备摘要');

const st1 = Model.normalizeAdapterState({
  settings: { gamepad: Object.assign({}, defaults, { source: 'mixed', extra: 1 }) },
  devices: [
    { sessionId: 's1', name: '  Xbox Controller  ', family: 'xbox' },
    { sessionId: 's2', name: '', family: 'weird' },
    { name: 'no-session' }
  ],
  selectedId: 's1', available: true, testing: true,
  pressed: ['west', 'west', 'unknown'], triggers: { lt: 0.6, rt: 2 }
});
eq('嵌套 settings.gamepad 被读取', st1.settings.source, 'mixed');
eq('设备清洗（去空格、缺名兜底、未知 family、丢弃无 sessionId）', st1.devices, [
  { sessionId: 's1', name: 'Xbox Controller', family: 'xbox' },
  { sessionId: 's2', name: 'Gamepad', family: 'unknown' }
]);
eq('pressed 去重并过滤未知码', st1.pressed, ['west']);
eq('triggers 归一化到 0–1', st1.triggers, { lt: 0.6, rt: 1 });
eq('browser 标记来自 reason', Model.normalizeAdapterState({ reason: 'browser' }).browser, true);
eq('busy 由 playing/recording 推导', [
  Model.normalizeAdapterState({ playing: true }).busy,
  Model.normalizeAdapterState({ recording: true }).busy,
  Model.normalizeAdapterState({}).busy
], [true, true, false]);
eq('looksLikeState 识别状态对象', [
  Model.looksLikeState({ ok: true }), Model.looksLikeState({ devices: [] }), Model.looksLikeState(null)
], [false, true, false]);
const mergedPatch = Model.mergePatch({ devices: [], selectedId: 's1', settings: { source: 'keyboard' } }, { pressed: ['west'], triggers: { lt: 0.5 } });
eq('mergePatch 合并部分字段', [mergedPatch.selectedId, mergedPatch.pressed, mergedPatch.triggers.lt, mergedPatch.settings.source], ['s1', ['west'], 0.5, 'keyboard']);
eq('deriveEvents 由 pressed 差集推导按放', Model.deriveEvents({ pressed: ['west'] }, ['south']).map(e => e.type + ':' + e.code), ['down:west', 'up:south']);
eq('deriveEvents 优先使用显式 events', Model.deriveEvents({ events: [{ type: 'down', code: 'lb' }], pressed: [] }, []), [{ type: 'down', code: 'lb' }]);

const sumBrowser = Model.deviceSummary(Model.normalizeAdapterState({ reason: 'browser' }), 'zh');
eq('浏览器模式摘要', [sumBrowser.tone, sumBrowser.text.includes('浏览器')], ['muted', true]);
const sumUnavailable = Model.deviceSummary(Model.normalizeAdapterState({ available: false, reason: 'sdl-missing' }), 'en');
eq('原生服务不可用摘要', [sumUnavailable.tone, sumUnavailable.text.includes('sdl-missing')], ['error', true]);
const sumNone = Model.deviceSummary(Model.normalizeAdapterState({ devices: [] }), 'zh');
eq('无设备摘要', [sumNone.tone, sumNone.text.includes('未检测到')], ['warn', true]);
const sumDisc = Model.deviceSummary(Model.normalizeAdapterState({ devices: [], selectedId: 's1', disconnected: true }), 'en');
eq('断开摘要', [sumDisc.tone, sumDisc.text.includes('disconnected')], ['warn', true]);
const sumOne = Model.deviceSummary(Model.normalizeAdapterState({ devices: [{ sessionId: 's1', name: 'DualSense', family: 'playstation' }], selectedId: 's1' }), 'zh');
eq('已连接设备名称摘要', [sumOne.tone, sumOne.text], ['ok', '已连接：DualSense']);
const sumMany = Model.deviceSummary(Model.normalizeAdapterState({ devices: [{ sessionId: 'a', name: 'A' }, { sessionId: 'b', name: 'B' }] }), 'en');
eq('多设备摘要', [sumMany.tone, sumMany.text], ['ok', 'Connected: 2 gamepad(s)']);

/* ---------- 9. UI 模块静态契约 ---------- */

section('9. UI 模块静态契约与词条完整性');

check('导出 mount / unmount 且不导出 init / bindEvents', /return \{ mount, unmount, text: TEXT/.test(UI_SRC) &&
  !/return \{[^}]*\b(init|bindEvents)\b/.test(UI_SRC));
check('不直接访问 IPC / 存储 / DOM 全局 id', !/wwDesktop|localStorage|sessionStorage|getElementById|ipcRenderer/.test(UI_SRC));
check('不访问全局 els 缓存键', !/\bels\./.test(UI_SRC));
check('不触碰轴 / 录制 / 系统输入 API', !/AppAxis|AxisRuntime|Recorder|AppRecorder|uiohook|robotjs|SendInput/.test(UI_SRC));
check('适配器调用仅限约定方法', ['getState()', 'save(', 'selectDevice(', 'startTest()', 'stopTest()', 'subscribe('].every(token => UI_SRC.includes(token)));

const tKeys = [...UI_SRC.matchAll(/\bt\('([A-Za-z0-9_]+)'\s*[,)]/g)].map(m => m[1]);
const missingKeys = [...new Set(tKeys)].filter(key => !Array.isArray(Model.TEXT[key]));
check('UI 使用的词条 key 全部存在', missingKeys.length === 0, missingKeys.join(', '));
const sourceNotes = ['sourceKeyboardNote', 'sourceGamepadNote', 'sourceAutoNote', 'sourceMixedNote'];
check('输入源说明词条完整', sourceNotes.every(key => Array.isArray(Model.TEXT[key])));
const badEntries = Object.keys(Model.TEXT).filter(key => !Array.isArray(Model.TEXT[key]) || Model.TEXT[key].length !== 2 || Model.TEXT[key].some(v => typeof v !== 'string' || !v.trim()));
check('全部词条均含非空中英文', badEntries.length === 0, badEntries.join(', '));
const modelCalls = [...new Set([...UI_SRC.matchAll(/\bModel\.([A-Za-z0-9_]+)/g)].map(m => m[1]))];
const missingModel = modelCalls.filter(name => !(name in Model));
check('UI 调用的模型方法均已导出', missingModel.length === 0, missingModel.join(', '));
check('无动态 id 查询依赖（data-gp 属性驱动）', /data-gp=/.test(UI_SRC) && !/querySelector\('#/.test(UI_SRC));

/* ---------- 汇总 ---------- */

console.log('\n' + '-'.repeat(52));
console.log(`手柄设置单测: ${pass + fail} 项 · 通过 ${pass} · 失败 ${fail}`);
if (fail) {
  console.log('失败项: ' + failures.join(' | '));
  process.exit(1);
}
console.log('全部通过');
