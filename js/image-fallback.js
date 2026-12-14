/* ============================================================
 * 图片加载失败兜底（CSP 禁止内联 onerror）
 *
 * 通过捕获阶段的 error 事件统一处理:
 *   data-img-fallback="remove"        移除自身
 *   data-img-fallback="remove-parent" 移除父元素
 *   data-img-fallback="hide"          隐藏自身
 *   data-img-fallback="hide-show-next" 隐藏自身并显示下一个兄弟节点
 *   data-img-fallback="fallback-src"  切到 data-img-fallback-src
 *   data-img-fallback-remove-class    切换兜底图时移除父元素上的类
 * ============================================================ */

(function () {
  'use strict';

  if (typeof document === 'undefined' || window.__wwImageFallbackBound) return;
  window.__wwImageFallbackBound = true;

  document.addEventListener('error', event => {
    const img = event.target;
    if (!img || img.tagName !== 'IMG') return;

    const mode = img.dataset.imgFallback;
    if (!mode) return;

    if (mode === 'remove') {
      img.remove();
      return;
    }
    if (mode === 'remove-parent') {
      if (img.parentElement) img.parentElement.remove();
      return;
    }
    if (mode === 'hide') {
      img.style.display = 'none';
      return;
    }
    if (mode === 'hide-show-next') {
      img.style.display = 'none';
      const next = img.nextElementSibling;
      if (next) next.style.display = 'flex';
      return;
    }
    if (mode === 'fallback-src') {
      const fallback = img.dataset.imgFallbackSrc;
      if (!fallback || img.getAttribute('src') === fallback) return;

      const removeClass = img.dataset.imgFallbackRemoveClass;
      if (removeClass && img.parentElement) {
        img.parentElement.classList.remove(removeClass);
      }
      img.removeAttribute('data-img-fallback');
      img.src = fallback;
    }
  }, true);
})();
