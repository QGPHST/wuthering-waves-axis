/* ============================================================
 * 鸣潮可视化排轴器 · HTML 转义工具
 *
 * 所有插入 innerHTML 的动态文本（轴名、注释、角色包文本等）
 * 都必须先经过 esc()，防止存储型 XSS。
 * ============================================================ */

(function () {
  'use strict';

  const MAP = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };

  function esc(value) {
    return String(value == null ? '' : value).replace(/[&<>"']/g, ch => MAP[ch]);
  }

  window.esc = esc;
  if (typeof module !== 'undefined' && module.exports) module.exports = { esc };
})();
