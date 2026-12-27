/* ============================================================
 * 鸣潮可视化排轴器 · 通用弹窗
 *
 * 从 js/app-shell.js 拆出（1.1.1 结构收尾）:
 *   主题化提示 / 确认 / 输入弹窗，统一返回 Promise
 *
 * AppShell 只保留 toast / 状态栏 / 页面导航，弹窗委托本模块。
 * ============================================================ */

const AppDialogs = (function () {
  'use strict';

  let els = {};
  let dialogResolve = null;
  let dialogMode = 'alert';   // alert | confirm | prompt
  let dialogBound = false;
  const modalStack = [];
  let trapBound = false;

  // 统一弹窗焦点：打开时进入弹窗、Tab 留在顶层弹窗内，关闭后回到触发入口
  function focusable(root) {
    return Array.from(root.querySelectorAll(
      'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), ' +
      'textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'
    )).filter(node => node.offsetParent !== null || node === document.activeElement);
  }

  function openModal(el) {
    if (!el || el.classList.contains('on')) return;
    if (typeof SkillsBranches !== 'undefined') SkillsBranches.close();
    modalStack.push({ el, opener: document.activeElement });
    el.classList.add('on');
    if (typeof requestAnimationFrame !== 'function') return;
    requestAnimationFrame(() => {
      if (!el.classList.contains('on') || el.contains(document.activeElement)) return;
      const first = el.querySelector('[autofocus]') || el.querySelector('.modal-close') || focusable(el)[0];
      if (first) first.focus({ preventScroll: true });
    });
  }

  function closeModal(el) {
    if (!el) return;
    const wasOpen = el.classList.contains('on');
    el.classList.remove('on');
    if (!wasOpen) return;
    const at = modalStack.findIndex(item => item.el === el);
    const opener = at >= 0 ? modalStack.splice(at, 1)[0].opener : null;
    const active = document.activeElement;
    if (opener && opener.isConnected && typeof opener.focus === 'function' &&
        (!active || active === document.body || el.contains(active))) {
      try { opener.focus({ preventScroll: true }); } catch (err) { /* 触发入口已不可聚焦 */ }
    }
  }

  function onModalTab(e) {
    if (e.key !== 'Tab' || !modalStack.length) return;
    while (modalStack.length && !modalStack[modalStack.length - 1].el.classList.contains('on')) modalStack.pop();
    const top = modalStack[modalStack.length - 1];
    if (!top) return;
    const items = focusable(top.el);
    if (!items.length) { e.preventDefault(); return; }
    const first = items[0];
    const last = items[items.length - 1];
    const active = document.activeElement;
    if (e.shiftKey && (active === first || !top.el.contains(active))) {
      e.preventDefault();
      last.focus();
    } else if (!e.shiftKey && (active === last || !top.el.contains(active))) {
      e.preventDefault();
      first.focus();
    }
  }

  function init(bridge) {
    const ctx = bridge && typeof bridge === 'object' ? bridge : {};
    els = ctx.els || {};
    if (!trapBound && typeof document !== 'undefined') {
      trapBound = true;
      document.addEventListener('keydown', onModalTab, true);
    }
  }

  function bindDialogEventsOnce() {
    if (dialogBound || !els.modalUiDialog) return;
    dialogBound = true;

    els.uiDialogOk.addEventListener('click', () => finish(true));
    els.uiDialogCancel.addEventListener('click', () => finish(false));
    els.modalUiDialog.addEventListener('click', (e) => {
      // 点遮罩 = 取消
      if (e.target === els.modalUiDialog) finish(false);
    });
    els.uiDialogInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') { e.preventDefault(); finish(true); }
      else if (e.key === 'Escape') { e.preventDefault(); finish(false); }
    });
  }

  function finish(ok) {
    if (!els.modalUiDialog) return;
    let value = ok;
    if (dialogMode === 'prompt') value = ok ? els.uiDialogInput.value : null;
    else if (dialogMode === 'confirm') value = !!ok;
    else value = undefined;

    closeModal(els.modalUiDialog);
    const resolve = dialogResolve;
    dialogResolve = null;
    if (resolve) resolve(value);
  }

  function isOpen() {
    return !!(els.modalUiDialog && els.modalUiDialog.classList.contains('on'));
  }

  // 统一对话框: title / message / okText / cancelText / danger / withCancel / withInput
  function show(options) {
    const opt = options && typeof options === 'object' ? options : { message: options };
    if (!els.modalUiDialog) return Promise.resolve(undefined);
    bindDialogEventsOnce();

    // 已有对话框时先结束上一个, 避免 Promise 悬挂
    if (dialogResolve) finish(false);

    dialogMode = opt.withInput ? 'prompt' : (opt.withCancel ? 'confirm' : 'alert');

    els.uiDialogTitle.textContent = opt.title ||
      (dialogMode === 'confirm' ? '请确认' : (dialogMode === 'prompt' ? '请输入' : '提示'));
    els.uiDialogMessage.textContent = String(opt.message == null ? '' : opt.message);

    if (opt.withInput) {
      els.uiDialogInput.hidden = false;
      els.uiDialogInput.value = opt.inputValue || '';
      els.uiDialogInput.placeholder = opt.placeholder || '';
    } else {
      els.uiDialogInput.hidden = true;
      els.uiDialogInput.value = '';
    }

    els.uiDialogCancel.hidden = !opt.withCancel;
    els.uiDialogCancel.textContent = opt.cancelText || '取消';
    els.uiDialogOk.textContent = opt.okText || '确定';
    els.uiDialogOk.classList.toggle('danger', !!opt.danger);

    openModal(els.modalUiDialog);

    return new Promise((resolve) => {
      dialogResolve = resolve;
      setTimeout(() => {
        if (dialogMode === 'prompt') els.uiDialogInput.focus();
        else els.uiDialogOk.focus();
      }, 30);
    });
  }

  function confirm(message, options) {
    return show(Object.assign({ message, withCancel: true, okText: '确定' }, options || {}))
      .then(v => v === true);
  }

  function alert(message, options) {
    return show(Object.assign({ message }, options || {})).then(() => undefined);
  }

  function prompt(message, defaultValue, options) {
    return show(Object.assign({
      message,
      withCancel: true,
      withInput: true,
      inputValue: defaultValue == null ? '' : defaultValue
    }, options || {}));
  }

  return { init, show, confirm, alert, prompt, finish, isOpen, openModal, closeModal };
})();
