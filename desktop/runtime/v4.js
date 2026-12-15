/* ============================================================
 * 播放状态机 · v4 扩展方法
 *
 * 从 axis-runtime.js 拆出（1.1.1 结构收尾）:
 *   变量读写 / 锚点跳转 / 步骤 setVar / 条件不满足跳过
 *
 * 通过 Object.assign(AxisRuntime.prototype, ...) 混入主状态机。
 * ============================================================ */

'use strict';

const { STATES, PHASES } = require('./states.js');
const AxisV4 = require('../../js/axis-v4.js');

const V4_METHODS = {
  // 外部（设置 / 悬浮窗）改变量: 立即影响后续条件判定
  setVariable(name, value) {
    if (!AxisV4.isName(name)) return false;
    this.variables[name] = AxisV4.normalizeVariables({ [name]: value })[name];
    return true;
  },

  // 跳转到步骤锚点（启动轴 / 循环轴均可）
  jumpToAnchor(name) {
    const target = AxisV4.findAnchor(this.startupSteps, this.loopSteps, name);
    if (!target) return false;

    const from = this.index;
    const fromPhase = this.phase;
    this._clearTimers();
    this._held.clear();
    this._heldAt.clear();
    this._recent = [];
    this._skipRun = 0;
    this.phase = target.phase;
    this.steps = target.phase === PHASES.STARTUP ? this.startupSteps : this.loopSteps;
    this.index = target.index;

    this.emit('progress', {
      from,
      fromPhase,
      index: this.index,
      phase: this.phase,
      anchor: name,
      jumped: true,
      total: this.steps.length
    });

    if (this.state === STATES.RUNNING) this._scheduleStep();
    else if (this.state !== STATES.PAUSED) this._setState(STATES.PAUSED);
    this._emitState();
    return true;
  },

  // 步骤完成后写变量（setVar 支持单个对象或数组）
  _applySetVar(step) {
    if (!step || !step.setVar) return;
    const list = Array.isArray(step.setVar) ? step.setVar : [step.setVar];
    list.forEach(item => {
      if (!item || !AxisV4.isName(item.name)) return;
      this.variables[item.name] = AxisV4.normalizeVariables({ [item.name]: item.value })[item.name];
    });
  },

  // 条件不满足 → 直接跳过本步；整段都不满足时停止播放，避免空转
  _skipUnmetCondition() {
    const step = this._current();
    if (!step || step.condition === undefined || step.condition === null) return false;
    if (AxisV4.evaluate(step.condition, this.variables, this.conditions)) return false;

    this._skipRun += 1;
    if (this._skipRun > this.steps.length + 1) {
      this.emit('warning', {
        kind: 'condition',
        message: '本段所有步骤的条件都不满足，已停止播放'
      });
      this._clearTimers();
      this._setState(STATES.FINISHED);
      return true;
    }

    this._stepTimer = setTimeout(() => this._advance(true, { skipped: true }), 0);
    return true;
  }
};

module.exports = V4_METHODS;
