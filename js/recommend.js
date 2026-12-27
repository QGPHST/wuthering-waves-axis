/* ============================================================
 * 鸣潮可视化排轴器 · 配队推荐 (纯逻辑)
 *
 * 输入: 已选角色 ID 数组
 * 输出: 按评分排序的推荐列表 [{ char, score, reasons }]
 *
 * 评分直接读 data/ 里的角色数据:
 *   - 延奏增益: 解析 character-kits 的 outro（元素增伤 / 伤害类型增伤 / 全伤 / 回能）
 *   - 伤害画像: kit.core + notes 里的 重击/普攻/共鸣解放/共鸣技能/声骸技能
 *   - 定位互补: 缺输出补输出、缺辅助补辅助，双输出/双辅助降权
 *   - 异常效应: 新属性加分，同属性扣分（有对应延奏增伤时反转为加分）
 *   - 机制联动: 震谐/集谐、同奏、骇破、异常体系标记
 * ============================================================ */

const Recommend = (function () {

  const ELEMENT_KEY = {
    气动: 'aero', 导电: 'electro', 热熔: 'fusion',
    冷凝: 'glacio', 湮灭: 'havoc', 衍射: 'spectro'
  };

  // 伤害类型关键词（角色数据里常用的写法）
  const TYPE_KEY = [
    ['重击', 'heavy'],
    ['普攻', 'normal'],
    ['共鸣解放', 'ultimate'],
    ['共鸣技能', 'resonance'],
    ['声骸技能', 'echo'],
    ['协同攻击', 'coordinated']
  ];

  const TYPE_LABEL = {
    heavy: '重击', normal: '普攻', ultimate: '共鸣解放',
    resonance: '共鸣技能', echo: '声骸技能', coordinated: '协同攻击'
  };

  const ANOMALY_NAMES = ['风蚀', '电磁', '聚爆', '霜渐', '虚湮', '光噪'];
  const UTILITY_RE = /治疗|回复|回能|护盾|充能|聚怪|停滞|牵引/;
  const GENERIC_RE = /全伤害/;

  /* ---------- 角色画像 ---------- */

  // 角色自己造成的伤害类型（用于判断能不能吃到别人的延奏增伤）
  function damageTypes(c) {
    // 辅助的 notes 里写的“重击伤害加深”是给别人加成，不代表自己打重击
    const text = [(c.kit && c.kit.core) || '',
      c.role === 'output' ? (c.notes || []).join(' ') : ''].filter(Boolean).join(' ');
    const set = new Set();
    TYPE_KEY.forEach(([keyword, key]) => {
      if (text.includes(keyword)) set.add(key);
    });
    if (!set.size && c.role === 'output') set.add('normal');
    return set;
  }

  // 延奏给下一位提供什么
  function outroProfile(c) {
    const text = (c.kit && c.kit.outro) || '';
    const elements = new Set();
    const types = new Set();

    // 元素增伤只认「下一位<元素>伤害」, 避免把延奏自身伤害误判成增伤
    Object.keys(ELEMENT_KEY).forEach(label => {
      if (text.includes('下一位' + label + '伤害')) elements.add(ELEMENT_KEY[label]);
    });
    TYPE_KEY.forEach(([keyword, key]) => {
      if (new RegExp(keyword + '(伤害|命中|加深)').test(text)) types.add(key);
    });

    return {
      elements,
      types,
      generic: GENERIC_RE.test(text),
      utility: UTILITY_RE.test(text)
    };
  }

  const profileCache = new Map();

  function profileOf(c) {
    if (profileCache.has(c.id)) return profileCache.get(c.id);
    const profile = {
      types: damageTypes(c),
      outro: outroProfile(c)
    };
    profileCache.set(c.id, profile);
    return profile;
  }

  // 推荐轴用: 判断输出角色的主要输出方式
  function damageFocus(c) {
    const text = [(c.kit && c.kit.core) || '', (c.notes || []).join(' ')]
      .filter(Boolean).join(' ');
    const priority = ['heavy', 'normal', 'ultimate', 'resonance', 'echo'];
    const keywords = {
      heavy: '重击', normal: '普攻', ultimate: '共鸣解放',
      resonance: '共鸣技能', echo: '声骸技能'
    };
    for (const key of priority) {
      if (text.includes(keywords[key])) return key;
    }
    return c.role === 'output' ? 'normal' : '';
  }

  function dedupe(list) {
    return list.filter((item, index) => list.indexOf(item) === index);
  }

  /* ---------- 配队推荐 ---------- */

  function buildTeamContext(selected) {
    const selectedSet = new Set(selected.map(c => c.id));
    const selectedElements = new Set(selected.map(c => c.element));
    const profiles = selected.map(c => ({ char: c, profile: profileOf(c) }));

    const outputs = selected.filter(c => c.role === 'output').length;
    const buffers = selected.filter(c => c.role === 'buffer').length;
    const selectedAnomalies = new Set();
    selected.forEach(c => (c.marks || []).forEach(mark => {
      if (ANOMALY_NAMES.includes(mark)) selectedAnomalies.add(mark);
    }));

    // 社区配队库：已选 1–2 人时优先找成队成员；空队伍时按最佳队伍给初始排序
    const curatedMap = new Map();
    if (typeof TeamLibrary !== 'undefined' && TeamLibrary) {
      const hits = selected.length
        ? TeamLibrary.candidates(selected.map(c => c.id))
        : TeamLibrary.rankedCharacters();
      hits.forEach(item => curatedMap.set(item.id, item));
    }

    // 机制联动判定与机制面板同源（data/mechanics.js），避免两边口径不一致
    const mech = teamMechanics(selected);
    return {
      selected,
      selectedSet,
      selectedElements,
      profiles,
      outputs,
      buffers,
      hasOutput: outputs > 0,
      hasBuffer: buffers > 0,
      selectedAnomalies,
      curatedMap,
      tierWeight: typeof TeamLibrary !== 'undefined' && TeamLibrary ? TeamLibrary.TIER_WEIGHT : null,
      hasZhenxie: mech.zhenxie.length > 0,
      hasJixie: mech.jixie.length > 0,
      offsets: mech.offsets,
      hasConcert: mech.concert.holders.length > 0,
      hasHack: mech.hack.length > 0
    };
  }

  /* ---------- 评分步骤（按权重顺序拆开，便于维护） ---------- */

  // 0. 社区配队库：优先推荐能组成成熟队伍的角色
  function addCuratedScore(scorer, cand, ctx) {
    const curated = ctx.curatedMap.get(cand.id);
    if (!curated || !curated.best) return;
    const best = curated.best;
    const weight = (ctx.tierWeight[best.tier] || 4) *
      (ctx.selected.length ? 1 : 0.55);
    scorer.score += weight;
    const teamName = (typeof I18n !== 'undefined' && I18n.getLang() === 'en' && best.nameEn)
      ? best.nameEn
      : best.name;
    scorer.reasons.push(best.tier + ' ' + teamName);
    if (best.star >= 5 && ctx.selected.length) scorer.reasons.push('最佳配队');
    if (curated.teams.length > 1) {
      scorer.score += Math.min(curated.teams.length - 1, 3) * 0.5;
    }
  }

  // 1. 推荐对象能否吃到已选角色的延奏
  function addIncomingOutroScore(scorer, cand, ctx) {
    let eatCount = 0;
    ctx.profiles.forEach(({ char, profile: teamProfile }) => {
      const buffs = teamProfile.outro;
      if (buffs.elements.has(cand.element)) {
        scorer.score += 2.5;
        eatCount++;
        scorer.reasons.push(`吃${char.name}${ELEMENT_LABEL[cand.element] || ''}增伤`);
        return;
      }
      const hitType = [...buffs.types].find(type => profileOf(cand).types.has(type));
      if (hitType) {
        scorer.score += 2.5;
        eatCount++;
        // 延奏可能是增伤, 也可能是“重击命中触发协同”, 用“契合”避免写错
        scorer.reasons.push(`契合${char.name}延奏（${TYPE_LABEL[hitType] || '伤害'}）`);
      } else if (buffs.generic) {
        scorer.score += 1;
        eatCount++;
        scorer.reasons.push(`吃${char.name}全伤加深`);
      }
    });
    if (eatCount > 2) scorer.score -= (eatCount - 2) * 0.5;
  }

  // 2. 推荐对象的延奏能给已选角色什么
  function addOutgoingOutroScore(scorer, cand, ctx) {
    const out = profileOf(cand).outro;
    const buffElement = [...out.elements].find(element => ctx.selectedElements.has(element));
    if (buffElement) {
      scorer.score += 2;
      scorer.reasons.push(`延奏给${ELEMENT_LABEL[buffElement] || ''}增伤`);
    } else {
      const buffType = [...out.types].find(type =>
        ctx.profiles.some(({ profile: teamProfile }) => teamProfile.types.has(type)));
      if (buffType) {
        scorer.score += 2;
        scorer.reasons.push(`延奏契合${TYPE_LABEL[buffType] || '伤害'}`);
      } else if (out.generic) {
        scorer.score += 1.5;
        scorer.reasons.push('延奏全伤加深');
      }
    }
    if (out.utility) {
      scorer.score += 1.5;
      scorer.reasons.push('治疗/回能');
    }
  }

  // 3. 定位互补
  function addRoleScore(scorer, cand, ctx) {
    if (!ctx.hasOutput && cand.role === 'output') { scorer.score += 3; scorer.reasons.push('补输出'); }
    if (!ctx.hasBuffer && cand.role === 'buffer') { scorer.score += 2.5; scorer.reasons.push('补辅助'); }
    if (ctx.outputs >= 2 && cand.role === 'output') scorer.score -= 2;
    if (ctx.buffers >= 2 && cand.role === 'buffer') scorer.score -= 1.5;
  }

  // 4. 异常效应覆盖
  function addAnomalyScore(scorer, cand, ctx) {
    if (!ctx.selected.length) return;
    if (!ctx.selectedElements.has(cand.element)) {
      scorer.score += 1.5;
      const anomaly = cand.noAnomaly ? null : getAnomalyEffect(cand.element);
      if (anomaly) scorer.reasons.push('新增' + anomaly.name);
    } else {
      const elementBuffed = ctx.profiles.some(({ profile: teamProfile }) =>
        teamProfile.outro.elements.has(cand.element));
      if (elementBuffed) {
        scorer.score += 1;
        scorer.reasons.push('同属性吃延奏增伤');
      } else {
        scorer.score -= 1;
      }
    }
  }

  // 5. 机制联动
  function addMechanicScore(scorer, cand, ctx) {
    const marks = cand.marks || [];
    if (ctx.hasJixie && marks.includes('集谐响应')) { scorer.score += 2; scorer.reasons.push('集谐联动'); }
    if (ctx.hasZhenxie && marks.includes('震谐响应')) { scorer.score += 2; scorer.reasons.push('震谐联动'); }
    if (canApplyTuneOffset(cand) &&
        ((ctx.offsets.zhenxie.length && marks.includes('集谐响应')) ||
        (ctx.offsets.jixie.length && marks.includes('震谐响应')))) {
      scorer.score -= 2;
    }
    if (ctx.hasConcert && (marks.includes('同奏') ||
        (cand.notes || []).some(note => note.includes('响应同奏')))) {
      scorer.score += 2;
      scorer.reasons.push('同奏体系');
    }
    if (ctx.hasHack && marks.includes('骇破')) { scorer.score += 2; scorer.reasons.push('骇破联动'); }
    marks.forEach(mark => {
      if (ANOMALY_NAMES.includes(mark) && ctx.selectedAnomalies.has(mark)) {
        scorer.score += 0.8;
        scorer.reasons.push(mark + '体系');
      }
    });
  }

  // 6. 小权重: 机制数据完整 / 快速协奏 / 五星
  function addMinorScore(scorer, cand) {
    if (cand.kit) scorer.score += 0.3;
    if ((cand.notes || []).some(note => note.includes('快速协奏'))) scorer.score += 0.3;
    if (cand.rarity === 5) scorer.score += 0.3;
  }

  function scoreCandidate(cand, ctx) {
    const scorer = { score: 0, reasons: [] };
    addCuratedScore(scorer, cand, ctx);
    addIncomingOutroScore(scorer, cand, ctx);
    addOutgoingOutroScore(scorer, cand, ctx);
    addRoleScore(scorer, cand, ctx);
    addAnomalyScore(scorer, cand, ctx);
    addMechanicScore(scorer, cand, ctx);
    addMinorScore(scorer, cand);
    if (!scorer.reasons.length) {
      scorer.reasons.push(ctx.selected.length ? '可用补位' : '通用开局');
    }
    return scorer;
  }

  function compute(selectedIds) {
    const modes = CharacterModes.current();
    const selected = (selectedIds || []).map(id => CharacterModes.effective(getChar(id), modes)).filter(Boolean);
    const ctx = buildTeamContext(selected);
    const results = [];

    CHARACTERS.forEach(cand => {
      if (ctx.selectedSet.has(cand.id)) return;
      const { score, reasons } = scoreCandidate(cand, ctx);
      if (score > 0) {
        results.push({
          char: cand,
          score,
          reasons: dedupe(reasons).slice(0, 4)
        });
      }
    });

    results.sort((a, b) =>
      b.score - a.score ||
      b.char.rarity - a.char.rarity ||
      a.char.name.localeCompare(b.char.name, 'zh'));

    return results.slice(0, 6);
  }

  /* ---------- 一键生成推荐轴 (本地规则, 非 LLM) ---------- */
  // 思路: 启动轴先让辅助铺声骸/共鸣/延奏, 再切输出核心爆发;
  //       循环轴遍历队伍(切→Q→E→R→输出补站场→延奏)并回到主 C 循环。
  // 返回 { startupSteps, loopSteps }, 并保证启动轴、循环轴各自 ≤ 30 秒（两段分开计算）。

  function generateRotation(teamIds) {
    const ids = (teamIds || []).filter(id => getChar(id));
    if (!ids.length) return null;

    const chars = ids.map(getChar);
    const buffers = chars.filter(c => c.role === 'buffer');
    const outputs = chars.filter(c => c.role === 'output');
    const mainOutput = outputs[0] || chars[0];
    const order = [...buffers, ...outputs];

    const startup = buildStartup(order, mainOutput);
    const loop = buildLoop(order, mainOutput, outputs);

    trimToLimit(startup, loop, ids);
    // 末步注释只作段落标记: 去掉它, 让循环最后一步落在真实操作上直接回卷
    stripTrailingNotes(startup);
    stripTrailingNotes(loop);

    return { startupSteps: startup, loopSteps: loop };
  }

  function buildStartup(order, mainOutput) {
    const steps = [];
    if (order.length > 1) steps.push({ type: 'switch', to: order[0].id });

    order.forEach(c => {
      steps.push({ type: 'skill', charId: c.id, action: 'echo' });
      steps.push({ type: 'skill', charId: c.id, action: 'resonance' });
      if (c.role === 'output') steps.push({ type: 'skill', charId: c.id, action: 'ultimate' });
      steps.push({ type: 'skill', charId: c.id, action: 'assist' });
    });

    // 收尾回到主输出做一次爆发
    if (order.length > 1 && mainOutput.id !== order[order.length - 1].id) {
      steps.push({ type: 'switch', to: mainOutput.id });
    }
    steps.push({ type: 'skill', charId: mainOutput.id, action: 'resonance' });
    steps.push({ type: 'skill', charId: mainOutput.id, action: 'heavy' });
    return steps;
  }

  function buildLoop(order, mainOutput, outputs) {
    const steps = [];
    if (order.length > 1) steps.push({ type: 'switch', to: order[0].id });

    order.forEach((c, index) => {
      if (index > 0) steps.push({ type: 'switch', to: c.id });
      steps.push({ type: 'skill', charId: c.id, action: 'echo' });
      steps.push({ type: 'skill', charId: c.id, action: 'resonance' });
      steps.push({ type: 'skill', charId: c.id, action: 'ultimate' });

      if (c.role === 'output') {
        const focus = damageFocus(c);
        steps.push({ type: 'skill', charId: c.id, action: focus === 'normal' ? 'normal' : 'heavy' });
        steps.push({ type: 'skill', charId: c.id, action: 'normal' });
      }
      steps.push({ type: 'skill', charId: c.id, action: 'assist' });
    });

    if (outputs.length) {
      steps.push({ type: 'switch', to: mainOutput.id });
      // 段落标记用自动推进: 不要求玩家在循环中按 F10
      steps.push({ type: 'note', text: '--- 核心循环 ---', advance: 'auto' });
      steps.push({ type: 'skill', charId: mainOutput.id, action: 'resonance' });
      steps.push({ type: 'skill', charId: mainOutput.id, action: 'heavy' });
    }
    return steps;
  }

  function stripTrailingNotes(list) {
    while (list.length > 1 && list[list.length - 1].type === 'note') list.pop();
  }

  // 30 秒约束按段计算: 启动轴、循环轴各自独立判定; 超时则从该段末尾往前删掉最次要的站场步骤。
  const TRIM_ORDER = ['normal', 'heavy', 'assist', 'echo', 'resonance'];
  const MAX_SEGMENT_SEC = 30;

  function trimSegment(list, ids) {
    const total = () => Simulator.simulate(list, ids).totalTime;

    for (let round = 0; round < 80 && total() > MAX_SEGMENT_SEC; round++) {
      let removed = false;
      for (const action of TRIM_ORDER) {
        for (let i = list.length - 1; i >= 0; i--) {
          const s = list[i];
          if (s.type === 'skill' && s.action === action) {
            list.splice(i, 1);
            removed = true;
            break;
          }
        }
        if (removed) break;
      }
      if (!removed) break; // 没有可删的技能步骤, 保底结束
    }
  }

  function trimToLimit(startup, loop, ids) {
    trimSegment(startup, ids);
    trimSegment(loop, ids);
  }

  function reset() {
    profileCache.clear();
  }

  return { compute, generateRotation, reset };
})();
