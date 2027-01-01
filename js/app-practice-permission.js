/* Shared presentation for the main process's compatible keyboard snapshot. */
const AppPracticePermission = (function () {
  'use strict';

  const messages = {
    idle: '点击悬浮窗「开始」后检查兼容键鼠；只读取鸣潮前台的绑定操作。',
    starting: '正在检查兼容键鼠，请稍候。',
    waitingFocus: '请切回鸣潮，继续兼容键鼠跟练。',
    ready: '兼容键鼠已就绪，只读取绑定操作，不操作游戏。',
    noEvents: '尚未收到绑定的键鼠操作，请检查键位。',
    needsElevation: '兼容键鼠未启动。请完全退出 WWAxis 后重新启动并确认 Windows 授权，或使用跟练预览。',
    unknown: '无法确认鸣潮，请确认游戏已启动，停止后重试。',
    unsupported: '此环境不支持兼容键鼠，可使用普通跟练或跟练预览。',
    backendError: '兼容键鼠读取失败，请停止后重试。',
    disconnected: '兼容键鼠连接已断开，请停止后重试。'
  };

  function describe(snapshot) {
    if (!snapshot?.requested || !snapshot.gameCompatibility ||
        snapshot.compatibility === 'off' || snapshot.gamepad?.source === 'gamepad') return null;

    const status = Object.hasOwn(messages, snapshot.compatibility) ? snapshot.compatibility : 'idle';
    const warning = ['waitingFocus', 'needsElevation', 'unknown', 'unsupported', 'backendError', 'disconnected'].includes(status);
    const gamepad = snapshot.gamepad?.active === true;
    return {
      status, warning, gamepad,
      keyboardReady: status === 'ready' || status === 'noEvents',
      message: messages[status]
    };
  }

  function text(view, translate) {
    const description = translate(view.message);
    return view.gamepad ? translate('{status} 手柄仍可用。', { status: description }) : description;
  }

  function isInputMode(snapshot) {
    if (!snapshot?.active || snapshot.mode !== 'input') return false;
    const view = describe(snapshot);
    return !view || view.keyboardReady || view.gamepad;
  }

  function shouldShowNotice(view, phase) {
    if (!view) return false;
    return (phase === 'running' && view.status !== 'ready') ||
      (phase === 'armed' && !view.keyboardReady);
  }

  return { describe, text, isInputMode, shouldShowNotice };
})();
