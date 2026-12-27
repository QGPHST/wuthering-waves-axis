/* ============================================================
 * 鸣潮可视化排轴器 · 工作区分轨鼠标框选
 *
 * 仅在分轨步骤区空白处按住鼠标主键拖动，越 5px 阈值后开始框选。
 * 使用轨道内容坐标计算选框与卡片主体矩形的正面积相交，支持跨行、
 * 四方向、回缩、Shift 追加、长轴自动滚动与 200 步虚拟分轨。
 * 拖动预览独立于正式选区；松手一次性提交 Timeline.setSelection。
 * ============================================================ */

const TimelineLaneMarquee = (function () {
  'use strict';

  const THRESHOLD = 5;
  const EDGE = 36;
  const SCROLL_STEP = 16;
  const bound = new WeakSet();
  let active = null;
  let timelineBound = false;
  let docBound = false;

  /* ---------- 纯几何与选区组合（可单测） ---------- */

  function normalizeRect(a, b) {
    const left = Math.min(a.x, b.x), right = Math.max(a.x, b.x);
    const top = Math.min(a.y, b.y), bottom = Math.max(a.y, b.y);
    return { left, top, right, bottom, width: right - left, height: bottom - top };
  }

  function intersectRect(a, b) {
    if (!a || !b) return null;
    const left = Math.max(a.left, b.left), right = Math.min(a.right, b.right);
    const top = Math.max(a.top, b.top), bottom = Math.min(a.bottom, b.bottom);
    if (right < left || bottom < top) return null;
    return { left, top, right, bottom, width: right - left, height: bottom - top };
  }

  // 仅正面积相交；仅触边 / 零宽高不算命中
  function positiveIntersect(a, b) {
    return !!a && !!b &&
      a.left < b.right && a.right > b.left &&
      a.top < b.bottom && a.bottom > b.top;
  }

  // 根据列索引、行位置与卡片实际尺寸生成全部卡片主体矩形（含虚拟未挂载项）
  function layoutCards(layout) {
    const L = layout;
    const rows = Math.max(1, L.rowsCount || 1);
    const gridHeight = Math.max(0, L.trackHeight - L.ruler);
    const cards = [];
    for (let i = 0; i < L.columns.length; i += 1) {
      const col = L.columns[i];
      const extra = col.row == null;
      const row = extra ? rows - 1 : col.row;
      const size = extra ? L.other : L.regular;
      const cx = (i + 0.5) * L.colWidth;
      const cy = L.ruler + ((row + 0.5) / rows) * gridHeight;
      const rect = {
        left: cx - size.w / 2, top: cy - size.h / 2,
        right: cx + size.w / 2, bottom: cy + size.h / 2
      };
      cards.push({ index: i, row, extra, rect });
    }
    return cards;
  }

  function hitIndices(rect, layout, options) {
    const opts = options || {};
    if (!rect || rect.width <= 0 || rect.height <= 0) return [];
    const cards = layout.cards || layoutCards(layout);
    const isHidden = typeof opts.isHidden === 'function' ? opts.isHidden : () => false;
    const hits = [];
    for (const card of cards) {
      if (positiveIntersect(rect, card.rect) && !isHidden(card.index, card)) hits.push(card.index);
    }
    return hits;
  }

  // Shift 追加到按下前选区；统一去重并排序，非法项由 Timeline.setSelection 再校验
  function finalRefs(base, hits, append, segment) {
    const map = new Map();
    const add = ref => {
      if (!ref || typeof ref !== 'object') return;
      const index = Number(ref.index);
      if (!Number.isInteger(index) || index < 0) return;
      if (ref.segment !== 'startup' && ref.segment !== 'loop') return;
      map.set(ref.segment + ':' + index, { segment: ref.segment, index });
    };
    if (append && Array.isArray(base)) base.forEach(add);
    (Array.isArray(hits) ? hits : []).forEach(item => {
      if (typeof item === 'number') add({ segment, index: item });
      else add(item);
    });
    return Array.from(map.values()).sort((a, b) => {
      const order = { startup: 0, loop: 1 };
      return order[a.segment] - order[b.segment] || a.index - b.index;
    });
  }

  /* ---------- 轨道布局与裁剪 ---------- */

  function readRuler(container, track) {
    const board = track.closest('.lane-board') || track.parentElement;
    let value = board ? parseFloat(getComputedStyle(board).getPropertyValue('--ruler')) : NaN;
    if (!Number.isFinite(value)) value = parseFloat(getComputedStyle(container).getPropertyValue('--ruler'));
    return Number.isFinite(value) && value >= 0 ? value : 32;
  }

  function computeClip(container, trackRect, ruler) {
    const rail = container.querySelector('.lane-rail');
    const summary = container.querySelector('.tl-summary');
    const cRect = container.getBoundingClientRect();
    const cLeft = cRect.left + container.clientLeft;
    const cTop = cRect.top + container.clientTop;
    const cRight = cLeft + container.clientWidth;
    const cBottom = cTop + container.clientHeight;
    const railRight = rail ? rail.getBoundingClientRect().right : cLeft;
    const summaryBottom = summary ? summary.getBoundingClientRect().bottom : cTop;
    return {
      left: Math.max(0, Math.max(railRight, cLeft) - trackRect.left),
      top: Math.max(ruler, Math.max(summaryBottom, cTop) - trackRect.top),
      right: Math.min(trackRect.width, cRight - trackRect.left),
      bottom: Math.min(trackRect.height, cBottom - trackRect.top)
    };
  }

  function readLayout(container, track) {
    if (typeof Timeline === 'undefined' || !Timeline.getLanes) return null;
    const segment = Timeline.getActive();
    if (!segment || track.dataset.segment !== segment) return null;
    const lanes = Timeline.getLanes(segment);
    const columns = lanes.columns || [];
    const length = columns.length;
    if (!length) return null;
    const board = track.closest('.lane-board') || track.parentElement;
    const bcs = getComputedStyle(board);
    const disc = parseFloat(bcs.getPropertyValue('--disc')) || 48;
    const zoom = parseFloat(bcs.getPropertyValue('--studio-zoom')) ||
      parseFloat(getComputedStyle(container).getPropertyValue('--studio-zoom')) || 1;
    const ruler = readRuler(container, track);
    const extra = (lanes.notes && lanes.notes.length) || (lanes.unassigned && lanes.unassigned.length) ? 1 : 0;
    const rowsCount = Math.max(1, (lanes.rows ? lanes.rows.length : 0) + extra);
    const trackRect = track.getBoundingClientRect();
    const colWidth = trackRect.width / length;
    const regularEl = track.querySelector('.lane-step:not(.lane-other)');
    const otherEl = track.querySelector('.lane-step.lane-other');
    const measure = (el, fallbackW, fallbackH) => {
      if (el && el.isConnected) {
        const r = el.getBoundingClientRect();
        if (r.width > 0 && r.height > 0) return { w: r.width, h: r.height };
      }
      return { w: fallbackW, h: fallbackH };
    };
    const regularSize = disc * Math.min(1.25, zoom);
    const layout = {
      segment,
      documentId: typeof Timeline.getDocumentId === 'function' ? Timeline.getDocumentId() : 0,
      revision: typeof Timeline.getRevision === 'function' ? Timeline.getRevision() : 0,
      columns,
      length,
      rowsCount,
      ruler,
      trackWidth: trackRect.width,
      trackHeight: trackRect.height,
      colWidth,
      regular: measure(regularEl, regularSize, regularSize),
      other: measure(otherEl, Math.min(colWidth * 0.9, 110), disc)
    };
    layout.cards = layoutCards(layout);
    return layout;
  }

  function isHiddenEl(el) {
    if (!el || !el.isConnected) return true;
    if (el.hidden || el.closest('[hidden]')) return true;
    if (el.getAttribute('aria-hidden') === 'true') return true;
    const cs = getComputedStyle(el);
    if (cs.display === 'none' || cs.visibility === 'hidden') return true;
    const r = el.getBoundingClientRect();
    return !(r.width > 0 && r.height > 0);
  }

  /* ---------- 预览与选框层 ---------- */

  function applyPreviewClasses(g) {
    if (!g || !g.track) return;
    const hits = g.lastHits || new Set();
    g.track.querySelectorAll('.lane-step').forEach(el => {
      el.classList.toggle('marquee-hit', hits.has(Number(el.dataset.index)));
    });
  }

  function renderBox(g, rect, trackRect) {
    const box = g.box;
    if (!box) return;
    if (!rect || rect.width <= 0 || rect.height <= 0) { box.hidden = true; return; }
    box.hidden = false;
    box.style.left = (trackRect.left + rect.left) + 'px';
    box.style.top = (trackRect.top + rect.top) + 'px';
    box.style.width = rect.width + 'px';
    box.style.height = rect.height + 'px';
  }

  function updatePreview(g, client) {
    if (!g || g.finished || !g.layout) return null;
    const trackRect = g.track.getBoundingClientRect();
    const clip = computeClip(g.container, trackRect, g.layout.ruler);
    // 只限制当前指针。起点在内容坐标中固定，滚出视口的部分仍参与命中。
    const end = {
      x: Math.max(clip.left, Math.min(clip.right, client.x - trackRect.left)),
      y: Math.max(clip.top, Math.min(clip.bottom, client.y - trackRect.top))
    };
    const raw = normalizeRect(g.startContent, end);
    const rect = intersectRect(raw, clip);
    const cards = Array.from(g.track.querySelectorAll('.lane-step'));
    const mounted = new Map();
    cards.forEach(el => mounted.set(Number(el.dataset.index), el));
    const hits = raw.width > 0 && raw.height > 0
      ? hitIndices(raw, g.layout, {
        isHidden: index => {
          const el = mounted.get(index);
          return !!el && isHiddenEl(el);
        }
      })
      : [];
    g.lastHits = new Set(hits);
    cards.forEach(el => {
      el.classList.toggle('marquee-hit', g.lastHits.has(Number(el.dataset.index)));
    });
    g.lastResult = { raw, clip, rect, end, trackRect, hits };
    renderBox(g, rect, trackRect);
    return g.lastResult;
  }

  /* ---------- 手势生命周期 ---------- */

  function isContextValid(g) {
    if (typeof Timeline === 'undefined' || !g.track || !g.track.isConnected) return false;
    if (!g.container.classList.contains('show-lanes')) return false;
    if (Timeline.getViewMode() !== 'lanes') return false;
    if (Timeline.getActive() !== g.segment) return false;
    if (typeof Timeline.getDocumentId === 'function' && Timeline.getDocumentId() !== g.documentId) return false;
    if (typeof Timeline.getRevision === 'function' && Timeline.getRevision() !== g.revision) return false;
    return true;
  }

  function suppressClick() {
    let done = false;
    let timer = 0;
    const remove = () => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      window.removeEventListener('click', swallow, true);
      window.removeEventListener('pointerdown', remove, true);
    };
    const swallow = e => {
      e.preventDefault();
      e.stopPropagation();
      if (typeof e.stopImmediatePropagation === 'function') e.stopImmediatePropagation();
      remove();
    };
    timer = setTimeout(remove, 0);
    window.addEventListener('click', swallow, true);
    window.addEventListener('pointerdown', remove, true);
  }

  function cleanup(g) {
    if (!g) return;
    if (active === g) active = null;
    g.finished = true;
    if (g.raf) { cancelAnimationFrame(g.raf); g.raf = 0; }
    if (g.observer) {
      try { g.observer.disconnect(); } catch (err) { /* ignore */ }
      g.observer = null;
    }
    try { g.controller.abort(); } catch (err) { /* ignore */ }
    if (g.box) { g.box.remove(); g.box = null; }
    if (g.track) {
      g.track.querySelectorAll('.lane-step.marquee-hit').forEach(el => el.classList.remove('marquee-hit'));
    }
    if (g.container) {
      g.container.classList.remove('lane-marquee-active');
      try {
        if (g.container.hasPointerCapture && g.container.hasPointerCapture(g.pointerId)) {
          g.container.releasePointerCapture(g.pointerId);
        }
      } catch (err) { /* ignore */ }
    }
  }

  function cancelActive() {
    const g = active;
    if (!g) return;
    const wasStarted = g.started;
    cleanup(g);
    if (wasStarted) suppressClick();
  }

  function cancel(container) {
    if (active && (!container || active.container === container)) cancelActive();
  }

  function isActive() {
    return !!active;
  }

  function autoScrollDir(g) {
    if (!g || !g.started) return 0;
    const box = g.container;
    const max = box.scrollWidth - box.clientWidth;
    if (max <= 0.5) return 0;
    const cRect = box.getBoundingClientRect();
    const cLeft = cRect.left + box.clientLeft;
    const cRight = cLeft + box.clientWidth;
    const trackRect = g.track.getBoundingClientRect();
    const clip = computeClip(box, trackRect, g.layout.ruler);
    const stepTop = trackRect.top + clip.top;
    const stepBottom = trackRect.top + clip.bottom;
    const x = g.lastClient.x;
    const y = g.lastClient.y;
    // 指针垂直离开步骤区（如越界落在滚动条或说明区）时停止横向自动滚动
    if (y < stepTop || y > stepBottom) return 0;
    const rail = box.querySelector('.lane-rail');
    const leftEdge = rail ? rail.getBoundingClientRect().right : cLeft;
    if (x >= cRight - EDGE || x > cRight) {
      return box.scrollLeft < max - 0.5 ? 1 : 0;
    }
    if (x <= leftEdge + EDGE) {
      return box.scrollLeft > 0.5 ? -1 : 0;
    }
    return 0;
  }

  function stepFrame(g) {
    if (!g || g.finished || !g.started) return;
    const dir = autoScrollDir(g);
    if (dir) {
      const box = g.container;
      const max = Math.max(0, box.scrollWidth - box.clientWidth);
      const next = Math.max(0, Math.min(max, box.scrollLeft + dir * SCROLL_STEP));
      if (next !== box.scrollLeft) box.scrollLeft = next;
    }
    updatePreview(g, g.lastClient);
    if (autoScrollDir(g)) scheduleFrame(g);
  }

  function scheduleFrame(g) {
    if (!g || g.finished || g.raf) return;
    g.raf = requestAnimationFrame(() => {
      g.raf = 0;
      if (!active || active !== g || g.finished) return;
      stepFrame(g);
    });
  }

  function startMarquee(g, e) {
    if (g.finished) return false;
    if (!isContextValid(g)) {
      cancelActive();
      return false;
    }
    const layout = readLayout(g.container, g.track);
    if (!layout) {
      cancelActive();
      return false;
    }
    g.layout = layout;
    g.segment = layout.segment;
    g.documentId = layout.documentId;
    g.revision = layout.revision;
    const box = document.createElement('div');
    box.className = 'lane-marquee-box';
    box.setAttribute('aria-hidden', 'true');
    box.hidden = true;
    document.body.appendChild(box);
    g.box = box;
    g.started = true;
    g.container.classList.add('lane-marquee-active');
    try { g.container.setPointerCapture(g.pointerId); } catch (err) { /* 合成事件无真实指针 */ }
    if (typeof MutationObserver === 'function') {
      g.observer = new MutationObserver(() => {
        if (!active || active !== g || !g.started || g.finished) return;
        applyPreviewClasses(g);
      });
      g.observer.observe(g.track, { childList: true, subtree: true });
    }
    g.lastClient = { x: e.clientX, y: e.clientY };
    updatePreview(g, g.lastClient);
    return true;
  }

  function onMove(e) {
    const g = active;
    if (!g || e.pointerId !== g.pointerId) return;
    if (e.pointerType === 'mouse' && typeof e.buttons === 'number' && (e.buttons & 1) === 0) {
      cancelActive();
      return;
    }
    g.lastClient = { x: e.clientX, y: e.clientY };
    if (!g.started) {
      const dx = e.clientX - g.startClient.x, dy = e.clientY - g.startClient.y;
      if (dx * dx + dy * dy < THRESHOLD * THRESHOLD) return;
      if (!startMarquee(g, e)) return;
    }
    if (e.cancelable) e.preventDefault();
    scheduleFrame(g);
  }

  function onUp(e) {
    const g = active;
    if (!g || e.pointerId !== g.pointerId) return;
    g.lastClient = { x: e.clientX, y: e.clientY };
    if (!g.started) { cleanup(g); return; }
    if (g.raf) { cancelAnimationFrame(g.raf); g.raf = 0; }
    const valid = isContextValid(g);
    updatePreview(g, g.lastClient);
    const hits = g.lastHits ? Array.from(g.lastHits) : [];
    const refs = valid ? finalRefs(g.baseSelection, hits, g.append, g.segment) : null;
    cleanup(g);
    if (!valid || refs === null) return;
    Timeline.setSelection(refs);
    suppressClick();
  }

  function onKeyDown(e) {
    if (!active || e.key !== 'Escape') return;
    e.preventDefault();
    e.stopPropagation();
    if (typeof e.stopImmediatePropagation === 'function') e.stopImmediatePropagation();
    cancelActive();
  }

  function onPointerCancel(e) {
    const g = active;
    if (g && e.pointerId === g.pointerId) cancelActive();
  }

  function onLostCapture(e) {
    const g = active;
    if (g && g.started && e.pointerId === g.pointerId) cancelActive();
  }

  function onScroll() {
    const g = active;
    if (!g || !g.started) return;
    scheduleFrame(g);
  }

  function onContextChange() {
    if (active) cancelActive();
  }

  function bindGesture(g) {
    const { signal } = g.controller;
    const opts = { signal };
    window.addEventListener('pointermove', onMove, { signal, capture: true });
    window.addEventListener('pointerup', onUp, { signal, capture: true });
    window.addEventListener('pointercancel', onPointerCancel, { signal, capture: true });
    window.addEventListener('keydown', onKeyDown, { signal, capture: true });
    window.addEventListener('blur', onContextChange, opts);
    window.addEventListener('resize', onContextChange, opts);
    g.container.addEventListener('scroll', onScroll, { signal, passive: true });
    g.container.addEventListener('lostpointercapture', onLostCapture, { signal });
  }

  function canStart(event, container) {
    if (event.button !== 0 || !event.isPrimary) return null;
    if (event.altKey || event.ctrlKey || event.metaKey) return null;
    if (!container.classList.contains('show-lanes')) return null;
    if (typeof Timeline === 'undefined' || Timeline.getViewMode() !== 'lanes') return null;
    if (container.closest('.pr-playing, [inert]')) return null;
    if (typeof AppDialogs !== 'undefined' && AppDialogs.isOpen && AppDialogs.isOpen()) return null;
    if (typeof AppCharacterDrawer !== 'undefined' && AppCharacterDrawer.isOpen && AppCharacterDrawer.isOpen()) return null;
    if (typeof AppStepPanel !== 'undefined' && AppStepPanel.isCapturing && AppStepPanel.isCapturing()) return null;
    if (typeof AppSettings !== 'undefined' && AppSettings.isCapturing && AppSettings.isCapturing()) return null;
    if (typeof AppAxisEditorTools !== 'undefined' && AppAxisEditorTools.isMenuOpen &&
        AppAxisEditorTools.isMenuOpen()) return null;
    const target = event.target;
    if (!target || typeof target.closest !== 'function') return null;
    if (target.closest('.lane-step, .lane-rail, .tl-summary, .lane-current, .lane-time, .lane-empty, ' +
      'button, input, textarea, select, a, label, [contenteditable="true"], [role="textbox"]')) return null;
    const track = container.querySelector('.lane-track');
    if (!track || !(target === track || track.contains(target))) return null;
    const trackRect = track.getBoundingClientRect();
    if (!trackRect.width || !trackRect.height) return null;
    const ruler = readRuler(container, track);
    const clip = computeClip(container, trackRect, ruler);
    const point = { x: event.clientX - trackRect.left, y: event.clientY - trackRect.top };
    if (point.x < clip.left || point.x > clip.right || point.y < clip.top || point.y > clip.bottom) return null;
    if (clip.right <= clip.left || clip.bottom <= clip.top) return null;
    return { track, point };
  }

  function begin(event) {
    const container = event.currentTarget;
    if (active) return;
    const info = canStart(event, container);
    if (!info) return;
    const g = {
      container,
      track: info.track,
      pointerId: event.pointerId,
      startClient: { x: event.clientX, y: event.clientY },
      lastClient: { x: event.clientX, y: event.clientY },
      startContent: info.point,
      append: !!event.shiftKey,
      baseSelection: event.shiftKey ? Timeline.getSelection() : [],
      segment: Timeline.getActive(),
      documentId: typeof Timeline.getDocumentId === 'function' ? Timeline.getDocumentId() : 0,
      revision: typeof Timeline.getRevision === 'function' ? Timeline.getRevision() : 0,
      layout: null,
      started: false,
      finished: false,
      box: null,
      raf: 0,
      observer: null,
      lastHits: new Set(),
      lastResult: null,
      controller: new AbortController()
    };
    active = g;
    bindGesture(g);
  }

  function bind(container) {
    if (!container || bound.has(container)) return;
    bound.add(container);
    container.addEventListener('pointerdown', begin);
    if (!timelineBound && typeof Timeline !== 'undefined' && typeof Timeline.onChange === 'function') {
      timelineBound = true;
      Timeline.onChange(() => { if (active) cancelActive(); });
    }
    if (!docBound && typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
      docBound = true;
      document.addEventListener('ww:team-changed', onContextChange);
      document.addEventListener('ww:language-changed', onContextChange);
      document.addEventListener('ww:icon-style-changed', onContextChange);
    }
  }

  return {
    bind,
    cancel,
    isActive,
    normalizeRect,
    intersectRect,
    positiveIntersect,
    layoutCards,
    hitIndices,
    finalRefs
  };
})();
