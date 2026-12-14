#!/usr/bin/env node
/* ============================================================
 * 纯逻辑单测 · .wwaxis v4（变量 / 条件 / 循环轮数 / 锚点）
 *
 * 覆盖:
 *   AxisV4          变量与条件规范化、求值、迁移、降级
 *   StepModel       action + params 展开 / 扁平化 / 结构校验
 *   AxisFile.parse  v4 文件读写与非法字段拒绝
 *   AxisRuntime     条件跳过、setVar、loopCount、jumpToAnchor
 * 运行: node tests/unit/v4.test.js
 * ============================================================ */

'use strict';

const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.resolve(__dirname, '..', '..');
const AxisV4 = require(path.join(ROOT, 'js', 'axis-v4.js'));
const StepModel = require(path.join(ROOT, 'js', 'step-model.js'));
const {
  AxisRuntime, STATES, MODES
} = require(path.join(ROOT, 'desktop', 'axis-runtime.js'));

let pass = 0;
let fail = 0;

function check(name, cond, detail) {
  if (cond) {
    pass += 1;
    console.log('  \u2713 ' + name);
  } else {
    fail += 1;
    console.log('  \u2717 ' + name + (detail ? ' \u2192 ' + detail : ''));
  }
}

function eq(name, actual, expected) {
  check(name, JSON.stringify(actual) === JSON.stringify(expected),
    '期望 ' + JSON.stringify(expected) + '，实际 ' + JSON.stringify(actual));
}

function section(title) {
  console.log('\n' + title);
}

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const TEAM = ['yinlin', 'changli', 'jiyan'];
const skill = (charId, action, extra) =>
  Object.assign({ type: 'skill', charId, action: action || 'normal' }, extra || {});

/* ---------- 载入 AxisFile（浏览器 IIFE） ---------- */

const sandbox = {
  console,
  Blob,
  getChar(id) {
    return TEAM.includes(id) ? { id, name: id.toUpperCase() } : null;
  }
};
vm.createContext(sandbox);
vm.runInContext(fs.readFileSync(path.join(ROOT, 'js', 'step-model.js'), 'utf8') +
  '\n;globalThis.__StepModel = StepModel;', sandbox);
vm.runInContext(fs.readFileSync(path.join(ROOT, 'js', 'axis-v4.js'), 'utf8') +
  '\n;globalThis.__AxisV4 = AxisV4;', sandbox);
vm.runInContext(fs.readFileSync(path.join(ROOT, 'js', 'axis-file.js'), 'utf8') +
  '\n;globalThis.__AxisFile = AxisFile;', sandbox);
const AxisFile = sandbox.__AxisFile;

/* ---------- 1. 变量 ---------- */

section('变量 normalizeVariables');

eq('对象形式变量', AxisV4.normalizeVariables({ ready: true, stacks: 3 }), { ready: true, stacks: 3 });
eq('数组形式变量', AxisV4.normalizeVariables([{ name: 'ready', value: 1 }]), { ready: 1 });
eq('缺省变量为空对象', AxisV4.normalizeVariables(null), {});
eq('非法变量名被忽略', AxisV4.normalizeVariables({ '1bad': 1, good: 2 }), { good: 2 });
eq('变量值截断 60 字',
  AxisV4.normalizeVariables({ note: 'x'.repeat(80) }).note.length, 60);
eq('超过 32 个变量截断', Object.keys(AxisV4.normalizeVariables(
  Object.fromEntries(Array.from({ length: 40 }, (_, i) => ['v' + i, i]))
)).length, 32);

/* ---------- 2. 条件 ---------- */

section('条件 normalize / evaluate');

const conditions = AxisV4.normalizeConditions([
  { name: 'ready', var: 'ready', op: 'truthy' },
  { name: 'stacks3', var: 'stacks', op: 'gte', value: 3 },
  { name: 'bad name!', var: 'x', op: 'eq', value: 1 }
]);
eq('非法条件名被过滤', conditions.length, 2);
eq('条件标签', AxisV4.labelOf('stacks3', conditions), 'stacks ≥ 3');
eq('truthy 成立', AxisV4.evaluate('ready', { ready: true }, conditions), true);
eq('truthy 不成立', AxisV4.evaluate('ready', { ready: false }, conditions), false);
eq('gte 成立', AxisV4.evaluate('stacks3', { stacks: 3 }, conditions), true);
eq('gte 不成立', AxisV4.evaluate('stacks3', { stacks: 2 }, conditions), false);
eq('内联条件 eq（数字字符串等价）',
  AxisV4.evaluate({ var: 'n', op: 'eq', value: 2 }, { n: '2' }, []), true);
eq('内联条件 neq', AxisV4.evaluate({ var: 'n', op: 'neq', value: 2 }, { n: 3 }, []), true);
eq('内联条件 lt', AxisV4.evaluate({ var: 'n', op: 'lt', value: 2 }, { n: 1 }, []), true);
eq('内联条件 lte', AxisV4.evaluate({ var: 'n', op: 'lte', value: 2 }, { n: 2 }, []), true);
eq('条件缺失按满足处理（不阻塞播放）',
  AxisV4.evaluate('missing', {}, conditions), true);

/* ---------- 3. 迁移 / 降级 ---------- */

section('v3 → v4 迁移与反向降级');

const v3 = {
  format: 'wwaxis',
  version: 3,
  name: 'v3 轴',
  team: TEAM,
  startupSteps: [],
  loopSteps: [skill('yinlin', 'resonance')]
};
const migrated = AxisV4.migrate(v3);
eq('迁移后版本 4', migrated.axis.version, 4);
eq('迁移补 variables', migrated.axis.variables, {});
eq('迁移补 conditions', migrated.axis.conditions, []);
eq('迁移补 loopCount', migrated.axis.loopCount, 0);
check('迁移带提示', migrated.warnings.length === 1);

const v4 = {
  format: 'wwaxis',
  version: 4,
  name: 'v4 轴',
  team: TEAM,
  variables: { ready: true },
  conditions: [{ name: 'ready', var: 'ready', op: 'truthy' }],
  loopCount: 2,
  startupSteps: [skill('yinlin', 'normal', { anchor: 'open' })],
  loopSteps: [skill('changli', 'echo', { condition: 'ready', setVar: { name: 'ready', value: false } })]
};
const down = AxisV4.downgrade(v4);
eq('降级版本 3', down.axis.version, 3);
check('降级移除 variables', down.axis.variables === undefined);
check('降级移除 conditions', down.axis.conditions === undefined);
check('降级移除 loopCount', down.axis.loopCount === undefined);
check('降级移除步骤条件', down.axis.loopSteps[0].condition === undefined);
check('降级移除锚点', down.axis.startupSteps[0].anchor === undefined);
check('降级移除 setVar', down.axis.loopSteps[0].setVar === undefined);
check('降级给出丢字段警告', down.warnings.length >= 3, down.warnings.join(' | '));

/* ---------- 4. action + params ---------- */

section('StepModel action + params');

eq('params 扁平化覆盖顶层',
  StepModel.flatten({ type: 'skill', action: 'heavy', duration: 1, params: { duration: 2 } }).duration, 2);
const expanded = StepModel.expand(skill('yinlin', 'resonance', { duration: 1.5, hint: '等 CD' }));
eq('expand 输出 action', expanded.action, 'resonance');
eq('expand 输出 params.duration', expanded.params.duration, 1.5);
eq('expand 输出 params.hint', expanded.params.hint, '等 CD');
check('expand 移除扁平字段', expanded.duration === undefined);
eq('params 往返等价',
  StepModel.flatten(StepModel.expand(skill('yinlin', 'echo', { duration: 0.4 }))).duration, 0.4);
eq('params 未知字段被拒',
  StepModel.validateParams({ params: { duration: 1, magic: true } }), 'params 含不支持的字段: magic');
eq('params 非对象被拒', StepModel.validateParams({ params: 3 }), 'params 必须是对象');
eq('无 params 通过', StepModel.validateParams({}), null);

/* ---------- 5. AxisFile v4 读写 ---------- */

section('AxisFile v4 读写');

const file = {
  format: 'wwaxis',
  version: 4,
  name: '条件轴',
  team: TEAM,
  variables: { ready: false, stacks: 0 },
  conditions: [{ name: 'ready', var: 'ready', op: 'truthy' }],
  loopCount: 3,
  startupSteps: [{ type: 'skill', charId: 'yinlin', action: 'normal', anchor: 'open' }],
  loopSteps: [
    { type: 'skill', charId: 'changli', action: 'echo', condition: 'ready',
      setVar: { name: 'stacks', value: 1 } },
    { type: 'skill', charId: 'jiyan', action: 'resonance', params: { duration: 2.2, hint: '蓄力' } }
  ]
};
const parsed = AxisFile.parse(JSON.stringify(file));
check('v4 文件可解析', parsed.ok === true, JSON.stringify(parsed.errors || parsed));
eq('解析后变量保留', parsed.axis.variables, { ready: false, stacks: 0 });
eq('解析后条件保留', parsed.axis.conditions.length, 1);
eq('解析后 loopCount 保留', parsed.axis.loopCount, 3);
eq('解析后锚点保留', parsed.axis.startupSteps[0].anchor, 'open');
eq('解析后步骤条件保留', parsed.axis.loopSteps[0].condition, 'ready');
eq('解析后 setVar 保留', parsed.axis.loopSteps[0].setVar, { name: 'stacks', value: 1 });
eq('params 写法展开 duration', parsed.axis.loopSteps[1].duration, 2.2);
eq('params 写法展开 hint', parsed.axis.loopSteps[1].hint, '蓄力');
eq('v4 不标记 migrated', parsed.migrated, false);

const badRef = AxisFile.validate({
  ...file,
  loopSteps: [skill('yinlin', 'echo', { condition: 'missingCond' })]
});
check('引用不存在的条件被拒', !badRef.ok && badRef.errors.some(e => e.includes('不存在的条件')));

const badLoop = AxisFile.validate({ ...file, loopCount: 100 });
check('loopCount 超限被拒', !badLoop.ok && badLoop.errors.some(e => e.includes('loopCount')));

const badAnchor = AxisFile.validate({
  ...file,
  startupSteps: [skill('yinlin', 'normal', { anchor: 'x'.repeat(40) })]
});
check('锚点过长被拒', !badAnchor.ok && badAnchor.errors.some(e => e.includes('anchor')));

const badParams = AxisFile.validate({
  ...file,
  loopSteps: [skill('yinlin', 'normal', { params: { magic: 1 } })]
});
check('params 未知字段被拒', !badParams.ok && badParams.errors.some(e => e.includes('params')));

/* ---------- 6. 运行时: 条件 / setVar / loopCount / 锚点 ---------- */

async function testRuntimeV4() {
  section('运行时 v4 行为');

  const rt = new AxisRuntime({ countdownMs: 0, mode: MODES.TIMED });
  const progresses = [];
  rt.on('progress', p => progresses.push(p));

  rt.load({
    name: '条件跳过',
    team: TEAM,
    loop: false,
    variables: { ready: false },
    conditions: [{ name: 'ready', var: 'ready', op: 'truthy' }],
    loopSteps: [
      skill('yinlin', 'resonance', { duration: 0.05, condition: 'ready' }),
      skill('changli', 'echo', { duration: 0.05, setVar: { name: 'ready', value: true } }),
      skill('jiyan', 'resonance', { duration: 0.05, condition: 'ready' })
    ]
  });
  rt.start();
  await sleep(320);
  check('条件不满足步骤被跳过', progresses.some(p => p.skipped === true));
  eq('setVar 写入变量', rt.variables.ready, true);
  check('后续条件满足后继续', progresses.some(p => p.index === 2 || p.from === 2));

  // loopCount: 打满 1 轮后结束
  const loopRt = new AxisRuntime({ countdownMs: 0, mode: MODES.TIMED });
  loopRt.load({
    name: '定轮循环',
    team: TEAM,
    loop: true,
    loopCount: 1,
    loopSteps: [skill('yinlin', 'normal', { duration: 0.05 })]
  });
  loopRt.start();
  await sleep(260);
  eq('loopCount=1 打满一轮后结束', loopRt.state, STATES.FINISHED);
  eq('loopDone 记录轮数', loopRt.loopDone, 1);

  // 无限循环: loopCount=0 仍回到第 1 步
  const infinite = new AxisRuntime({ countdownMs: 0, mode: MODES.TIMED });
  infinite.load({
    name: '无限循环',
    team: TEAM,
    loop: true,
    loopCount: 0,
    loopSteps: [skill('yinlin', 'normal', { duration: 0.05 })]
  });
  infinite.start();
  await sleep(420);
  eq('loopCount=0 保持运行', infinite.state, STATES.RUNNING);
  check('loopDone 递增', infinite.loopDone >= 2, 'loopDone=' + infinite.loopDone);
  infinite.stop();

  // 锚点跳转
  const jumpRt = new AxisRuntime({ countdownMs: 0, mode: MODES.TIMED });
  jumpRt.load({
    name: '锚点轴',
    team: TEAM,
    startupSteps: [skill('yinlin', 'normal', { anchor: 'open' })],
    loopSteps: [skill('changli', 'echo', { anchor: 'burst' }), skill('jiyan', 'ultimate')]
  });
  check('未知锚点返回 false', jumpRt.jumpToAnchor('nope') === false);
  check('跳转到循环轴锚点', jumpRt.jumpToAnchor('burst') === true);
  eq('跳转后阶段 loop', jumpRt.phase, 'loop');
  eq('跳转后索引 0', jumpRt.index, 0);
  check('跳转到启动轴锚点', jumpRt.jumpToAnchor('open') === true);
  eq('跳转后阶段 startup', jumpRt.phase, 'startup');

  // 变量命中条件（setVariable 写入后继续执行）
  const varRt = new AxisRuntime({ countdownMs: 0, mode: MODES.TIMED });
  varRt.load({
    name: '变量轴',
    team: TEAM,
    loop: false,
    variables: { ready: false },
    loopSteps: [
      skill('yinlin', 'normal', { duration: 0.05, setVar: { name: 'ready', value: true } }),
      skill('changli', 'normal', { duration: 0.05, condition: { var: 'ready', op: 'truthy' } })
    ]
  });
  varRt.start();
  await sleep(260);
  eq('setVariable 后变量为真', varRt.variables.ready, true);
  check('条件满足的第二步已执行', varRt.index >= 1, 'index=' + varRt.index);
}

/* ---------- 汇总 ---------- */

testRuntimeV4().then(() => {
  console.log('\n' + '-'.repeat(56));
  console.log(`v4 单测: ${pass + fail} 项 · 通过 ${pass} · 失败 ${fail}`);
  console.log('-'.repeat(56));
  process.exit(fail ? 1 : 0);
});
