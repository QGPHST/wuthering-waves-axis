/* ============================================================
 * 鸣潮可视化排轴器 · 轴执行模拟器
 * 纯逻辑,不碰 DOM
 *
 * 模拟内容:
 *   - 每步耗时 → 总时长 (用于时间轴模式)
 *   - 变奏条: 在场积攒,切人时记录满变奏标记（供步骤卡徽章使用,不生成警告）
 *   - 异常效应层数: 技能按元素叠层,满层标记触发
 *   - 偏谐互斥: 队伍同时有震谐/集谐响应 → 警告
 *   - 同奏提示: 同奏持有者第 2 次及以后切入后,最近连续两次切入的在场期间都未放共鸣解放(R),在切出这一步提示
 * ============================================================ */

const Simulator = (function () {

  // 各动作耗时(秒) —— 简化估算,非游戏精确值
  // 单步可在轴编辑面板点击卡片上的耗时徽章单独修改,优先于这里的默认值
  const ACTION_DURATION = {
    normal:    0.2,
    heavy:     0.3,
    dodge:     0.3,
    jump:      0.3,
    resonance: 1.6,
    echo:      0.1,
    assist:    1.2,
    ultimate:  2.8
  };

  // 非技能步骤耗时
  const STEP_DURATION = {
    switch: 0.5,
    note:   0.5
  };

  // 变奏条: 在场约 12 秒充满
  const VARIATION_PER_SEC = 100 / 12;

  // 各动作施加的异常效应层数（0 / 未列出的动作只打属性直伤）
  const STACK_GAIN = {
    normal:    1,
    heavy:     1,
    dodge:     0,
    jump:      0,
    resonance: 2,
    assist:    1,
    ultimate:  3
  };

  // 同奏判定：释放共鸣解放(R) 或 强化共鸣解放（如心的 enhanced-resonance，不计入共鸣解放冷却）
  function isConcertUltimateStep(char, step) {
    if (!char || !step || step.type !== 'skill' || step.charId !== char.id) return false;
    if (step.action === 'ultimate') return true;
    if (step.variant && typeof getExtraSkillIcon === 'function') {
      const extra = getExtraSkillIcon(char.id, step.variant);
      return !!(extra && extra.label === '强化共鸣解放');
    }
    return false;
  }

  /* ---------- 主模拟 ---------- */

  // 本步自定义耗时优先（轴编辑面板可改），没填才用动作默认值
  function stepDuration(step) {
    const duration = step.params?.duration ?? step.duration;
    if (Number.isFinite(duration)) return Math.min(Math.max(duration, 0), 60);
    if (step.type === 'switch' || step.type === 'note') return STEP_DURATION[step.type];
    const fallback = ACTION_DURATION[step.action];
    return Number.isFinite(fallback) ? fallback : 1;
  }

  function simulate(steps, team, modes) {
    const characters = new Map();
    function resolve(id) {
      if (!characters.has(id)) {
        const char = getChar(id);
        characters.set(id, modes ? CharacterModes.effective(char, modes) : char);
      }
      return characters.get(id);
    }
    const snapshots = [];
    const warnings = [];
    const stacks = {};          // element -> 层数
    const triggeredCount = {};  // 满层触发次数
    const ultUsed = new Set();  // 已开大的角色: 千咲 / 夏空只在大招后施加异常
    const concertState = new Map(); // 同奏持有者: { entries, usedUlt, lastUsedUlt, warned }
    let variation = 0;          // 当前在场角色变奏值 0-100
    let t = 0;
    let currentCharId = team[0] || null;

    // 队伍级: 偏谐互斥检测（与机制面板共用同一份判定）
    const teamChars = (team || []).map(resolve).filter(Boolean);
    const mech = typeof teamMechanics === 'function' ? teamMechanics(teamChars) : null;
    const zhenxieNames = mech ? mech.offsets.zhenxie.map(c => c.name) : [];
    const jixieNames = mech ? mech.offsets.jixie.map(c => c.name) : [];
    if (zhenxieNames.length && jixieNames.length) {
      warnings.push({
        type: 'resonance',
        msg: `偏谐互斥: 队伍同时有震谐(${zhenxieNames.join('/')})与集谐(${jixieNames.join('/')}),同一敌人只能存在一种偏移`
      });
    }

    steps.forEach((s, i) => {
      const duration = stepDuration(s);
      const snap = {
        index: i,
        start: t,
        duration: 0,
        end: 0,
        variation: 0,
        stacks: {},
        effect: null,
        triggered: false,
        variationFull: null,
        switchTo: null
      };

      if (s.type === 'switch') {
        const target = resolve(s.to);
        const full = variation >= 99.5;
        snap.variationFull = full;
        snap.switchTo = s.to;

        // 切出当前同奏持有者: 第 2 次及以后切入后，最近连续两次切入的在场期间都未放共鸣解放(R)，在切人这一步提示
        const leaving = currentCharId ? resolve(currentCharId) : null;
        if (leaving && (leaving.marks || []).includes('同奏')) {
          const leavingState = concertState.get(leaving.id);
          if (leavingState) {
            if (leavingState.entries >= 2 && !leavingState.usedUlt &&
                leavingState.lastUsedUlt === false && !leavingState.warned) {
              leavingState.warned = true;
              warnings.push({
                type: 'concert',
                step: i,
                msg: `第 ${i + 1} 步切出 ${leaving.name} (同奏持有者) 前未放共鸣解放(R),放完再切人可让后续切人响应同奏`
              });
            }
            leavingState.lastUsedUlt = leavingState.usedUlt;
            leavingState.usedUlt = false;
          }
        }

        if (target && (target.marks || []).includes('同奏')) {
          const state = concertState.get(target.id) ||
            { entries: 0, usedUlt: false, lastUsedUlt: null, warned: false };
          state.entries += 1;
          state.usedUlt = false;
          concertState.set(target.id, state);
        }

        variation = 0;
        currentCharId = s.to;

      } else if (s.type === 'note') {
        currentCharId = s.to || currentCharId;

      } else {
        const char = resolve(s.charId);

        // noAnomaly: 只打属性直伤、不施加异常效应的角色；闪避等动作也不叠层
        // 千咲 / 夏空: 开大前的技能不叠层（大招本身也不叠，从下一步开始生效）
        const gain = Number.isFinite(STACK_GAIN[s.action]) ? STACK_GAIN[s.action] : 1;
        const gated = char && typeof anomalyRequiresUltimate === 'function' &&
          anomalyRequiresUltimate(char) && !ultUsed.has(char.id);
        if (char && !char.noAnomaly && gain > 0 && !gated) {
          const ae = getAnomalyEffect(char.element);
          if (ae) {
            const prev = stacks[char.element] || 0;
            const next = Math.min(ae.maxStack, prev + gain);
            const triggered = prev >= ae.maxStack;  // 已满层再叠 → 触发

            snap.effect = {
              key: char.element,
              name: ae.name,
              prev,
              next,
              max: ae.maxStack
            };
            snap.triggered = triggered;

            stacks[char.element] = next;
            if (triggered) triggeredCount[ae.name] = (triggeredCount[ae.name] || 0) + 1;
          }
        }
        if (char && s.action === 'ultimate') ultUsed.add(char.id);
        if (char && (char.marks || []).includes('同奏') && isConcertUltimateStep(char, s)) {
          const state = concertState.get(char.id) ||
            { entries: 0, usedUlt: false, lastUsedUlt: null, warned: false };
          state.usedUlt = true;
          concertState.set(char.id, state);
        }
        currentCharId = s.charId;
      }

      t += duration;
      snap.duration = duration;
      snap.end = t;

      // 本步结束后变奏条增长
      variation = Math.min(100, variation + duration * VARIATION_PER_SEC);
      snap.variation = Math.round(variation);
      snap.stacks = Object.assign({}, stacks);

      snapshots.push(snap);
    });

    return {
      snapshots,
      warnings,
      totalTime: t,
      stacks,
      triggeredCount,
      finalVariation: Math.round(variation)
    };
  }

  return {
    simulate,
    stepDuration,
    ACTION_DURATION,
    STEP_DURATION
  };
})();
