/* ============================================================
 * 鸣潮可视化排轴器 · 状态栏 / 主页概览
 *
 * 从 js/app-shell.js 拆出（1.1.1 结构收尾）:
 *   底部状态栏（步骤 / 时长 / 悬浮窗 / 后端）
 *   主页概览摘要
 *   保存中 → 已保存时间
 * ============================================================ */

const AppStatusBar = (function () {
  'use strict';

  let ctx = null;

  function init(bridge) {
    ctx = bridge;
  }

  function updateStatusBar() {
    const els = ctx.els;
    if (!els.statusAxis) return;
    const team = ctx.getTeam();
    const steps = Timeline.getAllSteps();
    const startup = Timeline.getStartupSteps().length;
    const loop = Timeline.getLoopSteps().length;
    let total = 0;
    try {
      const sim = Simulator.simulate(steps, team);
      total = (sim && sim.totalTime) || 0;
    } catch (err) { /* 模拟失败不阻塞状态栏 */ }

    els.statusAxis.textContent =
      `启动 ${startup} ×1 · 循环 ${loop} ↻ · ${total.toFixed(1)}s · ${team.length} 人`;
    if (els.statusOverlay) {
      els.statusOverlay.textContent = `悬浮窗：${ctx.getOverlayVisible() ? '开' : '关'}`;
    }
    if (els.statusBackend) {
      els.statusBackend.textContent = ctx.getBackendOnline() ? '后端：已连接' : '后端：本地模式';
    }

    updateHomeSummary();
  }

  // 主页概览: 当前轴名 / 队伍 / 双段步骤 / 总时长
  function updateHomeSummary() {
    const els = ctx.els;
    if (!els.homeSummary) return;
    const team = ctx.getTeam();
    const names = team.map(id => (getChar(id) ? getChar(id).name : id)).filter(Boolean);
    const startup = Timeline.getStartupSteps().length;
    const loop = Timeline.getLoopSteps().length;
    let total = 0;
    try {
      total = Simulator.simulate(Timeline.getAllSteps(), team).totalTime || 0;
    } catch (err) { /* 忽略 */ }

    const safe = value => (typeof esc === 'function' ? esc(value) : String(value == null ? '' : value));
    els.homeSummary.innerHTML = `
      <div class="home-stat">
        <span class="hs-label">轴名</span>
        <span class="hs-value">${safe((els.axisNameInput && els.axisNameInput.value) || '未命名轴')}</span>
      </div>
      <div class="home-stat">
        <span class="hs-label">队伍</span>
        <span class="hs-value">${safe(names.length ? names.join(' · ') : '（未选择）')}</span>
      </div>
      <div class="home-stat">
        <span class="hs-label">步骤</span>
        <span class="hs-value">启动 ${startup} 步 ×1 · 循环 ${loop} 步 ↻</span>
      </div>
      <div class="home-stat is-time">
        <span class="hs-label">总时长</span>
        <span class="hs-value">${total.toFixed(1)}s</span>
      </div>`;
  }

  // 写入由主应用统一调度；这里只负责展示真实结果
  function markSaving() {
    const els = ctx.els;
    if (!els.statusSave) return;
    els.statusSave.classList.remove('is-error');
    els.statusSave.classList.add('is-saving');
    els.statusSave.title = '';
    els.statusSave.innerHTML = '<span class="ui-ico" data-ui="save"></span>保存中…';
  }

  function markSaved() {
    const els = ctx.els;
    if (!els.statusSave) return;
    els.statusSave.classList.remove('is-error', 'is-saving');
    els.statusSave.title = '';
    const now = new Date();
    const hh = String(now.getHours()).padStart(2, '0');
    const mm = String(now.getMinutes()).padStart(2, '0');
    els.statusSave.innerHTML = `<span class="ui-ico" data-ui="save"></span>已保存 ${hh}:${mm}`;
  }

  function markSaveFailed(detail) {
    const els = ctx.els;
    if (!els.statusSave) return;
    els.statusSave.classList.remove('is-saving');
    els.statusSave.classList.add('is-error');
    els.statusSave.title = detail
      ? String(detail)
      : '保存失败：本地存储空间可能不足，请清理浏览器数据后重试';
    els.statusSave.innerHTML = '<span class="ui-ico" data-ui="save"></span>保存失败';
  }

  // 后端连接状态（主窗口顶栏 + 状态栏）
  function updateBackendStatus(online) {
    const els = ctx.els;
    if (els.backendStatus) {
      els.backendStatus.classList.toggle('online', !!online);
      els.backendStatus.classList.toggle('offline', !online);
      els.backendStatus.textContent = online ? '● 后端已连接' : '● 本地模式';
      els.backendStatus.title = online
        ? '后端在线: 轴库保存到服务端'
        : '后端离线: 使用浏览器 localStorage';
    }
    if (els.statusBackend) {
      els.statusBackend.textContent = online ? '后端：已连接' : '后端：本地模式';
    }
  }

  return {
    init,
    updateStatusBar,
    updateHomeSummary,
    markSaving,
    markSaved,
    markSaveFailed,
    updateBackendStatus
  };
})();
