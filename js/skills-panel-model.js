/* ============================================================
 * 鸣潮可视化排轴器 · 底部技能栏纯逻辑（1.1.0 C2）
 *
 * 只做当前角色选择、载荷校验与插入位置计算，不读写 DOM / Timeline。
 * 无依赖，可在 Node 单测中直接 require。
 * ============================================================ */

const SkillsPanelModel = (function () {
  'use strict';

  const SEGMENTS = ['startup', 'loop'];
  const ACTIONS = ['switch', 'resonance', 'echo', 'ultimate', 'normal', 'heavy', 'dodge', 'jump', 'assist', 'note'];
  // 仅这些已有基础技能卡的动作可挂载多形态分支；协奏 / 切人 / 注释等不在此列
  const BRANCH_ACTIONS = ['resonance', 'echo', 'ultimate', 'normal', 'heavy', 'dodge', 'jump'];
  const VARIANT_KEY_RE = /^[a-z0-9-]{1,40}$/;

  function isSegment(value) {
    return SEGMENTS.includes(value);
  }

  function teamList(team) {
    return Array.isArray(team) ? team.slice(0, 3) : [];
  }

  // 选中角色仍在队内时按 ID 保留；被移除后回到第一个有效槽位
  function resolveSelectedChar(selectedCharId, team) {
    const list = teamList(team);
    if (typeof selectedCharId === 'string' && selectedCharId && list.includes(selectedCharId)) {
      return selectedCharId;
    }
    return list.find(id => typeof id === 'string' && id) || '';
  }

  function normalizePayload(payload) {
    if (!payload || typeof payload !== 'object') return null;
    if (payload.type === 'skill') {
      if (typeof payload.charId !== 'string' || !payload.charId) return null;
      if (typeof payload.action !== 'string' || !payload.action) return null;
      const out = Object.assign({}, payload, { type: 'skill', charId: payload.charId, action: payload.action });
      if (typeof payload.variant === 'string' && /^[a-z0-9-]{1,40}$/.test(payload.variant)) {
        out.variant = payload.variant;
      } else {
        delete out.variant;
      }
      return out;
    }
    if (payload.type === 'switch') {
      if (typeof payload.to !== 'string' || !payload.to) return null;
      return Object.assign({}, payload, { type: 'switch', to: payload.to });
    }
    if (payload.type === 'note') {
      const text = typeof payload.text === 'string' ? payload.text.trim() : '';
      if (!text) return null;
      return Object.assign({}, payload, { type: 'note', text });
    }
    return null;
  }

  // 插入位置：显式 index 是目标间隙（0 起点，段长为段尾）；
  // 未指定时取 getInsertAfterIndex 的明确选中步骤之后，-1 表示无选中并追加段尾。
  function resolveInsertPosition(options) {
    const opts = options && typeof options === 'object' ? options : {};
    const segment = opts.segment;
    if (!isSegment(segment)) return { ok: false, reason: 'segment', segment: null, index: -1 };
    const length = Number.isInteger(opts.segmentLength) && opts.segmentLength >= 0 ? opts.segmentLength : 0;
    const maxSteps = Number.isInteger(opts.maxSteps) && opts.maxSteps > 0 ? opts.maxSteps : 200;
    if (length >= maxSteps) return { ok: false, reason: 'limit', segment, index: -1 };

    const hasExplicit = opts.explicitIndex !== undefined && opts.explicitIndex !== null;
    if (hasExplicit) {
      const index = opts.explicitIndex;
      if (!Number.isInteger(index) || index < 0 || index > length) {
        return { ok: false, reason: 'index', segment, index: -1 };
      }
      return { ok: true, segment, index, explicit: true, afterSelected: -1 };
    }

    const selected = Number.isInteger(opts.selectedIndex) &&
      opts.selectedIndex >= 0 && opts.selectedIndex < length
      ? opts.selectedIndex
      : -1;
    const index = selected >= 0 ? selected + 1 : length;
    return { ok: true, segment, index, explicit: false, afterSelected: selected };
  }

  // 只收集合法变体：素材键格式合法且首次出现、登记基础动作属于可扩展技能动作。
  // 旧读取函数会把未知动作回退为 normal，因此这里优先检查登记原值 rawAction，避免把非法条目误并入普攻。
  // rawAction 可为数组（双键兼容形态）：每个合法动作各生成一条同键候选，供对应基础动作分组使用。
  function collectBranchVariants(extras) {
    const rows = Array.isArray(extras) ? extras : [];
    const seen = new Set();
    const out = [];
    rows.forEach(item => {
      if (!item || typeof item !== 'object') return;
      const key = typeof item.key === 'string' ? item.key.trim() : '';
      if (!VARIANT_KEY_RE.test(key) || seen.has(key)) return;
      seen.add(key);
      const declared = Object.prototype.hasOwnProperty.call(item, 'rawAction')
        ? item.rawAction : item.action;
      const declaredList = Array.isArray(declared) ? declared : [declared];
      const actions = declaredList.filter(action => typeof action === 'string' && BRANCH_ACTIONS.includes(action));
      if (!actions.length) return;
      const label = typeof item.label === 'string' && item.label.trim() ? item.label.trim() : key;
      const src = typeof item.src === 'string' ? item.src : '';
      actions.forEach(action => out.push({ key, label, action, src }));
    });
    return out;
  }

  // 按基础卡原序分组；组内基础项在前，合法变体按登记顺序、按素材键去重（同名不同键保留）
  function groupSkillBranches(baseCards, extras) {
    const variants = collectBranchVariants(extras);
    const groups = [];
    (Array.isArray(baseCards) ? baseCards : []).forEach(base => {
      if (!base || typeof base !== 'object' || typeof base.action !== 'string' || !base.action) return;
      const list = variants.filter(v => v.action === base.action);
      groups.push({
        action: base.action,
        base,
        variants: list,
        options: [{ kind: 'base', action: base.action, base }].concat(
          list.map(v => Object.assign({ kind: 'variant' }, v))
        )
      });
    });
    return groups;
  }

  // 读取步骤当前的技能形态：v4 params.variant 优先，缺失时回落顶层。
  function stepVariantOf(step) {
    if (!step || typeof step !== 'object') return '';
    const raw = step.params && typeof step.params === 'object' && step.params.variant !== undefined
      ? step.params.variant : step.variant;
    return typeof raw === 'string' ? raw : '';
  }

  // 右键更换图标的目标：只接受 skill 且基础动作属于可扩展集合，未知动作不回退普攻。
  function branchTargetOf(step) {
    if (!step || typeof step !== 'object' || step.type !== 'skill') return null;
    if (typeof step.charId !== 'string' || !step.charId) return null;
    if (typeof step.action !== 'string' || !BRANCH_ACTIONS.includes(step.action)) return null;
    return { charId: step.charId, action: step.action, variant: stepVariantOf(step) };
  }

  // 同一角色同一基础动作的形态选项；至少存在一个合法附加形态才返回菜单数据。
  function buildVariantMenu(step, extras) {
    const target = branchTargetOf(step);
    if (!target) return null;
    const groups = groupSkillBranches([{ action: target.action }], extras);
    const options = groups.length ? groups[0].options : [];
    const keys = options.filter(option => option.kind === 'variant').map(option => option.key);
    if (!keys.length) return null;
    const legacy = target.variant && !keys.includes(target.variant) && typeof getExtraSkillIcon === 'function'
      ? getExtraSkillIcon(target.charId, target.variant) : null;
    const key = legacy ? legacy.key : target.variant;
    const currentVariant = keys.includes(key) ? key : '';
    return { charId: target.charId, action: target.action, currentVariant, options };
  }

  return {
    SEGMENTS,
    ACTIONS,
    BRANCH_ACTIONS,
    VARIANT_KEY_RE,
    isSegment,
    resolveSelectedChar,
    normalizePayload,
    resolveInsertPosition,
    collectBranchVariants,
    groupSkillBranches,
    stepVariantOf,
    branchTargetOf,
    buildVariantMenu
  };
})();

// Node（单测）可直接 require
if (typeof module !== 'undefined' && module.exports) module.exports = SkillsPanelModel;
