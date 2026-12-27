/* ============================================================
 * 鸣潮可视化排轴器 · 悬浮窗视图模型（纯逻辑）
 *
 * 职责:
 *   - 按窗口宽度与布局计算可见步数（完整 4–8 格 / 聚焦后三 / 极简六步）
 *   - 顶栏当前角色、动作、段名、步号与临近切人预告
 *   - 后续步骤顺序（含循环开启时的下一轮预告副本，仅用于展示）
 *   - 段内进度比例
 *
 * 不依赖 DOM，可在 Node 中直接 require 做单测。
 * ============================================================ */

const OverlayView = (function () {
  'use strict';

  const ACTION_TEXT = {
    normal: '普攻',
    heavy: '重击 · 长按',
    dodge: '闪避',
    jump: '跳跃',
    resonance: '共鸣技能',
    echo: '声骸技能',
    assist: '协奏技能',
    ultimate: '共鸣解放'
  };

  // 缺图 / 无角色数据时的可辨认动作简称（渲染层会经 I18n 翻译）
  const ACTION_GLYPH = {
    normal: '普',
    heavy: '重',
    dodge: '闪',
    jump: '跳',
    resonance: '技',
    echo: '骸',
    assist: '协',
    ultimate: '解'
  };

  const clamp = (value, min, max) => Math.min(Math.max(value, min), max);

  function widthValue(width) {
    const n = Number(width);
    return Number.isFinite(n) && n > 0 ? n : 980;
  }

  // 完整轨道: 常规 8 格；窄窗逐级减少到 4 格，优先保留当前键与后续预告
  function trackVisibleCount(width) {
    const w = widthValue(width);
    if (w >= 900) return 8;
    if (w >= 760) return 7;
    if (w >= 620) return 6;
    if (w >= 520) return 5;
    return 4;
  }

  // 聚焦: 常规预告后三步；窄窗压缩到两步 / 一步，保证当前键可读
  function focusAheadCount(width) {
    const w = widthValue(width);
    if (w >= 820) return 3;
    if (w >= 520) return 2;
    return 1;
  }

  /**
   * 极简容量（O7）：按窗口宽度与键帽平均宽度估算 12–16 个操作，
   * 常规宽度保留 3 步历史，窄窗 1–2 步；实际宽度由渲染层测量后再裁剪。
   * pastAvailable 有值时把用不掉的历史额度转给后续预告。
   */
  function miniPlan(width, pastAvailable) {
    const w = widthValue(width);
    const gap = 8;
    const avg = w >= 860 ? 54 : w >= 620 ? 52 : 48;
    const total = clamp(Math.round((w - 16) / (avg + gap)), 6, 16);
    const history = total >= 14 ? 3 : total >= 10 ? 2 : 1;
    if (Number.isFinite(pastAvailable)) {
      const use = clamp(Math.floor(pastAvailable), 0, history);
      return { total, history: use, ahead: total - use - 1 };
    }
    return { total, history, ahead: total - history - 1 };
  }

  function miniAheadCount(width) {
    return miniPlan(width).ahead;
  }

  function miniHistoryCount(width) {
    return miniPlan(width).history;
  }

  function countsFor(width, layout) {
    if (layout === 'focus') {
      const ahead = focusAheadCount(width);
      return { layout: 'focus', ahead, history: 0, visible: ahead + 1, density: 1 };
    }
    if (layout === 'mini') {
      const plan = miniPlan(width);
      return { layout: 'mini', ahead: plan.ahead, history: plan.history, visible: plan.total, density: plan.total };
    }
    const visible = trackVisibleCount(width);
    return { layout: 'track', ahead: visible - 1, history: 0, visible, density: visible };
  }

  // 当前步摘要（供顶栏与聚焦模式使用）
  function describeStep(step, resolveChar) {
    const lookup = typeof resolveChar === 'function' ? resolveChar : () => null;
    if (!step || typeof step !== 'object') {
      return {
        kind: 'empty', avatarId: '', name: '待机', action: '',
        actionKey: 'idle', glyph: '·', isHeavy: false
      };
    }
    if (step.type === 'note') {
      return {
        kind: 'note', avatarId: '', name: '注释', action: step.text || '',
        actionKey: 'note', glyph: '注', isHeavy: false
      };
    }
    if (step.type === 'switch') {
      const target = lookup(step.to);
      const name = target && target.name ? target.name : (step.to || '未知');
      return {
        kind: 'switch', avatarId: step.to || '', name, action: '切入',
        actionKey: 'switch', glyph: name[0] || '?', isHeavy: false
      };
    }
    const actionKey = step.action || 'normal';
    const actor = lookup(step.charId);
    const name = actor && actor.name ? actor.name : (step.charId || '未知');
    const extra = step.variant && typeof getExtraSkillIcon === 'function'
      ? getExtraSkillIcon(step.charId, step.variant) : null;
    const override = typeof hasActionLabelOverride === 'function' && hasActionLabelOverride(step.charId, actionKey)
      ? actionLabelFor(step.charId, actionKey) : '';
    return {
      kind: 'skill',
      avatarId: step.charId || '',
      name,
      action: extra ? extra.label : (override || ACTION_TEXT[actionKey] || actionKey),
      actionKey,
      glyph: ACTION_GLYPH[actionKey] || '?',
      isHeavy: actionKey === 'heavy'
    };
  }

  function stepsOfPhase(axis, phase) {
    if (!axis) return [];
    return phase === 'startup' ? (axis.startupSteps || []) : (axis.loopSteps || []);
  }

  /**
   * 当前步之后的后续步骤（仅用于预告顺序断言与循环预告副本）。
   * 循环开启时越过循环末端会续到下一轮开头，nextRound=true 标记副本；
   * 该结果不参与计数、判定或真实步骤索引。
   */
  function upcoming(axis, phase, index, loop, count) {
    const limit = Number.isFinite(count) ? Math.max(0, Math.floor(count)) : 0;
    if (!axis || !limit) return [];
    const startup = axis.startupSteps || [];
    const loopSteps = axis.loopSteps || [];
    let p = phase === 'startup' || phase === 'loop'
      ? phase
      : (startup.length ? 'startup' : 'loop');
    let i = Number.isFinite(index) ? Math.floor(index) : 0;
    let wrapped = false;
    const out = [];

    while (out.length < limit) {
      const list = p === 'startup' ? startup : loopSteps;
      if (i + 1 < list.length) {
        i += 1;
        out.push({ phase: p, index: i, step: list[i], nextRound: wrapped });
        continue;
      }
      if (p === 'startup' && loopSteps.length) {
        p = 'loop';
        i = 0;
        out.push({ phase: 'loop', index: 0, step: loopSteps[0], nextRound: false });
        continue;
      }
      if (p === 'loop' && loop && loopSteps.length) {
        wrapped = true;
        i = 0;
        out.push({ phase: 'loop', index: 0, step: loopSteps[0], nextRound: true });
        continue;
      }
      break;
    }
    return out;
  }

  // 临近切人预告: 在可见预告范围内寻找最近的切人步骤
  function findNextSwitch(axis, phase, index, loop, horizon) {
    const list = upcoming(axis, phase, index, loop, horizon);
    for (let n = 0; n < list.length; n += 1) {
      const item = list[n];
      if (item.step && item.step.type === 'switch') {
        return {
          stepsAhead: n + 1,
          nextRound: !!item.nextRound,
          phase: item.phase,
          index: item.index,
          step: item.step
        };
      }
    }
    return null;
  }

  function segmentProgress(axis, phase, index) {
    const list = stepsOfPhase(axis, phase);
    const total = list.length;
    if (!total) return { index: 0, total: 0, ratio: 0 };
    const safeIndex = clamp(Number.isFinite(index) ? Math.floor(index) : 0, 0, total - 1);
    return { index: safeIndex, total, ratio: (safeIndex + 1) / total };
  }

  function phaseProgressLabel(axis, phase, index) {
    const info = segmentProgress(axis, phase, index);
    return info.total ? `${info.index + 1} / ${info.total}` : '';
  }

  /* ---------- 手柄键帽（CSP-6） ---------- */

  function escHtml(value) {
    return String(value == null ? '' : value).replace(/[&<>"']/g, ch => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
    }[ch]));
  }

  // 缓存键: 图例 family / 绑定 binding / 长按 hold 任一变化都必须刷新卡片
  function padSignature(pad) {
    if (!pad || typeof pad !== 'object') return '';
    return [String(pad.family || ''), String(pad.binding || ''), pad.hold === true ? '1' : '0'].join('|');
  }

  // 有 pad 且公共键帽组件可用时返回手柄键帽；否则返回 null 由调用方完整回退键鼠键帽
  function padKeycap(pad, glyphs) {
    if (!pad || typeof pad !== 'object' || !glyphs ||
        typeof glyphs.render !== 'function' || typeof glyphs.label !== 'function') return null;
    try {
      const svg = glyphs.render(pad);
      if (typeof svg !== 'string' || !/^<svg[\s>]/i.test(svg)) return null;
      const label = String(glyphs.label(pad) || '').trim();
      if (!label) return null;
      const family = pad.family === 'xbox' || pad.family === 'playstation' ? pad.family : '';
      if (!family) return null;
      const binding = String(pad.binding || '');
      const hold = pad.hold === true;
      const safeLabel = escHtml(label);
      return {
        html: `<div class="keycap keycap-pad" data-pad="1" data-pad-family="${family}" ` +
          `data-pad-binding="${escHtml(binding)}" data-pad-hold="${hold ? '1' : '0'}" ` +
          `data-key-label="${safeLabel}" title="${safeLabel}">${svg}` +
          `<span class="keycap-text">${safeLabel}</span></div>`,
        label, family, binding, hold
      };
    } catch (err) {
      return null;
    }
  }

  // 仅 pad 变化（切换图例 / 绑定 / 输入源）时保留播放索引与滑动状态
  function withoutPad(axis) {
    if (!axis || typeof axis !== 'object') return null;
    const strip = list => (Array.isArray(list) ? list : []).map(step => {
      const copy = Object.assign({}, step);
      delete copy.pad;
      return copy;
    });
    return Object.assign({}, axis, {
      startupSteps: strip(axis.startupSteps),
      loopSteps: strip(axis.loopSteps)
    });
  }

  function sameAxisExceptPad(a, b) {
    if (!a || !b) return false;
    return JSON.stringify(withoutPad(a)) === JSON.stringify(withoutPad(b));
  }

  return {
    ACTION_TEXT,
    ACTION_GLYPH,
    trackVisibleCount,
    focusAheadCount,
    miniPlan,
    miniAheadCount,
    miniHistoryCount,
    countsFor,
    describeStep,
    upcoming,
    findNextSwitch,
    segmentProgress,
    phaseProgressLabel,
    padSignature,
    padKeycap,
    sameAxisExceptPad
  };
})();

if (typeof module !== 'undefined' && module.exports) module.exports = OverlayView;
