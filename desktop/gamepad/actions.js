'use strict';

const Model = require('../../js/gamepad-settings-model');
const { teamSlotOfStep, isExplicitNormalFinisher } = require('../runtime/keymap');

function actionId(step, team) {
  if (!step || step.advance === 'auto') return '';
  if (step.type === 'switch') return 'switch' + teamSlotOfStep(step, team);
  if (isExplicitNormalFinisher(step)) return 'normal';
  return step.type === 'note' ? 'note' : step.action;
}

function hint(step, team, profile, family) {
  const id = actionId(step, team);
  const binding = Model.getBinding(profile.bindings, id);
  if (!binding || id === 'assist') return null;
  return { family: Model.resolveLegend(profile.legend, family), binding, hold: id === 'heavy' };
}

// Only ambiguous buttons wait. Hold duration starts at the physical edge.
function createActions(profile, emit, clock = { setTimeout, clearTimeout, now: () => performance.now() }) {
  const bindings = new Map();
  for (const { id } of Model.ACTIONS) {
    const key = Model.getBinding(profile.bindings, id);
    if (key && !bindings.has(key)) bindings.set(key, id);
  }
  const chords = [...bindings.keys()].filter(k => k.includes('+')).map(k => k.split('+'));
  const held = new Map();
  let serial = 0;
  function send(entry, type, at) {
    const id = bindings.get(entry.binding);
    const slot = id.startsWith('switch') ? Number(id.slice(-1)) : 0;
    emit({ type, action: slot ? 'switch' : id, ...(slot ? { slot } : {}),
      at, pressId: entry.pressId, binding: entry.binding, elapsed: Math.max(0, clock.now() - entry.at) });
  }
  function commit(entry, binding) {
    if (!bindings.has(binding) || entry.consumed || entry.binding) return;
    entry.binding = binding;
    entry.pressId = ++serial;
    send(entry, 'down', entry.at);
  }
  function feed({ code, type, at = clock.now() }) {
    if (!Model.CODES.includes(code)) return;
    if (type === 'up') {
      const entry = held.get(code);
      if (!entry) return;
      clock.clearTimeout(entry.timer);
      held.delete(code);
      // 一个组合键少了任一组成键，即不再保持该动作。
      for (const active of held.values()) {
        if (!active.binding?.startsWith(code + '+')) continue;
        send(active, 'up', at);
        active.binding = null;
        active.consumed = true;
      }
      if (!entry.consumed && !entry.binding) commit(entry, code);
      if (entry.binding) send(entry, 'up', at);
      return;
    }
    if (type !== 'down' || held.has(code)) return;
    const entry = { at };
    held.set(code, entry);
    const related = chords.filter(pair => pair.includes(code));
    for (const [modifier, primary] of related) {
      const mod = held.get(modifier), main = held.get(primary);
      if (!mod || !main || mod.binding || main.binding || main.consumed) continue;
      if (code === modifier && at - main.at > profile.chordMs) continue;
      clock.clearTimeout(mod.timer);
      clock.clearTimeout(main.timer);
      mod.consumed = true;
      commit(main, modifier + '+' + primary);
      return;
    }
    if (!bindings.has(code)) return;
    if (!related.length) commit(entry, code);
    else entry.timer = clock.setTimeout(() => commit(entry, code), profile.chordMs);
  }
  function reset() {
    for (const entry of held.values()) {
      clock.clearTimeout(entry.timer);
      if (entry.binding) send(entry, 'cancel', clock.now());
    }
    held.clear();
  }
  return { feed, reset };
}

module.exports = { createActions, actionId, hint };
