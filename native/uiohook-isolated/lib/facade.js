'use strict';
/* ============================================================
 * uiohook-isolated JS 门面（W2B.1，生产与隔离测试变体共用）
 *
 * 兼容 uiohook-napi 的 uIOhook 公共接口（EventEmitter：on/off/removeListener/
 * listeners/start/stop/handler），并新增 handoff() 消费者交接屏障：
 *  - 每个原生事件携带 (gen, ticket)；只有当前活动 gen 的事件会被 emit；
 *  - start() 在已有活动 gen 时调用原生 handoff 栅栏：返回值必须为 >=0 的票号
 *    （0=尚无事件，正数=栅栏票号，-1=不可交接），否则抛错且不改变现役会话；
 *  - stop() 同步调用原生 stop：成功才清空活动代；stop 失败（stop_failed/join_failed）
 *    时保留待停止代并抛错，阻止不安全的新代启动，直到再次调用 stop() 重试成功；
 *  - 原生层在关闭后不再调用 JS（旧代票在原生结算 D(closed_gen)），本层 gen 校验为纵深防御。
 * 绝不调用任何合成/注入接口；本包仅提供只读监听。
 * ============================================================ */

const { EventEmitter } = require('node:events');

const EventType = Object.freeze({
  EVENT_KEY_PRESSED: 4,
  EVENT_KEY_RELEASED: 5,
  EVENT_MOUSE_CLICKED: 6,
  EVENT_MOUSE_PRESSED: 7,
  EVENT_MOUSE_RELEASED: 8,
  EVENT_MOUSE_MOVED: 9,
  EVENT_MOUSE_WHEEL: 11
});

function emitLikeProduction(emitter, e) {
  emitter.emit('input', e);
  switch (e && e.type) {
    case EventType.EVENT_KEY_PRESSED: emitter.emit('keydown', e); break;
    case EventType.EVENT_KEY_RELEASED: emitter.emit('keyup', e); break;
    case EventType.EVENT_MOUSE_CLICKED: emitter.emit('click', e); break;
    case EventType.EVENT_MOUSE_MOVED: emitter.emit('mousemove', e); break;
    case EventType.EVENT_MOUSE_PRESSED: emitter.emit('mousedown', e); break;
    case EventType.EVENT_MOUSE_RELEASED: emitter.emit('mouseup', e); break;
    case EventType.EVENT_MOUSE_WHEEL: emitter.emit('wheel', e); break;
    default: break;
  }
}

function createFacade(addon, options) {
  const opts = options || {};
  const emitter = opts.emitter || new EventEmitter();
  let activeGen = null;
  let pendingStopGen = null; /* stop 失败后保留：重试成功前阻止新代启动 */

  function onNativeEvent(event, gen, ticket) {
    if (gen !== activeGen) return false;
    emitLikeProduction(emitter, event);
    return true;
  }

  function handoffFence() {
    if (pendingStopGen != null) return -1;
    if (activeGen == null) return -1;
    if (typeof addon.handoff !== 'function') return -1;
    const fence = addon.handoff(activeGen);
    if (typeof fence !== 'number' || !Number.isFinite(fence) || fence < 0) return -1;
    return fence;
  }

  const uIOhook = Object.assign(emitter, {
    start() {
      if (pendingStopGen != null) throw new Error('previous_stop_failed');
      if (activeGen != null) {
        const fence = handoffFence();
        if (fence < 0) throw new Error('handoff_failed');
        return;
      }
      let gen;
      try {
        gen = addon.start(onNativeEvent);
      } catch (err) {
        // F2.1：启动未确认（线程已创建但停止/退出/join 失败）时，取得有代际身份的待清理代，
        // 使 stop() 可用该代际号重试清理；未确认期间 start() 被阻止，旧代清理不影响新代。
        if (typeof addon.pendingUnconfirmed === 'function') {
          const pg = addon.pendingUnconfirmed();
          if (typeof pg === 'number' && Number.isFinite(pg) && pg >= 0) pendingStopGen = pg;
        }
        throw err;
      }
      activeGen = gen;
    },
    stop() {
      if (activeGen != null) {
        const g = activeGen;
        activeGen = null;
        const res = addon.stop(g);
        if (res && res.ok === false && res.reason !== 'not_running') {
          pendingStopGen = g;
          throw new Error('stop_failed:' + (res.reason || 'unknown'));
        }
        return;
      }
      if (pendingStopGen != null) {
        const g = pendingStopGen;
        const res = addon.stop(g);
        if (res && res.ok === true) {
          pendingStopGen = null;
          return;
        }
        throw new Error('stop_failed:' + ((res && res.reason) || 'unknown'));
      }
    },
    handoff() {
      return handoffFence();
    },
    handler(e) {
      emitLikeProduction(emitter, e);
    },
    isActive() {
      return activeGen != null;
    },
    currentGen() {
      return activeGen;
    },
    hasStopFailure() {
      return pendingStopGen != null;
    }
  });

  return { uIOhook, emitter };
}

module.exports = { createFacade, EventType, emitLikeProduction };
