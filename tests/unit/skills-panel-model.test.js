#!/usr/bin/env node
/* ============================================================
 * 底部技能栏纯逻辑单测（1.1.0 C2）
 *
 * 覆盖: 当前角色选择 / 载荷校验 / 选区与落点计算 / 满段拒绝。
 * 运行: node tests/unit/skills-panel-model.test.js
 * ============================================================ */

'use strict';

const path = require('path');
const Model = require(path.join(__dirname, '..', '..', 'js', 'skills-panel-model.js'));
const StepVariant = require(path.join(__dirname, '..', '..', 'js', 'step-variant.js'));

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

console.log('\n底部技能栏 · 当前角色');
check('初始空选择回落到第一个有效槽位',
  Model.resolveSelectedChar('', ['camellya', 'sanhua', 'shorekeeper']) === 'camellya');
check('选中角色仍在队内时按 ID 保留（即使不在首位）',
  Model.resolveSelectedChar('shorekeeper', ['camellya', 'sanhua', 'shorekeeper']) === 'shorekeeper');
check('选中角色被移除后选回第一个有效槽位',
  Model.resolveSelectedChar('sanhua', ['camellya', 'shorekeeper']) === 'camellya');
check('跳过空槽并保持槽位顺序',
  Model.resolveSelectedChar('', [null, '', 'sanhua']) === 'sanhua');
check('空队返回空字符串', Model.resolveSelectedChar('camellya', []) === '');
check('非字符串选择被忽略', Model.resolveSelectedChar(123, ['camellya']) === 'camellya');
check('只取前三个槽位', Model.resolveSelectedChar('lupa', ['a', 'b', 'c', 'lupa']) === 'a');

console.log('\n底部技能栏 · 载荷校验');
const skill = Model.normalizePayload({ type: 'skill', charId: 'camellya', action: 'resonance', duration: 0.4 });
check('技能载荷保留合法字段与附加字段',
  skill && skill.type === 'skill' && skill.charId === 'camellya' && skill.action === 'resonance' && skill.duration === 0.4);
check('技能缺少角色或动作被拒绝',
  Model.normalizePayload({ type: 'skill', action: 'echo' }) === null &&
  Model.normalizePayload({ type: 'skill', charId: 'camellya' }) === null);
const sw = Model.normalizePayload({ type: 'switch', to: 'sanhua' });
check('切人载荷校验目标', sw && sw.type === 'switch' && sw.to === 'sanhua' &&
  Model.normalizePayload({ type: 'switch' }) === null);
const note = Model.normalizePayload({ type: 'note', text: '  等 CD  ' });
check('注释载荷去除首尾空白', note && note.text === '等 CD');
check('空白或非文本注释被拒绝',
  Model.normalizePayload({ type: 'note', text: '   ' }) === null &&
  Model.normalizePayload({ type: 'note', text: 3 }) === null);
check('未知类型 / 空值被拒绝',
  Model.normalizePayload(null) === null &&
  Model.normalizePayload({ type: 'unknown' }) === null);
check('校验不修改原始载荷', (() => {
  const raw = { type: 'note', text: '  hi  ' };
  Model.normalizePayload(raw);
  return raw.text === '  hi  ';
})());

console.log('\n底部技能栏 · 插入位置');
const pos = (opts) => Model.resolveInsertPosition(Object.assign({
  segment: 'loop', segmentLength: 10, maxSteps: 200
}, opts));
check('无效段被拒绝', pos({ segment: 'other' }).reason === 'segment' &&
  pos({ segment: 'other' }).ok === false);
check('满段被拒绝且优先于落点检查',
  pos({ segmentLength: 200, explicitIndex: 0 }).reason === 'limit' &&
  pos({ segmentLength: 201, selectedIndex: 0 }).reason === 'limit');
check('显式落点 0 插入段首', (() => {
  const r = pos({ explicitIndex: 0 });
  return r.ok && r.index === 0 && r.explicit === true;
})());
check('显式落点中间 / 段尾', pos({ explicitIndex: 4 }).index === 4 &&
  pos({ explicitIndex: 10 }).index === 10);
check('显式落点越界 / 非整数被拒绝',
  ['-1', '11', '1.5', '2', 'NaN'].every(v => {
    const r = pos({ explicitIndex: v === 'NaN' ? NaN : v });
    return r.ok === false && r.reason === 'index';
  }));
check('无选中（-1）时追加段尾而不是段首',
  (() => {
    const r = pos({ selectedIndex: -1 });
    return r.ok && r.index === 10 && r.afterSelected === -1;
  })());
check('选中第 8 步（索引 7）后插入位置为索引 8',
  (() => {
    const r = pos({ selectedIndex: 7 });
    return r.ok && r.index === 8 && r.afterSelected === 7;
  })());
check('选中首步后插入索引 1', pos({ selectedIndex: 0 }).index === 1);
check('选中末步后插入段尾', pos({ selectedIndex: 9 }).index === 10);
check('选区越界或非整数按无选中处理',
  pos({ selectedIndex: 10 }).index === 10 && pos({ selectedIndex: 99 }).index === 10 &&
  pos({ selectedIndex: '7' }).index === 10);
check('空段无选中追加为索引 0', (() => {
  const r = Model.resolveInsertPosition({ segment: 'startup', segmentLength: 0, maxSteps: 200, selectedIndex: -1 });
  return r.ok && r.index === 0;
})());
check('空段显式落点只允许 0', pos({ segmentLength: 0, explicitIndex: 0 }).index === 0 &&
  pos({ segmentLength: 0, explicitIndex: 1 }).reason === 'index');
check('199 步允许插入为第 200 步', (() => {
  const r = pos({ segmentLength: 199, explicitIndex: 199 });
  return r.ok && r.index === 199;
})());

console.log('\n底部技能栏 · 技能分支分组');
const baseCards = [
  { action: 'switch', label: '切换' },
  { action: 'resonance', label: '共鸣技能' },
  { action: 'echo', label: '声骸技能' },
  { action: 'normal', label: '普攻' },
  { action: 'heavy', label: '重击' },
  { action: 'dodge', label: '闪避' },
  { action: 'jump', label: '跳跃' },
  { action: 'note', label: '注释' }
];
const extras = [
  { key: 'enhanced-normal1', label: '强化普攻1', action: 'normal', rawAction: 'normal', src: 'a.png' },
  { key: 'enhanced-resonance', label: '强化共鸣技能', action: 'resonance', rawAction: 'resonance', src: 'b.png' },
  { key: 'ultimate2', label: '共鸣解放二段', action: 'ultimate', rawAction: 'ultimate', src: 'c.png' },
  { key: 'enhanced-normal2', label: '强化普攻2', action: 'normal', rawAction: 'normal', src: 'd.png' }
];
const grouped = Model.groupSkillBranches(baseCards, extras);
check('按基础卡原序输出全部组（无变体的组也保留）',
  grouped.map(g => g.action).join() === 'switch,resonance,echo,normal,heavy,dodge,jump,note');
check('组内基础项在前，变体按登记顺序且只归入对应动作',
  grouped[1].options.map(o => o.kind + ':' + (o.key || '')).join() === 'base:,variant:enhanced-resonance' &&
  grouped[3].options.map(o => o.kind + ':' + (o.key || '')).join() === 'base:,variant:enhanced-normal1,variant:enhanced-normal2' &&
  grouped[0].options.length === 1 && grouped[2].variants.length === 0);
check('保留同名但不同素材键的合法变体',
  grouped[3].variants.map(v => v.key).join() === 'enhanced-normal1,enhanced-normal2' &&
  grouped[3].variants.every(v => v.label === '强化普攻1' || v.label === '强化普攻2'));
const duped = Model.groupSkillBranches(baseCards, [
  { key: 'x', label: '首项', action: 'normal', rawAction: 'normal', src: '1.png' },
  { key: 'x', label: '重复', action: 'normal', rawAction: 'normal', src: '2.png' },
  { key: 'y', label: '首项', action: 'normal', rawAction: 'normal', src: '3.png' }
]);
check('同一素材键只保留首次登记，不做标签去重',
  duped[3].variants.length === 2 && duped[3].variants[0].label === '首项' &&
  duped[3].variants[1].key === 'y' && duped[3].variants[1].label === '首项');
const guarded = Model.groupSkillBranches(baseCards, [
  { key: 'fallback-normal', label: '未知动作回退', action: 'normal', rawAction: 'unknown', src: 'x.png' },
  { key: 'assist-one', label: '协奏', action: 'assist', rawAction: 'assist', src: 'y.png' },
  { key: 'empty-raw', label: '缺动作', action: 'normal', rawAction: '', src: 'z.png' },
  { key: 'legacy-action', label: '旧结构无 rawAction', action: 'dodge', src: 'w.png' }
]);
check('非法登记动作（含读取回退成 normal 的未知动作）不会误并入普攻或协奏',
  guarded[3].variants.length === 0 && guarded[5].variants.length === 1 &&
  guarded[5].variants[0].key === 'legacy-action' &&
  guarded.every(g => g.action !== 'assist'));
const dirty = Model.groupSkillBranches(baseCards, [
  null, 3, 'bad', { key: 'UP', label: '大写', action: 'normal', rawAction: 'normal' },
  { key: 'has space', label: '空格', action: 'normal', rawAction: 'normal' },
  { key: '', label: '空键', action: 'normal', rawAction: 'normal' },
  { key: 'ok-1', label: '', action: 'jump', rawAction: 'jump', src: 'j.png' },
  { key: 'no-base', label: '无对应基础卡', action: 'heavy', rawAction: 'heavy' }
]);
check('缺失 / 非法素材键被跳过且不打断分组，标签缺失回退素材键',
  dirty.map(g => g.action).join() === 'switch,resonance,echo,normal,heavy,dodge,jump,note' &&
  dirty[6].variants.length === 1 && dirty[6].variants[0].label === 'ok-1' &&
  dirty[3].variants.length === 0 && dirty[4].variants.length === 1);
check('非数组输入安全返回，且不修改基础卡与登记条目', (() => {
  const raw = { key: 'k', label: '原名', action: 'normal', rawAction: 'normal' };
  const cards = [{ action: 'normal', tag: 'b' }];
  const r1 = Model.groupSkillBranches(null, null);
  const r2 = Model.groupSkillBranches(cards, [raw]);
  return r1.length === 0 && r2.length === 1 && cards[0].tag === 'b' &&
    raw.label === '原名' && r2[0].base === cards[0] && r2[0].variants[0] !== raw;
})());
check('齐全的可扩展动作集合不含切人 / 协奏 / 注释',
  Model.BRANCH_ACTIONS.join() === 'resonance,echo,ultimate,normal,heavy,dodge,jump' &&
  ['switch', 'assist', 'note'].every(a => !Model.BRANCH_ACTIONS.includes(a)));
const dualExtras = [
  { key: 'dual', label: '双键形态', action: 'normal', actions: ['normal', 'resonance'], rawAction: ['normal', 'resonance'], src: 'dual.png' }
];
const dualGrouped = Model.groupSkillBranches(baseCards, dualExtras);
check('双键兼容形态同时进入两个基础动作分组，且共享同一素材键与标签',
  dualGrouped[1].variants.length === 1 && dualGrouped[1].variants[0].key === 'dual' &&
  dualGrouped[1].variants[0].action === 'resonance' &&
  dualGrouped[3].variants.length === 1 && dualGrouped[3].variants[0].key === 'dual' &&
  dualGrouped[3].variants[0].action === 'normal' &&
  dualGrouped[3].variants[0].label === '双键形态');
check('双键兼容形态在任一兼容动作下都可作为候选，不兼容动作不出现',
  Model.buildVariantMenu({ type: 'skill', charId: 'x', action: 'normal' }, dualExtras).options.map(o => o.key || '').join() === ',dual' &&
  Model.buildVariantMenu({ type: 'skill', charId: 'x', action: 'resonance' }, dualExtras).options.map(o => o.key || '').join() === ',dual' &&
  Model.buildVariantMenu({ type: 'skill', charId: 'x', action: 'ultimate' }, dualExtras) === null);

console.log('\n技能形态原地替换 · 目标与候选');
const augustaExtras = [
  { key: 'enhanced-heavy', label: '强化重击', action: 'heavy', rawAction: 'heavy', src: 'h.png' },
  { key: 'resonance2', label: '共鸣技能二段', action: 'resonance', rawAction: 'resonance', src: 'r2.png' },
  { key: 'resonance3', label: '共鸣技能三段', action: 'resonance', rawAction: 'resonance', src: 'r3.png' },
  { key: 'ultimate2', label: '共鸣解放二段', action: 'ultimate', rawAction: 'ultimate', src: 'u2.png' },
  { key: 'ultimate3', label: '共鸣解放三段', action: 'ultimate', rawAction: 'ultimate', src: 'u3.png' }
];
const ultimateStep = { type: 'skill', charId: 'augusta', action: 'ultimate', variant: 'ultimate2' };
check('stepVariantOf 按 params.variant 优先读取，缺省回落顶层',
  Model.stepVariantOf({ params: { variant: 'ultimate3' }, variant: 'ultimate2' }) === 'ultimate3' &&
  Model.stepVariantOf({ params: {}, variant: 'ultimate2' }) === 'ultimate2' &&
  Model.stepVariantOf({ params: { variant: undefined }, variant: 'ultimate2' }) === 'ultimate2' &&
  Model.stepVariantOf({ params: { variant: 7 } }) === '' && Model.stepVariantOf(null) === '');
check('branchTargetOf 接受仅 skill 且基础动作属于可扩展集合的步骤',
  JSON.stringify(Model.branchTargetOf(ultimateStep)) === JSON.stringify({ charId: 'augusta', action: 'ultimate', variant: 'ultimate2' }) &&
  Model.branchTargetOf({ type: 'skill', charId: 'zani', action: 'normal', params: { variant: 'enhanced-normal1' } }).variant === 'enhanced-normal1');
check('切人 / 注释 / 协奏 / 未知动作 / 缺角色不会被当作可替换目标',
  Model.branchTargetOf({ type: 'switch', to: 'augusta' }) === null &&
  Model.branchTargetOf({ type: 'note', text: 'x' }) === null &&
  Model.branchTargetOf({ type: 'skill', charId: 'augusta', action: 'assist' }) === null &&
  Model.branchTargetOf({ type: 'skill', charId: 'augusta', action: 'unknown' }) === null &&
  Model.branchTargetOf({ type: 'skill', charId: '', action: 'ultimate' }) === null &&
  Model.branchTargetOf(null) === null);
const augUltMenu = Model.buildVariantMenu(ultimateStep, augustaExtras);
check('buildVariantMenu 返回基础项在前的候选并标记当前形态',
  augUltMenu && augUltMenu.charId === 'augusta' && augUltMenu.action === 'ultimate' &&
  augUltMenu.currentVariant === 'ultimate2' &&
  augUltMenu.options.map(o => o.kind + ':' + (o.key || '')).join() === 'base:,variant:ultimate2,variant:ultimate3' &&
  augUltMenu.options[0].base.action === 'ultimate');
check('buildVariantMenu 当前形态优先取 params.variant',
  Model.buildVariantMenu({
    type: 'skill', charId: 'augusta', action: 'ultimate', variant: 'ultimate2',
    params: { variant: 'ultimate3' }
  }, augustaExtras).currentVariant === 'ultimate3');
check('未登记当前动作的形态键 / 非法值回落基础项而不是误标',
  Model.buildVariantMenu({ type: 'skill', charId: 'augusta', action: 'ultimate', variant: 'resonance2' }, augustaExtras).currentVariant === '' &&
  Model.buildVariantMenu({ type: 'skill', charId: 'augusta', action: 'ultimate', params: { variant: 'Bad Key' } }, augustaExtras).currentVariant === '');
check('无合法附加形态 / 非目标步骤返回 null',
  Model.buildVariantMenu({ type: 'skill', charId: 'zani', action: 'ultimate', variant: 'ultimate2' }, []) === null &&
  Model.buildVariantMenu({ type: 'skill', charId: 'zani', action: 'echo' }, extras) === null &&
  Model.buildVariantMenu({ type: 'note', text: 'x' }, augustaExtras) === null &&
  Model.buildVariantMenu(null, augustaExtras) === null);
check('非法动作 / 重复素材键不进入右键候选，且不改动输入对象',
  (() => {
    const rows = [
      { key: 'ok', label: '合法', action: 'resonance', rawAction: 'resonance' },
      { key: 'ok', label: '重复', action: 'resonance', rawAction: 'resonance' },
      { key: 'bad-action', label: '未知', action: 'resonance', rawAction: 'unknown' },
      { key: 'assist', label: '协奏', action: 'resonance', rawAction: 'assist' }
    ];
    const rawStep = { type: 'skill', charId: 'x', action: 'resonance' };
    const menu = Model.buildVariantMenu(rawStep, rows);
    return menu.options.map(o => o.kind + ':' + (o.key || '')).join() === 'base:,variant:ok' &&
      rawStep.variant === undefined && rows[0].label === '合法';
  })());

console.log('\n技能形态原地替换 · StepVariant.edit');
const baseAugUlt = { type: 'skill', id: 'u0', charId: 'augusta', action: 'ultimate', duration: 2.8, input: 'KeyR' };
const editBase = StepVariant.edit(baseAugUlt, 'ultimate3', augustaExtras);
check('基础形态写入变体：不可变返回新对象，仅新增 variant',
  editBase.ok && editBase.changed && editBase.variant === 'ultimate3' && editBase.previousVariant === '' &&
  editBase.step !== baseAugUlt && editBase.step.variant === 'ultimate3' &&
  JSON.stringify(Object.assign({}, editBase.step, { variant: undefined })) === JSON.stringify(Object.assign({}, baseAugUlt, { variant: undefined })) &&
  baseAugUlt.variant === undefined && !Object.prototype.hasOwnProperty.call(editBase.step, 'params'));
const editNoop = StepVariant.edit(editBase.step, 'ultimate3', augustaExtras);
check('重复选择当前形态返回 changed:false 且不替换对象',
  editNoop.ok && editNoop.changed === false && editNoop.step === editBase.step && editNoop.variant === 'ultimate3');
const editBaseBack = StepVariant.edit(editBase.step, '', augustaExtras);
check('选回基础形态删除顶层 variant，不写空串 / null',
  editBaseBack.ok && editBaseBack.changed && !Object.prototype.hasOwnProperty.call(editBaseBack.step, 'variant') &&
  JSON.stringify(editBaseBack.step) === JSON.stringify(baseAugUlt) &&
  editBaseBack.previousVariant === 'ultimate3');
const paramsStep = {
  type: 'skill', id: 'p0', charId: 'zani', action: 'resonance', hint: '顶层',
  params: { duration: 1.6, hint: '强化', variant: 'enhanced-resonance' }
};
const zaniExtras = [
  { key: 'enhanced-resonance', label: '强化共鸣技能', action: 'resonance', rawAction: 'resonance', src: 'r.png' }
];
const editParamsToBase = StepVariant.edit(paramsStep, '', zaniExtras);
check('params.variant 步骤切回基础：删除顶层与 params 中的 variant 并保留其他参数',
  editParamsToBase.ok && editParamsToBase.changed &&
  !Object.prototype.hasOwnProperty.call(editParamsToBase.step, 'variant') &&
  !Object.prototype.hasOwnProperty.call(editParamsToBase.step.params, 'variant') &&
  editParamsToBase.step.params.duration === 1.6 && editParamsToBase.step.params.hint === '强化' &&
  editParamsToBase.step.hint === '顶层' && paramsStep.params.variant === 'enhanced-resonance');
const editParamsAgain = StepVariant.edit(editParamsToBase.step, 'enhanced-resonance', zaniExtras);
check('无 variant 的 v4 params 再次写入时同步顶层与 params.variant',
  editParamsAgain.ok && editParamsAgain.changed &&
  editParamsAgain.step.variant === 'enhanced-resonance' &&
  editParamsAgain.step.params.variant === 'enhanced-resonance' &&
  editParamsAgain.step.params.duration === 1.6 && editParamsAgain.validation === undefined);
const editBoth = StepVariant.edit({
  type: 'skill', charId: 'augusta', action: 'ultimate', variant: 'ultimate2',
  params: { duration: 2.8, variant: 'ultimate3' }
}, '', augustaExtras);
check('顶层与 params 同时存在时切回基础全部清除',
  editBoth.ok && editBoth.changed && editBoth.previousVariant === 'ultimate3' &&
  !Object.prototype.hasOwnProperty.call(editBoth.step, 'variant') &&
  !Object.prototype.hasOwnProperty.call(editBoth.step.params, 'variant') &&
  editBoth.step.params.duration === 2.8);
const editRejectTarget = StepVariant.edit({ type: 'note', text: 'x' }, 'ultimate2', augustaExtras);
const editRejectCross = StepVariant.edit(baseAugUlt, 'enhanced-resonance', augustaExtras);
const editRejectBad = StepVariant.edit(baseAugUlt, 'UP', augustaExtras);
const editRejectType = StepVariant.edit(baseAugUlt, 2, augustaExtras);
check('非目标 / 跨角色 / 非法 / 非字符串形态全部拒绝且不修改原步骤',
  editRejectTarget.ok === false && editRejectTarget.reason === 'target' &&
  editRejectCross.ok === false && editRejectCross.reason === 'variant' &&
  editRejectBad.ok === false && editRejectBad.reason === 'variant' &&
  editRejectType.ok === false && editRejectType.reason === 'variant' &&
  baseAugUlt.variant === undefined &&
  StepVariant.menu(editBase.step, augustaExtras).currentVariant === 'ultimate3');
check('无 variant 字段的基础步骤选基础形态为 no-op；null 作为基础清理',
  (() => {
    const plain = StepVariant.edit(baseAugUlt, '', augustaExtras);
    const cleaned = StepVariant.edit({ type: 'skill', charId: 'augusta', action: 'ultimate', variant: 'ultimate2' }, null, augustaExtras);
    return plain.ok && plain.changed === false && plain.step === baseAugUlt &&
      cleaned.ok && cleaned.changed === true && !Object.prototype.hasOwnProperty.call(cleaned.step, 'variant');
  })());

console.log('\n' + '-'.repeat(48));
console.log(`底部技能栏模型单测: ${pass + fail} 项 · 通过 ${pass} · 失败 ${fail}`);
console.log('-'.repeat(48));
process.exit(fail ? 1 : 0);
