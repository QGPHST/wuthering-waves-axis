/* ============================================================
 * 鸣潮可视化排轴器 · 可拖动分隔条
 *
 * 主界面左栏 / 右栏与全屏轴编辑面板左栏都需要「拖动改宽」，
 * 之前三处各写一套指针捕获 + 钳制 + 记忆逻辑，行为容易走样。
 * 这里统一成一份:
 *
 *   AppSplitter.bind({
 *     handle,            拖拽把手元素
 *     target,            设置 CSS 变量的容器（缺省 documentElement）
 *     cssVar,            宽度变量名，如 '--sidebar-w'
 *     min / max / def,   宽度范围与双击复位值
 *     invert,            true = 向左拖变宽（右侧面板）
 *     step,              键盘 ← / → 每次调整量（默认 24）
 *     storageKey,        localStorage 记忆键（缺省不记忆）
 *     dragClass,         拖拽期间加在 <body> 的类名
 *     maxLimit,          可选，返回当前允许的最大宽度（受其它面板 / 窗口宽度约束）
 *     measure            可选，读取当前实际宽度（缺省读 CSS 变量）
 *   })
 *
 * 拖动交互参考 QQ 的分栏:
 *   - 指针按下即接管, 移出把手 / 窗口也能继续拖
 *   - 指针移动直接写 CSS 变量（浏览器已合并 pointermove）
 *   - 拖动时显示高亮引导线 + 宽度气泡, 松手才落盘
 *   - Esc / 窗口失焦取消, 回到按下时的宽度
 *   - 双击复位, ← / → / Home / End 键盘微调
 *
 * 返回 { apply, restore, currentWidth, limit }
 *   restore() 用于面板首次显示后再恢复记忆宽度（隐藏时量不到宽度）
 * ============================================================ */

const AppSplitter = (function () {
  'use strict';

  const DEFAULT_STEP = 24;

  // 全局只保留一组引导线 / 宽度气泡, 多个分隔条共用
  let guide = null;
  let badge = null;
  // 所有已绑定的分隔条: 切页 / 关闭面板时统一结束拖动, 防止残留
  const cancelHandlers = new Set();

  function readSaved(key) {
    try {
      const value = parseInt(localStorage.getItem(key), 10);
      if (Number.isFinite(value)) return value;
    } catch (err) { /* 隐私模式忽略 */ }
    return null;
  }

  function ensureGuide() {
    if (guide && badge) return;
    guide = document.createElement('div');
    guide.className = 'splitter-guide';
    guide.hidden = true;
    badge = document.createElement('div');
    badge.className = 'splitter-badge';
    badge.hidden = true;
    document.body.appendChild(guide);
    document.body.appendChild(badge);
  }

  function showGuide(x, y, width, bounds) {
    ensureGuide();
    guide.hidden = false;
    badge.hidden = false;
    guide.style.left = Math.round(x) + 'px';
    // 引导线只覆盖被拖动的栏区（不穿过顶栏 / 状态栏）
    if (bounds) {
      guide.style.top = Math.round(bounds.top) + 'px';
      guide.style.height = Math.round(bounds.height) + 'px';
    } else {
      guide.style.top = '0px';
      guide.style.height = '100vh';
    }
    badge.style.left = Math.round(x) + 'px';
    badge.style.top = Math.round(y) + 'px';
    badge.textContent = Math.round(width) + 'px';
  }

  function hideGuide() {
    if (guide) guide.hidden = true;
    if (badge) badge.hidden = true;
  }

  // 全局兜底: 任何新点击 / 切页 / 窗口失焦都清掉残留的引导线与宽度气泡
  function bindGlobalCleanup() {
    document.addEventListener('pointerdown', cancelDrags, true);
    window.addEventListener('blur', hideGuide);
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) hideGuide();
    });
  }

  // 结束所有正在进行的拖动（回到起始宽度）+ 收起引导线
  function cancelDrags() {
    cancelHandlers.forEach(fn => {
      try { fn(); } catch (err) { /* 单个分隔条异常不影响其它 */ }
    });
    hideGuide();
  }

  if (typeof document !== 'undefined') bindGlobalCleanup();

  function bind(options) {
    const opt = options || {};
    const handle = opt.handle;
    const target = opt.target || document.documentElement;
    if (!handle || !opt.cssVar) return null;

    const min = Number.isFinite(opt.min) ? opt.min : 120;
    const max = Number.isFinite(opt.max) ? opt.max : 9999;
    const def = Number.isFinite(opt.def) ? opt.def : min;
    const step = Number.isFinite(opt.step) ? opt.step : DEFAULT_STEP;
    const dragClass = opt.dragClass || 'splitter-resizing';
    let drag = null;
    let point = { x: 0, y: 0 };

    // 动态上限（如中间排轴区至少留 300px），再与静态 max 取小
    function limit() {
      const extra = typeof opt.maxLimit === 'function' ? opt.maxLimit() : Infinity;
      return Math.max(min, Math.min(max, extra));
    }

    function currentWidth() {
      if (typeof opt.measure === 'function') {
        const value = opt.measure();
        if (Number.isFinite(value) && value > 0) return value;
      }
      const varValue = parseFloat(target.style.getPropertyValue(opt.cssVar));
      return Number.isFinite(varValue) ? varValue : def;
    }

    function syncAria(next) {
      const value = Number.isFinite(next) ? next : currentWidth();
      handle.setAttribute('aria-valuemin', String(min));
      handle.setAttribute('aria-valuemax', String(Math.round(limit())));
      handle.setAttribute('aria-valuenow', String(Math.round(value)));
      handle.setAttribute('aria-valuetext', Math.round(value) + 'px');
    }

    function apply(px, persist) {
      const next = Math.round(Math.min(limit(), Math.max(min, px)));
      target.style.setProperty(opt.cssVar, next + 'px');
      if (persist && opt.storageKey) {
        try { localStorage.setItem(opt.storageKey, String(next)); } catch (err) { /* 隐私模式忽略 */ }
      }
      syncAria(next);
      return next;
    }

    function restore() {
      if (!opt.storageKey) return null;
      const saved = readSaved(opt.storageKey);
      return saved == null ? null : apply(saved, false);
    }

    // 隐藏面板（轴编辑面板未打开）量不到宽度，窗口缩放时不动它
    function measurable() {
      return target === document.documentElement || target.clientWidth > 0;
    }

    // 指针移动时直接写变量（浏览器已合并 pointermove），引导线跟随把手
    function flush() {
      if (!drag) return;
      const delta = point.x - drag.startX;
      const next = apply(drag.startWidth + (opt.invert ? -delta : delta), false);
      showGuide(drag.handleX + (opt.invert ? -delta : delta), point.y, next, drag.bounds);
    }

    function endDrag(cancelled) {
      if (!drag) return;
      const startWidth = drag.startWidth;
      drag = null;
      handle.classList.remove('dragging');
      document.body.classList.remove(dragClass);
      hideGuide();
      if (cancelled) apply(startWidth, false);
      else apply(currentWidth(), true);
      if (typeof handle.blur === 'function') handle.blur();
    }

    cancelHandlers.add(() => endDrag(true));

    handle.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return;
      drag = {
        startX: e.clientX,
        startY: e.clientY,
        startWidth: currentWidth(),
        handleX: 0,
        moved: false,
        pointerId: e.pointerId
      };
      point = { x: e.clientX, y: e.clientY };
      handle.classList.add('dragging');
      document.body.classList.add(dragClass);
      syncAria(drag.startWidth);
      const rect = handle.getBoundingClientRect();
      drag.handleX = rect.left + rect.width / 2;
      try { drag.bounds = target.getBoundingClientRect(); } catch (err) { drag.bounds = null; }
      // 捕获指针后, 移出把手 / 窗口仍能收到 move / up
      try { handle.setPointerCapture(e.pointerId); } catch (err) { /* 合成事件没有真实指针 */ }
      e.preventDefault();
    });

    document.addEventListener('pointermove', (e) => {
      if (!drag) return;
      // 只跟随发起拖动的那个指针，忽略真实鼠标 / 其它触点的移动
      if (e.pointerId !== drag.pointerId) return;
      // 在窗口外松开（收不到 pointerup）时, 回到窗口后按“没有按键”结束拖动
      if (e.buttons === 0) {
        endDrag(false);
        return;
      }
      point = { x: e.clientX, y: e.clientY };
      if (!drag.moved) {
        // 轻微抖动不算拖动, 避免单击分隔条留下引导线
        if (Math.abs(point.x - drag.startX) < 3 && Math.abs(point.y - drag.startY) < 3) return;
        drag.moved = true;
      }
      flush();
    });

    document.addEventListener('pointerup', (e) => {
      if (!drag || e.pointerId !== drag.pointerId) return;
      endDrag(false);
    });
    document.addEventListener('pointercancel', (e) => {
      if (!drag || e.pointerId !== drag.pointerId) return;
      endDrag(true);
    });

    // 拖动中按 Esc / 切换窗口 = 放弃本次调整
    document.addEventListener('keydown', (e) => {
      if (!drag || e.key !== 'Escape') return;
      e.preventDefault();
      endDrag(true);
    });
    window.addEventListener('blur', () => endDrag(true));

    handle.addEventListener('dblclick', () => apply(def, true));

    handle.addEventListener('keydown', (e) => {
      const keys = ['ArrowLeft', 'ArrowRight', 'Home', 'End'];
      if (!keys.includes(e.key)) return;
      e.preventDefault();
      if (e.key === 'Home') { apply(min, true); return; }
      if (e.key === 'End') { apply(limit(), true); return; }
      const delta = e.key === 'ArrowRight' ? step : -step;
      apply(currentWidth() + delta, true);
    });

    window.addEventListener('resize', () => {
      if (!measurable()) return;
      apply(currentWidth(), false);
    });

    syncAria(currentWidth());

    return { apply, restore, currentWidth, limit };
  }

  return { bind, hideGuides: hideGuide, cancelDrags };
})();
