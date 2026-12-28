/* ============================================================
 * 鸣潮可视化排轴器 · 推荐轴操作库
 *
 * 从 rotation-planner 提取的只读操作选择、展开与多次出场编排。
 * 模板来自 data/character-operations.js，本模块只读取，不修改模板。
 *
 * 序列默认语义:
 *   entryConditions 默认 ['switch']。switch 始终可满足；intro 需要至少两位
 *     队员；ultimate 需要已确认解放就绪（ops.ultimateReady）。未识别的条件
 *     无法判定，一律视为未满足。
 *   exitConditions 默认 []。switch / concerto-full 只作为交接提示依据，
 *     未知条件不会被当成已满足。
 *   exitTarget 默认 null；只识别 'main-output'（必须交接给主 C），其他值按 null
 *     处理，不声称交接条件已满足。
 *   requiresUltimate 默认 false；为 true 时仅在该角色解放明确就绪时选用。
 *   group.optional 默认 false；可选组不进入 keep，整组步骤数组记录到 ops.optional。
 *   movable 默认 false；本模块保持展开位置，仅把标记留给 E 的编排使用。
 *   priority 默认 0，数值大的优先；条件与优先级相同时按模板定义顺序稳定选择。
 *
 * 大招就绪与已释放:
 *   hasUltimate 只认 ultimateReady（布尔或角色集合），不扫描 keep / uses 中
 *   已经释放过的共鸣解放步骤。已释放不能证明冷却结束，更不能证明当前就绪。
 *
 * ops.uses 共同接口:
 *   { charId, phase, kind, id, visitNumber, entryConditions, exitTarget,
 *     exitConditions, placement }
 *   visitNumber 为本段内该角色第几次实际登场（从 1 开始）；留场 filler 不增加
 *   登场次数，重新切入才增加。多次出场的整套末尾交接只落在最后一次指定登场，
 *   逐次有明确要求时按该次记录。
 * ============================================================ */

const RotationOperations = (function () {
  'use strict';

  function ensureSet(value) {
    return value && typeof value.has === 'function' && typeof value.add === 'function'
      ? value
      : new Set(Array.isArray(value) ? value : []);
  }

  // E 可以只传 ids / phase / keep / optional，其余字段在此补齐。
  function ensureOps(ops) {
    if (!ops) return null;
    if (!Array.isArray(ops.ids)) ops.ids = [];
    ops.shortIds = ensureSet(ops.shortIds);
    ops.keep = ensureSet(ops.keep);
    if (!Array.isArray(ops.optional)) ops.optional = [];
    if (!Array.isArray(ops.uses)) ops.uses = [];
    return ops;
  }

  function fail(ops, error) {
    if (ops) ops.error = error;
    return null;
  }

  // 只认显式“已就绪”。已释放的共鸣解放步骤不能证明冷却结束。
  function hasUltimate(charId, context) {
    const ready = context && context.ultimateReady;
    if (ready === true) return true;
    if (ready && typeof ready.has === 'function') return ready.has(charId);
    if (Array.isArray(ready)) return ready.indexOf(charId) >= 0;
    return false;
  }

  // 未识别的入场条件无法判定，不能擅自当作已满足。
  function entrySatisfied(conditions, charId, ops) {
    const list = Array.isArray(conditions) && conditions.length ? conditions : ['switch'];
    return list.every(condition => {
      if (condition === 'switch') return true;
      if (condition === 'intro') return ops.ids.length > 1;
      if (condition === 'ultimate') return hasUltimate(charId, ops);
      return false;
    });
  }

  function phaseRank(seq, ops) {
    return seq.phase === ops.phase ? 0 : seq.phase === 'both' ? 1 : 2;
  }

  // 精确阶段优先，其次 both；同阶段按 priority 从高到低，平分保留模板顺序。
  // gateResources=false 仅用于继承字段，避免基础手法因当前资源未就绪而找不到。
  function firstTemplate(charId, kind, ops, allow, gateResources) {
    const sequences = CharacterOperations[charId] && CharacterOperations[charId].sequences;
    if (!Array.isArray(sequences)) return null;
    let best = null;
    sequences.forEach(seq => {
      if (!seq || (seq.kind || 'basic') !== kind || seq.status !== 'verified') return;
      const rank = phaseRank(seq, ops);
      if (rank > 1 || (allow && !allow(seq))) return;
      if (gateResources !== false) {
        if (!entrySatisfied(seq.entryConditions, charId, ops)) return;
        if (seq.requiresUltimate === true && !hasUltimate(charId, ops)) return;
      }
      const priority = Number.isFinite(seq.priority) ? seq.priority : 0;
      if (!best || rank < best.rank || (rank === best.rank && priority > best.priority)) {
        best = { seq, rank, priority };
      }
    });
    return best ? best.seq : null;
  }

  function firstVerified(charId, kind, ops, allow) {
    return firstTemplate(charId, kind, ops, allow, true);
  }

  // 短版继承基础手法的入场条件、交接、开局等待与解放条件，避免压时间时丢信息。
  function withBasicDefaults(seq, charId, ops) {
    const basic = firstTemplate(charId, 'basic', ops, null, false);
    if (!basic) return seq;
    const merged = {};
    if ((!Array.isArray(seq.prelude) || !seq.prelude.length) &&
        Array.isArray(basic.prelude) && basic.prelude.length) {
      merged.prelude = basic.prelude;
    }
    if (!seq.exitTarget && basic.exitTarget) merged.exitTarget = basic.exitTarget;
    if ((!Array.isArray(seq.exitConditions) || !seq.exitConditions.length) &&
        Array.isArray(basic.exitConditions) && basic.exitConditions.length) {
      merged.exitConditions = basic.exitConditions;
    }
    if ((!Array.isArray(seq.entryConditions) || !seq.entryConditions.length) &&
        Array.isArray(basic.entryConditions) && basic.entryConditions.length) {
      merged.entryConditions = basic.entryConditions;
    }
    if (!seq.entryHint && basic.entryHint) merged.entryHint = basic.entryHint;
    if (seq.requiresUltimate !== true && seq.requiresUltimate !== false &&
        basic.requiresUltimate === true) {
      merged.requiresUltimate = true;
    }
    return Object.keys(merged).length ? Object.assign({}, seq, merged) : seq;
  }

  function shortFor(charId, ops) {
    const short = firstVerified(charId, 'short', ops);
    if (!short) return null;
    const merged = withBasicDefaults(short, charId, ops);
    // 继承来的入场条件与 requiresUltimate 仍要在返回前复核，不能只信短版自身字段。
    if (!entrySatisfied(merged.entryConditions, charId, ops)) return null;
    if (merged.requiresUltimate === true && !hasUltimate(charId, ops)) return null;
    return merged;
  }

  function operationFor(charId, ops, kind) {
    if (!ensureOps(ops)) return null;
    if (typeof CharacterOperations === 'undefined' || !CharacterOperations[charId]) return null;
    const type = kind || 'basic';
    if (type === 'multi-visit' && ops.ids.length < 2) return null;
    if (type === 'basic' && ops.shortIds.has(charId)) {
      return shortFor(charId, ops) || firstVerified(charId, 'basic', ops);
    }
    if (type === 'short') return shortFor(charId, ops);
    return firstVerified(charId, type, ops);
  }

  function isStayUse(use) {
    return use.kind === 'filler' && use.placement === 'before-loop';
  }

  function entryCount(charId, ops) {
    let count = 0;
    for (const use of ops.uses) {
      if (use.charId === charId && !isStayUse(use)) count += 1;
    }
    return count;
  }

  function hasContextKey(context, key) {
    return Boolean(context) && Object.prototype.hasOwnProperty.call(context, key);
  }

  function useVisitNumber(charId, ops, context) {
    if (context && Number.isInteger(context.visitNumber) && context.visitNumber > 0) {
      return context.visitNumber;
    }
    const prior = entryCount(charId, ops);
    return context && context.mode === 'stay' ? Math.max(prior, 1) : prior + 1;
  }

  function useEntryConditions(seq, context) {
    if (context && Array.isArray(context.entryConditions)) return context.entryConditions.slice();
    const raw = seq.entryConditions;
    if (context && context.mode === 'stay') return Array.isArray(raw) ? raw.slice() : ['switch'];
    return Array.isArray(raw) && raw.length ? raw.slice() : ['switch'];
  }

  // 记录实际选中的模板与本次 visit 的有效条件，模板本身不被修改。
  function effectiveUse(char, seq, ops, context) {
    return {
      charId: char.id,
      phase: ops.phase,
      kind: (context && context.kind) || seq.kind || 'basic',
      id: (context && context.id) || seq.id || null,
      visitNumber: useVisitNumber(char.id, ops, context),
      entryConditions: useEntryConditions(seq, context),
      exitTarget: hasContextKey(context, 'exitTarget') ? context.exitTarget : (seq.exitTarget ?? null),
      exitConditions: hasContextKey(context, 'exitConditions') && Array.isArray(context.exitConditions)
        ? context.exitConditions.slice()
        : (Array.isArray(seq.exitConditions) ? seq.exitConditions.slice() : []),
      placement: hasContextKey(context, 'placement') ? context.placement : (seq.placement ?? null)
    };
  }

  // 展开模板: 生成独立步骤对象；核心动作进 keep，可选组整组进 optional。
  function appendOperation(steps, char, seq, ops, context) {
    if (!seq || !char) return steps;
    ensureOps(ops);
    const entry = steps[steps.length - 1];
    const conditions = Array.isArray(seq.entryConditions) ? seq.entryConditions : [];
    if (entry && entry.type === 'switch' && entry.to === char.id && ops.ids.length > 1 &&
        conditions.includes('intro')) {
      entry.hint = ['变奏入场（需协奏就绪）', seq.entryHint].filter(Boolean).join('；');
    }
    const groups = Array.isArray(seq.groups) ? seq.groups : [];
    groups.forEach(group => {
      const unit = [];
      const repeat = Number.isInteger(group.repeat) && group.repeat > 0 ? group.repeat : 1;
      for (let rep = 0; rep < repeat; rep++) {
        (Array.isArray(group.actions) ? group.actions : []).forEach(descriptor => {
          const step = { type: 'skill', charId: char.id, action: descriptor.action };
          if (Number.isFinite(descriptor.duration)) step.duration = descriptor.duration;
          if (descriptor.variant) step.variant = descriptor.variant;
          if (typeof AxisFile !== 'undefined' && AxisFile.isInput(descriptor.input)) {
            step.input = descriptor.input;
          }
          if (Number.isFinite(descriptor.holdMs)) step.holdMs = descriptor.holdMs;
          if (typeof descriptor.hint === 'string' && descriptor.hint) step.hint = descriptor.hint;
          unit.push(step);
        });
      }
      if (group.optional && unit.length) ops.optional.push(unit);
      else unit.forEach(step => ops.keep.add(step));
      steps.push(...unit);
    });
    ops.uses.push(effectiveUse(char, seq, ops, context));
    return steps;
  }

  // filler 的 before-loop 只用于留场补时，不能当作再次切入的手法。
  function reentryFiller(charId, ops) {
    return firstVerified(charId, 'filler', ops, seq =>
      seq.allowReentry === true && seq.placement !== 'before-loop');
  }

  // 第 index 次登场: 专属 visit > 已核实过渡 > 允许再入场的补充手法。
  function entryFor(char, index, ops) {
    const multi = operationFor(char.id, ops, 'multi-visit');
    if (multi) {
      const visit = Array.isArray(multi.visits) ? multi.visits[index] : null;
      if (visit && entrySatisfied(visit.entryConditions, char.id, ops)) {
        return { source: visit, kind: 'multi-visit', id: multi.id, multi };
      }
      if (index === 0) return null; // 首场专属手法不可用时不做猜测
    } else if (index === 0) {
      const basic = operationFor(char.id, ops);
      if (basic) return { source: basic, kind: basic.kind || 'basic', id: basic.id };
      return { source: null, kind: 'legacy', id: null };
    }
    const transition = operationFor(char.id, ops, 'transition');
    if (transition) return { source: transition, kind: 'transition', id: transition.id };
    const filler = reentryFiller(char.id, ops);
    if (filler) return { source: filler, kind: 'filler', id: filler.id };
    return null;
  }

  // 多次出场 visit 的有效条件: 逐次要求优先，整套末尾交接只给最后一次。
  function visitContext(multi, visit, index, visitNumber) {
    const visits = Array.isArray(multi.visits) ? multi.visits : [];
    const last = index === visits.length - 1;
    const entryConditions = Array.isArray(visit.entryConditions)
      ? visit.entryConditions.slice()
      : (Array.isArray(multi.entryConditions) ? multi.entryConditions.slice() : ['switch']);
    const exitConditions = Array.isArray(visit.exitConditions)
      ? visit.exitConditions.slice()
      : (Array.isArray(multi.exitConditions) ? multi.exitConditions.slice() : []);
    let exitTarget = null;
    if (Object.prototype.hasOwnProperty.call(visit, 'exitTarget') && visit.exitTarget !== undefined) {
      exitTarget = visit.exitTarget;
    } else if (last) {
      exitTarget = multi.exitTarget ?? null;
    }
    return {
      kind: 'multi-visit',
      id: multi.id,
      visitNumber,
      entryConditions,
      exitTarget,
      exitConditions,
      placement: visit.placement !== undefined ? visit.placement : (multi.placement ?? null)
    };
  }

  function entryFailure(char, index) {
    const name = char.name || char.id;
    return index === 0
      ? '角色 ' + name + ' 第 1 次登场的已核实手法无法满足入场条件，已保留原轴。'
      : '角色 ' + name + ' 第 ' + (index + 1) + ' 次登场缺少已核实的过渡手法，' +
        '重复整套含大招手法会与共鸣解放冷却冲突，已保留原轴。';
  }

  function buildInterleaved(order, lead, ops, appendLegacy) {
    if (!ensureOps(ops)) return null;
    ops.error = null;
    if (!lead) return fail(ops, '缺少主出场角色。');
    const seq = operationFor(lead.id, ops, 'multi-visit');
    const buddies = (Array.isArray(order) ? order : []).filter(c => c && c.id !== lead.id);
    if (!seq) return fail(ops, '该角色没有当前阶段可用的已核实多次出场手法。');
    if (!buddies.length) return fail(ops, '多次出场需要至少两位角色。');
    const visits = Array.isArray(seq.visits) ? seq.visits : [];
    if (!visits.length) return fail(ops, '多次出场手法缺少已核实的出场段落。');
    const counts = new Map();
    const paired = buddies.find(c => operationFor(c.id, ops, 'multi-visit'));
    const bothFollow = Boolean(paired) && seq.placement !== 'lead-first';
    const wantsMain = seq.exitTarget === 'main-output';
    const isMain = c => Boolean(c && c.roles && c.roles.includes('main'));
    const mainBuddy = wantsMain ? (isMain(paired) ? paired : buddies.findLast(isMain)) : null;
    if (wantsMain && paired && paired !== mainBuddy) {
      return fail(ops, '多次出场需要交接主 C，但同队另一位多次出场角色不是主 C。');
    }
    if (mainBuddy && !paired) buddies.push(...buddies.splice(buddies.indexOf(mainBuddy), 1));

    const steps = [];
    const appendBuddy = (buddy, visitIndex) => {
      const index = counts.get(buddy.id) || 0;
      counts.set(buddy.id, index + 1);
      const next = entryFor(buddy, index, ops);
      if (!next) return fail(ops, entryFailure(buddy, index));
      steps.push({ type: 'switch', to: buddy.id });
      if (next.kind === 'legacy') {
        if (typeof appendLegacy !== 'function') return fail(ops, '缺少无手法角色的默认展开回调。');
        appendLegacy(steps, buddy, ops.phase === 'loop');
      } else {
        const context = next.kind === 'multi-visit'
          ? visitContext(next.multi, next.source, index, index + 1)
          : {
            kind: next.kind, id: next.id, visitNumber: index + 1,
            mode: next.kind === 'filler' ? 'reentry' : undefined
          };
        appendOperation(steps, buddy, next.source, ops, context);
      }
      if (wantsMain && !mainBuddy && visitIndex === visits.length - 1) {
        const lastSwitch = steps.findLast(step => step.type === 'switch');
        lastSwitch.hint = [lastSwitch.hint, '主C未确认'].filter(Boolean).join('；');
      }
      return steps;
    };

    for (let i = 0; i < visits.length; i++) {
      const buddy = paired || buddies[i % buddies.length];
      if (bothFollow && i === 0) {
        for (const other of buddies.filter(c => c.id !== paired.id)) {
          if (!appendBuddy(other, i)) return null;
        }
      }
      if (!bothFollow && seq.placement !== 'lead-first') {
        if (!appendBuddy(buddy, i)) return null;
      }
      steps.push({ type: 'switch', to: lead.id });
      const leadEntry = entryFor(lead, i, ops);
      if (!leadEntry || leadEntry.kind === 'legacy') {
        return fail(ops, '主出场角色 ' + (lead.name || lead.id) + ' 第 ' + (i + 1) +
          ' 段缺少已核实手法或入场条件无法满足，已保留原轴。');
      }
      const leadContext = leadEntry.kind === 'multi-visit'
        ? visitContext(leadEntry.multi, leadEntry.source, i, i + 1)
        : {
          kind: leadEntry.kind, id: leadEntry.id, visitNumber: i + 1,
          mode: leadEntry.kind === 'filler' ? 'reentry' : undefined
        };
      appendOperation(steps, lead, leadEntry.source, ops, leadContext);
      if (bothFollow || seq.placement === 'lead-first') {
        if (!appendBuddy(buddy, i)) return null;
      }
      if (paired && !bothFollow && i === 0) {
        for (const other of buddies.filter(c => c.id !== paired.id)) {
          if (!appendBuddy(other, i)) return null;
        }
      }
    }
    return steps;
  }

  function selectMulti(order, ops) {
    if (!ensureOps(ops)) return { multi: null, error: '缺少生成上下文。' };
    ops.error = null;
    const chars = Array.isArray(order) ? order.filter(Boolean) : [];
    const multiOps = chars.filter(c => operationFor(c.id, ops, 'multi-visit'));
    const leadFirst = multiOps.filter(c => operationFor(c.id, ops, 'multi-visit').placement === 'lead-first');
    const carlottaHandoff = leadFirst.some(c => c.id === 'carlotta') &&
      leadFirst.find(c => c.id === 'zhezhi' || c.id === 'phoebe');
    if (multiOps.length > 1 && (multiOps.length !== 2 || chars.length > 3 ||
        (leadFirst.length > 1 && !carlottaHandoff) || (!leadFirst.length && chars.length < 3))) {
      const error = '两位双出场角色的固定换人顺序无法同时安排全队，已保留原轴。';
      ops.error = error;
      return { multi: null, error };
    }
    return { multi: carlottaHandoff || leadFirst[0] || multiOps[0] || null, error: null };
  }

  function entriesSatisfied(conditions, context) {
    const list = Array.isArray(conditions) && conditions.length ? conditions : ['switch'];
    for (const condition of list) {
      if (condition === 'switch') continue;
      if (condition === 'intro') {
        if (!Array.isArray(context.ids) || context.ids.length < 2) {
          return { ok: false, reason: '队伍人数不足，无法变奏入场。' };
        }
        continue;
      }
      if (condition === 'ultimate') {
        if (!hasUltimate(context.charId, context)) {
          return { ok: false, reason: '无法确认共鸣解放就绪。' };
        }
        continue;
      }
      return { ok: false, reason: '存在无法确认的入场条件：' + condition + '。' };
    }
    return { ok: true, reason: null };
  }

  // E 的补时/再入场审核: 返回 { ok, reason }，不修改模板与上下文。
  function canUseFiller(seq, context) {
    const deny = reason => ({ ok: false, reason });
    if (!seq || (seq.kind || 'basic') !== 'filler') return deny('不是补充手法。');
    if (seq.status !== 'verified') return deny('补充手法尚未核实。');
    if (!context) return deny('缺少站场与阶段上下文。');
    const ids = Array.isArray(context.ids) ? context.ids : [];
    if (ids.indexOf(context.charId) < 0) return deny('该角色不在当前队伍中。');
    if (seq.phase !== context.phase && seq.phase !== 'both') {
      return deny('补充手法阶段与当前段落不匹配。');
    }
    if (context.mode === 'stay') {
      if (context.activeId !== context.charId) return deny('只有当前站场角色才能留场补时。');
      if (seq.placement !== 'before-loop') return deny('留场补时只允许 placement=before-loop 的补充手法。');
      if (!Array.isArray(seq.entryConditions) || seq.entryConditions.length) {
        return deny('该补充手法带有入场要求，不能原地留场触发。');
      }
      if (seq.requiresUltimate === true && !hasUltimate(context.charId, context)) {
        return deny('需要共鸣解放就绪，当前无法确认。');
      }
      return { ok: true, reason: null };
    }
    if (context.mode === 'reentry') {
      if (seq.allowReentry !== true) return deny('补充手法未声明 allowReentry。');
      if (seq.placement === 'before-loop') return deny('before-loop 补充手法只能用于留场补时。');
      if (context.activeId === context.charId) return deny('角色仍在场，不能按再次切入处理。');
      if (context.activeId && ids.indexOf(context.activeId) < 0) {
        return deny('当前站场角色不在队伍中，无法合法切回。');
      }
      const gate = entriesSatisfied(seq.entryConditions, context);
      if (!gate.ok) return deny(gate.reason);
      if (seq.requiresUltimate === true && !hasUltimate(context.charId, context)) {
        return deny('需要共鸣解放就绪，当前无法确认。');
      }
      return { ok: true, reason: null };
    }
    return deny('未知的补充手法模式。');
  }

  return { operationFor, appendOperation, buildInterleaved, selectMulti, canUseFiller };
})();
