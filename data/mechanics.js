/* ============================================================
 * 鸣潮可视化排轴器 · 游戏机制数据表
 *
 * 内容: 6 种异常效应 / 偏谐分支 / 同奏机制
 * 依赖: 无 (纯数据, 在 character-index.js 之前加载)
 * ============================================================ */

/* ---------- 6种异常效应 (DoT Debuff) ---------- */
const ANOMALY_EFFECTS = {
  spectro:  { name: '光噪', maxStack: 10, directDamage: true,  desc: '持续造成衍射伤害,每层定时触发并消耗1层' },
  aero:     { name: '风蚀', maxStack: 3,  directDamage: true,  desc: '直接造成气动伤害,无额外效果' },
  electro:  { name: '电磁', maxStack: 10, directDamage: true,  desc: '伤害时消耗一半层数,满层再叠则触发电磁爆发' },
  fusion:   { name: '聚爆', maxStack: 10, directDamage: true,  desc: '满层时爆炸,对周围造成范围伤害' },
  glacio:   { name: '霜渐', maxStack: 10, directDamage: true,  desc: '随层数增加逐渐减速,满层冻结' },
  havoc:    { name: '虚湮', maxStack: 3,  directDamage: false, desc: '唯一不造成直接伤害,每层降低敌人防御' }
};

/* ---------- 异常效应施加者 ----------
 * 只有列表里的角色打对应属性时才会叠层；不在列表里的角色只打属性直伤。
 * 判定标准：角色本身能造成对应效应伤害（不是所有同属性角色都能挂异常）。
 */
const ANOMALY_APPLIERS = {
  aero:    ['cartethyia', 'ciaccona', 'rover-aero'],
  electro: ['xin', 'buling', 'rover-electro'],
  fusion:  ['aemeath', 'denia'],
  glacio:  ['feixue', 'luosela'],
  havoc:   ['yangyang-xuanling', 'chisa'],
  spectro: ['phoebe', 'rover-spectro', 'zani']
};

/* ---------- 异常效应触发门槛 ----------
 * 千咲（虚湮）与夏空（风蚀）只有开大后才会施加对应效应:
 * 大招前的技能只打属性直伤、不叠层；大招步骤本身也不叠，从下一步开始生效。
 * 其余施加者不受影响。
 */
const ANOMALY_AFTER_ULTIMATE = ['chisa', 'ciaccona'];

function anomalyRequiresUltimate(char) {
  return !!(char && ANOMALY_AFTER_ULTIMATE.indexOf(char.id) !== -1);
}

/* ---------- 偏谐机制 (震谐/集谐,互斥) ---------- */
const RESONANCE_BRANCHES = {
  zhenxie: { name: '震谐', desc: '偏移→干涉,范围震荡追加攻击(群体)', mark: '震谐响应' },
  jixie:   { name: '集谐', desc: '偏移→干涉,单体爆发+团队增益(单体)', mark: '集谐响应' },
  hengxie: { name: '恒谐', desc: '附加恒谐·偏移，响应恒谐·干涉', mark: '恒谐响应' }
};

/* ---------- 同奏机制 ---------- */
const CONCERT_SYSTEM = {
  name: '同奏',
  mark: '同奏',
  respondNote: '可响应同奏',
  holders: ['xin', 'suoming', 'jinhsi'],
  desc: '共鸣解放 / 特定技能获得同奏状态 → 切人时接替角色可响应同奏 → 全队叠加同奏增益'
};

/* ---------- 骇破机制 ---------- */
const HACK_SYSTEM = {
  name: '骇破',
  mark: '骇破',
  note: '骇破响应',
  desc: '对骇破·干涉目标触发响应伤害,围绕露西 / 丽贝卡 / 碎梦亡鬼之殒构建'
};

/* ============================================================
 * 统一判定（机制面板 / 配队推荐 / 轴模拟共用）
 *
 * 同一条机制规则如果各模块各写一遍，很容易一边按 marks 判、另一边按
 * notes 判，最后面板说「已组成」而推荐说「没联动」。这里只保留一份。
 * ============================================================ */

// 角色是否带某个机制标记（如「震谐响应」「同奏」「骇破」）
function charHasMark(char, mark) {
  return !!(char && Array.isArray(char.marks) && char.marks.includes(mark));
}

// 角色备注里是否提到某个关键词（如「可响应同奏」「骇破响应」）
function charHasNote(char, keyword) {
  return !!(char && Array.isArray(char.notes) &&
    char.notes.some(note => String(note).includes(keyword)));
}

// 角色能施加的异常效应；noAnomaly / effects 已由 character-index.js 按白名单补全
function charAnomalyEffect(char) {
  if (!char || char.noAnomaly) return null;
  return ANOMALY_EFFECTS[char.element] || null;
}

// 莫宁、露希尔可以响应不同干涉，不会主动给敌人附加这两种偏移。
function canApplyTuneOffset(char) {
  return char.id !== 'mornye' && char.id !== 'lucielle';
}

// 队伍机制概览: 偏谐分支 / 同奏 / 骇破 / 各属性异常覆盖
function teamMechanics(chars) {
  const list = (chars || []).filter(Boolean);

  const branchHolders = key => {
    const branch = RESONANCE_BRANCHES[key];
    if (!branch) return [];
    return list.filter(c => charHasMark(c, branch.mark) || charHasNote(c, branch.name));
  };

  const anomalies = {};
  Object.keys(ANOMALY_EFFECTS).forEach(el => {
    const effect = ANOMALY_EFFECTS[el];
    anomalies[el] = {
      effect,
      holders: list.filter(c =>
        c.element === el && !c.noAnomaly &&
        Array.isArray(c.effects) && c.effects.includes(effect.name))
    };
  });

  const zhenxie = branchHolders('zhenxie');
  const jixie = branchHolders('jixie');
  return {
    zhenxie, jixie, hengxie: branchHolders('hengxie'),
    offsets: {
      zhenxie: zhenxie.filter(canApplyTuneOffset),
      jixie: jixie.filter(canApplyTuneOffset)
    },
    concert: {
      holders: list.filter(c => charHasMark(c, CONCERT_SYSTEM.mark)),
      responders: list.filter(c => charHasNote(c, CONCERT_SYSTEM.respondNote))
    },
    hack: list.filter(c => charHasMark(c, HACK_SYSTEM.mark) || charHasNote(c, HACK_SYSTEM.note)),
    anomalies
  };
}

// 轴级模态。资料页仍展示完整角色，模拟时只投影本轴启用的机制。
const CharacterModes = (function () {
  // 每组第一项是旧轴与新队伍的默认模态，id 写入轴文件和分享链接。
  // 这里只登记可独立选择的共鸣模态，不锁定战斗中通过技能改变的形态。
  const options = {
    aemeath: [
      { id: 'zhenxie', label: '震谐', exclude: '聚爆', noAnomaly: true },
      { id: 'fusion', label: '聚爆', exclude: '震谐' }
    ],
    denia: [
      { id: 'jixie', label: '集谐', exclude: '聚爆', noAnomaly: true },
      { id: 'fusion', label: '聚爆', exclude: '集谐' }
    ],
    lynas: [
      { id: 'zhenxie', label: '震谐', exclude: '集谐' },
      { id: 'jixie', label: '集谐', exclude: '震谐' }
    ],
    anna: [
      { id: 'hengxie', label: '恒谐', exclude: '震谐' },
      { id: 'zhenxie', label: '震谐', exclude: '恒谐' }
    ],
    xin: [
      { id: 'concert', label: '同奏', exclude: '电磁', noAnomaly: true },
      { id: 'electro', label: '电磁', exclude: '同奏' }
    ],
    luosela: [
      { id: 'glacio', label: '霜渐', exclude: '声骸技能' },
      { id: 'echo', label: '声骸', exclude: '霜渐', noAnomaly: true }
    ]
  };

  function list(id) {
    return Object.hasOwn(options, id) ? options[id] : [];
  }

  function normalize(raw, team) {
    const result = {};
    for (const [id, choices] of Object.entries(options)) {
      if (team && !team.includes(id)) continue;
      const match = choices.find(choice => choice.id === raw?.[id]);
      if (match || team) result[id] = (match || choices[0]).id;
    }
    return result;
  }

  function current() {
    return typeof App !== 'undefined' && App.getCharacterModes ? App.getCharacterModes() : {};
  }

  function effective(char, modes) {
    const mode = char && list(char.id).find(choice => choice.id === modes?.[char.id]);
    if (!mode) return char;
    const keep = text => !String(text).includes(mode.exclude);
    return {
      ...char, marks: (char.marks || []).filter(keep), notes: (char.notes || []).filter(keep),
      ...(mode.noAnomaly ? { noAnomaly: true, effects: [] } : {})
    };
  }
  return { list, normalize, current, effective };
})();

if (typeof module !== 'undefined' && module.exports) module.exports = CharacterModes;
