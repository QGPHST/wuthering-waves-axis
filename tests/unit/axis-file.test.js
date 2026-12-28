#!/usr/bin/env node
/* ============================================================
 * 纯逻辑单测 · js/axis-file.js
 *
 * 覆盖: 默认键位 / 步骤补全 / 双段结构（启动轴+循环轴）/
 *       校验拒绝 / v1·v2 迁移 / 键帽文案 / 文件名
 * 运行: node tests/unit/axis-file.test.js
 * 依赖: 仅 Node，不需要 Electron
 * ============================================================ */

'use strict';

const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.resolve(__dirname, '..', '..');
const SOURCE = fs.readFileSync(path.join(ROOT, 'js', 'axis-file.js'), 'utf8');
const V4_SOURCE = fs.readFileSync(path.join(ROOT, 'js', 'axis-v4.js'), 'utf8');
const STEP_MODEL_SOURCE = fs.readFileSync(path.join(ROOT, 'js', 'step-model.js'), 'utf8');
const CONSTANTS_SOURCE = fs.readFileSync(path.join(ROOT, 'data', 'constants.js'), 'utf8');

/* ---------- 迷你断言 ---------- */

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
  const same = Object.is(actual, expected) ||
    JSON.stringify(actual) === JSON.stringify(expected);
  check(name, same, '期望 ' + JSON.stringify(expected) + '，实际 ' + JSON.stringify(actual));
}

function section(title) {
  console.log('\n' + title);
}

/* ---------- 载入被测模块（浏览器 IIFE → vm 沙箱） ---------- */

const TEAM = ['yinlin', 'changli', 'jiyan'];

const sandbox = {
  console,
  Blob,
  getChar(id) {
    return TEAM.includes(id) ? { id, name: id.toUpperCase() } : null;
  }
};

vm.createContext(sandbox);
vm.runInContext(CONSTANTS_SOURCE, sandbox, { filename: 'data/constants.js' });
vm.runInContext(STEP_MODEL_SOURCE + '\n;globalThis.__StepModel = StepModel;', sandbox, {
  filename: 'js/step-model.js'
});
vm.runInContext(V4_SOURCE + '\n;globalThis.__AxisV4 = AxisV4;', sandbox, {
  filename: 'js/axis-v4.js'
});
vm.runInContext(SOURCE + '\n;globalThis.__AxisFile = AxisFile;', sandbox, {
  filename: 'js/axis-file.js'
});

const A = sandbox.__AxisFile;

if (!A) {
  console.error('无法载入 AxisFile');
  process.exit(1);
}

const validStep = () => ({ type: 'skill', charId: 'yinlin', action: 'resonance' });
const validFile = () => ({
  format: 'wwaxis',
  version: 3,
  name: '测试轴',
  team: ['yinlin', 'changli'],
  startupSteps: [],
  loopSteps: [validStep()]
});

/* ---------- 1. 默认键位 ---------- */

section('默认键位 defaultInput');

eq('普攻 → Mouse0', A.defaultInput({ type: 'skill', action: 'normal' }, TEAM), 'Mouse0');
eq('重击 → Mouse0', A.defaultInput({ type: 'skill', action: 'heavy' }, TEAM), 'Mouse0');
eq('共鸣技能 → KeyE', A.defaultInput({ type: 'skill', action: 'resonance' }, TEAM), 'KeyE');
eq('声骸技能 → KeyQ', A.defaultInput({ type: 'skill', action: 'echo' }, TEAM), 'KeyQ');
eq('共鸣解放 → KeyR', A.defaultInput({ type: 'skill', action: 'ultimate' }, TEAM), 'KeyR');
eq('闪避 → Shift + 右键', A.defaultInput({ type: 'skill', action: 'dodge' }, TEAM).join(','), 'ShiftLeft,Mouse2');
eq('跳跃 → 空格', A.defaultInput({ type: 'skill', action: 'jump' }, TEAM), 'Space');
eq('协奏技能 → 无独立按键', A.defaultInput({ type: 'skill', action: 'assist' }, TEAM), '');
eq('未知技能动作 → Mouse0 兜底', A.defaultInput({ type: 'skill', action: 'weird' }, TEAM), 'Mouse0');
eq('切到队伍第 2 位 → Digit2', A.defaultInput({ type: 'switch', to: 'changli' }, TEAM), 'Digit2');
eq('切到队外角色 → 空', A.defaultInput({ type: 'switch', to: 'nobody' }, TEAM), '');
eq('注释步 → F10', A.defaultInput({ type: 'note', text: 'x' }, TEAM), 'F10');
eq('空步骤 → 空', A.defaultInput(null, TEAM), '');

/* ---------- 2. create 归一化 ---------- */

section('create 归一化');

const created = A.create({
  name: '  我的轴  ',
  team: ['yinlin', 123, 'changli', 'jiyan', 'extra'],
  startupSteps: [
    { type: 'skill', charId: 'yinlin', action: 'resonance' },
    { type: 'switch', to: 'changli' }
  ],
  loopSteps: [
    { type: 'skill', charId: 'changli', action: 'ultimate' }
  ],
  settings: { pointerRatio: 0.9, scale: 0.1 },
  created: 1700000000000
});

eq('format 固定 wwaxis', created.format, 'wwaxis');
eq('version 固定 4', created.version, 4);
eq('name 去空格', created.name, '我的轴');
eq('team 过滤非字符串', created.team, ['yinlin', 'changli', 'jiyan']);
eq('启动轴步骤数', created.startupSteps.length, 2);
eq('循环轴步骤数', created.loopSteps.length, 1);
eq('启动轴补齐键位', created.startupSteps[0].input, 'KeyE');
eq('循环轴补齐键位', created.loopSteps[0].input, 'KeyR');
eq('pointerRatio 上限钳制 0.4', created.settings.pointerRatio, 0.4);
eq('scale 下限钳制 0.8', created.settings.scale, 0.8);
eq('created 透传', created.created, 1700000000000);
eq('默认 loop = true', A.create({}).loop, true);
eq('loop:false 保留', A.create({ loop: false }).loop, false);
eq('缺省名 → 未命名轴', A.create({}).name, '未命名轴');
eq('名字截断 60 字', A.create({ name: 'x'.repeat(80) }).name.length, 60);
eq('缺省 settings 回默认',
  A.create({}).settings,
  { pointerRatio: 0.3, scale: 1, timeoutSec: null, ignoreMismatch: null, advanceOnMismatch: null });
eq('缺省双段为空', [
  A.create({}).startupSteps.length,
  A.create({}).loopSteps.length
], [0, 0]);

const legacy = A.create({
  name: '旧单段轴',
  team: ['yinlin', 'changli'],
  steps: [validStep()]
});
eq('旧 steps 迁入循环轴', legacy.loopSteps.length, 1);
eq('旧 steps 不产生启动轴', legacy.startupSteps.length, 0);
eq('splitSegments 旧 steps 视为循环',
  A.splitSegments({ steps: [validStep()] }).loop.length, 1);

const playSettings = A.create({
  team: ['yinlin', 'changli'],
  startupSteps: [validStep()],
  loopSteps: [validStep()],
  settings: { timeoutSec: 7, ignoreMismatch: true }
});
eq('轴级超时透传', playSettings.settings.timeoutSec, 7);
eq('轴级宽松透传', playSettings.settings.ignoreMismatch, true);
eq('轴级超时上限 60', A.create({ settings: { timeoutSec: 99 } }).settings.timeoutSec, 60);
eq('轴级超时非数字 → null', A.create({ settings: { timeoutSec: '5' } }).settings.timeoutSec, null);
eq('轴级宽松非布尔 → null', A.create({ settings: { ignoreMismatch: 'yes' } }).settings.ignoreMismatch, null);
eq('轴级忽略并继续透传',
  A.create({ settings: { ignoreMismatch: true, advanceOnMismatch: true } }).settings.advanceOnMismatch, true);
eq('轴级忽略并继续非布尔 → null',
  A.create({ settings: { advanceOnMismatch: 'yes' } }).settings.advanceOnMismatch, null);

const withAuthor = A.create({ author: '  阿伟  ' });
eq('作者去空格', withAuthor.author, '阿伟');
eq('opts.author 优先', A.create({ author: 'a' }, { author: 'b' }).author, 'b');

/* ---------- 3. 步骤补全 ---------- */

section('步骤补全 normalizeStep');

const skill = A.normalizeStep({ type: 'skill', charId: 'yinlin', action: 'weird' }, TEAM);
eq('未知动作 → normal', skill.action, 'normal');
eq('未知动作按普攻默认耗时 0.2', skill.duration, 0.2);
eq('未知动作键位按 normal → Mouse0', skill.input, 'Mouse0');

const echo = A.normalizeStep({ type: 'skill', charId: 'yinlin', action: 'echo' }, TEAM);
eq('声骸技能动作保留', echo.action, 'echo');
eq('声骸默认耗时 0.1', echo.duration, 0.1);
eq('声骸默认键位 KeyQ', echo.input, 'KeyQ');
eq('普攻默认耗时 0.2',
  A.normalizeStep({ type: 'skill', charId: 'yinlin', action: 'normal' }, TEAM).duration, 0.2);
eq('重击默认耗时 0.3',
  A.normalizeStep({ type: 'skill', charId: 'yinlin', action: 'heavy' }, TEAM).duration, 0.3);

const dodge = A.normalizeStep({ type: 'skill', charId: 'yinlin', action: 'dodge' }, TEAM);
eq('闪避动作保留', dodge.action, 'dodge');
eq('闪避默认耗时 0.3', dodge.duration, 0.3);
eq('闪避默认 Shift + 鼠标右键', (dodge.inputs || []).join(','), 'ShiftLeft,Mouse2');
eq('闪避键帽文案', A.formatInputLabel(dodge.inputs), 'Shift / RMB');

const jump = A.normalizeStep({ type: 'skill', charId: 'yinlin', action: 'jump' }, TEAM);
eq('跳跃动作保留', jump.action, 'jump');
eq('跳跃默认耗时 0.3', jump.duration, 0.3);
eq('跳跃默认空格', jump.input, 'Space');
eq('跳跃键帽文案', A.formatInputLabel(jump.input), '空格');
eq('duration 负数 → 0', A.normalizeStep({ ...validStep(), duration: -5 }, TEAM).duration, 0);
eq('duration 超限 → 60', A.normalizeStep({ ...validStep(), duration: 999 }, TEAM).duration, 60);
eq('note 文本截断 200', A.normalizeStep({ type: 'note', text: 'y'.repeat(300) }, TEAM).text.length, 200);
eq('note 默认 manual', A.normalizeStep({ type: 'note', text: 'x' }, TEAM).advance, 'manual');
eq('note advance=auto 保留', A.normalizeStep({ type: 'note', text: 'x', advance: 'auto' }, TEAM).advance, 'auto');

const conditioned = A.normalizeStep({ ...validStep(), holdMs: 450, hint: '需先叠层' }, TEAM);
eq('重击 holdMs 保留', conditioned.holdMs, 450);
eq('步骤 hint 保留', conditioned.hint, '需先叠层');
eq('holdMs 上限钳制 2000',
  A.normalizeStep({ ...validStep(), holdMs: 5000 }, TEAM).holdMs, 2000);
eq('hint 截断 60',
  A.normalizeStep({ ...validStep(), hint: 'h'.repeat(80) }, TEAM).hint.length, 60);

const multi = A.normalizeStep({
  ...validStep(),
  inputs: ['KeyE', 'Bogus', 'KeyQ', 'KeyR', 'Digit9', 'KeyF']
}, TEAM);
eq('inputs 过滤非法并截断 3 个', multi.inputs, ['KeyE', 'KeyQ', 'KeyR']);
eq('保留合法 input', A.normalizeStep({ ...validStep(), input: 'KeyQ' }, TEAM).input, 'KeyQ');
eq('非法 input 回退默认', A.normalizeStep({ ...validStep(), input: 'Mouse9' }, TEAM).input, 'KeyE');

// 旧版默认键位迁移: 共鸣解放 Q → R（Q 让位给声骸技能）
const legacyUlt = A.normalizeStep({ type: 'skill', charId: 'yinlin', action: 'ultimate', input: 'KeyQ' }, TEAM, true);
eq('旧版解放键 Q 迁移为 R', legacyUlt.input, 'KeyR');
const legacyUltMulti = A.normalizeStep({
  type: 'skill', charId: 'yinlin', action: 'ultimate', inputs: ['KeyQ', 'KeyF']
}, TEAM, true);
eq('旧版解放容错键剔除 Q', legacyUltMulti.inputs, ['KeyF']);
eq('解放自定义键保留', A.normalizeStep({
  type: 'skill', charId: 'yinlin', action: 'ultimate', input: 'KeyT'
}, TEAM).input, 'KeyT');

section('同按键多图标 variant 归一');
const zaniNormal = A.normalizeStep({
  type: 'skill', charId: 'zani', action: 'normal', variant: 'enhanced-normal1'
}, TEAM);
eq('专属招式 variant 保留', zaniNormal.variant, 'enhanced-normal1');
eq('强化普攻 沿用普攻基础动作', zaniNormal.action, 'normal');
eq('强化普攻 沿用普攻默认键位 LMB', zaniNormal.input, 'Mouse0');
eq('重斩·终夜 归入普攻', A.normalizeStep({
  type: 'skill', charId: 'zani', action: 'normal', variant: 'heavy-finale'
}, TEAM).action, 'normal');
const zaniUlt2 = A.normalizeStep({
  type: 'skill', charId: 'zani', action: 'normal', variant: 'ultimate2'
}, TEAM);
eq('错填 action 时按招式登记的基础动作归一', zaniUlt2.action, 'ultimate');
eq('共鸣解放二段键位同步为 R', zaniUlt2.input, 'KeyR');
const zaniRes = A.normalizeStep({
  type: 'skill', charId: 'zani', action: 'resonance', variant: 'enhanced-resonance'
}, TEAM);
eq('强化共鸣技能 保留共鸣技能键位 E', zaniRes.input, 'KeyE');
const unknownVariant = A.normalizeStep({
  type: 'skill', charId: 'yinlin', action: 'normal', variant: 'enhanced-normal1'
}, TEAM);
eq('非本角色专属招式 variant 被丢弃', unknownVariant.variant === undefined, true);
for (const [charId, variant] of [['zani', 'enhanced-normal2'], ['yangyang-xuanling', 'normal2']]) {
  const migrated = A.normalizeStep({ type: 'skill', charId, action: 'normal',
    params: { variant, input: 'KeyT', duration: 0.35 } }, [charId]);
  eq(charId + ' 旧形态映射保留自定义键位和耗时',
    [migrated.variant, migrated.input, migrated.duration], ['enhanced-normal1', 'KeyT', 0.35]);
}
const legacyBrant = { type: 'skill', charId: 'brant', action: 'heavy', variant: 'enhanced-heavy' };
for (const keys of [{}, { input: 'Mouse0' }, { inputs: ['Mouse0'] }]) {
  const step = A.normalizeStep({ ...legacyBrant, ...keys }, ['brant']);
  eq('旧布兰特强化重击迁移为强化共鸣技能 E',
    [step.action, step.variant, step.input], ['resonance', 'enhanced-resonance', 'KeyE']);
}
eq('旧布兰特强化招式保留自定义输入',
  A.normalizeStep({ ...legacyBrant, input: 'KeyF' }, ['brant']).input, 'KeyF');
const brantAxis = A.create({ team: ['brant'], loopSteps: [{ ...legacyBrant, input: 'Mouse0' }] });
const brantRoundTrip = A.parse(A.serialize(brantAxis), { allowMissing: true });
check('布兰特旧招式导入导出后规范化键位稳定', brantRoundTrip.ok &&
  brantRoundTrip.axis.loopSteps[0].action === 'resonance' &&
  brantRoundTrip.axis.loopSteps[0].variant === 'enhanced-resonance' &&
  brantRoundTrip.axis.loopSteps[0].input === 'KeyE');

const dualNormal = A.normalizeStep({
  type: 'skill', charId: 'rover-aero', action: 'normal', variant: 'resonance2'
}, TEAM);
eq('双键兼容形态保留普攻动作', dualNormal.action, 'normal');
eq('双键兼容形态沿用普攻默认键位 LMB', dualNormal.input, 'Mouse0');
const dualRes = A.normalizeStep({
  type: 'skill', charId: 'rover-aero', action: 'resonance', variant: 'resonance2'
}, TEAM);
eq('双键兼容形态保留共鸣技能动作', dualRes.action, 'resonance');
eq('双键兼容形态沿用共鸣技能默认键位 E', dualRes.input, 'KeyE');
const dualWrong = A.normalizeStep({
  type: 'skill', charId: 'rover-aero', action: 'ultimate', variant: 'resonance2'
}, TEAM);
eq('双键兼容形态不兼容的动作仍按登记默认动作归一', dualWrong.action, 'normal');

/* ---------- 4. 校验 ---------- */

section('validate 拒绝非法文件');

const failsWith = (name, mutate, keyword) => {
  const raw = validFile();
  mutate(raw);
  const r = A.validate(raw);
  check(name, !r.ok && r.errors.some(e => e.includes(keyword)),
    r.ok ? '被误判为合法' : r.errors.join(' | '));
};

failsWith('format 不对', raw => { raw.format = 'other'; }, 'format');
failsWith('version 99 不支持', raw => { raw.version = 99; }, 'version');
failsWith('team 为空', raw => { raw.team = []; }, 'team');
failsWith('team 重复角色', raw => { raw.team = ['yinlin', 'yinlin']; }, '重复');
failsWith('team 未知角色', raw => { raw.team = ['nobody']; }, '未知角色');
failsWith('两段都为空', raw => {
  raw.startupSteps = [];
  raw.loopSteps = [];
}, '至少给其中一段添加 1 步');
failsWith('缺 startupSteps 字段', raw => {
  delete raw.startupSteps;
  raw.loopSteps = [];
}, '启动轴缺失');
failsWith('缺 loopSteps 字段', raw => {
  raw.startupSteps = [];
  delete raw.loopSteps;
}, '循环轴缺失');
failsWith('loopSteps 不是数组', raw => { raw.loopSteps = 'x'; }, '必须是数组');
failsWith('loopSteps 超过 200', raw => {
  raw.loopSteps = Array.from({ length: 201 }, () => validStep());
}, '200');
failsWith('startupSteps 超过 200', raw => {
  raw.startupSteps = Array.from({ length: 201 }, () => validStep());
}, '200');
failsWith('步骤 type 非法', raw => { raw.loopSteps = [{ type: 'dance' }]; }, 'type 非法');
failsWith('技能角色不存在', raw => { raw.loopSteps = [{ type: 'skill', charId: 'nobody', action: 'normal' }]; }, '角色不存在');
failsWith('技能 action 非法', raw => { raw.loopSteps = [{ type: 'skill', charId: 'yinlin', action: 'fart' }]; }, 'action 非法');
failsWith('切人目标不在队伍', raw => {
  raw.team = ['yinlin'];
  raw.loopSteps = [{ type: 'switch', to: 'changli' }];
}, '不在队伍');
failsWith('启动轴切人目标不在队伍', raw => {
  raw.team = ['yinlin'];
  raw.startupSteps = [{ type: 'switch', to: 'changli' }];
  raw.loopSteps = [];
}, '不在队伍');
failsWith('note 文本不是字符串', raw => { raw.loopSteps = [{ type: 'note', text: 42 }]; }, 'text');
failsWith('非法键名 Mouse9', raw => { raw.loopSteps = [{ ...validStep(), input: 'Mouse9' }]; }, '白名单');
failsWith('variant 非法字符', raw => { raw.loopSteps = [{ ...validStep(), variant: 'Bad Key!' }]; }, 'variant');
failsWith('inputs 超过 3 个', raw => {
  raw.loopSteps = [{ ...validStep(), inputs: ['KeyE', 'KeyQ', 'KeyR', 'KeyF'] }];
}, 'inputs');
failsWith('duration 超 60', raw => { raw.loopSteps = [{ ...validStep(), duration: 61 }]; }, 'duration');
failsWith('holdMs 超 2000', raw => { raw.loopSteps = [{ ...validStep(), holdMs: 2001 }]; }, 'holdMs');
failsWith('hint 超 60 字', raw => { raw.loopSteps = [{ ...validStep(), hint: 'h'.repeat(61) }]; }, 'hint');
failsWith('settings.timeoutSec 超 60', raw => { raw.settings = { timeoutSec: 61 }; }, 'timeoutSec');
failsWith('settings.ignoreMismatch 非布尔',
  raw => { raw.settings = { ignoreMismatch: 'yes' }; }, 'ignoreMismatch');
failsWith('settings.advanceOnMismatch 非布尔',
  raw => { raw.settings = { advanceOnMismatch: 'yes' }; }, 'advanceOnMismatch');
failsWith('loop 非布尔', raw => { raw.loop = 'yes'; }, 'loop');

const okFile = A.validate(validFile());
const missingPack = {
  ...validFile(), version: 4, team: ['yinlin', 'my-pack', 'changli'],
  startupSteps: [{ type: 'switch', to: 'my-pack' }],
  loopSteps: [{ type: 'skill', charId: 'my-pack', action: 'ultimate', inputs: ['KeyQ', 'KeyF'] }]
};
const editor = { allowMissing: true };
const recovered = A.parse(JSON.stringify(missingPack), editor);
eq('缺包报告按 ID 去重', recovered.missing, ['my-pack']);
eq('缺包不压缩槽位，切人默认键仍为 2', recovered.axis.startupSteps[0].input, 'Digit2');
eq('v4 解放容错键保留自定义 Q', recovered.axis.loopSteps[0].inputs, ['KeyQ', 'KeyF']);
eq('旧版文件仍迁移解放默认 Q', A.parse(JSON.stringify({ ...missingPack, version: 3 }), editor).axis.loopSteps[0].inputs, ['KeyF']);
check('严格读取时仍拒绝缺包文件', !A.parse(JSON.stringify(missingPack)).ok);
check('迁移前拒绝未知文件版本，不降级重写', !A.parse(JSON.stringify({ ...validFile(), version: 5 }), editor).ok);
for (const [name, change] of [
  ['非法 ID', a => { a.team[1] = 'invalid id'; }],
  ['重复队员', a => { a.team[0] = 'my-pack'; }],
  ['队外切人', a => { a.startupSteps[0].to = 'other-pack'; }],
  ['非法动作', a => { a.loopSteps[0].action = 'bad'; }],
  ['非法键位', a => { a.loopSteps[0].inputs = ['bad']; }],
  ['超长段', a => { a.loopSteps = Array(201).fill(a.loopSteps[0]); }]
]) {
  const candidate = JSON.parse(JSON.stringify(missingPack));
  change(candidate);
  check('缺包不能绕过校验 · ' + name, !A.validate(candidate, editor).ok);
}
check('合法文件通过', okFile.ok === true, JSON.stringify(okFile.errors || okFile));
eq('合法文件被归一化（补 input）', okFile.axis && okFile.axis.loopSteps[0].input, 'KeyE');

const onlyStartup = A.validate({
  format: 'wwaxis',
  version: 3,
  name: '只有启动轴',
  team: ['yinlin'],
  startupSteps: [validStep()],
  loopSteps: []
});
check('允许只有启动轴（打一遍后结束）', onlyStartup.ok === true,
  JSON.stringify(onlyStartup.errors || onlyStartup));

/* ---------- 5. parse 文本入口 ---------- */

section('parse 文本入口');

check('空文本被拒', A.parse('').ok === false);
check('非 JSON 被拒', A.parse('not json').ok === false);
check('超过 512KB 被拒', A.parse('x'.repeat(600 * 1024)).errors.some(e => e.includes('512KB')));
check('非对象 JSON 被拒', A.parse('[]').ok === false);

const v1 = A.parse(JSON.stringify({
  format: 'wwaxis',
  version: 1,
  name: '旧轴',
  team: ['yinlin', 'changli'],
  steps: [
    { type: 'skill', charId: 'yinlin', action: 'resonance' },
    { type: 'switch', to: 'changli' }
  ]
}));

check('v1 文件可导入', v1.ok === true, JSON.stringify(v1.errors || v1));
eq('v1 标记 migrated', v1.migrated, true);
eq('v1 升级到 version 4', v1.axis && v1.axis.version, 4);
eq('v1 steps 迁入循环轴', v1.axis && v1.axis.loopSteps.length, 2);
eq('v1 启动轴为空', v1.axis && v1.axis.startupSteps.length, 0);
eq('v1 补共鸣键位 KeyE', v1.axis && v1.axis.loopSteps[0].input, 'KeyE');
eq('v1 补切人键位 Digit2', v1.axis && v1.axis.loopSteps[1].input, 'Digit2');
eq('v1 补默认耗时 1.6', v1.axis && v1.axis.loopSteps[0].duration, 1.6);

const v2 = A.parse(JSON.stringify({
  format: 'wwaxis',
  version: 2,
  name: 'v2 轴',
  team: ['yinlin', 'changli'],
  steps: [validStep()]
}));
check('v2 文件可导入', v2.ok === true, JSON.stringify(v2.errors || v2));
eq('v2 标记 migrated', v2.migrated, true);
eq('v2 steps 迁入循环轴', v2.axis && v2.axis.loopSteps.length, 1);

const v3 = A.parse(JSON.stringify(validFile()));
eq('v3 升级到 v4 标记 migrated', v3.migrated, true);
eq('v3 升级后带 variables', v3.axis && typeof v3.axis.variables, 'object');
eq('v3 升级后带 loopCount', v3.axis && v3.axis.loopCount, 0);

/* ---------- 6. 键帽文案 ---------- */

section('键帽文案');

eq('Mouse0 → LMB', A.formatInputLabel('Mouse0'), 'LMB');
eq('KeyE → E', A.formatInputLabel('KeyE'), 'E');
eq('Digit1 → 1', A.formatInputLabel('Digit1'), '1');
eq('Ctrl+KeyE → Ctrl+E', A.formatInputLabel('Ctrl+KeyE'), 'Ctrl+E');
eq('Numpad3 → Num3', A.formatInputLabel('Numpad3'), 'Num3');
eq('数组 → 斜杠分隔', A.formatInputLabel(['KeyQ', 'KeyE']), 'Q / E');
eq('空 → 空串', A.formatInputLabel(''), '');

check('isInput 合法', A.isInput('Ctrl+KeyE') && A.isInput('Mouse2') && A.isInput('F10'));
check('isInput 拒绝小写/越界', !A.isInput('keye') && !A.isInput('Mouse9'));

/* ---------- 7. 文件名与序列化 ---------- */

section('文件名与序列化');

eq('非法字符替换', A.suggestFileName('a/b:c*d?e"f<g>h|i'), 'a_b_c_d_e_f_g_h_i.wwaxis');
eq('空名兜底', A.suggestFileName(''), '未命名轴.wwaxis');
eq('后缀固定 .wwaxis', A.suggestFileName('轴.v2').endsWith('.wwaxis'), true);

const roundTrip = A.parse(A.serialize(created));
check('序列化后再解析等价', roundTrip.ok === true, JSON.stringify(roundTrip.errors || roundTrip));
eq('往返后启动轴一致', roundTrip.axis && roundTrip.axis.startupSteps, created.startupSteps);
eq('往返后循环轴一致', roundTrip.axis && roundTrip.axis.loopSteps, created.loopSteps);

const roundTripPlay = A.parse(A.serialize(playSettings));
check('带轴级设置的往返可解析', roundTripPlay.ok === true,
  JSON.stringify(roundTripPlay.errors || roundTripPlay));
eq('往返后轴级设置一致', roundTripPlay.axis && roundTripPlay.axis.settings, playSettings.settings);

/* ---------- 汇总 ---------- */

console.log('\n' + '-'.repeat(56));
console.log('单测总计: ' + (pass + fail) + ' 项 · 通过 ' + pass + ' · 失败 ' + fail);
if (fail) {
  console.log('失败项:');
  failures.forEach(name => console.log('  - ' + name));
  console.log('-'.repeat(56));
  process.exitCode = 1;
} else {
  console.log('全部通过');
  console.log('-'.repeat(56));
}
