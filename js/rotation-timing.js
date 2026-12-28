/* ============================================================
 * 鸣潮可视化排轴器 · 推荐轴计时与冷却（P1 第 6 项）
 *
 * 只处理单个候选段的 30 秒上限、默认按键间隔压缩、整组可选动作省略，
 * 以及启动轴接循环、循环接循环的共鸣解放冷却缺口。操作模板、短版选择
 * 和最终选队由调用方负责；本模块不读取也不改写 CharacterOperations。
 *
 * 约束沿用 P0 规划器：
 *   - 启动轴、循环轴分别 ≤ 30 秒，0.1 秒精度；
 *   - 未超时保持原值；超时先压缩默认间隔（多段解放后续按键 → 共鸣技能
 *     → 切人 → 解放 → 协奏 → 跳跃），再整组省略明确 optional；
 *   - 明确 duration、holdMs、标记长按的操作、注释与等待一律锁定；
 *   - 通用回退动作只在 allowLegacyTrim 时安全裁剪，且不拆组、不删切人、
 *     不删掉角色最后一个技能。
 * ============================================================ */

const RotationTiming = (function () {
  'use strict';

  const MAX_SEGMENT_SEC = 30;
  const EPS = 1e-6;
  // 与 P0 相同的估算下限；对象键顺序即压缩优先级
  const FLOORS = {
    followUp: 0.4, resonance: 0.7, switch: 0.3,
    ultimate: 1.7, assist: 0.6, jump: 0.2
  };
  const TRIM_ORDER = ['normal', 'heavy', 'assist', 'echo', 'resonance'];

  function round1(value) {
    return Math.round(value * 10) / 10;
  }

  // 向上取到 0.1 秒，避免把 0.04 秒缺口报成 0
  function ceil1(value) {
    return Math.ceil((value - EPS) * 10) / 10;
  }

  function teamIds(steps, ops) {
    if (ops && Array.isArray(ops.ids) && ops.ids.length) return ops.ids.slice();
    const ids = [];
    steps.forEach(step => {
      const id = step && step.type === 'skill' ? step.charId : '';
      if (typeof id === 'string' && id && !ids.includes(id)) ids.push(id);
    });
    return ids;
  }

  function totalOf(steps, ids) {
    if (typeof Simulator === 'undefined' || typeof Simulator.simulate !== 'function') return 0;
    return Simulator.simulate(steps, ids).totalTime;
  }

  function explicitDuration(step) {
    if (!step) return null;
    const value = step.params && step.params.duration != null ? step.params.duration : step.duration;
    return Number.isFinite(value) ? value : null;
  }

  // 明确时长、长按、注释与等待不参与间隔压缩
  function isLocked(step) {
    if (!step || step.type === 'note') return true;
    if (explicitDuration(step) != null) return true;
    if (Number.isFinite(step.holdMs) && step.holdMs > 0) return true;
    return typeof step.hint === 'string' && step.hint.includes('长按');
  }

  function kindOf(step) {
    if (step.type === 'switch') return 'switch';
    if (step.action === 'ultimate' &&
        (step.variant === 'ultimate2' || step.variant === 'ultimate3')) return 'followUp';
    return step.action;
  }

  // 只缩短默认间隔，返回被改动的步骤数；after 及其之前的动作保持原值
  function compress(steps, ids, after) {
    const total = totalOf(steps, ids);
    if (total <= MAX_SEGMENT_SEC + EPS) return 0;
    // 按 0.1 秒分摊，多留一个刻度避免浮点误差把整组动作裁掉
    let excess = Math.round((total - MAX_SEGMENT_SEC) * 10) + 1;
    let changed = 0;
    Object.keys(FLOORS).forEach(key => {
      if (excess <= 0) return;
      const floor = Math.round(FLOORS[key] * 10);
      const group = [];
      steps.forEach((step, index) => {
        if (index > after && !isLocked(step) && kindOf(step) === key) group.push(step);
      });
      for (let i = 0; i < group.length && excess > 0; i += 1) {
        const step = group[i];
        const initial = Math.round(Simulator.stepDuration(step) * 10);
        const reduction = Math.min(initial - floor, Math.ceil(excess / (group.length - i)));
        if (reduction <= 0) continue;
        step.duration = (initial - reduction) / 10;
        excess -= reduction;
        changed += 1;
      }
    });
    return changed;
  }

  // 整组省略明确 optional：组不完整时跳过，绝不拆组；返回省略组数
  function omitOptional(steps, ops) {
    const units = ops && Array.isArray(ops.optional) ? ops.optional : [];
    let omitted = 0;
    for (let u = units.length - 1; u >= 0; u -= 1) {
      if (totalOf(steps, teamIds(steps, ops)) <= MAX_SEGMENT_SEC + EPS) break;
      const unit = Array.isArray(units[u]) ? units[u] : [];
      if (!unit.length) continue;
      const indexes = unit.map(step => steps.indexOf(step));
      if (indexes.some(index => index < 0)) continue;
      indexes.sort((a, b) => b - a).forEach(index => steps.splice(index, 1));
      omitted += 1;
    }
    return omitted;
  }

  function skillCount(steps, charId) {
    return steps.filter(step => step && step.type === 'skill' && step.charId === charId).length;
  }

  // 最后一轮的安全裁剪：不删切人、不删保护动作、每个角色至少留一个技能
  function trimLegacy(steps, ids, keep) {
    const protectedSteps = keep instanceof Set ? keep : new Set();
    let trimmed = 0;
    for (let guard = 0; guard < 200 && totalOf(steps, ids) > MAX_SEGMENT_SEC + EPS; guard += 1) {
      let removed = false;
      for (const action of TRIM_ORDER) {
        for (let i = steps.length - 1; i >= 0; i -= 1) {
          const step = steps[i];
          if (!step || step.type !== 'skill' || step.action !== action) continue;
          if (protectedSteps.has(step)) continue;
          if (skillCount(steps, step.charId) <= 1) continue;
          steps.splice(i, 1);
          trimmed += 1;
          removed = true;
          break;
        }
        if (removed) break;
      }
      if (!removed) break;
    }
    return trimmed;
  }

  /**
   * 把单个候选段压到 30 秒内。
   * @param {Array} steps 当前候选的独立步骤（会被原地压缩 / 省略 / 裁剪）
   * @param {Object} ops 与 A 一致：{ ids, phase, keep:Set, optional:Array, shortIds:Set, uses:Array }
   * @param {Object} [options] { allowLegacyTrim, after, allowOptional }
   * @returns {{ok:boolean, seconds:number, overBy:number, compressed:number,
   *   savedSeconds:number, omittedGroups:number, legacyTrimmed:number}}
   */
  function fit(steps, ops, options) {
    const list = Array.isArray(steps) ? steps : [];
    const opts = options || {};
    const ids = teamIds(list, ops);
    const before = totalOf(list, ids);
    const after = Number.isInteger(opts.after) ? opts.after : -1;
    const compressed = compress(list, ids, after);
    const omittedGroups = opts.allowOptional === false ? 0 : omitOptional(list, ops);
    const legacyTrimmed = opts.allowLegacyTrim === true ? trimLegacy(list, ids, ops && ops.keep) : 0;
    const seconds = totalOf(list, ids);
    const over = Math.max(0, seconds - MAX_SEGMENT_SEC);
    return {
      ok: over <= EPS,
      seconds: round1(seconds),
      overBy: over > EPS ? ceil1(over) : 0,
      compressed,
      savedSeconds: round1(before - seconds),
      omittedGroups,
      legacyTrimmed
    };
  }

  /**
   * 启动轴接循环、循环接循环的共鸣解放冷却缺口。
   * 用完整循环的两个副本验证；轮内冲突原样返回，轮间缺口按 0.1 秒向上取整。
   * @param {Array} startup 启动轴步骤
   * @param {Array} loop 单轮循环步骤
   * @param {Array<string>} ids 队伍角色 ID
   * @returns {{wait:number, lastConflict:number, conflict:Object|null}}
   */
  function cooldownGap(startup, loop, ids) {
    const first = Array.isArray(startup) ? startup : [];
    const round = Array.isArray(loop) ? loop : [];
    const team = Array.isArray(ids) ? ids.filter(id => typeof id === 'string' && id) : [];
    const none = { wait: 0, lastConflict: -1, conflict: null };
    if (!round.length || typeof StepWarnings === 'undefined' || typeof StepWarnings.analyze !== 'function') {
      return none;
    }
    const result = StepWarnings.analyze(first, round.concat(round), team);
    const warnings = Array.isArray(result && result.warnings) ? result.warnings : [];
    let gap = 0;
    let lastConflict = -1;
    let conflict = null;
    warnings.forEach(warning => {
      if (!warning || warning.type !== 'cooldown' || !Number.isFinite(warning.remaining)) return;
      const from = warning.from;
      // 同一副本内的重复释放不能靠循环开头的等待解决
      const sameRound = from && from.segment === 'loop' && Number.isInteger(from.index) &&
        Math.floor(from.index / round.length) === Math.floor(warning.index / round.length);
      if (sameRound) {
        if (!conflict) conflict = warning;
        return;
      }
      gap = Math.max(gap, warning.remaining);
      lastConflict = Math.max(lastConflict, warning.index % round.length);
    });
    if (conflict) {
      return { wait: 0, lastConflict: conflict.index % round.length, conflict };
    }
    return { wait: gap > EPS ? ceil1(gap) : 0, lastConflict, conflict: null };
  }

  return { fit, cooldownGap, MAX_SEGMENT_SEC };
})();
