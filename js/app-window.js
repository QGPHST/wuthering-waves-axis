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
    const btn = els.winMax;
    if (!btn) return;
    const ico = btn.querySelector('.ui-ico');
    if (ico) ico.setAttribute('data-ui', icon);
    btn.title = title;
  }

  function bindCloseChoice(desktop) {
    const dialog = document.getElementById('window-close-choice');
    if (!dialog || !desktop.onCloseRequested) return;
    const remember = document.getElementById('remember-close-action');
    const preference = document.getElementById('set-close-action');
    if (desktop.closePreference) {
      desktop.closePreference().then(value => {
        preference.value = value;
        document.getElementById('window-preferences').hidden = false;
      });
      preference.addEventListener('change', () => desktop.closePreference(preference.value));
    }
    desktop.onCloseRequested(() => {
      if (dialog.open) return;
      remember.checked = false;
      dialog.showModal();
    });
    async function finish(action) {
      const save = remember.checked && action !== 'cancel';
      dialog.close();
      const ok = await desktop.chooseClose(action, save);
      if (ok && save) preference.value = action;
      if (!ok && action === 'tray') AppShell.toast(I18n.t('无法创建托盘图标，主窗口已保留。'));
    }
    dialog.addEventListener('click', event => {
      const button = event.target.closest('[data-close-action]');
      if (button) finish(button.dataset.closeAction);
      else if (event.target === dialog) finish('cancel');
    });
    dialog.addEventListener('cancel', event => {
      event.preventDefault();
      finish('cancel');
    });
    // 避免 Esc、删除、播放等快捷键传给背景中的编辑器或其他弹窗。
    window.addEventListener('keydown', event => {
      if (dialog.open) event.stopPropagation();
    }, true);
  }

  function bindEvents() {
    // 浏览器模式没有桌面桥接，隐藏自绘标题栏按钮
    if (!window.wwDesktop || typeof window.wwDesktop.minimizeWindow !== 'function') {
      document.body.classList.add('no-desktop');
      return;
    }
    // 主窗口顶栏窗口控制；旧全屏编辑面板已并入工作区，不再有第二组面板按钮
    bindCloseChoice(window.wwDesktop);
    [
      [els.winMin, 'minimizeWindow'],
      [els.winMax, 'toggleMaximizeWindow'],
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
