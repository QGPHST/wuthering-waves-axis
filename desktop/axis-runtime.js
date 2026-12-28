/* ============================================================
 * 鸣潮可视化排轴器 · 播放状态机（P2）
 *
 * 只做三件事:
 *   1. 维护 idle → armed(倒计时) → running → paused/finished → loop
 *   2. 把标准化输入事件 { type, code, ctrlKey, ... } 与当前步骤比对
 *   3. 通过事件把进度 / 状态 / 提示交给悬浮窗（不做任何 DOM / 窗口操作）
 *
 * 安全边界:
 *   - 只读: 本模块不产生、不拦截任何键鼠事件
 *   - 无 Electron 依赖: 可在纯 Node 下单测
 *   - 安全模式(timed): 监听不可用时按步骤时长自动推进
 * ============================================================ */

'use strict';

const { EventEmitter } = require('events');

// 状态常量与执行/控制/v4 方法拆到 desktop/runtime/（1.1.1 结构收尾）
const { STATES, MODES, PHASES } = require('./runtime/states.js');
const ControlMethods = require('./runtime/control.js');
const EngineMethods = require('./runtime/engine.js');
const V4Methods = require('./runtime/v4.js');

// 按键匹配与步骤标准化已拆分到 desktop/runtime/keymap.js（1.1.3）
const {
  MAX_STEPS, MIN_DURATION, MAX_DURATION, WARN_COOLDOWN_MS,
  ACTION_DURATION, STEP_DURATION, INPUT_RE, INPUT_LABEL,
  DEFAULT_KEYMAP, MODIFIER_CODES,
  isInput, normalizeKeymap, clampNumber, teamSlotOfStep,
  labelOf, formatInputLabel, defaultInput, mappedInput,
  normalizeStep, normalizeSteps, expectedInputs, matchesInput
} = require('./runtime/keymap.js');
const AxisV4 = require('../js/axis-v4.js');

const DEFAULT_COUNTDOWN_MS = 3000;

/* ---------- 状态机 ---------- */

class AxisRuntime extends EventEmitter {
  constructor(options = {}) {
    super();
    this.countdownMs = Number.isFinite(options.countdownMs)
      ? Math.max(0, options.countdownMs)
      : DEFAULT_COUNTDOWN_MS;
    this.mode = options.mode === MODES.TIMED ? MODES.TIMED : MODES.INPUT;
    this.loop = options.loop !== false;
    // 用户手动切换过循环开关后, 轴文件里的默认值不再覆盖
    this.loopExplicit = false;

    // P3 播放行为
    this.keymap = normalizeKeymap(options.keymap);
    this.heavyHoldMs = clampNumber(options.heavyHoldMs, 0, 1500, 300);
    this.normalRepeatMs = Math.round(clampNumber(options.normalRepeatMs, 50, 2000, 150));
    this.timeoutSec = clampNumber(options.timeoutSec, 0, 60, 0);
    this.ignoreMismatch = !!options.ignoreMismatch;
    // 忽略并继续: 按错时直接推进到下一步（默认关闭）
    this.advanceOnMismatch = !!options.advanceOnMismatch;
    // 循环轴一轮结束后是否重新 3 秒倒计时（默认关闭: 立即回到循环轴第 1 步继续）
    this.loopCountdown = options.loopCountdown === true;
    // 预输入: 提前按下的下一步按键在短时间内仍然有效
    this.bufferMs = clampNumber(options.bufferMs, 0, 1000, 200);

    // 轴级覆盖（settings.timeoutSec / ignoreMismatch / advanceOnMismatch, null = 跟随全局）
    this.globalPlay = {
      timeoutSec: this.timeoutSec,
      ignoreMismatch: this.ignoreMismatch,
      advanceOnMismatch: this.advanceOnMismatch
    };
    this.axisSettings = { timeoutSec: null, ignoreMismatch: null, advanceOnMismatch: null };

    this.rawAxis = null;
    this.startupSteps = [];
    this.loopSteps = [];
    this.steps = [];          // 当前阶段步骤
    this.phase = null;        // 'startup' | 'loop'
    this.name = '';
    this.team = [];
    this.index = 0;
    this.state = STATES.IDLE;
    this.remaining = 0;

    // v4: 变量 / 具名条件 / 循环轮数 / 锚点
    this.variables = {};
    this.initialVariables = {};
    this.conditions = [];
    this.loopCount = 0;
    this.loopDone = 0;
    this._skipRun = 0;

    this._held = new Set();
    this._heldAt = new Map();   // code → 按下时间, 用于普攻长按派生重击
    this._recent = [];          // 预输入缓冲
    this._countdownTimer = null;
    this._tickTimer = null;
    this._stepTimer = null;
    this._timeoutTimer = null;
    this._holdTimer = null;
    this._holdPending = null;
    this._normalRepeat = null;
    this._normalRepeatBlockedHold = null;
    this._lastWarnAt = 0;
  }

  /* ----- 装载 / 配置 ----- */

  load(axis) {
    this._clearTimers();
    this._held.clear();
    this._heldAt.clear();

    const data = axis && typeof axis === 'object' ? axis : null;
    this.name = data ? String(data.name || '') : '';
    this.team = data && Array.isArray(data.team) ? data.team.slice(0, 3).map(String) : [];

    // v3 双段; 旧数据只有 steps 时全部视为循环轴
    const hasSplit = !!(data && (data.startupSteps !== undefined || data.loopSteps !== undefined));
    const startupRaw = data && Array.isArray(data.startupSteps) ? data.startupSteps : [];
    const loopRaw = data && Array.isArray(data.loopSteps)
      ? data.loopSteps
      : (!hasSplit && data && Array.isArray(data.steps) ? data.steps : []);

    // 保留原始步骤, 修改键位映射时可重新补全
    this.rawAxis = data ? {
      name: this.name,
      team: this.team.slice(),
      startupSteps: startupRaw,
      loopSteps: loopRaw,
      settings: data.settings
    } : null;

    // 轴文件里的循环开关优先于构造参数（旧数据没有该字段则保持默认）
    if (!this.loopExplicit && data && typeof data.loop === 'boolean') this.loop = data.loop;

    this.startupSteps = normalizeSteps(startupRaw, this.team, this.keymap);
    this.loopSteps = normalizeSteps(loopRaw, this.team, this.keymap);

    // v4: 变量初值 / 具名条件 / 循环轮数（0 = 无限）
    this.initialVariables = AxisV4.normalizeVariables(data ? data.variables : null);
    this.variables = Object.assign({}, this.initialVariables);
    this.conditions = AxisV4.normalizeConditions(data ? data.conditions : null);
    this.loopCount = AxisV4.normalizeLoopCount(data ? data.loopCount : 0);
    this.loopDone = 0;
    this._skipRun = 0;

    this._resetPhase();

    const settings = data && data.settings && typeof data.settings === 'object' ? data.settings : {};
    this.axisSettings = {
      timeoutSec: Number.isFinite(settings.timeoutSec) ? clampNumber(settings.timeoutSec, 0, 60, 0) : null,
      ignoreMismatch: typeof settings.ignoreMismatch === 'boolean' ? settings.ignoreMismatch : null,
      advanceOnMismatch: typeof settings.advanceOnMismatch === 'boolean' ? settings.advanceOnMismatch : null
    };
    this._applyPlaySettings();

    this.index = 0;
    this.remaining = 0;
    this._setState(STATES.IDLE);
    return this.snapshot();
  }

  // 回到「未开始」的阶段: 有启动轴就从启动轴开始
  _resetPhase() {
    this.phase = this.startupSteps.length
      ? PHASES.STARTUP
      : (this.loopSteps.length ? PHASES.LOOP : null);
    this.steps = this.phase === PHASES.STARTUP ? this.startupSteps : this.loopSteps;
    this.index = 0;
  }

  _switchPhase(phase) {
    this.phase = phase;
    this.steps = phase === PHASES.STARTUP ? this.startupSteps : this.loopSteps;
    this.index = 0;
  }

  // 生效值 = 轴级覆盖 ?? 全局设置
  _applyPlaySettings() {
    const axis = this.axisSettings || {};
    this.timeoutSec = Number.isFinite(axis.timeoutSec)
      ? axis.timeoutSec
      : this.globalPlay.timeoutSec;
    this.ignoreMismatch = typeof axis.ignoreMismatch === 'boolean'
      ? axis.ignoreMismatch
      : this.globalPlay.ignoreMismatch;
    this.advanceOnMismatch = typeof axis.advanceOnMismatch === 'boolean'
      ? axis.advanceOnMismatch
      : this.globalPlay.advanceOnMismatch;
  }

  // 修改键位映射: 立即重算当前轴键帽与匹配目标
  setKeymap(raw) {
    this._clearNormalRepeat();
    this.keymap = normalizeKeymap(raw);

    if (this.rawAxis) {
      this.startupSteps = normalizeSteps(this.rawAxis.startupSteps, this.team, this.keymap);
      this.loopSteps = normalizeSteps(this.rawAxis.loopSteps, this.team, this.keymap);
      this.steps = this.phase === PHASES.STARTUP ? this.startupSteps : this.loopSteps;
      this.index = Math.min(this.index, Math.max(0, this.steps.length - 1));
    }
    if (this.state === STATES.RUNNING) this._scheduleStep();
    this._emitState();
    return this.keymap;
  }

  // P3 播放行为: 重击长按 / 超时推进 / 按错反馈
  configure(options = {}) {
    if (Number.isFinite(options.heavyHoldMs)) {
      this.heavyHoldMs = clampNumber(options.heavyHoldMs, 0, 1500, 300);
    }
    if (Number.isFinite(options.normalRepeatMs)) {
      const ms = Math.round(clampNumber(options.normalRepeatMs, 50, 2000, 150));
      if (ms !== this.normalRepeatMs) this._clearNormalRepeat();
      this.normalRepeatMs = ms;
    }
    if (Number.isFinite(options.timeoutSec)) {
      this.globalPlay.timeoutSec = clampNumber(options.timeoutSec, 0, 60, 0);
    }
    if (typeof options.ignoreMismatch === 'boolean') {
      this.globalPlay.ignoreMismatch = options.ignoreMismatch;
    }
    if (typeof options.advanceOnMismatch === 'boolean') {
      this.globalPlay.advanceOnMismatch = options.advanceOnMismatch;
    }
    if (typeof options.loopCountdown === 'boolean') {
      this.loopCountdown = options.loopCountdown;
    }
    this._applyPlaySettings();

    if (options.keymap) this.setKeymap(options.keymap);
    // 只有超时设置会影响当前步骤的计时；改重击长按/宽松模式不应重置进度
    else if (Number.isFinite(options.timeoutSec) && this.state === STATES.RUNNING) this._scheduleStep();

    return {
      heavyHoldMs: this.heavyHoldMs,
      normalRepeatMs: this.normalRepeatMs,
      timeoutSec: this.timeoutSec,
      ignoreMismatch: this.ignoreMismatch,
      advanceOnMismatch: this.advanceOnMismatch,
      loopCountdown: this.loopCountdown
    };
  }

  setMode(mode) {
    const next = mode === MODES.TIMED ? MODES.TIMED : MODES.INPUT;
    if (next === this.mode) return this.mode;
    this._clearNormalRepeat();
    this.mode = next;
    if (this.state === STATES.RUNNING) this._scheduleStep();
    this._emitState();
    return this.mode;
  }

  setLoop(value) {
    this.loop = !!value;
    this.loopExplicit = true;
    this._emitState();
    return this.loop;
  }

  /* ----- 播放控制（实现见 runtime/control.js） ----- */

  /* ----- 输入匹配 ----- */

  resetInputs() {
    this._held.clear();
    this._heldAt.clear();
    this._clearHold();
    this._clearNormalRepeat();
    this._normalRepeatBlockedHold = null;
    this._recent = [];
  }

  feed(event) {
    if (!event || !event.code) return false;

    const isDown = event.type === 'pad-down' || event.type === 'keydown' || event.type === 'mousedown';
    const isUp = event.type === 'pad-up' || event.type === 'pad-cancel' ||
      event.type === 'keyup' || event.type === 'mouseup';
    if (!isDown && !isUp) return false;

    // 硬件或系统的重复 down 不当作新输入；普攻连发由单个计时器推进。
    if (isUp) {
      this._held.delete(event.code);
      this._heldAt.delete(event.code);
      if (event.type !== 'pad-cancel') this._cancelHold(event.code);
      else if (this._holdPending?.code === event.code) this._clearHold();
      const repeat = this._normalRepeat?.event;
      if (repeat && (repeat.code === event.code ||
          (MODIFIER_CODES.has(event.code) && (repeat.ctrlKey || repeat.shiftKey || repeat.altKey)))) {
        this._clearNormalRepeat();
      }
      if (this._normalRepeatBlockedHold === event.code) this._normalRepeatBlockedHold = null;
      return false;
    }
    if (event.repeat || this._held.has(event.code)) return false;
    if (this._normalRepeatBlockedHold === event.code) this._normalRepeatBlockedHold = null;
    this._held.add(event.code);
    this._heldAt.set(event.code, Date.now());

    if (this.state !== STATES.RUNNING || this.mode !== MODES.INPUT) return false;

    const step = this._current();
    // 协奏技能由切人触发: 命中紧跟的切人步骤时, 一次按键同时推进协奏与切人
    if (step && step.action === 'assist' && this._assistBySwitch(step, event)) return true;
    if (!step || this._isPassiveStep(step)) return false;

    const expected = expectedInputs(step);
    if (!expected.length) return false;

    if (this._matches(step, event)) {
      // P3 重击长按判定: 命中后需持续按住阈值时间
      const holdMs = step.holdMs > 0 ? step.holdMs : this.heavyHoldMs;
      if (step.action === 'heavy' && holdMs > 0) {
        if (event.padBinding && event.padElapsed >= holdMs) {
          this._advance(true);
          return true;
        }
        this._armHold(step, event.code, Math.max(1, holdMs - (event.padElapsed || 0)));
        return false;
      }
      const repeat = this._isNormalRepeatStep(step, event);
      const position = this._normalRepeatPosition();
      this._advance(true);
      if (repeat && this._normalRepeatMovedOne(position)) {
        // 手柄组合键识别可能延后，首次间隔仍从实际按下开始计时。
        const elapsed = event.padBinding && Number.isFinite(event.padElapsed) ? Math.max(0, event.padElapsed) : 0;
        this._armNormalRepeat(event, Math.max(1, this.normalRepeatMs - elapsed));
      }
      return true;
    }

    // 未命中当前步: 先入预输入缓冲, 后续步骤开始时可补命中
    this._remember(event);

    // 修饰键单独按下不算按错（组合键需要它）
    if (MODIFIER_CODES.has(event.code)) return false;

    // 命中的是后续步骤 → 视为预输入, 静默保留在缓冲里
    if (this._isPreInput(event)) return false;

    // 忽略并继续: 按错也推进到下一步
    if (this.advanceOnMismatch) {
      const expected = expectedInputs(step);
      this._advance(true, { ignored: true });
      this.emit('warning', {
        kind: 'ignored',
        message: '已忽略按错 · 继续下一步',
        expected,
        got: event.code
      });
      return true;
    }

    this._warn(step, event);
    return false;
  }

  // 鼠标点击游戏队伍栏 → 等价于按对应槽位的切人键
  // 只影响本状态机, 不向游戏注入任何输入
  feedTeamSwitch(slot) {
    if (!Number.isInteger(slot) || slot < 1 || slot > 3) return false;
    if (this.state !== STATES.RUNNING || this.mode !== MODES.INPUT) return false;

    const step = this._current();
    if (!step) return false;

    // 协奏技能: 点击队伍栏切人同样触发
    if (step.action === 'assist') {
      const next = this.steps[this.index + 1];
      if (!next || next.type !== 'switch' || teamSlotOfStep(next, this.team) !== slot) return false;
      this._advance(true);
      this._advance(true);
      return true;
    }
    if (this._isPassiveStep(step)) return false;

    if (teamSlotOfStep(step, this.team) === slot) {
      this._advance(true, { teamSlot: slot });
      return true;
    }

    // 提前点击后面的槽位 → 放入预输入缓冲
    const event = { type: 'mousedown', code: 'Mouse0', teamSlot: slot };
    if (this._isPreInput(event)) {
      this._remember(event);
      return true;
    }
    return false;
  }

  /* ----- 快照 ----- */

  snapshot() {
    const step = this._current();
    return {
      name: this.name,
      state: this.state,
      phase: this.phase,
      index: this.index,
      total: this.steps.length,          // 当前阶段步数
      startupTotal: this.startupSteps.length,
      loopTotal: this.loopSteps.length,
      loop: this.loop,
      loopCountdown: this.loopCountdown,
      loopCount: this.loopCount,
      loopDone: this.loopDone,
      mode: this.mode,
      ignoreMismatch: this.ignoreMismatch,
      advanceOnMismatch: this.advanceOnMismatch,
      remaining: this.remaining,
      step: step ? {
        type: step.type,
        input: step.input,
        inputs: step.inputs,
        advance: step.advance,
        action: step.action,
        duration: step.duration,
        holdMs: step.holdMs,
        ...(this.padHint?.(step) ? { pad: this.padHint(step) } : {}),
        hint: step.hint
      } : null
    };
  }

  /* ----- 内部 ----- */

  _current() {
    return this.steps[this.index] || null;
  }

  /* ----- v4: 变量 / 条件 / 锚点（实现见 runtime/v4.js） ----- */

  _enterArmed(phase) {
    this._clearTimers();
    if (phase) this._switchPhase(phase);
    else if (!this.phase) this._resetPhase();
    this.index = 0;

    const seconds = Math.max(1, Math.ceil(this.countdownMs / 1000));
    this.remaining = seconds;
    this._setState(STATES.ARMED);
    this.emit('countdown', { remaining: seconds, total: seconds, phase: this.phase });

    this._tickTimer = setInterval(() => {
      if (this.remaining > 0) this.remaining -= 1;
      if (this.remaining > 0) this.emit('countdown', { remaining: this.remaining, total: seconds, phase: this.phase });
    }, 1000);

    this._countdownTimer = setTimeout(() => {
      this._clearTimers();
      this.remaining = 0;
      this._setState(STATES.RUNNING);
      this._scheduleStep();
    }, this.countdownMs);
  }

  _warn(step, event) {
    if (this.ignoreMismatch) return; // 宽松模式: 错误键不响应也不提示

    const now = Date.now();
    if (now - this._lastWarnAt < WARN_COOLDOWN_MS) return;
    this._lastWarnAt = now;

    const expected = expectedInputs(step);
    this.emit('warning', {
      kind: 'mismatch',
      message: '按错啦 · 应等待 ' + formatInputLabel(expected),
      expected,
      got: event.code
    });
  }

  _warnShortHold(step, holdMs) {
    if (this.ignoreMismatch) return;

    const now = Date.now();
    if (now - this._lastWarnAt < WARN_COOLDOWN_MS) return;
    this._lastWarnAt = now;

    this.emit('warning', {
      kind: 'short',
      message: '重击需按住约 ' + (holdMs || this.heavyHoldMs) + 'ms',
      expected: expectedInputs(step)
    });
  }

  _setState(next) {
    this.state = next;
    this._emitState();
  }

  _emitState() {
    this.emit('state', this.snapshot());
  }

  _clearTimers() {
    clearTimeout(this._countdownTimer);
    clearInterval(this._tickTimer);
    clearTimeout(this._stepTimer);
    clearTimeout(this._timeoutTimer);
    this._recent = [];
    this._countdownTimer = null;
    this._tickTimer = null;
    this._stepTimer = null;
    this._timeoutTimer = null;
    this._clearHold();
    this._clearNormalRepeat();
  }

  dispose() {
    this._clearTimers();
    this._held.clear();
    this.removeAllListeners();
  }
}

// 播放控制 / 执行引擎 / v4 扩展方法混入（1.1.1 拆分, 共享同一状态机）
Object.assign(AxisRuntime.prototype, ControlMethods, EngineMethods, V4Methods);

module.exports = {
  AxisRuntime,
  STATES,
  MODES,
  PHASES,
  DEFAULT_KEYMAP,
  normalizeKeymap,
  normalizeStep,
  normalizeSteps,
  defaultInput,
  mappedInput,
  expectedInputs,
  matchesInput,
  formatInputLabel,
  labelOf,
  isInput
};
