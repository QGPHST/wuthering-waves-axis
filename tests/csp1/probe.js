// CSP-1: standalone Electron main process. Virtual devices exist only within this SDL instance.
'use strict';
const { app, BrowserWindow } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const { AxisRuntime } = require('./desktop/axis-runtime');
const lab = path.dirname(__dirname);
app.setPath('userData', fs.mkdtempSync(path.join(os.tmpdir(), 'wwaxis-csp1-')));
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
const manual = process.argv.includes('--physical');
const report = { mode: manual ? 'physical' : 'virtual', electron: process.versions.electron, checks: [] };
function check(ok, label) {
  assert.ok(ok, label);
  report.checks.push(label);
  console.log('PASS', label);
}

function load() {
  assert.equal(process.platform + '-' + process.arch, 'win32-x64');
  const file = path.join(lab, 'sdl', 'SDL3.dll');
  const hash = createHash('sha256').update(fs.readFileSync(file)).digest('hex');
  assert.equal(hash, '6cffcf8abea2d0368ac7685e1e9bdf02a4f8d02bc33f623801f5898de70c9aa1');
  const koffi = require('koffi');
  const lib = koffi.load(file);
  const api = {};
  for (const sig of [
    'int SDL_GetVersion()', 'str SDL_GetError()', 'bool SDL_SetHint(str, str)',
    'str SDL_GetHint(str)', 'bool SDL_InitSubSystem(uint32_t)', 'void SDL_Quit()',
    'void SDL_free(void *)', 'void *SDL_GetGamepads(_Out_ int *)',
    'void *SDL_OpenGamepad(uint32_t)', 'bool SDL_GamepadConnected(void *)',
    'void SDL_CloseGamepad(void *)', 'void SDL_UpdateGamepads()',
    'bool SDL_GetGamepadButton(void *, int)', 'int16_t SDL_GetGamepadAxis(void *, int)',
    'int SDL_GetGamepadType(void *)', 'bool SDL_PollEvent(_Out_ void *)'
  ]) api[sig.match(/SDL_(\w+)/)[1]] = lib.func(sig);
  check(api.GetVersion() === 3004022 && koffi.version === '3.5.1', 'ASAR native module + SDL3 3.4.22');
  const hint = 'SDL_JOYSTICK_ALLOW_BACKGROUND_EVENTS';
  assert.ok(api.SetHint(hint, '1'), api.GetError());
  assert.ok(api.InitSubSystem(0x2000), api.GetError()); // SDL_INIT_GAMEPAD only
  check(api.GetHint(hint) === '1', 'background hint active');
  api.ids = () => {
    const n = [0];
    const ptr = api.GetGamepads(n);
    assert.ok(ptr, api.GetError());
    try { return Array.from(koffi.decode(ptr, 'uint32_t', n[0])); }
    finally { api.free(ptr); }
  };
  const event = Buffer.alloc(128);
  api.poll = () => {
    // Drain the queue on the main thread. Read only the selected pad.
    for (let i = 0; i < 256 && api.PollEvent(event); i++) { /* SDL events */ }
    api.UpdateGamepads();
  };
  if (!manual) {
    // Test-only ABI from SDL_joystick.h release-3.4.22, Win64. No OS driver or global input.
    const attach = lib.func('uint32_t SDL_AttachVirtualJoystick(const void *)');
    api.attach = () => {
      const d = Buffer.alloc(136);
      d.writeUInt32LE(d.length, 0);
      d.writeUInt16LE(1, 4); // SDL_JOYSTICK_TYPE_GAMEPAD
      d.writeUInt16LE(6, 12);
      d.writeUInt16LE(15, 14);
      const id = attach(d);
      assert.ok(id, api.GetError());
      api.poll();
      return id;
    };
    api.detach = lib.func('bool SDL_DetachVirtualJoystick(uint32_t)');
    api.joy = lib.func('void *SDL_GetGamepadJoystick(void *)');
    api.setButton = lib.func('bool SDL_SetJoystickVirtualButton(void *, int, bool)');
    api.setAxis = lib.func('bool SDL_SetJoystickVirtualAxis(void *, int, int16_t)');
  }
  return api;
}

// Physical locations, independent of printed button legends. Axes 4 and 5 are LT and RT.
const names = ['south', 'east', 'west', 'north', 'back', 'guide', 'start', 'ls', 'rs',
  'lb', 'rb', 'up', 'down', 'left', 'right', 'lt', 'rt'];
function reader(sdl, pad) {
  let prev = null;
  return () => {
    sdl.poll();
    if (!sdl.GamepadConnected(pad)) return null;
    const edges = [];
    const now = names.map((name, i) => {
      const held = i < 15 ? sdl.GetGamepadButton(pad, i)
        : sdl.GetGamepadAxis(pad, i - 11) / 32767 >= (prev?.[i] ? 0.15 : 0.30);
      if (prev && held !== prev[i]) edges.push((held ? '+' : '-') + name);
      return held;
    });
    prev = now;
    return edges;
  };
}

async function virtual(sdl, win) {
  const id = sdl.attach();
  const other = sdl.attach();
  check(sdl.ids().includes(id) && sdl.ids().includes(other), 'two virtual devices enumerated');
  const open = key => {
    const pad = sdl.OpenGamepad(key);
    assert.ok(pad, sdl.GetError());
    return pad;
  };
  const pad = open(id);
  const second = open(other);
  const joy = sdl.joy(pad);
  const read = reader(sdl, pad);
  const press = (i, value) => assert.ok(sdl.setButton(joy, i, value), sdl.GetError());
  const axis = value => assert.ok(sdl.setAxis(joy, 5, value), sdl.GetError());
  const rt = new AxisRuntime({ countdownMs: 0, loop: false, bufferMs: 0, heavyHoldMs: 150 });
  try {
    axis(-32768);
    assert.deepEqual(read(), []);
    assert.ok(sdl.setButton(sdl.joy(second), 3, true));
    assert.deepEqual(read(), []);
    check(!win.isFocused(), 'inactive window and second pad isolated');
    const team = ['xin', 'aemeath', 'luosela'];
    rt.load({ team, loop: false, loopSteps: [
      { type: 'switch', to: team[2] },
      ...['resonance', 'echo', 'ultimate', 'heavy', 'normal', 'normal'].map(action =>
        ({ type: 'skill', charId: team[2], action }))
    ] });
    rt.start();
    await wait(35);
    assert.equal(rt.state, 'running');
    // Only in this proof, adapt physical inputs to legacy tokens in-memory, never send keys to Windows.
    let lb = false;
    let west = null;
    const apply = async (expected, index) => {
      await wait(8);
      assert.ok(!win.isFocused());
      const edges = read();
      assert.deepEqual(edges, expected);
      for (const edge of edges) {
        const down = edge[0] === '+';
        const key = edge.slice(1);
        if (key === 'lb') { lb = down; continue; }
        if (key === 'west' && down) west = lb ? 'KeyQ' : 'Mouse0';
        const code = { down: 'Digit3', north: 'KeyE', west, rt: 'KeyR' }[key];
        assert.ok(code);
        rt.feed({ type: (code === 'Mouse0' ? 'mouse' : 'key') + (down ? 'down' : 'up'), code });
      }
      assert.equal(rt.index, index);
    };
    press(12, true); await apply(['+down'], 1);
    press(12, false); await apply(['-down'], 1);
    press(3, true); await apply(['+north'], 2);
    await apply([], 2);
    press(3, false); await apply(['-north'], 2);
    check(rt.index === 2, 'direction + skill, no repeat while held');
    press(9, true); await apply(['+lb'], 2);
    press(2, true); await apply(['+west'], 3);
    press(9, false); await apply(['-lb'], 3);
    press(2, false); await apply(['-west'], 3);
    check(rt.index === 3, 'LB + west consumes one action even when LB released first');
    axis(-17000); await apply([], 3);
    axis(16000); await apply(['+rt'], 4);
    axis(-19000); await apply([], 4);
    axis(-32768); await apply(['-rt'], 4);
    check(rt.index === 4, 'analog trigger hysteresis');
    win.hide();
    press(2, true); await apply(['+west'], 4);
    press(2, false); await apply(['-west'], 4);
    await wait(170);
    check(rt.index === 4, 'short tap cannot complete a heavy attack');
    press(2, true); await apply(['+west'], 4);
    await wait(180);
    await apply([], 5);
    press(2, false); await apply(['-west'], 5);
    check(rt.index === 5, 'held west completes only the heavy attack');
    press(2, true); await apply(['+west'], 6);
    press(2, false); await apply(['-west'], 6);
    check(!win.isVisible() && rt.index === 6, 'hidden window still advances AxisRuntime');
    const ticks = [];
    let last = performance.now();
    for (let i = 0; i < 125; i++) {
      await wait(8);
      assert.deepEqual(read(), []);
      const now = performance.now();
      ticks.push(now - last);
      last = now;
    }
    report.timer = { samples: ticks.length, requestedMs: 8,
      actualHz: Math.round(125000 / ticks.reduce((a, b) => a + b)),
      p95GapMs: Number(ticks.sort((a, b) => a - b)[118].toFixed(2)) };
    assert.ok(sdl.detach(id));
    assert.equal(read(), null);
    rt.pause();
    check(rt.state === 'paused' && rt.index === 6 && !sdl.ids().includes(id), 'disconnect pauses at same step');
    const reconnected = sdl.attach();
    const fresh = open(reconnected);
    try {
      const next = reader(sdl, fresh);
      assert.ok(sdl.setButton(sdl.joy(fresh), 2, true));
      assert.deepEqual(next(), []);
      assert.deepEqual(next(), []);
      check(reconnected !== id && rt.state === 'paused' && rt.index === 6, 'reconnect baseline ignores already held key');
    } finally { sdl.CloseGamepad(fresh); sdl.detach(reconnected); }
  } finally {
    rt.stop();
    sdl.CloseGamepad(pad);
    sdl.CloseGamepad(second);
    sdl.detach(other);
  }
  sdl.poll();
  check(!sdl.ids().includes(other), 'virtual devices released');
}

// Explicit manual test only. No identifiers, raw input stream or game data are saved.
async function physical(sdl) {
  const ids = sdl.ids();
  assert.ok(ids.length, 'Connect a controller first');
  const pad = sdl.OpenGamepad(ids[0]);
  assert.ok(pad, sdl.GetError());
  try {
    const read = reader(sdl, pad);
    const seen = new Set();
    report.type = sdl.GetGamepadType(pad);
    console.log('30s read-only test of first SDL pad. Switch to the game and press controls.');
    const until = Date.now() + 30000;
    while (Date.now() < until) {
      const edges = read();
      if (!edges) { report.disconnected = true; break; }
      for (const edge of edges) { console.log(edge); seen.add(edge); }
      await wait(8);
    }
    report.edgeTypes = seen.size;
    check(seen.size > 0, 'physical transitions observed');
  } finally { sdl.CloseGamepad(pad); }
}

async function main() {
  const win = new BrowserWindow({ show: false, focusable: false, transparent: true, frame: false,
    width: 120, height: 40, skipTaskbar: true, webPreferences: { sandbox: true, contextIsolation: true } });
  win.setIgnoreMouseEvents(true);
  win.setAlwaysOnTop(true);
  await win.loadURL('data:text/html,<body style="background:transparent"></body>');
  win.showInactive();
  await wait(300);
  const before = (await process.getProcessMemoryInfo()).private;
  const sdl = load();
  try {
    sdl.poll();
    report.initialDevices = sdl.ids().length;
    console.log('Initial SDL controllers:', report.initialDevices);
    if (manual) await physical(sdl);
    else await virtual(sdl, win);
    report.privateDeltaMB = Number((((await process.getProcessMemoryInfo()).private - before) / 1024).toFixed(2));
    console.log(JSON.stringify(report));
    fs.writeFileSync(path.join(lab, report.mode + '.json'), JSON.stringify(report, null, 2));
  } finally { sdl.Quit(); win.destroy(); }
}
app.whenReady().then(main).then(() => app.exit(0), err => {
  console.error(err.stack);
  app.exit(1);
});
