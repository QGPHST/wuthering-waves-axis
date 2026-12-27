/* ============================================================
 * 鸣潮可视化排轴器 · 悬浮窗角色分段（O7）
 *
 * 纯逻辑，无 DOM：
 *   - 按实际操作顺序把双段步骤 + 循环下一轮预告副本分成连续角色片段
 *   - 切人归入目标角色；注释独立中性片段；同角色重复上场各自成段
 *   - 启动轴 / 循环轴、真实步骤 / 预告副本之间不跨段合并
 *   - 色框可视范围求交（保持左 / 右圆角，宽度随滑出自然收缩）
 *   - 自适应动画时长、当前键金色插值
 *
 * 加载顺序: role-colors 之后、render / pointer 之前。
 * ============================================================ */

const OverlayRoleSegments = (function () {
  'use strict';

  const DEFAULT_SLIDE_MS = 195;
  const MIN_SLIDE_MS = 45;
  const MAX_SLIDE_MS = 220;

  function clamp(value, min, max) {
    return Math.min(Math.max(value, min), max);
  }

  function roleOf(step) {
    if (!step || typeof step !== 'object') return '';
    if (step.type === 'note') return '';
    if (step.type === 'switch') return String(step.to || '');
    return String(step.charId || '');
  }

  function kindOf(step) {
    return step && step.type === 'note' ? 'note' : 'role';
  }

  /**
   * buildSegments(axis, { ghosts, colorOf })
   * gi = 启动段 + 循环段连续下标；预告副本 gi = 总步数 + 副本下标。
   */
  function buildSegments(axis, options) {
    const opts = options && typeof options === 'object' ? options : {};
    const startup = axis && Array.isArray(axis.startupSteps) ? axis.startupSteps : [];
    const loop = axis && Array.isArray(axis.loopSteps) ? axis.loopSteps : [];
    const team = axis && Array.isArray(axis.team) ? axis.team : [];
    const ghosts = clamp(Math.floor(Number(opts.ghosts) || 0), 0, loop.length);
    const colorOf = typeof opts.colorOf === 'function' ? opts.colorOf : () => '#9090a0';
    const neutral = typeof opts.neutral === 'string' ? opts.neutral : '#9090a0';

    const segments = [];
    let current = null;

    function push(step, phase, gi, ghost) {
      const roleId = roleOf(step);
      const kind = kindOf(step);
      const slot = roleId ? team.indexOf(roleId) + 1 : 0;
      const color = kind === 'note' ? neutral : (colorOf(roleId, slot, step) || neutral);
      if (!current || current.phase !== phase || current.ghost !== ghost ||
          current.kind !== kind || current.roleId !== roleId) {
        current = {
          key: (ghost ? 'ghost' : 'step') + ':' + phase + ':' + gi,
          phase, ghost, kind, roleId, slot,
          startGi: gi, endGi: gi, color
        };
        segments.push(current);
      } else {
        current.endGi = gi;
        current.color = color;
      }
    }

    startup.forEach((step, index) => push(step, 'startup', index, false));
    const offset = startup.length;
    loop.forEach((step, index) => push(step, 'loop', offset + index, false));
    for (let g = 0; g < ghosts; g += 1) push(loop[g], 'loop', offset + loop.length + g, true);
    return segments;
  }

  // 可视区 + 逻辑片段求交：左 / 右圆角保持完整，宽度自然收缩
  function frameRect(left, right, viewLeft, viewRight, minWidth) {
    const min = Number.isFinite(minWidth) ? minWidth : 2;
    const visibleLeft = Math.max(viewLeft, left);
    const visibleRight = Math.min(viewRight, right);
    const width = visibleRight - visibleLeft;
    return {
      left: visibleLeft,
      width: Math.max(0, width),
      visible: width >= min,
      clippedLeft: left < viewLeft,
      clippedRight: right > viewRight
    };
  }

  function animationDuration(intervalMs) {
    const ms = Number(intervalMs);
    if (!Number.isFinite(ms) || ms <= 0) return DEFAULT_SLIDE_MS;
    const safe = Math.max(20, ms);
    return Math.round(Math.min(safe * 0.75, Math.max(MIN_SLIDE_MS,
      Math.min(MAX_SLIDE_MS, safe * 0.45))));
  }

  // 当前键金色强度：距离当前连续位置越近越亮
  function hotFor(gi, pos) {
    const value = 1 - Math.abs(Number(gi) - Number(pos));
    return Number.isFinite(value) ? clamp(value, 0, 1) : 0;
  }

  function segmentAt(segments, gi) {
    if (!Array.isArray(segments)) return null;
    for (let i = 0; i < segments.length; i += 1) {
      const seg = segments[i];
      if (gi >= seg.startGi && gi <= seg.endGi) return seg;
    }
    return null;
  }

  return {
    DEFAULT_SLIDE_MS,
    MIN_SLIDE_MS,
    MAX_SLIDE_MS,
    roleOf,
    kindOf,
    buildSegments,
    frameRect,
    animationDuration,
    hotFor,
    segmentAt
  };
})();

if (typeof module !== 'undefined' && module.exports) module.exports = OverlayRoleSegments;
