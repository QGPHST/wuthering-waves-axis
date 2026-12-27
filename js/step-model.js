/* ============================================================
 * 鸣潮可视化排轴器 · 步骤模型（action + params）
 *
 * 目标: 把「技能 / 切人 / 注释」三种步骤统一成可组合的动作模型,
 *       为后续「等待 / 蓄力 / 条件」等扩展留出位置，同时兼容旧扁平行。
 *
 *   规范形态: { type:'skill', charId, action:'resonance', params:{ duration, holdMs, ... } }
 *   兼容形态: { type:'skill', charId, action:'resonance', duration, holdMs, ... }
 *
 * flatten() 把 params 合并回顶层（内部计算统一走扁平形态）；
 * expand()  把扁平行收拢成 action + params（v4 文件可选写法）。
 *
 * 纯逻辑模块，不依赖 DOM / Electron。
 * ============================================================ */

const StepModel = (function () {
  'use strict';

  // 可放进 params 的字段（其余字段留在步骤顶层）
  const PARAM_KEYS = [
    'duration', 'holdMs', 'hint', 'input', 'inputs', 'variant',
    'anchor', 'condition', 'setVar'
  ];

  // 动作注册表: 后续新增动作只在这里补一条
  const ACTIONS = {
    normal:    { label: '普攻', defaultDuration: 0.2, category: 'attack' },
    heavy:     { label: '重击', defaultDuration: 0.3, category: 'attack', supportsHold: true },
    dodge:     { label: '闪避', defaultDuration: 0.3, category: 'move' },
    jump:      { label: '跳跃', defaultDuration: 0.3, category: 'move' },
    resonance: { label: '共鸣技能', defaultDuration: 1.6, category: 'skill' },
    echo:      { label: '声骸技能', defaultDuration: 0.1, category: 'skill' },
    assist:    { label: '协奏技能', defaultDuration: 1.2, category: 'switch' },
    ultimate:  { label: '共鸣解放', defaultDuration: 2.8, category: 'burst' }
  };

  const TYPES = {
    skill: { label: '技能', action: null },
    switch: { label: '切人', action: 'switch' },
    note: { label: '注释', action: 'note' }
  };

  function isObject(value) {
    return !!value && typeof value === 'object' && !Array.isArray(value);
  }

  function actionOf(step) {
    if (!isObject(step)) return '';
    if (step.type === 'switch') return 'switch';
    if (step.type === 'note') return 'note';
    return ACTIONS[step.action] ? step.action : 'normal';
  }

  function metaOf(action) {
    return ACTIONS[action] || null;
  }

  // 规范形态 → 扁平形态（params 覆盖同名字段）
  function flatten(step) {
    if (!isObject(step)) return step;
    if (!isObject(step.params)) return step;

    const flat = Object.assign({}, step);
    PARAM_KEYS.forEach(key => {
      if (step.params[key] !== undefined) flat[key] = step.params[key];
    });
    delete flat.params;
    return flat;
  }

  // 扁平形态 → 规范形态（action + params）
  function expand(step) {
    if (!isObject(step)) return step;

    const flat = flatten(step);
    const params = {};
    PARAM_KEYS.forEach(key => {
      if (flat[key] !== undefined) params[key] = flat[key];
    });

    const out = {
      type: TYPES[flat.type] ? flat.type : 'skill',
      action: actionOf(flat),
      params
    };
    if (out.type === 'skill') out.charId = flat.charId;
    if (out.type === 'switch') out.to = flat.to;
    if (flat.id !== undefined) out.id = flat.id;
    return out;
  }

  // 结构校验（值域仍由 axis-file 的步骤校验负责）
  function validateParams(step) {
    if (step.params === undefined) return null;
    if (!isObject(step.params)) return 'params 必须是对象';
    const unknown = Object.keys(step.params).filter(key => !PARAM_KEYS.includes(key));
    if (unknown.length) return 'params 含不支持的字段: ' + unknown.join(', ');
    return null;
  }

  return {
    PARAM_KEYS, ACTIONS, TYPES,
    actionOf, metaOf, flatten, expand, validateParams
  };
})();

// Node（主进程 / 单测）可直接 require；浏览器里 module 不存在，跳过
if (typeof module !== 'undefined' && module.exports) module.exports = StepModel;
