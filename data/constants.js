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
 * 技能图标: assets/skills/{id}/{key}.png (61 个角色有目录, normal / echo 均 61/61; 缺图回退动作图标)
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

/* 详情面板「其他图标」的角色专属扩展卡
 * 行格式: [文件名, 显示名]，文件位于 assets/skills/{id}/{文件名}.png
 * 标准技能（普攻 / 共鸣技能 / 协奏 / 共鸣解放）之外的独立招式才登记；
 * 没有登记的角色继续只用 circuit / outro / passive1 / passive2 四张通用卡
 */
const CHARACTER_EXTRA_ICONS = {
  zani: [
    ['enhanced-normal1',   '强化普攻1'],
    ['enhanced-normal2',   '强化普攻2'],
    ['enhanced-resonance', '强化共鸣技能'],
    ['ultimate2',          '共鸣解放二段'],
    ['heavy-finale',       '重斩·终夜']
  ],
  augusta: [
    ['enhanced-heavy', '强化重击'],
    ['resonance2',     '共鸣技能二段'],
    ['resonance3',     '共鸣技能三段'],
    ['ultimate2',      '共鸣解放二段'],
    ['ultimate3',      '共鸣解放三段']
  ]
};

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

function resolveSkillIcon(id, action) {
  if (NO_GAME_ICON_ACTIONS.has(action)) return ACTION_ICON_PATH[action] || null;
  const game = getSkillIconPath(id, action);
  if (getIconStyle() === 'action') return ACTION_ICON_PATH[action] || game || null;
  return game || ACTION_ICON_PATH[action] || null;
}
