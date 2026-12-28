/* 推荐轴规划：操作模板只读；展开、计时与评分分别由 rotation-operations / rotation-timing / rotation-strategies 提供。 */
function RotationPlanner(profileOf) {
  'use strict';

  const LEGACY_ERROR = '已录入手法无法在30秒内完整安排，已保留原轴。';
  const HANDOFF_ERROR = '无法按已录入的换人顺序切入主C，已保留原轴。';
  const VISIT_ERROR = '无法满足连续切人与变奏入场要求，已保留原轴。';
  const COOLDOWN_ERROR = '共鸣解放冷却与30秒循环限制冲突，已保留原轴。';
  const PENDING_RE = /需确认|待确认|未确认|需协奏就绪/;

  // 推荐轴用: 判断输出角色的主要输出方式（仅用于无核实手法角色的默认展开）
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

  function phaseLabel(phase) {
    return phase === 'startup' ? '启动轴' : '循环轴';
  }

  // 每段独立上下文：多次出场、短版、交接与超时都只看本段
  function newOps(ids, phase, shortIds) {
    return {
      ids, phase,
      shortIds: new Set(shortIds || []),
      keep: new Set(), optional: [], uses: [], legacy: new Set()
    };
  }

  function cloneOps(ops) {
    return {
      ids: ops.ids, phase: ops.phase,
      shortIds: new Set(ops.shortIds), keep: new Set(ops.keep),
      optional: ops.optional.map(unit => unit.slice()),
      uses: ops.uses.slice(), legacy: new Set(ops.legacy)
    };
  }

  // C 只读本次实际选中的模板与有效条件，复制一份避免试算污染
  function cloneUse(use) {
    return {
      charId: use.charId, phase: use.phase, kind: use.kind, id: use.id,
      visitNumber: use.visitNumber,
      entryConditions: (use.entryConditions || []).slice(),
      exitTarget: use.exitTarget == null ? null : use.exitTarget,
      exitConditions: (use.exitConditions || []).slice(),
      placement: use.placement == null ? null : use.placement
    };
  }

  /* ---------- 一键生成推荐轴 (本地规则, 非 LLM) ---------- */
  // 枚举合法出场排列：逐段展开手法 → 压缩到 30 秒 → 复核冷却；先淘汰不合法候选，再用 C 评分决胜。
  function generateRotation(teamIds) {
    const ids = [...new Set((teamIds || []).filter(id => getChar(id)))];
    if (!ids.length) return null;
    const failed = error => ({ startupSteps: [], loopSteps: [], error });
    if (ids.length > 3) return failed('推荐轴最多支持三位角色。');
    const candidates = [];
    let reason = '', total = 0;
    const search = (order, rest) => {
      if (rest.length) {
        rest.forEach(c => search([...order, c], rest.filter(other => c !== other)));
        return;
      }
      total += 1;
      const plan = planOrder(ids, order);
      if (plan.error) {
        reason ||= plan.error;
        return;
      }
      candidates.push(plan.args);
    };
    search([], ids.map(getChar));
    const ranked = RotationStrategies.rank(candidates, { ids, profileOf });
    if (!ranked.length) return failed(reason || '无法在30秒内满足冷却要求，已保留原轴。');
    const best = ranked[0];
    return {
      startupSteps: best.candidate.plan.startup.steps,
      loopSteps: best.candidate.plan.loop.steps,
      report: buildReport(best, { total, valid: ranked.length })
    };
  }

  function planOrder(ids, order) {
    const outputs = order.filter(c => c.role === 'output');
    const mainOutput = outputs.at(-1) || order.at(-1);
    const ctx = { ids, order, mainOutput, outputs };
    const startup = buildSegment(ctx, 'startup');
    if (startup.error) return { error: startup.error };
    const loop = buildSegment(ctx, 'loop');
    if (loop.error) return { error: loop.error };
    // 末步注释只作段落标记: 去掉它, 让循环最后一步落在真实操作上直接回卷
    stripTrailingNotes(startup.steps);
    stripTrailingNotes(loop.steps);
    if (!validVisits(startup.steps, ids) ||
        !validVisits(loop.steps, ids, startup.steps.at(-1)?.charId) ||
        !validVisits(loop.steps, ids, loop.steps.at(-1)?.charId)) {
      return { error: VISIT_ERROR };
    }
    const settled = resolveCooldown(ctx, startup, loop);
    if (settled.error) return { error: settled.error };
    const segments = [settled.startup, settled.loop];
    const collect = read => [...new Set(segments.flatMap(seg => read(seg.ops)))];
    const args = {
      ids,
      startupSteps: settled.startup.steps,
      loopSteps: settled.loop.steps,
      wait: settled.wait,
      shortIds: collect(ops => usedIds(ops, 'short')),
      legacyIds: collect(ops => [...ops.legacy]),
      omittedGroups: segments.reduce((sum, seg) => sum + seg.fit.omittedGroups, 0),
      multi: Boolean(settled.startup.multi || settled.loop.multi),
      selectedUses: {
        startup: settled.startup.ops.uses.map(cloneUse),
        loop: settled.loop.ops.uses.map(cloneUse)
      },
      plan: { startup: settled.startup, loop: settled.loop, wait: settled.wait }
    };
    return { args };
  }

  // 每段先按完整手法展开并压缩；只有该段不合规时才依次尝试辅助、副C、主C的已核实短版
  function buildSegment(ctx, phase) {
    const build = ops => {
      const picked = RotationOperations.selectMulti(ctx.order, ops);
      if (picked.error) return { error: picked.error };
      const multi = picked.multi;
      const steps = multi
        ? RotationOperations.buildInterleaved(ctx.order, multi, ops,
          (list, char, loop) => appendLegacy(list, char, loop, ops))
        : phase === 'startup' ? buildStartup(ctx, ops) : buildLoop(ctx, ops);
      if (!steps) return { error: ops.error || LEGACY_ERROR };
      if (!applyMainHandoff(steps, ops, Boolean(multi))) return { error: HANDOFF_ERROR };
      addConcertoHints(steps, ops);
      addPrelude(steps, ops);
      return { steps, ops, multi: Boolean(multi) };
    };
    const base = build(newOps(ctx.ids, phase));
    if (base.error) return base;
    const fit = RotationTiming.fit(base.steps, base.ops);
    if (fit.ok) return Object.assign(base, { fit, degraded: false });
    const priority = shortPriority(ctx.order).map(c => c.id);
    for (let i = 0; i < priority.length; i++) {
      const ops = newOps(ctx.ids, phase, priority.slice(0, i + 1));
      const attempt = build(ops);
      if (attempt.error) continue;
      const attempted = RotationTiming.fit(attempt.steps, attempt.ops);
      if (attempted.ok) return Object.assign(attempt, { fit: attempted, degraded: true });
    }
    // 通用回退动作只在最后一轮允许安全裁剪（不删核心、切人与角色最后技能）
    const fallback = build(newOps(ctx.ids, phase));
    if (!fallback.error) {
      const trimmed = RotationTiming.fit(fallback.steps, fallback.ops, { allowLegacyTrim: true });
      if (trimmed.ok) return Object.assign(fallback, { fit: trimmed, degraded: false });
    }
    return {
      error: phaseLabel(phase) + '超过30秒（还需压缩 ' + fit.overBy.toFixed(1) + ' 秒），已保留原轴。'
    };
  }

  // 超时段优先让辅助降级，其次副C，最后主C；同段多次尝试按该顺序累加
  function shortPriority(order) {
    const tiers = [
      c => c.role === 'buffer' || (c.roles || []).includes('support'),
      c => c.role !== 'buffer' && (c.roles || []).includes('sub'),
      c => c.role !== 'buffer' && (c.roles || []).includes('main')
    ];
    const out = [];
    tiers.forEach(match => order.forEach(c => {
      if (match(c) && !out.includes(c)) out.push(c);
    }));
    return out;
  }

  function usedIds(ops, kind) {
    return [...new Set(ops.uses.filter(use => use.kind === kind).map(use => use.charId))];
  }

  function addConcertoHints(steps, ops) {
    for (let i = 1; i < steps.length; i++) {
      const previous = steps[i - 1];
      if (steps[i].type === 'switch' && previous.type === 'skill' &&
          RotationOperations.operationFor(previous.charId, ops)?.exitConditions?.includes('concerto-full')) {
        steps[i].hint = ['协奏满后切人（实际需确认）', steps[i].hint].filter(Boolean).join('；');
      }
    }
  }

  // 开局等待等 prelude 只保留给实际出场的角色
  function addPrelude(steps, ops) {
    const included = new Set(steps.filter(step => step.type === 'skill').map(step => step.charId));
    steps.unshift(...[...included].flatMap(id =>
      (RotationOperations.operationFor(id, ops)?.prelude || []).map(step => ({ ...step }))));
  }

  function applyMainHandoff(steps, ops, multi) {
    const ids = ops.ids.filter(id => RotationOperations.operationFor(id, ops)?.exitTarget === 'main-output');
    if (!ids.every(id => arrangeMainHandoff(steps, ops, multi, id))) return false;
    if (ids.length < 2) return true;
    const order = steps.filter(step => step.type === 'switch').map(step => step.to);
    const isMain = id => getChar(id)?.roles?.includes('main');
    return !order.some(isMain) || ids.every(id => isMain(order[order.indexOf(id) + 1]));
  }

  function arrangeMainHandoff(steps, ops, multi, id) {
    const starts = steps.flatMap((step, i) => step.type === 'switch' ? [i] : []);
    const from = starts.findIndex(i => steps[i].to === id);
    if (from < 0) return false;
    const isMain = i => getChar(steps[i]?.to)?.roles?.includes('main');
    const next = starts[from + 1];
    if (!starts.some(isMain)) {
      const step = steps[next ?? steps.length - 1];
      step.hint = [step.hint, '主C未确认'].filter(Boolean).join('；');
      return true;
    }
    if (next !== undefined && isMain(next)) return true;
    if (multi && from === 0) return false;
    const before = starts[from - 1], after = starts[from + 1];
    if (multi && before !== undefined && after !== undefined && steps[before].to === steps[after].to) return false;
    const target = starts.find((i, j) => {
      if (!isMain(i) || (multi && !j)) return false;
      const previous = steps[starts[j - 1]]?.to;
      const priorPlan = multi && RotationOperations.operationFor(previous, ops, 'multi-visit');
      return priorPlan?.exitTarget !== 'main-output' ||
        starts.slice(0, j).filter(index => steps[index].to === previous).length < priorPlan.visits.length;
    });
    if (target === undefined) return false;
    const start = starts[from];
    const chunk = steps.splice(start, (next ?? steps.length) - start);
    steps.splice(target > start ? target - chunk.length : target, 0, ...chunk);
    return true;
  }

  function appendLegacy(steps, char, loop, ops) {
    if (ops) ops.legacy.add(char.id);
    const actions = ['echo', 'resonance'];
    if (loop || char.role === 'output') actions.push('ultimate');
    if (loop && char.role === 'output') {
      actions.push(damageFocus(char) === 'normal' ? 'normal' : 'heavy', 'normal');
    }
    actions.push('assist');
    actions.forEach(action => steps.push({ type: 'skill', charId: char.id, action }));
  }

  function buildStartup(ctx, ops) {
    const { order, mainOutput } = ctx;
    const steps = [];
    if (order.length > 1) steps.push({ type: 'switch', to: order[0].id });

    order.forEach((c, index) => {
      if (index) steps.push({ type: 'switch', to: c.id });
      const seq = RotationOperations.operationFor(c.id, ops);
      if (seq) {
        RotationOperations.appendOperation(steps, c, seq, ops);
        return;
      }
      appendLegacy(steps, c, false, ops);
    });

    if (RotationOperations.operationFor(mainOutput.id, ops) || mainOutput !== order.at(-1)) return steps;
    steps.push({ type: 'skill', charId: mainOutput.id, action: 'resonance' });
    steps.push({ type: 'skill', charId: mainOutput.id, action: 'heavy' });
    return steps;
  }

  function buildLoop(ctx, ops) {
    const { order, mainOutput, outputs } = ctx;
    const steps = [];
    if (order.length > 1) steps.push({ type: 'switch', to: order[0].id });

    order.forEach((c, index) => {
      const seq = RotationOperations.operationFor(c.id, ops);
      if (index > 0) steps.push({ type: 'switch', to: c.id });
      if (seq) {
        RotationOperations.appendOperation(steps, c, seq, ops);
        return;
      }
      appendLegacy(steps, c, true, ops);
    });

    if (outputs.length && mainOutput === order.at(-1) && !RotationOperations.operationFor(mainOutput.id, ops)) {
      // 段落标记用自动推进: 不要求玩家在循环中按 F10
      steps.push({ type: 'note', text: '--- 核心循环 ---', advance: 'auto' });
      steps.push({ type: 'skill', charId: mainOutput.id, action: 'resonance' });
      steps.push({ type: 'skill', charId: mainOutput.id, action: 'heavy' });
    }
    return steps;
  }

  // 启动接循环、循环接循环：轮内冲突直接淘汰；轮间缺口先补已核实 filler，再插入自动等待
  function resolveCooldown(ctx, startup, loop) {
    let gap = RotationTiming.cooldownGap(startup.steps, loop.steps, ctx.ids);
    if (gap.conflict) return { error: gap.conflict.msg + '。同一轮内重复释放，已保留原轴。' };
    let wait = gap.wait;
    if (wait > 0) {
      const filled = tryFill(ctx, cooldownTarget(ctx, startup.steps, loop.steps), startup, loop);
      if (filled) {
        startup = filled.startup;
        loop = filled.loop;
        gap = RotationTiming.cooldownGap(startup.steps, loop.steps, ctx.ids);
        if (gap.conflict) return { error: gap.conflict.msg + '。同一轮内重复释放，已保留原轴。' };
        wait = gap.wait;
      }
      if (wait > 0) {
        loop.steps.unshift({
          type: 'note', advance: 'auto', duration: wait,
          text: '等待共鸣解放冷却 ' + wait + ' 秒'
        });
        // 等待只能从冲突动作之后的按键间隔中腾出时间，否则该动作又会提前
        const refit = RotationTiming.fit(loop.steps, loop.ops, { after: gap.lastConflict + 1 });
        if (!refit.ok) return { error: '循环轴等待共鸣解放冷却后超过30秒，已保留原轴。' };
        loop = { steps: loop.steps, ops: loop.ops, fit: mergeFit(loop.fit, refit),
          degraded: loop.degraded, multi: loop.multi };
        const checked = RotationTiming.cooldownGap(startup.steps, loop.steps, ctx.ids);
        if (checked.conflict || checked.wait) return { error: COOLDOWN_ERROR };
      }
    }
    return { startup, loop, wait };
  }

  function mergeFit(first, second) {
    return {
      ok: second.ok, seconds: second.seconds,
      compressed: first.compressed + second.compressed,
      savedSeconds: Math.round((first.savedSeconds + second.savedSeconds) * 10) / 10,
      omittedGroups: first.omittedGroups + second.omittedGroups,
      legacyTrimmed: first.legacyTrimmed + second.legacyTrimmed
    };
  }

  // 缺口角色来自 StepWarnings 的冷却警告；没有角色信息时不做任何猜测
  function cooldownTarget(ctx, startup, loop) {
    const warnings = StepWarnings.analyze(startup, loop.concat(loop), ctx.ids).warnings || [];
    let pick = null;
    warnings.forEach(warning => {
      if (warning.type !== 'cooldown' || !warning.charId) return;
      if (!pick || (warning.remaining || 0) > (pick.remaining || 0)) pick = warning;
    });
    return pick ? pick.charId : null;
  }

  function activeOf(steps) {
    const last = steps.filter(step => step.type !== 'note').at(-1);
    return last?.type === 'switch' ? last.to : last?.charId;
  }

  // 按阶段/优先级枚举全部已核实补充手法；能否使用仍由 canUseFiller 判定
  function fillerCandidates(charId, phase) {
    const sequences = CharacterOperations[charId] && CharacterOperations[charId].sequences;
    if (!Array.isArray(sequences)) return [];
    return sequences
      .map((seq, index) => ({ seq, index }))
      .filter(({ seq }) => seq && seq.kind === 'filler' && seq.status === 'verified' &&
        (seq.phase === phase || seq.phase === 'both'))
      .sort((a, b) => (a.seq.phase === phase ? 0 : 1) - (b.seq.phase === phase ? 0 : 1) ||
        (Number.isFinite(b.seq.priority) ? b.seq.priority : 0) -
        (Number.isFinite(a.seq.priority) ? a.seq.priority : 0) || a.index - b.index)
      .map(item => item.seq);
  }

  /* 冷却缺口只允许用满足条件的已验证 filler 补时，绝不创造动作:
   *   留场: 段末仍在场的角色，placement=before-loop 且无入场要求，不增加登场次数
   *   再入场: 缺口角色已离场、显式 allowReentry 且能合法切回，才增加一次登场
   * 启动留场 × 循环留场 × 循环再入场 组合枚举（每组含“不使用”），
   * 完整模拟后淘汰超时/非法切人/轮内冲突，选剩余等待最少的方案。 */
  function tryFill(ctx, charId, startup, loop) {
    const groups = [];
    const addGroup = (name, id, mode) => {
      if (!id) return;
      const char = getChar(id);
      if (!char) return;
      const activeId = activeOf((name === 'startup' ? startup : loop).steps);
      const usable = fillerCandidates(id, name).filter(filler =>
        RotationOperations.canUseFiller(filler, { mode, ids: ctx.ids, charId: id, phase: name, activeId }).ok);
      if (usable.length) groups.push({ name, char, mode, usable });
    };
    addGroup('startup', activeOf(startup.steps), 'stay');
    addGroup('loop', activeOf(loop.steps), 'stay');
    addGroup('loop', charId, 'reentry');
    if (!groups.length) return null;

    // 每组按“单独使用时的剩余等待”排序并限量，结果与模板录入顺序无关
    const plans = groups.map(group => {
      const scored = group.usable.map(filler => {
        const filled = applyFiller(ctx,
          { name: group.name, filler, char: group.char, mode: group.mode }, startup, loop);
        if (!filled) return null;
        const gap = RotationTiming.cooldownGap(filled.startup.steps, filled.loop.steps, ctx.ids);
        if (gap.conflict) return null;
        return { filler, wait: gap.wait };
      }).filter(Boolean)
        .sort((a, b) => a.wait - b.wait || String(a.filler.id).localeCompare(String(b.filler.id)));
      return [null].concat(scored.slice(0, 3).map(item => item.filler));
    });

    const initial = RotationTiming.cooldownGap(startup.steps, loop.steps, ctx.ids).wait;
    const total = plans.reduce((count, options) => count * options.length, 1);
    if (total > 128) return null; // 兜底：补充手法异常多时不做无界枚举
    let best = null;
    const walk = (index, chosen) => {
      if (index < plans.length) {
        plans[index].forEach(filler => walk(index + 1, chosen.concat([filler])));
        return;
      }
      let current = { startup, loop };
      let used = 0;
      for (let i = 0; i < groups.length; i += 1) {
        const filler = chosen[i];
        if (!filler) continue;
        const filled = applyFiller(ctx,
          { name: groups[i].name, filler, char: groups[i].char, mode: groups[i].mode },
          current.startup, current.loop);
        if (!filled) return;
        current = { startup: filled.startup, loop: filled.loop };
        used += 1;
      }
      const gap = RotationTiming.cooldownGap(current.startup.steps, current.loop.steps, ctx.ids);
      if (gap.conflict || gap.wait >= initial) return;
      if (!best || gap.wait < best.wait - 1e-9 ||
          (Math.abs(gap.wait - best.wait) <= 1e-9 && used < best.used)) {
        best = { wait: gap.wait, used, startup: current.startup, loop: current.loop };
      }
    };
    walk(0, []);
    return best ? { wait: best.wait, startup: best.startup, loop: best.loop } : null;
  }

  // 试算隔离：步骤逐个复制，ops 及其 keep/optional 另存一份，失败不影响原候选
  function applyFiller(ctx, attempt, startup, loop) {
    const target = attempt.name === 'startup' ? startup : loop;
    const steps = target.steps.map(step => ({ ...step }));
    const ops = cloneOps(target.ops);
    if (attempt.mode === 'reentry') steps.push({ type: 'switch', to: attempt.char.id });
    const before = steps.length;
    RotationOperations.appendOperation(steps, attempt.char, attempt.filler, ops, {
      kind: 'filler', id: attempt.filler.id, mode: attempt.mode
    });
    if (steps.length === before) return null;
    // 补时不得让切人失效（含循环回卷），也不得让该段超过 30 秒
    if (attempt.name === 'startup') {
      if (!validVisits(steps, ctx.ids)) return null;
      if (!validVisits(loop.steps, ctx.ids, activeOf(steps))) return null;
    } else if (!validVisits(steps, ctx.ids, activeOf(startup.steps)) ||
        !validVisits(steps, ctx.ids, activeOf(steps))) {
      return null;
    }
    const fit = RotationTiming.fit(steps, ops);
    if (!fit.ok) return null;
    const segment = { steps, ops, fit, degraded: target.degraded, multi: target.multi };
    return attempt.name === 'startup' ? { startup: segment, loop } : { startup, loop: segment };
  }

  function validVisits(steps, ids, active) {
    const seen = new Set();
    for (const step of steps) {
      if (step.type === 'switch') {
        if (step.to === active || !ids.includes(step.to)) return false;
        active = step.to;
      } else if (step.type === 'skill') {
        if (ids.length > 1 && active !== step.charId) return false;
        seen.add(step.charId);
      }
    }
    return seen.size === ids.length && steps.at(-1)?.type === 'skill';
  }

  function stripTrailingNotes(list) {
    while (list.length > 1 && list[list.length - 1].type === 'note') list.pop();
  }

  function secondsOf(steps, ids) {
    return Math.round(Simulator.simulate(steps, ids).totalTime * 10) / 10;
  }

  // 待确认条件来自最终步骤提示、实际选中的模板条件与 C 的主C未确认提示，去重后交给 D
  function conditionsOf(segments, pending) {
    const out = [];
    const add = text => {
      const value = typeof text === 'string' ? text.trim() : '';
      if (value && !out.includes(value)) out.push(value);
    };
    segments.forEach(seg => {
      seg.steps.forEach(step => {
        const hint = typeof step.hint === 'string' ? step.hint : '';
        hint.split(/[；;]/).forEach(part => {
          if (PENDING_RE.test(part)) add(part);
        });
      });
      seg.ops.uses.forEach(use => {
        if ((use.entryConditions || []).includes('intro')) add('变奏入场（需协奏就绪）');
        if ((use.exitConditions || []).includes('concerto-full')) add('协奏满后切人（实际需确认）');
      });
    });
    (Array.isArray(pending) ? pending : []).forEach(text => add(text ? '主C未确认：' + text : ''));
    return out;
  }

  // 报告字段与任务 D 约定一致；统计只取最终选中的候选
  function buildReport(best, stats) {
    const evaluation = best.evaluation;
    const plan = best.candidate.plan;
    const segments = [plan.startup, plan.loop];
    const collect = read => [...new Set(segments.flatMap(seg => read(seg.ops)))];
    const order = reportOrder(plan.loop.steps);
    const startupOrder = reportOrder(plan.startup.steps);
    const fits = segments.map(seg => seg.fit);
    return {
      score: evaluation.score,
      breakdown: evaluation.breakdown,
      strategy: evaluation.strategy,
      order: order.length ? order : startupOrder,
      startupTime: secondsOf(plan.startup.steps, best.candidate.ids),
      loopTime: secondsOf(plan.loop.steps, best.candidate.ids),
      wait: plan.wait,
      shortIds: collect(ops => usedIds(ops, 'short')),
      transitionIds: collect(ops => usedIds(ops, 'transition')),
      fillerIds: collect(ops => usedIds(ops, 'filler')),
      fallbackIds: collect(ops => [...ops.legacy]),
      compressed: fits.reduce((sum, fit) => sum + fit.compressed, 0),
      savedSeconds: Math.round(fits.reduce((sum, fit) => sum + fit.savedSeconds, 0) * 10) / 10,
      omittedGroups: fits.reduce((sum, fit) => sum + fit.omittedGroups, 0),
      legacyTrimmed: fits.reduce((sum, fit) => sum + fit.legacyTrimmed, 0),
      candidates: stats.total,
      validCandidates: stats.valid,
      conditional: conditionsOf(segments, evaluation.detail && evaluation.detail.pending)
    };
  }

  // 出场顺序：优先切换目标；单人队没有切人时取首位技能角色
  function reportOrder(list) {
    const out = [];
    list.forEach(step => {
      if (step.type === 'switch' && typeof step.to === 'string' && step.to) out.push(step.to);
      else if (step.type === 'skill' && typeof step.charId === 'string' && step.charId && !out.length) {
        out.push(step.charId);
      }
    });
    return out;
  }

  return generateRotation;
}
