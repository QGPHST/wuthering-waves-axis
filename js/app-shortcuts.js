/* ============================================================
 * 鸣潮可视化排轴器 · 主窗口快捷键
 *
 * 从 js/main.js 拆出（1.1.1 结构收尾）:
 *   Ctrl+Z / Ctrl+Shift+Z 撤销重做（输入框内保留原生行为）
 *   Ctrl+S / O / E / L 保存 / 导入 / 导出 / 轴库
 *   F8 显示或隐藏悬浮窗
 *
 * 全部只在主窗口内生效，不注册系统级全局热键。
 * ============================================================ */

const AppShortcuts = (function () {
  'use strict';

  let ctx = null;

  function init(bridge) {
    ctx = bridge;
  }

  function isTyping(target) {
    return !!(target?.isContentEditable ||
      target?.closest?.('input, textarea, select, [role="textbox"], [contenteditable="true"]'));
  }

  // 输入框、可编辑文本、中文输入法、按键捕获、弹窗与抽屉期间保留原生行为
  function isBlocked(e) {
    if (e.defaultPrevented || e.isComposing || e.keyCode === 229 || isTyping(e.target)) return true;
    if (typeof AppDialogs !== 'undefined' && AppDialogs.isOpen()) return true;
    if (document.querySelector('.modal-overlay.on')) return true;
    if (typeof AppCharacterDrawer !== 'undefined' && AppCharacterDrawer.isOpen()) return true;
    if (typeof AppStepPanel !== 'undefined' && AppStepPanel.isCapturing()) return true;
    if (typeof AppSettings !== 'undefined' && AppSettings.isCapturing()) return true;
    return typeof AppAxisEditorTools !== 'undefined' && AppAxisEditorTools.isMenuOpen();
  }

  function onKeyDown(e) {
    if (isBlocked(e)) return;
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
      e.preventDefault();
      const done = e.shiftKey ? Timeline.redo() : Timeline.undo();
      if (done) ctx.toast(e.shiftKey ? '已重做' : '已撤销');
      return;
    }

    if (!(e.ctrlKey || e.metaKey)) {
      if (e.key === 'F8') {
        e.preventDefault();
        AppOverlay.toggleOverlayFromMain();
      }
      return;
    }

    const key = e.key.toLowerCase();
    if (key === 's') { e.preventDefault(); AppAxisIO.openSaveDialog(); }
    else if (key === 'o') { e.preventDefault(); AppAxisIO.openImportDialog(); }
    else if (key === 'e') { e.preventDefault(); AppAxisIO.exportCurrentAxisFile(); }
    else if (key === 'l') { e.preventDefault(); AppAxisIO.openAxisLib(); }
  }

  function bindEvents() {
    document.addEventListener('keydown', onKeyDown);
  }

  return { init, bindEvents, isTyping };
})();
