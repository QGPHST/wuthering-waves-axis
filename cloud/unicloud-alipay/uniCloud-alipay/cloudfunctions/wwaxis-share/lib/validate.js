/* WWAxis S7 · 分享负载严格校验（S2 validate.js 的等价 CommonJS 实现）
 * 信封 → Base64 → UTF-8 → JSON → v3 紧凑结构；拒绝未知键、超限数组与越界引用。
 * ============================================================ */

'use strict';

const { TextDecoder } = require('util');
const { invalid } = require('./http');

const MAX_STEPS = 200;
const MAX_TEAM = 3;
const MAX_HINT = 60;
const MAX_NOTE = 200;
const MAX_VARIABLES = 32;
const MAX_CONDITIONS = 32;
const MAX_SET_VAR = 8;
const MAX_LOOP_COUNT = 99;
const MAX_DEPTH = 8;

const ID_RE = /^[A-Za-z0-9_-]{1,40}$/;
const VARIANT_RE = /^[a-z0-9-]{1,40}$/;
const NAME_RE = /^[A-Za-z_\u4e00-\u9fa5][\w\u4e00-\u9fa5-]{0,23}$/;
const MODE_RE = /^[a-z0-9-]{1,20}$/;
const BASE_INPUT = '(?:Key[A-Z]|Digit[0-9]|Numpad[0-9]|F(?:[1-9]|1[0-2])|Mouse[0-4]|' +
  'Space|Enter|Escape|Tab|ShiftLeft|ShiftRight|ControlLeft|ControlRight|AltLeft|AltRight)';
const INPUT_RE = new RegExp('^(?:(?:Ctrl|Shift|Alt)\\+)?' + BASE_INPUT + '$');

const ACTION_CODES = new Set(['n', 'h', 'd', 'j', 'E', 'A', 'q', 'Q']);
const OPS = new Set(['eq', 'neq', 'gt', 'gte', 'lt', 'lte', 'truthy', 'falsy']);
const EXTRA_KEYS = new Set(['c', 'h', 'k', 'm', 'a', 'd', 'p', 'q', 'v']);
const SETTING_KEYS = new Set(['to', 'ig', 'av', 'cm', 'sc', 'pr']);
const ENVELOPE_KEYS = new Set(['schema', 'payload']);
const TOP_V3 = new Set(['v', 't', 'u', 's', 'x', 'y', 'g', 'i', 'V', 'C', 'L', 'l']);

function fail() { throw invalid(); }
function isObject(value) { return value !== null && typeof value === 'object' && !Array.isArray(value); }
function isFiniteNumber(value) { return typeof value === 'number' && Number.isFinite(value); }
function isInt(value) { return Number.isInteger(value); }
function isText(value, max) { return typeof value === 'string' && value.length <= max; }
function isInput(value) { return typeof value === 'string' && INPUT_RE.test(value); }
function isInputValue(value) {
  if (isInput(value)) return true;
  return Array.isArray(value) && value.length >= 1 && value.length <= 3 && value.every(isInput);
}
function isPrimitive(value) {
  return typeof value === 'boolean' || isFiniteNumber(value) || isText(value, 60);
}
function onlyKeys(obj, allowed, required) {
  const keys = Object.keys(obj);
  if (keys.length > allowed.size) return false;
  if (keys.some(key => !allowed.has(key))) return false;
  return (required || []).every(key => key in obj);
}

// 深度上限：解析后的任意嵌套都不超过 8 层
function depthWithin(root) {
  const stack = [[root, 1]];
  while (stack.length) {
    const pair = stack.pop();
    const value = pair[0];
    const depth = pair[1];
    if (depth > MAX_DEPTH) return false;
    if (Array.isArray(value)) {
      value.forEach(item => {
        if (item && typeof item === 'object') stack.push([item, depth + 1]);
      });
    } else if (isObject(value)) {
      Object.keys(value).forEach(key => {
        const item = value[key];
        if (item && typeof item === 'object') stack.push([item, depth + 1]);
      });
    }
  }
  return true;
}

function isVariables(value) {
  if (!isObject(value)) return false;
  const keys = Object.keys(value);
  if (keys.length > MAX_VARIABLES) return false;
  return keys.every(key => NAME_RE.test(key) && isPrimitive(value[key]));
}

function isInlineCondition(value) {
  if (!isObject(value) || !onlyKeys(value, new Set(['var', 'op', 'value']), ['var'])) return false;
  if (!NAME_RE.test(value.var)) return false;
  if (value.op !== undefined && !OPS.has(value.op)) return false;
  return value.value === undefined || isPrimitive(value.value);
}

function isConditionRef(value) {
  if (typeof value === 'string') return NAME_RE.test(value);
  return isInlineCondition(value);
}

function isSetVar(value) {
  if (Array.isArray(value)) {
    return value.length >= 1 && value.length <= MAX_SET_VAR && value.every(isSetVar);
  }
  if (!isObject(value) || !onlyKeys(value, new Set(['name', 'value']), ['name'])) return false;
  return NAME_RE.test(value.name) && (value.value === undefined || isPrimitive(value.value));
}

function isConditions(value) {
  if (!Array.isArray(value) || value.length > MAX_CONDITIONS) return false;
  const seen = new Set();
  return value.every(item => {
    if (!isObject(item) || !onlyKeys(item, new Set(['name', 'var', 'op', 'value']), ['name', 'var'])) return false;
    if (!NAME_RE.test(item.name) || seen.has(item.name)) return false;
    seen.add(item.name);
    if (!NAME_RE.test(item.var)) return false;
    if (item.op !== undefined && !OPS.has(item.op)) return false;
    return item.value === undefined || isPrimitive(item.value);
  });
}

function isStep(comp, teamSize) {
  if (!Array.isArray(comp) || comp.length < 2 || comp.length > 5) return false;
  const type = comp[0];
  if (type === 'S') {
    if (comp.length > 3) return false;
    if (!isInt(comp[1]) || comp[1] < 0 || comp[1] >= teamSize) return false;
    return comp.length < 3 || isInputValue(comp[2]);
  }
  if (type === 'N') {
    if (comp.length > 3) return false;
    if (!isText(comp[1], MAX_NOTE)) return false;
    return comp.length < 3 || isInputValue(comp[2]);
  }
  if (type === 'K') {
    if (comp.length < 3) return false;
    const index = comp[1];
    if (index !== null && (!isInt(index) || index < 0 || index >= teamSize)) return false;
    if (!ACTION_CODES.has(comp[2])) return false;
    // 无自定义键时形态键写到第 5 位，JSON 会把空位序列化为 null
    if (comp.length >= 4 && comp[3] !== null && !isInputValue(comp[3])) return false;
    return comp.length < 5 || (typeof comp[4] === 'string' && VARIANT_RE.test(comp[4]));
  }
  return false;
}

function isExtra(item) {
  if (item === 0) return true;
  if (!isObject(item) || !onlyKeys(item, EXTRA_KEYS)) return false;
  if (item.c !== undefined && !(typeof item.c === 'string' && ID_RE.test(item.c))) return false;
  if (item.h !== undefined && !isText(item.h, MAX_HINT)) return false;
  if (item.k !== undefined && !(typeof item.k === 'string' && VARIANT_RE.test(item.k))) return false;
  if (item.m !== undefined && !(isFiniteNumber(item.m) && item.m >= 0 && item.m <= 2000)) return false;
  if (item.a !== undefined && item.a !== 1) return false;
  if (item.d !== undefined && !(isFiniteNumber(item.d) && item.d >= 0 && item.d <= 60)) return false;
  if (item.p !== undefined && !(typeof item.p === 'string' && NAME_RE.test(item.p))) return false;
  if (item.q !== undefined && !isConditionRef(item.q)) return false;
  if (item.v !== undefined && !isSetVar(item.v)) return false;
  return true;
}

function checkExtras(list, steps) {
  if (!Array.isArray(list) || list.length > MAX_STEPS || list.length > steps.length) fail();
  list.forEach(item => {
    if (!isExtra(item)) fail();
  });
  // 队外角色（不在 t 中）必须由附加字段携带原始 ID，否则导入端无法还原
  steps.forEach((comp, i) => {
    if (comp[0] !== 'K' || comp[1] !== null) return;
    const extra = list[i];
    if (!extra || typeof extra !== 'object' || typeof extra.c !== 'string') fail();
  });
  return true;
}

function isSettings(value) {
  if (!isObject(value) || !onlyKeys(value, SETTING_KEYS)) return false;
  if (value.to !== undefined && !(isFiniteNumber(value.to) && value.to >= 0 && value.to <= 60)) return false;
  if (value.ig !== undefined && typeof value.ig !== 'boolean') return false;
  if (value.av !== undefined && typeof value.av !== 'boolean') return false;
  if (value.sc !== undefined && !(isFiniteNumber(value.sc) && value.sc >= 0.5 && value.sc <= 1.5)) return false;
  if (value.pr !== undefined && !(isFiniteNumber(value.pr) && value.pr >= 0.2 && value.pr <= 0.4)) return false;
  if (value.cm !== undefined) {
    if (!isObject(value.cm)) return false;
    const entries = Object.entries(value.cm);
    if (entries.length > MAX_TEAM) return false;
    if (!entries.every(entry => ID_RE.test(entry[0]) && typeof entry[1] === 'string' && MODE_RE.test(entry[1]))) {
      return false;
    }
  }
  return true;
}

function checkTeam(value) {
  if (!Array.isArray(value) || value.length > MAX_TEAM) fail();
  if (!value.every(id => typeof id === 'string' && ID_RE.test(id))) fail();
  return value.length;
}

function checkSegment(value, teamSize) {
  if (!Array.isArray(value) || value.length > MAX_STEPS) fail();
  value.forEach(comp => {
    if (!isStep(comp, teamSize)) fail();
  });
  return value;
}

function validateRoot(root) {
  if (!isObject(root) || !depthWithin(root)) fail();
  if (root.v !== 3 || !onlyKeys(root, TOP_V3, ['v', 't', 's'])) fail();

  const teamSize = checkTeam(root.t);
  const loop = checkSegment(root.s, teamSize);
  if (root.x !== undefined) checkExtras(root.x, loop);

  const startup = checkSegment(root.u, teamSize);
  if (root.y !== undefined) checkExtras(root.y, startup);

  if (root.g !== undefined && !isSettings(root.g)) fail();
  if (root.i !== undefined && root.i !== 'game' && root.i !== 'action') fail();
  if (root.V !== undefined && !isVariables(root.V)) fail();
  if (root.C !== undefined && !isConditions(root.C)) fail();
  if (root.L !== undefined && !(isInt(root.L) && root.L >= 0 && root.L <= MAX_LOOP_COUNT)) fail();
  if (root.l !== undefined && typeof root.l !== 'boolean') fail();
  return { version: 3 };
}

function validatePayload(base64) {
  if (typeof base64 !== 'string' || !base64 || base64.length % 4 !== 0) fail();
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(base64)) fail();

  let bytes;
  try {
    bytes = Buffer.from(base64, 'base64');
  } catch (err) {
    fail();
  }
  if (!bytes || !bytes.length) fail();

  // 严格 UTF-8：拒绝非法字节序列
  let text;
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch (err) {
    fail();
  }

  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch (err) {
    fail();
  }
  return validateRoot(parsed);
}

// 信封：{"schema":1,"payload":"..."}，多余字段一律拒绝
function readPayloadField(data) {
  if (!isObject(data) || !onlyKeys(data, ENVELOPE_KEYS, ['schema', 'payload'])) fail();
  if (data.schema !== 1) fail();
  if (typeof data.payload !== 'string' || !data.payload) fail();
  validatePayload(data.payload);
  return data.payload;
}

module.exports = {
  MAX_STEPS,
  MAX_TEAM,
  validatePayload,
  readPayloadField
};
