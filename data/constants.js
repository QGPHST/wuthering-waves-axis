/* ============================================================
 * 鸣潮可视化排轴器 · 常量与展示映射
 *
 * 内容: 元素/武器/动作的标签、颜色、排序，以及素材路径工具
 * 依赖: 无 (必须最先加载)
 * ============================================================ */

/* ---------- 属性颜色 ---------- */
const ELEMENT_COLOR = {
  aero:    '#7ed957',   // 气动 - 绿
  electro: '#4a9eff',   // 导电 - 蓝
  fusion:  '#ff6b35',   // 热熔 - 橙红
  glacio:  '#00d4ff',   // 冷凝 - 冰蓝
  havoc:   '#a855f7',   // 湮灭 - 紫
  spectro: '#eed25e',   // 衍射 - 淡黄
  neutral: '#9090a0'
};

/* 属性文字色: 衍射是淡黄色, 浅色主题下用深一档的金色保证可读,
 * 深色主题用亮黄色; 具体值由主题变量 --spectro-ink 提供。
 * 背景 / 边框 / 导出图片等需要具体色值的地方继续用 ELEMENT_COLOR。 */
function elementInkColor(element) {
  if (element === 'spectro') return 'var(--spectro-ink, #a87c12)';
  return ELEMENT_COLOR[element] || ELEMENT_COLOR.neutral;
}

const ELEMENT_LABEL = {
  aero:    '气动',
  electro: '导电',
  fusion:  '热熔',
  glacio:  '冷凝',
  havoc:   '湮灭',
  spectro: '衍射'
};

/* 属性图标：原版白色字形，用于浅色主题的黑底图标块 */
const ELEMENT_ICON_PATH = {
  aero:    'assets/icons/elements/aero.png',
  electro: 'assets/icons/elements/electro.png',
  fusion:  'assets/icons/elements/fusion.png',
  glacio:  'assets/icons/elements/glacio.png',
  havoc:   'assets/icons/elements/havoc.png',
  spectro: 'assets/icons/elements/spectro.png'
};

/* 属性图标浅色_128（白色字形 + 彩色光晕），用于深色主题的白底图标块 */
const ELEMENT_ICON_LIGHT_PATH = {
  aero:    'assets/icons/elements/light/aero.png',
  electro: 'assets/icons/elements/light/electro.png',
  fusion:  'assets/icons/elements/light/fusion.png',
  glacio:  'assets/icons/elements/light/glacio.png',
  havoc:   'assets/icons/elements/light/havoc.png',
  spectro: 'assets/icons/elements/light/spectro.png'
};

/* 键帽提示图标：左键 / E / R / 切人 1·2·3 / 空格 / 左 Shift 用键帽素材，其余键继续显示文字 */
const KEY_ICON_PATH = {
  Mouse0: 'assets/icons/keys/mouse-left.png',
  KeyE:   'assets/icons/keys/key-e.png',
  KeyR:   'assets/icons/keys/key-r.png',
  Digit1: 'assets/icons/keys/key-1.png',
  Digit2: 'assets/icons/keys/key-2.png',
  Digit3: 'assets/icons/keys/key-3.png',
  Space:  'assets/icons/keys/key-space.png',
  ShiftLeft: 'assets/icons/keys/key-shift.png'
};

// 单个按键命中映射即用图标；多键容错（如闪避 ShiftLeft + Mouse2）取首个命中映射的键；
// 组合键（Ctrl+E）与其它键返回 null，继续显示文字
function resolveKeyIcon(input) {
  const list = Array.isArray(input) ? input : (input ? [input] : []);
  for (const spec of list) {
    if (typeof spec === 'string' && KEY_ICON_PATH[spec]) return KEY_ICON_PATH[spec];
  }
  return null;
}

const ACTION_LABEL = {
  normal:    '普攻',
  heavy:     '重击',
  dodge:     '闪避',
  jump:      '跳跃',
  resonance: '共鸣技能',
  assist:    '协奏',
  echo:      '声骸技能',
  ultimate:  '共鸣解放'
};

const WEAPON_LABEL = {
  longblade:   '长刃',
  sword:       '迅刀',
  pistol:      '佩枪',
  gauntlet:    '臂铠',
  instrument:  '音感仪'
};

/* 武器分类顺序（侧栏「武器」分组与筛选项共用） */
const WEAPON_ORDER = ['longblade', 'sword', 'pistol', 'gauntlet', 'instrument'];

/* 武器类型图标（白色轮廓符号，透明底 128×128；五类武器通用） */
const WEAPON_ICON_PATH = {
  longblade:  'assets/icons/weapons/longblade.png',
  sword:      'assets/icons/weapons/sword.png',
  pistol:     'assets/icons/weapons/pistol.png',
  gauntlet:   'assets/icons/weapons/gauntlet.png',
  instrument: 'assets/icons/weapons/instrument.png'
};

/* 定位: output = 站场输出, buffer = 辅助 / 共鸣节点 */
const ROLE_LABEL = {
  output: '输出核心',
  buffer: '辅助/共鸣节点'
};

/* ---------- 元素顺序(侧边栏展示顺序) ---------- */
const ELEMENT_ORDER = ['aero', 'electro', 'fusion', 'glacio', 'havoc', 'spectro'];

/* ---------- 素材路径 ----------
 * 头像: assets/avatars/{id}.png (61/61 已收录)
 * 技能图标: assets/skills/{id}/{key}.png (63 个角色有目录, normal 63/63, echo 61/63; 缺图回退动作图标)
 * 重击默认复用普攻图标 + 界面角标区分；有独立重击素材的角色在 CHARACTER_ACTION_ICONS 登记
 */
const SKILL_ICON_ACTION = {
  normal:    'normal',
  heavy:     'normal',
  resonance: 'resonance',
  echo:      'echo',
  assist:    'assist',
  ultimate:  'ultimate'
};

/* 角色专属动作图标覆盖（标准动作键 → 实际素材文件名）
 * 目前仅奥古斯塔有独立重击素材 heavy.png；未登记的角色仍走 SKILL_ICON_ACTION
 */
const CHARACTER_ACTION_ICONS = {
  augusta: {
    heavy: 'heavy'
  }
};

function getAvatarPath(id) {
  return `assets/avatars/${id}.png`;
}

// 角色专属技能素材（标准 5 件套之外的多形态 / 强化招式）
function getSkillAssetPath(id, key) {
  return key ? `assets/skills/${id}/${key}.png` : null;
}

function getSkillIconPath(id, action) {
  // 标准动作走映射；circuit / outro / passive1 / passive2 等扩展图标直接用同名文件
  const override = CHARACTER_ACTION_ICONS[id] && CHARACTER_ACTION_ICONS[id][action];
  const key = override || SKILL_ICON_ACTION[action] || action;
  return key ? getSkillAssetPath(id, key) : null;
}

/* 角色专属多形态招式图标（同按键多图标）
 * 行格式: [素材键, 显示名, 基础动作]，文件位于 assets/skills/{id}/{素材键}.png
 * 基础动作必须是 ACTION_LABEL 里的动作名（normal / heavy / resonance / echo / ultimate / dodge / jump）：
 *   - 决定步骤使用的按键、默认时长、冷却与模拟口径（多个素材可共用同一个基础动作）
 *   - 需要同时兼容两个按键时写成数组，如 ['normal', 'resonance']：第一项是默认基础动作，
 *     工作区技能分支 / 右键更换图标会在两个动作下都提供该形态（源文件名带（普攻）/（e）等标记）
 *   - 详情面板「其他图标」与工作区技能栏都会按此表自动生成可加入轴的卡片
 * 以后新增角色只需在这里追加行，不需要改渲染 / 插入逻辑；未登记或非动作图标不再显示。
 */
const CHARACTER_EXTRA_ICONS = {
  zani: [
    ['enhanced-normal1',   '强化普攻',      'normal'],
    ['enhanced-resonance', '强化共鸣技能',  'resonance'],
    ['ultimate2',          '共鸣解放二段',  'ultimate'],
    ['heavy-finale',       '重斩·终夜',     'normal']
  ],
  augusta: [
    ['enhanced-heavy', '强化重击', 'heavy'],
    ['resonance2', '强化共鸣技能1', 'resonance'],
    ['resonance3', '强化共鸣技能2', 'resonance'],
    ['enhanced-resonance3', '强化共鸣技能3', 'resonance'],
    ['ultimate2', '共鸣解放二段', 'ultimate'],
    ['ultimate3', '共鸣解放三段', 'ultimate'],
    ['ultimate-normal', '共鸣解放普攻', 'normal'],
    ['rising-punch', '升拳', 'normal']
  ],
  jiyan: [
    ['enhanced-ultimate', '强化共鸣解放', 'ultimate']
  ],
  cartethyia: [
    ['enhanced-resonance1', '强化共鸣技能1', 'resonance'],
    ['enhanced-resonance2', '强化共鸣技能2', 'resonance'],
    ['ultimate2', '共鸣解放二段', 'ultimate'],
    ['form-switch', '切换形态', 'ultimate']
  ],
  iuno: [
    ['resonance2', '共鸣技能二段', 'resonance'],
    ['resonance3', '共鸣技能三段', 'resonance'],
    ['form-switch1', '切换形态1', 'resonance'],
    ['enhanced-resonance', '强化共鸣技能', 'resonance'],
    ['enhanced-heavy', '强化重击', 'heavy'],
    ['form-switch2', '切换形态2', 'jump']
  ],
  qiuyuan: [
    ['resonance2', '共鸣技能二段', 'resonance'],
    ['resonance3', '共鸣技能三段', 'resonance'],
    ['special-normal', '特殊普攻', 'normal']
  ],
  qingxiao: [
    ['resonance2', '共鸣技能二段', 'resonance'],
    ['enhanced-resonance', '强化共鸣技能', 'resonance'],
    ['enhanced-normal', '强化普攻', 'normal'],
    ['enhanced-heavy1', '强化重击1', 'heavy'],
    ['enhanced-heavy2', '强化重击2', 'heavy']
  ],
  sigrika: [
    ['enhanced-resonance1', '强化共鸣技能1', 'resonance'],
    ['enhanced-resonance2', '强化共鸣技能2', 'resonance'],
    ['enhanced-resonance3', '强化共鸣技能3', 'resonance'],
    ['enhanced-heavy1', '强化重击1', 'heavy'],
    ['enhanced-heavy2', '强化重击2', 'heavy']
  ],
  calcharo: [
    ['resonance2', '共鸣技能二段', 'resonance']
  ],
  xiangliyao: [
    ['enhanced-resonance1', '强化共鸣技能1', 'resonance'],
    ['enhanced-resonance2', '强化共鸣技能2', 'resonance']
  ],
  rebecca: [
    ['resonance2', '共鸣技能二段', 'resonance'],
    ['ultimate2', '共鸣解放二段', 'ultimate'],
    ['normal2', '普攻2', 'normal'],
    ['ultimate-heavy', '共鸣解放重击', 'heavy'],
    ['enhanced-heavy1', '强化重击1', 'heavy'],
    ['enhanced-heavy2', '强化重击2', 'heavy'],
    ['dodge1', '闪避1', 'dodge'],
    ['dodge2', '闪避2', 'dodge']
  ],
  xin: [
    ['resonance3', '共鸣技能2', 'resonance'],
    ['form-switch1', '切换形态1', 'resonance'],
    ['enhanced-resonance', '强化共鸣解放', 'ultimate'],
    ['enhanced-resonance1', '强化共鸣技能', 'resonance'],
    ['form-switch2', '切换形态2', 'ultimate'],
    ['normal2', '普攻2', 'normal'],
    ['normal3', '普攻3', 'normal'],
    ['normal4', '普攻4', 'normal'],
    ['enhanced-heavy1', '强化重击1', 'heavy'],
    ['enhanced-heavy2', '强化重击2', 'heavy']
  ],
  suoming: [
    ['enhanced-resonance1', '强化共鸣技能1', 'resonance'],
    ['enhanced-resonance2', '强化共鸣技能2', ['normal', 'resonance']]
  ],
  jingran: [
    ['resonance2', '共鸣技能二段', 'resonance'],
    ['enhanced-normal', '强化普攻', 'normal'],
    ['enhanced-heavy1', '强化重击1', 'heavy'],
    ['enhanced-heavy2', '强化重击2', 'heavy']
  ],
  encore: [
    ['enhanced-resonance', '强化共鸣技能', 'resonance'],
    ['enhanced-heavy', '强化重击', 'heavy']
  ],
  brant: [
    ['resonance2', '共鸣技能二段', 'resonance'],
    ['enhanced-resonance', '强化共鸣技能', 'resonance']
  ],
  aemeath: [
    ['form-switch1', '切换形态1', 'resonance'],
    ['form-switch2', '切换形态2', 'resonance'],
    ['combo-thrust-fusion', '合击·突刺·兵装融合', 'resonance'],
    ['combo-thrust-dawn', '合击·突刺·启明之音', 'resonance'],
    ['enhanced-resonance1', '强化共鸣技能1', 'resonance'],
    ['enhanced-resonance2', '强化共鸣技能2', 'resonance'],
    ['ultimate2', '共鸣解放二段', 'ultimate'],
    ['enhanced-heavy1', '强化重击1', 'heavy'],
    ['enhanced-heavy2', '强化重击2', 'heavy']
  ],
  denia: [
    ['enhanced-resonance', '强化共鸣技能', 'resonance'],
    ['enhanced-resonance1', '强化共鸣技能1', 'resonance'],
    ['enhanced-resonance2', '强化共鸣技能2', 'resonance'],
    ['ultimate2', '共鸣解放二段', 'ultimate']
  ],
  galbrena: [
    ['enhanced-resonance', '强化共鸣技能', 'resonance'],
    ['enhanced-normal', '强化普攻', 'normal']
  ],
  lupa: [
    ['resonance2', '共鸣技能二段', 'resonance'],
    ['enhanced-resonance1', '强化共鸣技能1', 'resonance'],
    ['enhanced-resonance2', '强化共鸣技能2', 'resonance']
  ],
  mornye: [
    ['resonance2', '共鸣技能二段', 'resonance'],
    ['normal2', '普攻2', 'normal'],
    ['enhanced-heavy1', '强化重击1', 'heavy'],
    ['enhanced-heavy2', '强化重击2', 'heavy'],
    ['form-switch', '切换形态', 'jump']
  ],
  anna: [
    ['resonance2', '共鸣技能二段', 'resonance'],
    ['form-switch', '切换形态', 'resonance'],
    ['enhanced-resonance', '强化共鸣技能', 'resonance'],
    ['ultimate2', '共鸣解放二段', 'ultimate'],
    ['normal4', '普攻第4段', 'normal'],
    ['second-normal', '第二形态普攻', 'normal']
  ],
  lingyang: [
    ['enhanced-resonance', '强化共鸣技能', 'resonance']
  ],
  carlotta: [
    ['resonance2', '共鸣技能二段', 'resonance'],
    ['ultimate2', '共鸣解放二段', 'ultimate'],
    ['ultimate-normal', '共鸣解放普攻', 'normal'],
    ['normal2', '普攻2', 'normal']
  ],
  zhezhi: [
    ['enhanced-resonance', '强化共鸣技能', 'resonance']
  ],
  suisui: [
    ['enhanced-resonance', '强化共鸣技能', 'resonance'],
    ['normal2', '普攻2', 'normal'],
    ['dodge2', '闪避2', 'dodge']
  ],
  luosela: [
    ['enhanced-normal', '强化普攻', 'normal'],
    ['normal2', '普攻2', 'normal']
  ],
  feixue: [
    ['resonance2', '共鸣技能二段', 'resonance'],
    ['resonance3', '共鸣技能三段', 'resonance'],
    ['ultimate2', '共鸣解放二段', 'ultimate'],
    ['enhanced-normal', '强化普攻', 'normal'],
    ['enhanced-heavy1', '强化重击1', 'heavy'],
    ['enhanced-heavy2', '强化重击2', 'heavy'],
    ['iai-dodge', '居合', 'dodge']
  ],
  camellya: [
    ['resonance2', '共鸣技能二段', 'resonance'],
    ['enhanced-resonance1', '强化共鸣技能1', 'resonance'],
    ['enhanced-resonance2', '强化共鸣技能2', 'resonance']
  ],
  roccia: [
    ['jump-attack-normal', '跳跃攻击', 'normal']
  ],
  cantarella: [
    ['resonance2', '共鸣技能二段', 'resonance'],
    ['enhanced-resonance', '强化共鸣技能', 'resonance']
  ],
  phrolova: [
    ['enhanced-resonance', '强化共鸣技能', 'resonance'],
    ['ultimate2', '共鸣解放二段', 'ultimate'],
    ['enhanced-normal', '强化普攻', 'normal']
  ],
  chisa: [
    ['enhanced-normal', '强化普攻', 'normal'],
    ['normal2', '普攻2', 'normal'],
    ['normal3', '普攻3', 'normal']
  ],
  'yangyang-xuanling': [
    ['stance-switch1', '切换剑式1', 'resonance'],
    ['stance-switch2', '切换剑式2', 'resonance'],
    ['enhanced-resonance1', '强化共鸣技能1', 'resonance'],
    ['enhanced-resonance2', '强化共鸣技能2', 'resonance'],
    ['enhanced-normal1', '强化普攻1', 'normal'],
    ['enhanced-normal2', '强化普攻2', 'normal'],
    ['enhanced-heavy1', '强化重击1', 'heavy'],
    ['enhanced-heavy2', '强化重击2', 'heavy']
  ],
  phoebe: [
    ['resonance2', '共鸣技能二段', 'resonance'],
    ['enhanced-heavy1', '强化重击1', 'heavy'],
    ['enhanced-heavy2', '强化重击2', 'heavy']
  ],
  jinhsi: [
    ['enhanced-resonance1', '强化共鸣技能1', 'resonance'],
    ['enhanced-resonance2', '强化共鸣技能2', 'resonance'],
    ['enhanced-resonance3', '强化共鸣技能3', 'resonance']
  ],
  luhess: [
    ['enhanced-resonance1', '强化共鸣技能1', 'resonance'],
    ['enhanced-resonance2', '强化共鸣技能2', 'resonance'],
    ['enhanced-resonance3', '强化共鸣技能3', 'resonance'],
    ['enhanced-normal', '强化普攻', 'normal'],
    ['enhanced-normal2', '强化普攻2', 'normal'],
    ['normal2', '普攻2', 'normal'],
    ['normal3', '普攻3', 'normal'],
    ['jump-attack', '跳跃攻击', 'jump']
  ],
  lynas: [
    ['enhanced-resonance', '强化共鸣技能', 'resonance'],
    ['plunge-attack', '下落攻击', 'normal'],
    ['prism-parade', '绮彩巡游·普攻', 'normal'],
    ['enhanced-heavy', '强化重击', 'heavy'],
    ['jump-attack', '跳跃攻击', 'jump']
  ],
  lili: [
    ['resonance2', '共鸣技能二段', 'resonance'],
    ['enhanced-heavy1', '强化重击1', 'heavy'],
    ['enhanced-heavy2', '强化重击2', 'heavy']
  ],
  lucy: [
    ['resonance2', '共鸣技能二段', 'resonance'],
    ['enhanced-resonance1', '强化共鸣技能1', 'resonance'],
    ['ultimate-normal', '共鸣解放普攻', 'normal'],
    ['enhanced-heavy', '强化重击', 'heavy'],
    ['enhanced-heavy2', '强化重击2', 'heavy']
  ],
  lucielle: [
    ['enhanced-normal1', '强化普攻1', ['resonance', 'normal']],
    ['enhanced-normal2', '强化普攻2', ['resonance', 'normal']],
    ['normal2', '普攻2', 'normal'],
    ['jump1', '跳跃1', 'jump'],
    ['jump2', '跳跃2', 'jump']
  ],
  'rover-havoc': [
    ['enhanced-resonance', '强化共鸣技能', 'resonance']
  ],
  'rover-aero': [
    ['resonance2', '共鸣技能二段', ['normal', 'resonance']],
    ['enhanced-resonance', '强化共鸣技能', ['normal', 'resonance']]
  ],
  'rover-electro': [
    ['enhanced-resonance1', '强化共鸣技能1', 'resonance'],
    ['enhanced-resonance2', '强化共鸣技能2', 'resonance']
  ],
  youhu: [
    ['enhanced-normal1', '强化普攻1', 'normal'],
    ['enhanced-normal2', '强化普攻2', 'normal'],
    ['enhanced-normal3', '强化普攻3', 'normal'],
    ['enhanced-normal4', '强化普攻4', 'normal']
  ],
  motefei: [
    ['resonance2', '共鸣技能二段', 'resonance']
  ],
  dengdeng: [
    ['resonance2', '共鸣技能二段', 'resonance']
  ],
  buling: [
    ['enhanced-heavy1', '强化重击1', 'heavy'],
    ['enhanced-heavy2', '强化重击2', 'heavy']
  ],
};

/* 角色专属基础动作显示名覆盖（只改展示文案，不改按键 / 冷却 / 模拟口径）
 * 例: 心的基础共鸣技能在技能分支里显示为「共鸣技能1」
 */
const CHARACTER_ACTION_LABELS = {
  xin: {
    resonance: '共鸣技能1'
  }
};

function hasActionLabelOverride(charId, action) {
  return !!(charId && action && CHARACTER_ACTION_LABELS[charId] &&
    Object.prototype.hasOwnProperty.call(CHARACTER_ACTION_LABELS[charId], action));
}

// 角色基础动作显示名：有角色覆盖时用覆盖值，否则沿用 ACTION_LABEL
function actionLabelFor(charId, action) {
  if (hasActionLabelOverride(charId, action)) return CHARACTER_ACTION_LABELS[charId][action];
  return (typeof ACTION_LABEL !== 'undefined' && ACTION_LABEL[action]) || action || '';
}

// 归一化后的角色专属招式列表: [{ key, label, action, actions, rawAction, src }]
// 基础动作可为单个字符串或动作数组；action 取首个合法动作，actions 保留全部合法动作（供双键兼容）
function getCharacterExtraIcons(id) {
  const rows = Array.isArray(CHARACTER_EXTRA_ICONS[id]) ? CHARACTER_EXTRA_ICONS[id] : [];
  const list = [];
  rows.forEach(row => {
    if (!Array.isArray(row) || !row[0]) return;
    const key = String(row[0]);
    const label = String(row[1] || key);
    const rawAction = typeof row[2] === 'string' || Array.isArray(row[2]) ? row[2] : '';
    const rawList = Array.isArray(rawAction) ? rawAction : [rawAction];
    const valid = rawList.filter(a => typeof a === 'string' && typeof ACTION_LABEL !== 'undefined' && ACTION_LABEL[a]);
    const action = valid[0] || 'normal';
    // rawAction 保留登记原值：旧轴兼容读取仍按 action 回退，分支菜单只接受 rawAction 合法的登记
    list.push({
      key,
      label,
      action,
      actions: valid.length ? valid.slice() : [action],
      rawAction: Array.isArray(rawAction) ? rawAction.slice() : rawAction,
      src: getSkillAssetPath(id, key)
    });
  });
  return list;
}

// 按素材键查找某个角色的专属招式；未知返回 null
function getExtraSkillIcon(id, key) {
  if (!id || !key) return null;
  // 旧轴、草稿和分享链接中的重复图标沿用同图的保留项。
  if ((id === 'zani' && key === 'enhanced-normal2') ||
      (id === 'yangyang-xuanling' && key === 'normal2')) key = 'enhanced-normal1';
  if (id === 'brant' && key === 'enhanced-heavy') key = 'enhanced-resonance';
  return getCharacterExtraIcons(id).find(item => item.key === key) || null;
}

// 步骤的显示动作名：专属招式显示自己的标签，其余沿用基础动作名（v4 params.variant 优先）
function stepActionLabel(step) {
  if (!step || typeof step !== 'object') return '';
  const flat = typeof StepModel !== 'undefined' ? StepModel.flatten(step) : step;
  const extra = flat.variant ? getExtraSkillIcon(flat.charId, flat.variant) : null;
  if (extra) return extra.label;
  return actionLabelFor(flat.charId, flat.action);
}

// 动作图标（自绘 SVG + 闪避 / 跳跃游戏原图 PNG，白色图形，配合深色底板）
// 切换固定使用这一套；其余动作（含声骸技能）优先角色游戏素材，缺图时回退到这里
const ACTION_ICON_PATH = {
  switch:    'assets/icons/actions/switch.svg',
  resonance: 'assets/icons/actions/resonance.svg',
  echo:      'assets/icons/actions/echo.svg',
  assist:    'assets/icons/actions/assist.svg',
  ultimate:  'assets/icons/actions/ultimate.svg',
  normal:    'assets/icons/actions/normal.svg',
  heavy:     'assets/icons/actions/heavy.svg',
  dodge:     'assets/icons/actions/dodge.png',
  jump:      'assets/icons/actions/jump.png',
  note:      'assets/icons/actions/note.svg'
};

// 图标风格: game = 优先角色游戏素材（缺图回退动作 SVG）, action = 统一自绘动作图标
const ICON_STYLE_KEY = 'wwaxis_icon_style';

function getIconStyle() {
  try {
    return localStorage.getItem(ICON_STYLE_KEY) === 'action' ? 'action' : 'game';
  } catch (err) {
    return 'game';
  }
}

function setIconStyle(value) {
  const next = value === 'action' ? 'action' : 'game';
  try { localStorage.setItem(ICON_STYLE_KEY, next); } catch (err) { /* 隐私模式忽略 */ }
  return next;
}

// 取技能图标：按图标风格选择来源，游戏素材缺失时回退到动作图标
// 闪避 / 跳跃没有角色专属游戏素材，直接使用通用动作图标（actions/dodge.png / jump.png）
const NO_GAME_ICON_ACTIONS = new Set(['dodge', 'jump']);

function resolveSkillIcon(id, action, variant) {
  if (variant) {
    const extra = getExtraSkillIcon(id, variant);
    if (extra && extra.src) return extra.src;
  }
  if (NO_GAME_ICON_ACTIONS.has(action)) return ACTION_ICON_PATH[action] || null;
  const game = getSkillIconPath(id, action);
  if (getIconStyle() === 'action') return ACTION_ICON_PATH[action] || game || null;
  return game || ACTION_ICON_PATH[action] || null;
}
