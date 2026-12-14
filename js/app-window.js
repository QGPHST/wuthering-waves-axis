/* ============================================================
 * 鸣潮可视化排轴器 · 自绘标题栏
 *
 * 从 js/app-shell.js 拆出（1.1.1 结构收尾）:
 *   最小化 / 最大化 / 关闭按钮，最大化状态同步
 *   浏览器模式隐藏标题栏按钮（body.no-desktop）
 * ============================================================ */

const AppWindow = (function () {
  'use strict';

  let els = {};

  function init(bridge) {
    els = (bridge && bridge.els) || {};
  }

  function applyState(maximized) {
    const icon = maximized ? 'win-restore' : 'win-max';
    const title = maximized ? '还原' : '最大化';
    [els.winMax, els.aeWinMax].forEach(btn => {
      if (!btn) return;
      const ico = btn.querySelector('.ui-ico');
      if (ico) ico.setAttribute('data-ui', icon);
      btn.title = title;
    });
  }

  function bindEvents() {
    // 浏览器模式没有桌面桥接，隐藏自绘标题栏按钮
    if (!window.wwDesktop || typeof window.wwDesktop.minimizeWindow !== 'function') {
      document.body.classList.add('no-desktop');
      return;
    }
    // 主窗口顶栏使用同一套窗口控制；轴编辑面板的 ✕ 由 AppAxisEditor 关闭面板
    [
      [els.winMin, 'minimizeWindow'],
      [els.aeWinMin, 'minimizeWindow'],
      [els.winMax, 'toggleMaximizeWindow'],
      [els.aeWinMax, 'toggleMaximizeWindow'],
      [els.winClose, 'closeWindow']
    ].forEach(([btn, action]) => {
      if (!btn || typeof window.wwDesktop[action] !== 'function') return;
      btn.addEventListener('click', () => window.wwDesktop[action]());
    });

    if (typeof window.wwDesktop.onWindowState === 'function') {
      window.wwDesktop.onWindowState(s => applyState(s && s.maximized));
    }
    if (typeof window.wwDesktop.isWindowMaximized === 'function') {
      window.wwDesktop.isWindowMaximized()
        .then(s => applyState(s && s.maximized))
        .catch(() => {});
    }
  }

  return { init, bindEvents, applyState };
})();
