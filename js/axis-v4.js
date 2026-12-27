/* ============================================================
 * 鸣潮可视化排轴器 · .wwaxis v4 扩展
 *
 * v4 在 v3 双段结构上新增:
 *   variables  自定义变量（名称 → 数值 / 布尔 / 短文本，最多 32 个）
 *   conditions 具名条件（变量 + 比较符 + 期望值，最多 32 条）
 *   loopCount  循环轴执行轮数（0 = 无限循环，1–99 = 打满 N 轮后结束）
 *   anchor     步骤锚点（供跳转 / 条件跳转定位）
 *   步骤可选字段 condition（引用条件名或内联条件）与 setVar（完成后写变量）
 *
 * 同时提供:
 *   migrate(raw)     v3 → v4 补默认值
 *   downgrade(axis)  v4 → v3 降级导出（丢弃条件字段并返回警告）
 *   evaluate(...)    运行时条件求值（条件缺失 / 非法时按「满足」处理，不阻塞播放）
 *
 * 纯逻辑模块，不依赖 DOM / Electron。
 * ============================================================ */

const AxisV4 = (function () {
  'use strict';

  const VERSION = 4;
  const MAX_VARIABLES = 32;
  const MAX_CONDITIONS = 32;
  const MAX_LOOP_COUNT = 99;
  const MAX_SET_VAR = 8;
  const NAME_MAX = 24;
  const VALUE_MAX = 60;

  // 变量 / 条件 / 锚点名称：允许中英文、数字、下划线、短横线
  const NAME_RE = /^[A-Za-z_\u4e00-\u9fa5][\w\u4e00-\u9fa5-]{0,23}$/;
  const OPS = ['eq', 'neq', 'gt', 'gte', 'lt', 'lte', 'truthy', 'falsy'];
  const OP_LABEL = {
    eq: '=', neq: '≠', gt: '>', gte: '≥', lt: '<', lte: '≤',
    truthy: '为真', falsy: '为假'
  };

  function isName(value) {
    return typeof value === 'string' && NAME_RE.test(value);
  }

  function normalizeValue(value) {
    if (typeof value === 'boolean') return value;
    if (typeof value === 'number') return Number.isFinite(value) ? value : 0;
    return String(value == null ? '' : value).slice(0, VALUE_MAX);
  }

  function toNumber(value) {
    if (typeof value === 'number') return value;
    if (typeof value === 'boolean') return value ? 1 : 0;
    const n = Number(String(value).trim());
    return Number.isFinite(n) ? n : null;
  }

  /* ---------- 变量 ---------- */

  /**
   * 变量表: 允许 { name: value } 对象或 [{ name, value }] 数组
   * 非法项忽略并写入 errors（传入才收集）
   */
  function normalizeVariables(raw, errors) {
    const out = {};
    if (raw === undefined || raw === null) return out;

    const list = Array.isArray(raw)
      ? raw.map(item => (item && typeof item === 'object' ? [item.name, item.value] : [null, null]))
      : (typeof raw === 'object' ? Object.keys(raw).map(key => [key, raw[key]]) : []);

    if (!Array.isArray(raw) && (typeof raw !== 'object' || Array.isArray(raw))) {
      if (errors) errors.push('variables 必须是对象或数组');
      return out;
    }

    list.slice(0, MAX_VARIABLES).forEach(([name, value]) => {
      if (!isName(name)) {
        if (errors) errors.push('变量名不合法: ' + name + '（字母 / 中文开头，最多 24 字）');
        return;
      }
      out[name] = normalizeValue(value);
    });
    return out;
  }

  /* ---------- 条件 ---------- */

  function normalizeRule(raw, errors, label) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
      if (errors) errors.push((label || '条件') + '必须是对象');
      return null;
    }
    if (!isName(raw.var)) {
      if (errors) errors.push((label || '条件') + '的 var 不合法');
      return null;
    }
    const op = OPS.includes(raw.op) ? raw.op : 'eq';
    return {
      var: raw.var,
      op,
      value: normalizeValue(raw.value)
    };
  }

  // 具名条件: [{ name, var, op, value }]
  function normalizeConditions(raw, errors) {
    if (raw === undefined || raw === null) return [];
    if (!Array.isArray(raw)) {
      if (errors) errors.push('conditions 必须是数组');
      return [];
    }
    const seen = new Set();
    const out = [];
    raw.slice(0, MAX_CONDITIONS).forEach((item, i) => {
      const rule = normalizeRule(item, errors, 'conditions 第 ' + (i + 1) + ' 条');
      if (!rule) return;
      const name = item && item.name;
      if (!isName(name)) {
        if (errors) errors.push('条件名不合法: ' + name);
        return;
      }
      if (seen.has(name)) {
        if (errors) errors.push('条件名重复: ' + name);
        return;
      }
      seen.add(name);
      out.push({ name, var: rule.var, op: rule.op, value: rule.value });
    });
    return out;
  }

  // 步骤条件: 字符串（引用具名条件）或内联 { var, op, value }
  function normalizeConditionRef(raw, errors) {
    if (raw === undefined || raw === null || raw === '') return null;
    if (typeof raw === 'string') {
      if (!isName(raw)) {
        if (errors) errors.push('condition 引用的条件名不合法: ' + raw);
        return null;
      }
      return raw;
    }
    const rule = normalizeRule(raw, errors, 'condition ');
    return rule || null;
  }

  function normalizeSetVar(raw, errors) {
    if (raw === undefined || raw === null) return null;
    if (Array.isArray(raw)) {
      const out = [];
      raw.slice(0, MAX_SET_VAR).forEach((item, i) => {
        const one = normalizeSetVar(item, errors);
        if (one) out.push(one);
      });
      return out.length ? out : null;
    }
    if (typeof raw !== 'object') {
      if (errors) errors.push('setVar 必须是 {name,value} 对象');
      return null;
    }
    if (!isName(raw.name)) {
      if (errors) errors.push('setVar.name 不合法: ' + raw.name);
      return null;
    }
    return { name: raw.name, value: normalizeValue(raw.value) };
  }

  function normalizeAnchor(raw, errors) {
    if (raw === undefined || raw === null || raw === '') return '';
    if (!isName(raw)) {
      if (errors) errors.push('anchor 不合法: ' + raw + '（最多 24 字）');
      return '';
    }
    return raw;
  }

  function normalizeLoopCount(raw) {
    const n = Number(raw);
    if (!Number.isFinite(n)) return 0;
    return Math.min(MAX_LOOP_COUNT, Math.max(0, Math.round(n)));
  }

  /* ---------- 步骤扩展字段 ---------- */

  // 从任意步骤上摘取 v4 可选字段（合法才保留）
  function pickStepExtras(step, errors) {
    const out = {};
    const anchor = normalizeAnchor(step.anchor, errors);
    if (anchor) out.anchor = anchor;
    const condition = normalizeConditionRef(step.condition, errors);
    if (condition) out.condition = condition;
    const setVar = normalizeSetVar(step.setVar, errors);
    if (setVar) out.setVar = setVar;
    return out;
  }

  /* ---------- 根字段校验 ---------- */

  function validateRoot(raw, errors) {
    if (raw.variables !== undefined && raw.variables !== null &&
      (typeof raw.variables !== 'object')) {
      errors.push('variables 必须是对象或数组');
    } else if (raw.variables && !Array.isArray(raw.variables)) {
      normalizeVariables(raw.variables, errors);
    } else if (Array.isArray(raw.variables)) {
      normalizeVariables(raw.variables, errors);
    }

    if (raw.conditions !== undefined && raw.conditions !== null) {
      normalizeConditions(raw.conditions, errors);
    }

    if (raw.loopCount !== undefined) {
      const n = Number(raw.loopCount);
      if (!Number.isInteger(n) || n < 0 || n > MAX_LOOP_COUNT) {
        errors.push('loopCount 必须是 0–' + MAX_LOOP_COUNT + ' 的整数（0 = 无限循环）');
      }
    }

    // 具名条件引用必须存在
    if (Array.isArray(raw.conditions)) {
      const names = new Set(raw.conditions
        .filter(item => item && typeof item === 'object')
        .map(item => item.name));
      ['startupSteps', 'loopSteps', 'steps'].forEach(key => {
        const list = raw[key];
        if (!Array.isArray(list)) return;
        list.forEach((step, i) => {
          if (!step || typeof step !== 'object') return;
          const flat = typeof StepModel !== 'undefined' ? StepModel.flatten(step) : step;
          if (typeof flat.condition === 'string' && !names.has(flat.condition)) {
            errors.push(key + ' 第 ' + (i + 1) + ' 步引用了不存在的条件: ' + flat.condition);
          }
        });
      });
    }
  }

  /* ---------- 迁移 / 降级 ---------- */

  function clone(obj) {
    return JSON.parse(JSON.stringify(obj));
  }

  // v1/v2/v3 → v4：补根字段，步骤无需改写（步骤缺省字段在运行时按默认值处理）
  function migrate(raw) {
    const source = raw && typeof raw === 'object' ? clone(raw) : {};
    const from = Number(source.version) || 1;
    const warnings = [];

    source.version = VERSION;
    if (source.variables === undefined) source.variables = {};
    if (source.conditions === undefined) source.conditions = [];
    if (source.loopCount === undefined) source.loopCount = 0;

    if (from < VERSION) {
      warnings.push('v' + from + ' → v4：已补全 variables / conditions / loopCount 默认值');
    }
    return { axis: source, from, warnings };
  }

  // v4 → v3：丢弃变量 / 条件 / 锚点 / 变量写入，供旧版本客户端打开
  function downgrade(axis) {
    const source = axis && typeof axis === 'object' ? clone(axis) : {};
    const warnings = [];

    if (source.variables && Object.keys(source.variables).length) {
      warnings.push('变量表（' + Object.keys(source.variables).length + ' 个）已丢弃');
    }
    if (Array.isArray(source.conditions) && source.conditions.length) {
      warnings.push('具名条件（' + source.conditions.length + ' 条）已丢弃');
    }
    if (Number(source.loopCount) > 0) {
      warnings.push('loopCount=' + source.loopCount + ' 已丢弃，旧版会无限循环');
    }

    delete source.variables;
    delete source.conditions;
    delete source.loopCount;

    let dropped = { condition: 0, anchor: 0, setVar: 0, params: 0 };
    ['startupSteps', 'loopSteps', 'steps'].forEach(key => {
      if (!Array.isArray(source[key])) return;
      source[key] = source[key].map(step => {
        if (!step || typeof step !== 'object') return step;
        const next = Object.assign({}, step);
        if (next.condition !== undefined) { delete next.condition; dropped.condition += 1; }
        if (next.anchor !== undefined) { delete next.anchor; dropped.anchor += 1; }
        if (next.setVar !== undefined) { delete next.setVar; dropped.setVar += 1; }
        if (next.params !== undefined) { delete next.params; dropped.params += 1; }
        return next;
      });
    });

    if (dropped.condition) warnings.push(dropped.condition + ' 个步骤条件已丢弃（步骤保留为无条件执行）');
    if (dropped.anchor) warnings.push(dropped.anchor + ' 个锚点已丢弃（跳转失效）');
    if (dropped.setVar) warnings.push(dropped.setVar + ' 个变量写入已丢弃');
    if (dropped.params) warnings.push(dropped.params + ' 个 params 已展开前的原始写法被丢弃');

    source.version = 3;
    return { axis: source, warnings };
  }

  /* ---------- 运行时求值 ---------- */

  function resolveRule(spec, conditions) {
    if (!spec) return null;
    if (typeof spec === 'string') {
      const found = (conditions || []).find(item => item && item.name === spec);
      return found || null;
    }
    if (typeof spec === 'object') return spec;
    return null;
  }

  function compare(actual, op, expected) {
    if (op === 'truthy') return !!actual;
    if (op === 'falsy') return !actual;

    const a = toNumber(actual);
    const b = toNumber(expected);
    const numeric = a !== null && b !== null;
    const left = numeric ? a : String(actual);
    const right = numeric ? b : String(expected);

    switch (op) {
      case 'eq': return left === right;
      case 'neq': return left !== right;
      case 'gt': return numeric ? left > right : String(actual) > String(expected);
      case 'gte': return numeric ? left >= right : String(actual) >= String(expected);
      case 'lt': return numeric ? left < right : String(actual) < String(expected);
      case 'lte': return numeric ? left <= right : String(actual) <= String(expected);
      default: return true;
    }
  }

  // 条件缺失 / 非法时返回 true：宁可多演一步，不要卡住播放
  function evaluate(spec, variables, conditions) {
    const rule = resolveRule(spec, conditions);
    if (!rule) return true;
    return compare((variables || {})[rule.var], rule.op, rule.value);
  }

  // 写入调用方私有的变量表。预览与桌面播放共用规则，不共享运行状态。
  function applySetVar(variables, assignments) {
    if (!assignments) return;
    const list = Array.isArray(assignments) ? assignments : [assignments];
    for (const item of list) {
      if (!item || !isName(item.name)) continue;
      variables[item.name] = normalizeVariables({ [item.name]: item.value })[item.name];
    }
  }

  function labelOf(spec, conditions) {
    const rule = resolveRule(spec, conditions);
    if (!rule) return '';
    const op = OP_LABEL[rule.op] || rule.op;
    if (rule.op === 'truthy' || rule.op === 'falsy') return rule.var + ' ' + op;
    return rule.var + ' ' + op + ' ' + rule.value;
  }

  // 在双段里找锚点: { phase, index } 或 null
  function findAnchor(startupSteps, loopSteps, name) {
    if (!name) return null;
    const phases = [['startup', startupSteps], ['loop', loopSteps]];
    for (let p = 0; p < phases.length; p += 1) {
      const list = Array.isArray(phases[p][1]) ? phases[p][1] : [];
      for (let i = 0; i < list.length; i += 1) {
        if (list[i] && list[i].anchor === name) return { phase: phases[p][0], index: i };
      }
    }
    return null;
  }

  return {
    VERSION, MAX_VARIABLES, MAX_CONDITIONS, MAX_LOOP_COUNT, OPS, OP_LABEL,
    isName,
    normalizeVariables, normalizeConditions, normalizeConditionRef,
    normalizeSetVar, normalizeAnchor, normalizeLoopCount,
    pickStepExtras, validateRoot,
    migrate, downgrade,
    evaluate, applySetVar, labelOf, findAnchor
  };
})();

// Node（主进程 / 单测）可直接 require；浏览器里 module 不存在，跳过
if (typeof module !== 'undefined' && module.exports) module.exports = AxisV4;
