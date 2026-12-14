/* ============================================================
 * 播放状态机 · 状态常量
 *
 * 供 axis-runtime.js 与执行引擎 / 控制 / v4 模块共用，避免循环依赖。
 * ============================================================ */

'use strict';

const STATES = {
  IDLE: 'idle',
  ARMED: 'armed',
  RUNNING: 'running',
  PAUSED: 'paused',
  FINISHED: 'finished'
};

const MODES = {
  INPUT: 'input',   // 只读监听 + 按键匹配
  TIMED: 'timed'    // 安全模式: 按步骤时长自动推进
};

// 两阶段: 启动轴只走一遍 → 循环轴循环播放
const PHASES = {
  STARTUP: 'startup',
  LOOP: 'loop'
};

module.exports = { STATES, MODES, PHASES };
