/* ============================================================
 * 鸣潮可视化排轴器 · 桌面悬浮窗桥接
 *
 * 职责:
 *   悬浮窗显示 / 隐藏 / 编辑状态
 *   轴数据打包（buildOverlayAxis）与实时推送
 *   播放模式：识别键鼠 ↔ 安全计时
 *   首次显示时的全屏遮挡提示
 *
 * 依赖: Timeline、AxisFile、AppSettings（全局）；window.wwDesktop（桌面桥接）
 * 注入: main.js 通过 init(bridge) 提供 els / getAxisData / toast / updateStatusBar
 * ============================================================ */

const AppOverlay = (function () {
  'use strict';

  let ctx = null;

  // 悬浮窗状态（用于按钮开/关切换与状态栏显示）
  let overlayVisible = false;
  let overlayEditing = false;
  let fullscreenTipShown = false;

  // 识别键鼠状态（来自主进程）
  let inputFollowState = null;

  function init(bridge) {
    ctx = bridge;
  }

  function getOverlayVisible() { return overlayVisible; }
  function setOverlayVisible(value) { overlayVisible = !!value; }
  function getOverlayEditing() { return overlayEditing; }
  function setOverlayEditing(value) { overlayEditing = !!value; }

  /* ---------- 轴数据 ---------- */

  function buildOverlayAxis(axisData) {
    const axis = axisData ? AxisFile.create(axisData) : ctx.getAxisData();
    if (!axis) return null;
    return {
      name: axis.name,
      team: axis.team,
      startupSteps: axis.startupSteps,
      loopSteps: axis.loopSteps,
      loop: axis.loop,
      settings: axis.settings,
      // v4: 变量 / 具名条件 / 循环轮数
      variables: axis.variables,
      conditions: axis.conditions,
      loopCount: axis.loopCount,
      // 目标轴长供悬浮窗状态条做「已用 / 目标」对比（1.1.4）
      targetLength: typeof ctx.getTargetLength === 'function' ? ctx.getTargetLength() : 0
    };
  }

  // 只推轴数据, 不打断悬浮窗显示 / 编辑状态
  function pushAxisUpdate() {
    if (!window.wwDesktop || typeof window.wwDesktop.updateAxis !== 'function') return;
    try {
      const axis = buildOverlayAxis(null);
      if (axis) window.wwDesktop.updateAxis(axis);
    } catch (err) {
      console.warn('[overlay] 更新轴失败:', err);
    }
  }

  async function pushAxisToOverlay(axisData) {
    if (!window.wwDesktop) {
      AppShell.alertDialog('透明悬浮窗只在桌面程序中可用\n\n请用 npm start 启动，或运行打包后的 exe。');
      return false;
    }
    try {
      const axis = buildOverlayAxis(axisData);
      if (!axis) return false;
      await window.wwDesktop.showOverlay(axis);
      if (!fullscreenTipShown) {
        fullscreenTipShown = true;
        setTimeout(() => ctx.toast('提示：游戏使用独占全屏可能遮挡悬浮窗，建议改为窗口化 / 无边框全屏'), 400);
      }
      return true;
    } catch (err) {
      AppShell.alertDialog('悬浮窗打开失败: ' + err.message);
      return false;
    }
  }

  /* ---------- 按钮 / 状态 ---------- */

  function syncOverlayButton() {
    const els = ctx.els;
    if (!els.btnOverlay) return;
    const show = AppEditorLayout.isStudio() ? '悬浮跟练' : '显示悬浮窗';
    els.btnOverlay.innerHTML = `<span class="ui-ico" data-ui="overlay"></span>${overlayVisible ? '隐藏悬浮窗' : show}`;
    els.btnOverlay.title = overlayVisible
      ? '隐藏桌面透明悬浮窗（回到游戏可继续操作）'
      : '把当前轴（启动轴 + 循环轴）显示到桌面透明悬浮窗';
    ctx.updateStatusBar();
  }

  function syncOverlayLockButton() {
    const els = ctx.els;
    if (!els.settingsLock) return;
    els.settingsLock.innerHTML = `<span class="ui-ico" data-ui="${overlayEditing ? 'lock' : 'unlock'}"></span>${overlayEditing ? '锁定悬浮窗' : '解锁悬浮窗'}`;
    els.settingsLock.title = overlayEditing
      ? '锁定后鼠标穿透悬浮窗'
      : '解锁后可拖动悬浮窗、调节透明度';
  }

  async function refreshOverlayStatus() {
    if (!window.wwDesktop || typeof window.wwDesktop.getOverlayStatus !== 'function') return;
    try {
      const status = await window.wwDesktop.getOverlayStatus();
      overlayVisible = !!(status && status.visible);
      overlayEditing = !!(status && status.editing);
      syncOverlayButton();
      syncOverlayLockButton();
    } catch (err) { /* 浏览器模式 / 主进程未响应时忽略 */ }
  }

  async function openCurrentAxis(fromTray = false) {
    if (Timeline.getAllSteps().length === 0) {
      if (fromTray) await window.wwDesktop.restoreWindow();
      AppShell.alertDialog('当前轴是空的\n\n请先排几步再打开悬浮窗；\n如果只想调整位置/透明度，请点「悬浮设置」。');
      return;
    }
    overlayVisible = await pushAxisToOverlay(null);
    if (overlayVisible) maybeFullscreenHint();
    else if (fromTray) await window.wwDesktop.restoreWindow();
    syncOverlayButton();
  }

  async function toggleOverlayFromMain() {
    if (!window.wwDesktop) {
      AppShell.alertDialog('透明悬浮窗只在桌面程序中可用\n\n请用 npm start 启动，或运行打包后的 exe。');
      return;
    }

    try {
      if (overlayVisible) {
        await window.wwDesktop.hideOverlay();
        overlayVisible = false;
        syncOverlayButton();
      } else {
        await openCurrentAxis();
      }
    } catch (err) {
      AppShell.alertDialog('悬浮窗操作失败: ' + err.message);
    }
  }

  async function editOverlayFromMain() {
    if (!window.wwDesktop) {
      AppShell.alertDialog('悬浮窗设置只在桌面程序中可用\n\n请用 npm start 启动，或运行打包后的 exe。');
      return;
    }
    try {
      const axis = buildOverlayAxis(null);
      if (!axis) return;
      await window.wwDesktop.showOverlay(axis);
      overlayVisible = true;
      syncOverlayButton();
      await window.wwDesktop.editOverlay();
    } catch (err) {
      AppShell.alertDialog('悬浮窗设置打开失败: ' + err.message);
    }
  }

  // 首次显示悬浮窗时提示一次；之后只在点状态栏「⚠ 全屏提示」时出现
  async function maybeFullscreenHint() {
    if (!window.wwDesktop || typeof window.wwDesktop.getOverlaySettings !== 'function') return;
    try {
      const settings = await window.wwDesktop.getOverlaySettings();
      if (settings && settings.fullscreenHint) return;
      setTimeout(() => {
        AppShell.showFullscreenTip(8000);
        if (typeof window.wwDesktop.saveOverlaySettings === 'function') {
          window.wwDesktop.saveOverlaySettings({ fullscreenHint: true }).catch(() => {});
        }
      }, 800);
    } catch (err) {
      /* 提示失败不影响悬浮窗使用 */
    }
  }

  /* ---------- 播放模式：识别键鼠 / 安全计时 ---------- */

  function renderPlayMode(status) {
    const box = ctx.els.playModeToggle;
    if (!box) return;

    const desktop = !!(window.wwDesktop && typeof window.wwDesktop.setInputFollow === 'function');
    const available = !desktop ? true : !!(status && status.available);
    const inputOn = desktop && !!status && !!status.requested && available;

    box.querySelectorAll('[data-play-mode]').forEach(btn => {
      const isInput = btn.dataset.playMode === 'input';
      const pad = isInput && status?.gamepad && status.gamepad.source !== 'keyboard';
      const label = isInput && btn.querySelector('.pm-text');
      if (label) label.textContent = pad ? (status.gamepad.source === 'gamepad' ? '识别手柄' : '识别输入') : '识别键鼠';
      btn.classList.toggle('on', isInput ? inputOn : !inputOn);
      btn.disabled = !desktop || (isInput && !available);
      if (!desktop) {
        btn.title = '播放模式只在桌面程序中可切换';
      } else if (isInput && !available) {
        btn.title = '原生监听不可用（' + ((status && status.error) || '未安装 uiohook-napi') + '），只能计时';
      } else {
        btn.title = isInput
          ? (pad ? '只读识别输入，按游戏操作推进' : '只读识别键鼠，按游戏操作推进')
          : '不注册全局钩子，按步骤时长自动推进';
      }
    });
  }

  async function refreshPlayMode() {
    if (!window.wwDesktop || typeof window.wwDesktop.getInputFollow !== 'function') {
      inputFollowState = null;
      renderPlayMode(null);
      return;
    }
    try {
      inputFollowState = await window.wwDesktop.getInputFollow();
      renderPlayMode(inputFollowState);
    } catch (err) {
      renderPlayMode(inputFollowState);
    }
  }

  async function setPlayMode(enabled) {
    if (!window.wwDesktop || typeof window.wwDesktop.setInputFollow !== 'function') {
      ctx.toast('播放模式只在桌面程序中可切换');
      return;
    }
    try {
      inputFollowState = await window.wwDesktop.setInputFollow(!!enabled);
      renderPlayMode(inputFollowState);
      if (typeof AppSettings.renderInputFollowStatus === 'function') {
        AppSettings.renderInputFollowStatus(inputFollowState);
      }
      if (enabled && inputFollowState && !inputFollowState.available) {
        ctx.toast('原生监听不可用，已退回安全计时模式');
      } else {
        ctx.toast(enabled ? '已切换到输入跟随模式（只读，不拦截按键）' : '已切换到安全计时模式');
      }
    } catch (err) {
      ctx.toast('切换失败: ' + err.message);
    }
  }

  /* ---------- 顶栏输入设备快捷切换 ---------- */

  function initPadSource() {
    const wrap = document.getElementById('pad-source');
    const select = document.getElementById('pad-source-select');
    if (!wrap || !select) return;
    const api = window.wwDesktop && window.wwDesktop.gamepad;
    if (!api || typeof api.getDisplayState !== 'function' || typeof api.save !== 'function') {
      wrap.hidden = true;
      return;
    }
    let current = select.value || 'keyboard';

    // 只读显示状态。getState 会扫描设备并再次推送状态。
    async function refresh(snapshot) {
      try {
        const state = snapshot?.settings ? snapshot : await api.getDisplayState();
        if (!state || state.browser || state.available === false) {
          wrap.hidden = true;
          return;
        }
        wrap.hidden = false;
        const source = state.settings && state.settings.source;
        if (['keyboard', 'gamepad', 'auto', 'mixed'].includes(source)) {
          current = source;
          if (select.value !== source) select.value = source;
        }
      } catch (err) {
        wrap.hidden = true;
      }
    }

    select.addEventListener('change', async () => {
      const next = select.value;
      select.disabled = true;
      try {
        const saved = await api.save({ source: next });
        await refresh(saved);
        await refreshPlayMode();
        ctx.toast(next === 'keyboard' ? '输入设备已切换为键盘与鼠标' : next === 'gamepad' ? '输入设备已切换为手柄' : next === 'auto' ? '输入设备已切换为自动识别' : '输入设备已切换为键鼠与手柄混合');
      } catch (err) {
        select.value = current;
        ctx.toast('切换输入设备失败: ' + err.message);
      } finally {
        select.disabled = false;
      }
    });

    refresh();
    if (typeof api.subscribe === 'function') {
      try { api.subscribe(state => { if (state?.settings) refresh(state); }); } catch (err) { /* 订阅失败不影响切换 */ }
    }
    window.addEventListener('focus', refresh);
  }

  /* ---------- 事件绑定 ---------- */

  function bindEvents() {
    const els = ctx.els;

    initPadSource();

    if (window.wwDesktop?.onTrayOpenOverlay) {
      window.wwDesktop.onTrayOpenOverlay(() => openCurrentAxis(true));
    }

    if (els.btnOverlay) els.btnOverlay.addEventListener('click', toggleOverlayFromMain);
    if (els.btnOverlayEdit) els.btnOverlayEdit.addEventListener('click', editOverlayFromMain);
    window.addEventListener('focus', refreshOverlayStatus);

    if (els.playModeToggle) {
      els.playModeToggle.addEventListener('click', (e) => {
        const btn = e.target.closest('[data-play-mode]');
        if (!btn || btn.disabled) return;
        setPlayMode(btn.dataset.playMode === 'input');
      });
    }

    // 主进程推送的悬浮窗显示 / 编辑状态
    if (window.wwDesktop && typeof window.wwDesktop.onOverlayStatus === 'function') {
      window.wwDesktop.onOverlayStatus(status => {
        overlayVisible = !!(status && status.visible);
        overlayEditing = !!(status && status.editing);
        syncOverlayButton();
        syncOverlayLockButton();
      });
    }

    // 悬浮窗内切换轴文件后，主窗口同步展示同一根轴
    if (window.wwDesktop && typeof window.wwDesktop.onAxisSwitched === 'function') {
      window.wwDesktop.onAxisSwitched(payload => {
        const axis = payload && payload.axis ? payload.axis : payload;
        if (!axis || typeof ctx.applyAxis !== 'function') return;
        ctx.applyAxis(axis);
        if (ctx.toast && payload && payload.fileName) {
          ctx.toast('主窗口已切换到 ' + payload.fileName);
        }
      });
    }
  }

  return {
    init,
    getOverlayVisible,
    setOverlayVisible,
    getOverlayEditing,
    setOverlayEditing,
    pushAxisUpdate,
    pushAxisToOverlay,
    syncOverlayButton,
    syncOverlayLockButton,
    refreshOverlayStatus,
    toggleOverlayFromMain,
    editOverlayFromMain,
    refreshPlayMode,
    bindEvents
  };
})();
