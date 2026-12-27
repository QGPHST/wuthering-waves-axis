'use strict';

// Option validation and small shared helpers for the read-only gamepad service.

const { performance } = require('node:perf_hooks');
const Parse = require('./parse');

const LIMITS = Object.freeze({
  idlePollMs: 250,
  activePollMs: 8,
  analogIntervalMs: 50,
  minAnalogMs: 16,
  maxAnalogMs: 1000
});

function readableMessage(err, fallback) {
  const raw = err && typeof err.message === 'string' ? err.message : '';
  const clean = raw.replace(/[\u0000-\u001f\u007f]/g, ' ').trim();
  return (clean || fallback).slice(0, 160);
}

function codedError(code, message) {
  const err = new Error(message);
  err.code = code;
  return err;
}

function normalizeClock(clock) {
  const source = clock && typeof clock === 'object' ? clock : {};
  return {
    now: typeof source.now === 'function' ? source.now : () => performance.now(),
    setTimeout: typeof source.setTimeout === 'function'
      ? (fn, ms) => source.setTimeout(fn, ms)
      : (fn, ms) => setTimeout(fn, ms),
    clearTimeout: typeof source.clearTimeout === 'function'
      ? handle => source.clearTimeout(handle)
      : handle => clearTimeout(handle)
  };
}

function normalizePollMs(value, fallback) {
  const num = Number(value);
  if (!Number.isFinite(num) || num < 1 || num > 60000) return fallback;
  return Math.round(num);
}

function validateDeviceOption(value) {
  if (value === undefined) return { ok: true, value: undefined };
  if (typeof value !== 'string' || !value || value.length > 96 || /[\u0000-\u001f\u007f]/.test(value)) {
    return { ok: false, code: 'invalid_device', message: '设备选项无效' };
  }
  return { ok: true, value };
}

function toNumber(value, fallback) {
  const num = Number(value);
  return Number.isFinite(num) ? num : fallback;
}

function publicDescriptor(desc) {
  return { sessionId: desc.sessionId, name: desc.name, family: desc.family };
}

function normalizeStartCall(rawOptions, rawEmit, current) {
  let options = rawOptions;
  let emitArg = rawEmit;
  if (typeof rawOptions === 'function' && rawEmit === undefined) {
    emitArg = rawOptions;
    options = {};
  }
  if (options === undefined || options === null) options = {};
  if (typeof options !== 'object' || Array.isArray(options)) {
    return { ok: false, code: 'invalid_options', message: '启动选项无效' };
  }
  if (emitArg !== undefined && emitArg !== null && typeof emitArg !== 'function') {
    return { ok: false, code: 'invalid_options', message: '事件回调必须是函数' };
  }
  const device = validateDeviceOption(options.device);
  if (!device.ok) return device;
  let press = current.press;
  let release = current.release;
  if (options.press !== undefined || options.release !== undefined) {
    const checked = Parse.normalizeThresholds({
      press: options.press === undefined ? press : options.press,
      release: options.release === undefined ? release : options.release
    });
    if (!checked.ok) return checked;
    press = checked.press;
    release = checked.release;
  }
  let analogIntervalMs = current.analogIntervalMs;
  if (options.analogIntervalMs !== undefined) {
    const ms = Number(options.analogIntervalMs);
    if (!Number.isFinite(ms) || ms < LIMITS.minAnalogMs || ms > LIMITS.maxAnalogMs) {
      return { ok: false, code: 'invalid_options', message: '测试模拟量采样间隔无效' };
    }
    analogIntervalMs = Math.round(ms);
  }
  const testMode = options.testMode === undefined ? current.testMode : !!options.testMode;
  return {
    ok: true,
    device: device.value,
    press,
    release,
    analogIntervalMs,
    testMode,
    emitArg
  };
}

module.exports = {
  LIMITS,
  readableMessage,
  codedError,
  normalizeClock,
  normalizePollMs,
  validateDeviceOption,
  toNumber,
  publicDescriptor,
  normalizeStartCall
};
