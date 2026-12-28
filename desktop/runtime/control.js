/* ============================================================
 * 播放状态机 · 播放控制方法
 *
 * 从 axis-runtime.js 拆出（1.1.1 结构收尾）:
 *   start / pause / resume / stop / next / prev / jumpTo / _move
 *
 * 通过 Object.assign(AxisRuntime.prototype, ...) 混入主状态机。
 * ============================================================ */

'use strict';

const { STATES, PHASES } = require('./states.js');

const CONTROL_METHODS = {
  start() {
    if (!this.startupSteps.length && !this.loopSteps.length) {
      this.emit('warning', { kind: 'empty', message: '当前轴是空的，先排几步再播放' });
      return false;
    }
    this._clearTimers();
    this._held.clear();
    this._heldAt.clear();
    this._resetPhase();
    // 每次开始都回到轴文件声明的变量初值, 循环轮数重新计
    this.variables = Object.assign({}, this.initialVariables);
    this.loopDone = 0;
    this._skipRun = 0;
    this._enterArmed();
    return true;
  },

  pause() {
    if (this.state !== STATES.ARMED && this.state !== STATES.RUNNING) return false;
    this._clearTimers();
    this._setState(STATES.PAUSED);
    return true;
  },

  resume() {
    if (this.state !== STATES.PAUSED) return false;
    this._setState(STATES.RUNNING);
    this._scheduleStep();
    return true;
  },

  // 轴数据重载后恢复原播放状态（load() 会把状态机重置为 idle）
  restorePlaybackState(state) {
    this._clearTimers();
    if (state === STATES.RUNNING) {
      this._setState(STATES.RUNNING);
      this._scheduleStep();
      return true;
    }
    if (state === STATES.PAUSED) {
      this._setState(STATES.PAUSED);
      return true;
    }
    return false;
  },

  stop() {
    this._clearTimers();
    this._held.clear();
    this._heldAt.clear();
    this._resetPhase();
    this.remaining = 0;
    this._setState(STATES.IDLE);
    return true;
  },

  next() {
    return this._move(1);
  },

  prev() {
    return this._move(-1);
  },

  // 点击轨道 / 进度跳转。暂停中跳转保持暂停，运行中跳转后继续按新步骤推进
  jumpTo(phase, index) {
    const targetPhase = phase === PHASES.STARTUP ? PHASES.STARTUP : PHASES.LOOP;
    const list = targetPhase === PHASES.STARTUP ? this.startupSteps : this.loopSteps;
    if (!Array.isArray(list) || !list.length) return false;

    const wanted = Number(index);
    const target = Math.min(
      Math.max(Number.isFinite(wanted) ? Math.round(wanted) : 0, 0),
      list.length - 1
    );

    const from = this.index;
    const fromPhase = this.phase;
    this._clearTimers();
    // 跳转后清空预输入 / 长按状态, 避免上一段按键残留
    this._held.clear();
    this._heldAt.clear();
    this.remaining = 0;

    this.phase = targetPhase;
    this.steps = list;
    this.index = target;

    if (this.state === STATES.FINISHED || this.state === STATES.ARMED) {
      this._setState(STATES.PAUSED);
    } else if (this.state === STATES.RUNNING) {
      this._scheduleStep();
    }

    this.emit('progress', {
      from,
      index: target,
      phase: targetPhase,
      fromPhase,
      phaseChanged: targetPhase !== fromPhase,
      matched: false,
      manual: true,
      jump: true,
      total: list.length
    });
    this._emitState();
    return true;
  },

  _move(delta) {
    this._clearNormalRepeat();
    if (!this.startupSteps.length && !this.loopSteps.length) return false;

    // 倒计时中手动步进 = 取消本轮倒计时, 停在 paused 便于继续
    if (this.state === STATES.ARMED) {
      this._clearTimers();
      this.state = STATES.PAUSED;
    }

    const from = this.index;
    const fromPhase = this.phase;
    let phase = this.phase || (this.startupSteps.length ? PHASES.STARTUP : PHASES.LOOP);
    let list = phase === PHASES.STARTUP ? this.startupSteps : this.loopSteps;
    let target = this.index + delta;
    let loopRestart = false;

    // 跨段: 启动轴末尾 ⇄ 循环轴开头
    if (target >= list.length) {
      if (phase === PHASES.STARTUP && this.loopSteps.length) {
        phase = PHASES.LOOP;
        list = this.loopSteps;
        target = 0;
      } else if (phase === PHASES.LOOP && delta > 0 && list.length) {
        // 循环轴最后一步手动「下一步」= 回到循环轴第 1 步
        target = 0;
        loopRestart = true;
      } else {
        target = list.length - 1;
      }
    } else if (target < 0) {
      if (phase === PHASES.LOOP && this.startupSteps.length) {
        phase = PHASES.STARTUP;
        list = this.startupSteps;
        target = list.length - 1;
      } else {
        target = 0;
      }
    }

    if (!list.length) return false;
    target = Math.min(Math.max(target, 0), list.length - 1);
    if (phase === fromPhase && target === this.index) return false;

    this.phase = phase;
    this.steps = list;
    this.index = target;

    if (this.state === STATES.FINISHED) this.state = STATES.PAUSED;
    if (this.state === STATES.RUNNING) this._scheduleStep();
    else this._clearTimers();

    this.emit('progress', {
      from,
      index: target,
      phase,
      fromPhase,
      phaseChanged: phase !== fromPhase,
      loopRestart,
      matched: false,
      manual: true,
      total: list.length
    });
    this._emitState();
    return true;
  }
};

module.exports = CONTROL_METHODS;
