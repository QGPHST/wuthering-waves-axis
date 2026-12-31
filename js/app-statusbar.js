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
    startFpsMeter();
  }

  /* ---------- 顶栏实时帧率（仅在可见且页面未隐藏时运行 rAF） ---------- */

  let fpsRaf = 0;
  let fpsEl = null;
  let fpsVisible = false;
  let fpsObserver = null;
  let fpsDocBound = false;

  function fpsShouldRun() {
    return !!fpsEl && fpsVisible && !document.hidden;
  }

  function startFpsLoop() {
    if (fpsRaf || !fpsShouldRun() || typeof requestAnimationFrame !== 'function') return;
    let frames = 0;
    let last = performance.now();
    const tick = now => {
      fpsRaf = 0;
      if (!fpsShouldRun()) return;
      frames += 1;
      const elapsed = now - last;
      if (elapsed >= 500) {
        // 窗口切到后台后 rAF 会暂停, 恢复瞬间跳过异常低值
        if (elapsed <= 2000) fpsEl.textContent = Math.round(frames * 1000 / elapsed) + ' FPS';
        frames = 0;
        last = now;
      }
      fpsRaf = requestAnimationFrame(tick);
    };
    fpsRaf = requestAnimationFrame(tick);
  }

  function stopFpsLoop() {
    if (fpsRaf) cancelAnimationFrame(fpsRaf);
    fpsRaf = 0;
  }

  function syncFpsLoop() {
    if (fpsShouldRun()) startFpsLoop();
    else stopFpsLoop();
  }

  function startFpsMeter() {
    const el = document.getElementById('topbar-fps');
    if (!el || typeof requestAnimationFrame !== 'function' || fpsEl === el) return;
    fpsEl = el;
    if (typeof IntersectionObserver === 'function') {
      if (fpsObserver) fpsObserver.disconnect();
      fpsObserver = new IntersectionObserver(entries => {
        const last = entries[entries.length - 1];
        fpsVisible = !!(last && last.isIntersecting && last.intersectionRatio > 0);
        syncFpsLoop();
      });
      fpsObserver.observe(el);
    } else {
      fpsVisible = true;
    }
    if (!fpsDocBound) {
      fpsDocBound = true;
      document.addEventListener('visibilitychange', syncFpsLoop);
    }
    syncFpsLoop();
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
      // 时间轴渲染已按步骤版本缓存同一次模拟，状态栏直接复用，避免每次编辑重复 simulate
      const sim = typeof StepWarnings !== 'undefined' && typeof StepWarnings.analyzeCurrent === 'function'
        ? StepWarnings.analyzeCurrent(team)
        : Simulator.simulate(steps, team);
      total = (sim && sim.totalTime) || 0;
    } catch (err) {
      try { total = (Simulator.simulate(steps, team) || {}).totalTime || 0; } catch (err2) { /* 模拟失败不阻塞状态栏 */ }
    }

    els.statusAxis.textContent =
      `启动 ${startup} ×1 · 循环 ${loop} ↻ · ${total.toFixed(1)}s · ${team.length} 人`;
    if (els.statusOverlay) {
      els.statusOverlay.textContent = `悬浮窗：${ctx.getOverlayVisible() ? '开' : '关'}`;
    }
    if (els.statusBackend) {
      els.statusBackend.textContent = ctx.getBackendOnline() ? '后端：已连接' : '后端：本地模式';
    }

    updateHomeSummary(total);
  }

  // 主页概览: 当前轴名 / 队伍 / 双段步骤 / 总时长（复用状态栏的模拟结果, 避免同一状态重复模拟）
  function updateHomeSummary(simulatedTotal) {
    const els = ctx.els;
    if (!els.homeSummary) return;
    const team = ctx.getTeam();
    const names = team.map(id => (getChar(id) ? getChar(id).name : id)).filter(Boolean);
    const startup = Timeline.getStartupSteps().length;
    const loop = Timeline.getLoopSteps().length;
    let total = Number.isFinite(simulatedTotal) ? simulatedTotal : 0;
    if (!Number.isFinite(simulatedTotal)) {
      try {
        total = Simulator.simulate(Timeline.getAllSteps(), team).totalTime || 0;
      } catch (err) { /* 忽略 */ }
    }

    const safe = value => (typeof esc === 'function' ? esc(value) : String(value == null ? '' : value));
    const values = [
      (els.axisNameInput && els.axisNameInput.value) || '未命名轴',
      names.length ? names.join(' · ') : '（未选择）',
      `启动 ${startup} 步 ×1 · 循环 ${loop} 步 ↻`,
      `${total.toFixed(1)}s`
    ];
    const slots = els.homeSummary.querySelectorAll('.home-stat .hs-value');
    if (els.homeSummary.dataset.ready === '1' && slots.length === values.length) {
      // 编辑/撤销时只改文本，不再反复替换整块主页概览 DOM
      values.forEach((value, i) => {
        const text = String(value);
        if (slots[i].textContent !== text) slots[i].textContent = text;
      });
      return;
    }
    els.homeSummary.dataset.ready = '1';
    els.homeSummary.innerHTML = `
      <div class="home-stat">
        <span class="hs-label">轴名</span>
        <span class="hs-value">${safe(values[0])}</span>
      </div>
      <div class="home-stat">
        <span class="hs-label">队伍</span>
        <span class="hs-value">${safe(values[1])}</span>
      </div>
      <div class="home-stat">
        <span class="hs-label">步骤</span>
        <span class="hs-value">${safe(values[2])}</span>
      </div>
      <div class="home-stat is-time">
        <span class="hs-label">总时长</span>
        <span class="hs-value">${safe(values[3])}</span>
      </div>`;
  }

  // 写入由主应用统一调度；这里只负责展示真实结果
  function markSaving() {
    const els = ctx.els;
    if (!els.statusSave) return;
    els.statusSave.classList.remove('is-error');
    els.statusSave.classList.add('is-saving');
    els.statusSave.title = '';
    els.statusSave.innerHTML = '<span class="ui-ico" data-ui="save"></span>草稿保存中…';
  }

  function markSaved() {
    const els = ctx.els;
    if (!els.statusSave) return;
    els.statusSave.classList.remove('is-error', 'is-saving');
    els.statusSave.title = '工作区草稿及当前队伍存档（如适用），不代表已导出轴文件';
    const now = new Date();
    const hh = String(now.getHours()).padStart(2, '0');
    const mm = String(now.getMinutes()).padStart(2, '0');
    els.statusSave.innerHTML = `<span class="ui-ico" data-ui="save"></span>草稿已保存 ${hh}:${mm}`;
  }

  function markSaveFailed(detail) {
    const els = ctx.els;
    if (!els.statusSave) return;
    els.statusSave.classList.remove('is-saving');
    els.statusSave.classList.add('is-error');
    els.statusSave.title = detail
      ? String(detail)
      : '保存失败：本地存储空间可能不足，请清理浏览器数据后重试';
    els.statusSave.innerHTML = '<span class="ui-ico" data-ui="save"></span>草稿保存失败';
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
