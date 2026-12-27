// CSP-3: independent Electron main-process validation for desktop/gamepad.
// Test-only SDL virtual devices are created inside this process. No OS driver,
// no global input, no game window, no real user data. Evidence has no raw input stream.
'use strict';

const { app, BrowserWindow } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const assert = require('node:assert/strict');

const ROOT = path.resolve(__dirname, '..', '..');
const Native = require(path.join(ROOT, 'desktop', 'gamepad', 'native.js'));
const { createGamepadService } = require(path.join(ROOT, 'desktop', 'gamepad', 'service.js'));

const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
const OUT_DIR = path.join(ROOT, 'dist', 'csp8');
const OUT_FILE = path.join(OUT_DIR, 'virtual.json');

const tempUserData = fs.mkdtempSync(path.join(os.tmpdir(), 'wwaxis-csp3-userdata-'));
app.setPath('userData', tempUserData);

const report = {
  kind: 'CSP-3 virtual SDL validation',
  mode: 'virtual',
  generatedAt: new Date().toISOString(),
  electron: process.versions.electron,
  node: process.versions.node,
  platform: `${process.platform}-${process.arch}`,
  physical: {
    verified: false,
    controllersDetected: 0,
    note: '实体手柄未验证：本轮仅为进程内 SDL 虚拟设备验收，不宣称全手柄支持；实体型号与游戏前台验收留待 CSP-9'
  },
  environment: {},
  checks: [],
  summary: {}
};
let passed = 0;

function check(ok, label) {
  assert.ok(ok, label);
  passed += 1;
  report.checks.push(label);
  console.log('PASS ' + label);
}

function createTrackedClock() {
  const pending = new Map();
  const scheduledDelays = [];
  const activeTickTimes = [];
  let seq = 1;
  return {
    now: () => performance.now(),
    setTimeout(fn, ms) {
      const id = seq;
      seq += 1;
      scheduledDelays.push(ms);
      const handle = setTimeout(() => {
        pending.delete(id);
        if (ms === 8) activeTickTimes.push(performance.now());
        fn();
      }, ms);
      pending.set(id, { handle, ms });
      return id;
    },
    clearTimeout(id) {
      const rec = pending.get(id);
      if (!rec) return;
      pending.delete(id);
      clearTimeout(rec.handle);
    },
    pendingCount() {
      return pending.size;
    },
    lastDelay() {
      return scheduledDelays.length ? scheduledDelays[scheduledDelays.length - 1] : null;
    },
    delayCounts() {
      const counts = {};
      for (const d of scheduledDelays) counts[d] = (counts[d] || 0) + 1;
      return counts;
    },
    activeTickTimes
  };
}

function createVirtualController(binding, pump) {
  const lib = binding.lib;
  const api = binding.api;
  const attach = lib.func('uint32_t SDL_AttachVirtualJoystick(const void *)');
  const detach = lib.func('bool SDL_DetachVirtualJoystick(uint32_t)');
  const joyFn = lib.func('void *SDL_GetGamepadJoystick(void *)');
  const setButton = lib.func('bool SDL_SetJoystickVirtualButton(void *, int, bool)');
  const setAxis = lib.func('bool SDL_SetJoystickVirtualAxis(void *, int, int16_t)');
  const desc = Buffer.alloc(136);
  desc.writeUInt32LE(desc.length, 0);
  desc.writeUInt16LE(1, 4); // SDL_JOYSTICK_TYPE_GAMEPAD
  desc.writeUInt16LE(6, 12);
  desc.writeUInt16LE(15, 14);
  const active = new Set();
  let attachedTotal = 0;

  function wrap(id) {
    const ctrlHandle = api.OpenGamepad(id);
    if (!ctrlHandle) throw new Error('control OpenGamepad failed: ' + String(api.GetError()));
    const joy = joyFn(ctrlHandle);
    const rec = {
      id,
      ctrlHandle,
      joy,
      press(index, value) {
        if (!setButton(joy, index, !!value)) throw new Error('virtual button failed: ' + String(api.GetError()));
      },
      axis(index, value) {
        if (!setAxis(joy, index, value)) throw new Error('virtual axis failed: ' + String(api.GetError()));
      },
      trigger(index, ratio) {
        // SDL virtual joystick axes are -32768..32767 while gamepad triggers read 0..32767;
        // this test maps a target normalized trigger ratio to the virtual axis value.
        const clamped = Math.max(0, Math.min(1, ratio));
        const raw = Math.max(-32768, Math.min(32767, Math.round(clamped * 65535) - 32768));
        if (!setAxis(joy, index, raw)) throw new Error('virtual trigger failed: ' + String(api.GetError()));
      },
      detach() {
        if (!active.has(rec)) return false;
        active.delete(rec);
        api.CloseGamepad(rec.ctrlHandle);
        const ok = !!detach(rec.id);
        pump();
        return ok;
      }
    };
    // Virtual triggers default to axis 0, which SDL maps to half-pressed on gamepad read.
    // Start every synthetic controller with both triggers fully released (ratio 0).
    setAxis(joy, 4, -32768);
    setAxis(joy, 5, -32768);
    pump();
    active.add(rec);
    attachedTotal += 1;
    return rec;
  }

  return {
    attach() {
      const id = attach(desc);
      if (!id) throw new Error('SDL_AttachVirtualJoystick failed: ' + String(api.GetError()));
      pump();
      return wrap(id);
    },
    detachAll() {
      for (const rec of Array.from(active)) rec.detach();
      pump();
    },
    activeCount() {
      return active.size;
    },
    attachedTotal() {
      return attachedTotal;
    }
  };
}

function summarizeGaps(times) {
  if (times.length < 2) return null;
  const gaps = [];
  for (let i = 1; i < times.length; i += 1) gaps.push(times[i] - times[i - 1]);
  const sorted = gaps.slice().sort((a, b) => a - b);
  const elapsed = times[times.length - 1] - times[0];
  return {
    samples: gaps.length,
    actualHz: Number(((times.length - 1) * 1000 / elapsed).toFixed(1)),
    meanGapMs: Number((gaps.reduce((a, b) => a + b, 0) / gaps.length).toFixed(2)),
    p95GapMs: Number(sorted[Math.min(sorted.length - 1, Math.ceil(sorted.length * 0.95) - 1)].toFixed(2)),
    maxGapMs: Number(sorted[sorted.length - 1].toFixed(2))
  };
}

function safeMemory() {
  try {
    const metrics = app.getAppMetrics();
    const self = metrics.find(item => item.pid === process.pid);
    if (self && self.memory) {
      const mem = self.memory;
      const toMB = kb => (typeof kb === 'number' && Number.isFinite(kb) ? Number((kb / 1024).toFixed(2)) : null);
      return {
        privateMB: toMB(mem.privateBytes),
        workingSetMB: toMB(mem.workingSetSize),
        peakWorkingSetMB: toMB(mem.peakWorkingSetSize)
      };
    }
  } catch (err) {
    // Fall through to process.memoryUsage fallback.
  }
  try {
    const usage = process.memoryUsage();
    return {
      privateMB: null,
      workingSetMB: null,
      peakWorkingSetMB: null,
      rssMB: Number((usage.rss / (1024 * 1024)).toFixed(2)),
      heapUsedMB: Number((usage.heapUsed / (1024 * 1024)).toFixed(2))
    };
  } catch (err) {
    return null;
  }
}

function safeCpu() {
  try {
    const usage = process.getCPUUsage();
    return {
      percentCPUUsage: Number(Number(usage.percentCPUUsage || 0).toFixed(2)),
      idleWakeupsPerSecond: Number(Number(usage.idleWakeupsPerSecond || 0).toFixed(2))
    };
  } catch (err) {
    return null;
  }
}

async function waitUntil(predicate, timeoutMs, label) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (predicate()) return;
    await wait(5);
  }
  throw new Error('等待超时: ' + label);
}

async function run() {
  const memStart = safeMemory();
  safeCpu();

  const win = new BrowserWindow({
    show: false,
    focusable: false,
    transparent: true,
    frame: false,
    width: 120,
    height: 40,
    skipTaskbar: true,
    webPreferences: { sandbox: true, contextIsolation: true }
  });
  win.setIgnoreMouseEvents(true);
  win.setAlwaysOnTop(true);
  await win.loadURL('data:text/html,<body style="background:transparent"></body>');
  win.showInactive();
  await wait(300);
  check(!win.isFocused() && win.isVisible(), '测试窗口显示但失焦（消息循环可用）');

  const created = Native.createNativeSdl({
    sdlPath: path.join(ROOT, 'build', 'gamepad', 'SDL3.dll'),
    koffiPath: path.join(ROOT, 'node_modules', 'koffi'),
    allowDevPath: true
  });
  check(created.ok === true && !!created.sdl && !!created.binding, 'native.js 加载 SDL3 3.4.22 + Koffi 3.5.1 成功（显式测试路径 + 完整性校验）');
  check(created.binding.version === 3004022 && created.binding.koffi.version === '3.5.1', '原生绑定版本锁定');
  report.environment = {
    sdlVersion: created.binding.version,
    koffiVersion: created.binding.koffi.version,
    sdlDllSha256: Native.SDL_DLL_SHA256,
    sdlDllRelativePath: 'build/gamepad/SDL3.dll',
    koffiRelativePath: 'node_modules/koffi',
    testOnlyVirtualAbi: 'SDL_AttachVirtualJoystick / SetJoystickVirtualButton / SetJoystickVirtualAxis（仅本测试入口使用，不在产品模块中）'
  };
  const binding = created.binding;
  const sdlModule = created.sdl;
  sdlModule.init();
  check(sdlModule.getHintValue() === '1', 'SDL_JOYSTICK_ALLOW_BACKGROUND_EVENTS=1 在初始化后生效');

  const rawCount = [0];
  const rawPtr = binding.api.GetGamepads(rawCount);
  const detectedPhysical = rawPtr ? Number(rawCount[0]) : 0;
  if (rawPtr) binding.api.free(rawPtr);
  report.physical.controllersDetected = detectedPhysical;

  const pumpBuffer = Buffer.alloc(128);
  const pump = () => {
    for (let i = 0; i < 256 && binding.api.PollEvent(pumpBuffer); i += 1) { /* drain */ }
    binding.api.UpdateGamepads();
  };
  const virtual = createVirtualController(binding, pump);
  const clock = createTrackedClock();
  const service = createGamepadService({ sdl: sdlModule, clock, activePollMs: 8, idlePollMs: 250 });
  const events = [];
  const emit = evt => events.push(evt);
  const mark = () => events.length;
  const since = start => events.slice(start);

  const devA = virtual.attach();
  const devB = virtual.attach();
  const list1 = service.list();
  check(list1.length === 2, '两台虚拟手柄可被 list() 枚举');
  check(list1.every(d => Object.keys(d).join(',') === 'sessionId,name,family'), '设备描述仅含 sessionId/name/family');
  check(list1.every(d => /^gp-\d+-[a-z0-9]+$/.test(d.sessionId)) && list1[0].sessionId !== list1[1].sessionId, 'sessionId 不透明且互异');
  const sessions = { a: list1[0].sessionId, b: list1[1].sessionId };
  report.virtual = {
    count: list1.length,
    families: list1.map(d => d.family),
    note: 'SDL 虚拟设备类型为 STANDARD(1)，family 预期 unknown；xbox/playstation 映射由合成类型单测覆盖'
  };

  let startMark = mark();
  const started = service.start({ device: sessions.a }, emit);
  check(started.ok && started.state === 'active' && started.selectedId === sessions.a, '显式启动 A 进入 active');
  check(clock.lastDelay() === 8 && clock.pendingCount() === 1, 'active 轮询周期 8ms，仅一个定时器');
  check(since(startMark).some(e => e.type === 'devices' && e.sessionId === sessions.a), '启动发出 devices 事件');

  // 双设备隔离 + 同步多键边沿
  let m = mark();
  devA.press(2, true); // west
  devA.press(3, true); // north
  await waitUntil(() => since(m).filter(e => e.type === 'down').length >= 2, 500, 'A west+north down');
  let batch = since(m);
  const downs = batch.filter(e => e.type === 'down');
  check(downs.length === 2 && downs[0].code === 'west' && downs[1].code === 'north', 'A 同 tick 双键按位置码派发');
  check(downs[0].at === downs[1].at && downs.every(e => e.sessionId === sessions.a && e.value === 1), '同 tick 事件 at 相同且归属于 A');
  m = mark();
  devB.press(2, true);
  devB.press(5, true);
  await wait(45);
  check(since(m).length === 0, '双设备隔离：B 输入不影响已选 A');
  devB.press(2, false);
  devB.press(5, false);
  m = mark();
  devA.press(3, false);
  await waitUntil(() => since(m).some(e => e.type === 'up' && e.code === 'north'), 400, 'A north up');
  await wait(35);
  check(since(m).filter(e => e.type === 'up').length === 1, '仅松开 north 只派发一个 up');
  devA.press(2, false);
  await waitUntil(() => since(m).some(e => e.type === 'up' && e.code === 'west'), 400, 'A west up');
  await wait(35);

  // 保留诊断 guide 与 LB+west 原始边沿（组合判定不在本服务）
  m = mark();
  devA.press(5, true);
  await waitUntil(() => since(m).some(e => e.type === 'down' && e.code === 'guide'), 400, 'guide down');
  devA.press(5, false);
  await waitUntil(() => since(m).some(e => e.type === 'up' && e.code === 'guide'), 400, 'guide up');
  m = mark();
  devA.press(9, true);
  await waitUntil(() => since(m).some(e => e.type === 'down' && e.code === 'lb'), 400, 'lb down');
  devA.press(2, true);
  await waitUntil(() => since(m).some(e => e.type === 'down' && e.code === 'west'), 400, 'west down');
  devA.press(9, false);
  devA.press(2, false);
  await waitUntil(() => since(m).some(e => e.type === 'up' && e.code === 'west'), 400, 'lb/west up');
  const lbSeq = since(m).filter(e => e.type === 'down' || e.type === 'up').map(e => e.type + ':' + e.code);
  check(JSON.stringify(lbSeq) === JSON.stringify(['down:lb', 'down:west', 'up:west', 'up:lb']), 'LB+west 原始服务逐一派发四个边沿（同 tick 松键按位置码索引排序）');

  // 快速按下释放
  m = mark();
  devA.press(0, true);
  await waitUntil(() => since(m).some(e => e.type === 'down' && e.code === 'south'), 400, 'south quick down');
  await wait(24);
  devA.press(0, false);
  await waitUntil(() => since(m).some(e => e.type === 'up' && e.code === 'south'), 400, 'south quick up');
  await wait(35);
  const quick = since(m).filter(e => e.type === 'down' || e.type === 'up').map(e => e.type + ':' + e.code);
  check(JSON.stringify(quick) === JSON.stringify(['down:south', 'up:south']), '快速按下释放得到一对边沿');

  // 扳机滞回（通过虚拟轴转换为游戏手柄 0–32767 轴读数；默认阈值 press=0.30 release=0.15）
  devA.trigger(5, 0.295);
  await wait(30);
  m = mark();
  await wait(35);
  check(since(m).length === 0, 'RT 0.295 < 0.30 不触发');
  devA.trigger(5, 0.305);
  await waitUntil(() => since(m).some(e => e.type === 'down' && e.code === 'rt'), 500, 'RT down');
  const rtDown = since(m).find(e => e.type === 'down' && e.code === 'rt');
  check(rtDown.value >= 0.30 && rtDown.value < 0.32, 'RT down 归一值 >= press');
  m = mark();
  devA.trigger(5, 0.20);
  await wait(35);
  devA.trigger(5, 0.16);
  await wait(40);
  check(since(m).length === 0, 'RT 滞回区间（>= release）保持按下不派发 up');
  devA.trigger(5, 0.149);
  await waitUntil(() => since(m).some(e => e.type === 'up' && e.code === 'rt'), 500, 'RT up');
  const rtUp = since(m).find(e => e.type === 'up' && e.code === 'rt');
  check(rtUp.value >= 0 && rtUp.value < 0.15, 'RT up 值 < release');
  m = mark();
  devA.trigger(5, 0.17);
  await wait(45);
  check(since(m).length === 0, '阈值附近抖动不产生额外事件');
  devA.trigger(5, 0);
  devA.trigger(4, 0.61);
  await waitUntil(() => since(m).some(e => e.type === 'down' && e.code === 'lt'), 500, 'LT down');
  check(Math.abs(since(m).find(e => e.type === 'down' && e.code === 'lt').value - 0.61) < 0.01, 'LT 独立归一触发');
  devA.trigger(4, 0);
  await waitUntil(() => since(m).some(e => e.type === 'up' && e.code === 'lt'), 500, 'LT up');

  // 窗口隐藏/失焦仍更新
  win.hide();
  await wait(100);
  check(!win.isVisible() && !win.isFocused(), '窗口隐藏且失焦');
  m = mark();
  devA.press(2, true);
  await waitUntil(() => since(m).some(e => e.type === 'down' && e.code === 'west'), 400, 'hidden west down');
  devA.press(2, false);
  await waitUntil(() => since(m).some(e => e.type === 'up' && e.code === 'west'), 400, 'hidden west up');
  check(true, '窗口隐藏与失焦期间仍派发 down/up');
  win.showInactive();
  await wait(120);
  check(!win.isFocused(), '窗口恢复显示但保持失焦');

  // 选中断开：按住 west 时拔线，不得伪造 up；等待期间不得切换至在场的 B
  const preDetachMark = mark();
  devA.press(2, true);
  await waitUntil(() => since(preDetachMark).some(e => e.type === 'down' && e.code === 'west' && e.sessionId === sessions.a), 500, 'pre-detach west down');
  m = mark();
  devB.press(2, true);
  await wait(45);
  check(since(m).length === 0, '未选中 B 的按住不产生事件');
  devA.detach();
  await waitUntil(() => since(m).some(e => e.type === 'disconnect' && e.sessionId === sessions.a), 600, 'A disconnect event');
  const disBatch = since(m);
  check(!disBatch.some(e => e.type === 'up' && e.sessionId === sessions.a), '断开按住中的 A 不伪造 up');
  await waitUntil(() => since(m).some(e => e.type === 'devices' && e.sessionId === null), 400, 'devices event selected null');
  check(service.status().state === 'waiting' && service.status().selectedId === null, '断开后进入 waiting（不退回 auto 选 B）');
  check(clock.lastDelay() === 250, '等待重连降为 250ms 低频轮询');
  m = mark();
  await wait(320);
  check(since(m).filter(e => e.type === 'down' || e.type === 'up').length === 0, '等待重连期间 B 按住被忽略');
  devB.press(2, false);

  // 重连：新设备（同型号签名）出现且预先按住 west -> 只采基线，无 down/up，再按才触发
  const devC = virtual.attach();
  devC.press(2, true);
  m = mark();
  await waitUntil(() => since(m).some(e => e.type === 'devices' && e.sessionId), 800, 'reconnected devices event');
  const reconDevices = since(m).find(e => e.type === 'devices' && e.sessionId);
  check(!!reconDevices && reconDevices.sessionId !== sessions.a && service.status().state === 'active', '重连恢复 active 并锁定新 sessionId');
  check(since(m).filter(e => e.type === 'down' || e.type === 'up').length === 0, '重连基线抑制已按住状态');
  const sessionC = reconDevices.sessionId;
  await wait(40);
  devC.press(2, false);
  await wait(45);
  check(!since(m).some(e => e.type === 'up' && e.code === 'west'), '基线已按住键释放不发 up');
  m = mark();
  devC.press(2, true);
  await waitUntil(() => since(m).some(e => e.type === 'down' && e.code === 'west'), 400, 'post-reconnect west down');
  check(since(m).find(e => e.type === 'down' && e.code === 'west').sessionId === sessionC, '重连后新边沿使用新 sessionId');
  devC.press(2, false);
  await waitUntil(() => since(m).some(e => e.type === 'up' && e.code === 'west'), 400, 'post-reconnect west up');
  m = mark();
  devB.press(3, true); // B north 仍应被忽略
  await wait(45);
  check(since(m).length === 0, '重连后已选 C 忽略同型号 B');
  devB.press(3, false);

  // 运行中切设备：B 预按住 north -> 基线抑制
  devB.press(3, true);
  m = mark();
  const switched = service.start({ device: sessions.b }, emit);
  check(switched.ok && switched.selectedId === sessions.b && switched.state === 'active', '运行中切到 B 成功');
  await waitUntil(() => since(m).some(e => e.type === 'devices' && e.sessionId === sessions.b), 400, 'devices event selected B');
  await wait(35);
  check(!since(m).some(e => e.type === 'down' || e.type === 'up'), '切换设备先采基线不派发 down');
  devB.press(3, false);
  await wait(40);
  check(!since(m).some(e => e.type === 'up'), '切换基线已按键释放不派发 up');
  m = mark();
  devC.press(2, true); // 旧设备 C 输入应忽略
  await wait(40);
  check(since(m).length === 0, '切换后旧设备 C 输入被忽略');
  devC.press(2, false);
  m = mark();
  devB.press(3, true);
  await waitUntil(() => since(m).some(e => e.type === 'down' && e.code === 'north' && e.sessionId === sessions.b), 400, 'B north down after switch');
  devB.press(3, false);
  await waitUntil(() => since(m).some(e => e.type === 'up' && e.code === 'north'), 400, 'B north up after switch');

  // 歧义重连：B 断开后同时出现两台同签名新设备 -> 不自动选择，显式重选恢复
  m = mark();
  devB.detach();
  await waitUntil(() => since(m).some(e => e.type === 'disconnect' && e.sessionId === sessions.b), 500, 'B disconnect');
  const devD = virtual.attach();
  virtual.attach(); // 第二台同签名新设备（用于制造歧义）
  devD.press(0, true); // south held
  await wait(650);
  check(service.status().state === 'waiting' && service.status().selectedId === null, '两台同签名新设备同时出现不静默任选');
  check(!since(m).some(e => e.type === 'down' || e.type === 'up'), '歧义期间不派发输入边沿');
  const listAfterAmbiguous = service.list();
  check(listAfterAmbiguous.length === 3, '歧义设备与在场设备均可列出');
  // list() 按 SDL 枚举顺序返回：在场 C 在前，新接入 D、E 依次追加在末尾（D 在前、E 在后）。
  const devDSid = listAfterAmbiguous[listAfterAmbiguous.length - 2].sessionId;
  m = mark();
  const recovered = service.start({ device: devDSid }, emit);
  check(recovered.ok && recovered.selectedId === devDSid && recovered.state === 'active', '歧义后用户显式选择恢复成功');
  await wait(40);
  check(!since(m).some(e => e.type === 'down'), '显式恢复先采基线');
  devD.press(0, false);
  await wait(40);
  check(!since(m).some(e => e.type === 'up'), '显式恢复基线已按键释放不发 up');
  m = mark();
  devD.press(0, true);
  await waitUntil(() => since(m).some(e => e.type === 'down' && e.code === 'south'), 400, 'D south down');
  devD.press(0, false);
  await waitUntil(() => since(m).some(e => e.type === 'up' && e.code === 'south'), 400, 'D south up');

  // 稳定 active 采样 1 秒，记录真实间隔
  const sampleStartIdx = clock.activeTickTimes.length;
  await wait(1000);
  const sampleTimes = clock.activeTickTimes.slice(sampleStartIdx);
  const timerStats = summarizeGaps(sampleTimes);
  check(!!timerStats && timerStats.samples >= 50, 'active 8ms 轮询 1 秒内持续采样');
  report.timer = Object.assign({ requestedMs: 8, idleRequestedMs: 250 }, timerStats);

  // 主场景清理：先释放虚拟设备，再 stop/dispose
  virtual.detachAll();
  await wait(60);
  const statsBeforeStop = sdlModule.getStats();
  const stoppedMain = service.stop();
  check(stoppedMain.ok && stoppedMain.state === 'stopped', '主场景 stop 成功');
  check(clock.pendingCount() === 0, 'stop 后计时器清零');
  const statsAfterStop = sdlModule.getStats();
  check(statsAfterStop.opens === statsAfterStop.closes && statsAfterStop.enumerations === statsAfterStop.frees && statsAfterStop.initialized === false, 'stop 后句柄/枚举内存/SDL 初始化全部释放');
  check(statsBeforeStop.opens >= 1 && statsBeforeStop.enumerations === statsBeforeStop.frees, '枚举调用均有匹配 free');

  // 测试模式 analog 限频
  sdlModule.init();
  const devAnalog = virtual.attach();
  const listAnalog = service.list();
  check(listAnalog.length === 1, 'analog 场景虚拟设备就绪');
  devAnalog.trigger(4, 0);
  devAnalog.trigger(5, 0.5);
  m = mark();
  const analogStart = service.start({ testMode: true, analogIntervalMs: 50 }, emit);
  check(analogStart.ok && analogStart.state === 'active', 'testMode 启动');
  await wait(420);
  const analogEvents = since(m).filter(e => e.type === 'analog');
  const ltEvents = analogEvents.filter(e => e.code === 'lt');
  check(analogEvents.length >= 4 && analogEvents.length % 2 === 0 && analogEvents.every((e, i) => e.code === (i % 2 === 0 ? 'lt' : 'rt')), 'analog 仅成对限频输出 lt/rt');
  let minAnalogGap = Infinity;
  for (let i = 1; i < ltEvents.length; i += 1) minAnalogGap = Math.min(minAnalogGap, ltEvents[i].at - ltEvents[i - 1].at);
  check(ltEvents.length >= 2 && minAnalogGap >= 50, 'analog 采样间隔不小于 50ms');
  check(ltEvents.every(e => e.value === 0) && analogEvents.filter(e => e.code === 'rt').every(e => e.value > 0.49 && e.value < 0.51), 'analog 值归一化 0–1');
  check(since(m).filter(e => e.type === 'analog').every(e => e.sessionId === listAnalog[0].sessionId), 'analog 事件带当前 sessionId');
  devAnalog.detach();
  const stoppedAnalog = service.stop();
  const analogMark = mark();
  await wait(100);
  check(stoppedAnalog.ok && since(analogMark).length === 0 && clock.pendingCount() === 0, 'testMode stop 后不再输出 analog/无计时器');

  // 30 轮真实 start/stop（每轮重新 init + 虚拟设备接入/释放），统计资源
  const memBeforeRounds = safeMemory();
  safeCpu();
  let roundOk = 0;
  let roundEdges = 0;
  let roundMaxPending = 0;
  for (let i = 0; i < 30; i += 1) {
    sdlModule.init();
    const devRound = virtual.attach();
    const roundMark = mark();
    const res = service.start({}, emit);
    if (!(res.ok && res.state === 'active' && clock.pendingCount() === 1)) break;
    await wait(24);
    devRound.press(0, true);
    await waitUntil(() => since(roundMark).some(e => e.type === 'down' && e.code === 'south'), 400, `round ${i} down`);
    devRound.press(0, false);
    await waitUntil(() => since(roundMark).some(e => e.type === 'up' && e.code === 'south'), 400, `round ${i} up`);
    if (since(roundMark).filter(e => e.type === 'down' || e.type === 'up').length === 2) roundEdges += 1;
    devRound.detach();
    roundMaxPending = Math.max(roundMaxPending, clock.pendingCount());
    const stopped = service.stop();
    if (stopped.state !== 'stopped' || clock.pendingCount() !== 0) break;
    const st = sdlModule.getStats();
    if (st.opens !== st.closes || st.enumerations !== st.frees || st.initialized !== false) break;
    roundOk += 1;
  }
  const roundsOk = roundOk === 30 && roundEdges === 30;
  check(roundsOk, '30 轮真实反复启动/停止每轮采样到 down/up');
  check(clock.pendingCount() === 0 && roundMaxPending <= 1 && virtual.activeCount() === 0, '30 轮后无残留计时器/虚拟控制句柄');
  const memAfterRounds = safeMemory();
  const cpuAfter = safeCpu();
  const finalStats = sdlModule.getStats();
  check(finalStats.opens === finalStats.closes && finalStats.enumerations === finalStats.frees && !finalStats.initialized, '30 轮后 SDL 句柄与枚举内存平衡、已退出');

  const disposed = service.dispose();
  check(disposed.ok && disposed.state === 'disposed' && service.dispose().state === 'disposed', 'dispose 幂等终态');
  const afterDisposeStart = service.start({}, emit);
  check(afterDisposeStart.ok === false && afterDisposeStart.code === 'disposed', 'dispose 后 start 返回 disposed');
  const afterDisposeMark = mark();
  await wait(80);
  check(clock.pendingCount() === 0 && since(afterDisposeMark).length === 0, 'dispose 后无事件/无计时器');

  report.summary = {
    checksPassed: passed,
    timer: report.timer,
    delayHistogram: clock.delayCounts(),
    memory: {
      start: memStart,
      beforeRounds: memBeforeRounds,
      afterRounds: memAfterRounds,
      privateDeltaMB: memStart && memAfterRounds && memStart.privateMB !== null && memAfterRounds.privateMB !== null
        ? Number((memAfterRounds.privateMB - memStart.privateMB).toFixed(2))
        : null,
      workingSetDeltaMB: memStart && memAfterRounds && memStart.workingSetMB !== null && memAfterRounds.workingSetMB !== null
        ? Number((memAfterRounds.workingSetMB - memStart.workingSetMB).toFixed(2))
        : null,
      roundsPrivateDeltaMB: memBeforeRounds && memAfterRounds && memBeforeRounds.privateMB !== null && memAfterRounds.privateMB !== null
        ? Number((memAfterRounds.privateMB - memBeforeRounds.privateMB).toFixed(2))
        : null,
      note: 'Electron app.getAppMetrics() 主进程 privateBytes/workingSetSize（KB 转 MB）；未强制 GC、未修改工作集'
    },
    cpu: {
      sample: cpuAfter,
      note: 'Electron process.getCPUUsage() 自上次调用以来的主进程占用近似值；含测试脚本计时开销'
    },
    sdlStats: finalStats,
    resourceRelease: {
      pendingTimers: clock.pendingCount(),
      openHandles: finalStats.opens - finalStats.closes,
      unfreedEnumerations: finalStats.enumerations - finalStats.frees,
      sdlInitialized: finalStats.initialized,
      activeVirtualControlHandles: virtual.activeCount(),
      virtualDevicesAttachedTotal: virtual.attachedTotal(),
      disposed: service.status().state === 'disposed'
    },
    rounds: { total: 30, completed: roundOk, withDownUp: roundEdges },
    analog: { events: analogEvents.length, minGapMs: Number(minAnalogGap.toFixed(2)) },
    physical: report.physical
  };
  console.log('\n' + JSON.stringify(report.summary, null, 2));
  fs.mkdirSync(OUT_DIR, { recursive: true });
  fs.writeFileSync(OUT_FILE, JSON.stringify(report, null, 2));
  console.log(`PASS: ${passed} 项；证据已写入 dist/csp8/virtual.json`);
}

let tempCleaned = false;
function cleanup() {
  if (tempCleaned) return;
  tempCleaned = true;
  try {
    fs.rmSync(tempUserData, { recursive: true, force: true });
  } catch (err) {
    // Best effort cleanup of synthetic temp userData.
  }
}

app.whenReady().then(async () => {
  try {
    await run();
    cleanup();
    app.exit(0);
  } catch (err) {
    console.error('FAIL:', err && err.stack ? err.stack : err);
    cleanup();
    app.exit(1);
  }
});