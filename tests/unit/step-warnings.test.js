/* ============================================================
 * 纯逻辑单测 · E2 步骤级警告（js/step-warnings.js + 冷却数据来源）
 *
 * 覆盖: 全局索引 → 段 / 段内索引映射、偏谐互斥与同奏提示（第 2 次切入未放共鸣解放、每角色一次）、
 *       可信共鸣解放冷却冲突（跨切人 / 跨段 / 刚好完成 / 不同角色）、
 *       未知与回退冷却不报秒数、缺包与无效目标区分、
 *       数据恢复 / 队伍变化 / 插入步骤后的重新判断
 * 运行: node tests/unit/step-warnings.test.js
 * ============================================================ */

'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const ROOT = path.resolve(__dirname, '..', '..');
const sandbox = vm.createContext({});
for (const file of [
  'data/constants.js', 'data/mechanics.js', 'data/characters.js', 'data/character-kits.js',
  'data/character-index.js', 'js/axis-v4.js', 'js/step-model.js', 'js/axis-file.js',
  'js/simulator.js', 'js/step-warnings.js'
]) {
  vm.runInContext(fs.readFileSync(path.join(ROOT, file), 'utf8'), sandbox, { filename: file });
}
const { StepWarnings, getChar, registerCharacter } = vm.runInContext(
  '({ StepWarnings, getChar, registerCharacter })', sandbox);

const team = ['camellya', 'sanhua', 'shorekeeper'];
const skill = (charId, action, extra) => Object.assign({
  type: 'skill', charId, action: action || 'normal'
}, extra || {});
const swap = (to, extra) => Object.assign({ type: 'switch', to }, extra || {});
const note = text => ({ type: 'note', text });
const deepEqual = (actual, expected) => assert.deepEqual(structuredClone(actual), expected);
const cooldowns = list => (list.warnings || []).filter(w => w.type === 'cooldown');

let passed = 0;
function check(name, fn) {
  fn();
  passed += 1;
  console.log('  \u2713 ' + name);
}

function sample() {
  return {
    startup: ['normal', 'resonance', 'echo', 'ultimate'].map(a => skill('shorekeeper', a)),
    loop: [
      swap('shorekeeper'), skill('shorekeeper', 'resonance'), skill('shorekeeper', 'ultimate'),
      swap('sanhua'), skill('sanhua', 'resonance'), skill('sanhua', 'ultimate'),
      swap('camellya'), skill('camellya', 'resonance'), skill('camellya', 'echo'),
      skill('camellya', 'ultimate')
    ]
  };
}

check('refAt 按启动轴长度映射段与从 1 开始的段内步号，非法索引返回 null', () => {
  deepEqual(StepWarnings.refAt(0, 4), { global: 0, segment: 'startup', index: 0, label: '启动轴 第 1 步' });
  deepEqual(StepWarnings.refAt(3, 4), { global: 3, segment: 'startup', index: 3, label: '启动轴 第 4 步' });
  deepEqual(StepWarnings.refAt(4, 4), { global: 4, segment: 'loop', index: 0, label: '循环轴 第 1 步' });
  deepEqual(StepWarnings.refAt(0, 0), { global: 0, segment: 'loop', index: 0, label: '循环轴 第 1 步' });
  deepEqual(StepWarnings.refAt(4, 0), { global: 4, segment: 'loop', index: 4, label: '循环轴 第 5 步' });
  assert.equal(StepWarnings.refAt(-1, 4), null);
  assert.equal(StepWarnings.refAt(1.5, 4), null);
});

check('通用样例只保留守岸人共鸣解放冷却冲突，不再生成变奏警告', () => {
  const data = sample();
  const result = StepWarnings.analyze(data.startup, data.loop, team);
  assert.equal(result.warnings.length, 1);
  assert.equal(result.warnings.filter(w => w.type === 'variation').length, 0);
  const list = cooldowns(result);
  assert.equal(list.length, 1);
  const w = list[0];
  assert.equal(w.index, 2);
  assert.equal(w.charId, 'shorekeeper');
  assert.equal(w.action, 'ultimate');
  assert.equal(w.cooldown, 25);
  assert.ok(Math.abs(w.elapsed - 4.9) < 1e-9 && Math.abs(w.remaining - 20.1) < 1e-9);
  assert.ok(w.from.segment === 'startup' && w.from.index === 3);
  assert.equal(w.label, '循环轴 第 3 步');
  assert.ok(w.msg.includes('守岸人') && w.msg.includes('共鸣解放') && w.msg.includes('还需冷却 20.1 秒'));
  assert.ok(w.msg.includes('冷却 25 秒') && w.msg.includes('间隔 4.9 秒'));
  deepEqual(Object.keys(result.byStep).sort(), ['loop:2']);
  assert.equal(StepWarnings.warningsAt(result.warnings, 'loop', 2).length, 1);
  assert.equal(StepWarnings.warningsAt(result.warnings, 'loop', 3).length, 0);
  assert.equal(StepWarnings.warningsAt(result.warnings, 'startup', 0).length, 0);
});

check('不生成变奏警告；同奏提示在第 2 次及以后切入后、切人前未放共鸣解放时出现在切人步骤；每角色一次；偏谐互斥保留', () => {
  const switches = Array.from({ length: 8 }, (_, i) =>
    swap(i % 2 ? 'sanhua' : 'cartethyia'));
  const many = StepWarnings.analyze([], switches, ['cartethyia', 'sanhua']);
  assert.equal(many.warnings.filter(w => w.type === 'variation').length, 0);
  assert.equal(many.warnings.length, 0);

  const concertTeam = ['xin', 'jinhsi', 'camellya'];
  // 第 1 次切入后未放 R 就切出：不提示
  const first = StepWarnings.analyze([], [swap('xin'), skill('xin', 'normal'), swap('camellya')], concertTeam);
  assert.equal(first.warnings.filter(w => w.type === 'concert').length, 0);
  // 第 2 次切入后，在下一次切人前未放 R：在切出这一步提示
  const second = StepWarnings.analyze([], [
    swap('xin'), skill('xin', 'normal'), swap('camellya'),
    swap('xin'), skill('xin', 'normal'), swap('camellya')
  ], concertTeam);
  const concertWarn = second.warnings.find(w => w.type === 'concert');
  assert.ok(concertWarn);
  assert.equal(concertWarn.segment, 'loop');
  assert.equal(concertWarn.index, 5);
  assert.equal(concertWarn.label, '循环轴 第 6 步');
  assert.ok(concertWarn.msg.includes('切出 心') && concertWarn.msg.includes('未放共鸣解放(R)') && concertWarn.msg.includes('同奏'));
  assert.ok(!concertWarn.msg.includes('Q') && !/^第 \d+ 步/.test(concertWarn.msg));

  // 第 2 次切入期间放了共鸣解放(R)：不提示
  const withUlt = StepWarnings.analyze([], [
    swap('xin'), swap('camellya'), swap('xin'), skill('xin', 'ultimate'), swap('camellya')
  ], concertTeam);
  assert.equal(withUlt.warnings.filter(w => w.type === 'concert').length, 0);

  // 心·强化共鸣解放（enhanced-resonance，归入共鸣解放分支）也算释放共鸣解放
  const withEnhanced = StepWarnings.analyze([], [
    swap('xin'), swap('camellya'), swap('xin'), skill('xin', 'ultimate', { variant: 'enhanced-resonance' }), swap('camellya')
  ], concertTeam);
  assert.equal(withEnhanced.warnings.filter(w => w.type === 'concert').length, 0);

  // 去重：同一角色只提示一次
  const dedupe = StepWarnings.analyze([], [
    swap('xin'), swap('camellya'), swap('xin'), swap('camellya'), swap('xin'), swap('camellya')
  ], concertTeam);
  const deduped = dedupe.warnings.filter(w => w.type === 'concert');
  assert.equal(deduped.length, 1);
  assert.equal(deduped[0].index, 3);

  // 不同同奏持有者各自提示一次
  const twoHolders = StepWarnings.analyze([], [
    swap('xin'), swap('camellya'), swap('xin'), swap('camellya'),
    swap('jinhsi'), swap('camellya'), swap('jinhsi'), swap('camellya')
  ], concertTeam);
  const twoWarns = twoHolders.warnings.filter(w => w.type === 'concert');
  assert.equal(twoWarns.length, 2);
  assert.deepEqual(structuredClone(twoWarns.map(w => w.index)), [3, 7]);

  // 只漏一次不提示；最近连续两次切入的在场期间都没放 R 才在切出时提示
  const oneMiss = StepWarnings.analyze([], [
    swap('xin'), skill('xin', 'ultimate'), swap('camellya'),
    swap('xin'), skill('xin', 'normal'), swap('camellya'),
    swap('xin'), skill('xin', 'normal'), swap('camellya')
  ], concertTeam);
  const oneMissWarns = oneMiss.warnings.filter(w => w.type === 'concert');
  assert.equal(oneMissWarns.length, 1);
  assert.equal(oneMissWarns[0].index, 8);
  assert.equal(oneMissWarns[0].label, '循环轴 第 9 步');
  const oneMissOnly = StepWarnings.analyze([], [
    swap('xin'), skill('xin', 'ultimate'), swap('camellya'),
    swap('xin'), skill('xin', 'normal'), swap('camellya')
  ], concertTeam);
  assert.equal(oneMissOnly.warnings.filter(w => w.type === 'concert').length, 0);

  const branch = StepWarnings.analyze([], [skill('aemeath', 'normal')], ['aemeath', 'denia', 'camellya']);
  const teamWarn = branch.warnings.find(w => w.type === 'resonance');
  assert.ok(teamWarn);
  assert.ok(teamWarn.msg.includes('偏谐互斥') && teamWarn.msg.includes('震谐') && teamWarn.msg.includes('集谐'));
  assert.equal(teamWarn.step, undefined);
  assert.equal(teamWarn.segment, undefined);
  assert.equal(teamWarn.index, undefined);
  assert.equal(branch.byStep && Object.keys(branch.byStep).length, 0);
});

check('心·强化共鸣解放归入共鸣解放分支但不计入 R 冷却', () => {
  const concertTeam = ['xin', 'jinhsi', 'camellya'];
  const onlyEnhanced = StepWarnings.analyze([], [
    skill('xin', 'ultimate', { variant: 'enhanced-resonance', duration: 2.8 }),
    skill('xin', 'ultimate', { variant: 'enhanced-resonance', duration: 2.8 })
  ], concertTeam);
  assert.equal(cooldowns(onlyEnhanced).length, 0);

  const mixed = StepWarnings.analyze([], [
    skill('xin', 'ultimate', { duration: 2.8 }),
    skill('xin', 'ultimate', { variant: 'enhanced-resonance', duration: 2.8 }),
    skill('xin', 'ultimate', { duration: 2.8 })
  ], concertTeam);
  const list = cooldowns(mixed);
  assert.equal(list.length, 1);
  assert.equal(list[0].index, 2);
  assert.equal(list[0].from.index, 0);
  assert.ok(Math.abs(list[0].elapsed - 5.6) < 1e-9);
  assert.ok(Math.abs(list[0].remaining - 19.4) < 1e-9);
});

check('启动轴默认冷却就绪不提示冷却冲突，仍记录上次使用供循环轴跨段判断', () => {
  const startupOnly = StepWarnings.analyze([
    skill('camellya', 'ultimate', { duration: 2.8 }),
    skill('camellya', 'ultimate', { duration: 2.8 })
  ], [], team);
  assert.equal(cooldowns(startupOnly).length, 0);
  assert.equal(startupOnly.warnings.length, 0);
  const cross = StepWarnings.analyze([
    skill('camellya', 'ultimate', { duration: 2.8 }),
    skill('camellya', 'ultimate', { duration: 2.8 })
  ], [skill('camellya', 'ultimate', { duration: 2.8 })], team);
  const list = cooldowns(cross);
  assert.equal(list.length, 1);
  assert.equal(list[0].segment, 'loop');
  assert.equal(list[0].index, 0);
  assert.equal(list[0].step, 2);
  assert.ok(Math.abs(list[0].elapsed - 5.6) < 1e-9);
  assert.ok(Math.abs(list[0].remaining - 19.4) < 1e-9);
  assert.equal(list[0].from.segment, 'startup');
  assert.equal(list[0].from.index, 0);

  // 循环轴冷却从启动轴第一次共鸣解放起算，后续启动轴共鸣解放不重置起点
  const firstAnchorReady = StepWarnings.analyze([
    skill('camellya', 'ultimate', { duration: 13 }),
    skill('camellya', 'ultimate', { duration: 12 })
  ], [skill('camellya', 'ultimate', { duration: 2.8 })], team);
  assert.equal(cooldowns(firstAnchorReady).length, 0);
  const firstAnchorShort = StepWarnings.analyze([
    skill('camellya', 'ultimate', { duration: 13 }),
    skill('camellya', 'ultimate', { duration: 11 })
  ], [skill('camellya', 'ultimate', { duration: 2.8 })], team);
  const shortList = cooldowns(firstAnchorShort);
  assert.equal(shortList.length, 1);
  assert.ok(Math.abs(shortList[0].elapsed - 24) < 1e-9);
  assert.ok(Math.abs(shortList[0].remaining - 1) < 1e-9);
  assert.equal(shortList[0].from.index, 0);
});

check('同角色共鸣解放相邻使用间隔小于可信冷却时报冲突；共鸣技能不再生成冷却警告', () => {
  const result = StepWarnings.analyze([], [
    skill('camellya', 'ultimate', { duration: 2.8 }),
    skill('camellya', 'ultimate', { duration: 2.8 })
  ], team);
  const list = cooldowns(result);
  assert.equal(list.length, 1);
  const w = list[0];
  assert.equal(w.step, 1);
  assert.equal(w.segment, 'loop');
  assert.equal(w.index, 1);
  assert.equal(w.label, '循环轴 第 2 步');
  assert.equal(w.charId, 'camellya');
  assert.equal(w.action, 'ultimate');
  assert.equal(w.cooldown, 25);
  assert.ok(Math.abs(w.elapsed - 2.8) < 1e-9);
  assert.ok(Math.abs(w.remaining - 22.2) < 1e-9);
  assert.deepEqual(structuredClone(w.from), { segment: 'loop', index: 0, global: 0 });
  assert.ok(w.msg.includes('椿') && w.msg.includes('共鸣解放'));
  assert.ok(w.msg.includes('还需冷却 22.2 秒'));
  assert.ok(w.msg.includes('冷却 25 秒') && w.msg.includes('间隔 2.8 秒'));
  assert.equal(StepWarnings.warningsAt(result.warnings, 'loop', 1).length, 1);

  const resonance = StepWarnings.analyze([], [
    skill('camellya', 'resonance', { duration: 1.6 }),
    skill('camellya', 'resonance', { duration: 1.6 })
  ], team);
  assert.equal(cooldowns(resonance).length, 0);
});

check('跨切人、跨启动与循环段、空启动轴都按相邻使用时间比较', () => {
  const acrossSwitch = StepWarnings.analyze([], [
    skill('camellya', 'ultimate', { duration: 2.8 }),
    swap('sanhua', { duration: 0.5 }),
    swap('camellya', { duration: 0.5 }),
    skill('camellya', 'ultimate', { duration: 2.8 })
  ], team);
  const c1 = cooldowns(acrossSwitch);
  assert.equal(c1.length, 1);
  assert.equal(c1[0].index, 3);
  assert.ok(Math.abs(c1[0].elapsed - 3.8) < 1e-9);
  assert.ok(Math.abs(c1[0].remaining - 21.2) < 1e-9);
  assert.equal(c1[0].from.index, 0);

  const acrossSegment = StepWarnings.analyze(
    [skill('camellya', 'ultimate', { duration: 2.8 })],
    [skill('camellya', 'ultimate', { duration: 2.8 })],
    team
  );
  const c2 = cooldowns(acrossSegment);
  assert.equal(c2.length, 1);
  assert.equal(c2[0].step, 1);
  assert.equal(c2[0].segment, 'loop');
  assert.equal(c2[0].index, 0);
  assert.equal(c2[0].label, '循环轴 第 1 步');
  assert.ok(Math.abs(c2[0].remaining - 22.2) < 1e-9);
  assert.deepEqual(structuredClone(c2[0].from), { segment: 'startup', index: 0, global: 0 });

  const emptyStartup = StepWarnings.analyze([], [
    skill('camellya', 'ultimate', { duration: 2.8 }),
    skill('camellya', 'ultimate', { duration: 2.8 })
  ], team);
  const c3 = cooldowns(emptyStartup);
  assert.equal(c3.length, 1);
  assert.equal(c3[0].index, 1);
  assert.equal(StepWarnings.analyze([], [skill('camellya', 'ultimate')], team).warnings.length, 0);
});

check('奥古斯塔解放二段、三段不报警也不重置首段冷却，跨轴同样生效', () => {
  const first = skill('augusta', 'ultimate', { duration: 2 });
  const second = skill('augusta', 'ultimate', { variant: 'ultimate2', duration: 3 });
  const third = skill('augusta', 'ultimate', { params: { variant: 'ultimate3', duration: 4 } });
  const analyze = (startup, loop) => cooldowns(StepWarnings.analyze(startup, loop, ['augusta']));
  const list = analyze([first], [second, third, first]);
  assert.equal(list.length, 1);
  assert.equal(list[0].index, 2);
  deepEqual(list[0].from, { segment: 'startup', index: 0, global: 0 });
  assert.equal(list[0].remaining, 16);
  const filler = skill('augusta', 'normal', { duration: 16 });
  assert.equal(analyze([], [first, second, third, filler, first]).length, 0);
  assert.equal(analyze([second], [third, first]).length, 0);
});

check('刚好冷却完成不报；差 0.1 秒报 0.1；连续多次使用逐对判断', () => {
  const ready = StepWarnings.analyze([], [
    skill('camellya', 'ultimate', { duration: 25 }),
    skill('camellya', 'ultimate', { duration: 2.8 })
  ], team);
  assert.equal(cooldowns(ready).length, 0);

  const instant = StepWarnings.analyze([], [
    skill('camellya', 'ultimate', { duration: 0 }), skill('camellya', 'ultimate')
  ], team);
  assert.ok(cooldowns(instant)[0].msg.includes('间隔 0.0 秒'));

  const short = StepWarnings.analyze([], [
    skill('camellya', 'ultimate', { duration: 24.9 }),
    skill('camellya', 'ultimate', { duration: 2.8 })
  ], team);
  const s = cooldowns(short);
  assert.equal(s.length, 1);
  assert.ok(Math.abs(s[0].remaining - 0.1) < 1e-9);
  assert.ok(s[0].msg.includes('还需冷却 0.1 秒'));

  const three = StepWarnings.analyze([], [
    skill('camellya', 'ultimate', { duration: 2.8 }),
    skill('camellya', 'ultimate', { duration: 2.8 }),
    skill('camellya', 'ultimate', { duration: 2.8 })
  ], team);
  const list = cooldowns(three);
  assert.deepEqual(structuredClone(list.map(w => [w.index, w.from.index])), [[1, 0], [2, 1]]);
});

check('不同角色同键不冲突；共鸣解放使用各自可信冷却', () => {
  const diffChars = StepWarnings.analyze([], [
    skill('camellya', 'ultimate', { duration: 2.8 }),
    skill('sanhua', 'ultimate', { duration: 2.8 })
  ], team);
  assert.equal(cooldowns(diffChars).length, 0);

  const ultimate = StepWarnings.analyze([], [
    skill('camellya', 'ultimate', { duration: 2.8 }),
    skill('camellya', 'ultimate', { duration: 2.8 })
  ], team);
  const u = cooldowns(ultimate);
  assert.equal(u.length, 1);
  assert.equal(u[0].action, 'ultimate');
  assert.equal(u[0].cooldown, 25);
  assert.ok(Math.abs(u[0].remaining - 22.2) < 1e-9);
  assert.ok(u[0].msg.includes('共鸣解放') && u[0].msg.includes('还需冷却 22.2 秒'));

  const readyUlt = StepWarnings.analyze([], [
    skill('camellya', 'ultimate', { duration: 25 }),
    skill('camellya', 'ultimate', { duration: 2.8 })
  ], team);
  assert.equal(cooldowns(readyUlt).length, 0);
});

check('未知冷却不生成确定性警告：回退 10s 与可信 10s 按来源区分', () => {
  const unknown = getChar('d2-unknown-cd');
  assert.equal(unknown, null);
  registerCharacter({
    id: 'd2-unknown-cd', name: '未知冷却', rarity: 5, element: 'aero',
    weapon: 'sword', role: 'output', roles: ['main'], notes: []
  });
  const fallback = getChar('d2-unknown-cd');
  assert.equal(fallback.resonanceCd, undefined);
  assert.equal(fallback.skills.resonance.cd, 10);
  assert.equal(fallback.resonanceCdKnown, false);
  assert.equal(fallback.resonanceCdSource, 'default');
  assert.equal(fallback.ultimateCd, undefined);
  assert.equal(fallback.skills.ultimate.cd, 180);
  assert.equal(fallback.ultimateCdKnown, false);
  assert.equal(fallback.ultimateCdSource, 'default');

  const noWarning = StepWarnings.analyze([], [
    skill('d2-unknown-cd', 'resonance', { duration: 0.5 }),
    skill('d2-unknown-cd', 'resonance', { duration: 0.5 }),
    skill('d2-unknown-cd', 'ultimate', { duration: 0.5 }),
    skill('d2-unknown-cd', 'ultimate', { duration: 0.5 })
  ], ['d2-unknown-cd', 'camellya', 'sanhua']);
  assert.equal(cooldowns(noWarning).length, 0);

  const calcharo = getChar('calcharo');
  assert.equal(calcharo.resonanceCd, 10);
  assert.equal(calcharo.resonanceCdKnown, true);
  assert.equal(calcharo.resonanceCdSource, 'data');
  assert.equal(StepWarnings.cooldownOf(calcharo, 'resonance'), null);
  const known = StepWarnings.analyze([], [
    skill('camellya', 'ultimate', { duration: 2.8 }),
    skill('camellya', 'ultimate', { duration: 2.8 })
  ], ['camellya']);
  const c = cooldowns(known);
  assert.equal(c.length, 1);
  assert.equal(c[0].cooldown, 25);
  assert.ok(Math.abs(c[0].remaining - 22.2) < 1e-9);
});

check('角色包的来源标记不能把缺失的数值或特殊机制变成确定冷却', () => {
  const char = registerCharacter({
    id: 'e2-partial', name: '不完整冷却', element: 'aero', role: 'output',
    resonanceCdSource: 'data', ultimateCdSource: 'data', ultimateCd: 12, ultimateCdLabel: '充能 12s'
  });
  assert.equal(char.resonanceCdKnown, false);
  assert.equal(char.ultimateCdKnown, false);
  assert.equal(StepWarnings.cooldownOf(char, 'resonance'), null);
  assert.equal(StepWarnings.cooldownOf(char, 'ultimate'), null);
});

check('状态触发 / 充能 / 显式 0 冷却与无冷却数据动作不断言剩余秒数', () => {
  const changli = getChar('changli');
  assert.equal(changli.resonanceCdKnown, false);
  assert.equal(changli.resonanceCdSource, 'special');
  const phrolova = getChar('phrolova');
  assert.equal(phrolova.ultimateCdKnown, false);
  assert.equal(phrolova.ultimateCdSource, 'special');
  const lingyang = getChar('lingyang');
  assert.equal(lingyang.resonanceCd, 0);
  assert.equal(lingyang.resonanceCdKnown, false);
  assert.equal(lingyang.resonanceCdSource, 'none');

  const special = StepWarnings.analyze([], [
    skill('changli', 'resonance', { duration: 0.5 }),
    skill('changli', 'resonance', { duration: 0.5 }),
    skill('phrolova', 'ultimate', { duration: 0.5 }),
    skill('phrolova', 'ultimate', { duration: 0.5 }),
    skill('lingyang', 'resonance', { duration: 0.5 }),
    skill('lingyang', 'resonance', { duration: 0.5 }),
    skill('camellya', 'echo', { duration: 0.1 }),
    skill('camellya', 'echo', { duration: 0.1 }),
    skill('camellya', 'assist', { duration: 0.1 }),
    skill('camellya', 'assist', { duration: 0.1 })
  ], ['changli', 'phrolova', 'lingyang', 'camellya', 'sanhua']);
  assert.equal(cooldowns(special).length, 0);
});

check('v4 params.duration 参与间隔计算', () => {
  const result = StepWarnings.analyze([], [
    skill('camellya', 'ultimate', { params: { duration: 1.5, hint: 'x' } }),
    skill('camellya', 'ultimate', { params: { duration: 1.5 } })
  ], team);
  const list = cooldowns(result);
  assert.equal(list.length, 1);
  assert.ok(Math.abs(list[0].elapsed - 1.5) < 1e-9);
  assert.ok(Math.abs(list[0].remaining - 23.5) < 1e-9);
  assert.ok(list[0].msg.includes('还需冷却 23.5 秒'));
});

check('区分角色包缺失与无效目标，保留原步骤与角色 ID，补回数据后重新判断', () => {
  const steps = [
    swap('ghost-x'),
    skill('ghost-x', 'resonance'),
    swap(''),
    skill('yinlin', 'resonance', { duration: 1.2 }),
    skill('camellya', 'normal'),
    swap('sanhua'),
    note('注释不产生目标警告')
  ];
  const before = JSON.stringify(steps);
  const currentTeam = ['camellya', 'ghost-x'];
  const result = StepWarnings.analyze([], steps, currentTeam);
  assert.equal(JSON.stringify(steps), before);
  const missing = result.warnings.filter(w => w.type === 'missing');
  const targets = result.warnings.filter(w => w.type === 'target');
  assert.equal(missing.length, 2);
  assert.equal(targets.length, 3);
  deepEqual(structuredClone(missing.map(w => [w.segment, w.index, w.charId])), [
    ['loop', 0, 'ghost-x'], ['loop', 1, 'ghost-x']
  ]);
  assert.ok(missing[0].label === '循环轴 第 1 步');
  assert.ok(missing[0].msg.includes('角色包缺失') && missing[0].msg.includes('ghost-x'));
  assert.ok(missing[0].msg.includes('保留原步骤与槽位'));
  deepEqual(structuredClone(targets.map(w => [w.index, w.charId])), [
    [2, undefined], [3, 'yinlin'], [5, 'sanhua']
  ]);
  assert.ok(targets[0].msg.includes('缺少有效目标角色'));
  assert.ok(targets[1].msg.includes('无效目标') && targets[1].msg.includes('吟霖') && targets[1].msg.includes('yinlin'));
  assert.ok(targets[2].msg.includes('队外角色') && targets[2].msg.includes('散华'));
  assert.equal(result.warnings.some(w => w.index === 4 || w.index === 6), false);

  registerCharacter({
    id: 'ghost-x', name: '回归角色', rarity: 4, element: 'aero',
    weapon: 'sword', role: 'buffer', roles: ['support'], notes: []
  });
  const restored = StepWarnings.analyze([], steps, currentTeam);
  assert.equal(restored.warnings.filter(w => w.type === 'missing').length, 0);
  assert.equal(restored.warnings.filter(w => w.type === 'target').length, 3);
  assert.equal(restored.warnings.some(w => w.charId === 'ghost-x'), false);

  // 队伍变化：yinlin 入队后其无效目标提示消失，散华离队后出现
  const changedTeam = ['camellya', 'ghost-x', 'yinlin'];
  const changed = StepWarnings.analyze([], steps, changedTeam);
  const changedTargets = changed.warnings.filter(w => w.type === 'target');
  assert.equal(changedTargets.length, 2);
  assert.deepEqual(structuredClone(changedTargets.map(w => w.index)), [2, 5]);
  assert.ok(changedTargets[1].msg.includes('散华'));
});

check('联合场景：第 8 步后插入椿共鸣解放精确提示第 11 步；撤销 / 修正间隔后清除且保留无关警告', () => {
  const data = sample();
  const inserted = data.loop.slice();
  inserted.splice(8, 0, skill('camellya', 'ultimate', { duration: 2.8 }));
  const conflict = StepWarnings.analyze(data.startup, inserted, team);
  const camellya = cooldowns(conflict).filter(w => w.charId === 'camellya');
  assert.equal(camellya.length, 1);
  assert.equal(camellya[0].step, 14);
  assert.equal(camellya[0].segment, 'loop');
  assert.equal(camellya[0].index, 10);
  assert.equal(camellya[0].label, '循环轴 第 11 步');
  assert.equal(camellya[0].from.index, 8);
  assert.ok(Math.abs(camellya[0].remaining - 22.1) < 1e-9);
  assert.equal(conflict.warnings.filter(w => w.type === 'variation').length, 0);
  assert.equal(cooldowns(conflict).filter(w => w.charId === 'shorekeeper').length, 1);

  const fixedLoop = inserted.map((step, i) =>
    i === 8 ? Object.assign({}, step, { duration: 25 }) : step);
  const fixed = StepWarnings.analyze(data.startup, fixedLoop, team);
  assert.equal(cooldowns(fixed).filter(w => w.charId === 'camellya').length, 0);
  assert.equal(cooldowns(fixed).filter(w => w.charId === 'shorekeeper').length, 1);
  assert.equal(fixed.warnings.filter(w => w.type === 'variation').length, 0);
  assert.equal(fixed.byStep['loop:10'], undefined);

  const undone = StepWarnings.analyze(data.startup, data.loop, team);
  assert.equal(cooldowns(undone).filter(w => w.charId === 'camellya').length, 0);
  assert.equal(undone.warnings.length, 1);
  assert.equal(undone.warnings.filter(w => w.type === 'variation').length, 0);
  assert.equal(cooldowns(undone).filter(w => w.charId === 'shorekeeper').length, 1);
});

check('markStep 在无 DOM 环境下安全返回，warningsAt 只返回对应步骤', () => {
  assert.doesNotThrow(() => StepWarnings.markStep({}, []));
  const result = StepWarnings.analyze([], [
    skill('camellya', 'ultimate', { duration: 2.8 }),
    skill('camellya', 'ultimate', { duration: 2.8 }),
    skill('camellya', 'ultimate', { duration: 2.8 })
  ], team);
  assert.equal(StepWarnings.warningsAt(result.warnings, 'loop', 1).length, 1);
  assert.equal(StepWarnings.warningsAt(result.warnings, 'loop', 2).length, 1);
  assert.equal(StepWarnings.warningsAt(result.warnings, 'loop', 0).length, 0);
  assert.equal(StepWarnings.warningsAt(null, 'loop', 0).length, 0);
});

console.log('\n' + '-'.repeat(56));
console.log(`步骤级警告单测: ${passed} 项 · 通过 ${passed} · 失败 0`);
console.log('-'.repeat(56));
