/* ============================================================
 * 鸣潮可视化排轴器 · 操作录制状态机
 *
 * 只做纯逻辑（不依赖 Electron），供主进程 record-ipc 调用，
 * 也可在 Node 下直接单测:
 *
 *   Recorder.start({ team, keymap, startSlot, heavyHoldMs,
 *                    now, onState, onDone })
 *   Recorder.feed(event)     键鼠事件（keydown/keyup/mousedown/mouseup）
 *   Recorder.stop(reason)    结束并回调 onDone（返回录到的步骤）
 *   Recorder.cancel()        放弃本次录制
 *   Recorder.status()        当前快照（悬浮窗显示用）
 *
 * 规则:
 *   - 起始角色：显式 1/2/3 号位，或等待玩家第一次按切人键（该次不记步骤）
 *   - 切人键 → 记一条 switch，后续技能归到新角色
 *   - E / Q / R / 鼠标左键 / Shift / 鼠标右键 → 对应技能步骤
 *   - 普攻与重击共用一键时，按住超过 heavyHoldMs 记为重击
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

let session = null;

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
      count: 0, recent: [], elapsedMs: 0, hint: ''
    };
  }
  const list = session.steps;
  return {
    recording: !session.closed,
    startedAt: session.startedAt,
    elapsedMs: Math.max(0, session.now() - session.startedAt),
    slot: session.slot,
    charId: session.slot ? session.team[session.slot - 1] || '' : '',
    team: session.team.slice(),
    count: list.length,
    recent: list.slice(-RECENT_LIMIT).map(publicStep),
    hint: session.hint || ''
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
  last.duration = clampDuration((now - session.lastAt) / 1000);
}

function pushSkill(action, now) {
  if (!session.slot) {
    session.hint = '先按 1 / 2 / 3 选择起始角色';
    return;
  }
  const charId = session.team[session.slot - 1];
  if (!charId) {
    session.hint = `第 ${session.slot} 号位没有角色`;
    return;
  }

  closeStep(now);
  const step = { type: 'skill', charId, action, duration: null };
  session.steps.push(step);
  session.lastAt = now;
  session.hint = '';

  // 普攻 / 重击共用一键：先记普攻，松开时按按住时长改判重击
  if (action === 'normal' && session.keymap.heavy === session.keymap.normal) {
    session.pending = { code: session.keymap.normal, step, downAt: now };
  }
  if (session.steps.length >= MAX_STEPS) finish('limit');
}

function pushSwitch(slot, now) {
  const charId = session.team[slot - 1];
  if (!charId) {
    session.hint = `第 ${slot} 号位没有角色`;
    return;
  }

  // 第一次按切人键 = 选择起始角色，不记步骤
  if (!session.slot) {
    session.slot = slot;
    session.lastAt = now;
    session.hint = '';
    return;
  }
  if (session.slot === slot) return;

  closeStep(now);
  // 切人步骤也按「到下一次输入」的间隔计时，保证总时长贴近真实操作
  session.steps.push({ type: 'switch', to: charId, duration: null });
  session.slot = slot;
  session.lastAt = now;
  session.hint = '';
  if (session.steps.length >= MAX_STEPS) finish('limit');
}

/* ---------- 输入 ---------- */

function onDown(event) {
  const code = event.code;
  if (code === STOP_KEY) {
    finish('hotkey');
    return;
  }
  if (session.held.has(code)) return;   // 长按自动重复只算一次
  session.held.add(code);
  const now = session.now();

  const slot = session.slotByCode.get(code);
  if (slot) {
    pushSwitch(slot, now);
    return;
  }
  if (code === session.keymap.note) return; // 记录期间不把 F10 当步骤

  const action = session.actionByCode.get(code);
  if (!action) return;
  pushSkill(action, now);
}

function onUp(event) {
  const code = event.code;
  session.held.delete(code);
  const pending = session.pending;
  if (!pending || pending.code !== code) return;
  const heldMs = session.now() - pending.downAt;
  if (heldMs >= session.heavyHoldMs) pending.step.action = 'heavy';
  session.pending = null;
}

/* ---------- 生命周期 ---------- */

function start(options) {
  if (session && !session.closed) return { ok: false, error: '已经在记录中' };

  const opt = options || {};
  const team = Array.isArray(opt.team)
    ? opt.team.slice(0, 3).map(id => (typeof id === 'string' && id ? id : null))
    : [];
  if (!team.some(Boolean)) return { ok: false, error: '当前队伍是空的，请先选择角色' };

  let startSlot = Number.isInteger(opt.startSlot) ? opt.startSlot : 0;
  if (startSlot < 0 || startSlot > 3) startSlot = 0;
  if (startSlot && !team[startSlot - 1]) {
    return { ok: false, error: `第 ${startSlot} 号位没有角色` };
  }

  const keymap = normalizeKeymap(opt.keymap);
  const now = typeof opt.now === 'function' ? opt.now : Date.now;
  const stamp = now();

  session = {
    team,
    keymap,
    slot: startSlot,
    steps: [],
    startedAt: stamp,
    lastAt: stamp,
    now,
    closed: false,
    hint: startSlot ? '' : '在游戏里按 1 / 2 / 3 选择起始角色',
    held: new Set(),
    pending: null,
    actionByCode: buildActionMap(keymap),
    slotByCode: buildSlotMap(keymap),
    heavyHoldMs: Number.isFinite(opt.heavyHoldMs) && opt.heavyHoldMs >= 0
      ? opt.heavyHoldMs
      : DEFAULT_HEAVY_HOLD,
    onState: typeof opt.onState === 'function' ? opt.onState : null,
    onDone: typeof opt.onDone === 'function' ? opt.onDone : null
  };

  emit();
  return { ok: true, status: status() };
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
  if (pending && now - pending.downAt >= session.heavyHoldMs) {
    pending.step.action = 'heavy';
  }
  session.pending = null;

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

module.exports = {
  MAX_STEPS,
  DEFAULT_HEAVY_HOLD,
  STOP_KEY,
  start,
  feed,
  stop,
  cancel,
  status
};
