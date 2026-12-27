/* ============================================================
 * 鸣潮可视化排轴器 · 手柄动作录制适配器（1.1.0 CSP-7）
 *
 * 独立门控层：只接收 CSP-5 已解析、已去重的动作事件:
 *   { type: 'down' | 'up' | 'cancel', action, slot?, at, pressId }
 * 不采样 SDL、不重复识别组合键、不模拟系统键鼠、不写存档。
 *
 * 默认导出绑定 desktop/recorder.js 单例，供 record-ipc / 控制器直接调用:
 *   GamepadRecording.arm({ sessionId })   录制开始且 Recorder.start 成功后
 *   GamepadRecording.feed(event)          控制器每次 onAction 回调
 *   GamepadRecording.disconnect(at)       断连 / 服务 unavailable 时
 *   GamepadRecording.disarm()             录制结束、取消、失败清理时
 *   GamepadRecording.isArmed()
 *
 * 也可注入替身用于纯逻辑测试:
 *   createAdapter({ recorder, clock })
 * 返回 { accepted, reason, event?, status? }；未 arm、录制结束或会话过期一律忽略。
 * ============================================================ */

'use strict';

function createAdapter(options) {
  const opts = options && typeof options === 'object' ? options : {};
  const fixedRecorder = opts.recorder || null;
  const clock = typeof opts.clock === 'function' ? opts.clock : (() => {
    if (typeof performance !== 'undefined' && typeof performance.now === 'function') return performance.now();
    return Date.now();
  });
  let armed = false;
  let token = 0;
  let sessionId = null;
  let expectedSessionId = null;

  function recorder() {
    if (fixedRecorder) return fixedRecorder;
    try { return require('./recorder'); } catch (err) { return null; }
  }

  function active(rec) {
    if (!rec || typeof rec.status !== 'function') return false;
    try {
      const snap = rec.status();
      return !!(snap && snap.recording);
    } catch (err) {
      return false;
    }
  }

  function matches(rec) {
    if (expectedSessionId == null) return true;
    if (typeof rec.getSessionId !== 'function') return true;
    const current = rec.getSessionId();
    return !current || current === expectedSessionId;
  }

  function fail(reason) {
    return { accepted: false, reason };
  }

  function arm(armOptions) {
    const rec = recorder();
    if (!rec || typeof rec.feedAction !== 'function') return { ok: false, error: '缺少录制器' };
    if (!active(rec)) return { ok: false, error: '录制未开始' };
    const o = armOptions && typeof armOptions === 'object' ? armOptions : {};
    expectedSessionId = o.sessionId != null && o.sessionId !== ''
      ? o.sessionId
      : (typeof rec.getSessionId === 'function' ? rec.getSessionId() : null);
    armed = true;
    token += 1;
    sessionId = expectedSessionId;
    return { ok: true, token, sessionId };
  }

  function disarm() {
    const was = armed;
    armed = false;
    token += 1;
    return was;
  }

  function feed(event) {
    if (!armed) return fail('not-armed');
    const rec = recorder();
    if (!rec || typeof rec.feedAction !== 'function') {
      armed = false;
      return fail('recorder-unavailable');
    }
    if (!active(rec)) {
      armed = false;
      return fail('recorder-idle');
    }
    if (!matches(rec)) {
      armed = false;
      return fail('stale-session');
    }
    if (!event || typeof event !== 'object') return fail('invalid');

    const type = event.type;
    if (type !== 'down' && type !== 'up' && type !== 'cancel') return fail('invalid');
    let action = typeof event.action === 'string' ? event.action : '';
    let slot;
    const switchMatch = /^switch([1-3])$/.exec(action);
    if (switchMatch) {
      action = 'switch';
      slot = Number(switchMatch[1]);
    }
    if (!action && type !== 'cancel') return fail('invalid');
    if (action === 'switch') {
      if (slot === undefined) slot = Number.isInteger(event.slot) ? event.slot : 0;
      if (slot < 1 || slot > 3) return fail('invalid');
    }
    const at = Number.isFinite(event.at) ? event.at : clock();
    if (!Number.isFinite(at)) return fail('invalid');

    const pressId = event.pressId != null && String(event.pressId) ? event.pressId : undefined;
    // 白名单透传：binding / elapsed / 设备字段 / 原生码均不进入 Recorder
    const clean = { type, at };
    if (action) clean.action = action;
    if (slot !== undefined) clean.slot = slot;
    if (pressId !== undefined) clean.pressId = pressId;

    let status = null;
    try {
      status = rec.feedAction(clean);
    } catch (err) {
      return fail('recorder-error');
    }
    if (!active(rec)) armed = false;
    return { accepted: true, reason: 'accepted', event: clean, status };
  }

  // 断连 / 服务 unavailable：丢弃未确认按压，保留已确认步骤，不停止录制会话
  function disconnect(at) {
    if (!armed) return fail('not-armed');
    const rec = recorder();
    if (!rec || typeof rec.feedAction !== 'function') {
      armed = false;
      return fail('recorder-unavailable');
    }
    if (!active(rec)) {
      armed = false;
      return fail('recorder-idle');
    }
    if (!matches(rec)) {
      armed = false;
      return fail('stale-session');
    }
    const time = Number.isFinite(at) ? at : clock();
    let status = null;
    try {
      status = rec.feedAction({ type: 'cancel', at: time });
    } catch (err) {
      return fail('recorder-error');
    }
    return { accepted: true, reason: 'disconnect', status };
  }

  function isArmed() {
    if (!armed) return false;
    const rec = recorder();
    if (!active(rec) || !matches(rec)) {
      armed = false;
      return false;
    }
    return true;
  }

  return {
    arm,
    disarm,
    feed,
    disconnect,
    isArmed,
    token: () => token,
    sessionId: () => sessionId
  };
}

const defaultAdapter = createAdapter();

module.exports = {
  createAdapter,
  createRecordingAdapter: createAdapter,
  arm: (...args) => defaultAdapter.arm(...args),
  disarm: (...args) => defaultAdapter.disarm(...args),
  feed: (...args) => defaultAdapter.feed(...args),
  disconnect: (...args) => defaultAdapter.disconnect(...args),
  isArmed: () => defaultAdapter.isArmed(),
  token: () => defaultAdapter.token(),
  sessionId: () => defaultAdapter.sessionId()
};