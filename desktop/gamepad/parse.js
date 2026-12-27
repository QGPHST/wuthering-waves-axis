'use strict';

// Pure gamepad input parsing helpers. No SDL, Electron, I/O or timers here.

const BUTTON_CODES = Object.freeze([
  'south', 'east', 'west', 'north', 'back', 'guide', 'start', 'ls', 'rs',
  'lb', 'rb', 'up', 'down', 'left', 'right'
]);
const TRIGGER_CODES = Object.freeze(['lt', 'rt']);
const CODES = Object.freeze([...BUTTON_CODES, ...TRIGGER_CODES]);
const TRIGGER_AXES = Object.freeze({ lt: 4, rt: 5 });
const DEFAULT_PRESS = 0.30;
const DEFAULT_RELEASE = 0.15;

// SDL_GamepadType: 2/3 Xbox, 4/5/6 PlayStation. STANDARD (1) stays unknown.
const FAMILY_BY_TYPE = Object.freeze({
  2: 'xbox', 3: 'xbox', 4: 'playstation', 5: 'playstation', 6: 'playstation'
});
const FAMILIES = Object.freeze(['xbox', 'playstation', 'unknown']);

function clamp01(value) {
  const num = Number(value);
  if (!Number.isFinite(num)) return 0;
  if (num <= 0) return 0;
  if (num >= 1) return 1;
  return num;
}

function normalizeTrigger(raw) {
  return clamp01(Number(raw) / 32767);
}

function normalizeThresholds(input) {
  const source = input && typeof input === 'object' ? input : {};
  const press = source.press === undefined ? DEFAULT_PRESS : Number(source.press);
  const release = source.release === undefined ? DEFAULT_RELEASE : Number(source.release);
  if (!Number.isFinite(press) || !Number.isFinite(release) || press > 1 || release < 0 || release >= press) {
    return { ok: false, code: 'invalid_thresholds', message: '扳机阈值需满足 0 ≤ release < press ≤ 1' };
  }
  return { ok: true, press, release };
}

function familyFromType(type) {
  const key = Number(type);
  return Object.prototype.hasOwnProperty.call(FAMILY_BY_TYPE, key) ? FAMILY_BY_TYPE[key] : 'unknown';
}

function sanitizeName(name) {
  if (typeof name !== 'string') return 'Gamepad';
  const cleaned = name.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim();
  if (!cleaned) return 'Gamepad';
  return cleaned.length > 96 ? cleaned.slice(0, 96) : cleaned;
}

function normalizeSnapshot(snapshot) {
  const src = snapshot && typeof snapshot === 'object' ? snapshot : {};
  const srcButtons = src.buttons && typeof src.buttons.length === 'number' ? src.buttons : [];
  const buttons = new Array(BUTTON_CODES.length);
  for (let i = 0; i < BUTTON_CODES.length; i += 1) buttons[i] = !!srcButtons[i];
  const triggers = src.triggers && typeof src.triggers === 'object' ? src.triggers : {};
  const lt = Number.isFinite(Number(triggers.lt)) ? Number(triggers.lt) : -32768;
  const rt = Number.isFinite(Number(triggers.rt)) ? Number(triggers.rt) : -32768;
  return { buttons, triggers: { lt, rt } };
}

function isAnalogDue(lastAt, now, intervalMs) {
  if (lastAt === -Infinity || !Number.isFinite(lastAt)) return true;
  return now - lastAt >= intervalMs;
}

function createInputState(options) {
  const thresholds = normalizeThresholds(options);
  const press = thresholds.ok ? thresholds.press : DEFAULT_PRESS;
  const release = thresholds.ok ? thresholds.release : DEFAULT_RELEASE;
  let prevButtons = null;
  let prevHeld = { lt: false, rt: false };
  let suppressUp = { buttons: new Array(BUTTON_CODES.length).fill(false), lt: false, rt: false };

  function reset() {
    prevButtons = null;
    prevHeld = { lt: false, rt: false };
    suppressUp = { buttons: new Array(BUTTON_CODES.length).fill(false), lt: false, rt: false };
  }

  function baseline(snapshot) {
    const snap = normalizeSnapshot(snapshot);
    prevButtons = snap.buttons.slice();
    const ltValue = normalizeTrigger(snap.triggers.lt);
    const rtValue = normalizeTrigger(snap.triggers.rt);
    prevHeld = { lt: ltValue >= press, rt: rtValue >= press };
    suppressUp = {
      buttons: snap.buttons.map(Boolean),
      lt: prevHeld.lt,
      rt: prevHeld.rt
    };
  }

  function update(snapshot) {
    const snap = normalizeSnapshot(snapshot);
    const ltValue = normalizeTrigger(snap.triggers.lt);
    const rtValue = normalizeTrigger(snap.triggers.rt);
    if (!prevButtons) {
      baseline(snap);
      return { edges: [], triggers: { lt: ltValue, rt: rtValue } };
    }
    const edges = [];
    for (let i = 0; i < BUTTON_CODES.length; i += 1) {
      const was = !!prevButtons[i];
      const now = snap.buttons[i];
      if (now && !was) {
        suppressUp.buttons[i] = false;
        edges.push({ type: 'down', code: BUTTON_CODES[i], value: 1 });
      } else if (!now && was) {
        if (!suppressUp.buttons[i]) {
          edges.push({ type: 'up', code: BUTTON_CODES[i], value: 0 });
        }
        suppressUp.buttons[i] = false;
      }
    }
    const prevLtHeld = prevHeld.lt;
    const nextLtHeld = prevLtHeld ? ltValue >= release : ltValue >= press;
    if (nextLtHeld && !prevLtHeld) {
      suppressUp.lt = false;
      edges.push({ type: 'down', code: 'lt', value: ltValue });
    } else if (!nextLtHeld && prevLtHeld) {
      if (!suppressUp.lt) edges.push({ type: 'up', code: 'lt', value: ltValue });
      suppressUp.lt = false;
    }
    const prevRtHeld = prevHeld.rt;
    const nextRtHeld = prevRtHeld ? rtValue >= release : rtValue >= press;
    if (nextRtHeld && !prevRtHeld) {
      suppressUp.rt = false;
      edges.push({ type: 'down', code: 'rt', value: rtValue });
    } else if (!nextRtHeld && prevRtHeld) {
      if (!suppressUp.rt) edges.push({ type: 'up', code: 'rt', value: rtValue });
      suppressUp.rt = false;
    }
    prevButtons = snap.buttons.slice();
    prevHeld = { lt: nextLtHeld, rt: nextRtHeld };
    return { edges, triggers: { lt: ltValue, rt: rtValue } };
  }

  return { press, release, reset, baseline, update };
}

module.exports = {
  BUTTON_CODES,
  TRIGGER_CODES,
  CODES,
  TRIGGER_AXES,
  FAMILIES,
  DEFAULT_PRESS,
  DEFAULT_RELEASE,
  clamp01,
  normalizeTrigger,
  normalizeThresholds,
  familyFromType,
  sanitizeName,
  normalizeSnapshot,
  isAnalogDue,
  createInputState
};
