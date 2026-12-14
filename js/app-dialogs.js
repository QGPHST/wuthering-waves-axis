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
  let openModal = el => { if (el) el.classList.add('on'); };
  let closeModal = el => { if (el) el.classList.remove('on'); };

  let dialogResolve = null;
  let dialogMode = 'alert';   // alert | confirm | prompt
  let dialogBound = false;

  function init(bridge) {
    const ctx = bridge && typeof bridge === 'object' ? bridge : {};
    els = ctx.els || {};
    if (typeof ctx.openModal === 'function') openModal = ctx.openModal;
    if (typeof ctx.closeModal === 'function') closeModal = ctx.closeModal;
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

  return { init, show, confirm, alert, prompt, finish, isOpen };
})();
