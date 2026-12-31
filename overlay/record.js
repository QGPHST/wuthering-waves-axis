/* global OverlayRecordPermission */
/* ============================================================
 * 鸣潮可视化排轴器 · 悬浮窗录制面板（准备 / 倒计时 / 正式录制）
 *
 * 主进程 record-ipc 推送 record:state 时按 phase 渲染:
 *   preparing  当前队伍 / 起始角色选择 / 输入设备 / 开始与取消 / 比例
 *   countdown  3-2-1 倒计时，仅可取消
 *   recording  当前角色 / 步数 / 用时 / 最近操作 / 停止与取消
 *
 * 准备阶段整窗可拖动、可缩放；正式录制锁定穿透，仅停止 / 取消
 * 按钮悬停时临时接管鼠标，离开后立即恢复穿透。
 * ============================================================ */

const OverlayRecord = (function () {
  'use strict';

  const { els, state, hasAPI, clamp } = OverlayCore;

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
  const INPUT_LABEL = {
    keyboard: '键鼠',
    gamepad: '手柄',
    auto: '自动识别',
    mixed: '键鼠 + 手柄'
  };

  let panel = null;
  let preparePanel = null;
  let snapshot = null;
  let timer = 0;
  let pendingStart = false;
  let prepareRequest = 0;
  let renderedPhase = 'idle';

  function byId(id) {
    return document.getElementById(id);
  }

  function tr(key, params) {
    if (typeof I18n !== 'undefined' && I18n && typeof I18n.t === 'function') {
      return I18n.t(key, params);
    }
    return key;
  }

  function setText(id, text) {
    const el = byId(id);
    if (el) el.textContent = text;
  }

  function setHidden(el, hidden) {
    if (!el) return;
    if (hidden) el.setAttribute('hidden', '');
    else el.removeAttribute('hidden');
  }

  const { recordingHint, renderNotice, renderButtons, probeRecording, authorizeRecording } =
    OverlayRecordPermission.create({ byId, tr, setHidden, hasAPI, getSnapshot: () => snapshot,
      getPendingStart: () => pendingStart, applyState, showPrepareError });

  function stopTimer() {
    if (!timer) return;
    clearInterval(timer);
    timer = 0;
  }

  function tick() {
    if (!snapshot) return;
    if (snapshot.phase === 'countdown') {
      let num = Number(snapshot.countdown) || 1;
      if (Number.isFinite(snapshot.countdownEndsAt) && snapshot.countdownEndsAt > 0) {
        num = Math.max(1, Math.ceil((snapshot.countdownEndsAt - Date.now()) / 1000));
      }
      setText('record-countdown-num', String(num));
      return;
    }
    if (snapshot.phase === 'recording' && snapshot.startedAt) {
      const sec = Math.max(0, (Date.now() - snapshot.startedAt) / 1000);
      setText('record-elapsed', sec.toFixed(1) + 's');
      setText('record-hint', recordingHint(snapshot));
    }
  }

  function startTimer() {
    stopTimer();
    const ms = snapshot && snapshot.phase === 'countdown' ? 100 : 200;
    timer = setInterval(tick, ms);
    tick();
  }

  function setInteractive(value) {
    if (!hasAPI || !window.overlayAPI || typeof window.overlayAPI.setInteractive !== 'function') return;
    window.overlayAPI.setInteractive(!!value);
  }

  function updateScaleLabel() {
    const el = byId('record-scale-value');
    if (!el) return;
    const value = Number.isFinite(state.scale) ? state.scale : 1;
    el.textContent = Math.round(value * 100) + '%';
  }

  function setRootPhase(phase) {
    if (!els.root) return;
    ['recording', 'preparing', 'counting', 'stopping'].forEach(name => {
      els.root.classList.toggle(name, name === phase);
    });
    renderedPhase = phase;
  }

  function setPhaseChip(text, dataPhase) {
    const chip = byId('phase-chip');
    if (!chip) return;
    chip.textContent = text;
    chip.dataset.phase = dataPhase || 'idle';
  }

  function scaleCtl() {
    return byId('record-scale-ctl');
  }

  /* ---------- 准备面板 ---------- */

  function selectSlot(slot) {
    if (!hasAPI || pendingStart) return;
    if (!window.overlayAPI || typeof window.overlayAPI.recordSelectSlot !== 'function') return;
    const session = snapshot?.sessionId, request = ++prepareRequest;
    const current = () => request === prepareRequest && snapshot?.phase === 'preparing' && snapshot.sessionId === session;
    Promise.resolve(window.overlayAPI.recordSelectSlot(slot, session))
      .then(res => {
        if (!current()) return;
        if (res && res.ok && res.status?.sessionId === session) applyState(res.status);
        else if (res && res.error) showPrepareError(res.error);
      })
      .catch(err => { if (current()) showPrepareError(err && err.message ? err.message : '选择起始角色失败'); });
  }

  function showPrepareError(message) {
    setText('record-prep-hint', message || '无法开始录制');
    const hint = byId('record-prep-hint');
    if (hint) hint.classList.add('warn');
    if (snapshot) snapshot.error = message || snapshot.error || '';
  }

  function buildTeamCard(index, char, active) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'record-team-card' + (char ? '' : ' empty') + (active === index + 1 ? ' active' : '');
    btn.dataset.slot = String(index + 1);
    btn.disabled = !char || pendingStart;

    const num = document.createElement('span');
    num.className = 'record-team-slotnum';
    num.textContent = String(index + 1);
    btn.appendChild(num);

    if (!char) {
      const empty = document.createElement('span');
      empty.className = 'record-team-name';
      empty.textContent = tr('空号位');
      btn.appendChild(empty);
      return btn;
    }
    btn.style.setProperty('--slot-color', OverlayCore.elementColor(char.element));
    const img = document.createElement('img');
    img.className = 'record-team-avatar';
    img.alt = '';
    img.src = OverlayCore.assetUrl(OverlayCore.avatarPath(char.id)) || '';
    img.addEventListener('error', () => { img.style.visibility = 'hidden'; });
    btn.appendChild(img);
    const name = document.createElement('span');
    name.className = 'record-team-name';
    name.textContent = tr(char.name);
    btn.appendChild(name);
    btn.addEventListener('click', () => selectSlot(index + 1));
    return btn;
  }

  function renderPrepareTeam(next) {
    const box = byId('record-prep-team');
    if (!box) return;
    const team = Array.isArray(next.team) ? next.team : [];
    const active = Number(next.startSlot) || 0;
    box.innerHTML = '';
    for (let i = 0; i < 3; i += 1) {
      const char = team[i] && typeof OverlayCore.safeChar === 'function'
        ? OverlayCore.safeChar(team[i]) : null;
      box.appendChild(buildTeamCard(i, char, active));
    }
    const waitBtn = byId('record-prep-wait');
    if (waitBtn) {
      waitBtn.classList.toggle('active', active === 0);
      waitBtn.disabled = pendingStart;
    }
    const roleEl = byId('record-prep-role');
    if (roleEl) {
      if (!active) {
        roleEl.textContent = tr('等待首次切人');
      } else {
        const char = team[active - 1] && OverlayCore.safeChar(team[active - 1]);
        roleEl.textContent = tr('{n} 号位', { n: active }) + (char ? ' · ' + tr(char.name) : '');
      }
    }
    const warn = byId('record-prep-warn');
    setHidden(warn, !(active === 0));
  }

  function renderPrepare(next) {
    setRootPhase('preparing');
    setHidden(preparePanel, false);
    setHidden(panel, true);
    setHidden(scaleCtl(), false);
    updateScaleLabel();
    setText('record-prep-title', tr('录制准备'));
    setPhaseChip(tr('录制准备'), 'idle');

    renderPrepareTeam(next);

    renderNotice(next);
    const source = INPUT_LABEL[next.inputSource] ? next.inputSource : 'keyboard';
    const device = tr(INPUT_LABEL[source]) + (next.gameInput ? tr(' · 鸣潮兼容') : '');
    setText('record-prep-device', tr('输入设备：{device}', { device }));

    renderButtons(next);
    const cancelBtn = byId('record-prep-cancel');
    if (cancelBtn) {
      cancelBtn.disabled = false;
      cancelBtn.textContent = tr('取消');
    }
    stopTimer();
  }

  /* ---------- 倒计时 / 正式录制 ---------- */

  function renderChar(next) {
    const slotEl = byId('record-slot');
    const nameEl = byId('record-name');
    const avatar = byId('record-avatar');
    if (slotEl) slotEl.textContent = next.slot ? String(next.slot) : '—';

    const char = next.charId ? OverlayCore.safeChar(next.charId) : null;
    if (nameEl) {
      nameEl.textContent = char ? tr(char.name) : tr('等待选择起始角色');
    }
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
      return `切${idx > 0 ? idx : ''} ${char ? tr(char.name) : ''}`.trim();
    }
    const char = OverlayCore.safeChar(step.charId);
    const action = tr(ACTION_LABEL[step.action] || step.action || '');
    return `${action} ${char ? tr(char.name) : ''}`.trim();
  }

  function renderSteps(next) {
    const box = byId('record-steps');
    if (!box) return;
    box.innerHTML = '';
    const list = Array.isArray(next.recent) ? next.recent.slice(-6) : [];
    if (!list.length) {
      const empty = document.createElement('span');
      empty.className = 'record-empty';
      empty.textContent = tr('还没有记录到操作');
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

  function renderCountdown(next) {
    setRootPhase('counting');
    setHidden(preparePanel, true);
    setHidden(panel, false);
    setHidden(scaleCtl(), true);
    setPhaseChip(tr('即将开始'), 'idle');

    setText('record-title', tr('即将开始'));
    setText('record-hint', tr('倒计时结束后开始录制'));
    setText('record-count', '');
    setText('record-elapsed', '');
    setHidden(byId('record-main'), true);
    setHidden(byId('record-countdown'), false);
    setText('record-countdown-text', tr('秒后开始录制'));
    const stopBtn = byId('record-stop');
    const cancelBtn = byId('record-cancel');
    setHidden(stopBtn, true);
    setHidden(cancelBtn, false);
    if (cancelBtn) {
      cancelBtn.disabled = false;
      cancelBtn.textContent = tr('取消');
    }
    startTimer();
  }

  function renderStopping(next) {
    setRootPhase('stopping');
    setHidden(preparePanel, true);
    setHidden(panel, false);
    setHidden(scaleCtl(), true);
    setPhaseChip(tr('正在生成轴…'), 'idle');
    setText('record-title', tr('正在生成轴…'));
    setText('record-hint', next.hint || '');
    setText('record-count', tr('{n} 步', { n: next.count || 0 }));
    setHidden(byId('record-main'), false);
    setHidden(byId('record-countdown'), true);
    renderChar(next);
    renderSteps(next);
    const stopBtn = byId('record-stop');
    const cancelBtn = byId('record-cancel');
    if (stopBtn) { stopBtn.disabled = true; stopBtn.textContent = tr('停止并生成轴'); }
    if (cancelBtn) cancelBtn.disabled = true;
    stopTimer();
  }

  function renderRecording(next) {
    setRootPhase('recording');
    setHidden(preparePanel, true);
    setHidden(panel, false);
    setHidden(scaleCtl(), true);
    setPhaseChip(tr('记录中'), 'idle');

    setText('record-title', tr(next.recording ? '记录中' : '记录结束'));
    setText('record-hint', next.recording ? recordingHint(next) : '');
    setText('record-count', tr('{n} 步', { n: next.count || 0 }));
    setHidden(byId('record-main'), false);
    setHidden(byId('record-countdown'), true);
    renderChar(next);
    renderSteps(next);

    const elapsed = byId('record-elapsed');
    if (elapsed) {
      elapsed.textContent = next.recording && next.startedAt
        ? Math.max(0, (Date.now() - next.startedAt) / 1000).toFixed(1) + 's'
        : (next.elapsedMs ? (next.elapsedMs / 1000).toFixed(1) + 's' : '0.0s');
    }

    const stopBtn = byId('record-stop');
    const cancelBtn = byId('record-cancel');
    if (stopBtn) {
      stopBtn.disabled = !next.recording;
      stopBtn.textContent = tr('停止并生成轴');
      setHidden(stopBtn, false);
    }
    if (cancelBtn) {
      cancelBtn.disabled = false;
      cancelBtn.textContent = tr('取消');
      setHidden(cancelBtn, false);
    }
    startTimer();
  }

  /* ---------- 对外入口 ---------- */

  function normalizePhase(next) {
    if (!next || typeof next !== 'object') return 'idle';
    if (['idle', 'preparing', 'countdown', 'recording', 'stopping'].includes(next.phase)) {
      return next.phase;
    }
    if (next.recording === true) return 'recording';
    if (next.preparing === true) return 'preparing';
    if (next.counting === true) return 'countdown';
    return 'idle';
  }

  function hide() {
    snapshot = null;
    prepareRequest++;
    pendingStart = false;
    stopTimer();
    const wasActive = renderedPhase !== 'idle';
    setHidden(panel, true);
    setHidden(preparePanel, true);
    setHidden(scaleCtl(), true);
    if (els.root) {
      ['recording', 'preparing', 'counting', 'stopping'].forEach(name => els.root.classList.remove(name));
    }
    renderedPhase = 'idle';
    if (wasActive) setInteractive(false);
    if (wasActive && typeof OverlayPlay !== 'undefined' && OverlayPlay) {
      if (typeof OverlayPlay.updateChrome === 'function') OverlayPlay.updateChrome();
      if (typeof OverlayPlay.updateStatusPill === 'function') OverlayPlay.updateStatusPill();
    }
  }

  function applyState(next) {
    const phase = normalizePhase(next);
    if (phase === 'idle') {
      hide();
      return;
    }
    if (phase !== 'preparing' || snapshot?.sessionId !== next?.sessionId) { pendingStart = false; prepareRequest++; }
    snapshot = Object.assign({}, next, { phase });
    if (phase === 'preparing') renderPrepare(snapshot);
    else if (phase === 'countdown') renderCountdown(snapshot);
    else if (phase === 'stopping') renderStopping(snapshot);
    else renderRecording(snapshot);
  }

  function startRecording() {
    if (!hasAPI || pendingStart || !snapshot || snapshot.phase !== 'preparing') return;
    if (!window.overlayAPI || typeof window.overlayAPI.recordStart !== 'function') return;
    pendingStart = true;
    const startBtn = byId('record-prep-start');
    if (startBtn) startBtn.disabled = true;
    const waitBtn = byId('record-prep-wait');
    if (waitBtn) waitBtn.disabled = true;
    const session = snapshot.sessionId, request = ++prepareRequest;
    const current = () => request === prepareRequest && snapshot?.sessionId === session && snapshot.phase === 'preparing';
    Promise.resolve(window.overlayAPI.recordStart(session))
      .then(res => {
        if (!current()) return;
        if (res?.status?.sessionId === session && res.status.phase && res.status.phase !== 'preparing') {
          pendingStart = false;
          applyState(res.status);
          return;
        }
        pendingStart = false;
        if (res && res.ok === false) {
          if (res.status?.sessionId === session && res.status.phase === 'preparing') applyState(res.status);
          else { renderPrepare(snapshot); showPrepareError(res.error || '无法开始录制'); }
        }
      })
      .catch(err => {
        if (!current()) return;
        pendingStart = false;
        renderPrepare(snapshot);
        showPrepareError(err && err.message ? err.message : '无法开始录制');
      });
  }

  function cancelRecording() {
    if (!hasAPI || !window.overlayAPI || typeof window.overlayAPI.recordCancel !== 'function') return;
    prepareRequest++;
    pendingStart = false;
    setInteractive(false);
    Promise.resolve(window.overlayAPI.recordCancel(snapshot?.sessionId)).catch(() => {});
  }

  function stopRecording() {
    if (!hasAPI || !window.overlayAPI || typeof window.overlayAPI.recordStop !== 'function') return;
    const btn = byId('record-stop');
    if (btn) btn.disabled = true;
    setInteractive(false);
    Promise.resolve(window.overlayAPI.recordStop(snapshot?.sessionId)).catch(() => {});
  }

  function changeScale(delta) {
    if (!hasAPI || !window.overlayAPI || typeof window.overlayAPI.setScale !== 'function') return;
    const current = Number.isFinite(state.scale) ? state.scale : 1;
    const next = clamp(Math.round((current + delta) * 20) / 20, 0.5, 1.5);
    Promise.resolve(window.overlayAPI.setScale(next)).then(res => {
      if (res && Number.isFinite(res.scale)) {
        state.scale = res.scale;
        updateScaleLabel();
      }
    }).catch(() => {});
  }

  function bindHover(btn) {
    if (!btn) return;
    btn.addEventListener('mouseenter', () => {
      if (isActive() && !state.editing) setInteractive(true);
    });
    btn.addEventListener('mouseleave', () => {
      if (isActive() && !state.editing) setInteractive(false);
    });
  }

  function init() {
    panel = byId('record-panel');
    preparePanel = byId('record-prepare');
    if (!panel && !preparePanel) return;

    const stopBtn = byId('record-stop');
    if (stopBtn) {
      bindHover(stopBtn);
      stopBtn.addEventListener('click', stopRecording);
    }
    const cancelBtn = byId('record-cancel');
    if (cancelBtn) {
      bindHover(cancelBtn);
      cancelBtn.addEventListener('click', cancelRecording);
    }
    const prepStart = byId('record-prep-start');
    if (prepStart) prepStart.addEventListener('click', startRecording);
    byId('record-prep-probe')?.addEventListener('click', probeRecording);
    byId('record-prep-authorize')?.addEventListener('click', authorizeRecording);
    const prepCancel = byId('record-prep-cancel');
    if (prepCancel) prepCancel.addEventListener('click', cancelRecording);
    const waitBtn = byId('record-prep-wait');
    if (waitBtn) waitBtn.addEventListener('click', () => selectSlot(0));
    const scaleOut = byId('record-scale-out');
    if (scaleOut) scaleOut.addEventListener('click', () => changeScale(-0.05));
    const scaleIn = byId('record-scale-in');
    if (scaleIn) scaleIn.addEventListener('click', () => changeScale(0.05));

    // 正式录制锁定穿透时，仅按钮临时接管鼠标；离开面板 / 失焦立即恢复穿透
    if (panel) {
      panel.addEventListener('mouseleave', () => {
        if (isActive() && !state.editing) setInteractive(false);
      });
    }
    window.addEventListener('blur', () => {
      if (isActive()) setInteractive(false);
    });
    document.addEventListener('ww:language-changed', () => {
      if (snapshot) applyState(snapshot);
      updateScaleLabel();
    });
    if (hasAPI && typeof window.overlayAPI.onScale === 'function') {
      window.overlayAPI.onScale(value => {
        if (!Number.isFinite(value)) return;
        state.scale = clamp(value, 0.5, 1.5);
        updateScaleLabel();
      });
    }
  }

  function isActive() {
    return renderedPhase !== 'idle';
  }

  return { init, applyState, hide, isActive };
})();
