'use strict';

// Device enumeration + session catalog for the gamepad service (pure state, no timers).

const Parse = require('./parse');
const { codedError, publicDescriptor, toNumber } = require('./options');

function describeRaw(sdl, rawId, epoch) {
  let info = null;
  try {
    info = sdl.describeId(rawId);
  } catch (err) {
    info = null;
  }
  const src = info && typeof info === 'object' ? info : {};
  const type = Math.trunc(toNumber(src.type, 0));
  const vendor = toNumber(src.vendor, 0);
  const product = toNumber(src.product, 0);
  return {
    sessionId: `gp-${epoch}-${rawId.toString(36)}`,
    name: Parse.sanitizeName(src.name),
    family: Parse.familyFromType(type),
    rawId,
    type,
    vendor,
    product,
    signature: `${type}:${vendor}:${product}`
  };
}

function pollAndEnumerate(sdl, epoch) {
  sdl.poll();
  const rawIds = sdl.listIds();
  if (!Array.isArray(rawIds)) throw codedError('enumerate_failed', '手柄枚举结果异常');
  const seen = new Set();
  const descriptors = [];
  for (const value of rawIds) {
    const rawId = Number(value);
    if (!Number.isInteger(rawId) || rawId <= 0 || seen.has(rawId)) continue;
    seen.add(rawId);
    descriptors.push(describeRaw(sdl, rawId, epoch));
  }
  return descriptors;
}

function createCatalog(getSession) {
  let known = new Map();
  let previousIds = new Set();
  let key = '';

  function reset() {
    known = new Map();
    previousIds = new Set();
    key = '';
  }

  function update(descriptors) {
    known = new Map(descriptors.map(desc => [desc.rawId, desc]));
    const session = getSession();
    const selected = session ? session.getSelected() : null;
    if (selected) {
      const current = known.get(selected.rawId);
      if (current) session.refresh(current);
    }
  }

  function list() {
    return Array.from(known.values(), publicDescriptor);
  }

  function setPreviousIds(ids) {
    previousIds = new Set(ids);
  }

  function getPreviousIds() {
    return previousIds;
  }

  function size() {
    return known.size;
  }

  function takeChanged(selectedId, force) {
    const devices = list();
    const nextKey = devices.map(d => `${d.sessionId}\u0001${d.name}\u0001${d.family}`).join('\u0002')
      + `\u0003${selectedId || ''}`;
    if (!force && nextKey === key) return null;
    key = nextKey;
    return devices;
  }

  return { reset, update, list, setPreviousIds, getPreviousIds, size, takeChanged };
}

module.exports = { describeRaw, pollAndEnumerate, createCatalog };
