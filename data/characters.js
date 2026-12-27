/* ============================================================
 * 鸣潮可视化排轴器 · 角色原始数据
 *
 * 63 个角色: 五星 51 + 四星 12（4.0 数据档案）
 * 字段: id / name / rarity / element / weapon / role / marks? / notes?
 * 说明: 默认值(rotation/skills/effects 等)由 character-index.js 补全
 *       版本 / 梯队 / 定位标签 / 特殊体系见文件末尾 CHARACTER_META
 *       技能冷却（E / R）统一见文件末尾 CHARACTER_CD_ROWS
 *       文档未给出 CD 时不写字段，由 character-index.js 回落默认 10s / 180s
 * 依赖: 无 (纯数据, 在 character-index.js 之前加载)
 * ============================================================ */

/* ============================================================
 * 五星角色 (按属性分组,使用标准武器名)
 * ============================================================ */
const FIVE_STAR = [

  /* ========== 气动 Aero ========== */
  { id:'jiyan',      name:'忌炎',     rarity:5, element:'aero', weapon:'longblade', role:'output',
    notes:['主力输出','重击伤害','牵引'] },
  { id:'jianxin',    name:'鉴心',     rarity:5, element:'aero', weapon:'gauntlet',  role:'buffer',
    notes:['生存治疗','牵引','伤害加深'] },
  { id:'cartethyia', name:'卡提希娅', rarity:5, element:'aero', weapon:'sword',    role:'output',
    marks:['风蚀'],
    notes:['主力输出','风蚀异常'] },
  { id:'ciaccona',   name:'夏空',     rarity:5, element:'aero', weapon:'pistol',    role:'output',
    marks:['风蚀'],
    notes:['快速协奏','气动伤害加深','风蚀异常'] },
  { id:'iuno',       name:'尤诺',     rarity:5, element:'aero', weapon:'gauntlet', role:'output',
    noAnomaly: true,
    notes:['副输出','重击伤害加深','无风蚀效应'] },
  { id:'qiuyuan',    name:'仇远',     rarity:5, element:'aero', weapon:'sword',    role:'output',
    notes:['快速协奏','重击伤害','声骸技能伤害加深'] },
  { id:'qingxiao',   name:'清宵',     rarity:5, element:'aero', weapon:'sword',    role:'output',
    marks:['集谐响应'],
    notes:['主力输出','集谐响应'] },
  { id:'sigrika',    name:'西格莉卡', rarity:5, element:'aero', weapon:'gauntlet',  role:'output',
    notes:['主力输出','牵引','声骸技能伤害'] },

  /* ========== 导电 Electro ========== */
  { id:'calcharo',   name:'卡卡罗',   rarity:5, element:'electro', weapon:'longblade', role:'output',
    notes:['主力输出'] },
  { id:'yinlin',     name:'吟霖',     rarity:5, element:'electro', weapon:'instrument', role:'output',
    notes:['副C','协同攻击','导电伤害加深'] },
  { id:'xiangliyao', name:'相里要',   rarity:5, element:'electro', weapon:'gauntlet',  role:'output',
    notes:['主力输出','共鸣解放伤害'] },
  { id:'augusta',    name:'奥古斯塔', rarity:5, element:'electro', weapon:'longblade', role:'output',
    noAnomaly: true,
    notes:['主力输出','重击伤害','导电直伤','无电磁效应'] },
  { id:'rebecca',    name:'丽贝卡',   rarity:5, element:'electro', weapon:'pistol',    role:'output',
    marks:['骇破'],
    aliases:['蕾贝卡'],
    notes:['快速协奏','普攻伤害','重击伤害加深','骇破响应'] },
  { id:'xin',        name:'心',       rarity:5, element:'electro', weapon:'instrument', role:'output',
    marks:['同奏','电磁'],
    notes:['主力输出','协同攻击','同奏机制','电磁异常','共鸣技能伤害','模态切换'] },
  { id:'suoming',    name:'锁暝',     rarity:5, element:'electro', weapon:'sword',    role:'output',
    noAnomaly: true,
    marks:['同奏'],
    notes:['快速协奏','普攻伤害','同奏机制','导电伤害加深','共鸣技能伤害加深','无电磁效应'] },

  /* ========== 热熔 Fusion ========== */
  { id:'jingran',    name:'景燃',     rarity:5, element:'fusion', weapon:'longblade', role:'output',
    notes:['主力输出','重击伤害','热熔伤害','生命值转模'] },
  { id:'encore',     name:'安可',     rarity:5, element:'fusion', weapon:'instrument', role:'output',
    notes:['主力输出'] },
  { id:'changli',    name:'长离',     rarity:5, element:'fusion', weapon:'sword',    role:'output',
    notes:['主力输出','共鸣技能伤害','热熔伤害加深'] },
  { id:'brant',      name:'布兰特',   rarity:5, element:'fusion', weapon:'sword',     role:'output',
    notes:['主力输出','生存治疗','护盾','共鸣解放伤害'] },
  { id:'aemeath',    name:'爱弥斯',   rarity:5, element:'fusion', weapon:'sword',    role:'output',
    marks:['震谐响应','聚爆'],
    notes:['主力输出','共鸣解放伤害','震谐响应','聚爆异常'] },
  { id:'denia',      name:'达妮娅',   rarity:5, element:'fusion', weapon:'instrument', role:'output',
    marks:['集谐响应','聚爆'],
    notes:['快速协奏','共鸣解放伤害','牵引','聚爆异常','集谐响应'] },
  { id:'galbrena',   name:'嘉贝莉娜', rarity:5, element:'fusion', weapon:'pistol',    role:'output',
    notes:['主力输出','声骸技能伤害','热熔伤害加深'] },
  { id:'lupa',       name:'露帕',     rarity:5, element:'fusion', weapon:'longblade', role:'output',
    notes:['主力输出','共鸣解放伤害'] },
  { id:'mornye',     name:'莫宁',     rarity:5, element:'fusion', weapon:'longblade', role:'buffer',
    marks:['震谐响应','集谐响应'],
    notes:['生存治疗','伤害加深','震谐/集谐响应'] },
  { id:'anna',       name:'安娜',     rarity:5, element:'fusion', weapon:'instrument', role:'output',
    marks:['震谐响应','恒谐响应'],
    notes:['副C','伤害加深','普攻伤害加深','谐度破坏增幅'] },

  /* ========== 冷凝 Glacio ========== */
  { id:'lingyang',   name:'凌阳',     rarity:5, element:'glacio', weapon:'gauntlet',  role:'output',
    notes:['主力输出'] },
  { id:'carlotta',   name:'珂莱塔',   rarity:5, element:'glacio', weapon:'pistol',    role:'output',
    notes:['主力输出','共鸣技能伤害'] },
  { id:'zhezhi',     name:'折枝',     rarity:5, element:'glacio', weapon:'instrument', role:'output',
    notes:['副C','协同攻击','冷凝伤害加深'] },
  { id:'suisui',     name:'穗穗',     rarity:5, element:'glacio', weapon:'instrument', role:'buffer',
    notes:['生存治疗','伤害加深'] },
  { id:'luosela',    name:'洛瑟菈',   rarity:5, element:'glacio', weapon:'instrument', role:'output',
    marks:['霜渐'],
    notes:['快速协奏','普攻伤害','声骸技能伤害','霜渐异常'] },
  { id:'feixue',     name:'绯雪',     rarity:5, element:'glacio', weapon:'sword', role:'output',
    marks:['霜渐'],
    notes:['主力输出','共鸣解放伤害','霜渐异常'] },

  /* ========== 湮灭 Havoc ========== */
  { id:'camellya',   name:'椿',       rarity:5, element:'havoc', weapon:'sword',    role:'output',
    notes:['主力输出','普攻伤害','湮灭伤害加深'] },
  { id:'roccia',     name:'洛可可',   rarity:5, element:'havoc', weapon:'gauntlet',  role:'output',
    notes:['副C','重击伤害','牵引'] },
  { id:'cantarella', name:'坎特蕾拉', rarity:5, element:'havoc', weapon:'instrument', role:'buffer',
    notes:['生存治疗','协同攻击','湮灭伤害加深'] },
  { id:'phrolova',   name:'弗洛洛',   rarity:5, element:'havoc', weapon:'instrument', role:'output',
    notes:['主力输出','共鸣技能伤害'] },
  { id:'chisa',      name:'千咲',     rarity:5, element:'havoc', weapon:'longblade', role:'output',
    marks:['虚湮'],
    notes:['生存治疗','共鸣解放伤害','虚湮效应'] },
  { id:'yangyang-xuanling', name:'秧秧·玄翎', rarity:5, element:'havoc', weapon:'sword', role:'output',
    marks:['虚湮'],
    notes:['站场重击主C','虚湮异常','牵引'] },

  /* ========== 衍射 Spectro ========== */
  { id:'phoebe',     name:'菲比',     rarity:5, element:'spectro', weapon:'instrument', role:'output',
    marks:['光噪'],
    notes:['主力输出','光噪异常','衍射伤害'] },
  { id:'jinhsi',     name:'今汐',     rarity:5, element:'spectro', weapon:'longblade', role:'output',
    marks:['同奏'],
    notes:['主力输出','共鸣技能伤害','可响应同奏'] },
  { id:'verina',     name:'维里奈',   rarity:5, element:'spectro', weapon:'instrument', role:'buffer',
    notes:['生存治疗','协同攻击','伤害加深'] },
  { id:'shorekeeper', name:'守岸人',  rarity:5, element:'spectro', weapon:'instrument', role:'buffer',
    noAnomaly: true,
    notes:['辅助','生存治疗','暴击/暴伤增益','无光噪效应'] },
  { id:'luhess',     name:'陆·赫斯', rarity:5, element:'spectro', weapon:'gauntlet', role:'output',
    marks:['集谐响应'],
    notes:['主力输出','普攻伤害','集谐响应'] },
  { id:'lynas',      name:'琳奈',     rarity:5, element:'spectro', weapon:'pistol', role:'output',
    marks:['震谐响应','集谐响应'],
    notes:['快速协奏','伤害加深','震谐/集谐响应'] },
  { id:'lili',       name:'莉莉',     rarity:5, element:'spectro', weapon:'pistol', role:'buffer',
    notes:['辅助','生存治疗','牵引','伤害加深'] },
  { id:'lucy',       name:'露西',     rarity:5, element:'spectro', weapon:'pistol', role:'output',
    marks:['骇破'],
    notes:['主力输出','重击伤害','骇破响应','联动限定'] },
  { id:'zani',       name:'赞妮',     rarity:5, element:'spectro', weapon:'gauntlet', role:'output',
    marks:['光噪'],
    notes:['主C','协同攻击','光噪异常','衍射伤害加深'] },
  { id:'lucielle',   name:'露希尔',   rarity:5, element:'spectro', weapon:'pistol', role:'buffer',
    marks:['震谐响应','恒谐响应'],
    notes:['生存治疗','伤害加深','震谐/恒谐响应','偏谐值累积效率'] },

  /* ========== 漂泊者 (五星,迅刀) ========== */
  { id:'rover-spectro', name:'漂泊者·衍射', rarity:5, element:'spectro', weapon:'sword', role:'output',
    marks:['光噪'],
    notes:['快速协奏','凝滞','光噪异常'] },
  { id:'rover-havoc',   name:'漂泊者·湮灭', rarity:5, element:'havoc', weapon:'sword', role:'output',
    notes:['主力输出'] },
  { id:'rover-aero',    name:'漂泊者·气动', rarity:5, element:'aero', weapon:'sword', role:'buffer',
    marks:['风蚀'],
    notes:['生存治疗','共鸣技能伤害','风蚀异常'] },
  { id:'rover-electro', name:'漂泊者·导电', rarity:5, element:'electro', weapon:'sword', role:'output',
    marks:['电磁'],
    notes:['快速协奏','共鸣技能伤害','电磁异常'] }
];

/* ============================================================
 * 四星角色
 * ============================================================ */
const FOUR_STAR = [

  /* ----- 气动 Aero ----- */
  { id:'yangyang', name:'秧秧',   rarity:4, element:'aero', weapon:'sword',    role:'buffer',
    notes:['快速协奏','牵引'] },
  { id:'qiushui',  name:'秋水',   rarity:4, element:'aero', weapon:'pistol',    role:'output',
    notes:['副C','气动伤害加深'] },

  /* ----- 冷凝 Glacio ----- */
  { id:'baizhi', name:'白芷', rarity:4, element:'glacio', weapon:'instrument', role:'buffer',
    notes:['生存治疗','协同攻击','伤害加成'] },
  { id:'sanhua', name:'散华', rarity:4, element:'glacio', weapon:'sword', role:'output',
    notes:['快速协奏','普攻伤害加深'] },
  { id:'youhu',  name:'釉瑚', rarity:4, element:'glacio', weapon:'gauntlet', role:'output',
    notes:['生存治疗','协同攻击','共振度削减'] },

  /* ----- 热熔 Fusion ----- */
  { id:'chixia',  name:'炽霞',   rarity:4, element:'fusion', weapon:'pistol', role:'output',
    notes:['主力输出'] },
  { id:'motefei', name:'莫特斐', rarity:4, element:'fusion', weapon:'pistol', role:'output',
    notes:['副C','协同攻击','重击伤害加深'] },

  /* ----- 导电 Electro ----- */
  { id:'yuanwu',   name:'渊武', rarity:4, element:'electro', weapon:'gauntlet', role:'output',
    notes:['防御型辅助','协同攻击','抗打断'] },
  { id:'dengdeng', name:'灯灯', rarity:4, element:'electro', weapon:'longblade', role:'output',
    notes:['主力输出'] },
  { id:'buling',   name:'卜灵', rarity:4, element:'electro', weapon:'instrument', role:'buffer',
    marks:['电磁'],
    notes:['生存治疗','伤害加深','电磁异常'] },

  /* ----- 湮灭 Havoc ----- */
  { id:'danjin', name:'丹瑾', rarity:4, element:'havoc', weapon:'sword', role:'output',
    notes:['快速协奏','湮灭伤害加深'] },
  { id:'taoqi',  name:'桃祈', rarity:4, element:'havoc', weapon:'longblade', role:'output',
    notes:['生存辅助','护盾'] }
];

/* ============================================================
 * 角色元数据（对应《角色数据》4.0 档案）
 *
 * 字段: version / tier / roles / systems / forms / roleLabel
 *   version   实装版本（角色档案 README 角色表）
 *   tier      3.8 配队梯队（配队总览 · 全角色适配度星级榜）
 *   roles     main 主C / sub 副C / support 辅助 / healer 治疗
 *   systems   特殊体系（异常效应 / 声骸 / 同奏 / 偏谐 / 形态）
 *   forms     双形态名称（单形态不写）
 *   roleLabel 展示定位（仅在默认推导不够准确时覆盖）
 *
 * 在脚本末尾合并，FIVE_STAR / FOUR_STAR 对外仍是完整对象。
 * ============================================================ */
const CHARACTER_META = {
  /* ---------- 气动 ---------- */
  jiyan:              { version:'1.0', tier:'T2',   roles:['main'], systems:['重击'] },
  jianxin:            { version:'1.0', tier:'T3',   roles:['support', 'healer'], systems:['护盾', '牵引'] },
  cartethyia:         { version:'2.4', tier:'T0.5', roles:['main'], systems:['风蚀效应'], forms:['卡提希娅', '芙露德莉斯'] },
  ciaccona:           { version:'2.3', tier:'T1',   roles:['sub', 'support'], systems:['风蚀效应', '光噪效应', '协同攻击'] },
  iuno:               { version:'2.6', tier:'T0.5', roles:['sub', 'main'], systems:['重击', '治疗'] },
  qiuyuan:            { version:'2.7', tier:'T0.5', roles:['main'], systems:['声骸技能'] },
  qingxiao:           { version:'3.6', tier:'T0',   roles:['main'], systems:['集谐', '偏谐值'] },
  sigrika:            { version:'3.2', tier:'T0.5', roles:['main'], systems:['声骸技能', '牵引'] },
  yangyang:           { version:'1.0', tier:'T3',   roles:['support'], systems:['牵引', '回能'] },
  qiushui:            { version:'1.0', tier:'T3',   roles:['sub'], systems:['滞空'] },

  /* ---------- 导电 ---------- */
  calcharo:           { version:'1.0', tier:'T3',   roles:['main'] },
  yinlin:             { version:'1.0', tier:'T3',   roles:['sub'], systems:['协同攻击'] },
  xiangliyao:         { version:'1.2', tier:'T3',   roles:['main'] },
  yuanwu:             { version:'1.0', tier:'T3',   roles:['sub', 'support'], systems:['协同攻击', '破韧'] },
  dengdeng:           { version:'1.4', tier:'T3',   roles:['sub'], systems:['双形态'] },
  buling:             { version:'2.8', tier:'T1',   roles:['healer', 'support'], systems:['电磁效应', '治疗'] },
  augusta:            { version:'2.6', tier:'T1',   roles:['main'], systems:['重击'] },
  rebecca:            { version:'3.4', tier:'T0.5', roles:['sub', 'support'], systems:['骇破', '重击'] },
  'rover-electro':    { version:'3.5', tier:'T1',   roles:['sub', 'support'], systems:['电磁效应', '多属性'] },
  xin:                { version:'3.7', tier:'T0',   roles:['main'], systems:['电磁效应', '同奏'], forms:['应世相', '照世相'] },
  suoming:            { version:'3.7', tier:'T0.5', roles:['sub', 'main'], systems:['同奏'] },

  /* ---------- 热熔 ---------- */
  jingran:            { version:'3.6', tier:'T0',   roles:['main'], systems:['重击', '生命转模'] },
  encore:             { version:'1.0', tier:'T3',   roles:['main'] },
  changli:            { version:'1.1', tier:'T2',   roles:['main'], systems:['心眼'] },
  brant:              { version:'2.1', tier:'T2',   roles:['main', 'support', 'healer'], systems:['治疗', '护盾'] },
  aemeath:            { version:'3.1', tier:'T0',   roles:['main'], systems:['聚爆效应', '震谐'], forms:['爱弥斯', '机兵'] },
  denia:              { version:'3.3', tier:'T0',   roles:['sub', 'main'], systems:['聚爆效应', '集谐'], forms:['布景之形', '幻灭之形'] },
  galbrena:           { version:'2.7', tier:'T1',   roles:['main'], systems:['声骸技能', '重击'] },
  lupa:               { version:'2.4', tier:'T0.5', roles:['main'], systems:['热熔增幅'] },
  mornye:             { version:'3.0', tier:'T0',   roles:['support', 'healer'], systems:['震谐', '集谐', '治疗'] },
  anna:               { version:'4.0', tier:'T0.5', roles:['sub', 'support'], systems:['震谐', '恒谐', '普攻增幅'], forms:['恒谐', '震谐'] },
  chixia:             { version:'1.0', tier:'T3',   roles:['main', 'sub'] },
  motefei:            { version:'1.0', tier:'T2',   roles:['sub'], systems:['协同攻击'] },

  /* ---------- 冷凝 ---------- */
  lingyang:           { version:'1.0', tier:'T3',   roles:['main'], systems:['行狮'] },
  carlotta:           { version:'2.0', tier:'T2',   roles:['main'] },
  zhezhi:             { version:'1.2', tier:'T3',   roles:['sub'], systems:['协同攻击'] },
  suisui:             { version:'3.5', tier:'T0',   roles:['healer', 'support'], systems:['异常效应上限', '治疗'] },
  luosela:            { version:'3.4', tier:'T0.5', roles:['sub', 'support'], systems:['霜渐效应', '声骸技能'] },
  feixue:             { version:'3.3', tier:'T0',   roles:['main'], systems:['霜渐效应', '虚湮效应'], forms:['常世身', '预求身'] },
  baizhi:             { version:'1.0', tier:'T2',   roles:['healer', 'support'], systems:['治疗', '协同攻击'] },
  sanhua:             { version:'1.0', tier:'T1',   roles:['sub'], systems:['普攻增幅'] },
  youhu:              { version:'1.3', tier:'T3',   roles:['sub', 'support', 'healer'], systems:['协同攻击', '增益', '治疗'] },

  /* ---------- 湮灭 ---------- */
  camellya:           { version:'1.4', tier:'T2',   roles:['main'], systems:['普攻'] },
  roccia:             { version:'2.0', tier:'T3',   roles:['sub'], systems:['牵引'] },
  cantarella:         { version:'2.2', tier:'T2',   roles:['sub'], systems:['声骸技能', '治疗'] },
  phrolova:           { version:'2.5', tier:'T0.5', roles:['main'], systems:['声骸技能', '召唤'] },
  chisa:              { version:'2.8', tier:'T0',   roles:['sub', 'main', 'support', 'healer'], systems:['虚湮效应', '异常效应上限', '治疗'] },
  'yangyang-xuanling':{ version:'3.5', tier:'T0',   roles:['main'], systems:['虚湮效应'] },
  danjin:             { version:'1.0', tier:'T3',   roles:['main'], systems:['普攻'] },
  taoqi:              { version:'1.0', tier:'T3',   roles:['sub', 'support'], systems:['护盾', '防御转模'] },
  'rover-havoc':      { version:'1.0', tier:'T3',   roles:['main'] },

  /* ---------- 衍射 ---------- */
  phoebe:             { version:'2.1', tier:'T1',   roles:['main', 'sub'], systems:['光噪效应'], forms:['赦罪', '告解'] },
  jinhsi:             { version:'1.1', tier:'T2',   roles:['main'], systems:['同奏'] },
  verina:             { version:'1.0', tier:'T0.5', roles:['healer', 'support'], systems:['协同攻击', '治疗'] },
  shorekeeper:        { version:'1.3', tier:'T0',   roles:['support', 'healer'], systems:['暴击增益', '治疗'] },
  luhess:             { version:'3.1', tier:'T0.5', roles:['main'], systems:['集谐'] },
  lynas:              { version:'3.0', tier:'T0',   roles:['sub', 'support'], systems:['震谐', '集谐'], forms:['震谐', '集谐'] },
  lili:               { version:'3.8', tier:'T0',   roles:['healer', 'support'], systems:['牵引', '治疗'] },
  lucy:               { version:'3.4', tier:'T1',   roles:['main'], systems:['骇破'] },
  zani:               { version:'2.3', tier:'T1',   roles:['main'], systems:['光噪效应', '协同攻击'] },
  lucielle:           { version:'4.0', tier:'T0',   roles:['healer', 'support'], systems:['震谐', '恒谐', '偏谐值', '治疗'] },
  'rover-spectro':    { version:'1.0', tier:'T2',   roles:['sub', 'support'], systems:['光噪效应'] },
  'rover-aero':       { version:'2.2', tier:'T2',   roles:['support', 'healer'], systems:['风蚀效应', '治疗'] }
};

[FIVE_STAR, FOUR_STAR].forEach(list => {
  list.forEach(char => {
    const meta = CHARACTER_META[char.id];
    if (meta) Object.assign(char, meta);
  });
});

/* ============================================================
 * 技能冷却（秒）
 *
 * 来源: 《角色数据》4.0 档案每个角色文档的「冷却时间（CD）」。
 * 行格式: [id, 共鸣技能 E, 共鸣解放 R, E 标签?, R 标签?]
 *   null       文档写「页面未标注」→ 不写字段，回落默认 10s（文档已标注）
 *   标签       覆盖技能卡上的默认「CD xs」文案，如「未标注」「状态触发」
 *   多形态角色 取基础形态 / 共用的冷却，其余形态写在 角色数据.md 的备注里
 * ============================================================ */
const CHARACTER_CD_ROWS = [
  /* ---------- 气动 ---------- */
  ['jiyan', 7, 16],
  ['jianxin', 12, 20],
  ['cartethyia', 14, 25],
  ['ciaccona', 10, 20],
  ['iuno', 6, 25],
  ['qiuyuan', 14, 25],
  ['qingxiao', 20, 25],
  ['sigrika', 10, 25],
  ['yangyang', 10, 16],
  ['qiushui', 10, 20],
  ['rover-aero', 3, 24],

  /* ---------- 导电 ---------- */
  ['calcharo', 10, 20],
  ['yinlin', 12, 16],
  ['xiangliyao', 5, 25],
  ['augusta', 15, 25],
  ['rebecca', 1, 25],
  ['xin', 12, 25],
  ['suoming', 8, 25],
  ['yuanwu', 3, 20],
  ['dengdeng', 1, 20],
  ['buling', 15, 24],
  ['rover-electro', 10, 25],

  /* ---------- 热熔 ---------- */
  ['jingran', 15, 25],
  ['encore', 10, 16],
  ['changli', 12, 20, '充能 12s'],
  ['brant', 4, 24],
  ['aemeath', 1, 25],
  ['denia', 20, 25],
  ['galbrena', 5, 25],
  ['lupa', 12, 20],
  ['mornye', 5, 25],
  ['anna', 12, 25],
  ['chixia', 9, 20],
  ['motefei', 14, 20],

  /* ---------- 冷凝 ---------- */
  ['lingyang', 0, 20],
  ['carlotta', 14, 25],
  ['zhezhi', 6, 25],
  ['suisui', 6, 25],
  ['luosela', 16, 25],
  ['feixue', 20, 25],
  ['baizhi', 16, 25],
  ['sanhua', 10, 16],
  ['youhu', 15, 25],

  /* ---------- 湮灭 ---------- */
  ['camellya', 4, 25],
  ['roccia', 10, 20],
  ['cantarella', 6, 25],
  ['phrolova', 12, 0, null, '状态触发'],
  ['chisa', 12, 25],
  ['yangyang-xuanling', 0, 25],
  ['rover-havoc', 12, 16],
  ['danjin', 0, 16],
  ['taoqi', 15, 16],

  /* ---------- 衍射 ---------- */
  ['phoebe', 12, 25],
  ['jinhsi', 3, 24],
  ['verina', 12, 25],
  ['shorekeeper', 16, 25],
  ['luhess', 8, 25],
  ['lynas', 6, 25],
  ['lili', 13, 25],
  ['lucy', 15, 25],
  ['zani', 5, 25],
  ['lucielle', 16, 25],
  ['rover-spectro', 6, 20]
];

const CHARACTER_CDS = {};
CHARACTER_CD_ROWS.forEach(([id, resonance, ultimate, resonanceLabel, ultimateLabel]) => {
  CHARACTER_CDS[id] = { resonance, ultimate, resonanceLabel, ultimateLabel };
});

[FIVE_STAR, FOUR_STAR].forEach(list => {
  list.forEach(char => {
    const cd = CHARACTER_CDS[char.id];
    if (!cd) return;
    if (Number.isFinite(cd.resonance)) char.resonanceCd = cd.resonance;
    if (Number.isFinite(cd.ultimate)) char.ultimateCd = cd.ultimate;
    if (cd.resonanceLabel) char.resonanceCdLabel = cd.resonanceLabel;
    if (cd.ultimateLabel) char.ultimateCdLabel = cd.ultimateLabel;
  });
});
