/* ============================================================
 * 鸣潮可视化排轴器 · 按键匹配与步骤标准化
 *
 * 从 desktop/axis-runtime.js 拆出（1.1.3 性能与数据）:
 *   - 默认键位表 / 自定义键位归一化
 *   - 步骤补全（时长 / 键帽 / 提示）
 *   - 输入规格解析与匹配（含组合键）
 *
 * 纯函数、零依赖，可在 Node 下直接单测，也可被主进程与测试共用。
 * ============================================================ */

'use strict';

const MAX_STEPS = 200;
const MIN_DURATION = 0.1;
const MAX_DURATION = 60;
const WARN_COOLDOWN_MS = 400;

const ACTION_DURATION = {
  normal: 0.2,
  heavy: 0.3,
  dodge: 0.3,
  jump: 0.3,
  resonance: 1.6,
  echo: 0.1,
  assist: 1.2,
  ultimate: 2.8
};
const STEP_DURATION = { switch: 0.5, note: 0.5 };

// 与 js/axis-file.js 保持一致的键名白名单
const BASE_INPUT = '(?:Key[A-Z]|Digit[0-9]|Numpad[0-9]|F(?:[1-9]|1[0-2])|' +
  'Mouse[0-4]|Space|Enter|Escape|Tab|ShiftLeft|ShiftRight|ControlLeft|ControlRight|AltLeft|AltRight)';
const INPUT_RE = new RegExp('^(?:(?:Ctrl|Shift|Alt)\\+)?' + BASE_INPUT + '$');

const INPUT_LABEL = {
  Mouse0: 'LMB', Mouse1: 'MMB', Mouse2: 'RMB', Mouse3: '侧键1', Mouse4: '侧键2',
  Space: '空格', Enter: 'Enter', Escape: 'Esc', Tab: 'Tab'
};

// P3: 默认可自定义键位（设置 → 键位）
const DEFAULT_KEYMAP = {
  normal: 'Mouse0',
  heavy: 'Mouse0',
  resonance: 'KeyE',
  echo: 'KeyQ',
  ultimate: 'KeyR',
  assist: '',                    // 协奏默认无独立按键
  switch: ['Digit1', 'Digit2', 'Digit3'],
  note: 'F10'
};

// 只用按住不判"按错"的修饰键
const MODIFIER_CODES = new Set([
  'ShiftLeft', 'ShiftRight', 'ControlLeft', 'ControlRight', 'AltLeft', 'AltRight'
]);

/* ---------- 小工具 ---------- */

function isInput(value) {
  return typeof value === 'string' && INPUT_RE.test(value);
}

function normalizeKeymap(raw) {
  const map = raw && typeof raw === 'object' ? raw : {};
  const pick = (value, fallback) => {
    if (value === '') return '';
    return isInput(value) ? value : fallback;
  };

  const switches = Array.isArray(map.switch) ? map.switch : [];

  return {
    normal: pick(map.normal, DEFAULT_KEYMAP.normal),
    heavy: pick(map.heavy, DEFAULT_KEYMAP.heavy),
    resonance: pick(map.resonance, DEFAULT_KEYMAP.resonance),
    echo: pick(map.echo, DEFAULT_KEYMAP.echo),
    ultimate: pick(map.ultimate, DEFAULT_KEYMAP.ultimate),
    assist: pick(map.assist, DEFAULT_KEYMAP.assist),
    switch: [0, 1, 2].map(i => pick(switches[i], DEFAULT_KEYMAP.switch[i])),
    note: pick(map.note, DEFAULT_KEYMAP.note)
  };
}

function clampNumber(value, min, max, fallback) {
  return Number.isFinite(value) ? Math.min(Math.max(value, min), max) : fallback;
}

function teamSlot(team, charId) {
  return Array.isArray(team) ? team.indexOf(charId) + 1 : 0;
}

// 当前步骤若是切人, 返回目标槽位（1~3）, 否则 0
function teamSlotOfStep(step, team) {
  return step && step.type === 'switch' ? teamSlot(team, step.to) : 0;
}

function labelOf(input) {
  if (INPUT_LABEL[input]) return INPUT_LABEL[input];
  return String(input).split('+').map(part => {
    if (INPUT_LABEL[part]) return INPUT_LABEL[part];
    if (/^Key[A-Z]$/.test(part)) return part.slice(3);
    if (/^Digit[0-9]$/.test(part)) return part.slice(5);
    if (/^Numpad[0-9]$/.test(part)) return 'Num' + part.slice(6);
    if (part === 'ControlLeft' || part === 'ControlRight') return 'Ctrl';
    if (part === 'ShiftLeft' || part === 'ShiftRight') return 'Shift';
    if (part === 'AltLeft' || part === 'AltRight') return 'Alt';
    return part;
  }).join('+');
}

function formatInputLabel(input) {
  const list = Array.isArray(input) ? input : (input ? [input] : []);
  return list.map(labelOf).filter(Boolean).join(' / ');
}

/* ---------- 默认键位 / 步骤补全 ---------- */

function defaultInput(step, team) {
  if (!step) return '';
  if (step.type === 'skill') {
    switch (step.action) {
      case 'normal':
      case 'heavy':      return 'Mouse0';
      case 'dodge':      return ['ShiftLeft', 'Mouse2'];  // 闪避：Shift 或鼠标右键
      case 'jump':       return 'Space';   // 跳跃：空格
      case 'resonance':  return 'KeyE';
      case 'echo':       return 'KeyQ';
      case 'ultimate':   return 'KeyR';
      case 'assist':     return '';
      default:           return 'Mouse0'; // 未知动作按普攻处理
    }
  }
  if (step.type === 'switch') {
    const slot = teamSlot(team, step.to);
    return slot > 0 ? 'Digit' + slot : '';
  }
  if (step.type === 'note') return 'F10'; // 手动推进一步
  return '';
}

// 当前键位映射下该步骤"应该"用的键
function mappedInput(step, team, keymap) {
  const map = keymap || DEFAULT_KEYMAP;
  if (!step) return '';

  if (step.type === 'skill') {
    return typeof map[step.action] === 'string' ? map[step.action] : '';
  }
  if (step.type === 'switch') {
    const slot = teamSlot(team, step.to);
    const list = Array.isArray(map.switch) ? map.switch : DEFAULT_KEYMAP.switch;
    return slot > 0 && typeof list[slot - 1] === 'string' ? list[slot - 1] : '';
  }
  if (step.type === 'note') {
    return typeof map.note === 'string' ? map.note : DEFAULT_KEYMAP.note;
  }
  return '';
}

// 步骤里存的是 input: 与出厂默认相同的键位跟随设置实时替换,
// 用户显式设过别的键（不等于默认）则保留
function pickInput(step, team, keymap) {
  const fallback = defaultInput(step, team);
  const mapped = mappedInput(step, team, keymap);
  const retarget = value => (value === fallback && isInput(mapped) ? mapped : value);

  if (Array.isArray(step.inputs)) {
    const list = step.inputs.filter(isInput).slice(0, 3).map(retarget);
    if (list.length) return { inputs: list };
  }
  if (isInput(step.input)) return { input: retarget(step.input) };

  if (isInput(mapped)) return { input: mapped };
  // 闪避默认 Shift / 鼠标右键，两个键都写入 inputs
  if (Array.isArray(fallback)) {
    const list = fallback.filter(isInput).slice(0, 3);
    if (list.length > 1) return { inputs: list };
    if (list.length === 1) return { input: list[0] };
    return {};
  }
  return fallback ? { input: fallback } : {};
}

// v4: action + params 写法先扁平化；条件 / 锚点 / 变量写入原样保留给状态机
const STEP_PARAM_KEYS = ['duration', 'holdMs', 'hint', 'input', 'inputs', 'anchor', 'condition', 'setVar', 'variant'];

function flattenParams(step) {
  if (!step || !step.params || typeof step.params !== 'object') return step;
  const flat = Object.assign({}, step);
  STEP_PARAM_KEYS.forEach(key => {
    if (step.params[key] !== undefined) flat[key] = step.params[key];
  });
  return flat;
}

function stepExtras(step) {
  const out = {};
  if (typeof step.anchor === 'string' && step.anchor) out.anchor = step.anchor;
  if (step.condition !== undefined && step.condition !== null) out.condition = step.condition;
  if (step.setVar !== undefined && step.setVar !== null) out.setVar = step.setVar;
  return out;
}

function normalizeStep(step, team, keymap) {
  if (!step || typeof step !== 'object') return null;
  step = flattenParams(step);
  const extras = stepExtras(step);

  if (step.type === 'note') {
    return Object.assign({
      type: 'note',
      text: String(step.text == null ? '' : step.text).slice(0, 200),
      hint: String(step.hint == null ? '' : step.hint).slice(0, 60),
      advance: step.advance === 'auto' ? 'auto' : 'manual',
      duration: clampNumber(step.duration, 0, MAX_DURATION, STEP_DURATION.note)
    }, step.advance === 'auto' ? {} : pickInput(step, team, keymap), extras);
  }

  if (step.type === 'switch') {
    return Object.assign({
      type: 'switch',
      to: String(step.to || ''),
      hint: String(step.hint == null ? '' : step.hint).slice(0, 60),
      duration: clampNumber(step.duration, 0, MAX_DURATION, STEP_DURATION.switch)
    }, pickInput(step, team, keymap), extras);
  }

  // 旧布兰特强化技能曾登记成重击，直接播放旧轴时也迁移。
  if (step.charId === 'brant' && step.action === 'heavy' && step.variant === 'enhanced-heavy') {
    step = { ...step, action: 'resonance', variant: 'enhanced-resonance' };
    if (step.input === 'Mouse0') delete step.input;
    if (Array.isArray(step.inputs) && step.inputs.length === 1 &&
        step.inputs[0] === 'Mouse0') delete step.inputs;
  }
  const action = ACTION_DURATION[step.action] ? step.action : 'normal';
  // 形态仅供悬浮窗显示，按键与计时仍取基础动作。
  if (action === step.action && typeof step.variant === 'string' && /^[a-z0-9-]{1,40}$/.test(step.variant)) {
    extras.variant = step.variant;
  }
  return Object.assign({
    type: 'skill',
    charId: String(step.charId || ''),
    action,
    duration: clampNumber(step.duration, 0, MAX_DURATION, ACTION_DURATION[action]),
    // 角色差异: 个别重击需要更长按住（蓄力二段等）, 0 = 用全局阈值
    holdMs: clampNumber(step.holdMs, 0, 2000, 0),
    // 无法自动判断的前置条件 / 操作提示, 悬浮窗等待时显示
    hint: String(step.hint == null ? '' : step.hint).slice(0, 60)
  }, pickInput(step, team, keymap), extras);
}

function normalizeSteps(steps, team, keymap) {
  if (!Array.isArray(steps)) return [];
  return steps.slice(0, MAX_STEPS)
    .map(step => normalizeStep(step, team, keymap))
    .filter(Boolean);
}

function expectedInputs(step) {
  if (!step) return [];
  if (Array.isArray(step.inputs) && step.inputs.length) return step.inputs;
  if (step.input) return [step.input];
  return [];
}

// 两个解放收尾虽用 ultimate 图标，但已明确指定单独的平 A 输入。
function isExplicitNormalFinisher(step) {
  const flat = flattenParams(step);
  if (!flat || flat.type !== 'skill' || flat.action !== 'ultimate' ||
      flat.advance === 'auto' || flat.holdMs > 0) return false;
  const inputs = expectedInputs(flat);
  return inputs.length === 1 && inputs[0] === 'Mouse0' &&
    ((flat.charId === 'carlotta' && flat.variant === 'ultimate2') ||
     (flat.charId === 'augusta' && flat.variant === 'ultimate3'));
}

function splitSpec(spec) {
  const parts = String(spec).split('+');
  return {
    code: parts.pop(),
    ctrl: parts.includes('Ctrl'),
    shift: parts.includes('Shift'),
    alt: parts.includes('Alt')
  };
}

// 组合键要求修饰键同时按下；未要求的修饰键不参与判定
function matchesInput(expected, event) {
  return expected.some(spec => {
    const want = splitSpec(spec);
    if (want.code !== event.code) return false;
    if (want.ctrl && !event.ctrlKey) return false;
    if (want.shift && !event.shiftKey) return false;
    if (want.alt && !event.altKey) return false;
    return true;
  });
}

module.exports = {
  MAX_STEPS,
  MIN_DURATION,
  MAX_DURATION,
  WARN_COOLDOWN_MS,
  ACTION_DURATION,
  STEP_DURATION,
  INPUT_RE,
  INPUT_LABEL,
  DEFAULT_KEYMAP,
  MODIFIER_CODES,
  isInput,
  normalizeKeymap,
  clampNumber,
  teamSlot,
  teamSlotOfStep,
  labelOf,
  formatInputLabel,
  defaultInput,
  mappedInput,
  pickInput,
  normalizeStep,
  normalizeSteps,
  expectedInputs,
  isExplicitNormalFinisher,
  splitSpec,
  matchesInput
};
