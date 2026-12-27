'use strict';
const Settings = require('./settings');
const { normalizeSteps } = require('./axis-runtime');

let padHint = null;
function displaySteps(raw, team, keymap) {
  const list = normalizeSteps(raw, team, keymap);
  if (padHint) for (const step of list) {
    const pad = padHint(step, team);
    if (pad) step.pad = pad;
  }
  return list;
}

function sanitizeAxis(axis) {
  if (!axis || typeof axis !== 'object') return null;

  const team = Array.isArray(axis.team) ? axis.team.slice(0, 3).map(String) : [];
  const keymap = (Settings.get() || {}).keymap;
  const rawSettings = axis.settings && typeof axis.settings === 'object' ? axis.settings : {};

  // v3 双段; 旧数据只有 steps 时全部视为循环轴
  const startupRaw = Array.isArray(axis.startupSteps) ? axis.startupSteps : [];
  const loopRaw = Array.isArray(axis.loopSteps)
    ? axis.loopSteps
    : (Array.isArray(axis.steps) ? axis.steps : []);

  return {
    name: String(axis.name || '当前轴').slice(0, 60),
    team,
    // 补全 input / duration, 让悬浮窗键帽与状态机共用同一份数据
    startupSteps: displaySteps(startupRaw, team, keymap),
    loopSteps: displaySteps(loopRaw, team, keymap),
    // 轴级循环开关（旧数据默认 true）
    loop: axis.loop !== false,
    // v4: 变量 / 具名条件 / 循环轮数
    variables: axis.variables && typeof axis.variables === 'object' ? axis.variables : {},
    conditions: Array.isArray(axis.conditions) ? axis.conditions : [],
    loopCount: Number.isFinite(axis.loopCount) ? Math.min(Math.max(axis.loopCount, 0), 99) : 0,
    // 目标轴长（秒）: 悬浮窗状态条显示「已用 / 目标」, 0 = 按实际全长
    targetLength: Number.isFinite(axis.targetLength)
      ? Math.min(Math.max(axis.targetLength, 0), 120)
      : 0,
    // 轴级播放覆盖透传给状态机; null = 跟随全局设置
    settings: {
      timeoutSec: Number.isFinite(rawSettings.timeoutSec)
        ? Math.min(Math.max(rawSettings.timeoutSec, 0), 60)
        : null,
      ignoreMismatch: typeof rawSettings.ignoreMismatch === 'boolean'
        ? rawSettings.ignoreMismatch
        : null,
      advanceOnMismatch: typeof rawSettings.advanceOnMismatch === 'boolean'
        ? rawSettings.advanceOnMismatch
        : null,
      scale: Number.isFinite(rawSettings.scale)
        ? Math.min(Math.max(rawSettings.scale, 0.5), 1.5)
        : null,
      pointerRatio: Number.isFinite(rawSettings.pointerRatio)
        ? Math.min(Math.max(rawSettings.pointerRatio, 0.2), 0.4)
        : null
    }
  };
}

module.exports = { sanitizeAxis, setPadHint: fn => { padHint = fn; } };
