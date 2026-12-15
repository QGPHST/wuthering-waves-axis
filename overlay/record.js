/* ============================================================
 * 鸣潮可视化排轴器 · 悬浮窗录制面板
 *
 * 主进程 record-ipc 推送 record:state 时显示:
 *   当前角色 / 已记录步数 / 用时 / 最近几步 / 停止 / 取消
 *
 * 录制期间悬浮窗处于锁定态（鼠标穿透），面板悬停时才接管点击，
 * 避免在游戏里误拖动悬浮窗。
 * ============================================================ */

const OverlayRecord = (function () {
  'use strict';

  const { els, hasAPI } = OverlayCore;

  const ACTION_LABEL = {
    normal: '普攻',
    heavy: '重击',
    resonance: 'E',
    echo: 'Q',
    ultimate: 'R',
    assist: '协奏',
    dodge: '闪避',
    jump: '跳跃'
  };

  let panel = null;
  let snapshot = null;
  let timer = 0;

  function byId(id) {
    return document.getElementById(id);
  }

  function setText(id, text) {
    const el = byId(id);
    if (el) el.textContent = text;
  }

  function stopTimer() {
    if (!timer) return;
    clearInterval(timer);
    timer = 0;
  }

  function tick() {
    if (!snapshot || !snapshot.recording || !snapshot.startedAt) return;
    const sec = Math.max(0, (Date.now() - snapshot.startedAt) / 1000);
    setText('record-elapsed', sec.toFixed(1) + 's');
  }

  function startTimer() {
    stopTimer();
    timer = setInterval(tick, 200);
  }

  function renderChar(next) {
    const slotEl = byId('record-slot');
    const nameEl = byId('record-name');
    const avatar = byId('record-avatar');
    if (slotEl) slotEl.textContent = next.slot ? String(next.slot) : '—';

    const char = next.charId ? OverlayCore.safeChar(next.charId) : null;
    if (nameEl) nameEl.textContent = char ? char.name : '等待选择起始角色';

    if (!avatar) return;
    const url = char ? OverlayCore.assetUrl(OverlayCore.avatarPath(char.id)) : null;
    if (!url) {
      avatar.hidden = true;
      avatar.removeAttribute('src');
      return;
    }
    avatar.hidden = false;
    avatar.src = url;
  }

  function stepLabel(step, team) {
    if (!step) return '';
    if (step.type === 'switch') {
      const idx = Array.isArray(team) ? team.indexOf(step.to) + 1 : 0;
      const char = OverlayCore.safeChar(step.to);
      return `切${idx > 0 ? idx : ''} ${char ? char.name : ''}`.trim();
    }
    const char = OverlayCore.safeChar(step.charId);
    const action = ACTION_LABEL[step.action] || step.action || '';
    return `${action} ${char ? char.name : ''}`.trim();
  }

  function renderSteps(next) {
    const box = byId('record-steps');
    if (!box) return;
    box.innerHTML = '';
    const list = Array.isArray(next.recent) ? next.recent.slice(-6) : [];
    if (!list.length) {
      const empty = document.createElement('span');
      empty.className = 'record-empty';
      empty.textContent = '还没有记录到操作';
      box.appendChild(empty);
      return;
    }
    list.forEach((step, index) => {
      const chip = document.createElement('span');
      chip.className = 'record-chip' + (step.type === 'switch' ? ' sw' : '');
      chip.textContent = stepLabel(step, next.team);
      if (index === list.length - 1) chip.classList.add('latest');
      box.appendChild(chip);
    });
  }

  function render(next) {
    setText('record-title', next.recording ? '记录中' : '记录结束');
    setText('record-hint', next.hint || (next.recording ? '按游戏操作，1 / 2 / 3 切人 · F9 停止' : ''));
    setText('record-count', next.count + ' 步');
    renderChar(next);
    renderSteps(next);

    const elapsed = byId('record-elapsed');
    if (elapsed) {
      elapsed.textContent = next.recording && next.startedAt
        ? Math.max(0, (Date.now() - next.startedAt) / 1000).toFixed(1) + 's'
        : (next.elapsedMs ? (next.elapsedMs / 1000).toFixed(1) + 's' : '0.0s');
    }

    const stopBtn = byId('record-stop');
    if (stopBtn) stopBtn.disabled = !next.recording;
  }

  function show(next) {
    if (!panel) return;
    if (typeof OverlayEditBar !== 'undefined' && OverlayEditBar.cancelLockReveal) {
      OverlayEditBar.cancelLockReveal();
    }
    panel.hidden = false;
    if (els.root) els.root.classList.add('recording');
    render(next);
    startTimer();
  }

  function hide() {
    snapshot = null;
    stopTimer();
    if (panel) panel.hidden = true;
    if (els.root) els.root.classList.remove('recording');
  }

  function applyState(next) {
    if (!next || !next.recording) {
      hide();
      return;
    }
    snapshot = next;
    show(next);
  }

  function init() {
    panel = byId('record-panel');
    if (!panel) return;

    const stopBtn = byId('record-stop');
    if (stopBtn) {
      stopBtn.addEventListener('click', () => {
        if (hasAPI && typeof window.overlayAPI.recordStop === 'function') {
          window.overlayAPI.recordStop();
        }
      });
    }

    const cancelBtn = byId('record-cancel');
    if (cancelBtn) {
      cancelBtn.addEventListener('click', () => {
        if (hasAPI && typeof window.overlayAPI.recordCancel === 'function') {
          window.overlayAPI.recordCancel();
        }
      });
    }

    // 锁定态下悬浮窗鼠标穿透：悬停录制面板时临时接管点击
    if (hasAPI && typeof window.overlayAPI.setInteractive === 'function') {
      panel.addEventListener('mouseenter', () => window.overlayAPI.setInteractive(true));
      panel.addEventListener('mouseleave', () => window.overlayAPI.setInteractive(false));
    }
  }

  return { init, applyState, hide };
})();
