/* ============================================================
 * 播放状态机 · 执行引擎
 *
 * 从 axis-runtime.js 拆出（1.1.1 结构收尾）:
 *   步骤调度 / 前进与阶段衔接 / 重击长按 / 预输入缓冲
 *
 * 通过 Object.assign(AxisRuntime.prototype, ...) 混入主状态机。
 * ============================================================ */

'use strict';

const { STATES, MODES, PHASES } = require('./states.js');
const {
  MIN_DURATION, MAX_DURATION, clampNumber,
  expectedInputs, matchesInput, teamSlotOfStep, isExplicitNormalFinisher
} = require('./keymap.js');

const ENGINE_METHODS = {
  _matches(step, event) {
    return event.padBinding ? this.padHint?.(step)?.binding === event.padBinding
      : matchesInput(expectedInputs(step), event);
  },

  _scheduleStep(options = {}) {
    clearTimeout(this._stepTimer);
    clearTimeout(this._timeoutTimer);
    this._stepTimer = null;
    this._timeoutTimer = null;
    this._clearHold();

    if (this.state !== STATES.RUNNING) return;

    // v4: 条件不满足的步骤直接跳过（不计按键, 不打断播放）
    if (this._skipUnmetCondition()) return;

    const step = this._current();
    if (!step) return;

    this._skipRun = 0;

    // 安全模式全程计时; 只读监听模式下 note(auto)、循环末步注释与协奏技能用计时
    // （协奏技能本应切人触发; 计时只作没人切人时的兜底, 防止卡住）
    const timed = this.mode === MODES.TIMED || this._isPassiveStep(step) || step.action === 'assist';
    if (timed) {
      const ms = Math.round(clampNumber(step.duration, MIN_DURATION, MAX_DURATION, 1.2) * 1000);
      this._stepTimer = setTimeout(() => this._advance(true, { auto: true }), ms);
    }

    // P3 超时自动推进（默认关闭）
    if (this.timeoutSec > 0 && step.advance !== 'auto') {
      this._timeoutTimer = setTimeout(() => {
        if (this.state !== STATES.RUNNING) return;
        this._advance(true, { timeout: true });
      }, Math.round(this.timeoutSec * 1000));
    }

    // 普攻按住不放 → 进入重击步骤时直接接着蓄力
    this._maybeChainHeld(step);
    // 预输入: 上一步期间提前按下的键, 在本步开始时补命中
    if (!options.normalRepeat) this._consumeBuffer();
  },

  // 协奏技能由切人触发: 命中紧跟的切人步骤时, 一次按键同时推进协奏与切人
  _assistBySwitch(step, event) {
    const next = this.steps[this.index + 1];
    if (!next || next.type !== 'switch') return false;
    if (!this._matches(next, event)) return false;
    this._advance(true);
    this._advance(true);
    return true;
  },

  // 循环轴末步注释不需要按键: 注释展示完自动回到循环第 1 步
  _isPassiveStep(step) {
    if (!step || step.advance === 'auto') return true;
    return this.phase === PHASES.LOOP &&
      this.index === this.steps.length - 1 && step.type === 'note';
  },

  _advance(matched, meta) {
    clearTimeout(this._stepTimer);
    clearTimeout(this._timeoutTimer);
    this._stepTimer = null;
    this._timeoutTimer = null;
    this._clearHold();

    this._clearNormalRepeat();
    const extra = meta && typeof meta === 'object' ? meta : {};
    const from = this.index;
    const phase = this.phase;

    // v4: 完成本步后写变量（被条件跳过的步骤不写）
    if (!extra.skipped) this._applySetVar(this._current());

    if (from + 1 < this.steps.length) {
      this.index = from + 1;
      this.emit('progress', Object.assign({
        from,
        index: this.index,
        phase,
        matched: matched !== false,
        total: this.steps.length
      }, extra));
      this._setState(STATES.RUNNING);
      this._scheduleStep(extra);
      return;
    }

    // 启动轴结束: 有循环轴则无缝进入循环轴（不重新倒计时）
    if (phase === PHASES.STARTUP && this.loopSteps.length) {
      this.emit('progress', Object.assign({
        from,
        index: 0,
        phase: PHASES.LOOP,
        fromPhase: PHASES.STARTUP,
        phaseChanged: true,
        matched: matched !== false,
        total: this.steps.length
      }, extra));
      this._switchPhase(PHASES.LOOP);
      this._setState(STATES.RUNNING);
      this._scheduleStep(extra);
      return;
    }

    // 当前段最后一步（启动轴无循环轴 / 循环轴一轮结束）
    this.emit('progress', Object.assign({
      from,
      index: from,
      phase,
      matched: matched !== false,
      total: this.steps.length,
      last: true
    }, extra));

    if (phase === PHASES.LOOP && this.loop) {
      this.loopDone += 1;
      // v4: loopCount > 0 时打满 N 轮就结束，不再无限循环
      if (this.loopCount > 0 && this.loopDone >= this.loopCount) {
        this._setState(STATES.FINISHED);
        return;
      }
      if (this.loopCountdown) {
        // 只有循环轴重复: 重新倒计时后从循环轴第一步开始
        this._enterArmed(PHASES.LOOP);
      } else {
        // 关闭循环倒计时: 立即回到循环轴第一步继续
        // 丢弃上一轮末尾的预输入, 避免误按的键自动跳过新的第 1 步
        this._recent = [];
        this._switchPhase(PHASES.LOOP);
        this.emit('progress', Object.assign({
          from,
          index: 0,
          phase: PHASES.LOOP,
          loopRestart: true,
          matched: matched !== false,
          total: this.steps.length
        }, extra));
        this._setState(STATES.RUNNING);
        this._scheduleStep(extra);
      }
    } else {
      this._setState(STATES.FINISHED);
    }
  },

  /* ----- 只读识别普攻长按：每段计时只完成当前一个步骤 ----- */

  _isNormalRepeatStep(step, event) {
    if (step?.type !== 'skill' || step.advance === 'auto' || step.holdMs > 0 ||
        step.condition != null || !this._matches(step, event)) return false;
    if (step.action === 'normal') return true;
    // 两个已有的收尾步骤明确由最后一次平 A 触发，不是普通 R 键解放。
    return (event.padBinding || event.code === 'Mouse0') && isExplicitNormalFinisher(step);
  },

  _normalRepeatPosition() {
    return { list: this.steps, index: this.index, phase: this.phase, loopDone: this.loopDone };
  },

  _normalRepeatMovedOne({ list, index, phase, loopDone }) {
    if (this.state !== STATES.RUNNING) return false;
    if (index + 1 < list.length) return this.steps === list && this.index === index + 1;
    if (this.index !== 0 || this.phase !== PHASES.LOOP) return false;
    return phase === PHASES.STARTUP
      ? this.loopDone === loopDone
      : this.steps === list && this.loopDone === loopDone + 1;
  },

  _armNormalRepeat(event, delay) {
    this._clearNormalRepeat();
    const step = this._current();
    if (this.state !== STATES.RUNNING || this.mode !== MODES.INPUT ||
        !this._held.has(event.code) || !this._isNormalRepeatStep(step, event)) return;
    const ticket = { event: { ...event } };
    this._normalRepeat = ticket;
    ticket.timer = setTimeout(() => {
      if (this._normalRepeat !== ticket) return;
      this._normalRepeat = null;
      if (this.state !== STATES.RUNNING || this.mode !== MODES.INPUT ||
          !this._held.has(event.code) || this._current() !== step ||
          !this._isNormalRepeatStep(step, ticket.event)) return;
      // 连发抵达重击时，不把这一轮普攻已按住的时长沿用作重击蓄力。
      this._normalRepeatBlockedHold = event.code;
      const position = this._normalRepeatPosition();
      this._advance(true, { normalRepeat: true });
      if (this._normalRepeatMovedOne(position)) {
        this._armNormalRepeat(ticket.event, this.normalRepeatMs);
      }
    }, delay);
  },

  _clearNormalRepeat() {
    if (this._normalRepeat) clearTimeout(this._normalRepeat.timer);
    this._normalRepeat = null;
  },

  /* ----- P3: 重击长按 ----- */

  _armHold(step, code, holdMs) {
    this._clearHold();
    this._holdPending = { step, code, holdMs };
    this._holdTimer = setTimeout(() => {
      if (this.state !== STATES.RUNNING || this._current() !== step) return;
      if (!this._held.has(code)) return;
      this._clearHold();
      this._advance(true);
    }, Math.max(1, holdMs));
  },

  // 进入重击步骤时按键还按着（普攻长按 / 预输入）→ 按已按住时长继续蓄力
  _maybeChainHeld(step) {
    if (!step || step.action !== 'heavy') return;

    const holdMs = step.holdMs > 0 ? step.holdMs : this.heavyHoldMs;
    if (holdMs <= 0) return;

    const expected = expectedInputs(step);
    const code = expected.find(item => this._held.has(item) && item !== this._normalRepeatBlockedHold);
    if (!code) return;

    const since = this._heldAt.get(code) || Date.now();
    const remain = Math.max(1, holdMs - (Date.now() - since));
    this._armHold(step, code, remain);
  },

  _remember(event) {
    if (this.bufferMs <= 0) return;

    const now = Date.now();
    this._recent = this._recent.filter(item => now - item.at <= this.bufferMs);
    this._recent.push({ event, at: now });
    if (this._recent.length > 8) this._recent.shift();
  },

  // 后续最多 count 步（启动轴末尾会自动衔接循环轴开头）
  _peekSteps(count) {
    const out = [];
    let phase = this.phase;
    let list = this.steps;
    let i = this.index + 1;

    while (out.length < count) {
      if (i < list.length) {
        out.push(list[i]);
        i += 1;
        continue;
      }
      if (phase === PHASES.STARTUP && this.loopSteps.length) {
        phase = PHASES.LOOP;
        list = this.loopSteps;
        i = 0;
        continue;
      }
      break;
    }
    return out;
  },

  _isPreInput(event) {
    if (this.bufferMs <= 0) return false;

    const upcoming = this._peekSteps(3);
    for (let i = 0; i < upcoming.length; i += 1) {
      const step = upcoming[i];
      if (!step || step.advance === 'auto') continue;
      if (event.teamSlot) {
        if (teamSlotOfStep(step, this.team) === event.teamSlot) return true;
        continue;
      }
      if (this._matches(step, event)) return true;
    }
    return false;
  },

  _consumeBuffer() {
    if (this.bufferMs <= 0 || this.state !== STATES.RUNNING) return;

    const step = this._current();
    if (!step || step.advance === 'auto') return;
    // 重击步骤交给 _maybeChainHeld 处理（需要判断是否仍按住）
    if (step.action === 'heavy') return;

    const stepSlot = teamSlotOfStep(step, this.team);
    const now = Date.now();
    const hit = this._recent.some(item => {
      if (now - item.at > this.bufferMs) return false;
      if (item.event && item.event.teamSlot) {
        return stepSlot > 0 && stepSlot === item.event.teamSlot;
      }
      return this._matches(step, item.event);
    });
    if (!hit) return;

    this._recent = [];
    this._advance(true, { buffered: true });
  },

  // 键鼠来源失焦/断开时清除其状态，但不丢失独立 SDL 手柄输入。
  resetKeyboardInputs() {
    const keyboardCode = code => typeof code === 'string' && !code.startsWith('pad:');
    for (const code of this._held) {
      if (!keyboardCode(code)) continue;
      this._held.delete(code);
      this._heldAt.delete(code);
    }
    if (keyboardCode(this._holdPending?.code)) this._clearHold();
    if (keyboardCode(this._normalRepeat?.event?.code)) this._clearNormalRepeat();
    if (keyboardCode(this._normalRepeatBlockedHold)) this._normalRepeatBlockedHold = null;
    this._recent = this._recent.filter(item => item.event?.code?.startsWith('pad:'));
  },

  _cancelHold(code) {
    if (!this._holdPending || this._holdPending.code !== code) return;
    const { step, holdMs } = this._holdPending;
    this._clearHold();
    this._warnShortHold(step, holdMs);
  },

  _clearHold() {
    clearTimeout(this._holdTimer);
    this._holdTimer = null;
    this._holdPending = null;
  }
};

module.exports = ENGINE_METHODS;
