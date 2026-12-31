/* ============================================================
 * 鸣潮可视化排轴器 · 操作录制状态机
 *
 * 只做纯逻辑（不依赖 Electron），供主进程 record-ipc 调用，
 * 也可在 Node 下直接单测:
 *
 *   Recorder.start({ team, keymap, startSlot, heavyHoldMs,
 *                    gamepadHeavyShared, now, onState, onDone })
 *   Recorder.feed(event)       键鼠事件（keydown/keyup/mousedown/mouseup）
 *   Recorder.feedAction(event) CSP-5 已解析动作事件:
 *                              {type:'down'|'up'|'cancel', action, slot?, at, pressId}
 *   Recorder.stop(reason)      结束并回调 onDone（返回录到的步骤）
 *   Recorder.cancel()          放弃本次录制
 *   Recorder.status()          当前快照（悬浮窗显示用）
 *   Recorder.getSessionId()    当前录制会话令牌（无会话为 0）
 *
 * 规则:
 *   - 起始角色：显式 1/2/3 号位，或等待玩家第一次按切人键（该次不记步骤）
 *   - 切人键 → 记一条 switch，后续技能归到新角色
 *   - E / Q / R / 鼠标左键 / Shift / 鼠标右键 → 对应技能步骤
 *   - 普攻与重击共用一键时，按住超过 heavyHoldMs 记为重击
 *   - 手柄动作来自 CSP-5（已解析 / 已去重），本模块不采样 SDL、不识别组合键
 *   - 手柄 normal 仅当 gamepadHeavyShared 为真（普攻/重击同键）时可改判 heavy
 *   - 断连 / cancel 只清理未确认的普攻长按按压；已确认步骤保留并修复前一步时长
 *   - 每一步的时长 = 距下一次有效输入的间隔（切人固定 0.5s）
 * ============================================================ */

'use strict';

const { normalizeKeymap, DEFAULT_KEYMAP } = require('./runtime/keymap');

const MAX_STEPS = 200;
const MIN_DURATION = 0.1;
const MAX_DURATION = 60;
const TRAIL_MAX = 5;
const DEFAULT_HEAVY_HOLD = 300;
const RECENT_LIMIT = 8;
// 游戏里不方便点悬浮窗时, 用 F9 直接停止并生成轴
const STOP_KEY = 'F9';
const HINT_WAIT_SWITCH = '请先按 1 / 2 / 3 选择起始角色，选择前的技能操作不会写入轴';
const PAD_SKILL_ACTIONS = new Set([
  'normal', 'heavy', 'resonance', 'ultimate', 'echo', 'dodge', 'jump'
]);

let session = null;
let sessionSerial = 0;

/* ---------- 小工具 ---------- */

function clampDuration(sec) {
  const value = Math.min(MAX_DURATION, Math.max(MIN_DURATION, Number(sec) || MIN_DURATION));
  return Math.round(value * 10) / 10;
}

function publicStep(step) {
  if (!step) return null;
  if (step.type === 'switch') {
    return { type: 'switch', to: step.to, duration: step.duration };
  }
  return {
    type: 'skill',
    charId: step.charId,
    action: step.action,
    duration: step.duration
  };
}

function buildActionMap(keymap) {
  const map = new Map();
  const put = (code, action) => {
    if (typeof code !== 'string' || !code) return;
    if (!map.has(code)) map.set(code, action);
  };

  // 明确绑定的技能优先
  put(keymap.resonance, 'resonance');
  put(keymap.echo, 'echo');
  put(keymap.ultimate, 'ultimate');
  put(keymap.assist, 'assist');
  if (keymap.heavy && keymap.heavy !== keymap.normal) put(keymap.heavy, 'heavy');
  put(keymap.normal, 'normal');

  // 闪避没有独立键位配置，沿用默认 Shift / 鼠标右键
  put('ShiftLeft', 'dodge');
  put('ShiftRight', 'dodge');
  put('Mouse2', 'dodge');

  // 跳跃同样没有独立键位配置，沿用默认空格
  put('Space', 'jump');

  return map;
}

// 默认起始角色 = 当前队伍第一个有效号位；显式 0 表示等待首次切人
function resolveStartSlot(team, requested) {
  if (requested === 0) return 0;
  if (Number.isInteger(requested) && requested >= 1 && requested <= 3) {
    return team[requested - 1] ? requested : 0;
  }
  const index = team.findIndex(Boolean);
  return index >= 0 ? index + 1 : 0;
}

function buildSlotMap(keymap) {
  const list = Array.isArray(keymap.switch) ? keymap.switch : DEFAULT_KEYMAP.switch;
  const map = new Map();
  list.slice(0, 3).forEach((code, index) => {
    if (typeof code === 'string' && code && !map.has(code)) map.set(code, index + 1);
  });
  return map;
}

/* ---------- 状态 ---------- */

function status() {
  if (!session) {
    return {
      recording: false, slot: 0, charId: '', team: [],
      count: 0, recent: [], elapsedMs: 0, hint: '',
      diagnostics: {
        down: 0, up: 0, skills: 0, switches: 0,
        ignoredNoSlot: 0, ignoredEmptySlot: 0, ignoredDuplicate: 0
      }
    };
  }
  const list = session.steps;
  return {
    recording: !session.closed,
    startedAt: session.displayStart,
    elapsedMs: Math.max(0, session.now() - session.startedAt),
    slot: session.slot,
    charId: session.slot ? session.team[session.slot - 1] || '' : '',
    team: session.team.slice(),
    count: list.length,
    recent: list.slice(-RECENT_LIMIT).map(publicStep),
    hint: session.hint || '',
    diagnostics: Object.assign({}, session.diagnostics)
  };
}

function emit() {
  if (!session || typeof session.onState !== 'function') return;
  try {
    session.onState(status());
  } catch (err) {
    console.warn('[recorder] 状态回调异常:', err.message);
  }
}

/* ---------- 步骤 ---------- */

function closeStep(now) {
  const last = session.steps[session.steps.length - 1];
  if (!last || last.duration != null) return;
  const startAt = Number.isFinite(last._at) ? last._at : session.lastAt;
  last.duration = clampDuration((now - startAt) / 1000);
}

function pushSkill(action, now, source) {
  if (!session.slot) {
    session.hint = HINT_WAIT_SWITCH;
    session.diagnostics.ignoredNoSlot += 1;
    return null;
  }
  const charId = session.team[session.slot - 1];
  if (!charId) {
    session.hint = `第 ${session.slot} 号位没有角色`;
    session.diagnostics.ignoredEmptySlot += 1;
    return null;
  }

  closeStep(now);
  const step = { type: 'skill', charId, action, duration: null, _at: now };
  session.steps.push(step);
  session.diagnostics.skills += 1;
  session.lastAt = now;
  session.hint = '';

  // 键鼠普攻 / 重击共用一键：先记普攻，松开时按按住时长改判重击
  if (source !== 'pad' && action === 'normal' && session.keymap.heavy === session.keymap.normal) {
    session.pending = { code: session.keymap.normal, step, downAt: now };
  }
  if (session.steps.length >= MAX_STEPS) {
    finish('limit');
    return step;
  }
  return step;
}

function pushSwitch(slot, now) {
  const charId = session.team[slot - 1];
  if (!charId) {
    session.hint = `第 ${slot} 号位没有角色`;
    session.diagnostics.ignoredEmptySlot += 1;
    return;
  }

  // 第一次按切人键 = 选择起始角色，不记步骤
  if (!session.slot) {
    session.slot = slot;
    session.lastAt = now;
    session.hint = '';
    session.diagnostics.switches += 1;
    return;
  }
  if (session.slot === slot) return;

  closeStep(now);
  session.diagnostics.switches += 1;
  // 切人步骤也按「到下一次输入」的间隔计时，保证总时长贴近真实操作
  session.steps.push({ type: 'switch', to: charId, duration: null, _at: now });
  session.slot = slot;
  session.lastAt = now;
  session.hint = '';
  if (session.steps.length >= MAX_STEPS) finish('limit');
}

/* ---------- 键鼠输入 ---------- */

// Only main-process captured timestamps are passed here. Clamp to the
// recording clock and last step so cross-process pipe buffering cannot turn a
// short press into a false long press or move steps backwards.
function keyboardAt(event, floor = session.startedAt) {
  const now = session.now();
  return Number.isFinite(event.at) ? Math.max(floor, Math.min(now, event.at)) : now;
}
function onDown(event) {
  const code = event.code;
  if (code === STOP_KEY) {
    finish('hotkey');
    return;
  }
  if (session.held.has(code)) return;   // 长按自动重复只算一次
  session.held.add(code);
  session.diagnostics.down += 1;
  const now = keyboardAt(event, session.lastAt);

  const slot = session.slotByCode.get(code);
  if (slot) {
    if (session.duplicateKeyboard?.('switch' + slot)) {
      session.diagnostics.ignoredDuplicate += 1;
      return;
    }
    pushSwitch(slot, now);
    return;
  }
  if (code === session.keymap.note) return; // 记录期间不把 F10 当步骤

  const action = session.actionByCode.get(code);
  if (!action) return;
  if (session.duplicateKeyboard?.(action)) {
    session.diagnostics.ignoredDuplicate += 1;
    return;
  }
  pushSkill(action, now, 'keyboard');
}

function onUp(event) {
  const code = event.code;
  session.diagnostics.up += 1;
  session.held.delete(code);
  const pending = session.pending;
  if (!pending || pending.code !== code) return;
  const heldMs = keyboardAt(event, pending.downAt) - pending.downAt;
  if (pending.step.action === 'normal' && heldMs >= session.heavyHoldMs) pending.step.action = 'heavy';
  session.pending = null;
}

/* ---------- 手柄解析动作（CSP-5） ---------- */

function pressKeyOf(event) {
  return event && event.pressId != null && String(event.pressId) ? String(event.pressId) : '';
}

function actionDown(event, at) {
  let action = typeof event.action === 'string' ? event.action : '';
  let slot = Number.isInteger(event.slot) ? event.slot : 0;
  const switchMatch = /^switch([1-3])$/.exec(action);
  if (switchMatch) {
    slot = Number(switchMatch[1]);
    action = 'switch';
  }

  const rawKey = pressKeyOf(event);
  let key = rawKey;
  if (!key) {
    session.padSerial += 1;
    key = 'anon:' + session.padSerial;
  }
  if (rawKey && session.padPresses.has(key)) return;

  const entry = { action, slot, step: null, downAt: at, holdPending: false, anon: !rawKey };
  session.padPresses.set(key, entry);

  if (action === 'switch') {
    if (slot < 1 || slot > 3) {
      session.padPresses.delete(key);
      return;
    }
    const before = session.steps.length;
    pushSwitch(slot, at);
    if (entry && session && session.steps.length > before) entry.step = session.steps[session.steps.length - 1];
    return;
  }

  // note / assist / 未知动作不写进录制轴
  if (!PAD_SKILL_ACTIONS.has(action)) {
    session.padPresses.delete(key);
    return;
  }

  const step = pushSkill(action, at, 'pad');
  if (!session) return; // 达到上限已结束
  if (!step) {
    session.padPresses.delete(key);
    return;
  }
  entry.step = step;
  entry.holdPending = action === 'normal' && session.gamepadHeavyShared && step.action === 'normal';
}

function actionUp(event, at) {
  let key = pressKeyOf(event);
  if (!key) {
    for (const [candidate, entry] of session.padPresses) {
      if (!candidate.startsWith('anon:')) continue;
      if (!event.action || event.action === entry.action || (event.action === 'switch' && entry.action === 'switch')) key = candidate;
    }
  }
  if (!key) return;
  const entry = session.padPresses.get(key);
  if (!entry) return;
  session.padPresses.delete(key);
  if (!entry.holdPending || !entry.step) return;
  if (session.steps.indexOf(entry.step) === -1 || entry.step.action !== 'normal') return;
  if (at - entry.downAt >= session.heavyHoldMs) entry.step.action = 'heavy';
}

function actionCancel(event, at) {
  const rawKey = pressKeyOf(event);
  const entries = rawKey
    ? (session.padPresses.has(rawKey) ? [[rawKey, session.padPresses.get(rawKey)]] : [])
    : [...session.padPresses.entries()];

  entries.forEach(([key, entry]) => {
    session.padPresses.delete(key);
    if (!entry.holdPending || !entry.step) return;
    const idx = session.steps.indexOf(entry.step);
    if (idx === -1 || entry.step.action !== 'normal') return;

    if (idx === session.steps.length - 1) {
      // 未松开的普攻长按按压尚未确认：丢弃该步，恢复前一步未闭合时长
      session.steps.pop();
      const prev = session.steps[session.steps.length - 1];
      if (prev) {
        prev.duration = null;
        session.lastAt = Number.isFinite(prev._at) ? prev._at : at;
      } else {
        session.lastAt = at;
      }
      session.hint = '';
      return;
    }
    // 已被后续确认步骤关闭的普攻，按实际按住时长定格 normal / heavy
    if (at - entry.downAt >= session.heavyHoldMs) entry.step.action = 'heavy';
  });
}

function feedAction(event) {
  if (!session || session.closed || !event || typeof event !== 'object') return null;
  const type = event.type;
  if (type !== 'down' && type !== 'up' && type !== 'cancel') return status();
  const at = Number.isFinite(event.at) ? event.at : session.now();
  if (type === 'down') actionDown(event, at);
  else if (type === 'up') actionUp(event, at);
  else actionCancel(event, at);
  if (!session) return null;
  if (!session.closed) emit();
  return status();
}

/* ---------- 生命周期 ---------- */

function start(options) {
  if (session && !session.closed) return { ok: false, error: '已经在记录中' };

  const opt = options || {};
  const team = Array.isArray(opt.team)
    ? opt.team.slice(0, 3).map(id => (typeof id === 'string' && id ? id : null))
    : [];
  if (!team.some(Boolean)) return { ok: false, error: '当前队伍是空的，请先选择角色' };

  let startSlot;
  if (opt.startSlot === undefined || opt.startSlot === null) {
    const first = team.findIndex(Boolean);
    startSlot = first >= 0 ? first + 1 : 0;
  } else if (Number.isInteger(opt.startSlot)) {
    startSlot = opt.startSlot;
  } else {
    startSlot = 0;
  }
  if (startSlot < 0 || startSlot > 3) startSlot = 0;
  if (startSlot && !team[startSlot - 1]) {
    return { ok: false, error: `第 ${startSlot} 号位没有角色` };
  }

  const keymap = normalizeKeymap(opt.keymap);
  const now = typeof opt.now === 'function' ? opt.now : Date.now;
  const stamp = now();
  const sessionId = ++sessionSerial;

  session = {
    id: sessionId,
    team,
    keymap,
    slot: startSlot,
    steps: [],
    startedAt: stamp,
    displayStart: opt.displayStart ?? stamp,
    duplicateKeyboard: opt.duplicateKeyboard,
    lastAt: stamp,
    now,
    closed: false,
    hint: startSlot ? '' : HINT_WAIT_SWITCH,
    diagnostics: {
      down: 0, up: 0, skills: 0, switches: 0,
      ignoredNoSlot: 0, ignoredEmptySlot: 0, ignoredDuplicate: 0
    },
    held: new Set(),
    pending: null,
    padPresses: new Map(),
    padSerial: 0,
    gamepadHeavyShared: opt.gamepadHeavyShared !== false,
    actionByCode: buildActionMap(keymap),
    slotByCode: buildSlotMap(keymap),
    heavyHoldMs: Number.isFinite(opt.heavyHoldMs) && opt.heavyHoldMs >= 0
      ? opt.heavyHoldMs
      : DEFAULT_HEAVY_HOLD,
    onState: typeof opt.onState === 'function' ? opt.onState : null,
    onDone: typeof opt.onDone === 'function' ? opt.onDone : null
  };

  emit();
  return { ok: true, status: status(), sessionId };
}

// 前台切换时丢弃未释放的键鼠状态，不把切出游戏的时间计为重击。
function resetKeyboard() {
  if (!session || session.closed) return;
  session.held.clear();
  session.pending = null;
}

function collectBindings(actionByCode, slotByCode) {
  return [...new Set([STOP_KEY, ...slotByCode.keys(), ...actionByCode.keys()])];
}

// 预览与实际录制使用同一组映射；授权准备期间不触发任何录制状态。
function previewRecordingBindings(input) {
  const keymap = normalizeKeymap(input);
  return collectBindings(buildActionMap(keymap), buildSlotMap(keymap));
}

function recordingBindings() {
  if (!session || session.closed) return [];
  return collectBindings(session.actionByCode, session.slotByCode);
}

function feed(event) {
  if (!session || session.closed || !event || typeof event.code !== 'string') return null;
  // 键盘与鼠标都参与录制：input-monitor 的鼠标事件是 mousedown / mouseup
  const isDown = event.type === 'keydown' || event.type === 'mousedown';
  const isUp = event.type === 'keyup' || event.type === 'mouseup';
  if (isDown) onDown(event);
  else if (isUp) onUp(event);
  else return status();

  if (!session) return null;
  if (!session.closed) emit();
  return status();
}

function finish(reason) {
  if (!session || session.closed) return { ok: false, error: '当前没有在记录' };

  const now = session.now();
  closeStep(now);

  // 结束时仍在按住普攻：按实际按住时长补判重击
  const pending = session.pending;
  if (pending && pending.step && pending.step.action === 'normal' &&
      now - pending.downAt >= session.heavyHoldMs) {
    pending.step.action = 'heavy';
  }
  session.pending = null;
  for (const entry of session.padPresses.values()) {
    if (entry.holdPending && entry.step && entry.step.action === 'normal' &&
        now - entry.downAt >= session.heavyHoldMs) {
      entry.step.action = 'heavy';
    }
  }
  session.padPresses.clear();

  const last = session.steps[session.steps.length - 1];
  if (last && last.duration != null) {
    last.duration = Math.min(last.duration, TRAIL_MAX);
  }

  const result = {
    ok: true,
    reason: reason || 'manual',
    steps: session.steps.map(publicStep).filter(Boolean),
    team: session.team.slice(),
    count: session.steps.length,
    elapsedMs: Math.max(0, now - session.startedAt)
  };

  session.closed = true;
  emit();

  const done = session.onDone;
  session = null;
  if (typeof done === 'function') {
    try {
      done(result);
    } catch (err) {
      console.warn('[recorder] 完成回调异常:', err.message);
    }
  }
  return result;
}

function stop(reason) {
  return finish(reason || 'manual');
}

function cancel() {
  if (!session) return { ok: false, error: '当前没有在记录' };
  session.closed = true;
  emit();
  session = null;
  return { ok: true };
}

function getSessionId() {
  return session && !session.closed ? session.id : 0;
}

module.exports = {
  MAX_STEPS,
  DEFAULT_HEAVY_HOLD,
  STOP_KEY,
  HINT_WAIT_SWITCH,
  resolveStartSlot,
  start,
  feed,
  resetKeyboard,
  recordingBindings,
  previewRecordingBindings,
  feedAction,
  stop,
  cancel,
  status,
  getSessionId
};
