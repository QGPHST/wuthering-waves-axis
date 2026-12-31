'use strict';
/* ============================================================
 * uiohook-isolated JS 门面（生产与隔离测试变体共用）
 *
 * 兼容 uiohook-napi 的 uIOhook 公共接口（EventEmitter：on/off/removeListener/
 * listeners/start/stop/handler），并新增 handoff() 消费者交接屏障：
 *  - 每个原生事件携带 (gen, ticket)；只有当前活动 gen 的事件会被 emit；
 *  - start() 在已有活动 gen 时调用原生 handoff 栅栏（旧票由原生结算为 D(handoff)）；
 *  - stop() 清空 activeGen 并同步调用原生 stop（入口屏障 + join 线程 + release TSFN）；
 *  - 原生层在关闭后不再调用 JS（旧代票在原生结算 D(closed_gen)），本层 gen 校验为纵深防御。
 * 绝不调用任何合成/注入接口；本包仅提供只读监听。
 * ============================================================ */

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
  const emitter = opts.emitter || new EventEmitterFrom(opts);
  let activeGen = null;

  function onNativeEvent(event, gen, ticket) {
    if (gen !== activeGen) return false;
    emitLikeProduction(emitter, event);
    return true;
  }

  const uIOhook = Object.assign(emitter, {
    start() {
      if (activeGen != null) {
        addon.handoff(activeGen);
        return;
      }
      const gen = addon.start(onNativeEvent);
      activeGen = gen;
    },
    stop() {
      const g = activeGen;
      if (g == null) return;
      activeGen = null;
      addon.stop(g);
    },
    handoff() {
      if (activeGen == null) return -1;
      return addon.handoff(activeGen);
    },
    handler(e) {
      emitLikeProduction(emitter, e);
    },
    isActive() {
      return activeGen != null;
    },
    currentGen() {
      return activeGen;
    }
  });

  return { uIOhook, emitter };
}

function EventEmitterFrom(opts) {
  const { EventEmitter } = require('node:events');
  return new EventEmitter();
}

module.exports = { createFacade, EventType, emitLikeProduction };
