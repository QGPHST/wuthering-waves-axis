#!/usr/bin/env node
/* ============================================================
 * 纯逻辑单测 · data/character-kits.js 角色机制数据
 *
 * 覆盖: 角色覆盖完整性 / 字段非空 / 无多余 id / 属性修正回归 / 共鸣技能 CD
 * 运行: node tests/unit/character-kits.test.js
 * 依赖: 仅 Node，不需要 Electron
 * ============================================================ */

'use strict';

const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.resolve(__dirname, '..', '..');

let pass = 0;
let fail = 0;
const failures = [];

function check(name, cond, detail) {
  if (cond) {
    pass += 1;
    console.log('  ✓ ' + name);
  } else {
    fail += 1;
    failures.push(name + (detail ? ' :: ' + detail : ''));
    console.log('  ✗ ' + name + (detail ? ' :: ' + detail : ''));
  }
}

function eq(name, actual, expected) {
  check(name, actual === expected, 'actual=' + JSON.stringify(actual));
}

/* ---------- 加载浏览器全局脚本 ---------- */

const sandbox = {};
vm.createContext(sandbox);
vm.runInContext(fs.readFileSync(path.join(ROOT, 'data', 'constants.js'), 'utf8'), sandbox);
vm.runInContext(fs.readFileSync(path.join(ROOT, 'data', 'mechanics.js'), 'utf8'), sandbox);
vm.runInContext(fs.readFileSync(path.join(ROOT, 'data', 'characters.js'), 'utf8'), sandbox);
vm.runInContext(fs.readFileSync(path.join(ROOT, 'data', 'character-kits.js'), 'utf8'), sandbox);
vm.runInContext(fs.readFileSync(path.join(ROOT, 'data', 'character-index.js'), 'utf8'), sandbox);
const { FIVE_STAR, FOUR_STAR, CHARACTER_KITS, CHARACTERS, getCharacterExtraIcons,
  actionLabelFor, hasActionLabelOverride, stepActionLabel } = vm.runInContext(
  '({ FIVE_STAR, FOUR_STAR, CHARACTER_KITS, CHARACTERS, getCharacterExtraIcons, actionLabelFor, hasActionLabelOverride, stepActionLabel })', sandbox
);

const all = [...FIVE_STAR, ...FOUR_STAR];

console.log('\n角色与机制数据');
check('五星角色至少 48 个', FIVE_STAR.length >= 48, 'actual=' + FIVE_STAR.length);
check('四星角色至少 12 个', FOUR_STAR.length >= 12, 'actual=' + FOUR_STAR.length);
check('角色总数至少 60', all.length >= 60, 'actual=' + all.length);
eq('角色 id 无重复', new Set(all.map(c => c.id)).size, all.length);

const missing = all.filter(c => !CHARACTER_KITS[c.id]).map(c => c.name);
eq('每个角色都有机制数据', missing.length, 0);
if (missing.length) console.log('    缺失: ' + missing.join('、'));

const ids = new Set(all.map(c => c.id));
const extra = Object.keys(CHARACTER_KITS).filter(id => !ids.has(id));
eq('机制数据没有多余 id', extra.length, 0);
if (extra.length) console.log('    多余: ' + extra.join('、'));

console.log('\n字段完整性');
const noRes = Object.entries(CHARACTER_KITS)
  .filter(([, kit]) => typeof kit.resonance !== 'string' || !kit.resonance.trim())
  .map(([id]) => id);
eq('每条都有共鸣技能说明', noRes.length, 0);
if (noRes.length) console.log('    缺共鸣技能: ' + noRes.join('、'));

const noOutro = Object.entries(CHARACTER_KITS)
  .filter(([, kit]) => typeof kit.outro !== 'string' || !kit.outro.trim())
  .map(([id]) => id);
eq('每条都有延奏说明', noOutro.length, 0);
if (noOutro.length) console.log('    缺延奏: ' + noOutro.join('、'));

const noCore = Object.entries(CHARACTER_KITS)
  .filter(([, kit]) => typeof kit.core !== 'string' || !kit.core.trim())
  .map(([id]) => id);
eq('每条都有核心机制', noCore.length, 0);

const tooLong = Object.entries(CHARACTER_KITS)
  .filter(([, kit]) => [kit.resonance, kit.lib, kit.outro, kit.core].some(v => typeof v === 'string' && v.length > 160))
  .map(([id]) => id);
eq('单条说明不超过 160 字（避免详情面板撑爆）', tooLong.length, 0);
if (tooLong.length) console.log('    过长: ' + tooLong.join('、'));

console.log('\n属性修正回归');
const map = {};
all.forEach(c => { map[c.id] = c; });
eq('景燃为热熔', map.jingran.element, 'fusion');
eq('菲比为衍射', map.phoebe.element, 'spectro');
eq('景燃仍在五星列表', map.jingran.rarity, 5);

console.log('\n属性分布');
const byElement = {};
all.forEach(c => { byElement[c.element] = (byElement[c.element] || 0) + 1; });
const elementTotal = Object.values(byElement).reduce((a, b) => a + b, 0);
eq('属性计数合计等于角色总数', elementTotal, all.length);
check('六个属性都有角色', Object.keys(byElement).length === 6,
  JSON.stringify(byElement));

console.log('\n共鸣技能冷却');
const cdMap = {};
all.forEach(c => { cdMap[c.id] = c; });
const withCd = all.filter(c => Number.isFinite(c.resonanceCd));
check('已收录共鸣技能 CD 的角色至少 17 个', withCd.length >= 17,
  'actual=' + withCd.length);
const badCd = withCd.filter(c => c.resonanceCd < 0 || c.resonanceCd > 60).map(c => c.name);
eq('CD 数值都在 0-60 秒之间', badCd.length, 0);
if (badCd.length) console.log('    越界: ' + badCd.join('、'));
eq('安娜为热熔音感仪 5★', [cdMap.anna.element, cdMap.anna.weapon, cdMap.anna.rarity].join(','), 'fusion,instrument,5');
eq('露希尔为衍射佩枪 5★', [cdMap.lucielle.element, cdMap.lucielle.weapon, cdMap.lucielle.rarity].join(','), 'spectro,pistol,5');
eq('安娜 E / R CD = 12s / 25s', [cdMap.anna.resonanceCd, cdMap.anna.ultimateCd].join(','), '12,25');
eq('露希尔 E / R CD = 16s / 25s', [cdMap.lucielle.resonanceCd, cdMap.lucielle.ultimateCd].join(','), '16,25');
eq('安娜 / 露希尔版本与梯队', [cdMap.anna.version, cdMap.anna.tier, cdMap.lucielle.version, cdMap.lucielle.tier].join(','),
  '4.0,T0.5,4.0,T0');
eq('忌炎 E CD = 7s', cdMap.jiyan.resonanceCd, 7);
eq('白芷 E CD = 16s', cdMap.baizhi.resonanceCd, 16);
eq('凌阳 E CD = 0s（无冷却，需连段替换强化版）', cdMap.lingyang.resonanceCd, 0);
eq('漂泊者·衍射 E CD = 6s', cdMap['rover-spectro'].resonanceCd, 6);
eq('吟霖 E CD = 12s', cdMap.yinlin.resonanceCd, 12);

const charMap = {};
CHARACTERS.forEach(c => { charMap[c.id] = c; });
eq('CD 已写入 skills.resonance.cd', charMap.jiyan.skills.resonance.cd, 7);
eq('CD 同步到 rotation.cooldown.resonance', charMap.baizhi.rotation.cooldown.resonance, 16);
eq('灯灯 E CD = 1s（E 为形态切换）', charMap.dengdeng.skills.resonance.cd, 1);
eq('秧秧·玄翎 E CD = 0s（剑式切换）', charMap['yangyang-xuanling'].skills.resonance.cd, 0);
eq('0s CD 的技能卡显示「CD 0s」', charMap['yangyang-xuanling'].skills.resonance.cdLabel, 'CD 0s');
const noCd = vm.runInContext(`registerCharacter({
  id: 'test-no-cd', name: '测试无CD', rarity: 4, element: 'aero', weapon: 'sword'
})`, sandbox);
eq('文档未收录的角色回落默认 10s', noCd.skills.resonance.cd, 10);
eq('未收录角色不写 resonanceCd 字段', noCd.resonanceCd === undefined, true);
eq('忌炎 R CD 写入 skills.ultimate.cd', charMap.jiyan.skills.ultimate.cd, 16);
eq('R CD 同步到 rotation.cooldown.ultimate', charMap.baizhi.rotation.cooldown.ultimate, 25);
eq('协奏技能不再显示固定 CD', charMap.jiyan.skills.assist.cd, 0);
eq('协奏技能文案为切人触发', charMap.jiyan.skills.assist.cdLabel, '切人触发');
eq('状态触发的 R 显示状态触发', charMap.phrolova.skills.ultimate.cdLabel, '状态触发');

console.log('\n扩展字段（4.0 数据档案）');
const rolesOnly = vm.runInContext(`registerCharacter({
  id: 'test-roles-only', name: '测试角色', rarity: 5, element: 'fusion', weapon: 'sword',
  roles: ['sub', 'support'], systems: ['聚爆'], aliases: ['测试别名']
})`, sandbox);
check('只写 roles 也能补全 role', rolesOnly.role === 'output', 'actual=' + rolesOnly.role);
check('roles 推导展示文案', rolesOnly.role_label === '副C / 辅助', 'actual=' + rolesOnly.role_label);
check('systemTags 合并 systems', rolesOnly.systemTags.includes('聚爆'));
check('search_names 包含别名', rolesOnly.search_names.includes('测试别名'));

console.log('\n同按键多图标与定位修正');
eq('赞妮定位修正为主C', charMap.zani.role_label, '主C');
check('赞妮备注同步为主C', charMap.zani.notes.includes('主C') && !charMap.zani.notes.includes('副C'));
const brantExtras = getCharacterExtraIcons('brant');
eq('布兰特强化图标只出现在共鸣技能分区',
  brantExtras.map(row => row.key + ':' + row.action).join(),
  'resonance2:resonance,enhanced-resonance:resonance');
eq('布兰特旧图标键映射为改名后的共鸣技能文件',
  vm.runInContext("getExtraSkillIcon('brant', 'enhanced-heavy').src", sandbox), 'assets/skills/brant/enhanced-resonance.png');
const zaniExtras = getCharacterExtraIcons('zani');
eq('赞妮强化普攻不带序号', zaniExtras[0].label, '强化普攻');
eq('秧秧·玄翎移除普攻2，保留两张强化普攻', getCharacterExtraIcons('yangyang-xuanling')
  .filter(row => row.action === 'normal').map(row => row.key).join(), 'enhanced-normal1,enhanced-normal2');
eq('赞妮专属招式 4 张', zaniExtras.length, 4);
eq('赞妮强化普攻 → 普攻', zaniExtras[0].action, 'normal');
eq('赞妮强化共鸣技能 → 共鸣技能', zaniExtras[1].action, 'resonance');
eq('赞妮共鸣解放二段 → 共鸣解放', zaniExtras[2].action, 'ultimate');
eq('赞妮重斩·终夜 → 普攻', zaniExtras[3].action, 'normal');
eq('赞妮专属素材路径', zaniExtras[0].src, 'assets/skills/zani/enhanced-normal1.png');
eq('奥古斯塔多图标同键映射完整', getCharacterExtraIcons('augusta').map(x => x.action).join(','),
  'heavy,resonance,resonance,resonance,ultimate,ultimate,normal,normal');
eq('未登记角色没有专属招式', getCharacterExtraIcons('shorekeeper').length, 0);
eq('双键兼容形态（共鸣技能（普攻））同时登记普攻与共鸣技能',
  getCharacterExtraIcons('rover-aero').find(x => x.key === 'resonance2').actions.join(), 'normal,resonance');
eq('双键兼容形态（强化普攻（e））同时登记共鸣技能与普攻',
  getCharacterExtraIcons('lucielle').find(x => x.key === 'enhanced-normal1').actions.join(), 'resonance,normal');
eq('安娜专属招式 6 张 / 露希尔 5 张', getCharacterExtraIcons('anna').length + ',' + getCharacterExtraIcons('lucielle').length, '6,5');
eq('心·强化共鸣解放标签与动作（归入共鸣解放分支，不计入共鸣解放冷却）',
  (() => {
    const extra = getCharacterExtraIcons('xin').find(x => x.key === 'enhanced-resonance');
    return extra ? extra.label + '/' + extra.action : '';
  })(), '强化共鸣解放/ultimate');
const xinResonanceExtras = getCharacterExtraIcons('xin').filter(x => x.action === 'resonance');
eq('心·共鸣技能分支形态顺序与标签', xinResonanceExtras.map(x => x.label).join(), '共鸣技能2,切换形态1,强化共鸣技能');
eq('心·共鸣技能分支形态素材键与动作',
  xinResonanceExtras.map(x => x.key + ':' + x.action).join(),
  'resonance3:resonance,form-switch1:resonance,enhanced-resonance1:resonance');
eq('心·基础共鸣技能显示名为共鸣技能1',
  actionLabelFor('xin', 'resonance') + '/' + stepActionLabel({ type: 'skill', charId: 'xin', action: 'resonance' }),
  '共鸣技能1/共鸣技能1');
eq('心·强化共鸣技能标签经 stepActionLabel 生效',
  stepActionLabel({ type: 'skill', charId: 'xin', action: 'resonance', variant: 'enhanced-resonance1' }),
  '强化共鸣技能');
eq('其他角色基础共鸣技能显示名不受影响',
  actionLabelFor('camellya', 'resonance') + '/' + stepActionLabel({ type: 'skill', charId: 'camellya', action: 'resonance' }),
  '共鸣技能/共鸣技能');
check('角色动作名覆盖只登记心·共鸣技能',
  hasActionLabelOverride('xin', 'resonance') && !hasActionLabelOverride('xin', 'ultimate') &&
  !hasActionLabelOverride('camellya', 'resonance'));

console.log('\n--------------------------------------------------------');
console.log('单测总计: ' + (pass + fail) + ' 项 · 通过 ' + pass + ' · 失败 ' + fail);
if (fail) {
  console.log('失败项:');
  failures.forEach(f => console.log('  - ' + f));
  process.exit(1);
}
console.log('全部通过');
console.log('--------------------------------------------------------');
