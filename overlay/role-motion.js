/* ============================================================
 * 鸣潮可视化排轴器 · 悬浮窗角色色框与金色交接（O7）
 *
 * DOM 装饰层，不参与播放状态机：
 *   - 角色分段色框 / 极简底部色条：只读取步骤布局坐标，pointer-events:none
 *   - 色框与滑轨共用同一次滑动的时间基准，左右边界按可视区求交
 *   - 当前键金色在旧 / 新键帽之间连续插值，手柄组合键整块渐变
 *   - 动画时长按真实推进间隔自适应（45–220ms），新输入直接中断重定向
 *   - 无动画时立即落位；暂停 / 停止 / 关闭布局后不保留 rAF
 *
 * 加载顺序: role-colors → role-segments → role-motion → render / pointer。
 * ============================================================ */

const OverlayRoleMotion = (function () {
  'use strict';

  const { els, state, clamp } = OverlayCore;

  const EASE = [0.22, 0.61, 0.36, 1];

  let layer = null;
  let frames = [];
  let raf = 0;
  let finishTimer = 0;
  let anim = null;
  let lastPos = 0;
  let lastTx = 0;
  let lastKey = '';
  let lastAdvanceAt = 0;
  let lastInterval = 0;

  function segmentsApi() {
    return typeof OverlayRoleSegments !== 'undefined' ? OverlayRoleSegments : null;
  }

  function colorsApi() {
    return typeof OverlayRoleColors !== 'undefined' ? OverlayRoleColors : null;
  }

  /* ---------- 缓动: 与 CSS cubic-bezier(.22,.61,.36,1) 一致 ---------- */

  function cubicBezier(t, p1x, p1y, p2x, p2y) {
    if (t <= 0) return 0;
    if (t >= 1) return 1;
    const cx = 3 * p1x;
    const bx = 3 * (p2x - p1x) - cx;
    const ax = 1 - cx - bx;
    const cy = 3 * p1y;
    const by = 3 * (p2y - p1y) - cy;
    const ay = 1 - cy - by;
    const sampleX = u => ((ax * u + bx) * u + cx) * u;
    const sampleY = u => ((ay * u + by) * u + cy) * u;
    const derivativeX = u => (3 * ax * u + 2 * bx) * u + cx;
    let u = t;
    for (let i = 0; i < 6; i += 1) {
      const x = sampleX(u) - t;
      if (Math.abs(x) < 1e-5) break;
      const d = derivativeX(u);
      if (Math.abs(d) < 1e-6) break;
      u -= x / d;
      u = clamp(u, 0, 1);
    }
    return sampleY(u);
  }

  function ease(t) {
    return cubicBezier(t, EASE[0], EASE[1], EASE[2], EASE[3]);
  }

  /* ---------- 推进间隔与动画时长 ---------- */

  function noteAdvance(key, forcedMs) {
    const now = Date.now();
    if (key && key === lastKey) return lastInterval;
    lastKey = key || lastKey;
    if (Number.isFinite(forcedMs) && forcedMs > 0) {
      lastInterval = clamp(forcedMs, 20, 1500);
    } else if (lastAdvanceAt > 0) {
      const gap = now - lastAdvanceAt;
      lastInterval = clamp(gap < 20 ? 20 : gap, 20, 1500);
    }
    lastAdvanceAt = now;
    return lastInterval;
  }

  function duration() {
    const api = segmentsApi();
    return api ? api.animationDuration(lastInterval) : 195;
  }

  // 本地预览播放: 上一步时长即下一次推进间隔
  function noteLocalStep(phase, index, prevStep) {
    noteAdvance('local:' + phase + ':' + index,
      prevStep && Number.isFinite(prevStep.duration) ? prevStep.duration * 1000 : null);
  }

  function resetClock() {
    lastKey = '';
    lastAdvanceAt = 0;
    lastInterval = 0;
  }

  /* ---------- 帧循环 ---------- */

  function stopLoop() {
    if (raf) cancelAnimationFrame(raf);
    raf = 0;
    clearTimeout(finishTimer);
    finishTimer = 0;
    anim = null;
  }

  function writeTrack(tx) {
    if (!els.track || !Number.isFinite(tx)) return;
    els.track.style.transform = 'translate(' + tx.toFixed(2) + 'px, 0)';
  }

  function position() {
    return anim ? anim.pos : lastPos;
  }

  function clearHot() {
    if (!els.track) return;
    els.track.querySelectorAll('.step, .step-ghost').forEach(el => {
      el.style.removeProperty('--hot');
      el.style.removeProperty('--hot-pct');
      el.classList.remove('hot-ink');
      const keycap = el.querySelector('.keycap');
      if (keycap) keycap.classList.remove('hot-ink');
    });
  }

  function paintHot(pos) {
    if (!els.track) return;
    const api = segmentsApi();
    els.track.querySelectorAll('.step, .step-ghost').forEach(el => {
      const gi = Number(el.dataset.gi);
      if (!Number.isFinite(gi)) return;
      const hot = api ? api.hotFor(gi, pos) : clamp(1 - Math.abs(gi - pos), 0, 1);
      if (hot <= 0.002) {
        el.style.removeProperty('--hot');
        el.style.removeProperty('--hot-pct');
        el.classList.remove('hot-ink');
        const keycap = el.querySelector('.keycap');
        if (keycap) keycap.classList.remove('hot-ink');
        return;
      }
      const value = Math.round(hot * 1000) / 1000;
      el.style.setProperty('--hot', String(value));
      el.style.setProperty('--hot-pct', (value * 100).toFixed(1) + '%');
      const ink = hot > 0.43;
      el.classList.toggle('hot-ink', ink);
      const keycap = el.querySelector('.keycap');
      if (keycap) keycap.classList.toggle('hot-ink', ink);
    });
  }

  /* ---------- 角色色框 DOM ---------- */

  function frameLayer() {
    if (!layer && typeof document !== 'undefined') layer = document.getElementById('role-frames');
    return layer;
  }

  function clearFrames() {
    const node = frameLayer();
    if (node) node.textContent = '';
    frames = [];
  }

  function trackGap() {
    try {
      const cs = getComputedStyle(els.track);
      const raw = parseFloat(cs.getPropertyValue('--cell-gap'));
      if (Number.isFinite(raw) && raw > 0) return raw;
      const gap = parseFloat(cs.gap || cs.columnGap);
      if (Number.isFinite(gap) && gap > 0) return gap;
    } catch (err) { /* 使用默认间距 */ }
    return 18;
  }

  /**
   * refresh(): 轴 / 窗口 / 布局 / 尺寸变化后重建色框几何。
   * 只读取步骤 offset，不修改步骤本身；数量与渲染窗口一致。
   */
  function refresh() {
    const node = frameLayer();
    if (!node || !els.track || !state.axis) {
      clearFrames();
      if (node) node.hidden = true;
      return;
    }
    const layout = state.layout || 'track';
    const visibleLayout = layout === 'track' || layout === 'mini';
    node.hidden = !visibleLayout;
    node.dataset.layout = layout;
    if (!visibleLayout) {
      clearFrames();
      return;
    }

    const api = segmentsApi();
    const map = new Map();
    els.track.querySelectorAll('.step, .step-ghost').forEach(el => {
      const gi = Number(el.dataset.gi);
      if (Number.isFinite(gi)) map.set(gi, el);
    });
    if (!map.size) {
      clearFrames();
      return;
    }

    const ghosts = els.track.querySelectorAll('.step-ghost').length;
    const team = state.axis.team || [];
    const colors = colorsApi();
    const mapColors = colors ? colors.assign(team, OverlayCore.safeChar) : null;
    const neutral = colors ? colors.neutral() : '#9090a0';
    const segments = api ? api.buildSegments(state.axis, {
      ghosts,
      neutral,
      colorOf: roleId => (mapColors && mapColors.byId[roleId]) || neutral
    }) : [];

    const keys = [];
    map.forEach((_, gi) => keys.push(gi));
    const minGi = Math.min.apply(null, keys);
    const maxGi = Math.max.apply(null, keys);
    const wanted = segments.filter(seg => seg.endGi >= minGi && seg.startGi <= maxGi);

    const previous = new Map(frames.map(frame => [frame.key, frame]));
    const next = [];
    const gutter = Math.max(3, Math.min(12, trackGap() * 0.32));

    wanted.forEach(seg => {
      let record = previous.get(seg.key);
      if (record) previous.delete(seg.key);
      else {
        const el = document.createElement('div');
        el.className = 'role-frame';
        el.dataset.key = seg.key;
        el.setAttribute('aria-hidden', 'true');
        node.appendChild(el);
        record = { el, key: seg.key, hidden: true };
      }
      record.seg = seg;
      record.mode = layout;
      record.el.dataset.role = seg.roleId || '';
      record.el.dataset.kind = seg.kind;
      record.el.dataset.startGi = String(seg.startGi);
      record.el.dataset.endGi = String(seg.endGi);
      record.el.dataset.color = seg.color;
      record.el.style.setProperty('--role-ink', seg.color);
      record.el.classList.toggle('is-note', seg.kind === 'note');

      let left = Infinity;
      let right = -Infinity;
      let top = Infinity;
      let bottom = -Infinity;
      let count = 0;
      for (let gi = seg.startGi; gi <= seg.endGi; gi += 1) {
        const el = map.get(gi);
        if (!el || !el.getClientRects().length) continue;
        left = Math.min(left, el.offsetLeft);
        right = Math.max(right, el.offsetLeft + el.offsetWidth);
        top = Math.min(top, el.offsetTop);
        bottom = Math.max(bottom, el.offsetTop + el.offsetHeight);
        count += 1;
      }
      record.hidden = count === 0;
      record.el.hidden = record.hidden;
      if (record.hidden) {
        // 当前布局下没有可见步骤：清掉旧几何，避免用上一布局的尺寸重新显示
        record.left = undefined;
        record.right = undefined;
        record.top = undefined;
        record.height = undefined;
      } else {
        record.left = left - gutter;
        record.right = right + gutter;
        if (layout === 'mini') {
          record.top = bottom + 3;
          record.height = 3;
        } else {
          record.top = top - 6;
          record.height = Math.max(6, bottom - top + 12);
        }
      }
      next.push(record);
    });

    previous.forEach(record => record.el.remove());
    frames = next;

    if (anim) {
      paintHot(anim.pos);
      paintFrames(anim.pos, anim.tx);
    } else {
      paintFrames(lastPos, lastTx);
    }
  }

  function setFrameHidden(record, hidden) {
    if (record.hidden !== hidden) {
      record.hidden = hidden;
      record.el.hidden = hidden;
    }
  }

  function paintFrames(pos, tx) {
    const node = frameLayer();
    if (!node || node.hidden) return;
    const viewportWidth = (els.viewport && els.viewport.clientWidth) || 980;
    const focusGi = Math.round(pos);
    const viewLeft = 1;
    const viewRight = viewportWidth - 1;
    const currentTx = Number.isFinite(tx) ? tx : lastTx;

    frames.forEach(record => {
      // hidden 是上一帧的输出状态：几何仍有效时允许再次进入视口
      if (!record.seg ||
          !Number.isFinite(record.left) || !Number.isFinite(record.right) ||
          !Number.isFinite(record.top)) {
        if (record.seg) setFrameHidden(record, true);
        return;
      }
      const left = clamp(record.left + currentTx, viewLeft, viewRight);
      const right = clamp(record.right + currentTx, viewLeft, viewRight);
      const width = right - left;
      if (width < 2) {
        setFrameHidden(record, true);
        return;
      }
      setFrameHidden(record, false);
      const current = record.seg.startGi <= focusGi && record.seg.endGi >= focusGi;
      const history = record.seg.endGi < focusGi;
      record.el.classList.toggle('is-current', current);
      record.el.classList.toggle('is-history', history);
      record.el.style.transform = 'translate3d(' + left.toFixed(2) + 'px,0,0)';
      record.el.style.width = width.toFixed(2) + 'px';
      record.el.style.top = record.top.toFixed(2) + 'px';
      record.el.style.height = record.height.toFixed(2) + 'px';
      const fade = clamp(width / 24, 0, 1);
      const base = current ? 1 : history ? 0.5 : 0.84;
      record.el.style.opacity = (base * fade).toFixed(3);
    });
  }

  // 无动画: 立即落到最终位置并清掉渐变中间态
  function paintStatic(pos, tx) {
    if (!anim && els.root) els.root.classList.remove('gold-handoff');
    lastPos = Number.isFinite(Number(pos)) ? Number(pos) : lastPos;
    if (Number.isFinite(Number(tx))) lastTx = Number(tx);
    writeTrack(lastTx);
    clearHot();
    paintFrames(lastPos, lastTx);
  }

  function finish() {
    stopLoop();
    if (els.root) els.root.classList.remove('gold-handoff');
    const target = lastPos;
    const tx = lastTx;
    writeTrack(tx);
    clearHot();
    paintFrames(target, tx);
  }

  function tick() {
    if (!anim) return;
    // 统一用 performance.now() 计时: rAF 时间戳在部分窗口 / 遮挡场景下会与
    // performance.now() 存在起点差异，导致动画看似“卡住”到下一帧才继续。
    const elapsed = performance.now() - anim.start;
    const t = clamp(elapsed / anim.duration, 0, 1);
    const e = ease(t);
    anim.t = t;
    anim.pos = anim.fromPos + (anim.toPos - anim.fromPos) * e;
    anim.tx = anim.fromTx + (anim.toTx - anim.fromTx) * e;
    writeTrack(anim.tx);
    paintHot(anim.pos);
    paintFrames(anim.pos, anim.tx);
    if (t < 1) {
      raf = requestAnimationFrame(tick);
      return;
    }
    lastPos = anim.toPos;
    lastTx = anim.toTx;
    finish();
  }

  /**
   * onAlign({ from, to, fromTx, toTx, animate, duration })
   * 播放状态机只给出目标；本模块只做视觉收敛，不回调业务。
   */
  function onAlign(options) {
    const opts = options && typeof options === 'object' ? options : {};
    const toPos = Number(opts.to);
    if (!Number.isFinite(toPos) || !els.track) return;
    const toTx = Number(opts.toTx);
    const fromTx = Number.isFinite(Number(opts.fromTx)) ? Number(opts.fromTx) : lastTx;
    const fromPos = Number.isFinite(Number(opts.from)) ? Number(opts.from) : lastPos;
    const ms = Number(opts.duration);
    const canAnimate = opts.animate === true && Number.isFinite(ms) && ms >= 16;

    // 同一次滑动的重复状态快照: 保持当前动画，不重启动画
    if (anim && opts.animate === true && anim.toPos === toPos && anim.toTx === toTx) return;

    stopLoop();
    lastTx = Number.isFinite(toTx) ? toTx : lastTx;

    if (!canAnimate || Math.abs(toPos - fromPos) < 0.0001) {
      lastPos = toPos;
      paintStatic(toPos, lastTx);
      return;
    }

    anim = {
      fromPos, toPos, fromTx, toTx: lastTx, duration: ms, start: performance.now(),
      t: 0, pos: fromPos, tx: fromTx
    };
    if (els.root) els.root.classList.add('gold-handoff');
    writeTrack(fromTx);
    paintHot(fromPos);
    paintFrames(fromPos, fromTx);
    // rAF 在遮挡 / 后台窗口可能被降频；定时兜底保证动画按墙钟时长收敛
    finishTimer = setTimeout(() => {
      finishTimer = 0;
      if (!anim) return;
      lastPos = anim.toPos;
      lastTx = anim.toTx;
      finish();
    }, ms + 40);
    raf = requestAnimationFrame(tick);
  }

  /* ---------- 生命周期 ---------- */

  function init() {
    layer = document.getElementById('role-frames');
    lastPos = 0;
    lastTx = 0;
    resetClock();
    if (layer) layer.hidden = true;
  }

  function reset() {
    stopLoop();
    if (els.root) els.root.classList.remove('gold-handoff');
    clearHot();
    clearFrames();
    lastPos = 0;
    lastTx = 0;
    resetClock();
  }

  function stats() {
    let hot = 0;
    if (els.track) {
      els.track.querySelectorAll('.step, .step-ghost').forEach(el => {
        const value = parseFloat(el.style.getPropertyValue('--hot'));
        if (Number.isFinite(value) && value > 0.01) hot += 1;
      });
    }
    return {
      animating: !!anim,
      pos: position(),
      tx: lastTx,
      interval: lastInterval,
      duration: duration(),
      frames: frames.length,
      visibleFrames: frames.filter(frame => !frame.hidden).length,
      hotCount: hot,
      handoff: !!(els.root && els.root.classList.contains('gold-handoff'))
    };
  }

  return {
    init,
    refresh,
    onAlign,
    paintStatic,
    position,
    duration,
    noteAdvance,
    noteLocalStep,
    resetClock,
    reset,
    stats
  };
})();
