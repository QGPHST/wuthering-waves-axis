/* ============================================================
 * 鸣潮可视化排轴器 · 设置持久化
 *
 * 存储位置: Electron userData/overlay-settings.json
 * 内容: 悬浮窗位置 / 尺寸 / 缩放 / 三层透明度 / 指针位置 / 输入跟随开关
 * 依赖: electron (app)
 * ============================================================ */

const fs = require('fs');
const path = require('path');
const { app } = require('electron');
const { DEFAULT_MOUSE_SWITCH, normalizeMouseSwitch } = require('./team-slot');
const OverlayAppearance = require('../js/overlay-appearance');

const PadSettings = require('../js/gamepad-settings-model');
const DEFAULTS = {
  // 配置版本: 1 = 默认安全计时; 2 = 默认识别键鼠; 3 = 循环轴结束立即继续;
  // 4 = 新增语言 / 自动更新开关（当前）
  schema: 4,
  // 界面偏好: 语言（zh / en）/ 图形渲染模式（重启生效）
  app: {
    language: 'zh',
    iconStyle: 'game',
    closeAction: 'ask',
    // auto = 硬件加速（默认）; no-raster = 关闭 GPU 光栅化; compat = --disable-gpu 兼容模式
    gpuMode: 'auto'
  },
  // 主题底色: 渲染层同步过来, 用于主窗口启动时的 backgroundColor, 避免深色主题闪白
  theme: {
    bg: '#f2f5fb'
  },
  overlay: {
    x: null,
    y: null,
    // P3: 按显示器记忆位置（displayId → {x, y}），x/y 保留为最近一次
    displayId: null,
    positions: {},
    width: 980,
    height: 200,
    scale: 1,
    bgAlpha: 0.35,
    contentAlpha: 0.9,
    pointerAlpha: 1,
    pointerRatio: 0.3,
    animation: true,        // false = 关闭轨道滑动 / 步骤过渡动画
    showCharName: true,     // false = 步骤卡片隐藏角色名
    fullscreenHint: false,  // true = 已提示过「独占全屏可能看不到悬浮窗」
    // 1.1.4 布局: track 完整轨道 / focus 仅当前步骤 / mini 仅键帽与提示
    layout: 'track',
    // 1.1.4 步骤切换提示音（本地合成, 不联网）
    sound: false,
    soundVolume: 0.5,
    // 1.1.1 按窗口宽度记忆布局, 分辨率 / 缩放变化后回落到最接近档位
    layoutsByWidth: {},
    // 1.0.2 玩家自定义外观（字号倍率 / 强调色 / HUD 色 / 卡片尺寸）
    appearance: Object.assign({}, OverlayAppearance.DEFAULTS)
  },
  // P2 输入跟随: 默认开启 = 识别键鼠（只读监听，不可用时自动降级计时）
  inputFollow: {
    gamepad: PadSettings.defaultSettings(),
    enabled: true,
    gameCompatibility: false,
    // 鼠标点队伍栏切人: 只读坐标, 不注入游戏
    mouseSwitch: Object.assign({}, DEFAULT_MOUSE_SWITCH)
  },
  // null 表示尚未设偏好，桌面入口按平台和设备选择默认值。
  record: { gameInput: null },
  // P3 自定义键位: 与出厂默认不同的键位会被步骤沿用
  keymap: {
    normal: 'Mouse0',
    heavy: 'Mouse0',
    resonance: 'KeyE',
    echo: 'KeyQ',
    ultimate: 'KeyR',
    assist: '',
    switch: ['Digit1', 'Digit2', 'Digit3'],
    note: 'F10'
  },
  // P3 播放行为
  play: {
    normalRepeatMs: 150,
    heavyHoldMs: 300,   // 重击长按阈值（普攻长按派生重击约 0.2–0.3s）; 0 = 关闭
    timeoutSec: 0,      // 超时自动推进; 0 = 关闭
    ignoreMismatch: false,    // true = 宽松模式（按错不提示、不推进）
    advanceOnMismatch: false, // true = 忽略并继续（按错直接推进到下一步）
    loopCountdown: false     // true = 循环轴重开前 3 秒倒计时; false = 立即回到第 1 步继续（默认）
  },
  // 更新源固定在官方仓库，旧 manifestUrl 仅保留兼容读取。
  update: {
    manifestUrl: '',   // 更新清单地址, 留空 = 不检查更新
    lastCheckAt: 0,    // 上次检查时间戳 (ms), 用于 24 小时节流
    autoEnabled: false // electron-updater 自动更新（默认关, 未签名包提示 SmartScreen）
  },
  // 轴文件目录: 留空 = 默认 userData/axis-files；用户可在「轴文件管理」页更改
  files: {
    axisDir: ''
  },
  // 悬浮窗快捷键: play = 开始 / 暂停, lock = 锁定 / 解锁, peek = 临时隐藏 / 恢复, 留空 = 禁用
  hotkey: {
    play: 'F7',
    lock: 'F6',
    peek: 'F5'
  }
};

let file = null;
let cache = null;
let frozen = false;
let dirty = false;

function init() {
  frozen = dirty = false;
  file = path.join(app.getPath('userData'), 'overlay-settings.json');
  cache = null;
}

function clone(obj) {
  return JSON.parse(JSON.stringify(obj));
}

function normalizeNormalRepeatMs(value, fallback = DEFAULTS.play.normalRepeatMs) {
  return Number.isFinite(value) ? Math.min(2000, Math.max(50, Math.round(value))) : fallback;
}

function read() {
  if (cache) return cache;
  let loaded = clone(DEFAULTS);
  let migrated = false;

  try {
    if (file && fs.existsSync(file)) {
      const raw = JSON.parse(fs.readFileSync(file, 'utf8'));
      if (raw && typeof raw === 'object') {
        loaded.theme = Object.assign({}, DEFAULTS.theme, raw.theme || {});
        loaded.app = Object.assign({}, DEFAULTS.app, raw.app || {});
        if (loaded.app.language !== 'en') loaded.app.language = 'zh';
        if (loaded.app.iconStyle !== 'action') loaded.app.iconStyle = 'game';
        if (!['tray', 'quit'].includes(loaded.app.closeAction)) loaded.app.closeAction = 'ask';
        if (!['auto', 'no-raster', 'compat'].includes(loaded.app.gpuMode)) loaded.app.gpuMode = 'auto';
        loaded.overlay = Object.assign({}, DEFAULTS.overlay, raw.overlay || {});
        loaded.overlay.appearance = OverlayAppearance.sanitize(
          loaded.overlay.appearance,
          DEFAULTS.overlay.appearance
        );
        loaded.inputFollow = Object.assign({}, DEFAULTS.inputFollow, raw.inputFollow || {});
        loaded.inputFollow.gameCompatibility = loaded.inputFollow.gameCompatibility === true;
        loaded.inputFollow.gamepad = PadSettings.normalize(loaded.inputFollow.gamepad);
        loaded.inputFollow.mouseSwitch = normalizeMouseSwitch(Object.assign(
          {},
          DEFAULT_MOUSE_SWITCH,
          (raw.inputFollow && raw.inputFollow.mouseSwitch) || {}
        ));
        loaded.record.gameInput = typeof raw.record?.gameInput === 'boolean' ? raw.record.gameInput : null;
        loaded.keymap = Object.assign({}, DEFAULTS.keymap, raw.keymap || {});
        if (!Array.isArray(loaded.keymap.switch)) loaded.keymap.switch = DEFAULTS.keymap.switch.slice();

        // 键位迁移: 旧默认「共鸣解放 = Q」升级为「声骸技能 Q / 共鸣解放 R」
        if (raw.keymap && raw.keymap.echo === undefined && raw.keymap.ultimate === 'KeyQ') {
          loaded.keymap.echo = 'KeyQ';
          loaded.keymap.ultimate = 'KeyR';
          migrated = true;
        }
        loaded.play = Object.assign({}, DEFAULTS.play, raw.play || {});
        loaded.play.normalRepeatMs = normalizeNormalRepeatMs(loaded.play.normalRepeatMs);
        loaded.update = Object.assign({}, DEFAULTS.update, raw.update || {});
        loaded.files = Object.assign({}, DEFAULTS.files, raw.files || {});
        if (typeof loaded.files.axisDir !== 'string') loaded.files.axisDir = '';
        loaded.hotkey = Object.assign({}, DEFAULTS.hotkey, raw.hotkey || {});
        if (typeof loaded.hotkey.play !== 'string') loaded.hotkey.play = DEFAULTS.hotkey.play;
        if (typeof loaded.hotkey.lock !== 'string') loaded.hotkey.lock = DEFAULTS.hotkey.lock;
        if (typeof loaded.hotkey.peek !== 'string') loaded.hotkey.peek = DEFAULTS.hotkey.peek;

        // v1 → v2: 旧版默认安全计时，升级后统一改为默认识别键鼠；
        // 之后用户手动关闭会写为 schema 2，不再被覆盖。
        const version = Number(raw.schema) || 1;
        if (version < 2) {
          loaded.inputFollow.enabled = true;
          migrated = true;
        }

        // v2 → v3: 循环轴末步完成后默认立即回到第 1 步继续，不再默认插 3 秒倒计时；
        // 需要倒计时的用户可在设置里重新勾选（之后写为 schema 3，不再被覆盖）。
        if (version < 3) {
          loaded.play.loopCountdown = false;
          migrated = true;
        }

        if (version !== DEFAULTS.schema) {
          loaded.schema = DEFAULTS.schema;
          migrated = true;
        }
      }
    }
  } catch (err) {
    console.warn('[settings] 读取失败, 使用默认值:', err.message);
  }

  cache = loaded;
  if (migrated) persist();
  return cache;
}

function persist() {
  if (!file || frozen) return false;
  dirty = true;
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const tmp = file + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(cache, null, 2), 'utf8');
    fs.renameSync(tmp, file);
    dirty = false;
    return true;
  } catch (err) {
    console.warn('[settings] 保存失败:', err.message);
    return false;
  }
}

function get() {
  return clone(read());
}

function patch(partial) {
  if (frozen) return get();
  const current = read();
  if (partial && partial.app && typeof partial.app === 'object') {
    current.app = Object.assign({}, current.app, partial.app);
    if (current.app.language !== 'en') current.app.language = 'zh';
    if (current.app.iconStyle !== 'action') current.app.iconStyle = 'game';
    if (!['tray', 'quit'].includes(current.app.closeAction)) current.app.closeAction = 'ask';
    if (!['auto', 'no-raster', 'compat'].includes(current.app.gpuMode)) current.app.gpuMode = 'auto';
  }
  if (partial && partial.theme && typeof partial.theme === 'object') {
    current.theme = Object.assign({}, current.theme, partial.theme);
  }
  if (partial && partial.overlay && typeof partial.overlay === 'object') {
    const prevAppearance = current.overlay.appearance;
    current.overlay = Object.assign({}, current.overlay, partial.overlay);
    // 外观字段深合并: 设置页可以只 patch 某一项, 不清空其他自定义
    current.overlay.appearance = OverlayAppearance.sanitize(
      current.overlay.appearance,
      prevAppearance
    );
  }
  if (partial && partial.inputFollow && typeof partial.inputFollow === 'object') {
    const follow = partial.inputFollow;
    const gameCompatibility = typeof follow.gameCompatibility === 'boolean'
      ? follow.gameCompatibility : current.inputFollow.gameCompatibility;
    const gamepad = PadSettings.normalize({ ...current.inputFollow.gamepad, ...follow.gamepad });
    current.inputFollow = Object.assign({}, current.inputFollow, follow, { gamepad, gameCompatibility });
    if (follow.mouseSwitch && typeof follow.mouseSwitch === 'object') {
      current.inputFollow.mouseSwitch = normalizeMouseSwitch(Object.assign(
        {},
        current.inputFollow.mouseSwitch,
        follow.mouseSwitch
      ));
    }
  }
  if (typeof partial?.record?.gameInput === 'boolean') {
    current.record.gameInput = partial.record.gameInput;
  }
  if (partial && partial.keymap && typeof partial.keymap === 'object') {
    current.keymap = Object.assign({}, current.keymap, partial.keymap);
    if (!Array.isArray(current.keymap.switch)) current.keymap.switch = DEFAULTS.keymap.switch.slice();
  }
  if (partial && partial.play && typeof partial.play === 'object') {
    const repeatMs = normalizeNormalRepeatMs(partial.play.normalRepeatMs, current.play.normalRepeatMs);
    current.play = Object.assign({}, current.play, partial.play, { normalRepeatMs: repeatMs });
  }
  if (partial && partial.update && typeof partial.update === 'object') {
    current.update = Object.assign({}, current.update, partial.update);
  }
  if (partial && partial.files && typeof partial.files === 'object') {
    current.files = Object.assign({}, current.files, partial.files);
    if (typeof current.files.axisDir !== 'string') current.files.axisDir = '';
  }
  if (partial && partial.hotkey && typeof partial.hotkey === 'object') {
    current.hotkey = Object.assign({}, current.hotkey, partial.hotkey);
    if (typeof current.hotkey.play !== 'string') current.hotkey.play = DEFAULTS.hotkey.play;
    if (typeof current.hotkey.lock !== 'string') current.hotkey.lock = DEFAULTS.hotkey.lock;
    if (typeof current.hotkey.peek !== 'string') current.hotkey.peek = DEFAULTS.hotkey.peek;
  }
  persist();
  return clone(current);
}

function patchChecked(partial) {
  if (frozen) throw new Error('正在保护数据');
  const previous = get();
  const wasDirty = dirty;
  const value = patch(partial);
  if (dirty) {
    cache = previous;
    dirty = wasDirty;
    throw new Error('无法保存设置');
  }
  return value;
}

module.exports = {
  init, get, patch, patchChecked,
  flushChecked: () => !dirty || persist(),
  freezeWrites: value => { frozen = value; }
};
