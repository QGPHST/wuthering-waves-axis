/* ============================================================
 * 鸣潮可视化排轴器 · 技能形态原地替换纯逻辑（1.1.0）
 *
 * 复用 SkillsPanelModel 的合法变体过滤与分组规则：
 *   - 只改目标步骤的 variant 字段（含 v4 params 同步 / 清理），不修改原对象
 *   - 恢复基础形态时删除顶层与 params 中的 variant，不写空串 / null / 伪造键
 *   - 不读写 DOM / Timeline，可在 Node 单测中直接 require
 * ============================================================ */

const StepVariant = (function () {
  'use strict';

  const Model = typeof SkillsPanelModel !== 'undefined'
    ? SkillsPanelModel
    : (typeof require === 'function' ? require('./skills-panel-model.js') : null);

  // 候选登记：显式传入优先，其次按角色 ID 读取现有注册表；未知角色返回空列表
  function extrasOf(step, extras) {
    if (Array.isArray(extras)) return extras;
    if (step && typeof step.charId === 'string' && typeof getCharacterExtraIcons === 'function') {
      return getCharacterExtraIcons(step.charId);
    }
    return [];
  }

  function menu(step, extras) {
    if (!Model || !step || typeof step !== 'object') return null;
    return Model.buildVariantMenu(step, extrasOf(step, extras));
  }

  function hasVariantField(step) {
    if (Object.prototype.hasOwnProperty.call(step, 'variant')) return true;
    return !!(step.params && typeof step.params === 'object' &&
      Object.prototype.hasOwnProperty.call(step.params, 'variant'));
  }

  // 不可变写入：other fields 原样保留，params 浅克隆；基础形态不残留 variant 字段
  function withVariant(step, target) {
    const next = Object.assign({}, step);
    if (step.params && typeof step.params === 'object') {
      next.params = Object.assign({}, step.params);
    }
    if (target) {
      next.variant = target;
      if (next.params) next.params.variant = target;
    } else {
      delete next.variant;
      if (next.params) delete next.params.variant;
    }
    return next;
  }

  // 返回 { ok:false, reason } 或 { ok:true, changed, step, variant, previousVariant }
  function edit(step, variant, extras) {
    const info = menu(step, extras);
    if (!info) return { ok: false, reason: 'target' };
    const target = variant === undefined || variant === null ? '' : variant;
    if (typeof target !== 'string') return { ok: false, reason: 'variant' };
    const keys = info.options.filter(option => option.kind === 'variant').map(option => option.key);
    if (target && !keys.includes(target)) return { ok: false, reason: 'variant' };
    const previousVariant = Model.stepVariantOf(step);
    const changed = target ? previousVariant !== target : hasVariantField(step);
    if (!changed) {
      return { ok: true, changed: false, step, variant: target, previousVariant };
    }
    return {
      ok: true,
      changed: true,
      step: withVariant(step, target),
      variant: target,
      previousVariant
    };
  }

  return { menu, edit };
})();

// Node（单测）可直接 require
if (typeof module !== 'undefined' && module.exports) module.exports = StepVariant;
