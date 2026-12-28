/* ============================================================
 * 鸣潮可视化排轴器 · 设置备份 / 恢复（.wwsettings.json）
 *
 * 一份备份包含:
 *   app     语言 / 主题（预设 + 自定义色）
 *   keymap  全局键位
 *   play    播放行为
 *   overlay 悬浮窗外观与布局（位置不备份，避免换机器跑出屏幕）
 *   teams   已保存队伍（最多 30 只）
 *
 * 纯逻辑模块：渲染层组装数据、主进程读写文件，本文件只负责
 * 校验 / 序列化 / 归一化，便于单测与跨端复用。
 * ============================================================ */

const SettingsBackup = (function () {
  'use strict';

  // 外观字段与悬浮窗共用同一份校验规则: 浏览器用全局, Node 单测按需 require
  const AppearanceRules = (typeof OverlayAppearance !== 'undefined')
    ? OverlayAppearance
    : (typeof require === 'function' ? require('./overlay-appearance.js') : null);

  const FORMAT = 'wwaxis-settings';
  const VERSION = 1;
  const MAX_BYTES = 256 * 1024;
  const MAX_TEAMS = 30;

  const OVERLAY_KEYS = [
    'bgAlpha', 'contentAlpha', 'pointerAlpha', 'pointerRatio', 'scale',
    'animation', 'showCharName', 'sound', 'soundVolume', 'layout', 'layoutsByWidth',
    'appearance'
  ];
  const LAYOUTS = ['track', 'focus', 'mini'];

  function isObject(value) {
    return !!value && typeof value === 'object' && !Array.isArray(value);
  }

  function clamp(value, min, max, fallback) {
    return Number.isFinite(value) ? Math.min(Math.max(value, min), max) : fallback;
  }

  function byteLength(text) {
    try {
      if (typeof Buffer !== 'undefined') return Buffer.byteLength(text, 'utf8');
      if (typeof Blob === 'function') return new Blob([text]).size;
    } catch (err) { /* 忽略 */ }
    return String(text).length;
  }

  function pickOverlay(raw) {
    const source = isObject(raw) ? raw : {};
    const out = {};
    if (Number.isFinite(source.bgAlpha)) out.bgAlpha = clamp(source.bgAlpha, 0, 1, 0);
    if (Number.isFinite(source.contentAlpha)) out.contentAlpha = clamp(source.contentAlpha, 0, 1, 0.9);
    if (Number.isFinite(source.pointerAlpha)) out.pointerAlpha = clamp(source.pointerAlpha, 0, 1, 1);
    if (Number.isFinite(source.pointerRatio)) out.pointerRatio = clamp(source.pointerRatio, 0.2, 0.4, 0.3);
    if (Number.isFinite(source.scale)) out.scale = clamp(source.scale, 0.5, 1.5, 1);
    if (typeof source.animation === 'boolean') out.animation = source.animation;
    if (typeof source.showCharName === 'boolean') out.showCharName = source.showCharName;
    if (typeof source.sound === 'boolean') out.sound = source.sound;
    if (Number.isFinite(source.soundVolume)) out.soundVolume = clamp(source.soundVolume, 0, 1, 0.5);
    if (LAYOUTS.includes(source.layout)) out.layout = source.layout;
    if (isObject(source.layoutsByWidth)) {
      const map = {};
      Object.keys(source.layoutsByWidth).slice(0, 32).forEach(key => {
        const width = Number(key);
        const value = source.layoutsByWidth[key];
        if (Number.isFinite(width) && width >= 300 && width <= 4000 && LAYOUTS.includes(value)) {
          map[String(Math.round(width))] = value;
        }
      });
      out.layoutsByWidth = map;
    }
    if (AppearanceRules && isObject(source.appearance)) {
      out.appearance = AppearanceRules.sanitize(source.appearance);
    }
    return out;
  }

  function pickPlay(raw) {
    const source = isObject(raw) ? raw : {};
    const out = {};
    if (Number.isFinite(source.normalRepeatMs)) out.normalRepeatMs = clamp(Math.round(source.normalRepeatMs), 50, 2000, 150);
    if (Number.isFinite(source.heavyHoldMs)) out.heavyHoldMs = clamp(source.heavyHoldMs, 0, 1500, 300);
    if (Number.isFinite(source.timeoutSec)) out.timeoutSec = clamp(source.timeoutSec, 0, 60, 0);
    if (typeof source.ignoreMismatch === 'boolean') out.ignoreMismatch = source.ignoreMismatch;
    if (typeof source.advanceOnMismatch === 'boolean') out.advanceOnMismatch = source.advanceOnMismatch;
    if (typeof source.loopCountdown === 'boolean') out.loopCountdown = source.loopCountdown;
    return out;
  }

  function pickKeymap(raw) {
    const source = isObject(raw) ? raw : {};
    const out = {};
    ['normal', 'heavy', 'resonance', 'echo', 'ultimate', 'assist', 'note'].forEach(key => {
      if (typeof source[key] === 'string') out[key] = source[key];
    });
    if (Array.isArray(source.switch)) {
      out.switch = source.switch.slice(0, 3).filter(item => typeof item === 'string');
    }
    return out;
  }

  function pickTheme(raw) {
    const source = isObject(raw) ? raw : {};
    const out = {};
    if (typeof source.preset === 'string') out.preset = source.preset.slice(0, 30);
    if (typeof source.bg === 'string' && /^#[0-9a-f]{6}$/i.test(source.bg)) out.bg = source.bg;
    if (typeof source.accent === 'string' && /^#[0-9a-f]{6}$/i.test(source.accent)) out.accent = source.accent;
    return out;
  }

  function pickTeams(raw) {
    if (!Array.isArray(raw)) return [];
    return raw.slice(0, MAX_TEAMS).map((item, index) => {
      if (!isObject(item)) return null;
      const members = Array.isArray(item.members)
        ? item.members.slice(0, 3).map(id => (typeof id === 'string' ? id : null))
        : [null, null, null];
      while (members.length < 3) members.push(null);
      return {
        name: String(item.name || '').trim().slice(0, 30) || ('队伍 ' + (index + 1)),
        members
      };
    }).filter(Boolean);
  }

  // 组装备份对象（渲染层传入当前设置快照）
  function create(input) {
    const source = isObject(input) ? input : {};
    const app = isObject(source.app) ? source.app : {};
    return {
      format: FORMAT,
      version: VERSION,
      exportedAt: Date.now(),
      app: {
        language: app.language === 'en' ? 'en' : 'zh',
        gameVersion: typeof app.gameVersion === 'string' ? app.gameVersion.slice(0, 20) : ''
      },
      theme: pickTheme(source.theme),
      keymap: pickKeymap(source.keymap),
      play: pickPlay(source.play),
      overlay: pickOverlay(source.overlay),
      teams: pickTeams(source.teams)
    };
  }

  function serialize(data) {
    return JSON.stringify(data, null, 2);
  }

  function validate(raw) {
    const errors = [];
    if (!isObject(raw)) return { ok: false, errors: ['备份内容不是 JSON 对象'] };
    if (raw.format !== FORMAT) errors.push('format 必须为 "' + FORMAT + '"');
    if (raw.version !== VERSION) errors.push('version 必须为 ' + VERSION);

    ['theme', 'keymap', 'play', 'overlay'].forEach(key => {
      if (raw[key] !== undefined && !isObject(raw[key])) errors.push(key + ' 必须是对象');
    });
    if (raw.teams !== undefined && !Array.isArray(raw.teams)) errors.push('teams 必须是数组');
    if (Array.isArray(raw.teams) && raw.teams.length > MAX_TEAMS) {
      errors.push('teams 不能超过 ' + MAX_TEAMS + ' 只');
    }
    if (errors.length) return { ok: false, errors: errors.slice(0, 8) };

    return {
      ok: true,
      data: create({
        app: raw.app,
        theme: raw.theme,
        keymap: raw.keymap,
        play: raw.play,
        overlay: raw.overlay,
        teams: raw.teams
      })
    };
  }

  function parse(text) {
    if (typeof text !== 'string' || !text.trim()) {
      return { ok: false, errors: ['文件内容为空'] };
    }
    if (byteLength(text) > MAX_BYTES) {
      return { ok: false, errors: ['备份文件超过 256KB 上限'] };
    }
    let raw;
    try {
      raw = JSON.parse(text);
    } catch (err) {
      return { ok: false, errors: ['JSON 解析失败: ' + err.message] };
    }
    return validate(raw);
  }

  function suggestFileName() {
    return 'wwaxis-settings.wwsettings.json';
  }

  return {
    FORMAT, VERSION, MAX_BYTES, MAX_TEAMS, OVERLAY_KEYS,
    create, serialize, validate, parse, suggestFileName
  };
})();

// Node（主进程 / 单测）可直接 require
if (typeof module !== 'undefined' && module.exports) module.exports = SettingsBackup;
