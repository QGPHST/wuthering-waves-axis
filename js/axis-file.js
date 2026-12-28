/* ============================================================
 * 鸣潮可视化排轴器 · .wwaxis 轴文件
 *
 * 职责:
 *   1. 统一 schema（format/version 4，兼容读取 v1–v3）
 *   2. 双段结构: startupSteps（启动轴，只打一遍）
 *                loopSteps（循环轴，循环播放）
 *   3. 步骤补全：input（默认键位）/ duration / v4 条件与锚点
 *   4. 导入校验：拒绝非法文件，旧版自动迁移到 v4
 *   5. 分享数据迁移：旧分享链接补默认键位
 *   6. v4 反向降级导出（downgrade → v3）
 *
 * 纯逻辑模块，不依赖 DOM；依赖 getChar() 校验角色 ID。
 * v4 扩展字段的规范化 / 求值在 js/axis-v4.js（AxisV4）。
 * ============================================================ */

const AxisFile = (function () {
  'use strict';

  const FORMAT = 'wwaxis';
  const VERSION = 4;
  const MAX_BYTES = 512 * 1024;   // 单个文件上限 512KB
  const MAX_STEPS = 200;          // 每段上限
  const MAX_NAME = 60;

  const ACTIONS = ['normal', 'heavy', 'dodge', 'jump', 'resonance', 'echo', 'assist', 'ultimate'];

  // 与 js/simulator.js 的耗时保持一致（仅用于文件内 duration 默认值）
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

  // 键名白名单：字母 / 数字 / 功能键 / 鼠标 / 修饰键，支持 Ctrl+KeyE 组合
  const BASE_INPUT = '(?:Key[A-Z]|Digit[0-9]|Numpad[0-9]|F(?:[1-9]|1[0-2])|' +
    'Mouse[0-4]|Space|Enter|Escape|Tab|ShiftLeft|ShiftRight|ControlLeft|ControlRight|AltLeft|AltRight)';
  const INPUT_RE = new RegExp('^(?:(?:Ctrl|Shift|Alt)\\+)?' + BASE_INPUT + '$');

  const INPUT_LABEL = {
    Mouse0: 'LMB', Mouse1: 'MMB', Mouse2: 'RMB', Mouse3: '侧键1', Mouse4: '侧键2',
    Space: '空格'
  };

  /* ---------- 小工具 ---------- */

  function clampNumber(value, min, max, fallback) {
    return Number.isFinite(value) ? Math.min(Math.max(value, min), max) : fallback;
  }

  function byteLength(text) {
    try {
      if (typeof Blob === 'function') return new Blob([text]).size;
      if (typeof Buffer !== 'undefined') return Buffer.byteLength(text, 'utf8');
    } catch {}
    return text.length;
  }

  function isInput(value) {
    return typeof value === 'string' && INPUT_RE.test(value);
  }

  function teamSlot(team, charId) {
    return Array.isArray(team) ? team.indexOf(charId) + 1 : 0;
  }

  function charExists(id) {
    try {
      return typeof getChar === 'function' && !!getChar(id);
    } catch {
      return false;
    }
  }

  /* ---------- 默认键位 ---------- */

  // 设计文档 5.3：步骤保存 input，而不是物理按键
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
        case 'assist':     return '';        // 协奏随切人自动触发，无独立按键
        default:           return 'Mouse0';  // 未知动作按普攻处理
      }
    }
    if (step.type === 'switch') {
      const slot = teamSlot(team, step.to);
      return slot > 0 ? 'Digit' + slot : '';
    }
    if (step.type === 'note') return 'F10'; // 手动推进一步（安全模式）
    return '';
  }

  // 保留合法 input / inputs，否则回退默认键位
  function pickInput(step, team) {
    if (Array.isArray(step.inputs)) {
      const list = step.inputs.filter(isInput).slice(0, 3);
      if (list.length) return { inputs: list };
    }
    if (isInput(step.input)) return { input: step.input };
    const fallback = defaultInput(step, team);
    // 闪避默认是两个键: Shift 或鼠标右键，任一命中都算
    if (Array.isArray(fallback)) {
      const list = fallback.filter(isInput).slice(0, 3);
      if (list.length > 1) return { inputs: list };
      if (list.length === 1) return { input: list[0] };
      return {};
    }
    return fallback ? { input: fallback } : {};
  }

  /* ---------- 步骤补全 ---------- */

  function normalizeStep(step, team, legacyKeys = false) {
    if (!step || typeof step !== 'object') return null;
    // 兼容 v4 的 action + params 写法: 先把 params 扁平化, 后续逻辑只认顶层字段
    if (typeof StepModel !== 'undefined') step = StepModel.flatten(step);
    const extras = typeof AxisV4 !== 'undefined' ? AxisV4.pickStepExtras(step) : {};

    if (step.type === 'note') {
      return Object.assign({
        type: 'note',
        text: String(step.text == null ? '' : step.text).slice(0, 200),
        hint: String(step.hint == null ? '' : step.hint).slice(0, 60),
        advance: step.advance === 'auto' ? 'auto' : 'manual',
        duration: clampNumber(step.duration, 0, 60, STEP_DURATION.note)
      }, step.advance === 'auto' ? {} : pickInput(step, team), extras);
    }

    if (step.type === 'switch') {
      return Object.assign({
        type: 'switch',
        to: String(step.to || ''),
        hint: String(step.hint == null ? '' : step.hint).slice(0, 60),
        duration: clampNumber(step.duration, 0, 60, STEP_DURATION.switch)
      }, pickInput(step, team), extras);
    }

    // 同按键多图标: variant 指向角色专属招式素材；命中时以该招式登记的基础动作为准
    // 双键兼容形态保留步骤自身声明且登记允许的基础动作（如共鸣技能（普攻）可为 normal 或 resonance）
    const extra = typeof getExtraSkillIcon === 'function' && typeof step.variant === 'string'
      ? getExtraSkillIcon(step.charId, step.variant) : null;
    const action = extra
      ? (Array.isArray(extra.actions) && extra.actions.includes(step.action) ? step.action : extra.action)
      : (ACTIONS.includes(step.action) ? step.action : 'normal');
    const normalized = Object.assign({}, step, { action });
    // 旧布兰特图标曾归入重击。迁移默认左键，保留其它自定义按键。
    if (step.charId === 'brant' && step.action === 'heavy' &&
        step.variant === 'enhanced-heavy' && action === 'resonance') {
      if (normalized.input === 'Mouse0') delete normalized.input;
      if (Array.isArray(normalized.inputs) && normalized.inputs.length === 1 &&
          normalized.inputs[0] === 'Mouse0') delete normalized.inputs;
    }

    // 旧版默认键位迁移: 共鸣解放曾默认 Q, 现在 Q 归声骸技能, 旧轴里的 Q 视为默认键
    if (legacyKeys && action === 'ultimate') {
      if (normalized.input === 'KeyQ') delete normalized.input;
      if (Array.isArray(normalized.inputs)) {
        const rest = normalized.inputs.filter(value => value !== 'KeyQ');
        if (rest.length) normalized.inputs = rest;
        else delete normalized.inputs;
      }
    }

    return Object.assign({
      type: 'skill',
      charId: String(step.charId || ''),
      action,
      duration: clampNumber(step.duration, 0, 60, ACTION_DURATION[action] || 1.2),
      // 角色差异: 重击长按阈值覆盖（0 = 用全局设置）
      holdMs: clampNumber(step.holdMs, 0, 2000, 0),
      // 无法自动判断的前置条件 / 操作提示
      hint: String(step.hint == null ? '' : step.hint).slice(0, 60)
    }, extra ? { variant: extra.key } : {}, pickInput(normalized, team), extras);
  }

  function normalizeSteps(steps, team, legacyKeys) {
    if (!Array.isArray(steps)) return [];
    return steps.slice(0, MAX_STEPS).map(step => normalizeStep(step, team, legacyKeys)).filter(Boolean);
  }

  /**
   * 从任意来源（v3 双段 / v1-v2 单段 / 旧草稿）提取两段步骤
   * - startupSteps / loopSteps 优先
   * - 旧 steps 一律视为循环轴
   */
  function splitSegments(source) {
    const data = source && typeof source === 'object' ? source : {};
    const hasSplit = data.startupSteps !== undefined || data.loopSteps !== undefined;
    const startup = Array.isArray(data.startupSteps) ? data.startupSteps : [];
    const loop = Array.isArray(data.loopSteps)
      ? data.loopSteps
      : (!hasSplit && Array.isArray(data.steps) ? data.steps : []);
    return { startup, loop };
  }

  /* ---------- 创建 / 序列化 ---------- */

  function create(data, options) {
    const source = data || {};
    const opts = options || {};
    const team = Array.isArray(source.team)
      ? source.team.filter(id => typeof id === 'string').slice(0, 3)
      : [];
    const segments = splitSegments(source);
    const settings = source.settings || {};
    const legacyKeys = opts.legacyKeys ?? (source.version < VERSION);

    const file = {
      format: FORMAT,
      version: VERSION,
      name: String(source.name || '未命名轴').trim().slice(0, MAX_NAME) || '未命名轴',
      team,
      startupSteps: normalizeSteps(segments.startup, team, legacyKeys),
      loopSteps: normalizeSteps(segments.loop, team, legacyKeys),
      loop: source.loop !== false,
      // v4: 变量 / 具名条件 / 循环轮数（0 = 无限循环）
      variables: typeof AxisV4 !== 'undefined' ? AxisV4.normalizeVariables(source.variables) : {},
      conditions: typeof AxisV4 !== 'undefined' ? AxisV4.normalizeConditions(source.conditions) : [],
      loopCount: typeof AxisV4 !== 'undefined' ? AxisV4.normalizeLoopCount(source.loopCount) : 0,
      settings: {
        pointerRatio: clampNumber(settings.pointerRatio, 0.2, 0.4, 0.3),
        scale: clampNumber(settings.scale, 0.8, 1.5, 1),
        // 轴级播放覆盖; null = 跟随设置里的全局值
        timeoutSec: Number.isFinite(settings.timeoutSec) ? Math.min(Math.max(settings.timeoutSec, 0), 60) : null,
        ignoreMismatch: typeof settings.ignoreMismatch === 'boolean' ? settings.ignoreMismatch : null,
        advanceOnMismatch: typeof settings.advanceOnMismatch === 'boolean' ? settings.advanceOnMismatch : null
      },
      created: Number.isFinite(source.created) ? source.created : Date.now()
    };

    if (typeof CharacterModes !== 'undefined' && settings.characterModes) {
      const modes = CharacterModes.normalize(settings.characterModes);
      if (Object.keys(modes).length) file.settings.characterModes = modes;
    }
    if (typeof opts.author === 'string' && opts.author.trim()) {
      file.author = opts.author.trim().slice(0, 30);
    } else if (typeof source.author === 'string' && source.author.trim()) {
      file.author = source.author.trim().slice(0, 30);
    }

    return file;
  }

  function serialize(axis) {
    return JSON.stringify(axis, null, 2);
  }

  // Windows 文件名非法字符 → 下划线
  function suggestFileName(name) {
    const base = String(name || '未命名轴')
      .replace(/[\\/:*?"<>|]/g, '_')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, MAX_NAME);
    return (base || '未命名轴') + '.wwaxis';
  }

  /* ---------- 校验 ---------- */

  function validateInputs(step) {
    if (step.inputs !== undefined) {
      if (!Array.isArray(step.inputs) || step.inputs.length < 1 || step.inputs.length > 3) {
        return 'inputs 必须是 1–3 个键名组成的数组';
      }
      if (!step.inputs.every(isInput)) return 'inputs 中含非白名单键名';
    }
    if (step.input !== undefined && !isInput(step.input)) {
      return 'input 不是白名单键名';
    }
    return null;
  }

  function validateStep(step, index, team, segmentLabel, acceptChar) {
    const at = (segmentLabel ? segmentLabel + ' ' : '') + `第 ${index + 1} 步`;
    if (!step || typeof step !== 'object') return at + '不是对象';

    if (typeof StepModel !== 'undefined') {
      const paramsError = StepModel.validateParams(step);
      if (paramsError) return at + ' ' + paramsError;
      step = StepModel.flatten(step);
    }

    if (!['skill', 'switch', 'note'].includes(step.type)) {
      return at + ' type 非法（仅 skill / switch / note）';
    }

    // v4 可选字段: anchor / condition / setVar
    if (typeof AxisV4 !== 'undefined') {
      const extrasErrors = [];
      AxisV4.pickStepExtras(step, extrasErrors);
      if (extrasErrors.length) return at + ' ' + extrasErrors[0];
    }

    if (step.type === 'skill') {
      if (!acceptChar(step.charId)) return at + '角色不存在: ' + step.charId;
      if (!ACTIONS.includes(step.action)) return at + ' action 非法: ' + step.action;
    }

    if (step.type === 'switch') {
      if (!acceptChar(step.to)) return at + '切人目标不存在: ' + step.to;
      if (teamSlot(team, step.to) < 1) return at + '切人目标不在队伍中: ' + step.to;
    }

    if (step.type === 'note' && typeof step.text !== 'string') {
      return at + ' text 必须是字符串';
    }

    const inputError = validateInputs(step);
    if (inputError) return at + ' ' + inputError;

    if (step.duration !== undefined && (!Number.isFinite(step.duration) || step.duration < 0 || step.duration > 60)) {
      return at + ' duration 必须在 0–60 秒';
    }

    if (step.holdMs !== undefined && (!Number.isFinite(step.holdMs) || step.holdMs < 0 || step.holdMs > 2000)) {
      return at + ' holdMs 必须在 0–2000 毫秒';
    }

    if (step.hint !== undefined && (typeof step.hint !== 'string' || step.hint.length > 60)) {
      return at + ' hint 必须是不超过 60 字的字符串';
    }

    if (step.variant !== undefined &&
      (typeof step.variant !== 'string' || !/^[a-z0-9-]{1,40}$/.test(step.variant))) {
      return at + ' variant 必须是由小写字母、数字或连字符组成的字符串';
    }

    return null;
  }

  // 校验一段步骤数组; 返回错误列表（空 = 合法）
  function validateSegment(list, label, team, errors, acceptChar) {
    if (list === undefined || list === null) return;
    if (!Array.isArray(list)) {
      errors.push(label + ' 必须是数组');
      return;
    }
    if (list.length > MAX_STEPS) {
      errors.push(label + ' 不能超过 ' + MAX_STEPS + ' 步');
      return;
    }
    list.forEach((step, i) => {
      const err = validateStep(step, i, team, label, acceptChar);
      if (err) errors.push(err);
    });
  }

  /**
   * 校验文件对象
   * @returns {{ok:boolean, axis?:object, missing?:string[], errors?:string[]}}
   */
  function validate(raw, options = {}) {
    const errors = [];
    const missing = new Set();
    // 仅编辑器读写允许合法角色包 ID 占位，仍逐项检查动作、键位与切人目标。
    function acceptChar(id) {
      if (typeof id !== 'string' || !id) return false;
      if (charExists(id)) return true;
      if (!options.allowMissing || !/^[a-z][a-z0-9-]{1,39}$/.test(id)) return false;
      missing.add(id);
      return true;
    }

    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
      return { ok: false, errors: ['文件内容不是 JSON 对象'] };
    }

    if (raw.format !== FORMAT) errors.push('format 必须为 "' + FORMAT + '"');
    if (![1, 2, 3, 4].includes(raw.version)) {
      errors.push('version 必须为 1 / 2 / 3 / 4');
    }

    // v4 根字段（v1–v3 缺省时由迁移器补齐，不报错）
    if (typeof AxisV4 !== 'undefined' && (raw.version === 4 || raw.variables !== undefined ||
      raw.conditions !== undefined || raw.loopCount !== undefined)) {
      AxisV4.validateRoot(raw, errors);
    }

    if (!Array.isArray(raw.team)) {
      errors.push('team 必须是数组');
    } else {
      if (raw.team.length < 1 || raw.team.length > 3) errors.push('team 必须包含 1–3 名角色');
      const seen = new Set();
      raw.team.forEach(id => {
        if (!acceptChar(id)) errors.push('未知角色: ' + id);
        else if (seen.has(id)) errors.push('队伍角色重复: ' + id);
        seen.add(id);
      });
    }

    const team = Array.isArray(raw.team) ? raw.team : [];

    // v3 双段 / v1-v2 单段（steps 视为循环轴）
    const hasSegments = raw.startupSteps !== undefined || raw.loopSteps !== undefined;
    if (hasSegments) {
      validateSegment(raw.startupSteps, 'startupSteps', team, errors, acceptChar);
      validateSegment(raw.loopSteps, 'loopSteps', team, errors, acceptChar);
      const startup = Array.isArray(raw.startupSteps) ? raw.startupSteps : [];
      const loop = Array.isArray(raw.loopSteps) ? raw.loopSteps : [];
      if (!startup.length && !loop.length) {
        const missingStartup = raw.startupSteps === undefined;
        const missingLoop = raw.loopSteps === undefined;
        if (missingStartup && missingLoop) {
          errors.push('缺少步骤数据：请提供 startupSteps（启动轴）或 loopSteps（循环轴），不走的那段写 []');
        } else if (missingStartup) {
          errors.push('启动轴缺失：请补上 startupSteps 字段；不需要开场就直接写 []');
        } else if (missingLoop) {
          errors.push('循环轴缺失：请补上 loopSteps 字段；只走一遍就直接写 []');
        } else {
          errors.push('启动轴与循环轴都是空的：至少给其中一段添加 1 步（开场填 startupSteps，重复填 loopSteps）');
        }
      }
    } else if (!Array.isArray(raw.steps)) {
      errors.push('steps 必须是数组（旧版）或提供 startupSteps / loopSteps');
    } else if (raw.steps.length < 1) {
      errors.push('steps 不能为空（至少 1 步）');
    } else if (raw.steps.length > MAX_STEPS) {
      errors.push('steps 不能超过 ' + MAX_STEPS + ' 步');
    } else {
      raw.steps.forEach((step, i) => {
        const err = validateStep(step, i, team, 'steps', acceptChar);
        if (err) errors.push(err);
      });
    }

    if (raw.loop !== undefined && typeof raw.loop !== 'boolean') {
      errors.push('loop 必须是布尔值');
    }

    if (raw.settings !== undefined) {
      if (!raw.settings || typeof raw.settings !== 'object' || Array.isArray(raw.settings)) {
        errors.push('settings 必须是对象');
      } else {
        const s = raw.settings;
        if (s.timeoutSec !== undefined && s.timeoutSec !== null &&
          (!Number.isFinite(s.timeoutSec) || s.timeoutSec < 0 || s.timeoutSec > 60)) {
          errors.push('settings.timeoutSec 必须是 0–60 秒或 null');
        }
        if (s.ignoreMismatch !== undefined && s.ignoreMismatch !== null &&
          typeof s.ignoreMismatch !== 'boolean') {
          errors.push('settings.ignoreMismatch 必须是布尔值或 null');
        }
        if (s.advanceOnMismatch !== undefined && s.advanceOnMismatch !== null &&
          typeof s.advanceOnMismatch !== 'boolean') {
          errors.push('settings.advanceOnMismatch 必须是布尔值或 null');
        }
      }
    }

    if (errors.length) return { ok: false, errors: errors.slice(0, 12) };
    return { ok: true, axis: create(raw, { legacyKeys: options.legacyKeys }), missing: [...missing] };
  }

  /**
   * 解析文件文本
   * @returns {{ok:boolean, axis?:object, missing?:string[], migrated?:boolean, errors?:string[]}}
   */
  function parse(text, options = {}) {
    if (typeof text !== 'string' || !text.trim()) {
      return { ok: false, errors: ['文件内容为空'] };
    }
    if (byteLength(text) > MAX_BYTES) {
      return { ok: false, errors: ['文件超过 512KB 上限'] };
    }

    let raw;
    try {
      raw = JSON.parse(text);
    } catch (err) {
      return { ok: false, errors: ['JSON 解析失败: ' + err.message] };
    }

    // 迁移器会覆盖版本号。先拒绝未知版本，避免未来版本的字段在保存时被丢弃。
    if (raw?.version !== undefined && ![1, 2, 3, VERSION].includes(raw.version)) {
      return { ok: false, errors: ['version 必须为 1 / 2 / 3 / 4'] };
    }
    // 旧版本先迁移到 v4，再走统一校验
    const migration = typeof AxisV4 !== 'undefined'
      ? AxisV4.migrate(raw)
      : { axis: raw, warnings: [] };
    const result = validate(migration.axis, { allowMissing: options.allowMissing, legacyKeys: (migration.from ?? raw?.version) < VERSION });
    if (!result.ok) return result;

    return {
      ok: true,
      axis: result.axis,
      missing: result.missing,
      migrated: Number(raw.version) !== VERSION,
      warnings: migration.warnings || []
    };
  }

  // v4 → v3 降级导出（旧客户端可读；条件字段会被丢弃）
  function downgrade(axis) {
    if (typeof AxisV4 === 'undefined') return { axis, warnings: [] };
    return AxisV4.downgrade(axis);
  }

  /* ---------- 分享数据 / 旧版迁移 ---------- */

  // 旧分享链接解出的 { team, steps, settings? } → 补默认键位与耗时
  // v3 分享解出 { team, startupSteps, loopSteps, settings? } 原样迁移
  function migrateShare(data) {
    if (!data || typeof data !== 'object') return null;
    const segments = splitSegments(data);
    return create({
      name: data.name || '分享轴',
      team: data.team || [],
      startupSteps: segments.startup,
      loopSteps: segments.loop,
      settings: data.settings,
      variables: data.variables,
      conditions: data.conditions,
      loopCount: data.loopCount,
      loop: data.loop !== false
    });
  }

  /* ---------- 键帽显示 ---------- */

  function labelOf(input) {
    if (INPUT_LABEL[input]) return INPUT_LABEL[input];
    const parts = String(input).split('+').map(part => {
      if (INPUT_LABEL[part]) return INPUT_LABEL[part];
      if (/^Key[A-Z]$/.test(part)) return part.slice(3);
      if (/^Digit[0-9]$/.test(part)) return part.slice(5);
      if (/^Numpad[0-9]$/.test(part)) return 'Num' + part.slice(6);
      if (/^F\d{1,2}$/.test(part)) return part;
      if (part === 'ControlLeft' || part === 'ControlRight') return 'Ctrl';
      if (part === 'ShiftLeft' || part === 'ShiftRight') return 'Shift';
      if (part === 'AltLeft' || part === 'AltRight') return 'Alt';
      return part;
    });
    return parts.join('+');
  }

  function formatInputLabel(input) {
    const list = Array.isArray(input) ? input : (input ? [input] : []);
    return list.map(labelOf).filter(Boolean).join(' / ');
  }

  return {
    FORMAT, VERSION, MAX_BYTES, MAX_STEPS,
    ACTIONS,
    defaultInput,
    normalizeStep, normalizeSteps,
    splitSegments,
    create, serialize, suggestFileName,
    validate, parse, downgrade,
    migrateShare,
    formatInputLabel,
    isInput
  };
})();
