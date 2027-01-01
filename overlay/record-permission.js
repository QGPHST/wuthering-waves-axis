/* global window */
const OverlayRecordPermission = (function () {
  'use strict';

  function create({ byId, tr, setHidden, hasAPI, getSnapshot, getPendingStart, applyState,
    showPrepareError }) {
    function recordingHint(state) {
      const elapsed = Date.now() - (state.focusedAt || state.startedAt);
      if (state.capture?.state === 'disconnected') return tr('录制辅助程序已断开，请点击停止或取消');
      if (state.gameInputFailed || state.capture?.state === 'backendError') return tr('读取中断，请点击停止或取消');
      if (state.capture?.state === 'starting') return tr('正在启动录制输入');
      if (state.capture?.state === 'noEvents') return tr('鸣潮前台 · 尚未收到绑定键鼠操作');
      if (state.gameInput && !state.gameFocused) return tr('等待鸣潮前台 · 请切回游戏');
      const method = tr(state.gameMethod === 'raw' ? '原始输入' : '状态轮询');
      const bound = state.diagnostics?.boundDown || 0;
      if (state.hint) return state.hint;
      if (state.inputSource === 'gamepad') return tr('仅记录手柄 · F9 停止');
      if (elapsed >= 5000 && state.slot && !state.count) {
        if (state.gameInput) return method + ' · ' + (bound
          ? tr('收到输入但无步骤，请检查键位')
          : tr('鸣潮前台 · 尚未收到绑定键鼠操作'));
        if (!state.diagnostics?.fed) return tr('未收到键鼠输入，可重开并选鸣潮兼容录制');
        return tr('收到输入但无步骤，请检查键位');
      }
      if (state.gameInput) return tr('鸣潮前台 · {method} · 按下 {n} 次 · F9 停止', { method, n: bound });
      return tr('按游戏操作，1 / 2 / 3 切人 · F9 停止');
    }

    function renderNotice(next) {
      const hint = byId('record-prep-hint');
      if (hint) {
        const status = next.permission?.status;
        let notice = next.error;
        if (next.authorizing) notice = '正在等待系统授权';
        else if (!notice && status === 'needsElevation' && !next.authorized) {
          notice = next.permission.canAuthorize ? '游戏权限高于录制程序，授权后 Windows 可能请求管理员同意' :
            (next.permission.helperNotice || '游戏权限高于录制程序；当前版本没有可用的受信任录制辅助程序。请保存工作，完全退出 WWAxis 后从可信位置重新启动，并按 Windows 提示授权。');
        } else if (!notice && status === 'unknown') {
          notice = '无法确认鸣潮进程权限，请确认游戏已启动并复查，或返回选择普通监听';
        } else if (!notice && status === 'unsupported') {
          notice = '当前系统不支持鸣潮兼容录制';
        }
        if (notice) {
          hint.textContent = tr(notice);
          hint.classList.add('warn');
        } else {
          hint.textContent = tr('调整好位置和大小后，点击开始录制');
          hint.classList.remove('warn');
        }
      }
    }

    function renderButtons(next) {
      const startBtn = byId('record-prep-start');
      if (startBtn) {
        startBtn.disabled = getPendingStart() || next.authorizing || next.permission?.status === 'unsupported' ||
          next.permission?.status === 'unknown' || (next.permission?.status === 'needsElevation' && !next.authorized);
        startBtn.textContent = tr('开始录制');
      }
      const probeBtn = byId('record-prep-probe');
      if (probeBtn) {
        setHidden(probeBtn, !['unknown', 'needsElevation'].includes(next.permission?.status) || !!next.authorized);
        probeBtn.disabled = !!next.authorizing || getPendingStart();
        probeBtn.textContent = tr('复查权限');
      }
      const authorizeBtn = byId('record-prep-authorize');
      if (authorizeBtn) {
        setHidden(authorizeBtn, !next.permission?.canAuthorize || !!next.authorized);
        authorizeBtn.disabled = !!next.authorizing || getPendingStart();
        authorizeBtn.textContent = tr('授权本次录制');
      }
    }

    function probeRecording() {
      const before = getSnapshot();
      if (!hasAPI || before?.phase !== 'preparing' || before.authorizing ||
          typeof window.overlayAPI?.recordProbe !== 'function') return;
      Promise.resolve(window.overlayAPI.recordProbe(before.sessionId))
        .then(result => {
          if (result?.status && getSnapshot()?.sessionId === before.sessionId && getSnapshot().phase === 'preparing') {
            applyState(result.status);
          }
        }).catch(() => {});
    }

    function authorizeRecording() {
      const before = getSnapshot();
      if (!hasAPI || !before?.permission?.canAuthorize || before.phase !== 'preparing' ||
          before.authorizing || before.authorized || getPendingStart() ||
          typeof window.overlayAPI?.recordAuthorize !== 'function') return;
      const button = byId('record-prep-authorize');
      if (button) button.disabled = true;
      Promise.resolve(window.overlayAPI.recordAuthorize(before.sessionId))
        .then(result => {
          if (getSnapshot()?.sessionId !== before.sessionId || getSnapshot().phase !== 'preparing') return;
          if (result?.status) applyState(result.status);
          if (button) button.disabled = !!getSnapshot().authorizing;
        })
        .catch(() => {
          if (getSnapshot()?.sessionId !== before.sessionId || getSnapshot().phase !== 'preparing') return;
          if (button) button.disabled = false;
          showPrepareError(tr('录制辅助程序未就绪，未开始录制'));
        });
    }

    return { recordingHint, renderNotice, renderButtons, probeRecording, authorizeRecording };
  }

  return { create };
})();