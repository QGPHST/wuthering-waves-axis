/* ============================================================
 * 鸣潮可视化排轴器 · 手柄设置模型（CSP-4）
 * 纯逻辑：默认值与旧配置归一化、绑定解析/校验、冲突检测、
 * 保存增量、捕获状态机、测试面板状态归约、适配器状态归一化。
 * 无 DOM / 无存储 / 无 IPC。
 * ============================================================ */

const GamepadSettingsModel = (function () {
  'use strict';

  const SOURCES = ['keyboard', 'gamepad', 'auto', 'mixed'];
  const LEGENDS = ['auto', 'xbox', 'playstation'];
  const DEVICE_MODES = ['auto', 'xbox', 'playstation', 'unknown'];
  const MODIFIERS = ['lb', 'rb', 'lt', 'rt'];
  const CODES = ['south', 'east', 'west', 'north', 'back', 'start', 'ls', 'rs', 'lb', 'rb', 'up', 'right', 'down', 'left', 'lt', 'rt'];
  const BINDING_ACTIONS = ['normal', 'heavy', 'resonance', 'ultimate', 'echo', 'dodge', 'jump', 'note'];
  const DEFAULT_SWITCH = ['up', 'right', 'down'];
  const DEFAULT_BINDINGS = {
    normal: 'west', heavy: 'west', resonance: 'north', ultimate: 'rt', echo: 'lb+west',
    dodge: 'rb', jump: 'south', switch: DEFAULT_SWITCH.slice(), assist: '', note: ''
  };
  const DEFAULTS = { source: 'keyboard', legend: 'auto', device: 'auto', press: 0.3, release: 0.15, chordMs: 80, bindings: DEFAULT_BINDINGS };
  const ACTIONS = [
    { id: 'normal', zh: '普攻', en: 'Normal Attack' },
    { id: 'heavy', zh: '重击', en: 'Heavy Attack' },
    { id: 'resonance', zh: '共鸣技能', en: 'Resonance Skill' },
    { id: 'ultimate', zh: '共鸣解放', en: 'Resonance Liberation' },
    { id: 'echo', zh: '声骸', en: 'Echo Skill' },
    { id: 'dodge', zh: '闪避', en: 'Dodge' },
    { id: 'jump', zh: '跳跃', en: 'Jump' },
    { id: 'switch1', zh: '切换角色 1', en: 'Switch Character 1' },
    { id: 'switch2', zh: '切换角色 2', en: 'Switch Character 2' },
    { id: 'switch3', zh: '切换角色 3', en: 'Switch Character 3' },
    { id: 'note', zh: '手动确认（可选）', en: 'Manual Confirm (optional)' }
  ];
  const CODE_LABELS = {
    xbox: {
      south: 'A', east: 'B', west: 'X', north: 'Y', back: 'Back', start: 'Start', ls: 'LS', rs: 'RS',
      lb: 'LB', rb: 'RB', up: '↑', right: '→', down: '↓', left: '←', lt: 'LT', rt: 'RT'
    },
    playstation: {
      south: '×', east: '○', west: '□', north: '△', back: 'Share', start: 'Options', ls: 'L3', rs: 'R3',
      lb: 'L1', rb: 'R1', up: '↑', right: '→', down: '↓', left: '←', lt: 'L2', rt: 'R2'
    }
  };
  const KEYCAP_ORDER = ['south', 'east', 'west', 'north', 'lb', 'rb', 'lt', 'rt', 'up', 'left', 'down', 'right', 'ls', 'rs', 'back', 'start'];
  const TEXT = {
    title: ['手柄', 'Gamepad'], sourceLabel: ['输入设备', 'Input Source'],
    sourceKeyboard: ['键盘与鼠标', 'Keyboard & Mouse'], sourceGamepad: ['手柄', 'Gamepad'],
    sourceAuto: ['自动识别', 'Auto Detect'], sourceMixed: ['键鼠与手柄混合', 'Mixed'],
    sourceKeyboardNote: ['只读取键鼠，保持旧版行为。', 'Reads keyboard and mouse only (existing behavior).'],
    sourceGamepadNote: ['只读取手柄按键，键鼠不参与跟练。', 'Reads gamepad buttons only.'],
    sourceAutoNote: ['开始时自动选择可用输入源，并在本轮锁定。', 'Picks an available source at start and locks it for the session.'],
    sourceMixedNote: ['同时读取键鼠与手柄，按动作与时间自动去重。', 'Reads both sources and deduplicates by action and time.'],
    legendLabel: ['手柄图例', 'Button Legend'], legendAuto: ['自动识别', 'Auto'],
    legendNote: ['图例只影响键帽显示，不改变设备识别或动作绑定。', 'Legend only changes button labels; it does not change detection or bindings.'],
    deviceLabel: ['已连接设备', 'Connected Device'], deviceAuto: ['自动选择手柄', 'Automatic'],
    rescan: ['重新检测', 'Rescan'], rescanning: ['检测中…', 'Scanning…'], rescanned: ['已重新检测手柄', 'Gamepads rescanned'],
    rescanFail: ['重新检测失败：{msg}', 'Rescan failed: {msg}'], bindTitle: ['动作绑定', 'Action Bindings'],
    resetBindings: ['恢复默认', 'Restore Defaults'], resetDone: ['已恢复默认手柄键位', 'Default gamepad bindings restored'],
    clear: ['清除绑定', 'Clear binding'], clearDone: ['已清除绑定', 'Binding cleared'],
    capturing: ['按下手柄按键…', 'Press a gamepad button…'],
    captureHint: ['正在捕获：按单键，或先按住 LB / RB / LT / RT 再按另一键；Esc 或点击其他区域取消。', 'Capturing: press one button, or hold LB / RB / LT / RT then press another. Esc or click elsewhere cancels.'],
    bindHint: ['支持单键与「修饰键 + 按键」组合；普攻与重击可共用按键，LB + X 与 X 可共存。', 'Single buttons and modifier + button chords are supported. Normal and Heavy may share a button; LB + X can coexist with X.'],
    captureCancelled: ['已取消捕获', 'Capture cancelled'], captureFail: ['无法开始按键捕获：{msg}', 'Cannot start capture: {msg}'],
    bound: ['已绑定：{label}', 'Bound: {label}'], boundConflict: ['已绑定：{label}（存在重复键位）', 'Bound: {label} (duplicate binding)'],
    conflictShort: ['冲突', 'Conflict'], testTitle: ['手柄测试', 'Gamepad Test'], testOpen: ['打开测试', 'Open Test'],
    testClose: ['关闭测试', 'Close Test'], testStarting: ['启动中…', 'Starting…'],
    testNotice: ['仅用于检测按键，不会推进当前轴，也不会写入录制内容。', 'For button testing only. It will not advance the axis or write any recording.'],
    testPressed: ['当前按键', 'Pressed'], testResult: ['组合键结果', 'Chord Result'], testNone: ['—', '—'],
    testClosed: ['测试已结束', 'Test closed'], testHint: ['按下手柄按键可查看高亮、组合键与扳机进度。', 'Press gamepad buttons to see highlights, chords and trigger levels.'],
    noDeviceTest: ['未检测到手柄，连接后再开始测试。', 'No gamepad detected. Connect one before testing.'],
    noDeviceCapture: ['未检测到手柄，连接后才能捕获键位。', 'No gamepad detected. Connect one before capturing.'],
    busyPlay: ['正在播放，结束后再测试或捕获。', 'Playback is active. Try again after it stops.'],
    busyRecord: ['正在录制，结束后再测试或捕获。', 'Recording is active. Try again after it stops.'],
    startFail: ['无法开始测试：{msg}', 'Cannot start test: {msg}'],
    pausedOnBlur: ['窗口失焦或切页，已暂停手柄测试。', 'Paused gamepad test (window blurred or page hidden).'],
    advTitle: ['高级设置', 'Advanced'], advPress: ['扳机按下阈值', 'Trigger press threshold'],
    advRelease: ['扳机释放阈值', 'Trigger release threshold'], advChord: ['组合键识别时间', 'Chord window'],
    advHeavy: ['重击长按沿用「播放行为」中的重击长按设置。', 'Heavy-attack hold time follows the existing Playback behavior setting.'],
    saveFail: ['保存失败，已恢复原设置：{msg}', 'Save failed, reverted: {msg}'],
    loadFail: ['读取手柄设置失败：{msg}', 'Failed to load gamepad settings: {msg}'],
    noAdapter: ['当前环境不支持手柄设置（仅桌面程序可用）。', 'Gamepad settings are unavailable here (desktop app only).'],
    unavailable: ['原生手柄服务不可用，仅保留键鼠设置。', 'Native gamepad service unavailable; keyboard and mouse settings remain.'],
    statusOk: ['已连接', 'Connected'], statusWarn: ['未连接', 'Offline'], statusError: ['不可用', 'Unavailable'], statusMuted: ['浏览器版', 'Browser'],
    familyXbox: ['Xbox', 'Xbox'], familyPlaystation: ['PlayStation', 'PlayStation'], familyUnknown: ['通用手柄', 'Generic'],
    deviceLost: ['手柄已断开，测试已停止。', 'Gamepad disconnected; test stopped.']
  };

  function escapeHtml(value) {
    return String(value == null ? '' : value).replace(/[&<>"']/g, ch => (
      { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]
    ));
  }

  const clone = value => JSON.parse(JSON.stringify(value));
  const isModifier = code => MODIFIERS.includes(code);
  const isValidCode = code => CODES.includes(code);
  const round2 = value => Math.round(value * 100) / 100;
  const clamp = (value, min, max) => Math.min(max, Math.max(min, value));
  function clamp01(value) {
    const num = Number(value);
    return Number.isFinite(num) ? clamp(num, 0, 1) : 0;
  }

  /* ---------- 绑定解析 ---------- */

  function parseBinding(raw) {
    const text = String(raw == null ? '' : raw).trim().toLowerCase();
    if (!text) return { ok: true, value: '', code: '', modifier: '' };
    if (text === 'guide') return { ok: false, error: 'guide' };
    const parts = text.split('+').map(part => part.trim());
    if (parts.length > 2) return { ok: false, error: 'three' };
    if (parts.some(part => !part)) return { ok: false, error: 'format' };
    if (parts.length === 2) {
      const mod = parts[0];
      const base = parts[1];
      if (mod === 'guide' || base === 'guide') return { ok: false, error: 'guide' };
      if (!isModifier(mod)) return { ok: false, error: 'modifier' };
      if (!isValidCode(base)) return { ok: false, error: 'unknown' };
      if (base === mod) return { ok: false, error: 'duplicate' };
      if (isModifier(base)) return { ok: false, error: 'chord' };
      return { ok: true, value: mod + '+' + base, code: base, modifier: mod };
    }
    const code = parts[0];
    if (code === 'guide') return { ok: false, error: 'guide' };
    if (!isValidCode(code)) return { ok: false, error: 'unknown' };
    return { ok: true, value: code, code, modifier: '' };
  }

  function captureErrorText(error, langName) {
    const en = langName === 'en';
    if (error === 'guide') return en ? 'Guide button cannot be bound.' : 'Guide 键仅用于识别，不能绑定。';
    if (error === 'three') return en ? 'Three-key chords are not supported.' : '不支持三键组合。';
    if (error === 'chord') return en ? 'Use one modifier plus one normal button.' : '组合键只支持一个修饰键 + 一个普通按键。';
    if (error === 'duplicate') return en ? 'Modifier and button must differ.' : '组合键的两个按键不能相同。';
    return en ? 'Unsupported gamepad button.' : '不支持的手柄按键。';
  }

  function getBinding(bindings, actionId) {
    const map = bindings && typeof bindings === 'object' ? bindings : DEFAULT_BINDINGS;
    if (actionId === 'switch1') return (map.switch || [])[0] || '';
    if (actionId === 'switch2') return (map.switch || [])[1] || '';
    if (actionId === 'switch3') return (map.switch || [])[2] || '';
    return map[actionId] || '';
  }

  function setBinding(bindings, actionId, value) {
    const next = Object.assign({}, bindings, {
      switch: Array.isArray(bindings && bindings.switch) ? bindings.switch.slice() : DEFAULT_SWITCH.slice()
    });
    if (actionId === 'switch1' || actionId === 'switch2' || actionId === 'switch3') next.switch[Number(actionId.slice(6)) - 1] = value;
    else next[actionId] = value;
    return next;
  }

  /* ---------- 归一化与校验 ---------- */

  function normalizeDevice(raw) {
    const text = String(raw == null ? '' : raw).trim().toLowerCase();
    return DEVICE_MODES.includes(text) ? text : 'auto';
  }

  function normalizeThreshold(raw, min, max, fallback) {
    const num = Number(raw);
    if (!Number.isFinite(num)) return fallback;
    return round2(clamp(num, min, max));
  }

  function normalizeChordMs(raw) {
    const num = Number(raw);
    return Number.isFinite(num) ? Math.round(clamp(num, 20, 300)) : DEFAULTS.chordMs;
  }

  function normalizeBindings(rawBindings) {
    const src = rawBindings && typeof rawBindings === 'object' ? rawBindings : {};
    const bindings = {};
    const known = BINDING_ACTIONS.concat(['switch', 'assist']);
    Object.keys(src).forEach(key => { if (!known.includes(key)) bindings[key] = src[key]; });
    BINDING_ACTIONS.forEach(id => {
      if (src[id] === undefined) { bindings[id] = DEFAULT_BINDINGS[id] || ''; return; }
      const parsed = parseBinding(src[id]);
      bindings[id] = parsed.ok ? parsed.value : (DEFAULT_BINDINGS[id] || '');
    });
    const rawSwitch = Array.isArray(src.switch) ? src.switch : DEFAULT_SWITCH;
    bindings.switch = [0, 1, 2].map(index => {
      if (rawSwitch[index] === undefined) return DEFAULT_SWITCH[index];
      const parsed = parseBinding(rawSwitch[index]);
      return parsed.ok ? parsed.value : DEFAULT_SWITCH[index];
    });
    const assist = src.assist === undefined ? { ok: true, value: '' } : parseBinding(src.assist);
    bindings.assist = assist.ok ? assist.value : '';
    return bindings;
  }

  function normalize(raw) {
    const src = raw && typeof raw === 'object' ? raw : {};
    const out = Object.assign({}, src);
    out.source = SOURCES.includes(src.source) ? src.source : DEFAULTS.source;
    out.legend = LEGENDS.includes(src.legend) ? src.legend : DEFAULTS.legend;
    out.device = normalizeDevice(src.device);
    out.press = normalizeThreshold(src.press, 0.1, 0.95, DEFAULTS.press);
    out.release = normalizeThreshold(src.release, 0.05, 0.9, DEFAULTS.release);
    if (out.release >= out.press) out.release = round2(Math.max(0.05, out.press - 0.05));
    if (out.release >= out.press) { out.press = DEFAULTS.press; out.release = DEFAULTS.release; }
    out.chordMs = normalizeChordMs(src.chordMs);
    out.bindings = normalizeBindings(src.bindings);
    return out;
  }

  const defaultSettings = () => normalize({});
  const defaultBindings = () => normalizeBindings({});

  function validate(raw) {
    const src = raw && typeof raw === 'object' ? raw : {};
    const errors = [];
    const push = (field, zh, en) => errors.push({ field, zh, en });
    if (!SOURCES.includes(src.source)) push('source', '输入设备模式无效', 'Invalid input source');
    if (!LEGENDS.includes(src.legend)) push('legend', '手柄图例无效', 'Invalid legend');
    if (!DEVICE_MODES.includes(src.device)) push('device', '设备偏好无效', 'Invalid device preference');
    const press = Number(src.press);
    const release = Number(src.release);
    if (!Number.isFinite(press) || press < 0.1 || press > 0.95) push('press', '扳机按下阈值需在 0.10–0.95 之间', 'Press threshold must be 0.10–0.95');
    if (!Number.isFinite(release) || release < 0.05 || release > 0.9) push('release', '扳机释放阈值需在 0.05–0.90 之间', 'Release threshold must be 0.05–0.90');
    if (Number.isFinite(press) && Number.isFinite(release) && release >= press) push('release', '释放阈值必须小于按下阈值', 'Release threshold must be lower than press threshold');
    const chord = Number(src.chordMs);
    if (!Number.isInteger(chord) || chord < 20 || chord > 300) push('chordMs', '组合键识别时间需为 20–300 ms 的整数', 'Chord window must be an integer 20–300 ms');
    const bindings = src.bindings && typeof src.bindings === 'object' ? src.bindings : {};
    const checkBinding = (field, value) => {
      const parsed = parseBinding(value);
      if (!parsed.ok) push(field, '绑定无效：' + captureErrorText(parsed.error, 'zh'), 'Invalid binding: ' + captureErrorText(parsed.error, 'en'));
    };
    BINDING_ACTIONS.forEach(id => checkBinding('bindings.' + id, bindings[id]));
    const list = Array.isArray(bindings.switch) ? bindings.switch : [];
    if (list.length !== 3) push('bindings.switch', '切人绑定需包含 3 个槽位', 'Switch bindings need 3 slots');
    else list.forEach((value, index) => checkBinding('bindings.switch' + index, value));
    return { ok: errors.length === 0, errors };
  }

  /* ---------- 显示标签 ---------- */

  function resolveLegend(legend, family) {
    if (legend === 'xbox' || legend === 'playstation') return legend;
    return family === 'playstation' ? 'playstation' : 'xbox';
  }

  function codeLabel(code, legend, family) {
    const familyId = resolveLegend(legend, family);
    return (CODE_LABELS[familyId] && CODE_LABELS[familyId][code]) || '';
  }

  function actionLabel(actionId, langName) {
    const item = ACTIONS.find(entry => entry.id === actionId);
    if (!item) return actionId;
    return langName === 'en' ? item.en : item.zh;
  }

  function bindingLabel(value, options) {
    const opts = options && typeof options === 'object' ? options : {};
    const langName = opts.lang === 'en' ? 'en' : 'zh';
    const parsed = parseBinding(value);
    if (!parsed.ok || !parsed.value) return langName === 'en' ? 'Unbound' : '未绑定';
    if (parsed.modifier) {
      return codeLabel(parsed.modifier, opts.legend, opts.family) + ' + ' + codeLabel(parsed.code, opts.legend, opts.family);
    }
    return codeLabel(parsed.code, opts.legend, opts.family);
  }

  /* ---------- 冲突检测 ---------- */

  function detectConflicts(bindings) {
    const groups = new Map();
    ACTIONS.forEach(action => {
      const value = getBinding(bindings, action.id);
      if (!value) return;
      if (!groups.has(value)) groups.set(value, []);
      groups.get(value).push(action.id);
    });
    const conflicts = [];
    groups.forEach((actions, value) => {
      if (actions.length < 2) return;
      if (actions.length === 2 && actions.every(id => id === 'normal' || id === 'heavy')) return;
      const zhNames = actions.map(id => actionLabel(id, 'zh')).join('、');
      const enNames = actions.map(id => actionLabel(id, 'en')).join(', ');
      conflicts.push({
        value,
        actions: actions.slice(),
        zh: '键位冲突：' + zhNames + ' 使用了同一个按键',
        en: 'Binding conflict: ' + enNames + ' share the same button'
      });
    });
    return conflicts;
  }

  function conflictActionSet(bindings) {
    const set = new Set();
    detectConflicts(bindings).forEach(item => item.actions.forEach(id => set.add(id)));
    return set;
  }

  /* ---------- 保存增量 ---------- */

  function buildPatch(prev, next) {
    const before = normalize(prev);
    const after = normalize(next);
    const patch = {};
    ['source', 'legend', 'device', 'press', 'release', 'chordMs'].forEach(key => {
      if (before[key] !== after[key]) patch[key] = after[key];
    });
    if (JSON.stringify(before.bindings) !== JSON.stringify(after.bindings)) patch.bindings = clone(after.bindings);
    return Object.keys(patch).length ? patch : null;
  }

  /* ---------- 捕获状态机 ---------- */

  const createCapture = () => ({ pending: '' });

  function captureDown(state, rawCode) {
    const pending = state && state.pending ? state.pending : '';
    const code = String(rawCode == null ? '' : rawCode).trim().toLowerCase();
    if (!code) return { state: { pending }, error: 'unknown' };
    if (code === 'guide') return { state: { pending }, error: 'guide' };
    if (!isValidCode(code)) return { state: { pending }, error: 'unknown' };
    if (pending) {
      if (isModifier(code)) return { state: { pending }, error: 'chord' };
      return { state: { pending: '' }, binding: pending + '+' + code };
    }
    if (isModifier(code)) return { state: { pending: code } };
    return { state: { pending: '' }, binding: code };
  }

  function captureUp(state, rawCode) {
    const pending = state && state.pending ? state.pending : '';
    const code = String(rawCode == null ? '' : rawCode).trim().toLowerCase();
    if (pending && pending === code) return { state: { pending: '' }, binding: pending };
    return { state: { pending } };
  }

  /* ---------- 测试面板状态 ---------- */

  function applyHysteresis(isDown, value, press, release) {
    const num = clamp01(value);
    return isDown ? num > release : num >= press;
  }

  const createTestState = () => ({ pressed: [], triggers: { lt: 0, rt: 0 }, triggerDown: { lt: false, rt: false } });

  function sanitizePressed(list) {
    if (!Array.isArray(list)) return [];
    const out = [];
    list.forEach(code => {
      const value = String(code == null ? '' : code).toLowerCase();
      if (isValidCode(value) && !out.includes(value)) out.push(value);
    });
    return out;
  }

  function reduceTestEvent(state, event, settings) {
    const prev = state && typeof state === 'object' ? state : createTestState();
    const next = {
      pressed: sanitizePressed(prev.pressed),
      triggers: { lt: clamp01(prev.triggers && prev.triggers.lt), rt: clamp01(prev.triggers && prev.triggers.rt) },
      triggerDown: { lt: !!(prev.triggerDown && prev.triggerDown.lt), rt: !!(prev.triggerDown && prev.triggerDown.rt) }
    };
    const cfg = normalize(settings);
    const ev = event && typeof event === 'object' ? event : {};
    const type = String(ev.type || '');
    const code = String(ev.code == null ? '' : ev.code).toLowerCase();
    if (type === 'down' && isValidCode(code)) {
      if (!next.pressed.includes(code)) next.pressed.push(code);
      if (code === 'lt' || code === 'rt') { next.triggers[code] = 1; next.triggerDown[code] = true; }
    } else if (type === 'up') {
      next.pressed = next.pressed.filter(item => item !== code);
      if (code === 'lt' || code === 'rt') { next.triggers[code] = 0; next.triggerDown[code] = false; }
    } else if (type === 'analog' && (code === 'lt' || code === 'rt')) {
      const value = clamp01(ev.value);
      next.triggers[code] = round2(value);
      next.triggerDown[code] = applyHysteresis(next.triggerDown[code], value, cfg.press, cfg.release);
      const inPressed = next.pressed.includes(code);
      if (next.triggerDown[code] && !inPressed) next.pressed.push(code);
      if (!next.triggerDown[code] && inPressed) next.pressed = next.pressed.filter(item => item !== code);
    } else if (type === 'disconnect' || type === 'unavailable') {
      next.pressed = [];
      next.triggers = { lt: 0, rt: 0 };
      next.triggerDown = { lt: false, rt: false };
    }
    return next;
  }

  function matchActions(pressed, bindings) {
    const set = new Set(sanitizePressed(pressed));
    const matches = [];
    ACTIONS.forEach(action => {
      const parsed = parseBinding(getBinding(bindings, action.id));
      if (!parsed.ok || !parsed.value) return;
      if (parsed.modifier) {
        if (set.has(parsed.modifier) && set.has(parsed.code)) matches.push({ id: action.id, chord: true, binding: parsed.value, base: parsed.code });
      } else if (set.has(parsed.code)) {
        matches.push({ id: action.id, chord: false, binding: parsed.value, base: parsed.code });
      }
    });
    const chordBases = new Set(matches.filter(item => item.chord).map(item => item.base));
    return matches.filter(item => item.chord || !chordBases.has(item.base));
  }

  function testView(testState, settings, langName, family) {
    const cfg = normalize(settings), st = testState || createTestState();
    const opts = { legend: cfg.legend, family, lang: langName };
    const labels = st.pressed.map(code => codeLabel(code, cfg.legend, family));
    const matches = matchActions(st.pressed, cfg.bindings);
    const triggers = {};
    ['lt', 'rt'].forEach(code => {
      const value = (st.triggers && st.triggers[code]) || 0;
      triggers[code] = {
        name: codeLabel(code, cfg.legend, family),
        percent: Math.round(value * 100),
        down: st.pressed.includes(code),
        pressLeft: Math.round(cfg.press * 100),
        releaseLeft: Math.round(cfg.release * 100)
      };
    });
    return {
      pressedText: labels.length ? labels.join(' + ') : '—',
      resultText: matches.length
        ? matches.map(item => actionLabel(item.id, langName) + ' (' + bindingLabel(item.binding, opts) + ')').join(', ')
        : '—',
      triggers
    };
  }

  /* ---------- 适配器状态 ---------- */

  function looksLikeState(value) {
    return !!value && typeof value === 'object' && !!(
      value.state || value.settings || value.gamepad || value.devices || value.testing !== undefined || value.available !== undefined
    );
  }

  function mergePatch(rawState, patch) {
    const base = Object.assign({}, rawState);
    Object.keys(patch || {}).forEach(key => {
      if (key === 'events' || key === 'state') return;
      if ((key === 'settings' || key === 'gamepad' || key === 'triggers') && patch[key] && typeof patch[key] === 'object') {
        base[key] = Object.assign({}, base[key] && typeof base[key] === 'object' ? base[key] : {}, patch[key]);
      } else {
        base[key] = patch[key];
      }
    });
    if (patch && patch.state && typeof patch.state === 'object') base.state = Object.assign({}, base.state, patch.state);
    return base;
  }

  function deriveEvents(patch, prevPressed) {
    if (Array.isArray(patch.events)) return patch.events;
    const events = [];
    if (Array.isArray(patch.pressed)) {
      const next = sanitizePressed(patch.pressed);
      next.forEach(code => { if (!prevPressed.includes(code)) events.push({ type: 'down', code }); });
      prevPressed.forEach(code => { if (!next.includes(code)) events.push({ type: 'up', code }); });
    }
    return events;
  }

  function normalizeAdapterState(raw) {
    const src = raw && typeof raw === 'object' ? raw : {};
    const base = src.state && typeof src.state === 'object' ? Object.assign({}, src, src.state) : Object.assign({}, src);
    const rawSettings = base.settings && typeof base.settings === 'object'
      ? (base.settings.gamepad && typeof base.settings.gamepad === 'object' ? base.settings.gamepad : base.settings)
      : (base.gamepad && typeof base.gamepad === 'object' ? base.gamepad : {});
    const devices = Array.isArray(base.devices) ? base.devices.filter(item => item && typeof item === 'object').map(item => ({
      sessionId: String(item.sessionId == null ? '' : item.sessionId).slice(0, 64),
      name: String(item.name == null ? '' : item.name).trim().slice(0, 80) || 'Gamepad',
      family: ['xbox', 'playstation', 'unknown'].includes(item.family) ? item.family : 'unknown'
    })).filter(item => item.sessionId) : [];
    const triggers = base.triggers && typeof base.triggers === 'object' ? base.triggers : {};
    return {
      settings: normalize(rawSettings),
      devices,
      selectedId: typeof base.selectedId === 'string' ? base.selectedId : '',
      available: base.available !== false,
      reason: typeof base.reason === 'string' ? base.reason.slice(0, 120) : '',
      browser: base.browser === true || base.reason === 'browser',
      testing: base.testing === true,
      disconnected: base.disconnected === true || base.reason === 'disconnected',
      pressed: sanitizePressed(base.pressed),
      triggers: { lt: clamp01(triggers.lt), rt: clamp01(triggers.rt) },
      playing: base.playing === true,
      recording: base.recording === true,
      busy: base.busy === true || base.playing === true || base.recording === true
    };
  }

  function deviceSummary(state, langName) {
    const en = langName === 'en';
    const s = state || {};
    if (s.browser) {
      return {
        tone: 'muted',
        text: en ? 'Browser mode: gamepad reading is unavailable; keyboard and mouse settings stay unchanged.'
          : '浏览器模式：无法读取手柄，键鼠设置保持不变。'
      };
    }
    if (s.available === false) {
      const suffix = s.reason ? (en ? ' (' + s.reason + ')' : '（' + s.reason + '）') : '';
      return { tone: 'error', text: (en ? 'Native gamepad service unavailable' : '原生手柄服务不可用') + suffix };
    }
    const devices = Array.isArray(s.devices) ? s.devices : [];
    if (s.disconnected || (s.selectedId && !devices.some(item => item.sessionId === s.selectedId))) {
      return { tone: 'warn', text: en ? 'Gamepad disconnected. Reconnect it or rescan.' : '手柄已断开，请重新连接或点击“重新检测”。' };
    }
    if (!devices.length) {
      return { tone: 'warn', text: en ? 'No gamepad detected. Connect a controller and rescan.' : '未检测到手柄，连接手柄后点击“重新检测”。' };
    }
    const current = devices.find(item => item.sessionId === s.selectedId);
    if (current) return { tone: 'ok', text: (en ? 'Connected: ' : '已连接：') + current.name };
    return { tone: 'ok', text: (en ? 'Connected: ' : '已连接：') + devices.length + (en ? ' gamepad(s)' : ' 个手柄') };
  }

  return {
    SOURCES, LEGENDS, DEVICE_MODES, MODIFIERS, CODES, ACTIONS, KEYCAP_ORDER, DEFAULT_BINDINGS, DEFAULTS, CODE_LABELS, TEXT, escapeHtml,
    parseBinding, captureErrorText, getBinding, setBinding, normalize, defaultSettings, defaultBindings, validate,
    resolveLegend, codeLabel, actionLabel, bindingLabel, detectConflicts, conflictActionSet, buildPatch,
    createCapture, captureDown, captureUp, applyHysteresis, createTestState, sanitizePressed, reduceTestEvent,
    matchActions, testView, normalizeAdapterState, deviceSummary, looksLikeState, mergePatch, deriveEvents
  };
})();

if (typeof module !== 'undefined' && module.exports) module.exports = GamepadSettingsModel;
