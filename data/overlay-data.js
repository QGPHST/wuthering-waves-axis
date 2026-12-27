/* ============================================================
 * 鸣潮可视化排轴器 · 悬浮窗专用精简角色表（由 data/characters.js 生成）
 *
 * 悬浮窗只需要角色名 / 属性 / 头像路径, 不加载完整角色档案与机制数据;
 * 角色包（CharacterPacks）仍可覆盖 / 新增这里的精简条目。
 * ============================================================ */

const CHARACTERS = [
  { id: 'jiyan', name: '忌炎', element: 'aero' },
  { id: 'jianxin', name: '鉴心', element: 'aero' },
  { id: 'cartethyia', name: '卡提希娅', element: 'aero' },
  { id: 'ciaccona', name: '夏空', element: 'aero' },
  { id: 'iuno', name: '尤诺', element: 'aero' },
  { id: 'qiuyuan', name: '仇远', element: 'aero' },
  { id: 'qingxiao', name: '清宵', element: 'aero' },
  { id: 'sigrika', name: '西格莉卡', element: 'aero' },
  { id: 'calcharo', name: '卡卡罗', element: 'electro' },
  { id: 'yinlin', name: '吟霖', element: 'electro' },
  { id: 'xiangliyao', name: '相里要', element: 'electro' },
  { id: 'augusta', name: '奥古斯塔', element: 'electro' },
  { id: 'rebecca', name: '丽贝卡', element: 'electro' },
  { id: 'xin', name: '心', element: 'electro' },
  { id: 'suoming', name: '锁暝', element: 'electro' },
  { id: 'jingran', name: '景燃', element: 'fusion' },
  { id: 'encore', name: '安可', element: 'fusion' },
  { id: 'changli', name: '长离', element: 'fusion' },
  { id: 'brant', name: '布兰特', element: 'fusion' },
  { id: 'aemeath', name: '爱弥斯', element: 'fusion' },
  { id: 'denia', name: '达妮娅', element: 'fusion' },
  { id: 'galbrena', name: '嘉贝莉娜', element: 'fusion' },
  { id: 'lupa', name: '露帕', element: 'fusion' },
  { id: 'mornye', name: '莫宁', element: 'fusion' },
  { id: 'anna', name: '安娜', element: 'fusion' },
  { id: 'lingyang', name: '凌阳', element: 'glacio' },
  { id: 'carlotta', name: '珂莱塔', element: 'glacio' },
  { id: 'zhezhi', name: '折枝', element: 'glacio' },
  { id: 'suisui', name: '穗穗', element: 'glacio' },
  { id: 'luosela', name: '洛瑟菈', element: 'glacio' },
  { id: 'feixue', name: '绯雪', element: 'glacio' },
  { id: 'camellya', name: '椿', element: 'havoc' },
  { id: 'roccia', name: '洛可可', element: 'havoc' },
  { id: 'cantarella', name: '坎特蕾拉', element: 'havoc' },
  { id: 'phrolova', name: '弗洛洛', element: 'havoc' },
  { id: 'chisa', name: '千咲', element: 'havoc' },
  { id: 'yangyang-xuanling', name: '秧秧·玄翎', element: 'havoc' },
  { id: 'phoebe', name: '菲比', element: 'spectro' },
  { id: 'jinhsi', name: '今汐', element: 'spectro' },
  { id: 'verina', name: '维里奈', element: 'spectro' },
  { id: 'shorekeeper', name: '守岸人', element: 'spectro' },
  { id: 'luhess', name: '陆·赫斯', element: 'spectro' },
  { id: 'lynas', name: '琳奈', element: 'spectro' },
  { id: 'lili', name: '莉莉', element: 'spectro' },
  { id: 'lucy', name: '露西', element: 'spectro' },
  { id: 'zani', name: '赞妮', element: 'spectro' },
  { id: 'lucielle', name: '露希尔', element: 'spectro' },
  { id: 'rover-spectro', name: '漂泊者·衍射', element: 'spectro' },
  { id: 'rover-havoc', name: '漂泊者·湮灭', element: 'havoc' },
  { id: 'rover-aero', name: '漂泊者·气动', element: 'aero' },
  { id: 'rover-electro', name: '漂泊者·导电', element: 'electro' },
  { id: 'yangyang', name: '秧秧', element: 'aero' },
  { id: 'qiushui', name: '秋水', element: 'aero' },
  { id: 'baizhi', name: '白芷', element: 'glacio' },
  { id: 'sanhua', name: '散华', element: 'glacio' },
  { id: 'youhu', name: '釉瑚', element: 'glacio' },
  { id: 'chixia', name: '炽霞', element: 'fusion' },
  { id: 'motefei', name: '莫特斐', element: 'fusion' },
  { id: 'yuanwu', name: '渊武', element: 'electro' },
  { id: 'dengdeng', name: '灯灯', element: 'electro' },
  { id: 'buling', name: '卜灵', element: 'electro' },
  { id: 'danjin', name: '丹瑾', element: 'havoc' },
  { id: 'taoqi', name: '桃祈', element: 'havoc' }
];

const BASE_OVERLAY_CHARACTERS = CHARACTERS.map(c => Object.assign({}, c));
const OVERLAY_CHARACTER_MAP = {};
CHARACTERS.forEach(c => { OVERLAY_CHARACTER_MAP[c.id] = c; });

function getChar(id) {
  return OVERLAY_CHARACTER_MAP[id] || null;
}

function resetCharacterRegistry() {
  CHARACTERS.length = 0;
  BASE_OVERLAY_CHARACTERS.forEach(c => CHARACTERS.push(c));
  Object.keys(OVERLAY_CHARACTER_MAP).forEach(id => delete OVERLAY_CHARACTER_MAP[id]);
  CHARACTERS.forEach(c => { OVERLAY_CHARACTER_MAP[c.id] = c; });
}

function registerCharacter(raw, options) {
  if (!raw || typeof raw !== 'object' || typeof raw.id !== 'string' || !raw.id) return null;
  const next = {
    id: raw.id,
    name: String(raw.name == null ? raw.id : raw.name),
    element: raw.element || ''
  };
  const index = CHARACTERS.findIndex(c => c.id === next.id);
  if (index >= 0) {
    if (options && options.overwrite === false) return CHARACTERS[index];
    CHARACTERS[index] = next;
  } else {
    CHARACTERS.push(next);
  }
  OVERLAY_CHARACTER_MAP[next.id] = next;
  return next;
}
